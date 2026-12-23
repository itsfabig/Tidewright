// =====================================================================
// FRACHTAUFTRÄGE an freie Kapitäne (Taverne). Ein Spieler heuert einen
// Kapitän für genau eine Fahrt an, auf Wunsch hin und zurück.
//
// Der Browser schickt { type: 'port', action: 'cap_...', ... }:
//   cap_hire { captain, to, cargo: { hold, store, market }, sell, back, max }
//        cargo: Ware { ware: menge } aus Laderaum, Hafenlager und frisch vom Markt
//        sell:  am Ziel verkaufen (true) oder ins eigene Hafenlager legen
//        back:  Rückfahrt in den Starthafen { cargo: { store, market }, sell, limits } oder null. Die Ware
//               kommt aus dem eigenen Hafenlager am Ziel oder wird dort frisch gekauft.
//               limits: Höchstpreis je Stück { ware: gold } für alles aus market. Das geht auch in Häfen,
//               deren Preise der Spieler nicht kennt.
//               Mit Rückfahrt darf die Hinfahrt leer sein (Ware abholen).
//        max:   Gesamtpreis, den der Spieler gesehen hat. Ist es teurer geworden, passiert nichts.
//   cap_seen                       Berichte gelesen
//
// Geld: Der ganze Preis verlässt sofort die Kasse des Spielers. Die Anzahlung
// bekommt der Kapitän (davon rüstet er aus), der Rest liegt beim Wirt. Kommt
// das Schiff an, bekommt ihn der Kapitän, sinkt es, geht er zurück.
// Für Ware, die er am Ziel kaufen soll, bekommt er Einkaufsgeld mit (Menge
// mal Höchstpreis). Teurer kauft er nicht. Was davon übrig bleibt, kommt nach dem Einkauf zurück.
//
// Rückfahrt: Am Ziel wird die Hinfahrt gebucht und der Auftrag umgeschrieben
// (charter_leg), Start und Ziel sind dann vertauscht. Ab da ist er ein ganz
// normaler Auftrag mit `leg: 'zurueck'`.
//
// Speichern: Beim Anheuern bucht die Datenbank Gold und Ware ab und legt den
// Auftrag an (charter_start), am Ende bucht sie das Ergebnis und löscht ihn
// (charter_finish), jeweils als eine Transaktion. Ein Auftrag kann so nie
// doppelt ausgezahlt werden. Startet der Server neu, läuft der Kapitän mit
// derselben Ladung noch einmal aus dem letzten Hafen aus.
//
// Später kommen Geleitschutz und fest angestellte Kapitäne dazu. Dafür hat
// jeder Auftrag ein `kind` (bisher nur 'fracht').
// =====================================================================

import { randomUUID } from 'node:crypto';
import { MAP, islandById } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { CAPTAIN_RULES as R, purseFor } from '../src/config/kapitaene.js';
import { SHIP_TYPES } from '../src/config/schiffe.js';
import { countBelow } from '../src/port/rules.js';
import { playerError } from './accounts.mjs';

const { GOODS, isCargo } = Eco;
const RETRY = 30;                // Sekunden, bis eine gescheiterte Buchung wiederholt wird
const NEWS_MAX = 10;
const SOURCES = ['hold', 'store', 'market'], BACK_SOURCES = ['store', 'market'];
const LIMIT_MAX = 100000;        // höchster Höchstpreis je Stück, den der Server annimmt
const NOBODY = '00000000-0000-0000-0000-000000000000';

const total = items => Object.values(items).reduce((a, n) => a + n, 0);
const portName = id => islandById(id)?.name ?? id;
const goodsText = items => Object.entries(items).filter(([, n]) => n > 0).map(([i, n]) => `${n} ${GOODS[i]?.name ?? i}`).join(', ');

/** Mengen aus mehreren Quellen zusammenzählen */
function sum(...parts) {
  const all = {};
  for (const items of parts) for (const [item, n] of Object.entries(items)) all[item] = (all[item] || 0) + n;
  return all;
}

