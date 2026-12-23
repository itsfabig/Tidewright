// =====================================================================
// KI-SPIELER für die Simulation: meldet sich mit einem eigenen Konto am
// Server an, handelt, segelt, kämpft und betreibt Werkstätten. Er schickt
// dieselben Nachrichten wie ein Browser und unterliegt denselben Regeln.
//
// Nur zum Steuern auf See liest er die Welt direkt statt über Snapshots
// (spart viel Rechenzeit), sieht aber auch dort nur seine Umgebung.
//
// Spielstile stehen in STYLES. Alle Uhrzeiten sind Weltzeit in Sekunden.
// =====================================================================

import { EventEmitter } from 'node:events';
import * as Sim from '../../src/sim/index.js';
import { MAP, islandById, safeZoneAt, isLand } from '../../src/world/map.js';
import { prudentSail } from '../../src/world/weather.js';
import { GOODS, isCargo } from '../../src/world/economy.js';
import { SHIP_RUM } from '../../src/config/wirtschaft.js';
import { sailTo, courseTo, helm, fleeCourse, wayTo, nearestHaven, seaMiles } from '../../src/world/nav.js';
import { SHIP_TYPES, insuranceCost, insurable, builtIn } from '../../src/config/schiffe.js';
import { provisionsNeeded } from '../../src/port/rules.js';
import { depotRoom, nextDepot } from '../../src/port/depot.js';
import * as WS from '../../src/craft/workshop.js';
import * as Crew from '../../src/crew/crew.js';
import * as Plan from './werkstatt.mjs';
import { blockadeMoves, marketMoves } from './gilde.mjs';
import { manageCrew, veterans, yardPrice } from './mannschaft.mjs';

/**
 * Spielstile. on/off: Minuten online und offline im Wechsel. dwell: Sekunden im Hafen.
 * shops: höchstens so viele Werkstätten. local: Werkstatt läuft allein über den Verwalter.
 * crew: diese Angestellten will er haben, in dieser Reihenfolge (mannschaft.mjs).
 * pve: jagt nur Piraten, greift nie andere Spieler oder Händler an und bringt gute Beute gleich heim.
 * daily: erledigt die Tagesaufträge (Jagd, Bergung, Geleit).
 * upgrades: 'nie', 'lohnt' oder 'alles' (siehe werkstatt.mjs). maxCargo: Lust auf Handel.
 */
export const STYLES = {
  haendler:   { label: 'Händler', on: 120, off: 120, dwell: [30, 90], shops: 0, crew: ['haendler', 'haendler'], upgrades: 'nie', maxCargo: 999 },
  geleit:     { label: 'Händler mit Geleit', on: 120, off: 120, dwell: [30, 90], shops: 0, crew: ['krieger', 'krieger'], upgrades: 'nie', maxCargo: 999 },
  handwerker: { label: 'Handwerker', on: 120, off: 120, dwell: [40, 120], shops: 2, crew: ['verwalter', 'verwalter'], upgrades: 'lohnt', maxCargo: 999 },
  ausbauer:   { label: 'Handwerker (baut alles aus)', on: 120, off: 120, dwell: [40, 120], shops: 1, crew: ['verwalter', 'haendler'], upgrades: 'alles', maxCargo: 999 },
  pirat:      { label: 'Pirat', on: 90, off: 150, dwell: [30, 90], shops: 0, crew: ['krieger', 'krieger'], upgrades: 'nie', maxCargo: 0, hunts: true, daily: true },
  abend:      { label: 'Abends am PC (Tagesaufträge)', on: 60, off: 1380, dwell: [30, 90], shops: 0, crew: [], upgrades: 'nie', maxCargo: 0, hunts: true, pve: true, daily: true },
  jaeger:     { label: 'Piratenjäger', on: 120, off: 120, dwell: [30, 90], shops: 0, crew: ['krieger', 'krieger'], upgrades: 'nie', maxCargo: 0, hunts: true, pve: true, daily: true },
  cozy:       { label: 'Cozy', on: 40, off: 200, dwell: [90, 240], shops: 1, crew: ['verwalter'], upgrades: 'lohnt', maxCargo: 40, local: true },
  // Nur über --gilde: Die Aufgabe jedes Mitglieds steht in gilde.mjs
  gilde:      { label: 'Gilde', on: 180, off: 120, dwell: [30, 90], shops: 0, crew: ['haendler', 'haendler'], upgrades: 'nie', maxCargo: 999, group: true },
};
export const DEFAULT_MIX = { haendler: 5, handwerker: 5, ausbauer: 2, pirat: 3, cozy: 5 };

const CONTROL = 0.25;            // Sekunden zwischen zwei Steuerbefehlen
const SIGHT = 1600;              // so weit sieht ein Spieler andere Schiffe vollständig (world.mjs: near)
const AVG_SPEED = 9;             // grobe Reisegeschwindigkeit für die Routenplanung
const CAUTION = 0.92;            // so viel vom Erlös des Handelsbuchs erwartet er: andere liefern auch
const RESERVE = 80;              // so viel Gold bleibt für Proviant und Reparatur
const SEAT_GOLD = 2500;          // ab so viel Gold besetzt ein Gildenmitglied seinen Markt, vorher handelt es
/** Goldflüsse, die Investitionen sind und nicht zum laufenden Verdienst zählen */
export const INVEST = new Set(['werkstatt', 'ausbau', 'ausbaumaterial', 'schiffe', 'kasse', 'versicherung', 'startgeld', 'handgeld']);
export const EARLY = [30, 60, 120];   // Minuten online, nach denen der Einstieg gemessen wird
const HULLS = ['schaluppe', 'brigg', 'fregatte', 'schwer'];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const total = items => Object.values(items ?? {}).reduce((a, n) => a + n, 0);

