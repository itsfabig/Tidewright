-- =====================================================================
-- Migration 11: Städte mit Verwalter aus der Ferne
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 9 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 11".
--
-- Neu:
--  * remote_apply: in einer Stadt buchen, in der das eigene Schiff nicht
--    liegt. Bewegt nur Gold und das Hafenlager dieser Stadt, nie den
--    Laderaum. Auf Wunsch speichert es in derselben Transaktion die
--    Werkstätten oder legt einen Auftrag an einen freien Kapitän an.
--    Ob dort ein Verwalter arbeitet, prüft vorher der Spielserver.
-- =====================================================================

-- p_gold: abziehen, unter 0 gutschreiben. p_take, p_give: { ware: menge } im Hafenlager von p_port
-- p_workshop: { version, data } oder null. p_charter: { id, data } oder null
create or replace function public.remote_apply(
  p_id uuid, p_port text, p_gold integer default 0, p_take jsonb default '{}'::jsonb, p_give jsonb default '{}'::jsonb,
  p_workshop jsonb default null, p_charter jsonb default null, p_message text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.workshops;
  v_have bigint;
  v_item text;
  v_n integer;
  v_version integer;
begin
  if p_gold is null or p_gold < -1000000 or p_gold > 1000000 then
    raise exception 'Ungültiger Preis.';
  end if;
  if not exists (select 1 from public.ports where id = p_port) then
    raise exception 'Diesen Hafen gibt es nicht.';
  end if;
  select gold into v_have from public.players where id = p_id for update;
  if not found then
    raise exception 'Spieler nicht gefunden.';
  end if;
  if v_have < p_gold then
    raise exception 'Das kostet % Gold, du hast nur %.', p_gold, v_have;
  end if;
  update public.players set gold = gold - p_gold where id = p_id;

  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_take, '{}'::jsonb)) e
  loop
    if v_n < 0 then
      raise exception 'Ungültige Menge.';
    end if;
    perform public._item_take(p_id, v_item, v_n, p_port, null);
  end loop;
  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_give, '{}'::jsonb)) e
  loop
    if not exists (select 1 from public.item_types where id = v_item) then
      raise exception 'Diese Ware gibt es nicht.';
    end if;
    perform public._item_add(p_id, v_item, least(greatest(v_n, 0), 100000), p_port, null);
  end loop;

  if jsonb_typeof(p_workshop) = 'object' then
    if jsonb_typeof(p_workshop -> 'data') is distinct from 'object' or pg_column_size(p_workshop -> 'data') > 64000 then
      raise exception 'Ungültige Werkstatt.';
    end if;
    select * into w from public.workshops where owner_id = p_id for update;
    if not found or w.version is distinct from (p_workshop ->> 'version')::integer then
      raise exception 'Die Werkstatt hat sich gerade geändert. Bitte noch einmal.';
    end if;
    update public.workshops set data = p_workshop -> 'data', port_id = null, version = version + 1, updated_at = now()
     where owner_id = p_id
    returning version into v_version;
  end if;

  if jsonb_typeof(p_charter) = 'object' then
    if jsonb_typeof(p_charter -> 'data') is distinct from 'object' or pg_column_size(p_charter -> 'data') > 16000 then
      raise exception 'Ungültiger Auftrag.';
    end if;
    insert into public.charters (id, owner_id, data) values ((p_charter ->> 'id')::uuid, p_id, p_charter -> 'data');
  end if;

  insert into public.event_log (kind, player_id, details)
  values ('fernzugriff', p_id, jsonb_build_object('hafen', p_port, 'gold', p_gold, 'ab', p_take, 'zu', p_give,
          'auftrag', p_charter ->> 'id', 'meldung', p_message));
  return public.port_state(p_id) || jsonb_build_object('message', p_message)
    || case when v_version is null then '{}'::jsonb
            else jsonb_build_object('workshop', jsonb_build_object('data', p_workshop -> 'data', 'version', v_version)) end;
end;
$$;

-- Nur der Spielserver (geheimer Schlüssel) darf die Funktion aufrufen
revoke execute on function public.remote_apply(uuid, text, integer, jsonb, jsonb, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.remote_apply(uuid, text, integer, jsonb, jsonb, jsonb, jsonb, text) to service_role;
