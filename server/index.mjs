// =====================================================================
// MEHRSPIELER-SERVER: liefert das Spiel aus (wie npm start) und betreibt
// unter /ws eine WebSocket-Verbindung pro Browser. Dahinter läuft die
// offene Welt (world.mjs) mit Inseln, Häfen, Händlern und Piraten.
//
//   npm run server                  -> http://localhost:8080/online.html
//   PORT=3000 npm run server        -> anderer Port
//   HOST=0.0.0.0 npm run server     -> auch im Heimnetz erreichbar
//   ZEITRAFFER=10 npm run server    -> Inselwirtschaft läuft zehnmal so schnell (zum Testen)
//
// Jeder Spieler ist Kapitän. Gäste bekommen einen Kapitän nur im
// Arbeitsspeicher (500 Gold, eine Fregatte, nichts wird gespeichert).
// Wer sich anmeldet (Supabase, docs/supabase.md), segelt mit seinem
// gespeicherten Schiff. Für beide gilt derselbe Ablauf:
//
//   Hafen  -> Markt, Werft, Ausrüstung   { type: 'port', action, ... }
//   Hafen  -> auslaufen                  { type: 'sail' }
//   See    -> Eingaben                   { type: 'input', cmd }
//   See    -> in eine Hafeneinfahrt segeln: der Server meldet { type: 'docked', port, outcome, ... }
//
// Server -> Browser:
//   { type: 'welcome', id, map, port, accounts }
//   { type: 'snapshot', you, focus, hold, state, events }     5-10-mal pro Sekunde, nur die Umgebung
//   { type: 'port', profile, port, market, board, message?, error? }
//   { type: 'sailed', profile } oder { type: 'sailed', error }
//   { type: 'docked', port, outcome, wins, gold, cargo, profile }
//   { type: 'profile', profile, error? }   (Anmeldung)
//   { type: 'kicked', reason }             dasselbe Konto hat sich woanders angemeldet
// =====================================================================

import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { staticHandler } from '../scripts/serve.mjs';
import { createWorld, loadoutFromDb, conditionForDb, TICK } from './world.mjs';
import { loadEnv } from './env.mjs';
import { createAccounts, createMemoryAccounts, supabaseConfigFromEnv } from './accounts.mjs';
import { MAP, islandById } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { repairMaterial, provisionsNeeded } from '../src/port/rules.js';

const MAX_CATCHUP = 10;          // höchstens so viele Takte nachholen, falls der Server hängt
const SAVE_EVERY = 60;           // Sekunden zwischen zwei Sicherungen der Wirtschaft

