// =====================================================================
// FRACHTAUFTRÄGE an freie Kapitäne (Taverne). Ein Spieler heuert einen
// Kapitän für genau eine Fahrt an und gibt ihm Ware mit.
//
// Der Browser schickt { type: 'port', action: 'cap_...', ... }:
//   cap_hire { captain, to, cargo: { hold, store, market }, sell, max }
//        cargo: Ware { ware: menge } aus Laderaum, Hafenlager und frisch vom Markt
//        sell:  am Ziel verkaufen (true) oder ins eigene Hafenlager legen
//        max:   Gesamtpreis, den der Spieler gesehen hat. Ist es teurer geworden, passiert nichts.
//   cap_seen                       Berichte gelesen
//
// Geld: Der ganze Preis verlässt sofort die Kasse des Spielers. Die Anzahlung
// bekommt der Kapitän (davon rüstet er aus), der Rest liegt beim Wirt. Kommt
// das Schiff an, bekommt ihn der Kapitän, sinkt es, geht er zurück.
//
// Speichern: Beim Anheuern bucht die Datenbank Gold und Ware ab und legt den
// Auftrag an (charter_start), am Ende bucht sie das Ergebnis und löscht ihn
// (charter_finish), jeweils als eine Transaktion. Ein Auftrag kann so nie
// doppelt ausgezahlt werden. Startet der Server neu, läuft der Kapitän mit
// derselben Ladung noch einmal aus dem Starthafen aus.
//
// Später kommen Geleitschutz und fest angestellte Kapitäne dazu. Dafür hat
// jeder Auftrag ein `kind` (bisher nur 'fracht').
// =====================================================================

import { randomUUID } from 'node:crypto';
import { MAP, islandById } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { CAPTAIN_RULES as R } from '../src/config/kapitaene.js';
import { SHIP_TYPES } from '../src/config/schiffe.js';
import { playerError } from './accounts.mjs';

const { GOODS, isCargo } = Eco;
const RETRY = 30;                // Sekunden, bis eine gescheiterte Buchung wiederholt wird
const NEWS_MAX = 10;
const SOURCES = ['hold', 'store', 'market'];

const total = items => Object.values(items).reduce((a, n) => a + n, 0);
const portName = id => islandById(id)?.name ?? id;
const goodsText = items => Object.entries(items).filter(([, n]) => n > 0).map(([i, n]) => `${n} ${GOODS[i]?.name ?? i}`).join(', ');

/** Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeCharterRequest(msg) {
  if (msg?.action === 'cap_seen') return { action: 'cap_seen', args: {} };
  if (msg?.action !== 'cap_hire') return null;
  if (typeof msg.captain !== 'string' || msg.captain.length > 16 || typeof msg.to !== 'string' || !islandById(msg.to)) return null;
  if (!Number.isInteger(msg.max) || msg.max < 0 || !msg.cargo || typeof msg.cargo !== 'object') return null;
  const cargo = {};
  for (const src of SOURCES) {
    cargo[src] = {};
    const from = msg.cargo[src];
    if (from == null) continue;
    if (typeof from !== 'object') return null;
    for (const [item, n] of Object.entries(from)) {
      if (!Object.hasOwn(GOODS, item) || !isCargo(item) || !Number.isInteger(n) || n < 1 || n > 1000) return null;
      cargo[src][item] = n;
    }
  }
  return { action: 'cap_hire', args: { captain: msg.captain, to: msg.to, cargo, sell: msg.sell === true, max: msg.max } };
}

/**
 * eco(), captains(): Wirtschaft und freie Kapitäne der Welt (captains.mjs).
 * orders: Stadtaufträge (orders.mjs), damit auch eine Lieferung per Kapitän den Bonus bekommt.
 * onNews(owner, { text, bad, profile? }): etwas ist passiert, der Spieler soll es sofort erfahren.
 * note(text, port): Eintrag für den Beobachter. now(): Uhr in Sekunden.
 */
