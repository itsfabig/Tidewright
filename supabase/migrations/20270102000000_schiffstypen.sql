-- =====================================================================
-- Migration 15: Schoner, Fleute und Korvette
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 6 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 15".
--
-- Neu: drei Schiffstypen für die Werft. Vorhandene Schiffe ändern sich nicht.
-- Dieselben Zahlen stehen in src/config/schiffe.js, test/ships.test.js
-- vergleicht beide. Fahrverhalten und Preise kennt nur der Spielserver.
-- =====================================================================

insert into public.ship_types (id, name, hull_hp, rig_hp, cargo_slots, tradeable, crew_max, ammo_capacity, provisions_capacity, cargo_capacity) values
  ('schoner',  'Schoner',  100, 100, 4, true,  75, 160, 12,  95),
  ('fleute',   'Fleute',   100, 100, 4, true,  80, 150, 16, 240),
  ('korvette', 'Korvette', 100, 100, 7, true, 150, 320, 18,  70)
on conflict (id) do update set name = excluded.name, crew_max = excluded.crew_max, ammo_capacity = excluded.ammo_capacity,
  provisions_capacity = excluded.provisions_capacity, cargo_capacity = excluded.cargo_capacity;
