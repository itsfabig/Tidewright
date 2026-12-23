-- =====================================================================
-- Migration 14: Zwei Reiche mit elf Häfen
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 4 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 14".
--
-- Neu:
--  * Sechs weitere Häfen (Kornfelde, Ankerwacht, Rabennest, Goldblatt,
--    Schmugglerbucht, Windrose), die fünf alten liegen an neuen Stellen.
--  * Neue Spieler beginnen mit einer Schaluppe statt einer Fregatte.
--    Schiffe, die es schon gibt, bleiben wie sie sind.
--
-- Diese Datei löscht nichts. Der Neustart der Welt mit leeren Spielständen
-- ist ein eigener Schritt in docs/supabase.md.
-- =====================================================================

-- Koordinaten wie in src/world/map.js (der Test in test/welt.test.js vergleicht beide)
insert into public.ports (id, name, x, y, safe_zone) values
  ('port_royal',      'Port Royal',      3918, 3665, true),
  ('kornfelde',       'Kornfelde',       3436, 1583, true),
  ('eichenholm',      'Eichenholm',      2308, 5470, true),
  ('eisenfels',       'Eisenfels',       5972, 3609, true),
  ('ankerwacht',      'Ankerwacht',      4622, 6796, true),
  ('rabennest',       'Rabennest',       8794, 7976, true),
  ('zuckerbucht',     'Zuckerbucht',     6865, 9286, true),
  ('goldblatt',       'Goldblatt',       7780, 10810, true),
  ('schmugglerbucht', 'Schmugglerbucht', 10993, 9710, true),
  ('fischerhuk',      'Fischerhuk',      10702, 7612, true),
  ('windrose',        'Windrose',        9172, 4383, true)
on conflict (id) do update set name = excluded.name, x = excluded.x, y = excluded.y, safe_zone = excluded.safe_zone;

-- Werft und Ausrüstung lesen die alte Markttabelle noch als Reserve: eine Zeile je Hafen und Ware
insert into public.market (port_id, item_type, stock, target_stock)
select p.id, t.id, 500, 500
from public.ports p cross join public.item_types t
where t.category in ('rohstoff', 'bauteil', 'proviant', 'munition', 'handelsware', 'nahrung')
on conflict (port_id, item_type) do nothing;

-- Neue Spieler beginnen mit einer Schaluppe statt einer Fregatte. Werte wie START in
-- src/config/schiffe.js (der Test in test/ships.test.js vergleicht beide)
create or replace function public.ensure_player(p_id uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_ship uuid;
  v_type public.ship_types;
begin
  if exists (select 1 from public.players where id = p_id) then
    update public.players set last_seen = now() where id = p_id;
    return public.player_profile(p_id);
  end if;

  -- Name säubern; ist er vergeben oder unbrauchbar, kommt eine Nummer dazu
  v_name := left(regexp_replace(coalesce(trim(p_name), ''), '[^[:alnum:] _.-]', '', 'g'), 20);
  if char_length(v_name) < 2 then v_name := 'Kapitän'; end if;
  if exists (select 1 from public.players where lower(name) = lower(v_name)) then
    v_name := left(v_name, 19) || '-' || substr(replace(p_id::text, '-', ''), 1, 4);
  end if;

  insert into public.players (id, name, gold, home_port)
  values (p_id, v_name, 500, 'port_royal');

  select * into v_type from public.ship_types where id = 'schaluppe';
  insert into public.ships (owner_id, ship_type, name, hull, rig, crew, status, port_id, is_starter)
  values (p_id, v_type.id, 'Möwe', v_type.hull_hp, v_type.rig_hp, v_type.crew_max, 'im_hafen', 'port_royal', true)
  returning id into v_ship;

  update public.players set active_ship = v_ship where id = p_id;

  -- Munition und Proviant liegen an Bord, Bauteile im Hafenlager
  insert into public.items (item_type, owner_id, quantity, ship_id) values
    ('rundkugel',   p_id, 90, v_ship),
    ('kettenkugel', p_id, 25, v_ship),
    ('kartaetsche', p_id, 25, v_ship),
    ('proviant',    p_id, 8,  v_ship);
  insert into public.items (item_type, owner_id, quantity, port_id) values
    ('planken',   p_id, 10, 'port_royal'),
    ('segeltuch', p_id, 5,  'port_royal');

  insert into public.event_log (kind, player_id, details)
  values ('neuer_spieler', p_id, jsonb_build_object('name', v_name, 'schiff', v_ship));

  return public.player_profile(p_id);
end;
$$;

revoke execute on function public.ensure_player(uuid, text) from public, anon, authenticated;
grant execute on function public.ensure_player(uuid, text) to service_role;