export function createCharters({ eco, captains, orders, onNews = () => {}, note = () => {}, log = () => {}, now = () => Date.now() / 1000 }) {
  const list = new Map();          // Auftrags-ID -> Auftrag
  const news = new Map();          // Kapitän (Spieler) -> [{ text, bad }]
  const failed = new Map();        // Konten-Schnittstelle -> Text (Migration fehlt oder Datenbank weg)
  const starting = new Map();      // Spieler -> Aufträge, die gerade gebucht werden

  const mine = owner => [...list.values()].filter(c => c.owner === owner);

  function report(ch, text, { bad = false, profile } = {}) {
    if (!ch.owner) return;
    const old = news.get(ch.owner) ?? [];
    news.set(ch.owner, [...old, { text, bad }].slice(-NEWS_MAX));
    onNews(ch.owner, { text, bad, profile });
  }

  /** Offene Aufträge aller Konten laden und die Fahrten fortsetzen */
  async function loadAll(store) {
    try {
      const rows = await store.chartersAll();
      failed.delete(store);
      for (const r of rows) {
        const d = r.data;
        if (list.has(r.id) || d?.kind !== 'fracht') continue;
        const ch = { ...d, id: r.id, owner: r.owner, ownerName: r.name, store, result: null };
        const c = captains().resume(d.captain, d.to, d.cargo, ch);
        if (!c) { log(`Auftrag ${r.id} ist nicht lesbar und bleibt liegen.`); continue; }
        ch.captainId = c.id;
        list.set(ch.id, ch);
      }
    } catch (err) {
      failed.set(store, err.missing ? 'Freie Kapitäne brauchen die Datenbank-Migration 8 (docs/supabase.md).' : 'Die Taverne ist gerade geschlossen, die Datenbank antwortet nicht.');
      log(`Aufträge der freien Kapitäne nicht geladen: ${err.message}`);
    }
  }

  // ------------------------------------------------------------ Anheuern

  async function hire(store, owner, { captain, to, cargo, sell, max }, { port, name, remote = false }) {
    if (failed.has(store)) throw playerError(failed.get(store));
    const c = captains().get(captain);
    if (!c || c.port !== port || !captains().hireable(c)) throw playerError('Dieser Kapitän ist nicht mehr frei.');
    if (remote && total(cargo.hold)) throw playerError('Dein Schiff liegt nicht hier. Mitgeben kannst du nur Ware aus dem Hafenlager oder vom Markt.');
    if (to === port) throw playerError('Da liegt das Schiff schon.');
    if (mine(owner).length + (starting.get(owner) ?? 0) >= R.maxPerPlayer) throw playerError(`Mehr als ${R.maxPerPlayer} Fahrten gleichzeitig kannst du nicht in Auftrag geben.`);
    if (!captains().fit(c)) throw playerError(`${c.name} muss das Schiff erst reparieren.`);

    const load = {};
    for (const src of SOURCES) for (const [item, n] of Object.entries(cargo[src])) load[item] = (load[item] || 0) + n;
    if (!total(load)) throw playerError('Gib dem Kapitän Ware mit.');
    if (total(load) > c.cap) throw playerError(`In den Laderaum passen nur ${c.cap} Stück.`);

    // Ware vom Markt: nichts, was die Stadt selbst dringend sucht
    const stock = eco().ports[port].stock;
    let goodsGold = 0;
    const bought = [];
    let undoKit = () => {};
    const undo = () => { undoKit(); for (const [item, n] of bought) stock[item] += n; };
    try {
      for (const [item, n] of Object.entries(cargo.market)) {
        if (orders.find(port, item)) throw playerError(`${GOODS[item].name} wird hier dringend gesucht. Die Stadt gibt nichts davon ab.`);
        if (Eco.quoteBuy(eco(), port, item, n) == null) throw playerError(`Der Markt hat nur noch ${Math.floor(stock[item])} ${GOODS[item].name}.`);
        goodsGold += Eco.buy(eco(), port, item, n);
        bought.push([item, n]);
      }
      const q = captains().quote(c, to);
      if (q.kit.missing) throw playerError(`Hier gibt es nicht genug Proviant. ${c.name} kann nicht auslaufen.`);
      const gold = q.price + goodsGold;
      if (gold > max) throw playerError(`Die Preise haben sich geändert, es kostet jetzt ${gold} Gold. Bitte noch einmal bestätigen.`);
      undoKit = captains().buyKit(c, q.kit);

      const ch = {
        id: randomUUID(), kind: 'fracht', from: port, to, cargo: load, sell, price: q.price, advance: q.advance, rest: q.rest, goodsGold,
        captain: captains().snapshot(c), captainName: c.name, shipName: `${SHIP_TYPES[c.hull].name} ${c.shipName}`,
      };
      const free = captains().reserve(c);
      starting.set(owner, (starting.get(owner) ?? 0) + 1);
      let res;
      try {
        res = await store.charterStart(owner, {
          id: ch.id, port, gold, take: { hold: cargo.hold, store: cargo.store }, data: ch, remote,
          message: `${c.name} läuft mit ${goodsText(load)} nach ${portName(to)} aus. ${q.advance} Gold Anzahlung, ${q.rest} Gold liegen beim Wirt.`,
        });
      } finally {
        free();
        starting.set(owner, starting.get(owner) - 1);
      }
      Object.assign(ch, { owner, ownerName: name, store, captainId: c.id, result: null });
      list.set(ch.id, ch);
      captains().launch(c, to, load, ch);
      note(`${name} heuert ${c.name} an: ${goodsText(load)} von ${portName(port)} nach ${portName(to)} für ${q.price} Gold`, port);
      return res;
    } catch (err) {
      undo();
      throw err;
    }
  }

  // ------------------------------------------------------------ Ergebnis

  /** Ergebnis buchen. Klappt es nicht, versucht tick() es später noch einmal. */
  async function settle(ch) {
    if (ch.settling) return;
    ch.settling = true;
    const r = ch.result;
    try {
      const profile = ch.owner ? await ch.store.charterFinish(ch.owner, { id: ch.id, port: r.port, gold: r.gold, goods: r.goods, details: { ausgang: r.outcome } }) : null;
      list.delete(ch.id);
      report(ch, r.text, { bad: r.bad, profile });
    } catch (err) {
      ch.retryAt = now() + RETRY;
      log(`Auftrag von ${ch.ownerName} nicht gebucht, neuer Versuch in ${RETRY} s: ${err.message}`);
    } finally {
      ch.settling = false;
    }
  }

  /** Kapitän ist am Ziel: Ware ausladen oder verkaufen */
  function arrived({ captain, job: ch, port, cargo }) {
    const lost = total(ch.cargo) - total(cargo);
    const short = lost > 0 ? ` ${lost} Stück gingen auf der Flucht über Bord.` : '';
    let gold = 0, bonus = 0, text;
    if (ch.sell || !ch.owner) {                            // ohne Besitzer (Gast ist weg) bleibt die Ware auf der Insel
      for (const [item, n] of Object.entries(cargo)) {
        bonus += ch.owner ? orders.deliver(port, item, n).gold : 0;
        gold += Eco.sell(eco(), port, item, n);
      }
      gold += bonus;
      text = `${captain.name} hat in ${portName(port)} ${goodsText(cargo) || 'nichts'} für ${gold} Gold verkauft${bonus ? `, davon ${bonus} Gold Bonus für den Stadtauftrag` : ''}.${short}`;
    } else text = `${captain.name} ist in ${portName(port)} angekommen. ${goodsText(cargo) || 'Nichts'} liegt in deinem Hafenlager.${short}`;
    note(`${captain.name} bringt ${goodsText(cargo) || 'nichts'} für ${ch.ownerName} nach ${portName(port)}${ch.sell ? ` und verkauft es für ${gold} Gold` : ''}`, port);
    ch.result = { outcome: 'angekommen', port, gold, goods: ch.sell ? {} : cargo, text, bad: lost > 0 };
    settle(ch);
  }

  /** Schiff verloren: Ladung weg, der Rest vom Honorar geht zurück */
  function lost({ captain, job: ch }) {
    note(`${captain.name} ist mit der Ladung von ${ch.ownerName} verloren gegangen`, ch.from);
    ch.result = {
      outcome: 'verloren', port: ch.from, gold: ch.rest, goods: {}, bad: true,
      text: `${captain.name} wurde auf dem Weg nach ${portName(ch.to)} besiegt. Deine Ladung ist verloren, ${ch.rest} Gold Restzahlung bekommst du zurück.`,
    };
    settle(ch);
  }

  function shelter({ captain, job: ch, port }) {
    report(ch, `${captain.name} ist vor einer Gefahr nach ${portName(port)} geflohen und fährt gleich weiter nach ${portName(ch.to)}.`);
  }

  // ------------------------------------------------------------ Ansicht

  /** Öffentliche Daten eines Kapitäns */
  const publicCaptain = c => ({
    id: c.id, name: c.name, look: c.look, hull: c.hull, ship: `${SHIP_TYPES[c.hull].name} ${c.shipName}`,
    sail: c.sail, fight: c.fight, guns: c.guns, cap: c.cap, trips: c.trips, condition: Math.min(c.cond.hull, c.cond.rig),
  });

  /** Laufende Fahrten eines Spielers mit Ort und Restzeit */
  const running = owner => mine(owner).map(ch => {
    const c = captains().get(ch.captainId);
    return {
      id: ch.id, captainId: ch.captainId, captain: ch.captainName, look: ch.captain.look, ship: ch.shipName, from: ch.from, to: ch.to, cargo: ch.cargo, sell: ch.sell,
      price: ch.price, rest: ch.rest, seconds: ch.result ? 0 : captains().remaining(c),
      state: ch.result ? 'booking' : c.state === 'fleeing' ? 'fleeing' : c.shipId ? 'sailing' : 'shelter', at: c.shipId ? null : c.port,
    };
  });

  return {
    list, loadAll, arrived, lost, shelter, running,

    /** Daten für die Taverne im Hafen `port` */
    view(store, owner, port) {
      const base = { news: news.get(owner) ?? [], mine: running(owner), max: R.maxPerPlayer };
      if (failed.has(store)) return { ...base, captains: [], unavailable: failed.get(store) };
      return {
        ...base,
        captains: captains().list.filter(c => c.port === port && captains().hireable(c)).map(c => ({
          ...publicCaptain(c), fit: captains().fit(c),
          quotes: Object.fromEntries(MAP.islands.filter(i => i.id !== port).map(i => {
            const q = captains().quote(c, i.id);
            return [i.id, { seconds: q.seconds, danger: q.danger, price: q.price, advance: q.advance, rest: q.rest, kit: q.kit.items, kitGold: q.kit.gold, missing: q.kit.missing }];
          })),
        })),
      };
    },

    /** where: { port, name, remote }. remote: Der Spieler ist nicht dort, sein Verwalter vertritt ihn */
    async action(store, owner, req, where) {
      if (req.action === 'cap_seen') { news.delete(owner); return {}; }
      return hire(store, owner, req.args, where);
    },

    /** Jede Sekunde: gescheiterte Buchungen wiederholen */
    tick() { for (const ch of list.values()) if (ch.result && !ch.settling && (ch.retryAt ?? 0) <= now()) settle(ch); },

    /** Gast ist weg: Die Fahrt geht zu Ende, aber niemand bekommt mehr etwas */
    remove(owner) {
      news.delete(owner);
      for (const ch of mine(owner)) ch.owner = null;
    },
  };
}
