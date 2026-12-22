-- =====================================================================
-- Migration 9: Mannschaft (fest angestellte Kapitäne)
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 8 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 9".
--
-- Neu:
--  * ships.captain: Dieses Schiff führt ein Angestellter. Solange das so ist,
--    kann der Spieler es nicht selbst übernehmen, und sein Zustand steht beim
--    Spielserver (Mannschaft in workshops.data).
--  * crew_apply: Mannschaft speichern und dabei ein Schiff übergeben,
--    zurücknehmen oder verloren geben, alles oder nichts.
--  * workshops_save legt für Spieler ohne Werkstatt einen Eintrag an, damit
--    ihre Fahrten für die Freischaltung zählen.
--
-- Verwalter und Steuermann brauchen diese Migration nicht.
-- =====================================================================

alter table public.ships add column if not exists captain text;

-- ---------------------------------------------------------------------
-- Bestehende Funktionen: Schiffe unter einem Kapitän sind nicht frei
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
        'cargoCapacity', t.cargo_capacity, 'insured', s.insured, 'starter', s.is_starter,
        'status', s.status, 'captain', s.captain, 'port', s.port_id, 'portName', po.name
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

-- Schiff versenkt (siehe Migration 6). Neu: Das nächste Schiff darf keinen Kapitän haben.
create or replace function public.ship_lost(
  p_id uuid, p_ship uuid, p_starter text, p_name text, p_wins integer default 0,
  p_gold integer default 0, p_insurance integer default 0, p_details jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  t public.ship_types;
  v_home text;
  v_next uuid;
  v_payout integer := 0;
  v_replaced boolean := false;
begin
  if p_gold < 0 or p_gold > 10000 then
    raise exception 'Belohnung ausserhalb des erlaubten Bereichs: %', p_gold;
  end if;
  if p_wins < 0 or p_wins > 100 then
    raise exception 'Unglaubliche Zahl an Siegen: %', p_wins;
  end if;
  if p_insurance < 0 or p_insurance > 100000 then
    raise exception 'Versicherungssumme ausserhalb des erlaubten Bereichs: %', p_insurance;
  end if;
  select home_port into v_home from public.players where id = p_id for update;
  select * into s from public.ships where id = p_ship and owner_id = p_id for update;
  if not found or s.status <> 'auf_see' then
    return null;
  end if;

  if s.insured then v_payout := p_insurance; end if;
  delete from public.items where owner_id = p_id and ship_id = s.id;
  update public.ships set status = 'versenkt', port_id = null, hull = 0, rig = 0, crew = 0, insured = false where id = s.id;

  -- Nächstes Schiff: das zuletzt gekaufte im Hafen, sonst eine geschenkte Schaluppe
  select id into v_next from public.ships
   where owner_id = p_id and status = 'im_hafen' and captain is null order by created_at desc limit 1;
  if v_next is null then
    v_replaced := true;
    select * into t from public.ship_types where id = p_starter;
    if not found then
      raise exception 'Unbekannter Schiffstyp: %', p_starter;
    end if;
    insert into public.ships (owner_id, ship_type, name, hull, rig, crew, status, port_id, is_starter)
    values (p_id, t.id, p_name, 100, 100, t.crew_max, 'im_hafen', v_home, true)
    returning id into v_next;
    insert into public.items (item_type, owner_id, quantity, ship_id) values
      ('rundkugel', p_id, 60, v_next), ('kettenkugel', p_id, 10, v_next),
      ('kartaetsche', p_id, 10, v_next), ('proviant', p_id, 4, v_next);
  end if;

  update public.players
     set active_ship = v_next, wins = wins + p_wins, losses = losses + 1,
         gold = gold + p_gold + v_payout, last_seen = now()
   where id = p_id;
  insert into public.event_log (kind, player_id, details)
  values ('schiff_verloren', p_id, p_details || jsonb_build_object(
    'schiff', s.id, 'typ', s.ship_type, 'name', s.name, 'gold', p_gold, 'siege', p_wins,
    'versicherung', v_payout, 'ersatz', v_replaced));
  return jsonb_build_object('profile', public.player_profile(p_id), 'payout', v_payout, 'replaced', v_replaced);
end;
$$;

-- Aktives Schiff verkaufen. Munition und Proviant kommen ins Hafenlager.
create or replace function public.ship_sell(p_id uuid, p_ship uuid, p_gold integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_next uuid;
  r record;
begin
  if p_gold is null or p_gold < 0 or p_gold > 100000 then
    raise exception 'Ungültiger Preis.';
  end if;
  s := public._ship_in_port(p_id);
  if s.id <> p_ship then
    raise exception 'Übernimm zuerst das Kommando auf dem Schiff, das du verkaufen willst.';
  end if;
  if s.is_starter then
    raise exception 'Ein geschenktes Schiff kannst du nicht verkaufen.';
  end if;
  if public._cargo_aboard(p_id, s.id) > 0 then
    raise exception 'Räum zuerst den Laderaum.';
  end if;
  select id into v_next from public.ships
   where owner_id = p_id and status = 'im_hafen' and captain is null and id <> s.id
   order by (port_id = s.port_id) desc, created_at desc limit 1;
  if v_next is null then
    raise exception 'Dein letztes Schiff kannst du nicht verkaufen.';
  end if;
  for r in select item_type, quantity from public.items where owner_id = p_id and ship_id = s.id loop
    perform public._item_add(p_id, r.item_type, r.quantity, s.port_id, null);
  end loop;
  update public.players set gold = gold + p_gold, active_ship = v_next where id = p_id;
  delete from public.ships where id = s.id;            -- nimmt die Gegenstände an Bord mit
  insert into public.event_log (kind, player_id, details)
  values ('schiff_verkauft', p_id, jsonb_build_object('schiff', s.id, 'typ', s.ship_type, 'name', s.name, 'gold', p_gold, 'hafen', s.port_id));
  return public.port_state(p_id) || jsonb_build_object('message', format('%s für %s Gold verkauft.', s.name, p_gold));
end;
$$;

-- Kommando auf einem anderen eigenen Schiff übernehmen
create or replace function public.ship_switch(p_id uuid, p_ship uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
begin
  perform public._ship_in_port(p_id);
  select * into s from public.ships where id = p_ship and owner_id = p_id and status = 'im_hafen' and port_id is not null for update;
  if not found then
    raise exception 'Dieses Schiff liegt nicht im Hafen.';
  end if;
  if s.captain is not null then
    raise exception 'Dieses Schiff führt einer deiner Kapitäne.';
  end if;
  update public.players set active_ship = s.id where id = p_id;
  return public.port_state(p_id) || jsonb_build_object('message', format('Du führst jetzt die %s.', s.name));
end;
$$;

-- ---------------------------------------------------------------------
-- Mannschaft
-- ---------------------------------------------------------------------

-- Mannschaft speichern und Schiffe ändern, alles oder nichts. Der Spieler muss
-- nicht im Hafen sein, ein Schiff kann auch sinken, während er offline ist.
-- p_version, p_gold: wie bei workshop_apply (Migration 7).
-- p_change, höchstens eins davon:
--   {"assign":  {"ship": id, "captain": "2"}}
--   {"release": {"ship": id, "port": "...", "hull": 90, "rig": 90, "crew": 80,
--                "items": {"rundkugel": 50}, "goods": {"holz": 3}}}
--        items: Munition und Proviant, die jetzt an Bord sind. goods: ins Hafenlager.
--   {"lost":    {"ship": id}}
--   {"goods":   {"port": "...", "items": {"rum": 5}}}
create or replace function public.crew_apply(
  p_id uuid, p_version integer, p_data jsonb, p_gold integer default 0,
  p_change jsonb default '{}'::jsonb, p_message text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  w public.workshops;
  c jsonb;
  v_have bigint;
  v_active uuid;
  v_item text;
  v_n integer;
  v_version integer;
begin
  if p_gold is null or p_gold < -1000000 or p_gold > 1000000 then
    raise exception 'Ungültiger Preis.';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or pg_column_size(p_data) > 64000 then
    raise exception 'Ungültige Mannschaft.';
  end if;
  select gold, active_ship into v_have, v_active from public.players where id = p_id for update;
  if not found then
    raise exception 'Spieler nicht gefunden.';
  end if;
  select * into w from public.workshops where owner_id = p_id for update;
  if coalesce(w.version, 0) <> p_version then
    raise exception 'Die Werkstatt hat sich gerade geändert. Bitte noch einmal.';
  end if;
  if v_have < p_gold then
    raise exception 'Das kostet % Gold, du hast nur %.', p_gold, v_have;
  end if;
  update public.players set gold = gold - p_gold where id = p_id;

  c := p_change -> 'assign';
  if jsonb_typeof(c) = 'object' then
    select * into s from public.ships where id = (c ->> 'ship')::uuid and owner_id = p_id for update;
    if not found or s.captain is not null or s.status <> 'im_hafen' or s.id = v_active then
      raise exception 'Dieses Schiff ist nicht frei.';
    end if;
    if public._cargo_aboard(p_id, s.id) > 0 then
      raise exception 'Räum zuerst den Laderaum.';
    end if;
    update public.ships set captain = c ->> 'captain' where id = s.id;
  end if;

  c := p_change -> 'release';
  if jsonb_typeof(c) = 'object' then
    select * into s from public.ships where id = (c ->> 'ship')::uuid and owner_id = p_id and captain is not null for update;
    if not found then
      raise exception 'Dieses Schiff führt kein Kapitän.';
    end if;
    if not exists (select 1 from public.ports where id = c ->> 'port') then
      raise exception 'Diesen Hafen gibt es nicht.';
    end if;
    update public.ships
       set captain = null, port_id = c ->> 'port',
           hull = least(100, greatest(0, (c ->> 'hull')::integer)), rig = least(100, greatest(0, (c ->> 'rig')::integer)),
           crew = least((select crew_max from public.ship_types where id = s.ship_type), greatest(0, (c ->> 'crew')::integer))
     where id = s.id;
    delete from public.items where owner_id = p_id and ship_id = s.id;
    for v_item, v_n in
      select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(c -> 'items', '{}'::jsonb)) e
    loop
      perform public._item_add(p_id, v_item, least(greatest(v_n, 0), 10000), null, s.id);
    end loop;
    for v_item, v_n in
      select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(c -> 'goods', '{}'::jsonb)) e
    loop
      perform public._item_add(p_id, v_item, least(greatest(v_n, 0), 1000), c ->> 'port', null);
    end loop;
  end if;

  c := p_change -> 'lost';
  if jsonb_typeof(c) = 'object' then
    select * into s from public.ships where id = (c ->> 'ship')::uuid and owner_id = p_id and captain is not null for update;
    if not found then
      raise exception 'Dieses Schiff führt kein Kapitän.';
    end if;
    delete from public.items where owner_id = p_id and ship_id = s.id;
    update public.ships
       set status = 'versenkt', port_id = null, hull = 0, rig = 0, crew = 0, insured = false, captain = null
     where id = s.id;
  end if;

  c := p_change -> 'goods';
  if jsonb_typeof(c) = 'object' then
    for v_item, v_n in
      select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(c -> 'items', '{}'::jsonb)) e
    loop
      perform public._item_add(p_id, v_item, least(greatest(v_n, 0), 1000), c ->> 'port', null);
    end loop;
  end if;

  if w.owner_id is null then
    insert into public.workshops (owner_id, port_id, data, version)
    values (p_id, null, p_data, 1)
    returning version into v_version;
  else
    update public.workshops set data = p_data, port_id = null, version = version + 1, updated_at = now()
     where owner_id = p_id
    returning version into v_version;
  end if;

  insert into public.event_log (kind, player_id, details)
  values ('mannschaft', p_id, jsonb_build_object('gold', p_gold, 'aenderung', p_change, 'meldung', p_message));

  return public.port_state(p_id) || jsonb_build_object(
    'workshop', jsonb_build_object('data', p_data, 'version', v_version),
    'message', p_message);
end;
$$;

-- Zwischenstand sichern (siehe Migration 7). Neu: Version 0 legt einen Eintrag an.
create or replace function public.workshops_save(p_rows jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with rows as (
    select * from jsonb_to_recordset(p_rows) as r(owner uuid, version integer, data jsonb) where jsonb_typeof(r.data) = 'object'
  ), saved as (
    update public.workshops w
       set data = r.data, port_id = null, version = w.version + 1, updated_at = now()
      from rows r
     where w.owner_id = r.owner and w.version = r.version
    returning w.owner_id, w.version
  ), created as (
    insert into public.workshops (owner_id, port_id, data, version)
    select r.owner, null, r.data, 1 from rows r join public.players p on p.id = r.owner where r.version = 0
    on conflict (owner_id) do nothing
    returning owner_id, version
  )
  select coalesce(jsonb_agg(jsonb_build_object('owner', a.owner_id, 'version', a.version)), '[]'::jsonb)
  from (select * from saved union all select * from created) a;
$$;

-- ---------------------------------------------------------------------
-- Rechte: Nur der Spielserver darf die Funktionen aufrufen
-- ---------------------------------------------------------------------

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.player_profile(uuid)',
    'public.ship_lost(uuid, uuid, text, text, integer, integer, integer, jsonb)',
    'public.ship_sell(uuid, uuid, integer)',
    'public.ship_switch(uuid, uuid)',
    'public.crew_apply(uuid, integer, jsonb, integer, jsonb, text)',
    'public.workshops_save(jsonb)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
