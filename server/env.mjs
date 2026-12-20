// Liest die Datei .env im Projektordner (falls vorhanden) in process.env.
// Format: eine Zeile pro Wert, KEY=wert. Zeilen mit # sind Kommentare.
// Bereits gesetzte Umgebungsvariablen haben Vorrang.
// Die .env steht in .gitignore und landet nie im Repository.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function loadEnv(file = fileURLToPath(new URL('../.env', import.meta.url))) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return false; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    let value = line.slice(eq + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}
