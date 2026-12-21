-- =====================================================================
-- Migration 6: Schiffsverlust, Versicherung und neue Schiffe
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 5 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 6".
--
-- Neu:
--  * Drei weitere Schiffstypen: Schaluppe, Brigg, Schwere Fregatte.
--  * ship_lost: Das Schiff ist versenkt und bleibt weg, mit allem an Bord.
--    Die Versicherung zahlt, und wer kein Schiff mehr hat, bekommt im
--    Heimathafen kostenlos eine Schaluppe.
--  * ship_buy, ship_sell, ship_insure, ship_switch für die Werft.
--
-- Preise bestimmt der Spielserver (src/config/schiffe.js), die Datenbank
-- prüft Gold, Besitz und Hafen und bucht alles in einer Transaktion.
-- =====================================================================

insert into public.ship_types (id, name, hull_hp, rig_hp, cargo_slots, tradeable, crew_max, ammo_capacity, provisions_capacity, cargo_capacity) values
  ('schaluppe', 'Schaluppe',        100, 100, 4,  true,  80, 150,  8,  60),
  ('brigg',     'Brigg',            100, 100, 6,  true, 140, 280, 14, 160),
  ('schwer',    'Schwere Fregatte', 100, 100, 11, true, 300, 600, 30, 140)
on conflict (id) do update set name = excluded.name, crew_max = excluded.crew_max, ammo_capacity = excluded.ammo_capacity,
  provisions_capacity = excluded.provisions_capacity, cargo_capacity = excluded.cargo_capacity;

-- ---------------------------------------------------------------------
-- Profil: mit Versicherung und Kennzeichen für geschenkte Schiffe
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
-- Verlust
-- ---------------------------------------------------------------------

-- Schiff versenkt: weg mit allem an Bord. p_insurance: Summe, die gezahlt
-- wird, falls das Schiff versichert war. p_gold: Kopfgeld dieser Fahrt.
-- Wirkt nur, wenn das Schiff noch auf See ist (kein doppeltes Verbuchen).
-- Rückgabe: { profile, payout, replaced } oder null.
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
   where owner_id = p_id and status = 'im_hafen' order by created_at desc limit 1;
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

-- ---------------------------------------------------------------------
-- Werft
-- ---------------------------------------------------------------------

-- Neues Schiff kaufen. Es liegt danach im selben Hafen und ist das aktive.
-- Zum Preis gehören Mannschaft, Proviant und Munition für 60 % der Kammern
-- (kleine Häfen haben gar nicht genug Kugeln für ein großes Schiff).
create or replace function public.ship_buy(p_id uuid, p_type text, p_name text, p_gold integer, p_max integer default 5)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  t public.ship_types;
  v_gold bigint;
  v_new uuid;
begin
  if p_gold is null or p_gold <= 0 then
    raise exception 'Ungültiger Preis.';
  end if;
  s := public._ship_in_port(p_id);
  select * into t from public.ship_types where id = p_type;
  if not found then
    raise exception 'Diesen Schiffstyp gibt es nicht.';
  end if;
  if (select count(*) from public.ships where owner_id = p_id and status <> 'versenkt') >= p_max then
    raise exception 'Mehr als % Schiffe kannst du nicht besitzen. Verkauf erst eins.', p_max;
  end if;
  select gold into v_gold from public.players where id = p_id;
  if v_gold < p_gold then
    raise exception 'Das kostet % Gold, du hast nur %.', p_gold, v_gold;
  end if;
  insert into public.ships (owner_id, ship_type, name, hull, rig, crew, status, port_id)
  values (p_id, t.id, p_name, 100, 100, t.crew_max, 'im_hafen', s.port_id)
  returning id into v_new;
  insert into public.items (item_type, owner_id, quantity, ship_id) values
    ('rundkugel',   p_id, floor(t.ammo_capacity * 0.4)::integer, v_new),
    ('kettenkugel', p_id, floor(t.ammo_capacity * 0.1)::integer, v_new),
    ('kartaetsche', p_id, floor(t.ammo_capacity * 0.1)::integer, v_new),
    ('proviant',    p_id, t.provisions_capacity, v_new);
  update public.players set gold = gold - p_gold, active_ship = v_new where id = p_id;
  insert into public.event_log (kind, player_id, details)
  values ('schiff_gekauft', p_id, jsonb_build_object('schiff', v_new, 'typ', t.id, 'name', p_name, 'gold', p_gold, 'hafen', s.port_id));
  return public.port_state(p_id) || jsonb_build_object('message',
    format('%s %s gekauft. Du hast jetzt das Kommando. Mannschaft, Proviant und Munition sind an Bord.', t.name, p_name));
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
   where owner_id = p_id and status = 'im_hafen' and id <> s.id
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

-- Aktives Schiff versichern (gilt bis zum Verlust)
create or replace function public.ship_insure(p_id uuid, p_ship uuid, p_gold integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_gold bigint;
begin
  if p_gold is null or p_gold <= 0 then
    raise exception 'Ungültiger Preis.';
  end if;
  s := public._ship_in_port(p_id);
  if s.id <> p_ship then
    raise exception 'Versichern kannst du nur das Schiff, das du gerade führst.';
  end if;
  if s.insured then
    raise exception 'Dieses Schiff ist schon versichert.';
  end if;
  select gold into v_gold from public.players where id = p_id;
  if v_gold < p_gold then
    raise exception 'Das kostet % Gold, du hast nur %.', p_gold, v_gold;
  end if;
  update public.players set gold = gold - p_gold where id = p_id;
  update public.ships set insured = true where id = s.id;
  insert into public.event_log (kind, player_id, details)
  values ('versichert', p_id, jsonb_build_object('schiff', s.id, 'typ', s.ship_type, 'gold', p_gold));
  return public.port_state(p_id) || jsonb_build_object('message', format('%s ist jetzt versichert.', s.name));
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
  update public.players set active_ship = s.id where id = p_id;
  return public.port_state(p_id) || jsonb_build_object('message', format('Du führst jetzt die %s.', s.name));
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
    'public.player_profile(uuid)',
    'public.ship_lost(uuid, uuid, text, text, integer, integer, integer, jsonb)',
    'public.ship_buy(uuid, text, text, integer, integer)',
    'public.ship_sell(uuid, uuid, integer)',
    'public.ship_insure(uuid, uuid, integer)',
    'public.ship_switch(uuid, uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
