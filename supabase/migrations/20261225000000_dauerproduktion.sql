-- =====================================================================
-- Migration 7: Mehrere Werkstätten pro Spieler mit Dauerproduktion
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 6 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 7".
--
-- Neu:
--  * Eine Zeile in `workshops` enthält jetzt ALLE Werkstätten eines
--    Spielers ({ v: 2, shops: [...] }), auch in verschiedenen Häfen.
--    Alte Werkstätten bleiben unverändert stehen. Der Spielserver
--    übersetzt sie beim Laden: Ausbauten und Ware bleiben erhalten.
--  * workshop_apply darf Gold auch auszahlen (Kasse des Verwalters).
--  * workshops_all und workshops_save: Der Spielserver lässt alle
--    Werkstätten laufen, auch wenn ihr Besitzer nicht da ist, und sichert
--    den Zwischenstand jede Minute.
-- =====================================================================

-- Der Hafen steht jetzt bei jeder einzelnen Werkstatt in `data`
alter table public.workshops alter column port_id drop not null;

-- Werkstätten speichern und Gold und Ware bewegen, alles oder nichts.
-- p_version: die Version, die der Spielserver gelesen hat (0 = erste Werkstatt).
-- p_gold > 0 zahlt der Spieler, p_gold < 0 bekommt er (Kasse).
-- p_take / p_give: {"store": {"holz": 3}, "hold": {"hanf": 2}}: aus dem bzw. ins
-- Hafenlager in p_port oder den Laderaum des Schiffs, das dort liegt.
-- Ob die Werkstatt in p_port liegt, prüft der Spielserver.
create or replace function public.workshop_apply(
  p_id uuid, p_version integer, p_port text, p_data jsonb, p_gold integer default 0,
  p_take jsonb default '{}'::jsonb, p_give jsonb default '{}'::jsonb, p_message text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  w public.workshops;
  v_have bigint;
  v_item text;
  v_n integer;
  v_cap integer;
  v_aboard integer;
  v_version integer;
begin
  if p_gold is null or p_gold < -1000000 or p_gold > 1000000 then
    raise exception 'Ungültiger Preis.';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or pg_column_size(p_data) > 64000 then
    raise exception 'Ungültige Werkstatt.';
  end if;
  s := public._ship_in_port(p_id);             -- sperrt Spieler und Schiff
  if s.port_id <> p_port then
    raise exception 'Dein Schiff liegt in einem anderen Hafen als die Werkstatt.';
  end if;

  select * into w from public.workshops where owner_id = p_id for update;
  if found then
    if p_version = 0 then
      raise exception 'Du hast schon eine Werkstatt.';
    end if;
    if p_version <> w.version then
      raise exception 'Die Werkstatt hat sich gerade geändert. Bitte noch einmal.';
    end if;
  elsif p_version <> 0 then
    raise exception 'Du hast noch keine Werkstatt.';
  end if;

  select gold into v_have from public.players where id = p_id;
  if v_have < p_gold then
    raise exception 'Das kostet % Gold, du hast nur %.', p_gold, v_have;
  end if;
  update public.players set gold = gold - p_gold where id = p_id;

  -- Ware abgeben (Rohstoffe, Baumaterial)
  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_take -> 'store', '{}'::jsonb)) e
  loop
    perform public._item_take(p_id, v_item, v_n, p_port, null);
  end loop;
  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_take -> 'hold', '{}'::jsonb)) e
  loop
    perform public._item_take(p_id, v_item, v_n, null, s.id);
  end loop;

  -- Ware bekommen (aus der Werkstatt)
  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_give -> 'store', '{}'::jsonb)) e
  loop
    if not exists (select 1 from public.item_types where id = v_item) then
      raise exception 'Diese Ware gibt es nicht.';
    end if;
    perform public._item_add(p_id, v_item, least(greatest(v_n, 0), 100000), p_port, null);
  end loop;
  select cargo_capacity into v_cap from public.ship_types where id = s.ship_type;
  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_give -> 'hold', '{}'::jsonb)) e
  loop
    if not exists (select 1 from public.item_types
                    where id = v_item and category in ('nahrung', 'rohstoff', 'bauteil', 'handelsware')) then
      raise exception 'In den Laderaum kommen nur Handelswaren.';
    end if;
    v_aboard := public._cargo_aboard(p_id, s.id);
    if v_aboard + v_n > v_cap then
      raise exception 'Im Laderaum ist nur noch Platz für % Stück.', greatest(0, v_cap - v_aboard);
    end if;
    perform public._item_add(p_id, v_item, greatest(v_n, 0), null, s.id);
  end loop;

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
  values ('werkstatt', p_id, jsonb_build_object('hafen', p_port, 'gold', p_gold, 'ab', p_take, 'zu', p_give, 'meldung', p_message));

  return public.port_state(p_id) || jsonb_build_object(
    'workshop', jsonb_build_object('data', p_data, 'version', v_version),
    'message', p_message);
end;
$$;

-- Alle Werkstätten für den Start des Spielservers: [{ owner, name, data, version }]
create or replace function public.workshops_all()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'owner', w.owner_id, 'name', p.name, 'data', w.data, 'version', w.version)), '[]'::jsonb)
  from public.workshops w join public.players p on p.id = w.owner_id;
$$;

-- Zwischenstände sichern. p_rows: [{ owner, version, data }]. Zeilen mit einer
-- anderen Version bleiben unverändert. Rückgabe: die gespeicherten [{ owner, version }]
create or replace function public.workshops_save(p_rows jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with saved as (
    update public.workshops w
       set data = r.data, port_id = null, version = w.version + 1, updated_at = now()
      from jsonb_to_recordset(p_rows) as r(owner uuid, version integer, data jsonb)
     where w.owner_id = r.owner and w.version = r.version and jsonb_typeof(r.data) = 'object'
    returning w.owner_id, w.version
  )
  select coalesce(jsonb_agg(jsonb_build_object('owner', owner_id, 'version', version)), '[]'::jsonb) from saved;
$$;

-- ---------------------------------------------------------------------
-- Rechte: Nur der Spielserver darf die Funktionen aufrufen
-- ---------------------------------------------------------------------

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.workshop_apply(uuid, integer, text, jsonb, integer, jsonb, jsonb, text)',
    'public.workshops_all()',
    'public.workshops_save(jsonb)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
