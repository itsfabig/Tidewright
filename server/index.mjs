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
//
// Hafen (nur angemeldet, siehe docs/supabase.md, Migration 2):
//   Browser -> { type: 'port', action: 'view' | 'trade' | 'repair' | 'load' | 'hire' | 'aid', ... }
//   Server  -> { type: 'port', profile, port, market, message?, error? }
//   Browser -> { type: 'sail' }          auslaufen: gespeichertes Schiff ins Gefecht
//   Server  -> { type: 'sailed', profile } oder { type: 'sailed', error }
// Angemeldete Spieler steuern nur während einer Ausfahrt. Schaden, Mannschaft
// und verschossene Munition werden nach dem Gefecht am Schiff gespeichert.
// Ohne Anmeldung spielt man als Gast wie bisher, es wird nichts gespeichert.
// =====================================================================

import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { staticHandler } from '../scripts/serve.mjs';
import { createWorld, loadoutFromDb, conditionForDb, TICK } from './world.mjs';
import { loadEnv } from './env.mjs';
import { createAccounts, supabaseConfigFromEnv } from './accounts.mjs';

const MAX_CATCHUP = 10;          // höchstens so viele Takte nachholen, falls der Server hängt

/** Gold pro Gefecht. Gegen Menschen lohnt es sich mehr als gegen die KI. */
export const REWARDS = { winVsHuman: 150, winVsAI: 60, loss: 10 };