/** Verbindung ohne Netzwerk: sieht für den Server aus wie ein WebSocket */
class LocalSocket extends EventEmitter {
  OPEN = 1; readyState = 1; bufferedAmount = 0;
  constructor(onMessage) { super(); this.onMessage = onMessage; }
  send(text) { this.onMessage(JSON.parse(text)); }
  tell(msg) { this.emit('message', JSON.stringify(msg)); }
  close() { if (this.readyState !== 1) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
}

/** captain: Konto-ID, token: Zugang dazu (createMemoryAccounts). random: Zufall mit Startwert. upgrades: Ausbau-Verhalten statt dem des Stils. prebuilt: Werkstätten sind ab dem Bau ausgebaut (BUILDS in werkstatt.mjs). guild: { group, role, post, blocks, ring } aus gilde.mjs, dazu gold und give(captain, gold) für eine reiche Gilde. crew: Angestellte statt derer des Stils, [] = keine. crewLevel: Die Mannschaft ist von Anfang an da und hat diese Stufe. foe(shipId): gegen wen er verloren hat ('gilde', 'spieler', 'npc') */
export function createPlayer({ server, captain, token, name, style, random, alwaysOn = false, upgrades = null, prebuilt = null, guild = null, crew = null, crewLevel = 0, foe = () => 'npc' }) {
  const S = { ...STYLES[style], ...(upgrades && STYLES[style].shops ? { upgrades } : {}), ...(guild?.role === 'raeuber' ? { hunts: true } : {}), ...(crew ? { crew } : {}) }, { world } = server;
  const now = () => world.state.time;
  const between = ([a, b]) => a + random() * (b - a);
  const spread = () => (guild ? 1 : 0.6 + 0.8 * random());     // die Gilde verabredet sich
  const taste = {};              // feste Vorliebe je Hafen und Handwerk, damit nicht alle dasselbe bauen
  for (const p of MAP.islands) for (const t of Object.keys(WS.WORKSHOP_TYPES)) taste[p.id + t] = 0.6 + 0.8 * random();
  const home = MAP.islands[Math.floor(random() * MAP.islands.length)].id;     // hier baut ein Cozy-Spieler

  let ws = null, id = null, waiting = null, mode = 'offline', busy = false, view = null;
  let wakeAt = guild ? guild.group.start + random() * 120 : random() * (alwaysOn ? 300 : S.on * 60), sessionEnd = 0, since = 0, route = null, armed = false, stranded = false, seated = false;
  let mem = {}, seaSince = 0, launching = null;
  const fresh = new Set();       // gerade aus der Werkstatt geholt: verkauft der Spieler lieber woanders
  const basis = {};              // Einkaufswert der eigenen Ware { ware: { n, cost } }
  const made = {};               // abgeholte eigene Ware { ware: [{ shop, n }] }, für die Abrechnung je Werkstatt
  const lastReport = new Map();
  const plannedLine = {};        // Werkstatt-ID -> Grundlinie, auf deren nächste Stufe er hinarbeitet
  const stats = {
    captain, name, style, online: 0, trips: 0, tripSeconds: 0, sorties: 0, wins: 0, losses: 0, stuck: 0, stuckSeconds: 0, jams: 0, rations: 0,
    flow: {}, traded: {}, shops: {}, errors: {}, firstShop: null, role: guild?.role ?? null, lostTo: {}, lostGoods: 0, blocked: 0, seated: 0, crewLost: 0, crew: [],
    daily: 0, early: {}, rebuilt: [],       // verdient nach EARLY Minuten online, Minuten online vom Totalverlust bis zum nächsten Schiff
  };
  const online = () => stats.online + (mode === 'offline' ? 0 : now() - since);
  let broke = null;                // Online-Zeit beim Verlust des letzten Schiffs
  /** Einstieg messen: verdientes Gold samt Ware (zum Einkaufswert), ohne Investitionen */
  function clockEarly() {
    for (const m of EARLY) {
      if (stats.early[m] != null || online() < m * 60) continue;
      stats.early[m] = Math.round(Object.entries(stats.flow).filter(([k]) => !INVEST.has(k)).reduce((a, [, n]) => a + n, 0)
        + Object.values(basis).reduce((a, b) => a + b.cost, 0));
    }
  }
  const book = (kind, gold) => { if (gold) stats.flow[kind] = (stats.flow[kind] || 0) + gold; };

  /** Ein versenkter Kapitän bringt Versicherungsgeld, während der Spieler auf See oder offline ist */
  const settle = gold => { if (S.crew.length) book('versicherung', gold - 500 - Object.values(stats.flow).reduce((a, n) => a + n, 0)); };
  const hurt = {};               // Angestellter -> zuletzt gesehenes Ende der Verletzung
  function countLosses() {
    for (const e of server.workshops.crewOf(captain)?.list ?? []) {
      if (e.hurtUntil > (hurt[e.id] ?? 0)) stats.crewLost++;
      hurt[e.id] = e.hurtUntil;
    }
  }

  // ------------------------------------------------------------ Verbindung

  function connect() {
    mode = 'anmelden'; since = now();
    sessionEnd = alwaysOn ? Infinity : now() + S.on * 60 * spread();
    ws = new LocalSocket(receive);
    id = server.connect(ws);
    ws.tell({ type: 'auth', token });
  }
  function disconnect() {
    stats.online += now() - since;
    ws.close(); ws = null; id = null; mode = 'offline';
    wakeAt = now() + S.off * 60 * spread();
  }

  function receive(msg) {
    if (msg.type === 'profile' && mode === 'anmelden') {
      if (!msg.profile) throw new Error(`${name}: ${msg.error}`);
      if (guild?.gold && !stats.flow.startgeld) { guild.give(captain, guild.gold); book('startgeld', guild.gold); }
      arrive(5);
    } else if (msg.type === 'port' && waiting) { const w = waiting; waiting = null; w(msg); }
    else if (msg.type === 'sailed') { const l = launching; launching = null; l?.(msg); }
    else if (msg.type === 'docked') {
      book('kopfgeld', msg.gold); book('post', msg.mail);
      stats.wins += msg.wins; stats.trips++; stats.tripSeconds += now() - seaSince;
      if (msg.outcome === 'niederlage') {
        if (msg.lost?.replaced) broke ??= online();
        stats.losses++; book('versicherung', msg.lost?.payout ?? 0);
        stats.lostGoods += Object.values(basis).reduce((a, b) => a + b.cost, 0);
        for (const i in basis) delete basis[i];
        for (const i in made) delete made[i];
      }
      arrive(between(S.dwell));
    }
  }
  function arrive(delay) { guild?.group.report(captain, null); mode = 'hafen'; wakeAt = now() + delay; }

  /** Hafen-Aktion schicken, Antwort abwarten, Gold unter `kind` verbuchen. Rückgabe: Goldänderung oder null */
  async function act(msg, kind = 'ausruestung') {
    const before = view?.profile.gold;
    const r = await new Promise(ok => { waiting = ok; ws.tell({ type: 'port', ...msg }); });
    if (r.error) {
      const key = `${msg.action}: ${r.error.replace(/[\d.]+/g, '#')}`;
      stats.errors[key] = (stats.errors[key] || 0) + 1;
      return null;
    }
    view = r;
    const d = before == null ? 0 : r.profile.gold - before;
    if (msg.action !== 'view') book(kind, d);           // Kopfgeld und Post sind beim Einlaufen schon verbucht
    return d;
  }

  // ------------------------------------------------------------ Bestand und Abrechnung

  const ship = () => view.profile.ships.find(s => s.id === view.profile.activeShip);
  const count = (item, where) => view.profile.items
    .filter(i => i.type === item && (where === 'hold' ? i.ship === ship().id : i.port === view.port.id)).reduce((a, i) => a + i.quantity, 0);
  function hold() {
    const out = {};
    for (const i of view.profile.items) if (i.ship === ship().id && isCargo(i.type)) out[i.type] = (out[i.type] || 0) + i.quantity;
    return out;
  }
  const room = () => ship().cargoCapacity - total(hold());

  const ledger = shop => stats.shops[shop.id] ??= {
    port: shop.port, type: shop.type, since: now(), build: 0, upgradeGold: 0, upgradeGoods: 0, inputs: 0, sales: 0,
    managerBuy: 0, managerSell: 0, wages: 0, made: {}, levels: 0,
  };
  function takeBasis(item, n) {
    const b = basis[item];
    if (!b?.n) return GOODS[item].base * n;
    const part = b.cost * Math.min(1, n / b.n);
    b.n -= n; b.cost -= part;
    if (b.n <= 0) delete basis[item];
    return part;
  }

  /** Hafenlager: Lagerraum kaufen, solange die Ware nicht passt und das Gold locker reicht. Rückgabe: so viel passt hinein, höchstens n */
  async function makeRoom(n) {
    const port = view.port.id;
    if (!view.workshop.depots) return n;
    for (let next; depotRoom(view.workshop.depots, view.profile.items, port) < n && (next = nextDepot(view.workshop.depots, port)) && view.profile.gold > next.gold * 3;) {
      if (await act({ action: 'depot_buy', level: next.level }, 'lagerraum') == null) break;
    }
    return Math.min(n, depotRoom(view.workshop.depots, view.profile.items, port));
  }
  async function buy(item, n, place = 'hold', kind = 'einkauf') {
    if (place === 'store' && isCargo(item)) n = await makeRoom(n);
    n = Math.min(n, 1000, place === 'hold' ? room() : 1000);
    if (n < 1) return 0;
    const d = await act({ action: 'trade', item, qty: n, place }, kind);
    if (d == null) return 0;
    const b = basis[item] ??= { n: 0, cost: 0 };
    b.n += n; b.cost -= d;
    return n;
  }
  async function sell(item, n, place = 'hold', kind = 'verkauf') {
    if (n < 1) return;
    const d = await act({ action: 'trade', item, qty: -n, place }, kind);
    if (d == null) return;
    const bonus = Number(/Davon (\d+) Gold Bonus/.exec(view.message ?? '')?.[1] ?? 0);
    book(kind, -bonus); book('stadtauftrag', bonus);
    stats.traded[item] = (stats.traded[item] || 0) + n;
    // Zuerst gilt die eigene Produktion als verkauft
    let rest = n;
    for (const m of made[item] ?? []) {
      const k = Math.min(rest, m.n);
      stats.shops[m.shop].sales += d * k / n;
      m.n -= k; rest -= k;
    }
    if (made[item]) made[item] = made[item].filter(m => m.n > 0);
    if (rest) takeBasis(item, rest);
  }

  /** Was der Verwalter seit dem letzten Mal gekauft, verkauft und gezahlt hat */
  function harvest() {
    for (const s of server.workshops.entries.get(captain)?.all.shops ?? []) {
      const l = ledger(s), r = s.report, sum = o => Object.values(o).reduce((a, t) => a + t.gold, 0);
      const cur = { since: r.since, buy: sum(r.bought), sell: sum(r.sold) + r.masters.gold, wages: r.wages, made: { ...r.made } };
      const last = lastReport.get(s.id)?.since === r.since ? lastReport.get(s.id) : { buy: 0, sell: 0, wages: 0, made: {} };
      l.managerBuy += cur.buy - last.buy; l.managerSell += cur.sell - last.sell; l.wages += cur.wages - last.wages;
      for (const [i, n] of Object.entries(cur.made)) l.made[i] = (l.made[i] || 0) + n - (last.made[i] ?? 0);
      l.levels = WS.levelsUsed(s);
      lastReport.set(s.id, cur);
    }
  }

  // ------------------------------------------------------------ Werkstatt

  const shopsHere = () => view.workshop.shops.filter(s => s.port === view.port.id);
  const shopNow = shop => view.workshop.shops.find(s => s.id === shop.id);

  /** Ausbauten, auf die der Spieler gerade hinarbeitet: [{ shop, line, next, missing }] */
  function projects() {
    return view.workshop.shops.map(shop => {
      if (shop.upgrade || !WS.nextLevel(shop, plannedLine[shop.id] ?? 'tempo')) delete plannedLine[shop.id];
      // Ein Vorhaben bleibt, bis es gebaut ist, sonst kauft und verkauft er ständig Baumaterial
      if (!plannedLine[shop.id]) {
        const line = Plan.nextUpgrade(shop, view.board, { mode: S.upgrades, local: S.local });
        if (!line || view.profile.gold < Plan.upgradeCost(shop, line, view.board) * 1.15 + RESERVE * 3) return null;
        plannedLine[shop.id] = line;
      }
      const line = plannedLine[shop.id], next = WS.nextLevel(shop, line);
      const missing = {};
      for (const [i, n] of Object.entries(next.items)) {
        const have = view.profile.items.filter(x => x.type === i && (x.ship === ship().id || x.port === shop.port)).reduce((a, x) => a + x.quantity, 0);
        if (have < n) missing[i] = n - have;
      }
      return { shop, line, next, missing };
    }).filter(Boolean);
  }
  /** Ware an Bord, die nicht verkauft wird: Rohstoffe für eine andere Werkstatt und Baumaterial */
  function reserved() {
    const keep = new Set();
    for (const p of projects()) for (const i in p.next.items) keep.add(i);
    if (route?.dest !== view.port.id && route?.supplies) for (const i of route.supplies) keep.add(i);
    return keep;
  }

  /** Gewinn pro Stunde, den eine eigene Werkstatt gerade verspricht */
  const promise = s => (s.type ? Math.max(0, Plan.bestRecipe(s, view.board, S.local).perHour) : 0);

  /** Lohnt sich ein anderes Handwerk viel mehr (etwa Rum, wenn er überall fehlt), gibt er eine kaum ausgebaute Werkstatt hier auf und baut neu */
  async function rethink() {
    if (view.workshop.shops.length < S.shops || prebuilt || view.profile.gold < 1500) return;
    const shop = shopsHere().filter(s => !s.upgrade && WS.levelsUsed(s) <= 3).sort((a, b) => promise(a) - promise(b))[0];
    if (!shop) return;
    const best = Plan.bestSite(view.board, { local: S.local, ports: S.local ? [home] : undefined });
    if (best.type === shop.type || best.perHour < promise(shop) * 2 + 150) return;
    if (await act({ action: 'ws_close', shop: shop.id }, 'kasse') != null) delete plannedLine[shop.id];
  }

  async function build() {
    const { shops, buildGold } = view.workshop, gold = view.profile.gold;
    if (shops.length >= S.shops || buildGold == null) return null;
    if (gold < buildGold * (shops.length ? 2 : 1) + 350) return null;
    const site = Plan.bestSite(view.board, { local: S.local, ports: S.local ? [home] : undefined, taste: (p, t) => shops.some(s => s.type === t && s.port === p) ? 0.2 : taste[p + t] });
    if (site.perHour <= 0) return null;
    if (site.port !== view.port.id) return site.port;       // erst dorthin segeln
    const d = await act({ action: 'ws_build', kind: site.type }, 'werkstatt');
    if (d == null) return null;
    const shop = view.workshop.shops.at(-1);
    ledger(shop).build = -d;
    if (prebuilt) {                                         // nur zum Messen: gleich fertig ausgebaut
      const real = server.workshops.entries.get(captain).all.shops.at(-1), { levels, perks, xp } = Plan.prebuilt(real, prebuilt, view.board, S.local);
      Object.assign(real, { levels, perks, xp });
      await act({ action: 'view' }, 'kasse');
    }
    stats.firstShop ??= now();
    return null;
  }

  async function tend(shop) {
    const l = ledger(shop), board = view.board;
    const gold = () => view.profile.gold;
    for (const { line, level } of WS.openPerks(shop)) {
      await act({ action: 'ws_perk', shop: shop.id, line, level, pick: Plan.bestPerk(shopNow(shop), line, level, board, S.local) }, 'kasse');
    }
    shop = shopNow(shop);
    // 1) Rezept und Preisgrenzen des Verwalters
    const cur = shop.recipe && Plan.evaluate(shop, shop.recipe, board, S.local);
    let e = Plan.bestRecipe(shop, board, S.local);
    if (cur && cur.perHour > 0 && e.perHour < cur.perHour * 1.25) e = cur;
    const lim = e.perHour > 0 ? Plan.limits(e) : null;
    if (e.item !== shop.recipe || !lim) await act({ action: 'ws_set', shop: shop.id, recipe: lim ? e.item : null, target: null }, 'kasse');
    if (lim) {
      for (const [item, price] of Object.entries(lim.buy)) await act({ action: 'ws_rule', shop: shop.id, side: 'buy', item, price }, 'kasse');
      // Wer selbst segelt, verkauft lieber im besten Hafen. Vor Ort nur, wenn der Preis hier mithält.
      await act({ action: 'ws_rule', shop: shop.id, side: 'sell', item: e.item, price: S.local ? lim.sell : Math.max(lim.sell, WS.cleanPrice(e.value * 0.97)) }, 'kasse');
    }
    // 2) Mitgebrachte Rohstoffe einlagern
    if (lim) for (const item of Object.keys(e.batch.in)) {
      const n = Math.min(count(item, 'hold') + count(item, 'store'), WS.effects(shop).capacity - WS.inputUsed(shopNow(shop)));
      if (n > 0) {
        const before = shopNow(shop).input[item] ?? 0;
        if (await act({ action: 'ws_put', shop: shop.id, item, qty: n }, 'kasse') != null) l.inputs += takeBasis(item, (shopNow(shop).input[item] ?? 0) - before);
      }
    }
    // 3) Fertige Ware mitnehmen oder gleich hier verkaufen
    if (!S.local) for (const [item, n] of Object.entries(shopNow(shop).store)) {
      const here = Plan.quoteSell(board, shop.port, item, n) / n;
      const away = Math.max(...Object.keys(board).map(p => Plan.quoteSell(board, p, item, n) / n));
      const local = !isCargo(item) || here > away * 0.92;
      const k = local ? n : Math.min(n, room());
      if (k < 1) continue;
      if (await act({ action: 'ws_collect', shop: shop.id, item, qty: k, from: 'store', place: local ? 'store' : 'hold' }, 'kasse') == null) continue;
      (made[item] ??= []).push({ shop: shop.id, n: k });
      if (local) await sell(item, k, 'store'); else fresh.add(item);
    }
    // 4) Kasse: Lohn und Rohstoffe für einige Stunden, der Rest gehört dem Spieler
    const perHour = lim ? 3600 / e.batch.seconds * (e.batch.wage + e.cost * (S.local ? 1 : 0.5)) : 0;
    const want = Math.round(Math.min(perHour * 6, (gold() + shopNow(shop).cash) * 0.4));
    const diff = want - shopNow(shop).cash;
    if (Math.abs(diff) > 20) await act({ action: 'ws_cash', shop: shop.id, gold: diff }, 'kasse');
    // 5) Ausbau
    const p = projects().find(x => x.shop.id === shop.id);
    if (!p) return;
    for (const [item, n] of Object.entries(p.missing)) {
      const cost = Plan.quoteBuy(view.board, shop.port, item, n);
      if (cost != null && cost / n < GOODS[item].base * 2.5 && cost < gold() - p.next.gold - RESERVE) await buy(item, n, 'store', 'ausbaumaterial');
    }
    if (Object.entries(p.next.items).some(([i, n]) => count(i, 'hold') + count(i, 'store') < n)) return;
    const d = await act({ action: 'ws_upgrade', shop: shop.id, line: p.line }, 'ausbau');
    if (d == null) return;
    delete plannedLine[shop.id];
    l.upgradeGold -= d;
    for (const [i, n] of Object.entries(p.next.items)) l.upgradeGoods += takeBasis(i, n);
  }

  // ------------------------------------------------------------ Hafen

  /** Ziel und Ladung mit dem meisten Gewinn pro Zeit, wie ihn das Handelsbuch verspricht */
  function chooseRoute(wantPort, only = null) {
    const here = view.port.id, board = view.board, aboard = hold();
    const free = Math.min(room(), S.maxCargo), gold = view.profile.gold - RESERVE;
    const plans = S.hunts ? [] : projects();
    const worths = view.workshop.shops.filter(s => s.recipe).map(shop => ({ shop, worth: Plan.limits(Plan.evaluate(shop, shop.recipe, board, S.local))?.worth ?? {} }));
    let best = null;
    for (const isl of MAP.islands) {
      const dest = isl.id;
      if (dest === here || (only && dest !== only)) continue;
      const travel = seaMiles(MAP, here, isl.id) / AVG_SPEED + between(S.dwell);
      const orders = Object.fromEntries(view.orders.filter(o => o.port === dest).map(o => [o.item, o]));
      const yard = view.empire?.sites.find(s => s.port === dest), share = view.empire?.bonus ?? 0;     // Baustelle des Reichs zahlt mehr
      const shops = worths.filter(w => w.shop.port === dest);
      const supplies = [];
      const offers = [];
      for (const m of view.market) {
        if (!isCargo(m.item) || m.order || m.stock < 10) continue;
        // Rohstoff für die eigene Werkstatt am Ziel: so viel wert, wie die fertige Ware einbringt
        const mine = shops.find(w => w.worth[m.item]), shop = mine?.shop;
        const need = shop ? Math.max(0, Math.floor((WS.effects(shop).capacity - WS.inputUsed(shop)) * 0.9 / Object.keys(WS.RECIPES[shop.recipe].in).length)) : 0;
        let top = null;
        for (const f of [0.15, 0.3, 0.5, 0.75, 1]) {
          const qty = Math.floor(Math.min(free, m.stock - 5) * f);
          if (qty < 3) continue;
          const cost = Plan.quoteBuy(board, here, m.item, qty);
          if (cost == null || cost > gold) continue;
          const own = Math.min(need, qty);
          const income = own * (mine?.worth[m.item] ?? 0) + (qty > own ? Plan.quoteSell(board, dest, m.item, qty - own) : 0)
            + Math.min(qty - own, orders[m.item]?.left ?? 0) * (orders[m.item]?.bonus ?? 0)
            + (!orders[m.item] && yard?.left[m.item] && qty > own ? Plan.quoteSell(board, dest, m.item, Math.min(qty - own, yard.left[m.item])) * share : 0);
          if (income * CAUTION > cost && (!top || income - cost > top.profit)) top = { item: m.item, qty, cost, profit: income - cost, own: own > 0 };
        }
        if (top) offers.push(top);
      }
      offers.sort((a, b) => b.profit / b.qty - a.profit / a.qty);
      let left = free, purse = gold, profit = 0;
      const cargo = [];
      for (const o of offers) {
        const qty = Math.floor(Math.min(o.qty, left, purse / (o.cost / o.qty)));
        if (qty < 3) continue;
        cargo.push({ item: o.item, qty }); left -= qty; purse -= o.cost * qty / o.qty; profit += o.profit * qty / o.qty;
        if (o.own) supplies.push(o.item);
      }
      // Ware, die schon an Bord ist, Post und fertige Ware in der eigenen Werkstatt
      for (const [i, n] of Object.entries(aboard)) profit += Plan.quoteSell(board, dest, i, n) + Math.min(n, orders[i]?.left ?? 0) * (orders[i]?.bonus ?? 0);
      profit += view.mail.offers.find(o => o.to === dest)?.reward ?? 0;
      for (const s of view.workshop.shops) if (s.port === dest && !S.local) profit += Object.entries(s.store).reduce((a, [i, n]) => a + GOODS[i].base * n * 0.3, 0);
      if (dest === wantPort) profit += 300;
      for (const p of plans) {
        const open = Object.keys(p.missing);
        if (!open.length && p.shop.port === dest) profit += 400;
        else if (open.some(i => board[dest]?.prices[i].stock >= p.missing[i])) profit += 200;
      }
      const score = profit / travel * (0.85 + 0.3 * random());
      if (!best || score > best.score) best = { dest, cargo, supplies, score, profit };
    }
    return best;
  }

  /** Reparieren, Mannschaft, Proviant, Munition und bei Bedarf ein besseres, versichertes Schiff */
  async function fitOut() {
    for (const [kind, min] of [['hull', 80], ['rig', 80]]) {
      if (ship()[kind] >= min) continue;
      // Reicht das Gold nicht für alles, flickt er so viel, wie er bezahlen kann
      const m = view.market.find(r => r.item === (kind === 'hull' ? 'planken' : 'segeltuch'));
      const perPct = 1 + SHIP_TYPES[ship().type].repair / 10 * m.base * (m.target / Math.max(1, m.stock)) ** 0.6 * 1.3;
      const pct = Math.min(100 - ship()[kind], Math.floor(view.profile.gold / perPct));
      if (pct > 0) await act({ action: 'repair', kind, pct }, 'reparatur');
    }
    if (ship().crew < ship().crewMax) await act({ action: 'hire', count: ship().crewMax - ship().crew });
    const want = [['proviant', guild?.blocks ? ship().provisionsCapacity : provisionsNeeded(ship().crewMax) * 2]];
    want.push(['rundkugel', Math.round(ship().ammoCapacity * (S.hunts ? 0.55 : 0.3))], ['kettenkugel', Math.round(ship().ammoCapacity * 0.12)]);
    for (const [item, n] of want) {
      const miss = Math.min(n, item === 'proviant' ? ship().provisionsCapacity : n) - count(item, 'hold');
      // Ist zu wenig da, nimmt er den Rest
      const k = Math.min(miss, count(item, 'store') + (view.market.find(m => m.item === item)?.stock ?? 0));
      if (k > 0) await act({ action: 'load', item, qty: k, buy: true });
    }
    // Schaluppe nur, solange es nicht für mehr reicht
    const next = guild?.role === 'raeuber' ? ['schwer', 'fregatte', 'brigg'] : S.hunts ? ['fregatte', 'brigg'] : ['brigg'];
    const type = next.find(t => builtIn(t, view.port.id) && view.profile.gold > yardPrice(view, t) + insuranceCost(t) + 500);
    const better = type && (S.hunts ? HULLS.indexOf(type) > HULLS.indexOf(ship().type) : SHIP_TYPES[type].cargoCapacity > ship().cargoCapacity);
    if (better && view.profile.ships.length < 5 && !total(hold()) && S.maxCargo !== 40) {
      const paid = await act({ action: 'ship_buy', shipType: type }, 'schiffe');
      if (paid != null && broke != null) { stats.rebuilt.push(Math.round((online() - broke) / 60)); broke = null; }
    }
    if (insurable(ship()) && view.profile.gold > insuranceCost(ship().type) * 2.5) await act({ action: 'ship_insure' }, 'versicherung');
  }

  async function visit() {
    if (await act({ action: 'view' }) == null) return retry();
    settle(view.profile.gold);
    countLosses();
    if (crewLevel && S.crew.length && !view.workshop.crew.list.length) {      // nur zum Messen
      veterans(server.workshops.entries.get(captain).all, S.crew, crewLevel);
      await act({ action: 'view' });
    }
    if (stranded) {                                    // Ladung ist schon an Bord, es fehlt nur Proviant oder Mannschaft
      await fitOut();
      return castOff();
    }
    // Was die Mannschaft unterwegs getrunken hat, liegt nicht mehr auf Lager
    const drunk = (basis.rum?.n ?? 0) - view.profile.items.reduce((a, i) => a + (i.type === 'rum' ? i.quantity : 0), 0);
    if (drunk > 0) takeBasis('rum', drunk);
    clockEarly();
    const here = view.port.id;
    fresh.clear();
    for (const s of shopsHere()) await tend(s);
    for (const j of view.workshop.daily?.list ?? []) if (S.daily && j.done && !j.paid) {
      if (await act({ action: 'daily_claim', id: j.id }, 'tagesauftrag') == null) continue;
      stats.daily++;
      for (const [item, n] of Object.entries(j.goods)) await sell(item, n, 'store', 'tagesware');
    }
    const keep = reserved();
    for (const [item, n] of Object.entries(hold())) if (!keep.has(item)) await sellSmart(item, n);
    await fitOut();
    if (guild?.blocks) await blockade();
    if (guild?.post === here && await (guild.denies ? denyMarket() : trapMarket())) {
      if (now() > sessionEnd) return disconnect();
      wakeAt = now() + 45; stats.seated += 45;           // bleibt im Hafen sitzen und schaut gleich wieder nach
      return;
    }
    if (now() > sessionEnd) { harvest(); return disconnect(); }
    await rethink();
    const wantPort = await build();
    for (const s of shopsHere()) if (s.halt === 'rezept') await tend(s);
    if (S.crew.length && !total(hold())) {
      const war = S.hunts || style === 'geleit';
      await manageCrew({ roles: S.crew, view: () => view, act, worth: promise, hulls: war ? (guild ? ['schwer', 'fregatte', 'brigg'] : ['fregatte', 'brigg']) : ['brigg'], reserve: RESERVE + 300 });
    }
    await askAround();
    if (view.profile.gold < 50) await act({ action: 'aid' });

    // Pirat ohne Munition: Postfahrt, bis er wieder welche bekommt
    armed = ['rundkugel', 'kettenkugel', 'kartaetsche'].reduce((a, t) => a + count(t, 'hold'), 0) >= 50;
    // Ein Räuber der Gilde ohne Geld für Reparatur und Munition verdient es sich erst wieder mit Handel
    if (guild && (view.profile.gold < 250 || ship().hull < 70 || ship().rig < 70)) armed = false;
    const convoy = S.daily && armed && view.workshop.daily?.list.find(j => j.type === 'geleit' && !j.done && j.from === here);
    if (convoy && !convoy.on) await act({ action: 'daily_convoy', id: convoy.id, on: true });
    route = S.hunts && armed ? { dest: null, cargo: [] } : chooseRoute(wantPort, guild?.post !== here && view.profile.gold >= SEAT_GOLD ? guild?.post : null);
    if (route.dest) {
      // Baumaterial, das es am Ziel des Ausbaus nicht gibt, unterwegs einsammeln
      for (const p of projects()) if (p.shop.port !== here) for (const [item, n] of Object.entries(p.missing)) {
        const cost = Plan.quoteBuy(view.board, here, item, n);
        if (cost != null && cost / n < GOODS[item].base * 2 && cost < view.profile.gold - p.next.gold - RESERVE && room() >= n) await buy(item, n, 'hold', 'ausbaumaterial');
      }
      for (const c of route.cargo) await buy(c.item, c.qty);
      if (view.mail.current) await act({ action: 'mail_drop' });
      await act({ action: 'mail', to: route.dest });
    }
    await stockRum();
    return castOff();
  }

  /** Wer mit Preisen rechnet und es sich leisten kann, fragt in der Taverne nach dem Hafen, von dem er am wenigsten weiß */
  async function askAround() {
    if (S.hunts || view.profile.gold < 600) return;
    const age = id => (view.board[id] ? view.workshop.now - view.board[id].at : Infinity);
    const id = MAP.islands.map(i => i.id).filter(i => !view.board[i]?.live && age(i) > 3600000).sort((a, b) => seaMiles(MAP, view.port.id, a) - seaMiles(MAP, view.port.id, b))[0];
    if (id) await act({ action: 'book_rumor', port: id }, 'geruecht');
  }

  /** Gilde: Proviant und Munition des Hafens leer kaufen und wegsperren */
  async function blockade() {
    for (const m of blockadeMoves({ board: view.board, port: view.port.id, gold: view.profile.gold - 400 })) {
      stats.blocked += await buy(m.item, m.n, 'store', 'blockade');
    }
  }
  /** Gilde: Rum und Zigarren auf dem Posten wegkaufen und behalten. Rückgabe: false, solange dafür das Gold fehlt */
  async function denyMarket() {
    seated = view.profile.gold >= (seated ? 500 : SEAT_GOLD);
    if (!seated) return false;
    const items = guild.denies.filter(i => !view.orders.some(o => o.port === view.port.id && o.item === i));     // gesuchte Ware gibt die Stadt nicht her
    for (const m of blockadeMoves({ board: view.board, port: view.port.id, gold: view.profile.gold - 400, items })) stats.blocked += await buy(m.item, m.n, 'store', 'blockade');
    return true;
  }
  /** Gilde: Markt leer kaufen und teuer zurückverkaufen. Rückgabe: false, solange dafür das Gold fehlt */
  async function trapMarket() {
    const port = view.port.id, store = {};
    for (const i of view.profile.items) if (i.port === port && isCargo(i.type)) store[i.type] = (store[i.type] || 0) + i.quantity;
    seated = seated ? view.profile.gold >= 150 || total(store) > 0 : view.profile.gold >= SEAT_GOLD;
    if (!seated) return false;
    const cost = Object.fromEntries(Object.entries(basis).filter(([, b]) => b.n > 0).map(([i, b]) => [i, b.cost / b.n]));
    const { sells, buys } = marketMoves({ board: view.board, port, orders: view.orders, store, cost, gold: view.profile.gold - RESERVE, ring: guild.ring });
    for (const m of sells) await sell(m.item, m.n, 'store');
    for (const m of buys) await buy(m.item, m.n, 'store');
    return true;
  }

  /** Rum für die Mannschaft, solange er bezahlbar ist. Den Rest verkauft er im nächsten Hafen. */
  async function stockRum() {
    const minutes = S.hunts && armed ? 12 : 8, m = view.market.find(x => x.item === 'rum');
    const n = Math.min(Math.ceil(minutes / SHIP_RUM.minutes[ship().type]) - count('rum', 'hold'), room());
    if (n < 1 || m.order || view.profile.gold < 600) return;
    const cost = Plan.quoteBuy(view.board, view.port.id, 'rum', n);
    if (cost != null && cost / n < GOODS.rum.base * 1.6) await act({ action: 'trade', item: 'rum', qty: n, place: 'hold' }, 'rum');
  }

  async function castOff() {
    harvest();
    const msg = await new Promise(ok => { launching = ok; ws.tell({ type: 'sail', ration: true }); });
    if (msg.error) {
      if (!stranded) stats.stuck++;
      stranded = true;
      stats.errors[`sail: ${msg.error.replace(/\d+/g, '#')}`] = (stats.errors[`sail: ${msg.error.replace(/\d+/g, '#')}`] || 0) + 1;
      await act({ action: 'aid' });
      return retry();
    }
    // Beim Auslaufen kostet nur die Notration Gold
    const paid = view.profile.gold - msg.profile.gold;
    if (paid) { stats.rations++; book('notration', -paid); }
    stranded = false; mode = 'see'; seaSince = now(); mem = {}; stats.sorties++;
  }
  function retry() { wakeAt = now() + 60; stats.stuckSeconds += 60; }

  /** Eigene Ware nicht verschleudern: Ist sie anderswo viel mehr wert, bleibt sie an Bord */
  async function sellSmart(item, n) {
    const best = Math.max(...Object.keys(view.board).map(p => Plan.quoteSell(view.board, p, item, n)));
    const here = Plan.quoteSell(view.board, view.port.id, item, n);
    if (!S.hunts && (fresh.has(item) || route?.dest !== view.port.id) && here < best * (fresh.has(item) ? 0.92 : 0.7)) return;
    await sell(item, n);
  }

  // ------------------------------------------------------------ auf See

  function steer() {
    const st = world.state, s = Sim.getShip(st, world.shipOf(id));
    if (s && !s.alive && !mem.lost) {                  // für die Auswertung: Wer hat ihn versenkt?
      mem.lost = true;
      const by = foe(s.lastHitBy);
      stats.lostTo[by] = (stats.lostTo[by] || 0) + 1;
    }
    if (!s?.alive) return;
    guild?.group.report(captain, s.id);
    const others = st.ships.filter(o => o !== s && o.alive && Math.abs(o.x - s.x) < SIGHT && dist(o, s) < SIGHT);
    const attacker = others.find(o => o.id === s.lastHitBy && o.team !== s.team && !guild?.group.has(o.id) && st.time - s.lastHitAt < 40);
    const near = (a, b) => dist(a, s) - dist(b, s);
    let cmd = null;
    if (S.hunts && armed) cmd = (guild ? raid : hunt)(st, s, others, attacker, near);
    else {
      const pirate = others.filter(o => o.kind === 'pirate').sort(near)[0];
      const threat = attacker ?? (!s.protected && pirate && dist(pirate, s) < 700 ? pirate : null);
      if (threat && dist(threat, s) < 300) cmd = Sim.think(st, s.id, threat.id, CONTROL, { skill: 0.5 });
      else if (threat) {
        const refuge = nearestHaven(MAP, s);
        cmd = { rudder: helm(s, fleeCourse(MAP, s, threat, st.wind, wayTo(MAP, s, refuge.port, mem))), sailSet: 1 };
        if (dist(threat, s) < 450 && s.structure < s.structureMax * 0.6) cmd.ability = 'sprint';
      } else cmd = sail(s, islandById(route.dest).port, st);
    }
    cmd ??= { rudder: 0, sailSet: 1 };
    cmd.sailSet = prudentSail(st, s, MAP, cmd.sailSet);
    if (cmd.aimRange) {
      cmd.aim = { x: s.x + Math.sin(s.heading) * cmd.aimRange, y: s.y - Math.cos(s.heading) * cmd.aimRange };
      delete cmd.aimRange;
    }
    ws.tell({ type: 'input', cmd });
  }

  const nearestOf = (list, at) => list.reduce((a, b) => (dist(b, at) - b.r < dist(a, at) - a.r ? b : a));
  /** Ein Punkt weiter draußen, weg von der nächsten Küste */
  function offshore(s) {
    const b = nearestOf(MAP.land.flatMap(l => l.blobs), s), d = dist(b, s) || 1;
    return { x: s.x + (s.x - b.x) / d * 1000, y: s.y + (s.y - b.y) / d * 1000 };
  }

  /** Kurs nur jede Sekunde neu suchen, das Ruder öfter legen */
  function sail(s, target, st, arriveAt = 0) {
    // Kommt er in zwei Minuten kaum vom Fleck (Küste, Wind von vorn), segelt er erst ein Stück hinaus
    if (!mem.mark || dist(mem.mark, s) > 250) mem.mark = { x: s.x, y: s.y, t: st.time };
    if (st.time - mem.mark.t > 120) { mem.outUntil = st.time + 50; mem.out = offshore(s); mem.mark = null; stats.jams++; }
    if (mem.outUntil > st.time) target = mem.out;
    if (!(mem.courseAt > st.time) || mem.target !== target) { mem.course = courseTo(MAP, s, wayTo(MAP, s, target, mem), st.wind, mem); mem.courseAt = st.time + 0.75; mem.target = target; }
    return { rudder: helm(s, mem.course), sailSet: arriveAt && dist(s, target) < arriveAt ? 0.5 : 1 };
  }

  /** Geleitschutz: neben dem Händler bleiben, wer ihn jagt, wird angegriffen */
  function guard(st, s, others, attacker, unit) {
    const c = Sim.getShip(st, unit.shipId);
    if (!c?.alive) return null;
    const foe = attacker ?? others.find(o => o.kind === 'pirate' && !o.protected && (o.hunting === c.id || dist(o, c) < 500));
    if (foe) return dist(foe, s) < 450 ? Sim.think(st, s.id, foe.id, CONTROL, { skill: 0.7 }) : sailTo(MAP, s, foe, st.wind, mem);
    const goal = islandById(unit.dest).port;
    if (dist(c, goal) < 700 && dist(c, s) < 900) return sail(s, goal, st);
    return dist(c, s) > 250 ? sailTo(MAP, s, c, st.wind, mem) : { rudder: helm(s, courseTo(MAP, s, wayTo(MAP, s, goal, mem), st.wind, mem)), sailSet: dist(s, goal) < dist(c, goal) ? 0.5 : 1 };
  }

  function hunt(st, s, others, attacker, near) {
    const convoy = world.convoys.of(id), cmd = convoy && guard(st, s, others, attacker, convoy);
    if (cmd) return cmd;
    const h = world.holdOf(id);
    const weak = s.structure < s.structureMax * 0.55 || total(s.ammoStock) < 30;
    const rich = S.pve && Object.entries(h?.items ?? {}).reduce((a, [i, n]) => a + n * GOODS[i].base, 0) > 500;
    if (weak || rich || total(h?.items) > h.cap * 0.6 || st.time - seaSince > 900) return sail(s, nearestHaven(MAP, s).port, st);
    const power = HULLS.indexOf(s.hull) + 1;
    const prey = attacker ?? others.filter(o => !o.protected && o.team !== s.team && !safeZoneAt(MAP, o.x, o.y)
      && (o.kind === 'pirate' ? (o.tier ?? 1) <= power - (s.structure < s.structureMax * (S.pve ? 0.95 : 0.8) ? 1 : 0) : !S.pve && o.gunsFitted <= s.gunsFitted) && dist(o, s) < 1500).sort(near)[0];
    const crate = st.crates.filter(c => dist(c, s) < 900 && !safeZoneAt(MAP, c.x, c.y)).sort(near)[0];
    if (crate && (!prey || dist(crate, s) < dist(prey, s))) return sailTo(MAP, s, crate, st.wind, mem, { arrive: 150 });
    if (prey) return dist(prey, s) < 450 ? Sim.think(st, s.id, prey.id, CONTROL, { skill: 0.7 }) : sailTo(MAP, s, prey, st.wind, mem);
    if (!mem.wp || dist(mem.wp, s) < 250) {
      // Kreuzen in den Piratengewässern, die am nächsten liegen
      const w = nearestOf(MAP.pirateWaters, s), a = random() * 6.28, r = random() * w.r;
      mem.wp = { x: w.x + Math.sin(a) * r, y: w.y - Math.cos(a) * r };
      if (isLand(MAP, mem.wp.x, mem.wp.y, 200)) { mem.wp = null; return null; }
    }
    return sail(s, mem.wp, st);
  }

  /** Im Rudel: gemeinsames Ziel jagen, Kisten holen, sonst vor einem Hafen lauern */
  function raid(st, s, others, attacker, near) {
    const h = world.holdOf(id);
    if (s.structure < s.structureMax * 0.45 || total(s.ammoStock) < 30 || total(h?.items) > h.cap * 0.8 || st.time - seaSince > 1500) {
      return sail(s, nearestHaven(MAP, s).port, st);
    }
    const prey = attacker ?? guild.group.prey(st, s, others);
    const crate = st.crates.filter(c => dist(c, s) < 900 && !safeZoneAt(MAP, c.x, c.y)).sort(near)[0];
    if (crate && (!prey || dist(crate, s) < dist(prey, s))) return sailTo(MAP, s, crate, st.wind, mem, { arrive: 150 });
    if (prey) return dist(prey, s) < 450 ? Sim.think(st, s.id, prey.id, CONTROL, { skill: 0.7 }) : sailTo(MAP, s, prey, st.wind, mem);
    return sail(s, guild.group.camp(st.time), st, 200);
  }

  return {
    stats, harvest,
    get mode() { return mode; },
    /** Alle CONTROL Sekunden aufrufen. Rückgabe: Promise, solange er im Hafen beschäftigt ist, sonst null */
    step() {
      if (mode === 'see') { steer(); return null; }
      if (busy || now() < wakeAt) return null;
      if (mode === 'offline') { connect(); return null; }
      if (mode !== 'hafen') return null;
      busy = true;
      return visit().finally(() => { busy = false; });
    },
    /** gold: sein Gold am Ende */
    finish(gold) {
      harvest();
      if (gold != null) settle(gold);
      countLosses();
      stats.crew = (server.workshops.crewOf(captain)?.list ?? []).map(e => ({
        role: e.role, level: Crew.levelOf(e), earned: e.earned + (e.ship?.cost ?? 0), wage: Crew.wage(e), hours: ((e.xp[e.role] ?? 0) / 3600 - (crewLevel ? Crew.CREW_RULES.levelHours[crewLevel - 1] : 0)) / Crew.ROLES[e.role].learn,
        ship: e.ship?.type ?? null, why: e.ship?.why ?? null,
      }));
      if (mode !== 'offline') stats.online += now() - since;
    },
  };
}
export { CONTROL };
