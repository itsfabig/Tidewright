-- =====================================================================
-- Migration 2: Erster Hafen mit Markt (Phase 4 aus docs/konzept.md)
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher muss Migration 1 (20261220000000_...) gelaufen
-- sein. Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
--
-- Neu:
--  * Markt je Hafen mit Händlerbestand. Der Preis steigt, wenn Ware knapp
--    ist, und fällt, wenn viel da ist. Der Bestand erholt sich mit der Zeit.
--  * Werft: Rumpf und Takelage reparieren (Planken, Segeltuch, Arbeitslohn).
--  * Ausrüstung: Munition und Proviant an Bord laden, Mannschaft anheuern.
--  * Ausfahrten: Schaden, Mannschaftsverluste und verschossene Munition
--    aus dem Gefecht werden am gespeicherten Schiff verbucht.
--
-- Wie in Migration 1 gilt: Nur der Spielserver (service_role) schreibt,
-- jede Aktion ist eine SQL-Funktion und damit eine Transaktion. Fehler,
-- die der Spieler sehen soll, kommen als "raise exception" (SQLSTATE P0001)
-- mit deutschem Text zurück.
--
-- Die Spielregeln (Preise, Kosten, Mindestwerte) stehen auch in
-- src/port/rules.js, damit der Browser Preise vorab anzeigen kann.
-- Wer hier eine Zahl ändert, ändert sie dort mit.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Stammdaten erweitern
-- ---------------------------------------------------------------------

-- Neue Kategorie für reine Handelswaren
alter table public.item_types drop constraint if exists item_types_category_check;
alter table public.item_types add constraint item_types_category_check
  check (category in ('rohstoff', 'bauteil', 'kanone', 'segel', 'proviant', 'munition', 'handelsware'));

-- Grundpreis jeder Ware in Gold
alter table public.item_types add column if not exists base_price integer not null default 10;
alter table public.item_types drop constraint if exists item_types_base_price_check;
alter table public.item_types add constraint item_types_base_price_check check (base_price > 0);

insert into public.item_types (id, name, category, weight, stackable) values
  ('holz',   'Holz',   'rohstoff',    2, true),
  ('eisen',  'Eisen',  'rohstoff',    3, true),
  ('hanf',   'Hanf',   'rohstoff',    1, true),
  ('zucker', 'Zucker', 'handelsware', 1, true),
  ('rum',    'Rum',    'handelsware', 1, true),
  ('tabak',  'Tabak',  'handelsware', 1, true)
on conflict (id) do nothing;

update public.item_types t set base_price = v.price
from (values
  ('rundkugel', 1), ('kettenkugel', 2), ('kartaetsche', 1),
  ('planken', 12), ('segeltuch', 10), ('proviant', 3),
  ('holz', 6), ('eisen', 14), ('hanf', 5),
  ('zucker', 15), ('rum', 28), ('tabak', 22)
) as v(id, price)
where t.id = v.id;

-- Schiffstypen: Mannschaft, Munitions- und Proviantraum
alter table public.ship_types add column if not exists crew_max integer not null default 220;
alter table public.ship_types add column if not exists ammo_capacity integer not null default 240;
alter table public.ship_types add column if not exists provisions_capacity integer not null default 20;

-- Schiffe merken sich ihre Mannschaft
alter table public.ships add column if not exists crew integer not null default 220;
alter table public.ships drop constraint if exists ships_crew_check;
alter table public.ships add constraint ships_crew_check check (crew >= 0);

-- ---------------------------------------------------------------------
-- Markt: ein Händler je Hafen und Ware
-- ---------------------------------------------------------------------

create table if not exists public.market (
  port_id       text not null references public.ports (id),
  item_type     text not null references public.item_types (id),
  stock         integer not null check (stock >= 0),     -- Bestand des Händlers
  target_stock  integer not null check (target_stock > 0), -- dahin erholt er sich
  price_factor  real not null default 1,                 -- Hafen-Aufschlag (später je Hafen verschieden)
  updated_at    timestamptz not null default now(),
  primary key (port_id, item_type)
);

