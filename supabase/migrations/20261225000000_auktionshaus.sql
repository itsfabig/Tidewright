-- =====================================================================
-- Migration 7: Auktionshaus in jedem Hafen
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 6 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 7".
--
-- Neu:
--  * auction_orders: Angebote ('sell', Ware ist hinterlegt) und Gesuche
--    ('buy', Gold ist hinterlegt), immer in genau einem Hafen.
--  * auction_place, auction_take, auction_cancel für Spieler.
--  * auction_offers, auction_npc, auction_expire für NPC-Käufer und Ablauf.
--  * cargo_move: Ware zwischen Hafenlager und Laderaum umladen.
--
-- Gebühren und NPC-Käufer bestimmt der Spielserver (server/auction.mjs),
-- die Datenbank prüft Gold, Ware und Hafen und bucht alles in einer
-- Transaktion. Gesperrt wird immer erst der Spieler, dann der Auftrag.
-- =====================================================================

create table if not exists public.auction_orders (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.players (id) on delete cascade,
  port_id     text not null references public.ports (id),
  kind        text not null check (kind in ('sell', 'buy')),
  item_type   text not null references public.item_types (id),
  price       integer not null check (price between 1 and 10000),
  total       integer not null check (total between 1 and 1000),
  remaining   integer not null check (remaining >= 0 and remaining <= total),
  earned      bigint not null default 0,
  status      text not null default 'offen' check (status in ('offen', 'fertig', 'abgelaufen', 'zurueckgezogen')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  closed_at   timestamptz
);
create index if not exists auction_orders_open on public.auction_orders (expires_at) where status = 'offen';
create index if not exists auction_orders_owner on public.auction_orders (owner_id);

alter table public.auction_orders enable row level security;
revoke all on public.auction_orders from anon, authenticated;
grant all on public.auction_orders to service_role;

-- ---------------------------------------------------------------------
-- Ansicht
-- ---------------------------------------------------------------------

-- orders: alle offenen Aufträge. mine: eigene, auch in den letzten zwei Tagen beendete.
create or replace function public.auction_view(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'port', o.port_id, 'kind', o.kind, 'item', o.item_type, 'price', o.price, 'left', o.remaining,
        'owner', p.name, 'mine', o.owner_id = p_id) order by o.price, o.created_at)
      from (select * from public.auction_orders where status = 'offen' and expires_at > now()
             order by created_at desc limit 500) o
      join public.players p on p.id = o.owner_id), '[]'::jsonb),
    'mine', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'port', o.port_id, 'kind', o.kind, 'item', o.item_type, 'price', o.price, 'left', o.remaining,
        'total', o.total, 'earned', o.earned, 'status', o.status,
        'seconds', greatest(0, extract(epoch from o.expires_at - now()))::integer) order by o.created_at desc)
      from (select * from public.auction_orders
             where owner_id = p_id and (status = 'offen' or closed_at > now() - interval '2 days')
             order by (status = 'offen') desc, created_at desc limit 30) o), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------
-- Aktionen der Spieler
-- ---------------------------------------------------------------------