/** Ladung aus einer Anfrage: { quelle: { ware: menge } } oder null, wenn etwas nicht stimmt */
function readCargo(raw, sources) {
  if (!raw || typeof raw !== 'object') return null;
  const cargo = {};
  for (const src of sources) {
    cargo[src] = {};
    const from = raw[src];
    if (from == null) continue;
    if (typeof from !== 'object') return null;
    for (const [item, n] of Object.entries(from)) {
      if (!Object.hasOwn(GOODS, item) || !isCargo(item) || !Number.isInteger(n) || n < 1 || n > 1000) return null;
      cargo[src][item] = n;
    }
  }
  return cargo;
}

/** Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeCharterRequest(msg) {
  if (msg?.action === 'cap_seen') return { action: 'cap_seen', args: {} };
  if (msg?.action !== 'cap_hire') return null;
  if (typeof msg.captain !== 'string' || msg.captain.length > 16 || typeof msg.to !== 'string' || !islandById(msg.to)) return null;
  if (!Number.isInteger(msg.max) || msg.max < 0) return null;
  const cargo = readCargo(msg.cargo, SOURCES);
  if (!cargo) return null;
  let back = null;
  if (msg.back != null) {
    const load = readCargo(msg.back.cargo, BACK_SOURCES);
    if (!load) return null;
    const limits = {};
    for (const item of Object.keys(load.market)) {
      const g = msg.back.limits?.[item];
      if (!Number.isInteger(g) || g < 1 || g > LIMIT_MAX) return null;
      limits[item] = g;
    }
    back = { cargo: load, sell: msg.back.sell === true, limits };
  }
  return { action: 'cap_hire', args: { captain: msg.captain, to: msg.to, cargo, sell: msg.sell === true, back, max: msg.max } };
}

/**
 * eco(), captains(): Wirtschaft und freie Kapitäne der Welt (captains.mjs).
 * orders: Stadtaufträge (orders.mjs), damit auch eine Lieferung per Kapitän den Bonus bekommt.
 * learn(owner, port): Der Spieler erfährt die Preise dort.
 * onNews(owner, { text, bad, profile? }): etwas ist passiert, der Spieler soll es sofort erfahren.
 * note(text, port): Eintrag für den Beobachter. now(): Uhr in Sekunden.
 */