insert into public.market (port_id, item_type, stock, target_stock) values
  ('port_royal', 'rundkugel',   2000, 2000),
  ('port_royal', 'kettenkugel',  800,  800),
  ('port_royal', 'kartaetsche',  800,  800),
  ('port_royal', 'planken',      200,  200),
  ('port_royal', 'segeltuch',    150,  150),
  ('port_royal', 'proviant',     400,  400),
  ('port_royal', 'holz',         300,  300),
  ('port_royal', 'eisen',        150,  150),
  ('port_royal', 'hanf',         250,  250),
  ('port_royal', 'zucker',       200,  200),
  ('port_royal', 'rum',          120,  120),
  ('port_royal', 'tabak',        100,  100)
on conflict (port_id, item_type) do nothing;

alter table public.market enable row level security;
revoke insert, update, delete, truncate, references, trigger on public.market from anon, authenticated;
grant select on public.market to anon, authenticated;
grant all on public.market to service_role;
drop policy if exists "Markt lesen" on public.market;
create policy "Markt lesen" on public.market for select using (true);

-- ---------------------------------------------------------------------
-- Hilfsfunktionen (intern, nur von den Funktionen unten benutzt)
-- ---------------------------------------------------------------------

-- Händlerbestand nach der Erholung seit updated_at (Zeitkonstante 6 Stunden)
create or replace function public._market_stock(p_stock integer, p_target integer, p_updated timestamptz)
returns integer
language sql
stable
set search_path = ''
as $$
  select round(p_target + (p_stock - p_target)
         * exp(-greatest(0, extract(epoch from (now() - p_updated))) / 3600.0 / 6))::integer;
$$;

-- Marktpreis eines Stücks (wie unitPrice in src/port/rules.js)
create or replace function public._unit_price(p_base integer, p_stock numeric, p_target integer, p_factor real)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select round(p_base * p_factor::numeric
         * least(3.0, greatest(0.35, power(p_target::numeric / greatest(p_stock, 1), 0.6))), 2);
$$;

-- Marktzeile sperren und den erholten Bestand festschreiben
create or replace function public._market_lock(p_port text, p_item text)
returns public.market
language plpgsql
set search_path = ''
as $$
declare
  r public.market;
  v_stock integer;
begin
  select * into r from public.market where port_id = p_port and item_type = p_item for update;
  if not found then
    raise exception 'Diese Ware wird hier nicht gehandelt.';
  end if;
  v_stock := public._market_stock(r.stock, r.target_stock, r.updated_at);
  -- Nur bei echter Änderung festschreiben, sonst würde die Erholung nie vorankommen
  if v_stock <> r.stock then
    update public.market set stock = v_stock, updated_at = now()
     where port_id = p_port and item_type = p_item
     returning * into r;
  end if;
  return r;
end;
$$;

-- Kaufpreis für p_qty Stück (Preis in der Mitte der Menge plus 10 %)
create or replace function public._buy_total(r public.market, p_qty integer)
returns bigint
language sql
stable
set search_path = ''
as $$
  select ceil(round(public._unit_price(t.base_price, r.stock - p_qty / 2.0, r.target_stock, r.price_factor) * 1.1, 2) * p_qty)::bigint
  from public.item_types t where t.id = r.item_type;
$$;

-- Verkaufserlös für p_qty Stück (Preis in der Mitte der Menge minus 10 %)
create or replace function public._sell_total(r public.market, p_qty integer)
returns bigint
language sql
stable
set search_path = ''
as $$
  select floor(round(public._unit_price(t.base_price, r.stock + p_qty / 2.0, r.target_stock, r.price_factor) * 0.9, 2) * p_qty)::bigint
  from public.item_types t where t.id = r.item_type;
$$;

-- Menge eines Gegenstands an einem Ort (Hafenlager oder Schiff)
create or replace function public._item_count(p_owner uuid, p_item text, p_port text, p_ship uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(quantity), 0)::integer from public.items
   where owner_id = p_owner and item_type = p_item
     and port_id is not distinct from p_port and ship_id is not distinct from p_ship;
$$;

