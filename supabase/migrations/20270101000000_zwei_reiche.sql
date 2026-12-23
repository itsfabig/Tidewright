-- =====================================================================
-- Migration 14: Zwei Reiche mit elf Häfen
--
-- Einspielen: Supabase-Dashboard -> SQL Editor -> diese Datei komplett
-- einfügen -> Run. Vorher müssen die Migrationen 1 bis 4 gelaufen sein.
-- Die Datei darf mehrfach laufen, ohne etwas kaputt zu machen.
-- Schritt-für-Schritt-Anleitung: docs/supabase.md, Abschnitt "Migration 14".
--
-- Neu:
--  * Sechs weitere Häfen (Kornfelde, Ankerwacht, Rabennest, Goldblatt,
--    Schmugglerbucht, Windrose), die fünf alten liegen an neuen Stellen.
--
-- Diese Datei löscht nichts. Der Neustart der Welt mit leeren Spielständen
-- ist ein eigener Schritt in docs/supabase.md.
-- =====================================================================

-- Koordinaten wie in src/world/map.js (der Test in test/welt.test.js vergleicht beide)
insert into public.ports (id, name, x, y, safe_zone) values
  ('port_royal',      'Port Royal',      3918, 3665, true),
  ('kornfelde',       'Kornfelde',       3436, 1583, true),
  ('eichenholm',      'Eichenholm',      2308, 5470, true),
  ('eisenfels',       'Eisenfels',       5972, 3609, true),
  ('ankerwacht',      'Ankerwacht',      4622, 6796, true),
  ('rabennest',       'Rabennest',       8794, 7976, true),
  ('zuckerbucht',     'Zuckerbucht',     6865, 9286, true),
  ('goldblatt',       'Goldblatt',       7780, 10810, true),
  ('schmugglerbucht', 'Schmugglerbucht', 10993, 9710, true),
  ('fischerhuk',      'Fischerhuk',      10702, 7612, true),
  ('windrose',        'Windrose',        9172, 4383, true)
on conflict (id) do update set name = excluded.name, x = excluded.x, y = excluded.y, safe_zone = excluded.safe_zone;

-- Werft und Ausrüstung lesen die alte Markttabelle noch als Reserve: eine Zeile je Hafen und Ware
insert into public.market (port_id, item_type, stock, target_stock)
select p.id, t.id, 500, 500
from public.ports p cross join public.item_types t
where t.category in ('rohstoff', 'bauteil', 'proviant', 'munition', 'handelsware', 'nahrung')
on conflict (port_id, item_type) do nothing;