/** Hafen-Anfragen des Browsers streng prüfen. Rückgabe: { action, args } oder null */
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
export function sanitizePortRequest(msg) {
  const a = msg?.action;
  if (a === 'view' || a === 'aid') return { action: a, args: {} };
  if (a === 'trade' || a === 'load') {
    const qty = int(msg.qty, -1000, 1000);
    if (typeof msg.item !== 'string' || !Object.hasOwn(Eco.GOODS, msg.item) || !qty) return null;
    const place = msg.place === 'store' ? 'store' : 'hold';
    return { action: a, args: { item: msg.item, qty, buy: msg.buy === true, place } };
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

const countItems = (profile, type, where) => (profile?.items ?? [])
  .filter(i => i.type === type && (where.ship ? i.ship === where.ship : i.port === where.port))
  .reduce((a, i) => a + i.quantity, 0);
const activeShip = profile => profile?.ships.find(s => s.id === profile.activeShip) ?? profile?.ships[0];

/**
 * accounts: Konten-Schnittstelle aus accounts.mjs oder null (nur Gäste).
 * publicAuth: { url, key } für den Browser (öffentlicher Schlüssel) oder null.
 * world: Optionen für createWorld (Tests: npcs, random, economySpeed).
 */
export async function startServer({ port = 8080, host = '127.0.0.1', log = console.log, accounts = null, publicAuth = null, world: worldOpts = {} } = {}) {
  const conns = new Map();       // Verbindungs-ID -> { ws, user, store, captain, port, busy, name }
  const guests = createMemoryAccounts();
  let saved = null;
  if (accounts?.loadWorld) {
    try { saved = await accounts.loadWorld(); } catch (err) { log(`Wirtschaft nicht geladen (${err.message}), starte frisch.`); }
  }
  const world = createWorld({ economy: saved, onVoyageEnd, ...worldOpts });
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
  let nextId = 1;

  const send = (ws, msg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); };

  /** Gast-Kapitän für diese Verbindung (im Arbeitsspeicher, sofort verfügbar) */
  function becomeGuest(id, conn) {
    conn.user = null;
    conn.store = guests;
    conn.captain = `gast-${id}`;
    guests.ensurePlayer(conn.captain, `Gast ${id}`);          // legt den Gast synchron an
    conn.name = null;
    conn.port = guests.players.get(conn.captain)?.ships[0].port ?? 'port_royal';
    world.setLabel(id, null);
    world.setFocusPort(id, conn.port);
  }

  wss.on('connection', ws => {
    const id = nextId++;
    const conn = { ws, user: null, store: guests, captain: null, port: null, busy: false, name: null };
    conns.set(id, conn);
    world.join(id);
    becomeGuest(id, conn);
    log(`Spieler ${id} verbunden, online: ${conns.size}`);
    send(ws, { type: 'welcome', id, map: MAP.id, port: conn.port, tick: TICK, accounts: !!accounts });

    ws.on('message', data => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'input') world.input(id, msg.cmd);
      else if (msg.type === 'auth') authenticate(id, msg.token);
      else if (msg.type === 'logout') logout(id);
      else if (msg.type === 'port') handlePort(id, msg);
      else if (msg.type === 'sail') sail(id);
    });
    ws.on('close', () => {
      world.leave(id);              // Fahrt endet (oder das Schiff bleibt im Kampf noch eine Weile)
      conns.delete(id);
      guests.players.delete(`gast-${id}`);
      log(`Spieler ${id} getrennt, online: ${conns.size}`);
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
          other.ws.close(4001, 'angemeldet woanders');
        }
      }
      // Als Gast unterwegs? Die Gastfahrt endet ohne Folgen.
      world.dropShip(id);
      conn.user = { id: user.id, name: profile.name };
      conn.store = accounts;
      conn.captain = user.id;
      conn.name = profile.name;
      conn.port = activeShip(profile)?.port ?? profile.homePort ?? 'port_royal';
      world.setLabel(id, profile.name);
      world.setFocusPort(id, conn.port);
      log(`Spieler ${id} angemeldet als ${profile.name}`);
      send(conn.ws, { type: 'profile', profile, port: conn.port });
    } catch (err) {
      log(`Anmeldung von Spieler ${id} fehlgeschlagen: ${err.message}`);
      send(conn.ws, { type: 'profile', profile: null, error: 'Die Datenbank antwortet gerade nicht. Du spielst vorerst als Gast.' });
    } finally {
      conn.authPending = false;
    }
  }

  function logout(id) {
    const conn = conns.get(id);
    if (!conn || !conn.user) return;
    world.leave(id);                 // Fahrt des Kontos endet und wird gespeichert
    world.join(id);
    becomeGuest(id, conn);
    send(conn.ws, { type: 'profile', profile: null, port: conn.port });
  }

  // ------------------------------------------------------------ Hafen

  /** Alles, was das Hafenfenster braucht: Profil, Hafen, Markt aus dem echten Lager, Preistafel */
  async function portView(conn, extra = {}) {
    const st = extra.profile ? extra : await conn.store.portState(conn.captain);
    const isl = islandById(conn.port);
    const board = Eco.priceBoard(world.economy);
    return {
      profile: st.profile,
      port: { id: isl.id, name: isl.name, character: isl.character, ...Eco.islandInfo(world.economy, isl.id) },
      market: Eco.marketView(world.economy, conn.port),
      board: Object.fromEntries(MAP.islands.map(i => [i.id, { name: i.name, prices: board[i.id] }])),
      message: extra.message,
    };
  }

  /**
   * Ware für eine Aktion ins Hafenlager kaufen, falls dort zu wenig liegt
   * (Material für die Werft, Munition, Proviant). Bezahlt wird der Preis
   * aus dem echten Lager der Insel.
   */
  async function buyToStore(conn, profile, item, need) {
    const missing = need - countItems(profile, item, { port: conn.port });
    if (missing <= 0) return;
    const cost = Eco.quoteBuy(world.economy, conn.port, item, missing);
    if (cost == null) {
      const err = new Error('knapp');
      err.player = `${Eco.GOODS[item].name} ist hier knapp: Der Markt hat nur ${Math.floor(world.economy.ports[conn.port].stock[item])} Stück.`;
      throw err;
    }
    Eco.buy(world.economy, conn.port, item, missing);
    try {
      await conn.store.trade(conn.captain, { port: conn.port, item, qty: missing, gold: cost, place: 'store' });
    } catch (err) {
      world.economy.ports[conn.port].stock[item] += missing;      // Kauf gescheitert: Ware zurück ins Lager
      throw err;
    }
  }

  /** Handel zum Preis aus dem echten Lager */
  async function trade(conn, { item, qty, place }) {
    const n = Math.abs(qty);
    if (qty > 0) {
      const cost = Eco.quoteBuy(world.economy, conn.port, item, n);
      if (cost == null) {
        const err = new Error('leer'); err.player = `Der Markt hat nur noch ${Math.floor(world.economy.ports[conn.port].stock[item])} Stück.`; throw err;
      }
      Eco.buy(world.economy, conn.port, item, n);                 // sofort reservieren
      try { return await conn.store.trade(conn.captain, { port: conn.port, item, qty: n, gold: cost, place }); }
      catch (err) { world.economy.ports[conn.port].stock[item] += n; throw err; }
    }
    const gold = Eco.quoteSell(world.economy, conn.port, item, n);
    const res = await conn.store.trade(conn.captain, { port: conn.port, item, qty: -n, gold, place });
    world.economy.ports[conn.port].stock[item] += n;              // die Ware kommt auf der Insel an
    return res;
  }

  /** Hafen: Ansicht laden oder eine Aktion ausführen (eine Anfrage pro Verbindung gleichzeitig) */
  async function handlePort(id, msg) {
    const conn = conns.get(id);
    if (!conn) return;
    const reply = data => send(conn.ws, { type: 'port', ...data });
    if (conn.busy) return reply({ error: 'Einen Moment, die letzte Aktion läuft noch.' });
    const req = sanitizePortRequest(msg);
    if (!req) return reply({ error: 'Ungültige Anfrage.' });
    if (world.atSea(id) || !conn.port) return reply({ error: 'Du bist auf See. Segle in eine Hafeneinfahrt, um anzulegen.' });
    const captain = conn.captain;
    conn.busy = true;
    try {
      let res;
      if (req.action === 'view') res = null;
      else if (req.action === 'trade') res = await trade(conn, req.args);
      else {
        // Werft und Ausrüstung: fehlendes Material erst aus dem echten Markt ins Hafenlager kaufen
        const st = await conn.store.portState(captain);
        const ship = activeShip(st.profile);
        if (req.action === 'repair') {
          const pct = Math.min(req.args.pct, 100 - ship[req.args.kind]);
          if (pct > 0) await buyToStore(conn, st.profile, req.args.kind === 'hull' ? 'planken' : 'segeltuch', repairMaterial(pct));
        } else if (req.action === 'load' && req.args.qty > 0 && req.args.buy) {
          const item = req.args.item, cat = Eco.GOODS[item].category;
          const aboard = cat === 'munition'
            ? ['rundkugel', 'kettenkugel', 'kartaetsche'].reduce((a, t) => a + countItems(st.profile, t, { ship: ship.id }), 0)
            : countItems(st.profile, item, { ship: ship.id });
          const room = (cat === 'munition' ? ship.ammoCapacity : ship.provisionsCapacity) - aboard;
          if (room > 0) await buyToStore(conn, st.profile, item, Math.min(req.args.qty, room));
        } else if (req.action === 'aid') {
          // Notversorgung stellt Proviant: der kommt auch aus dem Lager der Insel (sofern da)
          const need = provisionsNeeded(Math.max(ship.crew, Math.ceil(ship.crewMax * 0.3)));
          const take = Math.min(need, Math.floor(world.economy.ports[conn.port].stock.proviant));
          world.economy.ports[conn.port].stock.proviant -= take;
        }
        res = await conn.store.portAction(captain, req.action, { ...req.args, buy: false });
      }
      if (conn.captain !== captain) return;
      reply(await portView(conn, res ?? {}));
    } catch (err) {
      if (!err.player) log(`Hafen-Aktion ${req.action} fehlgeschlagen: ${err.message}`);
      if (conn.captain === captain) reply({ error: err.player || 'Die Datenbank antwortet gerade nicht.' });
    } finally {
      conn.busy = false;
    }
  }

  /** Auslaufen: gespeichertes Schiff mit Ladung vor dem Hafen in die Welt setzen */
  async function sail(id) {
    const conn = conns.get(id);
    if (!conn || conn.busy || world.atSea(id) || !conn.port) return;
    const reply = data => send(conn.ws, { type: 'sailed', ...data });
    const captain = conn.captain, store = conn.store;
    conn.busy = true;
    try {
      const lo = await store.startSortie(captain);
      const ship = activeShip(lo.profile);
      const cargo = {};
      for (const i of lo.profile.items) if (i.ship === lo.ship && Eco.isCargo(i.type)) cargo[i.type] = (cargo[i.type] || 0) + i.quantity;
      const voyage = {
        store, captain, shipDbId: lo.ship, name: conn.name ?? `Gast ${id}`,
        loadout: loadoutFromDb(lo), cargo, cargoCap: ship?.cargoCapacity ?? 100, shipName: ship?.name ?? 'Möwe',
      };
      // Inzwischen getrennt oder Konto gewechselt: Fahrt sofort ohne Folgen beenden
      if (conns.get(id) !== conn || conn.captain !== captain || !world.launch(id, conn.port, voyage)) {
        await store.endVoyage(captain, lo.ship, { port: conn.port, cond: { hull: lo.hull, rig: lo.rig, crew: lo.crew, ammo: lo.ammo }, hold: cargo, details: { grund: 'abgebrochen' } });
        return;
      }
      log(`${voyage.name} läuft aus ${islandById(conn.port).name} aus (Rumpf ${lo.hull} %, ${lo.crew} Mann, Ladung ${Object.values(cargo).reduce((a, n) => a + n, 0)})`);
      conn.port = null;
      reply({ profile: lo.profile });
    } catch (err) {
      if (!err.player) log(`Auslaufen fehlgeschlagen: ${err.message}`);
      reply({ error: err.player || 'Die Datenbank antwortet gerade nicht.' });
    } finally {
      conn.busy = false;
    }
  }

  /** Fahrt vorbei (eingelaufen, besiegt oder gegangen): speichern und dem Spieler melden */
  function onVoyageEnd({ playerId, voyage, ship, port, outcome, cargo }) {
    if (!voyage?.store) return;
    const { store, captain, shipDbId } = voyage;
    const lost = outcome === 'niederlage';
    store.endVoyage(captain, shipDbId, {
      port, cond: conditionForDb(ship), hold: cargo, wins: voyage.wins, lost, gold: voyage.gold,
      details: { ausgang: outcome, ursache: ship.cause || null },
    }).then(profile => {
      const conn = conns.get(playerId);
      if (!conn || conn.captain !== captain) return;
      conn.port = port;
      world.setFocusPort(playerId, port);
      send(conn.ws, { type: 'docked', port, outcome, wins: voyage.wins, gold: voyage.gold, cause: ship.cause || null, cargo, profile });
    }).catch(err => log(`Fahrt von ${voyage.name} nicht gespeichert: ${err.message}`));
  }

  /** Snapshots: jeder bekommt nur seine Umgebung. Auf ruhiger See nur jeden zweiten Takt. */
  let snapCount = 0;
  function broadcast() {
    snapCount++;
    for (const [id, conn] of conns) {
      const ws = conn.ws;
      if (ws.readyState !== ws.OPEN) continue;
      if (snapCount % 2 && !world.busy(id)) continue;
      // Langsame Verbindung: lieber einen Snapshot auslassen als Rückstau aufbauen
      if (ws.bufferedAmount > 256 * 1024) continue;
      const snap = world.snapshotFor(id);
      if (snap) ws.send(JSON.stringify({ type: 'snapshot', ...snap }));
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

  // Wirtschaft regelmäßig sichern (nur mit Datenbank)
  const saveWorld = () => accounts?.saveWorld?.(world.economy).catch(err => log(`Wirtschaft nicht gespeichert: ${err.message}`));
  const saver = accounts?.saveWorld ? setInterval(saveWorld, SAVE_EVERY * 1000) : null;

  return new Promise((ok, fail) => {
    http.once('error', fail);
    http.listen(port, host, () => {
      const actual = http.address().port;
      ok({
        port: actual, world, guests, saveWorld,
        close: () => new Promise(done => {
          clearInterval(loop);
          if (saver) clearInterval(saver);
          for (const c of conns.values()) c.ws.terminate();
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
  const economySpeed = Math.min(100, Math.max(0.1, Number(process.env.ZEITRAFFER) || 1));
  accountsFromEnv(envFile).then(auth => startServer({ port, host, ...auth, world: { economySpeed } })).then(s => {
    console.log(`Segelkampf-Server läuft: http://localhost:${s.port}/online.html  (Beenden mit Strg+C)`);
    if (economySpeed !== 1) console.log(`Zeitraffer: Die Inselwirtschaft läuft ${economySpeed}-mal so schnell.`);
    if (host === '0.0.0.0') for (const ip of lanAddresses()) console.log(`  im Heimnetz: http://${ip}:${s.port}/online.html`);
    // Beim Beenden die Wirtschaft noch einmal sichern
    process.once('SIGINT', async () => { await s.saveWorld(); process.exit(0); });
  }).catch(err => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} ist schon belegt. Anderer Port: PORT=3000 npm run server` : err);
    process.exit(1);
  });
}