-- Gegenstände an einen Ort legen (stapeln, falls schon etwas da ist)
create or replace function public._item_add(p_owner uuid, p_item text, p_qty integer, p_port text, p_ship uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_qty <= 0 then return; end if;
  select id into v_id from public.items
   where owner_id = p_owner and item_type = p_item
     and port_id is not distinct from p_port and ship_id is not distinct from p_ship
   order by quantity desc limit 1 for update;
  if found then
    update public.items set quantity = quantity + p_qty where id = v_id;
  else
    insert into public.items (item_type, owner_id, quantity, port_id, ship_id)
    values (p_item, p_owner, p_qty, p_port, p_ship);
  end if;
end;
$$;

-- Gegenstände von einem Ort nehmen. Wirft einen Fehler, wenn zu wenig da ist.
create or replace function public._item_take(p_owner uuid, p_item text, p_qty integer, p_port text, p_ship uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  r record;
  v_left integer := p_qty;
begin
  if p_qty <= 0 then return; end if;
  for r in select id, quantity from public.items
            where owner_id = p_owner and item_type = p_item
              and port_id is not distinct from p_port and ship_id is not distinct from p_ship
            order by quantity for update
  loop
    exit when v_left = 0;
    if r.quantity <= v_left then
      delete from public.items where id = r.id;
      v_left := v_left - r.quantity;
    else
      update public.items set quantity = quantity - v_left where id = r.id;
      v_left := 0;
    end if;
  end loop;
  if v_left > 0 then
    raise exception 'Davon ist nicht genug da.';
  end if;
end;
$$;

-- Ware beim Händler kaufen: Gold abziehen, Bestand verringern. Rückgabe: Preis.
-- Die Ware selbst legt der Aufrufer an den gewünschten Ort.
create or replace function public._market_buy(p_id uuid, p_port text, p_item text, p_qty integer)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  r public.market;
  v_cost bigint;
  v_gold bigint;
begin
  if p_qty <= 0 then return 0; end if;
  r := public._market_lock(p_port, p_item);
  if r.stock < p_qty then
    raise exception 'Der Händler hat nur noch % Stück.', r.stock;
  end if;
  v_cost := public._buy_total(r, p_qty);
  select gold into v_gold from public.players where id = p_id;
  if v_gold < v_cost then
    raise exception 'Das kostet % Gold, du hast nur %.', v_cost, v_gold;
  end if;
  update public.players set gold = gold - v_cost where id = p_id;
  update public.market set stock = stock - p_qty, updated_at = now()
   where port_id = p_port and item_type = p_item;
  return v_cost;
end;
$$;

-- Spieler sperren (alle Aktionen eines Spielers laufen so nacheinander)
-- und sein aktives Schiff liefern, das im Hafen liegen muss.
create or replace function public._ship_in_port(p_id uuid)
returns public.ships
language plpgsql
set search_path = ''
as $$
declare
  v_ship uuid;
  s public.ships;
begin
  select active_ship into v_ship from public.players where id = p_id for update;
  if not found then
    raise exception 'Spieler nicht gefunden.';
  end if;
  select * into s from public.ships where id = v_ship and owner_id = p_id for update;
  if not found then
    raise exception 'Du hast kein aktives Schiff.';
  end if;
  if s.status <> 'im_hafen' or s.port_id is null then
    raise exception 'Dein Schiff ist gerade auf See.';
  end if;
  return s;
end;
$$;

-- ---------------------------------------------------------------------
-- Profil und Hafenansicht
-- ---------------------------------------------------------------------

-- Profil um Mannschaft, Laderaum und Hafennamen erweitert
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

-- Alles, was die Hafen-Oberfläche braucht: Profil, Hafen und Markt
-- (Markt mit erholtem Bestand, ohne etwas zu schreiben)
create or replace function public.port_state(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with here as (
    select coalesce(s.port_id, p.home_port) as port_id
    from public.players p left join public.ships s on s.id = p.active_ship
    where p.id = p_id
  )
  select jsonb_build_object(
    'profile', public.player_profile(p_id),
    'port', (select jsonb_build_object('id', po.id, 'name', po.name) from public.ports po, here where po.id = here.port_id),
    'market', coalesce((
      select jsonb_agg(jsonb_build_object(
        'item', m.item_type, 'name', t.name, 'category', t.category,
        'base', t.base_price, 'factor', m.price_factor,
        'stock', public._market_stock(m.stock, m.target_stock, m.updated_at),
        'target', m.target_stock
      ) order by t.category, t.name)
      from public.market m join public.item_types t on t.id = m.item_type, here
      where m.port_id = here.port_id), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------
-- Aktionen im Hafen (je eine Transaktion). Rückgabe: port_state + Meldung.
-- ---------------------------------------------------------------------

-- Handeln: p_qty > 0 kaufen (ins Hafenlager), p_qty < 0 verkaufen (aus dem Hafenlager)
create or replace function public.market_trade(p_id uuid, p_item text, p_qty integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  r public.market;
  v_qty integer := abs(p_qty);
  v_gold bigint;
  v_name text;
begin
  if p_qty = 0 or v_qty > 1000 then
    raise exception 'Bitte zwischen 1 und 1000 Stück handeln.';
  end if;
  s := public._ship_in_port(p_id);
  select name into v_name from public.item_types where id = p_item;
  if p_qty > 0 then
    v_gold := public._market_buy(p_id, s.port_id, p_item, v_qty);
    perform public._item_add(p_id, p_item, v_qty, s.port_id, null);
  else
    perform public._item_take(p_id, p_item, v_qty, s.port_id, null);
    r := public._market_lock(s.port_id, p_item);
    v_gold := public._sell_total(r, v_qty);
    update public.players set gold = gold + v_gold where id = p_id;
    update public.market set stock = stock + v_qty, updated_at = now()
     where port_id = s.port_id and item_type = p_item;
  end if;
  insert into public.event_log (kind, player_id, details)
  values (case when p_qty > 0 then 'kauf' else 'verkauf' end, p_id,
          jsonb_build_object('hafen', s.port_id, 'ware', p_item, 'menge', v_qty, 'gold', v_gold));
  return public.port_state(p_id) || jsonb_build_object('message',
    case when p_qty > 0 then format('%s × %s für %s Gold gekauft.', v_qty, v_name, v_gold)
         else format('%s × %s für %s Gold verkauft.', v_qty, v_name, v_gold) end);
end;
$$;

-- Werft: p_kind 'hull' (Rumpf, braucht Planken) oder 'rig' (Takelage, braucht Segeltuch),
-- um p_pct Prozentpunkte (höchstens bis 100). Material kommt aus dem Hafenlager,
-- fehlendes wird beim Händler dazugekauft. Dazu 1 Gold Arbeitslohn pro Prozentpunkt.
create or replace function public.ship_repair(p_id uuid, p_kind text, p_pct integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_item text;
  v_now integer;
  v_pct integer;
  v_need integer;
  v_have integer;
  v_bought bigint := 0;
  v_labour integer;
  v_gold bigint;
begin
  if p_kind not in ('hull', 'rig') then
    raise exception 'Unbekannte Reparatur.';
  end if;
  s := public._ship_in_port(p_id);
  v_item := case when p_kind = 'hull' then 'planken' else 'segeltuch' end;
  v_now := case when p_kind = 'hull' then s.hull else s.rig end;
  v_pct := least(greatest(coalesce(p_pct, 0), 0), 100 - v_now);
  if v_pct <= 0 then
    raise exception 'Da gibt es nichts zu reparieren.';
  end if;
  v_need := ceil(v_pct / 10.0);
  v_have := least(v_need, public._item_count(p_id, v_item, s.port_id, null));
  perform public._item_take(p_id, v_item, v_have, s.port_id, null);
  v_bought := public._market_buy(p_id, s.port_id, v_item, v_need - v_have);
  v_labour := v_pct * 1;
  select gold into v_gold from public.players where id = p_id;
  if v_gold < v_labour then
    raise exception 'Der Arbeitslohn kostet % Gold, du hast nur %.', v_labour, v_gold;
  end if;
  update public.players set gold = gold - v_labour where id = p_id;
  if p_kind = 'hull' then
    update public.ships set hull = hull + v_pct where id = s.id;
  else
    update public.ships set rig = rig + v_pct where id = s.id;
  end if;
  insert into public.event_log (kind, player_id, details)
  values ('reparatur', p_id, jsonb_build_object('schiff', s.id, 'art', p_kind, 'prozent', v_pct,
          'material', v_need, 'aus_lager', v_have, 'gold', v_labour + v_bought));
  return public.port_state(p_id) || jsonb_build_object('message',
    format('%s um %s %% repariert: %s %s, %s Gold.',
           case when p_kind = 'hull' then 'Rumpf' else 'Takelage' end, v_pct, v_need,
           case when p_kind = 'hull' then 'Planken' else 'Segeltuch' end, v_labour + v_bought));
end;
$$;

-- Ausrüsten: Munition oder Proviant an Bord nehmen (p_qty > 0) oder ins Hafenlager
-- bringen (p_qty < 0). Mit p_buy wird, was im Lager fehlt, beim Händler gekauft.
create or replace function public.ship_load(p_id uuid, p_item text, p_qty integer, p_buy boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  t public.ship_types;
  v_cat text;
  v_name text;
  v_qty integer := abs(p_qty);
  v_room integer;
  v_have integer;
  v_cost bigint := 0;
begin
  if p_qty = 0 or v_qty > 1000 then
    raise exception 'Bitte zwischen 1 und 1000 Stück.';
  end if;
  s := public._ship_in_port(p_id);
  select * into t from public.ship_types where id = s.ship_type;
  select category, name into v_cat, v_name from public.item_types where id = p_item;
  if v_cat is null or v_cat not in ('munition', 'proviant') then
    raise exception 'An Bord kommen nur Munition und Proviant.';
  end if;

  if p_qty < 0 then
    perform public._item_take(p_id, p_item, v_qty, null, s.id);
    perform public._item_add(p_id, p_item, v_qty, s.port_id, null);
    return public.port_state(p_id) || jsonb_build_object('message', format('%s × %s ins Hafenlager gebracht.', v_qty, v_name));
  end if;

  -- Platz an Bord: Munition teilt sich einen Raum, Proviant hat einen eigenen
  if v_cat = 'munition' then
    v_room := t.ammo_capacity - coalesce((
      select sum(i.quantity) from public.items i join public.item_types it on it.id = i.item_type
       where i.owner_id = p_id and i.ship_id = s.id and it.category = 'munition'), 0);
  else
    v_room := t.provisions_capacity - public._item_count(p_id, p_item, null, s.id);
  end if;
  if v_room <= 0 then
    raise exception 'An Bord ist kein Platz mehr dafür.';
  end if;
  v_qty := least(v_qty, v_room);

  v_have := least(v_qty, public._item_count(p_id, p_item, s.port_id, null));
  if v_have < v_qty and not coalesce(p_buy, false) then
    raise exception 'Im Hafenlager sind nur % Stück.', v_have;
  end if;
  perform public._item_take(p_id, p_item, v_have, s.port_id, null);
  v_cost := public._market_buy(p_id, s.port_id, p_item, v_qty - v_have);
  perform public._item_add(p_id, p_item, v_qty, null, s.id);
  if v_cost > 0 then
    insert into public.event_log (kind, player_id, details)
    values ('kauf', p_id, jsonb_build_object('hafen', s.port_id, 'ware', p_item, 'menge', v_qty - v_have, 'gold', v_cost, 'an_bord', true));
  end if;
  return public.port_state(p_id) || jsonb_build_object('message',
    format('%s × %s an Bord genommen%s.', v_qty, v_name,
           case when v_cost > 0 then format(', davon %s gekauft für %s Gold', v_qty - v_have, v_cost) else '' end));
end;
$$;

-- Mannschaft: p_count > 0 anheuern (1 Gold Handgeld pro Kopf), p_count < 0 abmustern
create or replace function public.crew_hire(p_id uuid, p_count integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_max integer;
  v_n integer;
  v_gold bigint;
begin
  s := public._ship_in_port(p_id);
  select crew_max into v_max from public.ship_types where id = s.ship_type;
  if p_count > 0 then
    v_n := least(p_count, v_max - s.crew);
    if v_n <= 0 then
      raise exception 'Die Mannschaft ist schon vollzählig.';
    end if;
    select gold into v_gold from public.players where id = p_id;
    if v_gold < v_n then
      raise exception 'Das Handgeld kostet % Gold, du hast nur %.', v_n, v_gold;
    end if;
    update public.players set gold = gold - v_n where id = p_id;
    update public.ships set crew = crew + v_n where id = s.id;
    insert into public.event_log (kind, player_id, details)
    values ('anheuern', p_id, jsonb_build_object('schiff', s.id, 'anzahl', v_n, 'gold', v_n));
    return public.port_state(p_id) || jsonb_build_object('message', format('%s Matrosen für %s Gold angeheuert.', v_n, v_n));
  elsif p_count < 0 then
    v_n := least(-p_count, s.crew);
    update public.ships set crew = crew - v_n where id = s.id;
    return public.port_state(p_id) || jsonb_build_object('message', format('%s Matrosen abgemustert.', v_n));
  end if;
  raise exception 'Wie viele Matrosen?';
end;
$$;

-- Notversorgung für Kapitäne mit weniger als 50 Gold: Rumpf und Takelage bis 25 %,
-- Mindestbesatzung und Proviant für eine Ausfahrt, kostenlos. So bleibt niemand
-- dauerhaft im Hafen hängen.
create or replace function public.port_aid(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_max integer;
  v_gold bigint;
  v_crew integer;
  v_food integer;
begin
  s := public._ship_in_port(p_id);
  select gold into v_gold from public.players where id = p_id;
  if v_gold >= 50 then
    raise exception 'Die Hafenbehörde hilft nur Kapitänen mit weniger als 50 Gold.';
  end if;
  select crew_max into v_max from public.ship_types where id = s.ship_type;
  v_crew := greatest(s.crew, ceil(v_max * 0.3)::integer);
  update public.ships
     set hull = greatest(hull, 25), rig = greatest(rig, 25), crew = v_crew
   where id = s.id;
  v_food := ceil(v_crew / 50.0)::integer - public._item_count(p_id, 'proviant', null, s.id);
  perform public._item_add(p_id, 'proviant', v_food, null, s.id);
  insert into public.event_log (kind, player_id, details)
  values ('notversorgung', p_id, jsonb_build_object('schiff', s.id));
  return public.port_state(p_id) || jsonb_build_object('message',
    'Die Hafenbehörde hat dein Schiff notdürftig geflickt, Matrosen und Proviant gestellt.');
end;
$$;

-- ---------------------------------------------------------------------
-- Ausfahrten: auslaufen und Gefecht verbuchen
-- ---------------------------------------------------------------------

-- Auslaufen: prüft die Seetüchtigkeit, verbraucht Proviant (1 pro angefangene
-- 50 Mann) und setzt das Schiff auf "auf_see". Rückgabe: Zustand fürs Gefecht.
create or replace function public.start_sortie(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_max integer;
  v_food integer;
  v_have integer;
begin
  s := public._ship_in_port(p_id);
  select crew_max into v_max from public.ship_types where id = s.ship_type;
  if s.hull < 10 then
    raise exception 'Rumpf nur % %%. Lass ihn in der Werft reparieren (mindestens 10 %%).', s.hull;
  end if;
  if s.rig < 10 then
    raise exception 'Takelage nur % %%. Lass sie in der Werft reparieren (mindestens 10 %%).', s.rig;
  end if;
  if s.crew < ceil(v_max * 0.3) then
    raise exception 'Nur % Mann an Bord. Heuere Matrosen an (mindestens %).', s.crew, ceil(v_max * 0.3)::integer;
  end if;
  v_food := ceil(s.crew / 50.0)::integer;
  v_have := public._item_count(p_id, 'proviant', null, s.id);
  if v_have < v_food then
    raise exception 'Für % Mann brauchst du % Proviant an Bord, es sind nur %.', s.crew, v_food, v_have;
  end if;
  perform public._item_take(p_id, 'proviant', v_food, null, s.id);
  update public.ships set status = 'auf_see' where id = s.id;
  update public.players set last_seen = now() where id = p_id;
  insert into public.event_log (kind, player_id, details)
  values ('auslaufen', p_id, jsonb_build_object('schiff', s.id, 'proviant', v_food));
  return jsonb_build_object(
    'ship', s.id, 'hull', s.hull, 'rig', s.rig, 'crew', s.crew, 'crewMax', v_max,
    'ammo', jsonb_build_object(
      'rundkugel',   public._item_count(p_id, 'rundkugel',   null, s.id),
      'kettenkugel', public._item_count(p_id, 'kettenkugel', null, s.id),
      'kartaetsche', public._item_count(p_id, 'kartaetsche', null, s.id)),
    'profile', public.player_profile(p_id));
end;
$$;

-- Gefecht verbuchen: Zustand nach dem Gefecht (höchstens so gut wie beim Auslaufen),
-- übrige Munition, Ausgang ('sieg', 'niederlage', 'flucht') und Belohnung.
-- Wirkt nur, wenn das Schiff noch auf See ist (kein doppeltes Verbuchen).
-- Rückgabe: Profil, oder null, wenn es nichts zu verbuchen gab.
create or replace function public.finish_sortie(
  p_id uuid, p_ship uuid, p_hull integer, p_rig integer, p_crew integer,
  p_ammo jsonb, p_outcome text, p_gold integer, p_details jsonb default '{}'::jsonb)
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
  v_used jsonb := '{}'::jsonb;
begin
  if p_outcome not in ('sieg', 'niederlage', 'flucht') then
    raise exception 'Unbekannter Ausgang: %', p_outcome;
  end if;
  if p_gold < 0 or p_gold > 10000 then
    raise exception 'Belohnung ausserhalb des erlaubten Bereichs: %', p_gold;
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

  -- Schaden bleibt. Das Schiff kehrt in seinen Hafen zurück (versenkte Starterschiffe
  -- werden abgeschleppt, bis es Wracks und Versicherung gibt).
  update public.ships
     set hull = least(hull, greatest(0, p_hull)),
         rig  = least(rig,  greatest(0, p_rig)),
         crew = least(crew, greatest(0, p_crew)),
         status = 'im_hafen',
         port_id = coalesce(port_id, (select home_port from public.players where id = p_id))
   where id = s.id;

  update public.players
     set wins   = wins   + case when p_outcome = 'sieg' then 1 else 0 end,
         losses = losses + case when p_outcome = 'niederlage' then 1 else 0 end,
         gold   = gold + p_gold,
         last_seen = now()
   where id = p_id;

  insert into public.event_log (kind, player_id, details)
  values (p_outcome, p_id, p_details || jsonb_build_object(
    'gold', p_gold, 'schiff', s.id, 'rumpf', p_hull, 'takelage', p_rig, 'mannschaft', p_crew, 'munition', v_used));
  return public.player_profile(p_id);
end;
$$;

-- Nach einem Absturz des Spielservers: Schiffe, die noch "auf See" stehen,
-- zurück in den Hafen holen (mit dem Zustand vom Auslaufen). Der Server ruft
-- das beim Start auf. Rückgabe: Anzahl der Schiffe.
create or replace function public.release_ships()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.ships set status = 'im_hafen' where status = 'auf_see';
  get diagnostics v_n = row_count;
  return v_n;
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
    'public._market_stock(integer, integer, timestamptz)',
    'public._unit_price(integer, numeric, integer, real)',
    'public._market_lock(text, text)',
    'public._buy_total(public.market, integer)',
    'public._sell_total(public.market, integer)',
    'public._item_count(uuid, text, text, uuid)',
    'public._item_add(uuid, text, integer, text, uuid)',
    'public._item_take(uuid, text, integer, text, uuid)',
    'public._market_buy(uuid, text, text, integer)',
    'public._ship_in_port(uuid)',
    'public.player_profile(uuid)',
    'public.port_state(uuid)',
    'public.market_trade(uuid, text, integer)',
    'public.ship_repair(uuid, text, integer)',
    'public.ship_load(uuid, text, integer, boolean)',
    'public.crew_hire(uuid, integer)',
    'public.port_aid(uuid)',
    'public.start_sortie(uuid)',
    'public.finish_sortie(uuid, uuid, integer, integer, integer, jsonb, text, integer, jsonb)',
    'public.release_ships()'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
