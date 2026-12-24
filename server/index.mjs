// =====================================================================
// MEHRSPIELER-SERVER: liefert das Spiel aus (wie npm start) und betreibt
// unter /ws eine WebSocket-Verbindung pro Browser. Dahinter läuft die
// offene Welt (world.mjs) mit Inseln, Häfen, Händlern und Piraten.
//
//   npm run server                  -> http://localhost:8080/online.html
//   PORT=3000 npm run server        -> anderer Port
//   HOST=0.0.0.0 npm run server     -> auch im Heimnetz erreichbar
//   WETTER=sturm npm run server     -> Sturm sofort vor Port Royal (rau, sturm, orkan, flaute), aus = immer schön
//   ZEITRAFFER=10 npm run server    -> Inselwirtschaft läuft zehnmal so schnell (zum Testen)
//
// Beobachter-Modus (God Mode) für den Admin: http://localhost:8080/beobachter.html
// Zugang über ADMIN_SCHLUESSEL in der .env, Details in server/observer.mjs.
//
// Jeder Spieler ist Kapitän. Gäste bekommen einen Kapitän nur im
// Arbeitsspeicher (500 Gold, eine Fregatte, nichts wird gespeichert).
// Wer sich anmeldet (Supabase, docs/supabase.md), segelt mit seinem
// gespeicherten Schiff. Für beide gilt derselbe Ablauf:
//
//   Hafen  -> Markt, Werft, Ausrüstung   { type: 'port', action, ... }
//   Hafen  -> auslaufen                  { type: 'sail', ration }  (ration: true = Notration nehmen, falls nötig)
//   See    -> Eingaben                   { type: 'input', cmd }
//   See    -> Autopilot                  { type: 'autopilot', points: [{ x, y } | { port }] } (aus: points null)
//   See    -> in eine Hafeneinfahrt segeln: der Server meldet { type: 'docked', port, outcome, ... }
//             mit town: <Hafen> in einer Stadt, in der ein Verwalter arbeitet (view, trade, cap_, ws_)
//   Hafen  -> Gerücht kaufen              { type: 'port', action: 'book_rumor', port }   aktuelle Preise dieses Hafens (tradebook.mjs)
//   Hafen  -> Postfahrt annehmen          { type: 'port', action: 'mail', to } (zurückgeben: 'mail_drop')
//   Neu    -> Fahrt nach einem Abbruch fortsetzen  { type: 'resume', token }
//   See    -> Truppen einsetzen         { type: 'troops' } (Entern, Landen, Abholen: was der Snapshot unter troops.action anbietet)
//   Bots   -> { type: 'hello', bot: true, name }   KI-Kapitän stellt sich vor (nur als Gast)
//   Admin  -> { type: 'admin', key }               Beobachter-Modus statt spielen
//
// Server -> Browser:
//   { type: 'welcome', id, map, port, accounts, resume }     resume: Kennwort zum Fortsetzen nach einem Abbruch
//   { type: 'resumed', ok, port, sea, ... }                  Antwort auf resume (ok: false = Fahrt gibt es nicht mehr)
//   { type: 'snapshot', you, focus, hold, auto, troops, state, events }     5-10-mal pro Sekunde, nur die Umgebung
//        mit ?delta in der Adresse: ships statt state.ships, nur Änderungen (src/net/snapshot.js)
//   { type: 'port', profile, port, home, towns, market, board, orders, empire, mail, forecast, message?, error? }
//        board: nur Häfen, deren Preise der Spieler kennt: { [Hafen]: { name, at, by, live?, prices } } (src/trade/book.js)
//   { type: 'sailed', profile, mail } oder { type: 'sailed', error }
//   { type: 'autopilot', error }           Kurs abgelehnt (sonst steht er im nächsten Snapshot unter auto)
//   { type: 'docked', port, outcome, wins, gold, mail, mailLost, cargo, profile, lost? }   (mail: Lohn der Postfahrt)
//        lost: { ship, payout, replaced } nach einer Niederlage: Das Schiff ist weg
//   { type: 'charter', text, bad, profile?, mine }   Neues von einem angeheuerten Kapitän (charters.mjs)
//   { type: 'crew', text, bad, profile? }            Neues aus der eigenen Mannschaft (crew.mjs)
//   { type: 'troops', text, bad, title?, profile? }  Neues von der Armee: Ausbildung, Landung, Prise (troops.mjs)
//   { type: 'daily', text, bad, done?, daily }       Fortschritt bei einem Tagesauftrag (daily.mjs)
//   { type: 'profile', profile, error? }   (Anmeldung)
//   { type: 'kicked', reason }             dasselbe Konto hat sich woanders angemeldet
// =====================================================================

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { staticHandler } from '../scripts/serve.mjs';
import { createWorld, loadoutFromDb, conditionForDb, TICK } from './world.mjs';
import { createObserver, adminAccess, goodsText } from './observer.mjs';
import { sanitizeWorkshopRequest, createWorkshops } from './workshops.mjs';
import { sanitizeCrewRequest, createCrew } from './crew.mjs';
import { sanitizeCharterRequest, createCharters } from './charters.mjs';
import { sanitizeTroopRequest, createTroops, islandOf } from './troops.mjs';
import { sanitizeDailyRequest, createDaily } from './daily.mjs';
import { createOrders, mailOffers } from './orders.mjs';
import { sanitizeBookRequest, createNotice } from './tradebook.mjs';
import { sanitizeDepotRequest, depotFull } from './depot.mjs';
import { SHIP_TYPES, insuranceCost, insurancePays, resaleValue, builtIn, insurable, freeCover, sellable, randomShipName } from '../src/config/schiffe.js';
import { EMPIRE } from '../src/config/reich.js';
import { loadEnv } from './env.mjs';
import { createAccounts, createMemoryAccounts, supabaseConfigFromEnv } from './accounts.mjs';
import { MAP, islandById } from '../src/world/map.js';
import { forecast, WEATHER_TYPES } from '../src/world/weather.js';
import * as Eco from '../src/world/economy.js';
import { createEncoder } from '../src/net/snapshot.js';
import { repairMaterial, provisionsNeeded, rationFor, seaworthiness } from '../src/port/rules.js';
import { buildQuote, canBuild } from '../src/port/shipyard.js';
import { splitTake } from '../src/craft/workshop.js';
import { sizeOf } from '../src/army/troops.js';
import { TROOPS, BARRACKS } from '../src/config/truppen.js';

