-- =====================================================================
-- Migration 5: Neue Waren in drei Produktionsketten und die eigene Werkstatt
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 4 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
--
-- Neu:
--  * 10 weitere Waren (Eisenerz, Baumwolle, Holzkohle, Tauwerk, Tuch,
--    Rumpfteile, Kanone, Werkzeug, Kleidung, Zigarren). Eisen und
--    Segeltuch bekommen neue Grundpreise. Die Zahlen stehen auch in
--    src/config/wirtschaft.js, beide müssen zusammenpassen.
--  * workshops: eine Werkstatt pro Spieler. Stufen, laufende Aufträge,
--    Ausbau und Werkstattlager liegen als JSON in `data`. Die Regeln
--    (Rezepte, Timer, Platz) prüft der Spielserver (src/craft/workshop.js).
--  * workshop_apply: speichert die Werkstatt und bewegt in derselben
--    Transaktion Gold und Ware zwischen Hafenlager, Laderaum und
--    Werkstatt. Eine Versionsnummer verhindert doppeltes Verbuchen.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Waren
-- ---------------------------------------------------------------------

insert into public.item_types (id, name, category, weight, stackable, base_price) values
  ('eisenerz',   'Eisenerz',   'rohstoff',    1, true, 5),
  ('baumwolle',  'Baumwolle',  'rohstoff',    1, true, 6),
  ('holzkohle',  'Holzkohle',  'rohstoff',    1, true, 9),
  ('eisen',      'Eisen',      'rohstoff',    1, true, 18),
  ('segeltuch',  'Segeltuch',  'bauteil',     1, true, 10),
  ('tauwerk',    'Tauwerk',    'bauteil',     1, true, 14),
  ('tuch',       'Tuch',       'handelsware', 1, true, 16),
  ('rumpfteile', 'Rumpfteile', 'bauteil',     1, true, 70),
  ('kanone',     'Kanone',     'bauteil',     1, true, 120),
  ('werkzeug',   'Werkzeug',   'bauteil',     1, true, 32),
  ('kleidung',   'Kleidung',   'handelsware', 1, true, 45),
  ('zigarren',   'Zigarren',   'handelsware', 1, true, 34)
on conflict (id) do update set name = excluded.name, category = excluded.category, base_price = excluded.base_price;

-- Reserve-Markttabelle wie in Migration 4: eine Zeile je Hafen und Ware
insert into public.market (port_id, item_type, stock, target_stock)
select p.id, t.id, 500, 500
from public.ports p cross join public.item_types t
where t.category in ('rohstoff', 'bauteil', 'proviant', 'munition', 'handelsware', 'nahrung')
on conflict (port_id, item_type) do nothing;

-- ---------------------------------------------------------------------
-- Werkstätten
-- ---------------------------------------------------------------------

create table if not exists public.workshops (
  owner_id    uuid primary key references public.players (id) on delete cascade,
  port_id     text not null references public.ports (id),
  data        jsonb not null default '{}'::jsonb,
  version     integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.workshops enable row level security;
revoke all on public.workshops from anon, authenticated;
grant select on public.workshops to authenticated;
grant all on public.workshops to service_role;
drop policy if exists "Eigene Werkstatt lesen" on public.workshops;
create policy "Eigene Werkstatt lesen" on public.workshops for select to authenticated
  using (owner_id = (select auth.uid()));

-- Werkstatt eines Spielers: { data, version } oder null
create or replace function public.workshop_get(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('data', w.data, 'version', w.version)
  from public.workshops w where w.owner_id = p_id;
$$;

-- Werkstatt speichern und Gold und Ware bewegen, alles oder nichts.
-- p_version: die Version, die der Spielserver gelesen hat (0 = neue Werkstatt).
-- p_take / p_give: {"store": {"holz": 3}, "hold": {"hanf": 2}}: aus dem bzw. ins
-- Hafenlager in p_port oder den Laderaum des Schiffs, das dort liegt.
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
  if p_gold is null or p_gold < 0 or p_gold > 1000000 then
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
    if w.port_id <> p_port then
      raise exception 'Deine Werkstatt liegt in einem anderen Hafen.';
    end if;
  elsif p_version <> 0 then
    raise exception 'Du hast noch keine Werkstatt.';
  end if;

  select gold into v_have from public.players where id = p_id;
  if v_have < p_gold then
    raise exception 'Das kostet % Gold, du hast nur %.', p_gold, v_have;
  end if;
  update public.players set gold = gold - p_gold where id = p_id;

  -- Ware abgeben (Eingänge, Baumaterial)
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

  -- Ware bekommen (aus dem Werkstattlager)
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
    values (p_id, p_port, p_data, 1)
    returning version into v_version;
  else
    update public.workshops set data = p_data, version = version + 1, updated_at = now()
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

-- ---------------------------------------------------------------------
-- Rechte: Nur der Spielserver darf die Funktionen aufrufen
-- ---------------------------------------------------------------------

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.workshop_get(uuid)',
    'public.workshop_apply(uuid, integer, text, jsonb, integer, jsonb, jsonb, text)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
