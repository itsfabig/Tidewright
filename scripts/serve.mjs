// Minimaler statischer Webserver ohne Abhängigkeiten.
// Nötig, weil Browser ES-Module (import/export) nicht über file:// laden.
//
//   npm start            -> http://localhost:8080
//   PORT=3000 npm start  -> anderer Port
//
// staticHandler wird auch vom Mehrspieler-Server (server/index.mjs) genutzt.

import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.md': 'text/markdown; charset=utf-8',
};

const zip = promisify(gzip);
const files = new Map();                 // Pfad -> { stamp, data, etag, gz }, erspart Lesen und Packen bei jedem Aufruf

const pack = async (data, text) => ({ data, etag: `"${createHash('sha1').update(data).digest('base64url')}"`, gz: text ? await zip(data) : null });

/** Datei aus dem Zwischenspeicher, neu gelesen, sobald sie sich geändert hat */
async function load(file) {
  const info = await stat(file), stamp = `${info.mtimeMs}-${info.size}`;
  let f = files.get(file);
  if (f?.stamp !== stamp) {
    const type = types[extname(file)] ?? '';
    f = { stamp, ...await pack(await readFile(file), /^text|json|svg/.test(type)) };
    files.set(file, f);
  }
  return f;
}

/**
 * Alle Module, die eine Seite braucht. Ohne diese Liste entdeckt der Browser sie
 * erst nach und nach: Er lädt eins, liest darin den nächsten Import, lädt den und so weiter.
 */
async function modulesOf(html, dir) {
  const found = new Set(), names = new Set();
  async function visit(file) {
    if (found.has(file) || !file.startsWith(root + sep)) return;
    found.add(file);
    let text;
    try { text = (await load(file)).data.toString(); } catch { found.delete(file); return; }
    const next = [];
    for (const [, a, b] of text.matchAll(/^\s*(?:import|export)\b[^'"`;]*?['"]([^'"]+)['"]|\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/gm)) {
      const name = a ?? b;
      if (name.startsWith('.')) next.push(visit(resolve(dirname(file), name)));
      else names.add(name);
    }
    await Promise.all(next);
  }
  await Promise.all([...html.matchAll(/<script type="module" src="([^":]+)"/g)].map(m => visit(resolve(dir, m[1]))));
  let map = {};
  try { map = JSON.parse(html.match(/<script type="importmap">([^]*?)<\/script>/)?.[1] ?? '{}').imports ?? {}; } catch { /* dann ohne */ }
  return { local: [...found].sort(), cdn: [...names].map(n => map[n]).filter(Boolean) };
}

const versions = new Map();              // Kennung -> { Datei: etag }, die letzten Stände der Seiten

/**
 * Seite mit zwei Hilfen fürs schnelle Laden:
 *  * Skripte und Stile bekommen eine Adresse mit Kennung des Stands (v/<Kennung>/src/...).
 *    So eine Adresse ändert ihren Inhalt nie, der Browser fragt beim nächsten Besuch gar nicht
 *    erst nach. Ändert sich eine Datei, ändert sich die Kennung, und er lädt neu.
 *  * Vorlade-Hinweise direkt vor dem Startskript (nach der Import-Map, sonst gilt die in manchen Browsern nicht).
 */
async function loadPage(file) {
  const dir = dirname(file), html = (await load(file)).data.toString();
  const { local, cdn } = await modulesOf(html, dir);
  const styles = [...html.matchAll(/href="(src\/[^"]+)"/g)].map(m => resolve(dir, m[1]));
  const stand = {};
  for (const f of [...local, ...styles]) stand[f] = (await load(f)).etag;
  const id = createHash('sha1').update(JSON.stringify(Object.values(stand))).digest('hex').slice(0, 12);
  versions.delete(id); versions.set(id, stand);
  if (versions.size > 20) versions.delete(versions.keys().next().value);
  const urls = [...cdn, ...local.map(f => `v/${id}/${relative(dir, f).split(sep).join('/')}`)];
  const links = urls.map(u => `<link rel="modulepreload" href="${u}">\n`).join('');
  return pack(Buffer.from(html.replace(/(href|src)="src\//g, `$1="v/${id}/src/`).replace(/<script type="module" src=/, m => links + m)), true);
}

/** Liefert Dateien aus dem Projektordner aus (node_modules und server/ bleiben privat) */
export async function staticHandler(req, res) {
  let path;
  try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400).end(); return; }
  if (path.endsWith('/')) path += 'index.html';
  const [, id, rest] = path.match(/^\/v\/([0-9a-f]{12})(\/.*)$/) ?? [];
  if (rest) path = rest;
  const file = normalize(join(root, path));
  // Nur Dateien innerhalb des Projektordners ausliefern
  if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  const top = file.slice(root.length + 1).split(sep)[0];
  if (top === 'node_modules' || top === 'server' || top.startsWith('.')) { res.writeHead(403).end(); return; }
  try {
    const f = extname(file) === '.html' ? await loadPage(file) : await load(file);
    // no-cache: Der Browser behält die Datei, fragt aber jedes Mal nach, ob sie noch stimmt (304 = ja)
    // Mit Kennung: für immer behalten, solange die Datei noch genau dieser Stand ist
    const fixed = id && versions.get(id)?.[file] === f.etag;
    const head = { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': fixed ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: f.etag, Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match']?.includes(f.etag)) { res.writeHead(304, head).end(); return; }
    const zipped = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    res.writeHead(200, zipped ? { ...head, 'Content-Encoding': 'gzip' } : head);
    res.end(zipped ? f.gz : f.data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Nicht gefunden');
  }
}

// Direkt gestartet (npm start): nur statische Dateien, Einzelspieler
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  createServer(staticHandler).listen(port, '127.0.0.1', () => {
    console.log(`Segelkampf läuft auf http://localhost:${port}  (Beenden mit Strg+C)`);
  });
}