const MAX_CATCHUP = 10;          // höchstens so viele Takte nachholen, falls der Server hängt
const SAVE_EVERY = 60;           // Sekunden zwischen zwei Sicherungen der Wirtschaft
const OBSERVER_MAX_TRIES = 5;    // falsche Admin-Schlüssel pro Verbindung
const PING_EVERY = 10;           // Sekunden: Wer bis zum nächsten Mal nicht antwortet, ist weg
/** So lange (Sekunden) wartet der Server nach einem Abbruch auf den Spieler: auf See, im Hafen (nur Gäste, Konten sind gespeichert) */
export const RESUME_WAIT = { sea: 45, port: 600 };

/** Waren, die die Kaserne braucht */
const ARMY_GOODS = [...new Set([...Object.values(TROOPS), ...BARRACKS].flatMap(o => Object.keys(o.goods)))];

/** Hafen-Anfragen des Browsers streng prüfen. Rückgabe: { action, args } oder null */
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
export function sanitizePortRequest(msg) {
  const a = msg?.action;
  if (a === 'view' || a === 'aid' || a === 'mail_drop') return { action: a, args: {} };
  if (a === 'mail') return typeof msg.to === 'string' && MAP.islands.some(i => i.id === msg.to) ? { action: a, args: { to: msg.to } } : null;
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
  if (a === 'ship_buy') {
    if (typeof msg.shipType !== 'string' || !Object.hasOwn(SHIP_TYPES, msg.shipType)) return null;
    const max = int(msg.max, 1, 1e6);                  // höchstens so viel will der Spieler zahlen
    return { action: a, args: { type: msg.shipType, ...(max ? { max } : {}) } };
  }
  if (a === 'ship_switch') return typeof msg.ship === 'string' && msg.ship.length <= 64 ? { action: a, args: { ship: msg.ship } } : null;
  if (a === 'ship_insure' || a === 'ship_sell') return { action: a, args: {} };
  if (typeof a === 'string' && a.startsWith('crew_')) return sanitizeCrewRequest(msg);
  if (typeof a === 'string' && a.startsWith('troop_')) return sanitizeTroopRequest(msg);
  if (typeof a === 'string' && a.startsWith('daily_')) return sanitizeDailyRequest(msg);
  if (typeof a === 'string' && a.startsWith('book_')) return sanitizeBookRequest(msg);
  if (typeof a === 'string' && a.startsWith('depot_')) return sanitizeDepotRequest(msg);
  if (typeof a === 'string' && a.startsWith('cap_')) return sanitizeCharterRequest(msg);
  if (typeof a === 'string' && a.startsWith('ws_')) return sanitizeWorkshopRequest(msg);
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
 * manual: true = keine eigene Uhr und kein Netzwerk. Die Welt läuft nur über
 *   advance(sekunden) weiter, Mitspieler kommen über connect(ws) dazu, und alle
 *   Zeiten (auch der Werkstätten) folgen der Weltzeit. Snapshots entfallen. Damit
 *   spult scripts/spieler-sim.mjs Stunden in Minuten vor, mit den echten Regeln.
 */
export async function startServer({ port = 8080, host = '127.0.0.1', log = console.log, accounts = null, publicAuth = null, adminKey = '', world: worldOpts = {}, resumeWait = RESUME_WAIT, manual = false } = {}) {
  const conns = new Map();       // Verbindungs-ID -> { ws, user, store, captain, port, busy, name }
  const saving = new Map();      // Kapitän -> Versprechen: Ende der Fahrt wird gerade gespeichert
  const guests = createMemoryAccounts();
  let saved = null;
  if (accounts?.loadWorld) {
    try { saved = await accounts.loadWorld(); } catch (err) { log(`Wirtschaft nicht geladen (${err.message}), starte frisch.`); }
  }
  const world = createWorld({
    economy: saved, onVoyageEnd, onEvents: list => { observer.worldEvents(list); daily.worldEvents(list); }, onConvoy: e => daily.convoyEnd(e), army: armyLink(),
    empire: worldOpts.npcs === undefined, onEmpire: (text, port) => observer.note('reich', text, { port }),
    clock: manual ? undefined : Date.now, onPlace: (captain, id, rec) => workshops.placeFound(captain, id, rec),
    onFort: held => observer.note('kampf', held ? 'Die Piraten haben ihre Festung auf dem Galgenberg wieder besetzt' : 'Die Piratenfestung auf dem Galgenberg ist gefallen, das Nadelöhr ist vorerst ruhig', {}),
    ...worldOpts,
    captains: worldOpts.captains === false ? { pool: [] } : { ...worldOpts.captains, onArrive: e => charters.arrived(e), onLost: e => charters.lost(e), onShelter: e => charters.shelter(e) },
    fleet: { presence, onDock: (u, r) => crew.onDock(u, r), onLost: u => crew.onLost(u), onWin: (u, w) => crew.onWin(u, w) },
  });
  /** Anschluss der Welt an die Armee, die es erst nach den Werkstätten gibt */
  function armyLink() {
    const names = ['changed', 'known', 'raidOf', 'islets', 'land', 'pickUp', 'prize', 'news'];
    return Object.fromEntries(names.map(k => [k, (...args) => troops[k](...args)]));
  }
  /** Wo ist dieser Kapitän? { playerId, port (null auf See), voyage } oder null, wenn er nicht verbunden ist */
  function presence(captain) {
    for (const [playerId, c] of conns) if (c.captain === captain && !c.admin) return { playerId, port: c.port, voyage: world.voyageOf(playerId) };
    return null;
  }
  const observer = createObserver({ world });
  const orders = createOrders({
    eco: () => world.economy, now: () => world.state.time, empire: () => world.empire,
    onEvent: (text, port) => observer.note('auftrag', text, { port }),
  });
  const notice = createNotice({ eco: () => world.economy, now: manual ? () => Math.round(world.state.time * 1000) : Date.now });
  notice.update();
  const workshops = createWorkshops({
    notice: notice.view,
    eco: () => world.economy, timeScale: worldOpts.economySpeed ?? 1, log,
    ...(manual ? { now: () => Math.round(world.state.time * 1000) } : {}),
    blocked: (port, item) => !!orders.find(port, item),
    portOf: captain => presence(captain)?.port ?? null,
    onTroops: (captain, n) => tell(captain, { type: 'troops', bad: false, ...n }),
    note: (text, port) => observer.note('werkstatt', text, { port }),
    random: worldOpts.random,
  });
  /** Neuigkeit sofort an den Browser des Spielers, falls er verbunden ist */
  function tell(owner, msg) {
    for (const conn of conns.values()) if (conn.captain === owner) send(conn.ws, msg);
  }
  const crew = createCrew({
    workshops, log, presence, fleet: () => world.fleet, eco: () => world.economy, wind: () => world.state.wind,
    ...(manual ? { now: () => Math.round(world.state.time * 1000) } : {}),
    blocked: (port, item) => !!orders.find(port, item),
    onNews: (owner, { text, bad, profile }) => tell(owner, { type: 'crew', text, bad, profile: profile ?? undefined }),
    note: (text, port) => observer.note('mannschaft', text, { port }),
  });
  const troops = createTroops({
    workshops, log, timeScale: worldOpts.economySpeed ?? 1, random: worldOpts.random,
    ...(manual ? { now: () => Math.round(world.state.time * 1000) } : {}),
    guarded: (captain, p) => world.guarding(captain, p),
    onRaid: (islet, won) => world.nests?.raidOver(islet, won),
    tell: (captain, msg) => tell(captain, { type: 'troops', ...msg, profile: msg.profile ?? undefined }),
    note: (text, port) => observer.note('kampf', text, { port }),
  });
  const daily = createDaily({
    workshops, captainOf: id => conns.get(id)?.captain ?? null,
    tell: (captain, msg) => tell(captain, { type: 'daily', ...msg }),
    note: text => observer.note('auftrag', text, {}),
  });
  if (accounts?.workshopsAll) await workshops.loadAll(accounts);
  const charters = createCharters({
    eco: () => world.economy, captains: () => world.captains, orders, log,
    learn: (owner, port) => workshops.learn(owner, port, 'kapitaen'),
    ...(manual ? { now: () => world.state.time } : {}),
    note: (text, port) => observer.note('auftrag', text, { port }),
    onNews(owner, { text, bad, profile }) {
      tell(owner, { type: 'charter', text, bad, profile: profile ?? undefined, mine: charters.running(owner) });
    },
  });
  if (accounts?.chartersAll) await charters.loadAll(accounts);
  const access = adminAccess(adminKey, host);
  const economySpeed = worldOpts.economySpeed ?? 1;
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
  // Komprimiert wird mit Gedächtnis über Nachrichten hinweg: Aufeinanderfolgende Snapshots ähneln sich stark
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 4096, perMessageDeflate: { zlibDeflateOptions: { level: 3 } } });
  let nextId = 1;

  const send = (ws, msg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); };

  /** Gast-Kapitän für diese Verbindung (im Arbeitsspeicher, sofort verfügbar) */
  function becomeGuest(id, conn) {
    conn.user = null;
    conn.store = guests;
    conn.captain = `gast-${id}`;
    guests.ensurePlayer(conn.captain, `Gast ${id}`);          // legt den Gast synchron an
    conn.name = null;
    conn.report = false;
    conn.port = guests.players.get(conn.captain)?.ships[0].port ?? 'port_royal';
    world.setLabel(id, `Gast ${id}`);                       // sonst heißen alle Gastschiffe gleich
    world.setFocusPort(id, conn.port);
  }

  function connect(ws, { delta = false } = {}) {
    const id = nextId++;
    const conn = { ws, id, resume: randomUUID(), lostAt: null, missed: null, encode: null, user: null, store: guests, captain: null, port: null, busy: false, name: null, bot: false, admin: false, adminTries: 0 };
    conns.set(id, conn);
    world.join(id);
    becomeGuest(id, conn);
    log(`Spieler ${id} verbunden, online: ${conns.size}`);
    send(ws, { type: 'welcome', id, map: MAP.id, port: conn.port, tick: TICK, accounts: !!accounts, resume: conn.resume });
    if (delta) conn.encode = createEncoder();
    attach(ws, conn, delta);
    return id;
  }
  wss.on('connection', (ws, req) => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    connect(ws, { delta: new URL(req.url, 'http://x').searchParams.has('delta') });
  });

  /** Nachrichten dieser Leitung gehören zu conn. Nach resume gehören sie zur alten Verbindung des Spielers. */
  function attach(ws, conn, delta) {
    ws.on('message', data => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object' || conn.ws !== ws) return;
      const id = conn.id;
      if (msg.type === 'admin') return becomeAdmin(id, msg.key);
      if (conn.admin) return;                          // Beobachter spielen nicht mit
      if (msg.type === 'resume') resume(conn, msg.token, delta, old => { conn = old; });
      else if (msg.type === 'hello') hello(id, msg);
      else if (msg.type === 'input') world.input(id, msg.cmd);
      else if (msg.type === 'autopilot') {
        const { error } = world.autopilot(id, msg.points ?? null, crew.mate(conn.captain));
        if (error) send(ws, { type: 'autopilot', error });
      }
      else if (msg.type === 'troops') world.troops(id);
      else if (msg.type === 'auth') authenticate(id, msg.token);
      else if (msg.type === 'logout') logout(id);
      else if (msg.type === 'port') handlePort(id, msg);
      else if (msg.type === 'sail') sail(id, msg.ration === true);
    });
    ws.on('close', code => {
      if (conn.ws !== ws || conns.get(conn.id) !== conn) return;      // inzwischen ersetzt oder schon weg
      // 1001: Seite neu geladen oder zu, 1006: Leitung gerissen, 4000: Browser hörte nichts mehr (net.js). Dann kann der Spieler gleich wieder da sein.
      if ([1001, 1006, 4000].includes(code) && !conn.admin && !manual) return hold(conn);
      drop(conn);
    });
    ws.on('error', () => {});
  }

  /** Leitung weg: Der Spieler bleibt eine Weile in der Welt. Ohne Autopilot holt die Mannschaft die Segel ein. */
  function hold(conn) {
    conn.lostAt = performance.now();
    if (!world.voyageOf(conn.id)?.auto) world.input(conn.id, { rudder: 0, sailSet: 0 });
    log(`Spieler ${conn.id} hat die Verbindung verloren, warte auf ihn`);
  }

  /** Verbindung endgültig vergessen */
  function drop(conn) {
    const { id } = conn;
    world.leave(id);                // Fahrt endet (oder das Schiff bleibt im Kampf noch eine Weile)
    conns.delete(id);
    guests.players.delete(`gast-${id}`);
    orders.dropMail(`gast-${id}`);
    workshops.remove(`gast-${id}`);
    charters.remove(`gast-${id}`);
    world.discoveries.forget(`gast-${id}`);
    log(`Spieler ${id} getrennt, online: ${conns.size}`);
  }

  /** Jede Sekunde: Wer zu lange weg ist, dessen Fahrt endet wie beim Verlassen des Spiels */
  function dropLost() {
    for (const conn of [...conns.values()]) {
      if (conn.lostAt == null || conn.busy) continue;
      const wait = world.atSea(conn.id) || conn.user ? resumeWait.sea : resumeWait.port;
      if (performance.now() - conn.lostAt > wait * 1000) drop(conn);
    }
  }

  /**
   * Nach einem Abbruch weiterspielen: Die neue Leitung übernimmt die alte Verbindung
   * samt Schiff, Ladung und Gold. fresh: gerade erst angelegte Verbindung dieser Leitung.
   * take(old): ab jetzt gehören die Nachrichten der neuen Leitung zu old.
   */
  async function resume(fresh, token, delta, take) {
    const ws = fresh.ws, find = () => [...conns.values()].find(c => c !== fresh && c.resume === token && !c.admin);
    let old = typeof token === 'string' ? find() : null;
    // Die alte Leitung sieht noch offen aus: toter Rest nach einem Netzwechsel oder ein zweites Fenster, das wirklich spielt?
    if (old && old.lostAt == null) old = await answers(old.ws) ? null : find();
    if (conns.get(fresh.id) !== fresh) return;
    if (!old || fresh.user || fresh.authPending || fresh.busy || world.atSea(fresh.id)) return send(ws, { type: 'resumed', ok: false });
    const before = old.ws;
    old.ws = ws; old.lostAt = null; old.encode = delta ? createEncoder() : null;
    take(old);
    before.terminate();
    drop(fresh);
    world.snapshotFor(old.id);                        // Ereignisse von unterwegs nicht nachträglich abspielen
    log(`Spieler ${old.id} ist wieder da`);
    tellResumed(old);
  }

  /** Antwortet der Browser am anderen Ende noch? */
  const answers = ws => new Promise(ok => {
    if (ws.readyState !== ws.OPEN) return ok(false);
    const done = yes => { clearTimeout(timer); ws.off('pong', pong); ok(yes); };
    const pong = () => done(true), timer = setTimeout(done, 1500, false);
    ws.on('pong', pong);
    ws.ping();
  });

  async function tellResumed(conn) {
    const { ws, captain, missed } = conn;
    let profile = null;
    try { ({ profile } = await conn.store.portState(captain)); } catch (err) { log(`Profil nach dem Wiederverbinden nicht geladen: ${err.message}`); }
    if (conn.ws !== ws || conn.captain !== captain) return;
    const sea = world.atSea(conn.id);
    send(ws, {
      type: 'resumed', ok: true, sea, port: conn.port, origin: world.voyageOf(conn.id)?.origin ?? null, account: !!conn.user, profile,
      mail: orders.mailOf(captain), charters: charters.running(captain), mate: crew.mate(captain), daily: daily.of(captain),
    });
    if (missed && !sea) send(ws, missed);             // in der Zwischenzeit eingelaufen oder besiegt
    if (conn.missed === missed) conn.missed = null;
  }

  /** KI-Kapitän (scripts/bots.mjs) stellt sich vor: Name für Schiff und Beobachter */
  function hello(id, msg) {
    const conn = conns.get(id);
    if (!conn || conn.user || msg.bot !== true || typeof msg.name !== 'string') return;
    conn.bot = true;
    conn.name = msg.name.replace(/[^\p{L}\p{N} ()._-]/gu, '').slice(0, 40) || `Bot ${id}`;
    world.setLabel(id, conn.name);
  }

  /** Beobachter-Modus: Schlüssel prüfen, Schiff abgeben, ab jetzt alles sehen */
  function becomeAdmin(id, key) {
    const conn = conns.get(id);
    if (!conn || conn.admin) return;
    if (access.mode === 'off') {
      return send(conn.ws, { type: 'admin', ok: false, error: 'Der Beobachter-Modus ist aus. Trag ADMIN_SCHLUESSEL in die .env ein und starte den Server neu.' });
    }
    if (conn.adminTries >= OBSERVER_MAX_TRIES || !access.check(key)) {
      conn.adminTries++;
      log(`Beobachter-Anmeldung von Verbindung ${id} abgelehnt (falscher Schlüssel)`);
      return send(conn.ws, { type: 'admin', ok: false, error: conn.adminTries > OBSERVER_MAX_TRIES ? 'Zu viele Versuche. Seite neu laden.' : 'Falscher Schlüssel.' });
    }
    world.leave(id);                 // eine laufende Fahrt endet, der Beobachter hat kein Schiff
    conn.admin = true; conn.port = null;
    log(`Verbindung ${id} beobachtet jetzt die Welt (God Mode)`);
    send(conn.ws, observer.welcome({ speed: economySpeed, open: access.mode === 'open' }));
  }

  /** Token prüfen, Spieler laden (beim ersten Mal anlegen) und der Verbindung zuordnen */
  async function authenticate(id, token) {
    const conn = conns.get(id);
    if (!conn || conn.authPending || conn.admin) return;
    if (!accounts) {
      send(conn.ws, { type: 'profile', profile: null, error: 'Dieser Server hat keine Datenbank. Du spielst als Gast.' });
      return;
    }
    conn.authPending = true;
    try {
      const user = await accounts.verify(token);
      if (!user) { send(conn.ws, { type: 'profile', profile: null, error: 'Anmeldung abgelaufen oder ungültig. Bitte neu anmelden.' }); return; }
      // Schon mit diesem Konto unterwegs (neues Token nach Ablauf): nichts anfassen
      if (conn.user?.id === user.id) {
        const { profile } = await accounts.portState(user.id);
        send(conn.ws, { type: 'profile', profile, ...(world.atSea(id) ? {} : { port: conn.port }) });
        return;
      }
      // Dasselbe Konto ist schon verbunden: die alte Verbindung muss gehen, ihre Fahrt wird zuerst gespeichert
      const kickOthers = () => {
        for (const other of [...conns.values()]) {
          if (other === conn || other.user?.id !== user.id) continue;
          send(other.ws, { type: 'kicked', reason: 'Du hast dich in einem anderen Fenster angemeldet.' });
          other.ws.close(4001, 'angemeldet woanders');
          drop(other);
        }
      };
      kickOthers();
      await saving.get(user.id);
      const profile = await accounts.ensurePlayer(user.id, user.name);
      if (conns.get(id) !== conn) return;                 // Verbindung inzwischen weg
      kickOthers();                                       // zwei Anmeldungen gleichzeitig
      // Als Gast unterwegs? Die Gastfahrt endet ohne Folgen.
      world.dropShip(id);
      orders.dropMail(`gast-${id}`);
      workshops.remove(`gast-${id}`);
      charters.remove(`gast-${id}`);
      conn.report = true;                                 // Was war los, während er weg war?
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

  /** Alles, was das Hafenfenster braucht: Profil, Hafen, Markt aus dem echten Lager, Handelsbuch */
  async function portView(conn, extra = {}, port = conn.port) {
    const st = extra.profile ? extra : await conn.store.portState(conn.captain);
    const isl = islandById(port), remote = port !== conn.port;
    const workshop = await workshops.view(conn.store, conn.captain, {
      name: who(conn), withReport: conn.report, ship: { port: conn.port, hull: activeShip(st.profile)?.type },
    });
    // Fremde Preise nur, so weit der Spieler sie kennt. Was hier gilt, sieht er selbst.
    const board = workshops.board(conn.captain, conn.port), market = Eco.marketView(world.economy, port);
    return {
      profile: st.profile,
      workshop,
      tavern: charters.view(conn.store, conn.captain, port),
      home: conn.port,                                    // hier liegt das eigene Schiff
      towns: workshops.townsOf(conn.captain),             // Städte mit Verwalter, auch aus der Ferne offen
      army: armyMarket(conn, workshop),
      port: { id: isl.id, remote, name: isl.name, character: isl.character, ...Eco.islandInfo(world.economy, isl.id) },
      market: market.map(m => {
        const o = orders.find(port, m.item);
        if (o) return { ...m, order: { left: o.left, bonus: o.bonus } };
        const left = world.empire?.seeks(port, m.item);
        return left ? { ...m, empire: { left, bonus: EMPIRE.bonus } } : m;
      }),
      empire: world.empire?.view() ?? null,
      orders: orders.view(),
      forecast: forecast(world.state, MAP),
      mail: { current: orders.mailOf(conn.captain), offers: remote ? [] : mailOffers(port) },
      board: { ...board, [port]: { name: isl.name, at: workshop.now, by: remote ? 'leute' : 'besuch', live: true, prices: Object.fromEntries(market.map(m => [m.item, Eco.quotesOf(m)])) } },
      message: extra.message,
    };
  }

  /** Preise und Bevölkerung im Heimathafen (ohne Kaserne: hier), damit die Kaserne ihre Kosten auch aus der Ferne zeigt */
  function armyMarket(conn, workshop) {
    const port = workshop.troops?.home ?? conn.port;
    return { port, ...islandOf(world.economy, port), rows: Object.fromEntries(ARMY_GOODS.map(i => [i, Eco.marketRow(world.economy, port, i)])) };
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
      observer.note('handel', `${who(conn)} kauft in ${islandById(conn.port).name}: ${goodsText({ [item]: missing })} für ${cost} Gold (Werft/Ausrüstung)`, { port: conn.port });
    } catch (err) {
      world.economy.ports[conn.port].stock[item] += missing;      // Kauf gescheitert: Ware zurück ins Lager
      throw err;
    }
  }

  /** Handel zum Preis aus dem echten Lager. remote: über den Verwalter, dann zählt nur das Hafenlager dort */
  async function trade(conn, { item, qty, place, port, remote }) {
    if (remote) place = 'store';
    const n = Math.abs(qty);
    if (qty > 0) {
      if (place === 'store' && Eco.isCargo(item)) {
        const room = workshops.depotRoom(conn.captain, (await conn.store.portState(conn.captain)).profile, port);
        if (!room) throw depotFull(port);
        if (room < n) {
          const err = new Error('lager'); err.player = `In deinem Hafenlager in ${islandById(port).name} ist nur noch Platz für ${room} Stück. Unter „Lager“ kannst du mehr Lagerraum kaufen.`; throw err;
        }
      }
      if (orders.find(port, item)) {
        const err = new Error('gesucht'); err.player = `${Eco.GOODS[item].name} wird hier dringend gesucht. Die Stadt gibt nichts davon ab.`; throw err;
      }
      const cost = Eco.quoteBuy(world.economy, port, item, n);
      if (cost == null) {
        const err = new Error('leer'); err.player = `Der Markt hat nur noch ${Math.floor(world.economy.ports[port].stock[item])} Stück.`; throw err;
      }
      Eco.buy(world.economy, port, item, n);                      // sofort reservieren
      let res;
      try { res = await conn.store.trade(conn.captain, { port, item, qty: n, gold: cost, place, remote }); }
      catch (err) { world.economy.ports[port].stock[item] += n; throw err; }
      observer.note('handel', `${who(conn)} kauft in ${islandById(port).name}: ${goodsText({ [item]: n })} für ${cost} Gold`, { port });
      return res;
    }
    const bonus = orders.deliver(port, item, n);                  // Stadtauftrag: Menge sofort vormerken
    const gold = Eco.quoteSell(world.economy, port, item, n) + bonus.gold;
    let res;
    try { res = await conn.store.trade(conn.captain, { port, item, qty: -n, gold, place, remote }); }
    catch (err) { bonus.undo(); throw err; }
    world.economy.ports[port].stock[item] += n;                   // die Ware kommt auf der Insel an
    observer.note('handel', `${who(conn)} verkauft in ${islandById(port).name}: ${goodsText({ [item]: n })} für ${gold} Gold`, { port });
    if (!bonus.n) return res;
    observer.note('auftrag', `${who(conn)} liefert ${goodsText({ [item]: bonus.n })} für ${bonus.text} in ${islandById(port).name}, ${bonus.gold} Gold Bonus`, { port });
    return { ...res, message: `${res.message ?? 'Verkauft.'} Davon ${bonus.gold} Gold Bonus für ${bonus.text}.` };
  }

  /**
   * Neubau: eigenes Material (Hafenlager, dann Laderaum) und dazu, was die Werft mit Aufschlag
   * aus dem Lager der Insel nimmt. Ein offener Stadtauftrag sperrt die Werft nicht: Das Material
   * steckt danach im Schiff und kann nicht für den Bonus zurückverkauft werden.
   */
  async function buildShip(conn, { type, max }, deny) {
    const { profile } = await conn.store.portState(conn.captain), ship = activeShip(profile), port = conn.port;
    const count = (item, from) => countItems(profile, item, from === 'store' ? { port } : { ship: ship?.id ?? null });
    const q = buildQuote(type, item => count(item, 'store') + (ship ? count(item, 'hold') : 0), item => Eco.marketRow(world.economy, port, item));
    if (!canBuild(q)) deny(`Für den Bau fehlt hier Material: ${goodsText(q.missing)}. Bring es selbst mit oder warte auf Nachschub.`);
    if (max && q.gold > max) deny(`Das Material ist gerade teurer geworden: Der Neubau kostet jetzt ${q.gold} Gold.`);
    const stock = world.economy.ports[port].stock;
    for (const [item, n] of Object.entries(q.buy)) stock[item] -= n;                // sofort reservieren
    try {
      const res = await conn.store.shipAction(conn.captain, 'buy', { type, name: randomShipName(), gold: q.gold, port, take: splitTake(q.own, count) });
      const used = [goodsText(q.own) && `von dir ${goodsText(q.own)}`, goodsText(q.buy) && `vom Markt ${goodsText(q.buy)}`].filter(Boolean).join(', ');
      observer.note('handel', `Die Werft in ${islandById(port).name} baut für ${who(conn)} eine ${SHIP_TYPES[type].name}: ${used}`, { port });
      return res;
    } catch (err) {
      for (const [item, n] of Object.entries(q.buy)) stock[item] += n;              // Bau gescheitert: Ware zurück
      throw err;
    }
  }

  /** Werft: Schiff bauen lassen, verkaufen, versichern oder wechseln. Die Preise macht der Server. */
  async function shipAction(conn, { action, args }) {
    const deny = text => { const err = new Error('werft'); err.player = text; throw err; };
    const act = (name, a) => conn.store.shipAction(conn.captain, name, a);
    let res;
    if (action === 'ship_buy') {
      if (!builtIn(args.type, conn.port)) deny(`Die Werft hier baut keine ${SHIP_TYPES[args.type].name}.`);
      res = await buildShip(conn, args, deny);
    } else if (action === 'ship_switch') res = await act('switch', args);
    else {
      const ship = activeShip((await conn.store.portState(conn.captain)).profile);
      if (!ship || !Object.hasOwn(SHIP_TYPES, ship.type)) deny('Du hast kein Schiff.');
      if (action === 'ship_insure') {
        if (!insurable(ship)) deny(ship.insured || freeCover(ship) ? 'Dieses Schiff ist schon versichert.' : 'Eine geschenkte Schaluppe versichert niemand.');
        res = await act('insure', { ship: ship.id, gold: insuranceCost(ship.type) });
      } else {
        if (!sellable(ship)) deny('Ein geschenktes Schiff kannst du nicht verkaufen.');
        if (sizeOf(troops.aboard(conn.captain, ship.id))) deny('An Bord sind noch Truppen. Bring sie zuerst in deinem Heimathafen von Bord.');
        res = await act('sell', { ship: ship.id, gold: resaleValue(ship) });
      }
    }
    observer.note('hafen', `${who(conn)} in ${islandById(conn.port).name}: ${res.message}`, { port: conn.port });
    // Das neue aktive Schiff kann in einem anderen Hafen liegen, der Kapitän ist dann dort
    const port = activeShip(res.profile)?.port;
    if (port && port !== conn.port) {
      conn.port = port;
      for (const [id, c] of conns) if (c === conn) world.setFocusPort(id, port);
    }
    return res;
  }

  /** Postfahrt annehmen oder zurückgeben */
  function mailAction(conn, { action, args }) {
    if (action === 'mail_drop') {
      return { message: orders.dropMail(conn.captain) ? 'Du hast die Post zurückgegeben.' : 'Du hast keine Post an Bord.' };
    }
    const m = orders.acceptMail(conn.captain, conn.port, args.to);
    if (!m) {
      const err = new Error('post');
      err.player = orders.mailOf(conn.captain) ? 'Du hast schon Post an Bord. Bring sie erst ans Ziel oder gib sie zurück.' : 'Dorthin gibt es von hier keine Post.';
      throw err;
    }
    observer.note('auftrag', `${who(conn)} bringt Post von ${islandById(m.from).name} nach ${islandById(m.to).name}`, { port: conn.port });
    return { message: `Post für ${islandById(m.to).name} ist an Bord. Bei Ankunft gibt es ${m.reward} Gold.` };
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
    // town: Stadt, in der ein Verwalter den Spieler vertritt. Sein Schiff bleibt, wo es ist.
    const remote = msg.town != null && msg.town !== conn.port, port = remote ? msg.town : conn.port;
    if (remote && !workshops.townsOf(captain).some(t => t.port === port)) return reply({ error: 'In dieser Stadt arbeitet gerade kein Verwalter für dich.', left: true });
    if (remote && !/^(view|trade|cap_.+|ws_.+|crew_.+|book_.+|depot_.+)$/.test(req.action)) return reply({ error: 'Das geht nur in dem Hafen, in dem dein Schiff liegt.' });
    conn.busy = true;
    try {
      let res;
      if (req.action === 'view') res = null;
      else if (req.action === 'trade') res = await trade(conn, { ...req.args, port, remote });
      else if (req.action.startsWith('ship_')) res = await shipAction(conn, req);
      else if (req.action === 'mail' || req.action === 'mail_drop') res = mailAction(conn, req);
      else if (req.action.startsWith('cap_')) res = await charters.action(conn.store, captain, req, { port, name: who(conn), remote });
      else if (/^(ws|crew|daily|troop|book|depot)_/.test(req.action)) {
        // Mannschaft, Tagesaufträge und Armee hängen am eigenen Schiff, nicht an der gezeigten Stadt
        const here = /^(ws|book|depot)_/.test(req.action) ? { port, remote } : { port: conn.port };
        res = await workshops.action(conn.store, captain, req, { ...here, name: who(conn) });
        if (req.action === 'ws_seen') conn.report = false;
        if (/^ws_(build|type|set|upgrade|close)$/.test(req.action)) {
          observer.note('werkstatt', `${who(conn)} in ${islandById(port).name}: ${res.message}`, { port });
        }
      } else {
        // Werft und Ausrüstung: fehlendes Material erst aus dem echten Markt ins Hafenlager kaufen
        const st = await conn.store.portState(captain);
        const ship = activeShip(st.profile);
        if (req.action === 'repair') {
          const pct = Math.min(req.args.pct, 100 - ship[req.args.kind]);
          if (pct > 0) {
            req.args.need = repairMaterial(pct, SHIP_TYPES[ship.type]?.repair);
            await buyToStore(conn, st.profile, req.args.kind === 'hull' ? 'planken' : 'segeltuch', req.args.need);
          }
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
      reply(await portView(conn, res ?? {}, remote ? port : conn.port));   // ein Schiffswechsel ändert den eigenen Hafen
    } catch (err) {
      if (!err.player) log(`Hafen-Aktion ${req.action} fehlgeschlagen: ${err.message}`);
      if (conn.captain === captain) reply({ error: err.player || 'Die Datenbank antwortet gerade nicht.' });
    } finally {
      conn.busy = false;
    }
  }

  /**
   * Notration: fehlenden Proviant für diese eine Ausfahrt an Bord bringen. Läuft nur
   * zusammen mit dem Auslaufen, das ihn gleich verbraucht. Gebucht wird über das
   * Hafenlager, dafür reichen die vorhandenen Datenbank-Funktionen.
   */
  async function takeRation(conn) {
    const { profile } = await conn.store.portState(conn.captain), ship = activeShip(profile);
    if (!ship || seaworthiness(ship, Infinity).length) return;       // Schiff nicht bereit: den Grund nennt startSortie
    const r = rationFor({
      crew: ship.crew, gold: profile.gold, aboard: countItems(profile, 'proviant', { ship: ship.id }),
      store: countItems(profile, 'proviant', { port: conn.port }), market: world.economy.ports[conn.port].stock.proviant,
    });
    if (!r) return;
    await conn.store.trade(conn.captain, { port: conn.port, item: 'proviant', qty: r.missing, gold: r.gold, place: 'store' });
    await conn.store.portAction(conn.captain, 'load', { item: 'proviant', qty: r.own + r.missing, buy: false });
    observer.note('hafen', `${who(conn)} bekommt in ${islandById(conn.port).name} eine Notration für ${r.gold} Gold`, { port: conn.port });
  }

  /** Auslaufen: gespeichertes Schiff mit Ladung vor dem Hafen in die Welt setzen */
  async function sail(id, ration = false) {
    const conn = conns.get(id);
    if (!conn || conn.busy || world.atSea(id) || !conn.port) return;
    const reply = data => send(conn.ws, { type: 'sailed', ...data });
    const captain = conn.captain, store = conn.store;
    conn.busy = true;
    try {
      if (ration) await takeRation(conn);
      const lo = await store.startSortie(captain);
      const ship = activeShip(lo.profile);
      const cargo = {};
      for (const i of lo.profile.items) if (i.ship === lo.ship && Eco.isCargo(i.type)) cargo[i.type] = (cargo[i.type] || 0) + i.quantity;
      const voyage = {
        store, captain, shipDbId: lo.ship, name: conn.name ?? `Gast ${id}`,
        loadout: loadoutFromDb(lo), cargo, cargoCap: ship?.cargoCapacity ?? 100, shipName: ship?.name ?? 'Möwe',
        hull: Object.hasOwn(SHIP_TYPES, ship?.type) ? ship.type : 'fregatte', speed: SHIP_TYPES[ship?.type]?.speed ?? 1,
        freeCover: !!ship && !ship.insured && freeCover(ship),
        troops: troops.aboard(captain, lo.ship),
        places: workshops.placesOf(captain),
        prize: { ransom: !!ship?.insured, gift: !!ship?.starter },       // was ein Gegner nach dem Entern davon hat (boarding.mjs)
      };
      // Inzwischen getrennt oder Konto gewechselt: Fahrt sofort ohne Folgen beenden
      if (conns.get(id) !== conn || conn.captain !== captain || !world.launch(id, conn.port, voyage)) {
        await store.endVoyage(captain, lo.ship, { port: conn.port, cond: { hull: lo.hull, rig: lo.rig, crew: lo.crew, ammo: lo.ammo }, hold: cargo, details: { grund: 'abgebrochen' } });
        return;
      }
      log(`${voyage.name} läuft aus ${islandById(conn.port).name} aus (Rumpf ${lo.hull} %, ${lo.crew} Mann, Ladung ${Object.values(cargo).reduce((a, n) => a + n, 0)})`);
      observer.note('hafen', `${who(conn)} läuft aus ${islandById(conn.port).name} aus${goodsText(cargo) ? ` mit ${goodsText(cargo)}` : ' (leer)'}`, { port: conn.port, ship: world.shipOf(id) });
      const convoy = daily.convoyFrom(captain, conn.port);
      if (convoy) world.convoys.launch(id, convoy);
      workshops.learn(captain, conn.port, 'besuch');         // die letzten Preise vor dem Ablegen
      conn.port = null;
      conn.report = false;
      workshops.startReport(captain);
      reply({ profile: lo.profile, mail: orders.mailOf(captain), charters: charters.running(captain), mate: crew.mate(captain), daily: daily.of(captain) });
    } catch (err) {
      if (!err.player) log(`Auslaufen fehlgeschlagen: ${err.message}`);
      reply({ error: err.player || 'Die Datenbank antwortet gerade nicht.' });
    } finally {
      conn.busy = false;
    }
  }

  /** Schiff verloren: Rückgabe { profile, lost } (ohne Migration 6 wird es wie früher abgeschleppt) */
  async function loseShip(voyage, end) {
    // Die Datenbank zahlt nur bei gekaufter Versicherung. Den Schutz des ersten Schiffs bucht der Server als Gold dazu.
    const cover = voyage.freeCover ? insurancePays(voyage.hull) : 0;
    try {
      const r = await voyage.store.loseShip(voyage.captain, voyage.shipDbId, {
        wins: end.wins, gold: end.gold + cover, insurance: insurancePays(voyage.hull), details: end.details,
      });
      return { profile: r?.profile ?? null, lost: r && { ship: `${SHIP_TYPES[voyage.hull].name} ${voyage.shipName}`, payout: r.payout + cover, replaced: r.replaced } };
    } catch (err) {
      if (!err.missing) throw err;
      log('Migration 6 fehlt (docs/supabase.md): Das Schiff wird abgeschleppt statt versenkt.');
      return { profile: await voyage.store.endVoyage(voyage.captain, voyage.shipDbId, end), lost: null };
    }
  }

  /** Fahrt vorbei (eingelaufen, besiegt oder gegangen): speichern und dem Spieler melden */
  function onVoyageEnd({ playerId, voyage, ship, port, outcome, cargo }) {
    if (!voyage?.store) return;
    const { store, captain, shipDbId } = voyage;
    const lost = outcome === 'niederlage';
    const where = islandById(port)?.name ?? port;
    const post = orders.mailOf(captain);
    const mail = post && outcome === 'angelegt' && post.to === port && voyage.origin !== port ? post.reward : 0;
    const mailLost = !!post && lost;
    if (lost) troops.lost(captain, shipDbId);
    if (outcome === 'angelegt' && voyage.origin !== port) crew.trip(captain);
    if (mail || mailLost) orders.dropMail(captain);
    if (mail) observer.note('auftrag', `${voyage.name} bringt die Post nach ${where}, ${mail} Gold`, { port });
    observer.note(lost ? 'kampf' : 'hafen', lost
      ? `${voyage.name} wurde besiegt und hat sein Schiff verloren (${voyage.shipName})`
      : `${voyage.name} läuft in ${where} ein${outcome === 'flucht' ? ' (Spiel verlassen)' : ''}${goodsText(cargo) ? ` mit ${goodsText(cargo)}` : ''}`, { port });
    const end = {
      port, cond: conditionForDb(ship), hold: cargo, wins: voyage.wins, lost, gold: voyage.gold + mail,
      details: { ausgang: outcome, ursache: ship.cause || null },
    };
    const done = (lost ? loseShip(voyage, end) : store.endVoyage(captain, shipDbId, end).then(profile => ({ profile }))).then(({ profile, lost: loss }) => {
      const conn = conns.get(playerId);
      if (!conn || conn.captain !== captain) return;
      port = (lost && activeShip(profile)?.port) || port;
      conn.port = port;
      conn.report = true;
      world.setFocusPort(playerId, port);
      const msg = { type: 'docked', port, outcome, wins: voyage.wins, gold: voyage.gold, mail, mailLost, lost: loss ?? undefined, cause: ship.cause || null, cargo, profile };
      if (conn.lostAt != null) conn.missed = msg;          // erfährt er, wenn er wieder da ist
      else send(conn.ws, msg);
    }).catch(err => log(`Fahrt von ${voyage.name} nicht gespeichert: ${err.message}`))
      .finally(() => { if (saving.get(captain) === done) saving.delete(captain); });
    saving.set(captain, done);
  }

  /** Wer handelt da? Für die Ereignis-Liste des Beobachters */
  function who(conn) {
    return conn.name ?? conn.captain?.replace(/^gast-/, 'Gast ') ?? 'Gast';
  }

  /** Rolle eines Spielerschiffs für den Beobachter: bot, spieler (angemeldet) oder gast */
  function shipInfo(c) {
    const conn = conns.get(c.playerId);
    if (!conn) return { role: 'verlassen' };
    return { role: conn.bot ? 'bot' : conn.user ? 'spieler' : 'gast', captain: conn.name ?? c.name };
  }

  /** Beobachter: 5-mal pro Sekunde die ganze Welt, jede Sekunde die Wirtschaft */
  function broadcastAdmins() {
    const admins = [...conns.values()].filter(c => c.admin && c.ws.readyState === c.ws.OPEN);
    if (snapCount % 10 === 0) {
      const eco = JSON.stringify({ ...observer.ecoMessage(), speed: economySpeed, shops: workshops.overview() });   // misst auch ohne Beobachter
      for (const c of admins) c.ws.send(eco);
    }
    if (!admins.length || snapCount % 2) return;
    const god = JSON.stringify(observer.godView(shipInfo));
    for (const c of admins) if (c.ws.bufferedAmount < 1024 * 1024) c.ws.send(god);
  }

  /** Snapshots: jeder bekommt nur seine Umgebung. Auf ruhiger See nur jeden zweiten Takt. */
  let snapCount = 0;
  function broadcast() {
    snapCount++;
    broadcastAdmins();
    for (const [id, conn] of conns) {
      const ws = conn.ws;
      if (ws.readyState !== ws.OPEN || conn.admin) continue;
      if (snapCount % 2 && !world.busy(id)) continue;
      // Langsame Verbindung: lieber einen Snapshot auslassen als Rückstau aufbauen
      if (ws.bufferedAmount > 256 * 1024) continue;
      const snap = world.snapshotFor(id);
      if (snap) ws.send(conn.encode ? conn.encode({ type: 'snapshot', ...snap }) : JSON.stringify({ type: 'snapshot', ...snap }));
    }
  }

  if (manual) {
    let ticks = 0;
    return {
      world, guests, observer, orders, workshops, charters, crew, daily, troops, connect,
      /** Welt um so viele Sekunden weiterrechnen, so schnell der Rechner kann */
      advance(seconds) {
        for (let n = Math.round(seconds / TICK); n > 0; n--) {
          if (world.tick()) orders.update();
          if (++ticks % Math.round(1 / TICK) === 0) { workshops.tick(); crew.tick(); troops.tick(); charters.tick(); daily.tick(); notice.update(); }
        }
      },
    };
  }

  // Feste Takte, unabhängig davon, wie pünktlich setInterval feuert
  let last = performance.now(), acc = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    acc = Math.min(acc + (now - last) / 1000, TICK * MAX_CATCHUP);
    last = now;
    while (acc >= TICK) {
      acc -= TICK;
      if (world.tick()) { orders.update(); broadcast(); }
    }
  }, 4);

  // Wirtschaft regelmäßig sichern (nur mit Datenbank)
  const saveWorld = () => accounts?.saveWorld?.(world.economy).catch(err => log(`Wirtschaft nicht gespeichert: ${err.message}`));
  const saveAll = () => Promise.all([saveWorld(), workshops.save()]);
  const saver = accounts ? setInterval(saveAll, SAVE_EVERY * 1000) : null;
  const crafting = setInterval(() => { workshops.tick(); crew.tick(); troops.tick(); charters.tick(); daily.tick(); notice.update(); dropLost(); }, 1000);
  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false; ws.ping();
    }
  }, PING_EVERY * 1000);

  return new Promise((ok, fail) => {
    http.once('error', fail);
    http.listen(port, host, () => {
      const actual = http.address().port;
      ok({
        port: actual, world, guests, saveWorld, saveAll, observer, orders, workshops, charters, crew, daily, troops,
        close: () => new Promise(done => {
          clearInterval(loop);
          clearInterval(crafting);
          clearInterval(pinger);
          if (saver) clearInterval(saver);
          for (const ws of wss.clients) ws.terminate();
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
      const ports = await accounts.missingPorts().catch(() => []);
      if (ports.length) console.warn(`Achtung: In der Datenbank fehlen Häfen (${ports.join(', ')}). Dort kann niemand mit Konto anlegen. Bitte Migration 14 einspielen, siehe docs/supabase.md.`);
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
  const wish = (process.env.WETTER || '').trim().toLowerCase();
  const weather = wish === 'aus' ? false : Object.hasOwn(WEATHER_TYPES, wish) ? wish : true;
  if (wish && weather === true) console.warn(`WETTER=${wish} kenne ich nicht. Möglich: ${Object.keys(WEATHER_TYPES).join(', ')}, aus.`);
  const adminKey = (process.env.ADMIN_SCHLUESSEL || '').trim();
  accountsFromEnv(envFile).then(auth => startServer({ port, host, ...auth, adminKey, world: { economySpeed, weather } })).then(s => {
    console.log(`Segelkampf-Server läuft: http://localhost:${s.port}/online.html  (Beenden mit Strg+C)`);
    const access = adminAccess(adminKey, host);
    if (access.mode === 'off') console.log('Beobachter-Modus aus: Für das Heimnetz bitte ADMIN_SCHLUESSEL in der .env setzen.');
    else console.log(`Beobachter-Modus (God Mode): http://localhost:${s.port}/beobachter.html${access.mode === 'open' ? '  (ohne Schlüssel, nur auf diesem Rechner)' : '  (mit ADMIN_SCHLUESSEL)'}`);
    if (economySpeed !== 1) console.log(`Zeitraffer: Die Inselwirtschaft läuft ${economySpeed}-mal so schnell.`);
    if (host === '0.0.0.0') for (const ip of lanAddresses()) console.log(`  im Heimnetz: http://${ip}:${s.port}/online.html`);
    // Beim Beenden Wirtschaft und Werkstätten noch einmal sichern
    process.once('SIGINT', async () => { await s.saveAll(); process.exit(0); });
  }).catch(err => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} ist schon belegt. Anderer Port: PORT=3000 npm run server` : err);
    process.exit(1);
  });
}
