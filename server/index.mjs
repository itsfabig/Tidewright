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
//
// Anmeldung (optional, nur mit Supabase, siehe docs/supabase.md):
//   Browser -> { type: 'auth', token }   Zugangs-Token von Supabase
//   Browser -> { type: 'logout' }        wieder Gast
//   Server  -> { type: 'profile', profile, reward?, error? }
//   Server  -> { type: 'kicked', reason } dasselbe Konto hat sich woanders angemeldet
// Ohne Anmeldung spielt man als Gast, es wird nichts gespeichert.
// =====================================================================

import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { staticHandler } from '../scripts/serve.mjs';
import { createWorld, TICK } from './world.mjs';
import { loadEnv } from './env.mjs';
import { createAccounts, supabaseConfigFromEnv } from './accounts.mjs';

const MAX_CATCHUP = 10;          // höchstens so viele Takte nachholen, falls der Server hängt

/** Gold pro Gefecht. Gegen Menschen lohnt es sich mehr als gegen die KI. */
export const REWARDS = { winVsHuman: 100, winVsAI: 25, loss: 5 };

/**
 * accounts: Konten-Schnittstelle aus accounts.mjs oder null (nur Gäste).
 * publicAuth: { url, key } für den Browser (öffentlicher Schlüssel) oder null.
 */
export function startServer({ port = 8080, host = '127.0.0.1', log = console.log, accounts = null, publicAuth = null } = {}) {
  const conns = new Map();       // Spieler-ID -> { ws, user, authPending }
  const world = createWorld({ onResult });
  const configBody = JSON.stringify({ auth: publicAuth ? { url: publicAuth.url, key: publicAuth.key } : null });
  const http = createServer((req, res) => {
    // Öffentliche Einstellungen für den Browser: ob und wo man sich anmelden kann
    if (req.url === '/config.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(configBody);
      return;
    }
    staticHandler(req, res);
  });
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 4096 });
  const clients = new Map();     // ws -> Spieler-ID
  let nextId = 1;

  const send = (ws, msg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); };

  wss.on('connection', ws => {
    const id = nextId++;
    clients.set(ws, id);
    conns.set(id, { ws, user: null, authPending: false });
    const ship = world.join(id);
    log(`Spieler ${id} verbunden (${ship ? 'Schiff ' + ship : 'Zuschauer'}), online: ${clients.size}`);
    send(ws, { type: 'welcome', id, you: ship, tick: TICK, accounts: !!accounts });

    ws.on('message', data => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'input') world.input(id, msg.cmd);
      else if (msg.type === 'auth') authenticate(id, msg.token);
      else if (msg.type === 'logout') logout(id);
    });
    ws.on('close', () => {
      clients.delete(ws);
      conns.delete(id);
      world.leave(id);
      log(`Spieler ${id} getrennt, online: ${clients.size}`);
    });
    ws.on('error', () => {});
  });

  /** Token prüfen, Spieler laden (beim ersten Mal anlegen) und der Verbindung zuordnen */
  async function authenticate(id, token) {
    const conn = conns.get(id);
    if (!conn || conn.authPending) return;
    if (!accounts) {
      send(conn.ws, { type: 'profile', profile: null, error: 'Dieser Server hat keine Datenbank. Du spielst als Gast.' });
      return;
    }
    conn.authPending = true;
    try {
      const user = await accounts.verify(token);
      if (!user) { send(conn.ws, { type: 'profile', profile: null, error: 'Anmeldung abgelaufen oder ungültig. Bitte neu anmelden.' }); return; }
      const profile = await accounts.ensurePlayer(user.id, user.name);
      if (conns.get(id) !== conn) return;                 // Verbindung inzwischen weg
      // Dasselbe Konto ist schon verbunden: die alte Verbindung muss gehen
      for (const [otherId, other] of conns) {
        if (otherId !== id && other.user?.id === user.id) {
          send(other.ws, { type: 'kicked', reason: 'Du hast dich in einem anderen Fenster angemeldet.' });
          other.user = null;
          world.setLabel(otherId, null);
          other.ws.close(4001, 'angemeldet woanders');
        }
      }
      conn.user = { id: user.id, name: profile.name };
      world.setLabel(id, profile.name);
      log(`Spieler ${id} angemeldet als ${profile.name}`);
      send(conn.ws, { type: 'profile', profile });
    } catch (err) {
      log(`Anmeldung von Spieler ${id} fehlgeschlagen: ${err.message}`);
      send(conn.ws, { type: 'profile', profile: null, error: 'Die Datenbank antwortet gerade nicht. Du spielst vorerst als Gast.' });
    } finally {
      conn.authPending = false;
    }
  }

  function logout(id) {
    const conn = conns.get(id);
    if (!conn) return;
    conn.user = null;
    world.setLabel(id, null);
    send(conn.ws, { type: 'profile', profile: null });
  }

  /** Gefecht vorbei: angemeldete Spieler bekommen Sieg/Niederlage und Gold gutgeschrieben */
  function onResult({ winner, ships }) {
    if (!accounts) return;
    for (const s of ships) {
      const conn = s.player != null ? conns.get(s.player) : null;
      if (!conn?.user) continue;
      const won = winner != null && s.team === winner;
      const gold = won ? (s.opponentHuman ? REWARDS.winVsHuman : REWARDS.winVsAI) : REWARDS.loss;
      const user = conn.user;
      accounts.recordBattle(user.id, won, gold, { gegner: s.opponentHuman ? 'spieler' : 'ki' })
        .then(profile => {
          if (profile && conn.user?.id === user.id) send(conn.ws, { type: 'profile', profile, reward: { won, gold } });
        })
        .catch(err => log(`Gefecht für ${user.name} nicht gespeichert: ${err.message}`));
    }
  }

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

