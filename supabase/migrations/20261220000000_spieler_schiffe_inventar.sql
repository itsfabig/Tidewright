-- =====================================================================
-- Migration 1: Spieler, Schiffe und Inventar (Phase 3 aus docs/konzept.md)
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Oder mit der Supabase-CLI: supabase db push.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
--
-- Grundregeln:
--  * Der Spielserver ist die einzige Instanz, die schreibt. Er benutzt den
--    geheimen Schlüssel (Rolle service_role) und umgeht damit RLS.
--  * Browser (Rollen anon/authenticated) dürfen nur lesen: Stammdaten alle,
--    Spielerdaten nur die eigenen. Gold oder Gegenstände kann ein Browser so
--    nie selbst erzeugen.
--  * Alles, was mehrere Tabellen ändert, läuft in einer SQL-Funktion und
--    damit in einer Transaktion.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Stammdaten (vom Spieldesign gepflegt)
-- ---------------------------------------------------------------------

create table if not exists public.ports (
  id          text primary key,
  name        text not null,
  x           real not null default 0,
  y           real not null default 0,
  safe_zone   boolean not null default false
);

create table if not exists public.ship_types (
  id          text primary key,
  name        text not null,
  hull_hp     integer not null check (hull_hp > 0),
  rig_hp      integer not null check (rig_hp > 0),
  cargo_slots integer not null default 0,
  tradeable   boolean not null default true
);

create table if not exists public.item_types (
  id          text primary key,
  name        text not null,
  category    text not null check (category in ('rohstoff', 'bauteil', 'kanone', 'segel', 'proviant', 'munition')),
  weight      real not null default 1,
  stackable   boolean not null default true
);

-- ---------------------------------------------------------------------
-- Spielerdaten
-- ---------------------------------------------------------------------

-- Ein Spieler gehört zu genau einem Supabase-Konto (auth.users)
create table if not exists public.players (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text not null unique check (char_length(name) between 2 and 24),
  gold        bigint not null default 0 check (gold >= 0),
  home_port   text not null references public.ports (id),
  wins        integer not null default 0,
  losses      integer not null default 0,
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);

create table if not exists public.ships (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.players (id) on delete cascade,
  ship_type   text not null references public.ship_types (id),
  name        text not null check (char_length(name) between 1 and 32),
  hull        integer not null,
  rig         integer not null,
  status      text not null default 'im_hafen' check (status in ('im_hafen', 'auf_see', 'versenkt')),
  port_id     text references public.ports (id),          -- gesetzt, wenn im Hafen
  pos_x       real,                                       -- letzte Position auf See
  pos_y       real,
  insured     boolean not null default false,
  is_starter  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists ships_owner_idx on public.ships (owner_id);

-- Aktives Schiff des Spielers (das, mit dem er in See sticht)
alter table public.players add column if not exists active_ship uuid references public.ships (id) on delete set null;

-- Jeder Gegenstand hat genau einen Besitzer und genau einen Ort:
-- entweder ein Hafenlager (port_id) oder ein Schiff (ship_id).
-- Gebäude und Wracks kommen in Phase 4/5 als weitere Orte dazu.
create table if not exists public.items (
  id          uuid primary key default gen_random_uuid(),
  item_type   text not null references public.item_types (id),
  owner_id    uuid not null references public.players (id) on delete cascade,
  quantity    integer not null check (quantity > 0),
  quality     smallint not null default 1,
  port_id     text references public.ports (id),
  ship_id     uuid references public.ships (id) on delete cascade,
  constraint items_genau_ein_ort check ((port_id is null) <> (ship_id is null))
);
create index if not exists items_owner_idx on public.items (owner_id);
create index if not exists items_ship_idx on public.items (ship_id);

-- Protokoll: macht Verluste, Belohnungen und Handel nachvollziehbar
create table if not exists public.event_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  kind        text not null,
  player_id   uuid references public.players (id) on delete set null,
  details     jsonb not null default '{}'::jsonb
);
create index if not exists event_log_player_idx on public.event_log (player_id, at desc);

-- ---------------------------------------------------------------------
-- Startdaten
-- ---------------------------------------------------------------------

insert into public.ports (id, name, x, y, safe_zone) values
  ('port_royal', 'Port Royal', 0, 0, true)
on conflict (id) do nothing;

insert into public.ship_types (id, name, hull_hp, rig_hp, cargo_slots, tradeable) values
  ('fregatte', 'Fregatte', 100, 100, 8, false)
on conflict (id) do nothing;

insert into public.item_types (id, name, category, weight, stackable) values
  ('rundkugel',  'Rundkugel',   'munition', 1, true),
  ('kettenkugel','Kettenkugel', 'munition', 1, true),
  ('kartaetsche','Kartätsche',  'munition', 1, true),
  ('planken',    'Planken',     'bauteil',  2, true),
  ('segeltuch',  'Segeltuch',   'bauteil',  1, true),
  ('proviant',   'Proviant',    'proviant', 1, true)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- Rechte und Row Level Security
