// Liest die Datei .env im Projektordner (falls vorhanden) in process.env.
// Format: eine Zeile pro Wert, KEY=wert. Zeilen mit # sind Kommentare.
// Bereits gesetzte Umgebungsvariablen haben Vorrang.
// Die .env steht in .gitignore und landet nie im Repository.

import { readFileSync } from 'node:fs';

/** Text der .env lesen: UTF-8 mit oder ohne BOM, UTF-16 (älteres Notepad) */
function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}
import { fileURLToPath } from 'node:url';

/** Rückgabe: { found: Datei gefunden?, keys: Namen mit nicht leerem Wert } */
export function loadEnv(file = fileURLToPath(new URL('../.env', import.meta.url))) {
  let text;
  try { text = decode(readFileSync(file)); } catch { return { found: false, keys: [] }; }
  const keys = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    let value = line.slice(eq + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (value) keys.push(key);
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return { found: true, keys };
}
