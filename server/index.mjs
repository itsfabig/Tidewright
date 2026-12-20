// =====================================================================
// MEHRSPIELER-SERVER: liefert das Spiel aus (wie npm start) und betreibt
// unter /ws eine WebSocket-Verbindung pro Browser.
//
//   npm run server                  -> http://localhost:8080/online.html
//   PORT=3000 npm run server        -> anderer Port
//   HOST=0.0.0.0 npm run server     -> auch im Heimnetz erreichbar
//
// Ablauf: Clients schicken Kommandos ({ type: 'input', cmd }), der Server
// rechnet die Simulation mit 60 Takten pro Sekunde und schickt 20-mal pro
// Sekunde einen Snapshot ({ type: 'snapshot', you, state, events, slots }).
// =====================================================================

import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { staticHandler } from '../scripts/serve.mjs';
import { createWorld, TICK } from './world.mjs';

const MAX_CATCHUP = 10;          // höchstens so viele Takte nachholen, falls der Server hängt

export function startServer({ port = 8080, host = '127.0.0.1', log = console.log } = {}) {
  const world = createWorld();
  const http = createServer(staticHandler);
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 4096 });
  const clients = new Map();     // ws -> Spieler-ID
  let nextId = 1;

  wss.on('connection', ws => {
    const id = nextId++;
    clients.set(ws, id);
    const ship = world.join(id);
    log(`Spieler ${id} verbunden (${ship ? 'Schiff ' + ship : 'Zuschauer'}), online: ${clients.size}`);
    ws.send(JSON.stringify({ type: 'welcome', id, you: ship, tick: TICK }));

    ws.on('message', data => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg && msg.type === 'input') world.input(id, msg.cmd);
    });
    ws.on('close', () => {
      clients.delete(ws);
      world.leave(id);
      log(`Spieler ${id} getrennt, online: ${clients.size}`);
    });
    ws.on('error', () => {});
  });

  /** Snapshot an alle schicken. Hier setzt später das Interessengebiet an. */
  function broadcast() {
    const snap = world.snapshot();
    const body = JSON.stringify(snap).slice(1);            // gemeinsamer Teil, nur einmal serialisiert
    for (const [ws, id] of clients) {
      if (ws.readyState !== ws.OPEN) continue;
      // Langsame Verbindung: lieber einen Snapshot auslassen als Rückstau aufbauen
      if (ws.bufferedAmount > 256 * 1024) continue;
      ws.send(`{"type":"snapshot","you":${JSON.stringify(world.shipOf(id))},${body}`);
    }
  }

  // Feste Takte, unabhängig davon, wie pünktlich setInterval feuert
  let last = performance.now(), acc = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    acc = Math.min(acc + (now - last) / 1000, TICK * MAX_CATCHUP);
    last = now;
    while (acc >= TICK) {
      acc -= TICK;
      if (world.tick()) broadcast();
    }
  }, 4);

  return new Promise((ok, fail) => {
    http.once('error', fail);
    http.listen(port, host, () => {
      const actual = http.address().port;
      ok({
        port: actual, world,
        close: () => new Promise(done => {
          clearInterval(loop);
          for (const ws of clients.keys()) ws.terminate();
          wss.close();
          http.close(() => done());
        }),
      });
    });
  });
}

/** IPv4-Adressen im Heimnetz, damit Mitspieler wissen, wohin sie surfen */
function lanAddresses() {
  return Object.values(networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  const host = (process.env.HOST || '127.0.0.1').trim();
  startServer({ port, host }).then(s => {
    console.log(`Segelkampf-Server läuft: http://localhost:${s.port}/online.html  (Beenden mit Strg+C)`);
    if (host === '0.0.0.0') for (const ip of lanAddresses()) console.log(`  im Heimnetz: http://${ip}:${s.port}/online.html`);
  }).catch(err => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} ist schon belegt. Anderer Port: PORT=3000 npm run server` : err);
    process.exit(1);
  });
}
