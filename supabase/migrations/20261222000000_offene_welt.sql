-- =====================================================================
-- Migration 4: Offene Welt mit fünf Inseln und Laderaum
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 3 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 4".
--
-- Neu:
--  * Vier weitere Häfen (Eichenholm, Eisenfels, Zuckerbucht, Fischerhuk)
--    mit ihren Koordinaten auf der Karte, Port Royal bekommt seine.
--  * Nahrung als neue Warenkategorie: Fisch und Getreide.
--  * Laderaum: Schiffe tragen Handelswaren (100 Stück bei der Fregatte).
--  * world_state: Hier speichert der Spielserver die Inselwirtschaft
--    (Lagerbestände und Bevölkerung aller Inseln) als JSON.
--  * world_trade: Handel zu Preisen, die der Spielserver aus den echten
--    Lagerbeständen der Insel berechnet. Die Datenbank prüft Gold,
--    Laderaum und Hafen und bucht Ware und Gold in einer Transaktion.
--  * end_voyage: Eine Fahrt ist vorbei (angelegt, besiegt, geflohen):
--    Schaden, Munition, Ladung, Siege, Kopfgeld und der neue Hafen werden
--    gespeichert.
--
-- Wie bisher gilt: Nur der Spielserver (service_role) schreibt, jede Aktion
-- ist eine SQL-Funktion und damit eine Transaktion. Fehler für den Spieler
-- kommen als "raise exception" mit deutschem Text zurück.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Häfen (Koordinaten wie in src/world/map.js)
-- ---------------------------------------------------------------------

insert into public.ports (id, name, x, y, safe_zone) values
  ('port_royal',  'Port Royal',  3200, 1640, true),
  ('eichenholm',  'Eichenholm',  4720, 2732, true),
  ('eisenfels',   'Eisenfels',   4205, 4647, true),
  ('zuckerbucht', 'Zuckerbucht', 2212, 4622, true),
  ('fischerhuk',  'Fischerhuk',  1661, 2726, true)
on conflict (id) do update set name = excluded.name, x = excluded.x, y = excluded.y, safe_zone = excluded.safe_zone;

-- ---------------------------------------------------------------------
-- Waren: Nahrung
-- ---------------------------------------------------------------------

alter table public.item_types drop constraint if exists item_types_category_check;
alter table public.item_types add constraint item_types_category_check
  check (category in ('rohstoff', 'bauteil', 'kanone', 'segel', 'proviant', 'munition', 'handelsware', 'nahrung'));

insert into public.item_types (id, name, category, weight, stackable, base_price) values
  ('fisch',    'Fisch',    'nahrung', 1, true, 4),
  ('getreide', 'Getreide', 'nahrung', 1, true, 5)
on conflict (id) do update set name = excluded.name, category = excluded.category, base_price = excluded.base_price;

-- Die alte Markttabelle (Migration 2) bleibt als Reserve bestehen. Die Preise
-- macht jetzt der Spielserver. Damit Werft und Ausrüstung in jedem Hafen
-- funktionieren, bekommt jeder Hafen dort eine Zeile je Ware.
insert into public.market (port_id, item_type, stock, target_stock)
select p.id, t.id, 500, 500
from public.ports p cross join public.item_types t
where t.category in ('rohstoff', 'bauteil', 'proviant', 'munition', 'handelsware', 'nahrung')
on conflict (port_id, item_type) do nothing;

-- ---------------------------------------------------------------------
-- Laderaum
-- ---------------------------------------------------------------------

alter table public.ship_types add column if not exists cargo_capacity integer not null default 100;
alter table public.ship_types drop constraint if exists ship_types_cargo_capacity_check;
alter table public.ship_types add constraint ship_types_cargo_capacity_check check (cargo_capacity >= 0);
update public.ship_types set cargo_capacity = 100 where id = 'fregatte';

-- ---------------------------------------------------------------------
-- Zustand der Welt (Inselwirtschaft), nur für den Spielserver
-- ---------------------------------------------------------------------

