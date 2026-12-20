-- =====================================================================
-- Migration 3: Mehr Munition an Bord
--
-- Einspielen wie Migration 2: SQL Editor -> diese Datei komplett einfügen
-- -> Run. Darf mehrfach laufen.
--
-- Mit 60 Rundkugeln reichte es nur für etwa 7 Breitseiten, ein Gefecht
-- gegen die KI braucht eher 25. Darum:
--  * Munitionsraum der Fregatte 240 -> 400 Kugeln
--  * Neue Spieler starten mit 200 Rund-, 60 Ketten-, 60 Kartätschenkugeln
--    und 20 Proviant
--  * Bestehende Spieler bekommen einmalig ihr Schiff auf diesen Stand
--    aufgefüllt (nur was fehlt, und nur einmal pro Spieler)
-- =====================================================================

update public.ship_types set ammo_capacity = 400 where id = 'fregatte';
alter table public.ship_types alter column ammo_capacity set default 400;

-- Neue Spieler: mehr Munition und Proviant zum Start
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

  select * into v_type from public.ship_types where id = 'fregatte';
  insert into public.ships (owner_id, ship_type, name, hull, rig, status, port_id, is_starter)
  values (p_id, v_type.id, 'Möwe', v_type.hull_hp, v_type.rig_hp, 'im_hafen', 'port_royal', true)
  returning id into v_ship;

  update public.players set active_ship = v_ship where id = p_id;

  -- Munition und Proviant liegen an Bord, Bauteile im Hafenlager
  insert into public.items (item_type, owner_id, quantity, ship_id) values
    ('rundkugel',   p_id, 200, v_ship),
    ('kettenkugel', p_id, 60,  v_ship),
    ('kartaetsche', p_id, 60,  v_ship),
    ('proviant',    p_id, 20,  v_ship);
  insert into public.items (item_type, owner_id, quantity, port_id) values
    ('planken',   p_id, 10, 'port_royal'),
    ('segeltuch', p_id, 5,  'port_royal');

  insert into public.event_log (kind, player_id, details)
  values ('neuer_spieler', p_id, jsonb_build_object('name', v_name, 'schiff', v_ship));

  return public.player_profile(p_id);
end;
$$;

-- Einmaliges Auffüllen für Spieler, die schon da sind
do $$
declare
  r record;
  v_item text;
  v_want integer;
  v_have integer;
begin
  for r in
    select p.id as player, s.id as ship
    from public.players p
    join public.ships s on s.id = p.active_ship and s.status = 'im_hafen'
    where not exists (select 1 from public.event_log e where e.player_id = p.id and e.kind = 'munition_aufgefuellt')
  loop
    foreach v_item in array array['rundkugel', 'kettenkugel', 'kartaetsche', 'proviant'] loop
      v_want := case v_item when 'rundkugel' then 200 when 'proviant' then 20 else 60 end;
      v_have := public._item_count(r.player, v_item, null, r.ship);
      perform public._item_add(r.player, v_item, v_want - v_have, null, r.ship);
    end loop;
    insert into public.event_log (kind, player_id, details)
    values ('munition_aufgefuellt', r.player, jsonb_build_object('schiff', r.ship));
  end loop;
end;
$$;

revoke execute on function public.ensure_player(uuid, text) from public, anon, authenticated;
grant execute on function public.ensure_player(uuid, text) to service_role;