export function createCharters({ eco, captains, orders, learn = () => {}, onNews = () => {}, note = () => {}, log = () => {}, now = () => Date.now() / 1000 }) {
  const list = new Map();          // Auftrags-ID -> Auftrag
  const news = new Map();          // Kapitän (Spieler) -> [{ text, bad }]
  const failed = new Map();        // Konten-Schnittstelle -> Text (Migration fehlt oder Datenbank weg)
  const oneWay = new Set();        // Konten-Schnittstellen ohne Migration 10: nur einfache Fahrten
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
      // Ohne Migration 10 ließe sich eine Rückfahrt am Ziel nicht buchen, also gar nicht erst anbieten
      try { await store.charterLeg(NOBODY, { id: NOBODY, port: MAP.islands[0].id, data: {} }); oneWay.delete(store); }
      catch (err) { oneWay.add(store); log(`Keine Rückfahrten für freie Kapitäne, vermutlich fehlt die Datenbank-Migration 10 (docs/supabase.md): ${err.message}`); }
    } catch (err) {
      failed.set(store, err.missing ? 'Freie Kapitäne brauchen die Datenbank-Migration 8 (docs/supabase.md).' : 'Die Taverne ist gerade geschlossen, die Datenbank antwortet nicht.');
      log(`Aufträge der freien Kapitäne nicht geladen: ${err.message}`);
    }
  }

  // ------------------------------------------------------------ Anheuern

  async function hire(store, owner, { captain, to, cargo, sell, back = null, max }, { port, name, remote = false }) {
    if (failed.has(store)) throw playerError(failed.get(store));
    if (back && oneWay.has(store)) throw playerError('Rückfahrten brauchen die Datenbank-Migration 10 (docs/supabase.md).');
    const c = captains().get(captain);
    if (!c || c.port !== port || !captains().hireable(c)) throw playerError('Dieser Kapitän ist nicht mehr frei.');
    if (remote && total(cargo.hold)) throw playerError('Dein Schiff liegt nicht hier. Mitgeben kannst du nur Ware aus dem Hafenlager oder vom Markt.');
    if (to === port) throw playerError('Da liegt das Schiff schon.');
    if (mine(owner).length + (starting.get(owner) ?? 0) >= R.maxPerPlayer) throw playerError(`Mehr als ${R.maxPerPlayer} Fahrten gleichzeitig kannst du nicht in Auftrag geben.`);
    if (!captains().fit(c)) throw playerError(`${c.name} muss das Schiff erst reparieren.`);

    const load = sum(...SOURCES.map(src => cargo[src])), home = back ? sum(...BACK_SOURCES.map(src => back.cargo[src])) : {};
    if (back && !total(home)) throw playerError('Wähl Ware für die Rückfahrt.');
    if (!total(load) && !back) throw playerError('Gib dem Kapitän Ware mit.');
    if (total(load) > c.cap || total(home) > c.cap) throw playerError(`In den Laderaum passen nur ${c.cap} Stück.`);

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
      // Was es am Ziel gibt und kostet, zeigt sich erst dort. Vorher darf auch eine Ablehnung nichts davon verraten.
      for (const item of Object.keys(back?.cargo.market ?? {})) {
        if (orders.find(to, item)) throw playerError(`${GOODS[item].name} wird in ${portName(to)} dringend gesucht. Die Stadt gibt nichts davon ab.`);
      }
      const purse = back ? purseFor(back.cargo.market, back.limits) : 0;
      const q = captains().quote(c, to, !!back);
      if (q.kit.missing) throw playerError(`Hier gibt es nicht genug Proviant. ${c.name} kann nicht auslaufen.`);
      const gold = q.price + goodsGold + purse;
      if (gold > max) throw playerError(`Die Preise haben sich geändert, es kostet jetzt ${gold} Gold. Bitte noch einmal bestätigen.`);
      undoKit = captains().buyKit(c, q.kit);

      const ch = {
        id: randomUUID(), kind: 'fracht', from: port, to, cargo: load, sell, price: q.price, advance: q.advance, rest: q.rest, goodsGold, purse, leg: 'hin', back,
        captain: captains().snapshot(c), captainName: c.name, shipName: `${SHIP_TYPES[c.hull].name} ${c.shipName}`,
      };
      const free = captains().reserve(c);
      starting.set(owner, (starting.get(owner) ?? 0) + 1);
      let res;
      try {
        res = await store.charterStart(owner, {
          id: ch.id, port, gold, take: { hold: cargo.hold, store: cargo.store }, data: ch, remote,
          message: `${c.name} läuft ${total(load) ? `mit ${goodsText(load)}` : 'leer'} nach ${portName(to)} aus${back ? ` und kommt mit ${goodsText(home)} zurück` : ''}. ${q.advance} Gold Anzahlung, ${q.rest} Gold liegen beim Wirt.`,
        });
      } finally {
        free();
        starting.set(owner, starting.get(owner) - 1);
      }
      Object.assign(ch, { owner, ownerName: name, store, captainId: c.id, result: null });
      list.set(ch.id, ch);
      captains().launch(c, to, load, ch);
      note(`${name} heuert ${c.name} an: ${goodsText(load) || 'leer'} von ${portName(port)} nach ${portName(to)}${back ? `, zurück mit ${goodsText(home)},` : ''} für ${q.price} Gold`, port);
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
      if (r.next && ch.owner) { await turn(ch, r); return; }
      r.free?.();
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

  /** Hinfahrt buchen, Ware aus dem Lager dazunehmen und den Kapitän zurückschicken */
  async function turn(ch, r) {
    const res = await ch.store.charterLeg(ch.owner, { id: ch.id, port: r.port, gold: r.gold, goods: r.goods, take: r.take, data: r.next });
    r.free();
    if (!res) { list.delete(ch.id); return; }              // Auftrag gibt es in der Datenbank nicht mehr
    const c = captains().get(ch.captainId), { cargo } = res;
    Object.assign(ch, r.next, { cargo, result: null });
    captains().sendOn(c, ch.to, cargo, ch);
    const missing = Object.fromEntries(Object.entries(r.want).map(([item, n]) => [item, n - (cargo[item] ?? 0) - (r.dear[item] ?? 0)]).filter(([, n]) => n > 0));
    const load = total(cargo) ? `Zurück nach ${portName(ch.to)} geht es mit ${goodsText(cargo)}.` : `Zurück nach ${portName(ch.to)} fährt das Schiff leer.`;
    const short = `${total(r.dear) ? ` Teurer als dein Höchstpreis: ${goodsText(r.dear)}.` : ''}${total(missing) ? ` Nicht zu bekommen: ${goodsText(missing)}.` : ''}`;
    const change = r.change ? ` ${r.change} Gold Einkaufsgeld sind übrig und wieder bei dir.` : '';
    report(ch, `${r.text} ${load}${short}${change}`, { bad: r.bad || !!short, profile: res.profile });
  }

  /**
   * Einkauf für die Rückfahrt, so viel wie bis zum Höchstpreis und mit dem Einkaufsgeld zu haben ist.
   * limits fehlt bei Aufträgen von früher. Rückgabe: { goods, spent, dear }, dear: lag da, war aber zu teuer
   */
  function shop(port, wanted, limits, purse) {
    const goods = {}, dear = {};
    let spent = 0;
    for (const [item, want] of Object.entries(wanted)) {
      if (orders.find(port, item)) continue;
      const there = Math.min(want, Math.floor(eco().ports[port].stock[item]));
      let n = countBelow(Eco.marketRow(eco(), port, item), there, limits?.[item] ?? Infinity);
      while (n > 0 && Eco.quoteBuy(eco(), port, item, n) > purse - spent) n--;
      if (n > 0) { spent += Eco.buy(eco(), port, item, n); goods[item] = n; }
      if (n < there) dear[item] = there - n;
    }
    return { goods, spent, dear };
  }

  /** Kapitän ist am Ziel: Ware ausladen oder verkaufen, danach vielleicht zurück */
  function arrived({ captain, job: ch, port, cargo }) {
    if (ch.owner) learn(ch.owner, port);
    const lost = total(ch.cargo) - total(cargo);
    const short = lost > 0 ? ` ${lost} Stück gingen auf der Flucht über Bord.` : '';
    let gold = 0, bonus = 0, bonusFor = '', text;
    if (!total(ch.cargo)) text = `${captain.name} ist in ${portName(port)} angekommen.`;
    else if (ch.sell || !ch.owner) {                            // ohne Besitzer (Gast ist weg) bleibt die Ware auf der Insel
      for (const [item, n] of Object.entries(cargo)) {
        const extra = ch.owner ? orders.deliver(port, item, n) : null;
        if (extra?.gold) { bonus += extra.gold; bonusFor = extra.text; }
        gold += Eco.sell(eco(), port, item, n);
      }
      gold += bonus;
      text = `${captain.name} hat in ${portName(port)} ${goodsText(cargo) || 'nichts'} für ${gold} Gold verkauft${bonus ? `, davon ${bonus} Gold Bonus für ${bonusFor}` : ''}.${short}`;
    } else text = `${captain.name} ist in ${portName(port)} angekommen. ${goodsText(cargo) || 'Nichts'} liegt in deinem Hafenlager.${short}`;
    note(`${captain.name} bringt ${goodsText(cargo) || 'nichts'} für ${ch.ownerName} nach ${portName(port)}${ch.sell ? ` und verkauft es für ${gold} Gold` : ''}`, port);
    ch.result = { outcome: 'angekommen', port, gold, goods: ch.sell ? {} : cargo, text, bad: lost > 0 };
    if (ch.back && ch.owner) planReturn(ch, captain);
    settle(ch);
  }

  /** Hinfahrt ist zu Ende: einkaufen und den Auftrag für die Rückfahrt vorbereiten. Gebucht wird in turn(). */
  function planReturn(ch, c) {
    const r = ch.result, { cargo, sell, limits } = ch.back, { goods, spent, dear } = shop(r.port, cargo.market, limits, ch.purse);
    r.free = captains().reserve(c);
    captains().restock(c);
    r.change = ch.purse - spent;
    r.gold += r.change;
    r.take = cargo.store;
    r.dear = dear;
    r.want = sum(cargo.store, cargo.market);
    r.next = {
      kind: ch.kind, from: r.port, to: ch.from, cargo: goods, sell, price: ch.price, advance: ch.advance, rest: ch.rest, goodsGold: spent,
      purse: 0, leg: 'zurueck', back: null, captain: captains().snapshot(c), captainName: ch.captainName, shipName: ch.shipName,
    };
    if (spent) note(`${c.name} kauft für ${ch.ownerName} in ${portName(r.port)} ${goodsText(goods)} für ${spent} Gold`, r.port);
  }

  /** Schiff verloren: Ladung weg, Restzahlung und Einkaufsgeld gehen zurück */
  function lost({ captain, job: ch }) {
    const purse = ch.purse ?? 0;
    note(`${captain.name} ist mit der Ladung von ${ch.ownerName} verloren gegangen`, ch.from);
    ch.result = {
      outcome: 'verloren', port: ch.from, gold: ch.rest + purse, goods: {}, bad: true,
      text: `${captain.name} wurde auf dem Weg nach ${portName(ch.to)} besiegt. ${total(ch.cargo) ? 'Deine Ladung ist verloren, ' : ''}${ch.rest} Gold Restzahlung${purse ? ` und ${purse} Gold Einkaufsgeld` : ''} bekommst du zurück.`,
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
      leg: ch.leg ?? 'hin', back: ch.back ? { cargo: sum(...BACK_SOURCES.map(src => ch.back.cargo[src])), sell: ch.back.sell, limits: ch.back.limits ?? {} } : null,
      price: ch.price, rest: ch.rest, purse: ch.purse ?? 0, seconds: ch.result ? 0 : captains().remaining(c),
      state: ch.result ? 'booking' : c.state === 'fleeing' ? 'fleeing' : c.shipId ? 'sailing' : 'shelter', at: c.shipId ? null : c.port,
    };
  });

  return {
    list, loadAll, arrived, lost, shelter, running,

    /** Daten für die Taverne im Hafen `port` */
    view(store, owner, port) {
      const base = { news: news.get(owner) ?? [], mine: running(owner), max: R.maxPerPlayer };
      if (failed.has(store)) return { ...base, captains: [], unavailable: failed.get(store) };
      const offer = q => ({ seconds: q.seconds, danger: q.danger, price: q.price, advance: q.advance, rest: q.rest, kit: q.kit.items, kitGold: q.kit.gold, missing: q.kit.missing });
      return {
        ...base, oneWay: oneWay.has(store),
        captains: captains().list.filter(c => c.port === port && captains().hireable(c)).map(c => ({
          ...publicCaptain(c), fit: captains().fit(c),
          // je Ziel: einfache Fahrt, dazu `round` für hin und zurück
          quotes: Object.fromEntries(MAP.islands.filter(i => i.id !== port).map(i => [i.id, { ...offer(captains().quote(c, i.id)), round: offer(captains().quote(c, i.id, true)) }])),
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
