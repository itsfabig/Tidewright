-- =====================================================================
-- Migration 12: Schiffe und Reparaturen aus echtem Material
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 9 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 12".
--
-- Neu:
--  * ship_build: Neubau, für den der Spieler Material aus Hafenlager und
--    Laderaum mitbringt. Bucht es in derselben Transaktion wie den Kauf ab.
--  * ship_repair nimmt p_need: Große Schiffe brauchen mehr Planken und
--    Segeltuch je 10 %.
--
-- Wie viel Material ein Schiff braucht und was es kostet, bestimmt der
-- Spielserver (src/config/schiffe.js, src/port/shipyard.js).
-- =====================================================================

-- p_take: { store: { ware: menge }, hold: { ware: menge } } (Hafenlager bzw. Laderaum des aktiven Schiffs)
create or replace function public.ship_build(p_id uuid, p_type text, p_name text, p_gold integer, p_take jsonb, p_max integer default 5)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_place text;
  v_item text;
  v_n integer;
  v_result jsonb;
begin
  s := public._ship_in_port(p_id);
  for v_place, v_item, v_n in
    select p.place, e.key, (e.value #>> '{}')::integer
      from (values ('store'), ('hold')) p(place), jsonb_each(coalesce(p_take -> p.place, '{}'::jsonb)) e
  loop
    if v_n is null or v_n < 0 then
      raise exception 'Ungültige Menge.';
    end if;
    perform public._item_take(p_id, v_item, v_n,
      case when v_place = 'store' then s.port_id end, case when v_place = 'hold' then s.id end);
  end loop;
  v_result := public.ship_buy(p_id, p_type, p_name, p_gold, p_max);
  insert into public.event_log (kind, player_id, details)
  values ('baumaterial', p_id, jsonb_build_object('typ', p_type, 'name', p_name, 'hafen', s.port_id, 'material', p_take));
  return v_result;
end;
$$;

-- Reparatur wie bisher, dazu p_need: so viel Material braucht die Werft (ohne Angabe 1 je 10 %).
-- Die alte Fassung mit drei Parametern muss weg, sonst wäre der Aufruf mehrdeutig.
drop function if exists public.ship_repair(uuid, text, integer);

create or replace function public.ship_repair(p_id uuid, p_kind text, p_pct integer, p_need integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.ships;
  v_item text;
  v_now integer;
  v_pct integer;
  v_need integer;
  v_have integer;
  v_bought bigint := 0;
  v_labour integer;
  v_gold bigint;
begin
  if p_kind not in ('hull', 'rig') then
    raise exception 'Unbekannte Reparatur.';
  end if;
  if p_need < 1 or p_need > 1000 then
    raise exception 'Ungültige Menge.';
  end if;
  s := public._ship_in_port(p_id);
  v_item := case when p_kind = 'hull' then 'planken' else 'segeltuch' end;
  v_now := case when p_kind = 'hull' then s.hull else s.rig end;
  v_pct := least(greatest(coalesce(p_pct, 0), 0), 100 - v_now);
  if v_pct <= 0 then
    raise exception 'Da gibt es nichts zu reparieren.';
  end if;
  v_need := coalesce(p_need, ceil(v_pct / 10.0)::integer);
  v_have := least(v_need, public._item_count(p_id, v_item, s.port_id, null));
  perform public._item_take(p_id, v_item, v_have, s.port_id, null);
  v_bought := public._market_buy(p_id, s.port_id, v_item, v_need - v_have);
  v_labour := v_pct * 1;
  select gold into v_gold from public.players where id = p_id;
  if v_gold < v_labour then
    raise exception 'Der Arbeitslohn kostet % Gold, du hast nur %.', v_labour, v_gold;
  end if;
  update public.players set gold = gold - v_labour where id = p_id;
  if p_kind = 'hull' then
    update public.ships set hull = hull + v_pct where id = s.id;
  else
    update public.ships set rig = rig + v_pct where id = s.id;
  end if;
  insert into public.event_log (kind, player_id, details)
  values ('reparatur', p_id, jsonb_build_object('schiff', s.id, 'art', p_kind, 'prozent', v_pct,
          'material', v_need, 'aus_lager', v_have, 'gold', v_labour + v_bought));
  return public.port_state(p_id) || jsonb_build_object('message',
    format('%s um %s %% repariert: %s %s, %s Gold.',
           case when p_kind = 'hull' then 'Rumpf' else 'Takelage' end, v_pct, v_need,
           case when p_kind = 'hull' then 'Planken' else 'Segeltuch' end, v_labour + v_bought));
end;
$$;

-- Nur der Spielserver (geheimer Schlüssel) darf die Funktionen aufrufen
revoke execute on function public.ship_build(uuid, text, text, integer, jsonb, integer) from public, anon, authenticated;
grant execute on function public.ship_build(uuid, text, text, integer, jsonb, integer) to service_role;
revoke execute on function public.ship_repair(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.ship_repair(uuid, text, integer, integer) to service_role;
