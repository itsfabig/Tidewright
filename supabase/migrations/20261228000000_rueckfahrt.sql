-- =====================================================================
-- Migration 10: Rückfahrt für freie Kapitäne
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 9 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 10".
--
-- Neu:
--  * charter_leg: Ein Kapitän ist am Ziel der Hinfahrt. Bucht das Ergebnis,
--    nimmt Ware für die Rückfahrt aus dem Hafenlager dort und schreibt den
--    Auftrag auf die Rückfahrt um, alles oder nichts.
-- =====================================================================

-- p_goods: Ware der Hinfahrt, kommt ins Hafenlager in p_port.
-- p_take:  Wunsch für die Rückfahrt aus demselben Lager. Liegt weniger da, geht nur das mit.
-- p_data:  Auftrag für die Rückfahrt. data.cargo ist die Ware, die schon an Bord ist (frisch
--          gekauft), dazu kommt, was wirklich aus dem Lager genommen wurde.
-- Rückgabe: {"profile": ..., "cargo": {...}} oder null (Auftrag gibt es nicht mehr).
-- Ist die Rückfahrt schon gebucht, ändert ein zweiter Aufruf nichts.
create or replace function public.charter_leg(
  p_id uuid, p_charter uuid, p_port text, p_gold integer, p_goods jsonb, p_take jsonb, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_cargo jsonb;
  v_taken jsonb := '{}'::jsonb;
  v_item text;
  v_n integer;
begin
  if p_gold is null or p_gold < 0 or p_gold > 1000000 then
    raise exception 'Ungültiger Betrag.';
  end if;
  perform 1 from public.players where id = p_id for update;
  select data into v_old from public.charters where id = p_charter and owner_id = p_id for update;
  if not found then
    return null;
  end if;
  if v_old ->> 'leg' = 'zurueck' then
    return jsonb_build_object('profile', public.player_profile(p_id), 'cargo', v_old -> 'cargo');
  end if;
  if p_data is null or p_data ->> 'leg' is distinct from 'zurueck' or pg_column_size(p_data) > 16000 then
    raise exception 'Ungültiger Auftrag.';
  end if;

  update public.players set gold = gold + p_gold where id = p_id;
  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_goods, '{}'::jsonb)) e
  loop
    perform public._item_add(p_id, v_item, least(greatest(v_n, 0), 1000), p_port, null);
  end loop;

  v_cargo := coalesce(p_data -> 'cargo', '{}'::jsonb);
  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_take, '{}'::jsonb)) e
  loop
    select least(v_n, coalesce(sum(quantity), 0))::integer into v_n from public.items
     where owner_id = p_id and item_type = v_item and port_id = p_port and ship_id is null;
    continue when v_n <= 0;
    perform public._item_take(p_id, v_item, v_n, p_port, null);
    v_taken := v_taken || jsonb_build_object(v_item, v_n);
    v_cargo := v_cargo || jsonb_build_object(v_item, coalesce((v_cargo ->> v_item)::integer, 0) + v_n);
  end loop;

  update public.charters set data = p_data || jsonb_build_object('cargo', v_cargo) where id = p_charter;
  insert into public.event_log (kind, player_id, details)
  values ('auftrag', p_id, jsonb_build_object('auftrag', p_charter, 'hafen', p_port, 'gold', p_gold, 'zu', p_goods, 'ab', v_taken, 'ausgang', 'rueckfahrt'));
  return jsonb_build_object('profile', public.player_profile(p_id), 'cargo', v_cargo);
end;
$$;

-- Nur der Spielserver darf die Funktion aufrufen
revoke execute on function public.charter_leg(uuid, uuid, text, integer, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.charter_leg(uuid, uuid, text, integer, jsonb, jsonb, jsonb) to service_role;