create table if not exists public.world_state (
  id          text primary key,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

alter table public.world_state enable row level security;
revoke all on public.world_state from anon, authenticated;
grant all on public.world_state to service_role;

-- ---------------------------------------------------------------------
-- Hilfsfunktion: Handelswaren im Laderaum eines Schiffs
-- ---------------------------------------------------------------------

create or replace function public._cargo_aboard(p_owner uuid, p_ship uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(i.quantity), 0)::integer
  from public.items i join public.item_types t on t.id = i.item_type
  where i.owner_id = p_owner and i.ship_id = p_ship
    and t.category in ('nahrung', 'rohstoff', 'bauteil', 'handelsware');
$$;

-- ---------------------------------------------------------------------
-- Profil: mit Laderaum
-- ---------------------------------------------------------------------

create or replace function public.player_profile(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'gold', p.gold,
    'wins', p.wins,
    'losses', p.losses,
    'homePort', p.home_port,
    'activeShip', p.active_ship,
    'ships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'type', s.ship_type, 'typeName', t.name, 'name', s.name,
        'hull', s.hull, 'rig', s.rig, 'crew', s.crew, 'crewMax', t.crew_max,
        'ammoCapacity', t.ammo_capacity, 'provisionsCapacity', t.provisions_capacity,
        'cargoCapacity', t.cargo_capacity,
        'status', s.status, 'port', s.port_id, 'portName', po.name
      ) order by s.created_at)
      from public.ships s
      join public.ship_types t on t.id = s.ship_type
      left join public.ports po on po.id = s.port_id
      where s.owner_id = p.id and s.status <> 'versenkt'), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', i.item_type, 'name', it.name, 'category', it.category, 'quantity', i.quantity,
        'port', i.port_id, 'ship', i.ship_id
      ) order by it.category, it.name)
      from public.items i join public.item_types it on it.id = i.item_type
      where i.owner_id = p.id), '[]'::jsonb)
  )
  from public.players p
  where p.id = p_id;
$$;

-- ---------------------------------------------------------------------
-- Handel in der offenen Welt
-- ---------------------------------------------------------------------

-- p_qty > 0 kaufen, p_qty < 0 verkaufen. p_gold: Preis bzw. Erlös, den der
-- Spielserver aus dem Lager der Insel berechnet hat. p_place: 'hold'
-- (Laderaum des Schiffs, nur Handelswaren) oder 'store' (Hafenlager).
create or replace function public.world_trade(
  p_id uuid, p_port text, p_item text, p_qty integer, p_gold bigint, p_place text default 'hold')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_qty integer := abs(p_qty);
  v_name text;
  v_cat text;
  v_cap integer;
  v_aboard integer;
  v_have bigint;
  v_port text;
  v_ship uuid;
begin
  if p_qty = 0 or v_qty > 1000 then
    raise exception 'Bitte zwischen 1 und 1000 Stück handeln.';
  end if;
  if p_gold is null or p_gold < 0 or p_gold > 1000000 then
    raise exception 'Ungültiger Preis.';
  end if;
  if p_place not in ('hold', 'store') then
    raise exception 'Unbekannter Lagerort.';
  end if;
  s := public._ship_in_port(p_id);
  if s.port_id <> p_port then
    raise exception 'Dein Schiff liegt in einem anderen Hafen.';
  end if;
  select name, category into v_name, v_cat from public.item_types where id = p_item;
  if not found then
    raise exception 'Diese Ware gibt es nicht.';
  end if;

  if p_place = 'hold' then
    if v_cat not in ('nahrung', 'rohstoff', 'bauteil', 'handelsware') then
      raise exception 'In den Laderaum kommen nur Handelswaren.';
    end if;
    v_port := null; v_ship := s.id;
  else
    v_port := s.port_id; v_ship := null;
  end if;

  if p_qty > 0 then
    if p_place = 'hold' then
      select cargo_capacity into v_cap from public.ship_types where id = s.ship_type;
      v_aboard := public._cargo_aboard(p_id, s.id);
      if v_aboard + v_qty > v_cap then
        raise exception 'Im Laderaum ist nur noch Platz für % Stück.', greatest(0, v_cap - v_aboard);
      end if;
    end if;
    select gold into v_have from public.players where id = p_id;
    if v_have < p_gold then
      raise exception 'Das kostet % Gold, du hast nur %.', p_gold, v_have;
    end if;
    update public.players set gold = gold - p_gold where id = p_id;
    perform public._item_add(p_id, p_item, v_qty, v_port, v_ship);
  else
    perform public._item_take(p_id, p_item, v_qty, v_port, v_ship);
    update public.players set gold = gold + p_gold where id = p_id;
  end if;

  insert into public.event_log (kind, player_id, details)
  values (case when p_qty > 0 then 'kauf' else 'verkauf' end, p_id,
          jsonb_build_object('hafen', s.port_id, 'ware', p_item, 'menge', v_qty, 'gold', p_gold, 'ort', p_place));
  return public.port_state(p_id) || jsonb_build_object('message',
    case when p_qty > 0 then format('%s × %s für %s Gold gekauft.', v_qty, v_name, p_gold)
         else format('%s × %s für %s Gold verkauft.', v_qty, v_name, p_gold) end);
