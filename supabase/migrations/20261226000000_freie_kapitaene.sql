-- =====================================================================
-- Migration 8: Frachtaufträge an freie Kapitäne (Taverne)
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 7 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 8".
--
-- Neu:
--  * Tabelle `charters`: laufende Aufträge. Jede Zeile ist eine Fahrt, für
--    die Gold und Ware schon abgebucht sind.
--  * charter_start: Gold und Ware abbuchen und den Auftrag anlegen.
--  * charter_finish: Ergebnis gutschreiben und den Auftrag löschen. Ist er
--    schon weg, passiert nichts, so wird nie doppelt ausgezahlt.
--  * charters_all: offene Aufträge für den Start des Spielservers.
-- =====================================================================

create table if not exists public.charters (
  id          uuid primary key,
  owner_id    uuid not null references public.players (id) on delete cascade,
  data        jsonb not null,
  created_at  timestamptz not null default now()
);
create index if not exists charters_owner_idx on public.charters (owner_id);

alter table public.charters enable row level security;
revoke all on public.charters from anon, authenticated;
grant select on public.charters to authenticated;
grant all on public.charters to service_role;
drop policy if exists "Eigene Aufträge lesen" on public.charters;
create policy "Eigene Aufträge lesen" on public.charters for select to authenticated
  using (owner_id = (select auth.uid()));

-- p_take: {"hold": {"rum": 3}, "store": {"holz": 2}}: aus dem Laderaum des Schiffs
-- in p_port bzw. dem Hafenlager dort. Preise und Regeln prüft der Spielserver.
create or replace function public.charter_start(
  p_id uuid, p_charter uuid, p_port text, p_gold integer, p_take jsonb, p_data jsonb, p_message text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_have bigint;
  v_item text;
  v_n integer;
begin
  if p_gold is null or p_gold <= 0 or p_gold > 1000000 then
    raise exception 'Ungültiger Preis.';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or pg_column_size(p_data) > 16000 then
    raise exception 'Ungültiger Auftrag.';
  end if;
  s := public._ship_in_port(p_id);             -- sperrt Spieler und Schiff
  if s.port_id <> p_port then
    raise exception 'Dein Schiff liegt in einem anderen Hafen.';
  end if;
  select gold into v_have from public.players where id = p_id;
  if v_have < p_gold then
    raise exception 'Das kostet % Gold, du hast nur %.', p_gold, v_have;
  end if;
  update public.players set gold = gold - p_gold where id = p_id;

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

  insert into public.charters (id, owner_id, data) values (p_charter, p_id, p_data);
  insert into public.event_log (kind, player_id, details)
  values ('auftrag', p_id, jsonb_build_object('auftrag', p_charter, 'hafen', p_port, 'gold', -p_gold, 'ab', p_take, 'meldung', p_message));
  return public.port_state(p_id) || jsonb_build_object('message', p_message);
end;
$$;

-- p_goods: {"rum": 20} kommt ins Hafenlager in p_port. Rückgabe: Profil oder null (Auftrag schon gebucht).
create or replace function public.charter_finish(
  p_id uuid, p_charter uuid, p_port text, p_gold integer default 0,
  p_goods jsonb default '{}'::jsonb, p_details jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item text;
  v_n integer;
begin
  if p_gold is null or p_gold < 0 or p_gold > 1000000 then
    raise exception 'Ungültiger Betrag.';
  end if;
  perform 1 from public.players where id = p_id for update;
  delete from public.charters where id = p_charter and owner_id = p_id;
  if not found then
    return null;
  end if;
  update public.players set gold = gold + p_gold where id = p_id;
  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_goods, '{}'::jsonb)) e
  loop
    perform public._item_add(p_id, v_item, least(greatest(v_n, 0), 1000), p_port, null);
  end loop;
  insert into public.event_log (kind, player_id, details)
  values ('auftrag', p_id, jsonb_build_object('auftrag', p_charter, 'hafen', p_port, 'gold', p_gold, 'zu', p_goods) || coalesce(p_details, '{}'::jsonb));
  return public.player_profile(p_id);
end;
$$;

create or replace function public.charters_all()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'owner', c.owner_id, 'name', p.name, 'data', c.data) order by c.created_at), '[]'::jsonb)
  from public.charters c join public.players p on p.id = c.owner_id;
$$;

-- ---------------------------------------------------------------------
-- Rechte: Nur der Spielserver darf die Funktionen aufrufen
-- ---------------------------------------------------------------------

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.charter_start(uuid, uuid, text, integer, jsonb, jsonb, text)',
    'public.charter_finish(uuid, uuid, text, integer, jsonb, jsonb)',
    'public.charters_all()'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