/** Hafen-Anfragen des Browsers streng prüfen. Rückgabe: { action, args } oder null */
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const ITEM = /^[a-z_]{2,24}$/;
export function sanitizePortRequest(msg) {
  const a = msg?.action;
  if (a === 'view' || a === 'aid') return { action: a, args: {} };
  if (a === 'trade' || a === 'load') {
    const qty = int(msg.qty, -1000, 1000);
    if (!ITEM.test(String(msg.item)) || !qty) return null;
    return { action: a, args: { item: msg.item, qty, buy: msg.buy === true } };
  }
  if (a === 'repair') {
    const pct = int(msg.pct, 1, 100);
    if ((msg.kind !== 'hull' && msg.kind !== 'rig') || !pct) return null;
    return { action: a, args: { kind: msg.kind, pct } };
  }
  if (a === 'hire') {
    const count = int(msg.count, -1000, 1000);
    return count ? { action: a, args: { count } } : null;
  }
  return null;
}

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
    conns.set(id, { ws, user: null, authPending: false, portBusy: false });
    const ship = world.join(id);
    log(`Spieler ${id} verbunden (${ship ? 'Schiff ' + ship : 'Zuschauer'}), online: ${clients.size}`);
    send(ws, { type: 'welcome', id, you: ship, tick: TICK, accounts: !!accounts });

    ws.on('message', data => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'input') {
        // Angemeldete Kapitäne liegen im Hafen, bis sie auslaufen
        if (!conns.get(id)?.user || world.sortieOf(id)) world.input(id, msg.cmd);
      }
      else if (msg.type === 'auth') authenticate(id, msg.token);
      else if (msg.type === 'logout') logout(id);
      else if (msg.type === 'port') handlePort(id, msg);
      else if (msg.type === 'sail') sail(id);
    });
    ws.on('close', () => {
      clients.delete(ws);
      conns.delete(id);
      const ended = world.endSortie(id);
      if (ended) finish(ended.sortie, ended.ship, 'flucht', 0, { grund: 'verbindung_getrennt' });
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
    const ended = world.endSortie(id);
    if (ended) finish(ended.sortie, ended.ship, 'flucht', 0, { grund: 'abgemeldet' });
    conn.user = null;
    world.setLabel(id, null);
    send(conn.ws, { type: 'profile', profile: null });
  }

  /** Hafen: Ansicht laden oder eine Aktion ausführen (eine Anfrage pro Verbindung gleichzeitig) */
  async function handlePort(id, msg) {
    const conn = conns.get(id);
    if (!conn) return;
    const reply = data => send(conn.ws, { type: 'port', ...data });
    if (!accounts || !conn.user) return reply({ error: 'Der Hafen ist nur mit Konto geöffnet.' });
    if (conn.portBusy) return reply({ error: 'Einen Moment, die letzte Aktion läuft noch.' });
    const req = sanitizePortRequest(msg);
    if (!req) return reply({ error: 'Ungültige Anfrage.' });
    if (world.sortieOf(id)) return reply({ error: 'Du bist auf See. Der Hafen öffnet nach dem Gefecht.' });
    const user = conn.user;
    conn.portBusy = true;
    try {
      const data = req.action === 'view'
        ? await accounts.portState(user.id)
        : await accounts.portAction(user.id, req.action, req.args);
      if (conn.user?.id === user.id) reply(data);
    } catch (err) {
      if (!err.player) log(`Hafen-Aktion ${req.action} von ${user.name} fehlgeschlagen: ${err.message}`);
      reply({ error: err.player || 'Die Datenbank antwortet gerade nicht.' });
    } finally {
      conn.portBusy = false;
    }
  }

  /** Auslaufen: gespeichertes Schiff aus der Datenbank ins Gefecht übernehmen */
  async function sail(id) {
    const conn = conns.get(id);
    if (!conn || !accounts || !conn.user || conn.portBusy || world.sortieOf(id)) return;
    const reply = data => send(conn.ws, { type: 'sailed', ...data });
    if (!world.shipOf(id)) return reply({ error: 'Beide Schiffe sind besetzt. Du schaust zu, bis ein Platz frei wird.' });
    const user = conn.user;
    conn.portBusy = true;
    try {
      const lo = await accounts.startSortie(user.id);
      const sortie = { userId: user.id, name: user.name, shipId: lo.ship };
      // Inzwischen getrennt oder Platz verloren: Ausfahrt sofort ohne Folgen beenden
      if (conns.get(id) !== conn || conn.user?.id !== user.id || !world.equip(id, loadoutFromDb(lo), sortie)) {
        await accounts.finishSortie(user.id, lo.ship, { hull: lo.hull, rig: lo.rig, crew: lo.crew, ammo: lo.ammo }, 'flucht', 0, { grund: 'abgebrochen' });
        return;
      }
      log(`${user.name} läuft aus (Rumpf ${lo.hull} %, Takelage ${lo.rig} %, ${lo.crew} Mann)`);
      reply({ profile: lo.profile });
    } catch (err) {
      if (!err.player) log(`Auslaufen von ${user.name} fehlgeschlagen: ${err.message}`);
      reply({ error: err.player || 'Die Datenbank antwortet gerade nicht.' });
    } finally {
      conn.portBusy = false;
    }
  }

  /** Ausfahrt in der Datenbank verbuchen. Rückgabe: Profil oder null */
  function finish(sortie, ship, outcome, gold, details = {}) {
    return accounts.finishSortie(sortie.userId, sortie.shipId, conditionForDb(ship), outcome, gold, details)
      .catch(err => { log(`Gefecht für ${sortie.name} nicht gespeichert: ${err.message}`); return null; });
  }

  /** Gefecht vorbei: Kapitäne auf Ausfahrt bekommen Schaden, Statistik und Gold verbucht */
  function onResult({ winner, ships }) {
    if (!accounts) return;
    for (const s of ships) {
      if (!s.sortie) continue;
      const won = winner != null && s.team === winner;
      const gold = won ? (s.opponentHuman ? REWARDS.winVsHuman : REWARDS.winVsAI) : REWARDS.loss;
      const sortie = s.sortie;
      finish(sortie, s.ship, won ? 'sieg' : 'niederlage', gold, { gegner: s.opponentHuman ? 'spieler' : 'ki', ursache: s.ship.cause || null })
        .then(profile => {
          const conn = s.player != null ? conns.get(s.player) : null;
          if (profile && conn?.user?.id === sortie.userId) send(conn.ws, { type: 'profile', profile, reward: { won, gold } });
        });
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
    else {
      console.log(`Supabase verbunden (${config.url}): Anmeldung und Speichern aktiv.`);
      // Nach einem Absturz hängen Schiffe eventuell noch "auf See": zurück in den Hafen
      try {
        const n = await accounts.releaseShips();
        if (n) console.log(`${n} Schiff(e) waren noch auf See und liegen wieder im Hafen.`);
      } catch (err) {
        console.warn(`Achtung: ${err.player || err.message} Ohne sie gibt es keinen Hafen.`);
      }
    }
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
