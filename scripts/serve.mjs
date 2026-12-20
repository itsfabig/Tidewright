// Minimaler statischer Webserver ohne Abhängigkeiten.
// Nötig, weil Browser ES-Module (import/export) nicht über file:// laden.
//
//   npm start            -> http://localhost:8080
//   PORT=3000 npm start  -> anderer Port
//
// staticHandler wird auch vom Mehrspieler-Server (server/index.mjs) genutzt.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/** Liefert Dateien aus dem Projektordner aus (node_modules und server/ bleiben privat) */
export async function staticHandler(req, res) {
  let path;
  try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400).end(); return; }
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(root, path));
  // Nur Dateien innerhalb des Projektordners ausliefern
  if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  const top = file.slice(root.length + 1).split(sep)[0];
  if (top === 'node_modules' || top === 'server' || top.startsWith('.')) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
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