-- Auftrag einstellen. Ware kommt aus dem Hafenlager, der Rest aus dem Laderaum.
create or replace function public.auction_place(
  p_id uuid, p_port text, p_kind text, p_item text, p_qty integer, p_price integer,
  p_fee integer, p_hours integer, p_max integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  t public.item_types;
  v_gold bigint;
  v_need bigint;
  v_store integer;
begin
  if p_kind is null or p_kind not in ('sell', 'buy') or p_qty is null or p_qty not between 1 and 1000
     or p_price is null or p_price not between 1 and 10000 or p_fee is null or p_fee < 0 then
    raise exception 'Ungültiger Auftrag.';
  end if;
  s := public._ship_in_port(p_id);
  if s.port_id <> p_port then
    raise exception 'Dein Schiff liegt in einem anderen Hafen.';
  end if;
  select * into t from public.item_types where id = p_item;
  if not found then
    raise exception 'Diese Ware gibt es nicht.';
  end if;
  if (select count(*) from public.auction_orders where owner_id = p_id and status = 'offen') >= p_max then
    raise exception 'Mehr als % offene Aufträge gehen nicht. Zieh erst einen zurück.', p_max;
  end if;
  v_need := p_fee + case when p_kind = 'buy' then p_qty::bigint * p_price else 0 end;
  select gold into v_gold from public.players where id = p_id;
  if v_gold < v_need then
    raise exception 'Das kostet % Gold, du hast nur %.', v_need, v_gold;
  end if;
  if p_kind = 'sell' then
    v_store := least(p_qty, public._item_count(p_id, p_item, p_port, null));
    if v_store < p_qty and t.category not in ('nahrung', 'rohstoff', 'bauteil', 'handelsware') then
      raise exception 'Davon ist nicht genug im Hafenlager.';
    end if;
    perform public._item_take(p_id, p_item, v_store, p_port, null);
    perform public._item_take(p_id, p_item, p_qty - v_store, null, s.id);
  end if;
  update public.players set gold = gold - v_need where id = p_id;
  insert into public.auction_orders (owner_id, port_id, kind, item_type, price, total, remaining, expires_at)
  values (p_id, p_port, p_kind, p_item, p_price, p_qty, p_qty, now() + make_interval(hours => p_hours));
  insert into public.event_log (kind, player_id, details)
  values ('auktion_neu', p_id, jsonb_build_object('hafen', p_port, 'art', p_kind, 'ware', p_item, 'menge', p_qty, 'preis', p_price, 'gebuehr', p_fee));
  return public.port_state(p_id) || jsonb_build_object('message', case when p_kind = 'sell'
    then format('%s × %s für je %s Gold angeboten.', p_qty, t.name, p_price)
    else format('Gesuch aufgegeben: %s × %s für je %s Gold.', p_qty, t.name, p_price) end);
end;
$$;

-- Von einem Angebot kaufen oder ein Gesuch beliefern. p_tax: Abgabe des Verkäufers in Prozent.
-- Gekaufte Handelsware kommt an Bord, wenn alles hineinpasst, sonst ins Hafenlager.
create or replace function public.auction_take(p_id uuid, p_order uuid, p_qty integer, p_tax integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  o public.auction_orders;
  t public.item_types;
  v_owner uuid;
  v_gold bigint;
  v_have bigint;
  v_net bigint;
  v_store integer;
  v_cargo boolean;
  v_hold boolean := false;
  v_message text;
begin
  if p_qty is null or p_qty not between 1 and 1000 or p_tax is null or p_tax not between 0 and 100 then
    raise exception 'Ungültige Menge.';
  end if;
  select owner_id into v_owner from public.auction_orders where id = p_order;
  if not found then
    raise exception 'Diesen Auftrag gibt es nicht mehr.';
  end if;
  if v_owner = p_id then
    raise exception 'Das ist dein eigener Auftrag.';
  end if;
  -- Beide Spieler in fester Reihenfolge sperren, damit sich zwei Geschäfte nie gegenseitig blockieren
  perform 1 from public.players where id in (p_id, v_owner) order by id for update;
  s := public._ship_in_port(p_id);
  select * into o from public.auction_orders where id = p_order for update;
  if not found or o.status <> 'offen' or o.expires_at <= now() then
    raise exception 'Diesen Auftrag gibt es nicht mehr.';
  end if;
  if o.port_id <> s.port_id then
    raise exception 'Dieser Auftrag liegt in einem anderen Hafen.';
  end if;
  if o.remaining < p_qty then
    raise exception 'Davon sind nur noch % Stück offen.', o.remaining;
  end if;
  select * into t from public.item_types where id = o.item_type;
  v_cargo := t.category in ('nahrung', 'rohstoff', 'bauteil', 'handelsware');
  v_gold := p_qty::bigint * o.price;
  v_net := v_gold - round(v_gold * p_tax / 100.0);

  if o.kind = 'sell' then
    select gold into v_have from public.players where id = p_id;
    if v_have < v_gold then
      raise exception 'Das kostet % Gold, du hast nur %.', v_gold, v_have;
    end if;
    update public.players set gold = gold - v_gold where id = p_id;
    update public.players set gold = gold + v_net where id = v_owner;
    v_hold := v_cargo and public._cargo_aboard(p_id, s.id) + p_qty
      <= (select cargo_capacity from public.ship_types where id = s.ship_type);
    if v_hold then
      perform public._item_add(p_id, o.item_type, p_qty, null, s.id);
    else
      perform public._item_add(p_id, o.item_type, p_qty, o.port_id, null);
    end if;
    v_message := format('%s × %s für %s Gold gekauft, die Ware ist %s.', p_qty, t.name, v_gold,
      case when v_hold then 'an Bord' else 'im Hafenlager' end);
  else
    v_store := least(p_qty, public._item_count(p_id, o.item_type, o.port_id, null));
    if v_store < p_qty and not v_cargo then
      raise exception 'Davon ist nicht genug im Hafenlager.';
    end if;
    perform public._item_take(p_id, o.item_type, v_store, o.port_id, null);
    perform public._item_take(p_id, o.item_type, p_qty - v_store, null, s.id);
    perform public._item_add(v_owner, o.item_type, p_qty, o.port_id, null);
    update public.players set gold = gold + v_net where id = p_id;
    v_message := format('%s × %s geliefert, %s Gold erhalten.', p_qty, t.name, v_net);
  end if;

  update public.auction_orders
     set remaining = remaining - p_qty, earned = earned + case when kind = 'sell' then v_net else 0 end,
         status = case when remaining = p_qty then 'fertig' else status end,
         closed_at = case when remaining = p_qty then now() end
   where id = o.id;
  insert into public.event_log (kind, player_id, details)
  values ('auktion_handel', p_id, jsonb_build_object('auftrag', o.id, 'mit', v_owner, 'art', o.kind, 'hafen', o.port_id,
    'ware', o.item_type, 'menge', p_qty, 'gold', v_gold, 'abgabe', v_gold - v_net));
  return public.port_state(p_id) || jsonb_build_object('message', v_message, 'deal', jsonb_build_object(
    'owner', v_owner, 'kind', o.kind, 'item', o.item_type, 'port', o.port_id, 'qty', p_qty, 'gold', v_gold, 'net', v_net,
    'left', o.remaining - p_qty, 'ownerGold', (select gold from public.players where id = v_owner)));
end;
$$;

-- Auftrag schließen und zurückgeben, was noch hinterlegt ist (nur intern, Spieler ist schon gesperrt)
create or replace function public._auction_close(o public.auction_orders, p_status text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if o.kind = 'sell' then
    perform public._item_add(o.owner_id, o.item_type, o.remaining, o.port_id, null);
  else
    update public.players set gold = gold + o.remaining::bigint * o.price where id = o.owner_id;
  end if;
  update public.auction_orders set status = p_status, closed_at = now() where id = o.id;
end;
$$;

-- Eigenen Auftrag zurückziehen. Ware kommt ins Hafenlager des Auftrags, Gold zurück.
create or replace function public.auction_cancel(p_id uuid, p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.auction_orders;
begin
  perform public._ship_in_port(p_id);
  select * into o from public.auction_orders where id = p_order and owner_id = p_id and status = 'offen' for update;
  if not found then
    raise exception 'Diesen Auftrag gibt es nicht mehr.';
  end if;
  perform public._auction_close(o, 'zurueckgezogen');
  insert into public.event_log (kind, player_id, details)
  values ('auktion_zurueck', p_id, jsonb_build_object('auftrag', o.id, 'art', o.kind, 'ware', o.item_type, 'rest', o.remaining));
  return public.port_state(p_id) || jsonb_build_object('message', case when o.kind = 'sell'
    then format('Angebot zurückgezogen. Die Ware liegt im Hafenlager von %s.', (select name from public.ports where id = o.port_id))
    else format('Gesuch zurückgezogen, %s Gold zurück.', o.remaining::bigint * o.price) end);
end;
$$;

-- ---------------------------------------------------------------------
-- NPC-Käufer und Ablauf (ruft der Spielserver regelmäßig auf)
-- ---------------------------------------------------------------------

create or replace function public.auction_offers()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'port', o.port_id, 'item', o.item_type, 'price', o.price, 'left', o.remaining) order by o.created_at), '[]'::jsonb)
  from (select * from public.auction_orders where kind = 'sell' and status = 'offen' and expires_at > now()
         order by created_at limit 1000) o;
$$;

-- Ein NPC kauft vom Angebot. Rückgabe: { owner, net, left, total, earned, ownerGold } oder null, wenn es nicht mehr passt.
create or replace function public.auction_npc(p_order uuid, p_qty integer, p_price integer, p_tax integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.auction_orders;
  v_owner uuid;
  v_net bigint;
begin
  if p_qty is null or p_qty < 1 or p_tax is null or p_tax < 0 then
    raise exception 'Ungültiger Einkauf.';
  end if;
  select owner_id into v_owner from public.auction_orders where id = p_order;
  if not found then return null; end if;
  perform 1 from public.players where id = v_owner for update;
  select * into o from public.auction_orders where id = p_order for update;
  if not found or o.kind <> 'sell' or o.status <> 'offen' or o.expires_at <= now()
     or o.price <> p_price or o.remaining < p_qty then
    return null;
  end if;
  v_net := greatest(0, p_qty::bigint * o.price - p_tax);
  update public.players set gold = gold + v_net where id = v_owner;
  update public.auction_orders
     set remaining = remaining - p_qty, earned = earned + v_net,
         status = case when remaining = p_qty then 'fertig' else status end,
         closed_at = case when remaining = p_qty then now() end
   where id = o.id
  returning * into o;
  insert into public.event_log (kind, player_id, details)
  values ('auktion_npc', v_owner, jsonb_build_object('auftrag', o.id, 'hafen', o.port_id, 'ware', o.item_type, 'menge', p_qty, 'gold', v_net));
  return jsonb_build_object('owner', v_owner, 'net', v_net, 'left', o.remaining, 'total', o.total, 'earned', o.earned,
    'ownerGold', (select gold from public.players where id = v_owner));
end;
$$;

-- Abgelaufene Aufträge zurückgeben, sehr alte löschen. Rückgabe: Anzahl.
create or replace function public.auction_expire()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  o public.auction_orders;
  v_n integer := 0;
begin
  for r in select id, owner_id from public.auction_orders
            where status = 'offen' and expires_at <= now() order by owner_id limit 200
  loop
    perform 1 from public.players where id = r.owner_id for update;
    select * into o from public.auction_orders where id = r.id and status = 'offen' for update;
    if found then
      perform public._auction_close(o, 'abgelaufen');
      v_n := v_n + 1;
    end if;
  end loop;
  delete from public.auction_orders where status <> 'offen' and closed_at < now() - interval '7 days';
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------
-- Umladen
-- ---------------------------------------------------------------------

-- p_qty > 0: Hafenlager -> Laderaum, p_qty < 0: zurück ins Hafenlager
create or replace function public.cargo_move(p_id uuid, p_item text, p_qty integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  t public.item_types;
  v_n integer := abs(p_qty);
  v_room integer;
begin
  if p_qty is null or p_qty = 0 or v_n > 1000 then
    raise exception 'Bitte zwischen 1 und 1000 Stück.';
  end if;
  s := public._ship_in_port(p_id);
  select * into t from public.item_types where id = p_item;
  if not found or t.category not in ('nahrung', 'rohstoff', 'bauteil', 'handelsware') then
    raise exception 'In den Laderaum kommen nur Handelswaren.';
  end if;
  if p_qty > 0 then
    v_room := (select cargo_capacity from public.ship_types where id = s.ship_type) - public._cargo_aboard(p_id, s.id);
    if v_n > v_room then
      raise exception 'Im Laderaum ist nur noch Platz für % Stück.', greatest(0, v_room);
    end if;
    perform public._item_take(p_id, p_item, v_n, s.port_id, null);
    perform public._item_add(p_id, p_item, v_n, null, s.id);
  else
    perform public._item_take(p_id, p_item, v_n, null, s.id);
    perform public._item_add(p_id, p_item, v_n, s.port_id, null);
  end if;
  return public.port_state(p_id) || jsonb_build_object('message', format('%s × %s %s.', v_n, t.name,
    case when p_qty > 0 then 'an Bord gebracht' else 'ins Hafenlager gebracht' end));
end;
$$;

-- ---------------------------------------------------------------------
-- Rechte: Nur der Spielserver darf die Funktionen aufrufen
-- ---------------------------------------------------------------------

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.auction_view(uuid)',
    'public.auction_place(uuid, text, text, text, integer, integer, integer, integer, integer)',
    'public.auction_take(uuid, uuid, integer, integer)',
    'public.auction_cancel(uuid, uuid)',
    'public._auction_close(public.auction_orders, text)',
    'public.auction_offers()',
    'public.auction_npc(uuid, integer, integer, integer)',
    'public.auction_expire()',
    'public.cargo_move(uuid, text, integer)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