/** Supabase anbinden, falls in .env eingetragen. Sonst Gastmodus. */
async function accountsFromEnv(envFile) {
  const { config, missing } = supabaseConfigFromEnv();
  if (missing.length) {
    console.warn(`Supabase unvollständig eingerichtet, es fehlt: ${missing.join(', ')}. Weiter im Gastmodus.`);
    return {};
  }
  if (!config) {
    if (envFile.found) console.warn('.env gefunden, aber SUPABASE_URL und die Schlüssel sind leer. Ist die Datei gespeichert (Strg+S)? Weiter im Gastmodus.');
    else console.log('Keine .env im Projektordner: Gastmodus, es wird nichts gespeichert. Anleitung: docs/supabase.md');
    return {};
  }
  try {
    const accounts = await createAccounts(config);
    const problem = await accounts.check();
    if (problem) console.warn(`Achtung, Supabase meldet ein Problem: ${problem}`);
    else console.log(`Supabase verbunden (${config.url}): Anmeldung und Speichern aktiv.`);
    return { accounts, publicAuth: { url: config.url, key: config.publishable } };
  } catch (err) {
    console.warn(`Supabase konnte nicht geladen werden (${err.message}). Fehlt "npm install"? Weiter im Gastmodus.`);
    return {};
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const envFile = loadEnv();
  const port = Number(process.env.PORT) || 8080;
  const host = (process.env.HOST || '127.0.0.1').trim();
  accountsFromEnv(envFile).then(auth => startServer({ port, host, ...auth })).then(s => {
    console.log(`Segelkampf-Server läuft: http://localhost:${s.port}/online.html  (Beenden mit Strg+C)`);
    if (host === '0.0.0.0') for (const ip of lanAddresses()) console.log(`  im Heimnetz: http://${ip}:${s.port}/online.html`);
  }).catch(err => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} ist schon belegt. Anderer Port: PORT=3000 npm run server` : err);
    process.exit(1);
  });
}