end;
$$;

-- ---------------------------------------------------------------------
-- Fahrt beenden
-- ---------------------------------------------------------------------

-- Zustand nach der Fahrt (höchstens so gut wie beim Auslaufen), übrige
-- Munition, Ladung, die ankommt (p_hold, z. B. {"rum": 40}), Siege, Kopfgeld
-- und der Hafen, in dem das Schiff jetzt liegt. Wirkt nur, wenn das Schiff
-- noch auf See ist (kein doppeltes Verbuchen).
-- Rückgabe: Profil, oder null, wenn es nichts zu verbuchen gab.
create or replace function public.end_voyage(
  p_id uuid, p_ship uuid, p_port text, p_hull integer, p_rig integer, p_crew integer,
  p_ammo jsonb, p_hold jsonb, p_wins integer default 0, p_lost boolean default false,
  p_gold integer default 0, p_details jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_item text;
  v_have integer;
  v_left integer;
  v_cap integer;
  v_room integer;
  v_n integer;
  v_used jsonb := '{}'::jsonb;
  v_port text;
begin
  if p_gold < 0 or p_gold > 10000 then
    raise exception 'Belohnung ausserhalb des erlaubten Bereichs: %', p_gold;
  end if;
  if p_wins < 0 or p_wins > 100 then
    raise exception 'Unglaubliche Zahl an Siegen: %', p_wins;
  end if;
  perform 1 from public.players where id = p_id for update;
  select * into s from public.ships where id = p_ship and owner_id = p_id for update;
  if not found or s.status <> 'auf_see' then
    return null;
  end if;

  -- Verschossene Munition von Bord nehmen
  foreach v_item in array array['rundkugel', 'kettenkugel', 'kartaetsche'] loop
    v_have := public._item_count(p_id, v_item, null, s.id);
    v_left := least(v_have, greatest(0, coalesce((p_ammo ->> v_item)::integer, v_have)));
    perform public._item_take(p_id, v_item, v_have - v_left, null, s.id);
    v_used := v_used || jsonb_build_object(v_item, v_have - v_left);
  end loop;

  -- Laderaum: genau das, was ankommt (Beute kommt dazu, Verlorenes ist weg)
  delete from public.items i
   using public.item_types t
   where t.id = i.item_type and i.owner_id = p_id and i.ship_id = s.id
     and t.category in ('nahrung', 'rohstoff', 'bauteil', 'handelsware');
  select cargo_capacity into v_cap from public.ship_types where id = s.ship_type;
  v_room := v_cap;
  for v_item, v_n in
    select h.key, least(greatest(coalesce((h.value #>> '{}')::numeric, 0), 0), 1000)::integer
    from jsonb_each(coalesce(p_hold, '{}'::jsonb)) h
    join public.item_types t on t.id = h.key
    where t.category in ('nahrung', 'rohstoff', 'bauteil', 'handelsware')
  loop
    v_n := least(v_n, v_room);
    if v_n > 0 then
      perform public._item_add(p_id, v_item, v_n, null, s.id);
      v_room := v_room - v_n;
    end if;
  end loop;

  -- Neuer Hafen (unbekannt: Heimathafen)
  select id into v_port from public.ports where id = p_port;
  if v_port is null then
    v_port := coalesce(s.port_id, (select home_port from public.players where id = p_id));
  end if;

  update public.ships
     set hull = least(hull, greatest(0, p_hull)),
         rig  = least(rig,  greatest(0, p_rig)),
         crew = least(crew, greatest(0, p_crew)),
         status = 'im_hafen',
         port_id = v_port
   where id = s.id;

  update public.players
     set wins   = wins + p_wins,
         losses = losses + case when p_lost then 1 else 0 end,
         gold   = gold + p_gold,
         last_seen = now()
   where id = p_id;

  insert into public.event_log (kind, player_id, details)
  values (case when p_lost then 'niederlage' else 'fahrt' end, p_id, p_details || jsonb_build_object(
    'hafen', v_port, 'gold', p_gold, 'siege', p_wins, 'schiff', s.id,
    'rumpf', p_hull, 'takelage', p_rig, 'mannschaft', p_crew, 'munition', v_used, 'ladung', p_hold));
  return public.player_profile(p_id);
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
    'public._cargo_aboard(uuid, uuid)',
    'public.player_profile(uuid)',
    'public.world_trade(uuid, text, text, integer, bigint, text)',
    'public.end_voyage(uuid, uuid, text, integer, integer, integer, jsonb, jsonb, integer, boolean, integer, jsonb)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
