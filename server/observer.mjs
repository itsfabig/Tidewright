// =====================================================================
// BEOBACHTER-MODUS ("God Mode") für den Admin: beobachter.html
//
// Ein Admin verbindet sich wie ein Spieler, schickt aber
// { type: 'admin', key } statt zu spielen. Danach hat er kein Schiff,
// ist für alle unsichtbar und bekommt:
//   { type: 'admin', ok, goods, islands, history, log }   einmal nach der Anmeldung
//   { type: 'god', state, holds, info, events }             5-mal pro Sekunde: die ganze Welt
//   { type: 'godEco', ports, eco, speed, log, sample? }     jede Sekunde: Lager, Preise, Ereignisse
//
// Zugang:
//   ADMIN_SCHLUESSEL=geheim in der .env   -> nur mit diesem Schlüssel
//   kein Schlüssel, Server nur lokal       -> ohne Schlüssel (nur dein eigener Rechner kommt ran)
//   kein Schlüssel, Server im Heimnetz     -> Beobachter gesperrt
//
// Der Verlauf (Lager, Preise, Einwohner) liegt nur im Arbeitsspeicher:
// alle 15 Sekunden ein Messpunkt, die letzten 2 Stunden. Nach einem
// Neustart des Servers beginnt er von vorn.
// =====================================================================

import { createHash, timingSafeEqual } from 'node:crypto';
import { MAP, islandById } from '../src/world/map.js';
import { forecast } from '../src/world/weather.js';
import * as Eco from '../src/world/economy.js';

export const OBSERVER_RULES = {
  sampleEvery: 15,         // Sekunden zwischen zwei Messpunkten im Verlauf
  historyLength: 480,      // so viele Messpunkte (480 x 15 s = 2 Stunden)
  logLength: 400,          // so viele Einträge in der Ereignis-Liste
};
const R = OBSERVER_RULES;

const ITEMS = Object.keys(Eco.GOODS);
const hash = s => createHash('sha256').update(String(s)).digest();
const isLoopback = host => ['127.0.0.1', 'localhost', '::1'].includes(String(host).trim());

/** Waren als kurzer Text: "20 Holz, 5 Rum" */
export const goodsText = items => Object.entries(items ?? {}).filter(([, n]) => n > 0)
  .map(([k, n]) => `${Math.round(n)} ${Eco.GOODS[k]?.name ?? k}`).join(', ');

/**
 * Zugang prüfen. Rückgabe: { mode: 'key' | 'open' | 'off', check(key) -> bool }
 */
export function adminAccess(adminKey, host) {
  const key = String(adminKey ?? '').trim();
  if (key) {
    const want = hash(key);
    return { mode: 'key', check: k => typeof k === 'string' && timingSafeEqual(hash(k.trim()), want) };
  }
  if (isLoopback(host)) return { mode: 'open', check: () => true };
  return { mode: 'off', check: () => false };
}

/**
 * world: Welt aus world.mjs. now: Uhr in Millisekunden (Tests).
 * shipInfo(shipId): Zusatzinfos zu Spielerschiffen (Rolle, Name), aus index.mjs.
 */
