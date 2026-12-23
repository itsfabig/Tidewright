-- =====================================================================
-- Migration 13: Armee (Waffen und erbeutete Schiffe)
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 9 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 13".
--
-- Neu:
--  * Ware "Waffen" aus der Schmiede, gebraucht für Seesoldaten.
--  * ship_prize: Ein geentertes Schiff ist im Hafen angekommen. Es kommt zur
--    Flotte, oder der Hafen zahlt Gold dafür, wenn kein Platz ist. Die Ladung
--    liegt danach im Hafenlager.
--
-- Kaserne, Truppen und Landungen stehen in der Tabelle workshops und brauchen
-- keine eigene Tabelle.
-- =====================================================================

insert into public.item_types (id, name, category, weight, stackable, base_price) values
  ('waffen', 'Waffen', 'bauteil', 1, true, 46)
on conflict (id) do nothing;

-- p_key: Nummer der Prise, wird zur Nummer des Schiffs. Kommt dieselbe Prise noch einmal, ändert sich nichts.
-- p_type: Schiffstyp oder null (nur Ladung und Gold). p_gold: Erlös, falls das Schiff nicht zur Flotte kommt.
-- p_goods: { ware: menge }
create or replace function public.ship_prize(
  p_id uuid, p_key uuid, p_type text, p_name text, p_port text, p_hull integer, p_rig integer, p_crew integer,
  p_goods jsonb default '{}'::jsonb, p_gold integer default 0, p_max integer default 5)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.ship_types;
  v_item text;
  v_n integer;
  v_kept boolean := false;
  v_gold integer := 0;
  v_old jsonb;
begin
  if p_gold is null or p_gold < 0 or p_gold > 100000 then
    raise exception 'Ungültiger Preis.';
  end if;
  if not exists (select 1 from public.ports where id = p_port) then
    raise exception 'Diesen Hafen gibt es nicht.';
  end if;
  perform 1 from public.players where id = p_id for update;
  if not found then
    raise exception 'Spieler nicht gefunden.';
  end if;
  select details into v_old from public.event_log
   where player_id = p_id and kind = 'prise' and details ->> 'nummer' = p_key::text limit 1;
  if found then
    return jsonb_build_object('profile', public.player_profile(p_id), 'kept', (v_old ->> 'behalten')::boolean, 'gold', (v_old ->> 'gold')::integer);
  end if;

  if p_type is not null then
    select * into t from public.ship_types where id = p_type;
    if not found then
      raise exception 'Diesen Schiffstyp gibt es nicht.';
    end if;
    v_kept := (select count(*) from public.ships where owner_id = p_id and status <> 'versenkt') < p_max;
  end if;
  if v_kept then
    insert into public.ships (id, owner_id, ship_type, name, hull, rig, crew, status, port_id)
    values (p_key, p_id, t.id, left(p_name, 40), least(greatest(p_hull, 0), 100), least(greatest(p_rig, 0), 100),
            least(greatest(p_crew, 0), t.crew_max), 'im_hafen', p_port);
  else
    v_gold := p_gold;
    update public.players set gold = gold + v_gold where id = p_id;
  end if;

  for v_item, v_n in
    select e.key, (e.value #>> '{}')::integer from jsonb_each(coalesce(p_goods, '{}'::jsonb)) e
  loop
    if exists (select 1 from public.item_types where id = v_item) then
      perform public._item_add(p_id, v_item, least(greatest(v_n, 0), 10000), p_port, null);
    end if;
  end loop;
  insert into public.event_log (kind, player_id, details)
  values ('prise', p_id, jsonb_build_object('nummer', p_key, 'typ', p_type, 'name', p_name, 'hafen', p_port,
          'behalten', v_kept, 'gold', v_gold, 'ladung', p_goods));
  return jsonb_build_object('profile', public.player_profile(p_id), 'kept', v_kept, 'gold', v_gold);
end;
$$;

-- Nur der Spielserver (geheimer Schlüssel) darf die Funktion aufrufen
revoke execute on function public.ship_prize(uuid, uuid, text, text, text, integer, integer, integer, jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.ship_prize(uuid, uuid, text, text, text, integer, integer, integer, jsonb, integer, integer) to service_role;