-- ---------------------------------------------------------------------

alter table public.ports      enable row level security;
alter table public.ship_types enable row level security;
alter table public.item_types enable row level security;
alter table public.players    enable row level security;
alter table public.ships      enable row level security;
alter table public.items      enable row level security;
alter table public.event_log  enable row level security;

-- Browser dürfen nur lesen, nie schreiben
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon, authenticated;
grant select on public.ports, public.ship_types, public.item_types to anon, authenticated;
grant select on public.players, public.ships, public.items to authenticated;
grant all on all tables in schema public to service_role;

drop policy if exists "Stammdaten lesen" on public.ports;
create policy "Stammdaten lesen" on public.ports for select using (true);
drop policy if exists "Stammdaten lesen" on public.ship_types;
create policy "Stammdaten lesen" on public.ship_types for select using (true);
drop policy if exists "Stammdaten lesen" on public.item_types;
create policy "Stammdaten lesen" on public.item_types for select using (true);

drop policy if exists "Eigenen Spieler lesen" on public.players;
create policy "Eigenen Spieler lesen" on public.players for select to authenticated
  using ((select auth.uid()) = id);
drop policy if exists "Eigene Schiffe lesen" on public.ships;
create policy "Eigene Schiffe lesen" on public.ships for select to authenticated
  using ((select auth.uid()) = owner_id);
drop policy if exists "Eigene Gegenstände lesen" on public.items;
create policy "Eigene Gegenstände lesen" on public.items for select to authenticated
  using ((select auth.uid()) = owner_id);
-- event_log: keine Policy, also für Browser unsichtbar (nur der Server liest es)

-- ---------------------------------------------------------------------
-- Funktionen, die der Spielserver aufruft (je eine Transaktion)
-- ---------------------------------------------------------------------

-- Beim ersten Login: Spieler mit Starterschiff und Startausrüstung anlegen.
-- Bei jedem weiteren Login: nur last_seen aktualisieren.
-- Rückgabe: das Profil als JSON (siehe player_profile).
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
    ('rundkugel',   p_id, 60, v_ship),
    ('kettenkugel', p_id, 20, v_ship),
    ('kartaetsche', p_id, 20, v_ship),
    ('proviant',    p_id, 10, v_ship);
  insert into public.items (item_type, owner_id, quantity, port_id) values
    ('planken',   p_id, 10, 'port_royal'),
    ('segeltuch', p_id, 5,  'port_royal');

  insert into public.event_log (kind, player_id, details)
  values ('neuer_spieler', p_id, jsonb_build_object('name', v_name, 'schiff', v_ship));

  return public.player_profile(p_id);
end;
$$;

-- Alles, was das Spiel über einen Spieler anzeigt, in einem JSON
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
        'hull', s.hull, 'rig', s.rig, 'status', s.status, 'port', s.port_id
      ) order by s.created_at)
      from public.ships s join public.ship_types t on t.id = s.ship_type
      where s.owner_id = p.id and s.status <> 'versenkt'), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', i.item_type, 'name', it.name, 'quantity', i.quantity,
        'port', i.port_id, 'ship', i.ship_id
      ) order by it.category, it.name)
      from public.items i join public.item_types it on it.id = i.item_type
      where i.owner_id = p.id), '[]'::jsonb)
  )
  from public.players p
  where p.id = p_id;
$$;

-- Ergebnis eines Gefechts verbuchen: Sieg/Niederlage zählen, Gold gutschreiben
create or replace function public.record_battle(p_id uuid, p_won boolean, p_gold integer, p_details jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_gold < 0 or p_gold > 10000 then
    raise exception 'Belohnung ausserhalb des erlaubten Bereichs: %', p_gold;
  end if;
  update public.players
     set wins   = wins   + case when p_won then 1 else 0 end,
         losses = losses + case when p_won then 0 else 1 end,
         gold   = gold + p_gold,
         last_seen = now()
   where id = p_id;
  if not found then return null; end if;
  insert into public.event_log (kind, player_id, details)
  values (case when p_won then 'sieg' else 'niederlage' end, p_id,
          p_details || jsonb_build_object('gold', p_gold));
  return public.player_profile(p_id);
end;
$$;

-- Nur der Spielserver (service_role) darf diese Funktionen aufrufen
revoke execute on function public.ensure_player(uuid, text) from public, anon, authenticated;
revoke execute on function public.player_profile(uuid) from public, anon, authenticated;
revoke execute on function public.record_battle(uuid, boolean, integer, jsonb) from public, anon, authenticated;
grant execute on function public.ensure_player(uuid, text) to service_role;
grant execute on function public.player_profile(uuid) to service_role;
grant execute on function public.record_battle(uuid, boolean, integer, jsonb) to service_role;