export function createObserver({ world, now = () => Date.now() }) {
  const history = [];
  const log = [];
  let logSerial = 0, sentLog = 0, lastSample = -Infinity;
  let fx = [];             // Ereignisse für die Effekte (Schüsse, Treffer, Rauch) bis zum nächsten godView

  /** Eintrag in die Ereignis-Liste. kind: handel | kampf | hafen | reich | wetter ... */
  function note(kind, text, extra = {}) {
    log.push({ id: ++logSerial, t: now(), kind, text, ...extra });
    if (log.length > R.logLength) log.splice(0, log.length - R.logLength);
  }

  const shipName = id => world.state.ships.find(s => s.id === id)?.name ?? id;
  const portName = id => islandById(id)?.name ?? id;

  /** Ereignisse der Welt in lesbare Einträge übersetzen (nur die wichtigen) */
  function worldEvents(list) {
    fx.push(...list);
    if (fx.length > 600) fx = fx.slice(-600);
    for (const e of list) {
      const at = e.x != null ? { x: Math.round(e.x), y: Math.round(e.y) } : {};
      if (e.type === 'npcBought') {
        const what = goodsText(e.items);
        note('handel', what
          ? `${shipName(e.ship)} kauft in ${portName(e.port)}: ${what} für ${e.gold} Gold, Ziel ${portName(e.dest)}`
          : `${shipName(e.ship)} läuft leer aus ${portName(e.port)} aus, Ziel ${portName(e.dest)}`, { ship: e.ship, port: e.port, ...at });
      } else if (e.type === 'npcDocked') {
        const what = goodsText(e.items);
        note('handel', what
          ? `${shipName(e.ship)} verkauft in ${portName(e.port)}: ${what} für ${e.gold} Gold`
          : `${shipName(e.ship)} läuft leer in ${portName(e.port)} ein`, { port: e.port, ...at });
      } else if (e.type === 'struck') note('kampf', `${shipName(e.ship)} streicht die Flagge`, { ship: e.ship, ...at });
      else if (e.type === 'sunk') note('kampf', `${shipName(e.ship)} sinkt`, { ship: e.ship, ...at });
      else if (e.type === 'captured') note('kampf', `${shipName(e.by)} entert ${e.name}${e.fell ? `, ${e.fell} Mann gefallen` : ''}`, { ship: e.by, ...at });
      else if (e.type === 'repelled') note('kampf', `${e.name} schlägt die Enterer von ${shipName(e.by)} zurück`, { ship: e.by, ...at });
      else if (e.type === 'victory') note('kampf', `${shipName(e.ship)} besiegt ${e.victim}${e.bounty ? ` (${e.bounty} Gold Kopfgeld)` : ''}`, { ship: e.ship, ...at });
      else if (e.type === 'loot') note('kampf', `${shipName(e.ship)} sammelt Beute: ${goodsText(e.items)}`, { ship: e.ship, ...at });
      else if (e.type === 'mastFall' && e.storm) note('wetter', `${shipName(e.ship)} verliert im Sturm den ${e.name}`, { ship: e.ship, ...at });
      else if (e.type === 'sailTorn') note('wetter', `${shipName(e.ship)} verliert im Sturm das Segel`, { ship: e.ship, ...at });
      else if (e.type === 'weather') {
        const f = forecast(world.state, MAP).find(c => c.id === e.id);
        if (f) note('wetter', `${f.label} zieht auf, ${f.ports.length ? `Kurs auf ${f.ports.map(p => portName(p.id)).join(' und ')}` : `in der Nähe von ${portName(f.near)}`}`);
      } else if (e.type === 'found') note('hafen', `${shipName(e.ship)} entdeckt: ${e.name}`, { ship: e.ship, ...at });
      else if (e.type === 'lamp') note('hafen', `${shipName(e.ship)} zündet das alte Leuchtfeuer an`, { ship: e.ship, ...at });
      else if (e.type === 'salvaged') note('hafen', `${shipName(e.ship)} ${{ schatz: 'hebt einen Schatz', bucht: 'plündert die geheime Bucht', geist: 'räumt das Geisterschiff aus' }[e.kind] ?? 'birgt ein Wrack'}: ${goodsText(e.items)}`, { ship: e.ship, ...at });
      else if (e.type === 'jettison') note('kampf', `${shipName(e.ship)} wirft Ladung über Bord`, { ship: e.ship, ...at });
    }
  }

  /** Lager, Preise und Versorgung aller Häfen */
  function ports() {
    const board = Eco.priceBoard(world.economy);
    const out = {};
    for (const isl of MAP.islands) {
      const p = world.economy.ports[isl.id];
      out[isl.id] = {
        ...Eco.islandInfo(world.economy, isl.id),
        goods: Object.fromEntries(ITEMS.map(item => {
          const b = board[isl.id][item];
          return [item, { stock: b.stock, target: b.target, buy: b.buy, sell: b.sell, produced: Eco.marketRow(world.economy, isl.id, item).produced, exact: +p.stock[item].toFixed(1) }];
        })),
      };
    }
    return out;
  }

  /** Messpunkt für den Verlauf: Bestand und Kaufpreis je Ware, Einwohner, Versorgung */
  function sample() {
    const board = Eco.priceBoard(world.economy);
    const s = { t: now(), eco: +world.economy.time.toFixed(2), ports: {} };
    for (const isl of MAP.islands) {
      const info = Eco.islandInfo(world.economy, isl.id);
      s.ports[isl.id] = {
        pop: info.pop, food: info.food, lux: info.luxury,
        stock: ITEMS.map(i => board[isl.id][i].stock),
        price: ITEMS.map(i => board[isl.id][i].buy ?? null),
      };
    }
    history.push(s);
    if (history.length > R.historyLength) history.splice(0, history.length - R.historyLength);
    lastSample = s.t;
    return s;
  }

  /** Jede Sekunde vom Server aufgerufen. Rückgabe: Nachricht für alle Beobachter */
  function ecoMessage() {
    const fresh = now() - lastSample >= R.sampleEvery * 1000 ? sample() : null;
    const newLog = log.filter(e => e.id > sentLog);
    sentLog = logSerial;
    return { type: 'godEco', ports: ports(), eco: +world.economy.time.toFixed(2), log: newLog, sample: fresh };
  }

  /** Erste Nachricht nach der Anmeldung: Stammdaten, ganzer Verlauf, letzte Ereignisse */
  function welcome(extra = {}) {
    if (!history.length) sample();
    fx = [];
    return {
      type: 'admin', ok: true, ...extra,
      goods: ITEMS.map(id => ({ id, name: Eco.GOODS[id].name, category: Eco.GOODS[id].category, base: Eco.GOODS[id].base })),
      islands: MAP.islands.map(i => ({ id: i.id, name: i.name, character: i.character, x: i.x, y: i.y, port: i.port })),
      sampleEvery: R.sampleEvery,
      history, log: log.slice(-150), ports: ports(), eco: +world.economy.time.toFixed(2),
    };
  }

  /**
   * Ganze Welt für den Beobachter. shipInfo(captain) ergänzt Spielerschiffe
   * (Rolle: bot, spieler oder gast) aus der Verbindungsliste des Servers.
   */
  function godView(shipInfo = () => ({})) {
    const o = world.overview();
    const info = {};
    for (const n of [...world.npcs?.describe() ?? [], ...world.empire?.describe() ?? [], ...world.captains?.describe() ?? []]) {
      if (!n.ship) continue;
      info[n.ship] = { role: n.role === 'trader' ? 'haendler' : n.role === 'navy' ? 'reich' : 'pirat', captain: n.name, state: n.state, dest: n.dest, target: n.target, threat: n.threat };
    }
    for (const c of o.captains) {
      info[c.shipId] = { role: 'spieler', captain: c.name ?? c.label, origin: c.origin, wins: c.wins, gold: c.gold, ...shipInfo(c) };
    }
    // Schiffe unter angestellten Kapitänen: Der Name steht in Klammern hinter dem Schiff
    for (const u of world.fleet?.units.values() ?? []) {
      info[u.shipId] = { role: u.role === 'haendler' ? 'haendler' : 'spieler', captain: u.name, state: u.state, dest: u.dest, target: u.target };
    }
    for (const s of o.state.ships) if (!info[s.id]) info[s.id] = { role: s.abandon || /\(verlassen\)$/.test(s.name) ? 'verlassen' : s.kind === 'trader' ? 'haendler' : s.kind === 'pirate' ? 'pirat' : s.kind === 'navy' ? 'reich' : 'spieler' };
    const events = fx;
    fx = [];
    return { type: 'god', tick: o.tick, state: o.state, holds: o.holds, info, events };
  }

  return { note, worldEvents, sample, ecoMessage, welcome, godView, history, log };
}
