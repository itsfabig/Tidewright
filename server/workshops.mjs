// =====================================================================
// WERKSTÄTTEN auf dem Server: Die Produktion aller Spieler läuft hier im
// Arbeitsspeicher weiter, auch wenn sie auf See oder abgemeldet sind.
// Die Regeln stehen in src/craft/workshop.js.
//
// Eine Werkstatt läuft nur mit einem Verwalter oder solange der Spieler in
// ihrem Hafen liegt (staffShops in src/crew/crew.js). Die Angestellten werden
// zusammen mit den Werkstätten gespeichert, ihre Aktionen (crew_...) stehen
// in crew.mjs. Ebenso die Tagesaufträge (daily.mjs), die Armee (troops.mjs) und
// das Handelsbuch mit den Preisen, die der Spieler kennt (tradebook.mjs), und
// die verborgenen Orte, die er entdeckt hat (discoveries.mjs).
//
// Der Browser schickt { type: 'port', action: 'ws_...', ... }:
//   ws_build   { kind }                    Werkstatt dieses Typs im aktuellen Hafen bauen
//   ws_type    { shop, kind }              alte Werkstatt: Handwerk einmalig wählen
//   ws_set     { shop, recipe, target }    Rezept für die Dauerproduktion, Stopp-Ziel (beides darf null sein)
//   ws_rule    { shop, side, item, price } Verwalter: side 'buy' bis Preis, 'sell' ab Preis, null = aus
//   ws_cash    { shop, gold }              Kasse: einzahlen (+) oder entnehmen (-)
//   ws_put     { shop, item, qty, place }  Rohstoffe einlagern: place 'hold' (Laderaum) | 'store' (Hafenlager), ohne place aus beiden
//   ws_collect { shop, item, qty, from, place }   Ware abholen: from 'store' | 'input', place 'store' (Hafenlager) | 'hold'
//   ws_second  { shop, recipe, target }    zweiter Auftrag, wenn der erste steht (Weg „Auftragsbuch“), recipe null = aus
//   ws_upgrade { shop, line }              nächste Stufe einer Grundlinie bauen
//   ws_perk    { shop, line, level, pick } Weg auf Stufe 3 oder 5 wählen: pick 'a' | 'b', endgültig
//   ws_load    { shop, item, qty, to }     Ware zwischen Laderaum und Hafenlager umladen: to 'hold' | 'store'
//   ws_close   { shop }                    Werkstatt aufgeben (Ware ins Hafenlager, Kasse zurück)
//   ws_seen                                Bericht gelesen
//
// Gold des Spielers und Ware im Hafen ändern sich nur bei diesen Aktionen,
// jeweils als eine Transaktion in der Datenbank. Der Verwalter arbeitet nur
// mit Kasse und Lager der Werkstatt, deshalb genügt es, seinen Stand jede
// Minute zu sichern, zusammen mit der Wirtschaft der Inseln. Steht der
// Server, steht auch die Produktion: Die Inseln laufen dann ja auch nicht.
// =====================================================================

import * as WS from '../src/craft/workshop.js';
import * as Eco from '../src/world/economy.js';
import { islandById } from '../src/world/map.js';
import * as Crew from '../src/crew/crew.js';
import { planCrew } from './crew.mjs';
import { planDaily } from './daily.mjs';
import { planTroops, islandOf } from './troops.mjs';
import { planBook } from './tradebook.mjs';
import { learn, sheetOf, boardOf, realmPorts } from '../src/trade/book.js';
import { settle as settleTroops } from '../src/army/troops.js';
import { ARMY_RULES } from '../src/config/truppen.js';
import { rollDaily, nextReset } from '../src/pve/daily.js';
import { playerError } from './accounts.mjs';

const { GOODS, isCargo } = Eco;
const RETRY = 30000;             // ms, bis nach einem Datenbankfehler neu geladen wird
const NOTE_EVERY = 300;          // Sekunden zwischen zwei Sammelmeldungen je Werkstatt für den Beobachter

const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const has = (obj, key) => typeof key === 'string' && Object.hasOwn(obj, key);

/** Werkstatt-Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeWorkshopRequest(msg) {
  const a = msg?.action;
  if (a === 'ws_seen') return { action: a, args: {} };
  if (a === 'ws_build') return has(WS.WORKSHOP_TYPES, msg.kind) ? { action: a, args: { kind: msg.kind } } : null;
  const shop = int(msg?.shop, 1, 1e9);
  if (!shop) return null;
  const ok = args => ({ action: a, args: { shop, ...args } });
  if (a === 'ws_type') return has(WS.WORKSHOP_TYPES, msg.kind) ? ok({ kind: msg.kind }) : null;
  if (a === 'ws_set' || a === 'ws_second') {
    const target = msg.target == null ? null : int(msg.target, 1, WS.LIMITS.target);
    if (msg.target != null && !target) return null;
    if (msg.recipe != null && !has(WS.RECIPES, msg.recipe)) return null;
    return ok({ recipe: msg.recipe ?? null, target });
  }
  if (a === 'ws_rule') {
    const price = msg.price == null ? null : WS.cleanPrice(msg.price);
    if ((msg.price != null && price == null) || !has(GOODS, msg.item) || (msg.side !== 'buy' && msg.side !== 'sell')) return null;
    return ok({ side: msg.side, item: msg.item, price });
  }
  if (a === 'ws_cash') {
    const gold = int(msg.gold, -1e9, WS.LIMITS.cash);
    return gold ? ok({ gold }) : null;
  }
  if (a === 'ws_put') {
    const qty = int(msg.qty, 1, 100000);
    const place = msg.place === 'hold' || msg.place === 'store' ? msg.place : null;
    return qty && has(GOODS, msg.item) ? ok({ item: msg.item, qty, place }) : null;
  }
  if (a === 'ws_load') {
    const qty = int(msg.qty, 1, 100000);
    if (!qty || !has(GOODS, msg.item) || (msg.to !== 'hold' && msg.to !== 'store')) return null;
    return ok({ item: msg.item, qty, to: msg.to });
  }
  if (a === 'ws_collect') {
    const qty = msg.qty == null ? 0 : int(msg.qty, 1, 100000);
    if (qty == null || !has(GOODS, msg.item)) return null;
    return ok({ item: msg.item, qty, from: msg.from === 'input' ? 'input' : 'store', place: msg.place === 'hold' ? 'hold' : 'store' });
  }
  if (a === 'ws_upgrade') return has(WS.LINES, msg.line) ? ok({ line: msg.line }) : null;
  if (a === 'ws_perk') return has(WS.LINES, msg.line) && WS.PERK_LEVELS.includes(msg.level) && (msg.pick === 'a' || msg.pick === 'b') ? ok({ line: msg.line, level: msg.level, pick: msg.pick }) : null;
  if (a === 'ws_close') return ok({});
  return null;
}

const activeShip = profile => profile?.ships.find(s => s.id === profile.activeShip) ?? profile?.ships[0];
const portName = id => islandById(id)?.name ?? id;
const goodsText = items => Object.entries(items).filter(([, n]) => n > 0).map(([i, n]) => `${n} ${GOODS[i]?.name ?? i}`).join(', ');
const nameOf = shop => WS.WORKSHOP_TYPES[shop.type]?.name ?? 'Werkstatt';

/** Markt einer Insel für den Verwalter. blocked(port, item): wird von der Stadt gesucht und nicht verkauft */
export function managerMarket(eco, port, blocked = () => false) {
  return {
    quoteBuy: (item, n) => (blocked(port, item) ? null : Eco.quoteBuy(eco, port, item, n)),
    buy: (item, n) => Eco.buy(eco, port, item, n),
    quoteSell: (item, n) => Eco.quoteSell(eco, port, item, n),
    sell: (item, n) => Eco.sell(eco, port, item, n),
  };
}

/** Bestände des Spielers im Hafen: Hafenlager ('store') und Laderaum ('hold'). remote: Sein Schiff liegt woanders */
function counter(profile, port, remote) {
  const ship = remote ? null : activeShip(profile);
  return (item, place) => (profile?.items ?? [])
    .filter(i => i.type === item && (place === 'hold' ? ship && i.ship === ship.id : i.port === port))
    .reduce((a, i) => a + i.quantity, 0);
}

/** Wie viel davon noch in den Laderaum passt, höchstens n */
function fitsAboard(profile, item, n) {
  if (!isCargo(item)) throw playerError(`${GOODS[item].name} kommt nicht in den Laderaum, nimm das Hafenlager.`);
  const ship = activeShip(profile);
  const aboard = (profile.items ?? []).filter(i => i.ship === ship?.id && isCargo(i.type)).reduce((a, i) => a + i.quantity, 0);
  const fits = Math.min(n, (ship?.cargoCapacity ?? 100) - aboard);
  if (fits <= 0) throw playerError('Der Laderaum ist voll.');
  return fits;
}

/** Was vor dem ersten Durchgang noch fehlt, als Rat an den Spieler, oder null, wenn es losgehen kann */
function missingFor(shop) {
  const b = WS.batchOf(shop, shop.recipe), manager = shop.staff?.by === 'manager';
  const lack = Object.entries(b.in).filter(([i, n]) => (shop.input[i] ?? 0) + (shop.store[i] ?? 0) < n);
  const text = lack.map(([i, n]) => `${n} ${GOODS[i].name}`).join(' und ');
  if (!manager) return lack.length ? `Es fehlen noch Rohstoffe, je Durchgang ${text}. Leg sie unter „Lager“ in die Werkstatt.` : null;
  if (lack.some(([i]) => shop.buy[i] == null)) return `Es fehlen noch Rohstoffe, je Durchgang ${text}. Leg sie ins Lager oder erlaube dem Verwalter den Einkauf.`;
  return shop.cash < b.wage || (lack.length && shop.cash <= 0) ? 'Die Kasse ist noch zu leer für Lohn und Rohstoffe. Zahl etwas ein, dann geht es los.' : null;
}

/**
 * Eine Aktion auf dem Entwurf `all` ausführen (reine Planung).
 * Rückgabe: { gold, take, give, message } für store.workshopApply
 */
function plan(all, { action, args }, { profile, port, now, timeScale, remote = false }) {
  const count = counter(profile, port, remote);
  const have = item => count(item, 'store') + count(item, 'hold');
  const check = r => { if (r?.error) throw playerError(r.error); return r; };

  if (remote && (args.place === 'hold' || action === 'ws_load')) throw playerError('Dein Schiff liegt nicht hier, umladen kannst du nur vor Ort.');
  if (action === 'ws_build') {
    const gold = WS.buildCost(all), name = WS.WORKSHOP_TYPES[args.kind].name;
    if (gold == null) throw playerError(`Mehr als ${WS.MAX_SHOPS} Werkstätten kannst du nicht führen.`);
    if (profile.gold < gold) throw playerError(`Die Werkstatt kostet ${gold} Gold, du hast nur ${profile.gold}.`);
    all.shops.push(WS.createShop(all.nextId++, port, args.kind, now));
    return { gold, message: `${name} in ${portName(port)} gebaut. Wähle ein Rezept und fülle die Kasse.` };
  }
  const shop = all.shops.find(s => s.id === args.shop);
  if (!shop) throw playerError('Diese Werkstatt gibt es nicht.');
  if (shop.port !== port) throw playerError(`Diese Werkstatt liegt in ${portName(shop.port)}. Segle dorthin, um sie einzustellen.`);

  if (action === 'ws_type') {
    if (shop.type) throw playerError('Das Handwerk dieser Werkstatt steht schon fest.');
    WS.chooseType(shop, args.kind);
    return { message: `Deine Werkstatt ist jetzt: ${nameOf(shop)}.` };
  }
  if (action === 'ws_close') {
    const goods = { ...shop.store };
    for (const [i, n] of Object.entries(shop.input)) goods[i] = (goods[i] || 0) + n;
    all.shops = all.shops.filter(s => s !== shop);
    return { gold: -shop.cash, give: { store: goods }, message: `${nameOf(shop)} aufgegeben. Kasse und Ware gehören wieder dir.` };
  }
  if (!shop.type) throw playerError('Wähle zuerst ein Handwerk für diese Werkstatt.');

  if (action === 'ws_set') {
    if (args.recipe && !WS.canMake(shop, args.recipe)) throw playerError(`${GOODS[args.recipe].name} kann diese Werkstatt nicht herstellen.`);
    shop.recipe = args.recipe; shop.target = args.target;
    if (!args.recipe) return { message: 'Produktion angehalten.' };
    const missing = missingFor(shop);
    if (missing) return { message: `Rezept gewählt: ${GOODS[args.recipe].name}. ${missing}` };
    return { message: `Stellt jetzt laufend ${GOODS[args.recipe].name} her${args.target ? `, bis ${args.target} im Lager liegen` : ''}.` };
  }
  if (action === 'ws_second') {
    if (args.recipe && !WS.effects(shop).second) throw playerError('Für einen zweiten Auftrag braucht die Werkstatt das Auftragsbuch (Tempo Stufe 3).');
    if (args.recipe && !WS.canMake(shop, args.recipe)) throw playerError(`${GOODS[args.recipe].name} kann diese Werkstatt nicht herstellen.`);
    shop.second = args.recipe ? { recipe: args.recipe, target: args.target } : null;
    return { message: args.recipe ? `Wenn der erste Auftrag steht, stellt sie ${GOODS[args.recipe].name} her.` : 'Zweiter Auftrag gestrichen.' };
  }
  if (action === 'ws_rule') {
    if (args.price == null) delete shop[args.side][args.item];
    else {
      const known = WS.recipesOf(shop.type).includes(args.item) || shop.store[args.item];
      if (args.side === 'buy' ? !WS.inputsOf(shop.type).includes(args.item) : !known) throw playerError(`${GOODS[args.item].name} passt nicht zu dieser Werkstatt.`);
      shop[args.side][args.item] = args.price;
    }
    const price = args.price?.toLocaleString('de-DE'), verb = args.side === 'buy' ? 'kauft' : 'verkauft';
    return { message: `Verwalter ${verb} ${GOODS[args.item].name} ${price == null ? 'nicht mehr' : `${args.side === 'buy' ? 'bis' : 'ab'} ${price} Gold`}.` };
  }
  if (action === 'ws_cash') {
    const gold = Math.max(args.gold, -shop.cash);
    if (!gold) throw playerError('Die Kasse ist leer.');
    if (gold > profile.gold) throw playerError(`Du hast nur ${profile.gold} Gold.`);
    if (shop.cash + gold > WS.LIMITS.cash) throw playerError(`In die Kasse passen höchstens ${WS.LIMITS.cash} Gold.`);
    shop.cash += gold;
    return { gold, message: gold > 0 ? `${gold} Gold in die Kasse gelegt.` : `${-gold} Gold aus der Kasse genommen.` };
  }
  if (action === 'ws_put') {
    const { item, place } = args;
    const n = check(WS.planPut(shop, item, args.qty, place ? count(item, place) : have(item)));
    WS.putIn(shop, item, n);
    return { take: place ? { [place]: { [item]: n } } : WS.splitTake({ [item]: n }, count), message: `${n} ${GOODS[args.item].name} in die Werkstatt gebracht.` };
  }
  if (action === 'ws_collect') {
    let n = check(WS.planCollect(shop, args.item, args.qty, args.from));
    if (args.place === 'hold') {
      n = fitsAboard(profile, args.item, n);
    }
    WS.takeOut(shop, args.item, n, args.from);
    return { give: { [args.place]: { [args.item]: n } }, message: `${n} ${GOODS[args.item].name} ${args.place === 'hold' ? 'in den Laderaum' : 'ins Hafenlager'} gebracht.` };
  }
  if (action === 'ws_load') {
    const { item, to } = args, from = to === 'hold' ? 'store' : 'hold';
    let n = Math.min(args.qty, count(item, from));
    if (n <= 0) throw playerError(`Davon liegt nichts ${from === 'hold' ? 'im Laderaum' : 'im Hafenlager'}.`);
    if (!isCargo(item)) throw playerError(`${GOODS[item].name} lädst du unter Ausrüstung um.`);
    if (to === 'hold') n = fitsAboard(profile, item, n);
    return { take: { [from]: { [item]: n } }, give: { [to]: { [item]: n } }, message: `${n} ${GOODS[item].name} ${to === 'hold' ? 'in den Laderaum' : 'ins Hafenlager'} gebracht.` };
  }
  if (action === 'ws_upgrade') {
    const p = check(WS.planUpgrade(shop, args.line, now, have, profile.gold, timeScale));
    shop.upgrade = p.upgrade;
    return { gold: p.gold, take: WS.splitTake(p.items, count), message: `Ausbau begonnen: ${WS.levelName(p.upgrade.line, p.upgrade.to)}.` };
  }
  if (action === 'ws_perk') {
    const { key, perk } = check(WS.planPerk(shop, args.line, args.level, args.pick));
    shop.perks[key] = args.pick;
    return { message: `Gewählt: ${perk.name}.` };
  }
  throw playerError('Unbekannte Aktion.');
}

/**
 * Alle laufenden Werkstätten.
 * eco(): Wirtschaftszustand. blocked(port, item): Stadtauftrag offen.
 * portOf(captain): Hafen, in dem der Spieler gerade liegt, null auf See oder offline.
 * onTroops(captain, neuigkeit): Ausbildung oder Ausbau der Kaserne fertig.
 * notice(): Aushang in Windrose (tradebook.mjs) oder null.
 * note(text, port): Eintrag für den Beobachter. now: Uhr in ms (Tests).
 */
export function createWorkshops({ eco, blocked = () => false, portOf = () => null, onTroops = () => {}, notice = () => null, note = () => {}, log = () => {}, timeScale = 1, now = Date.now, random = Math.random }) {
  const entries = new Map();       // Kapitän -> { store, name, all, version, at, dirty, busy, lock, broken }
  const failed = new Map();        // Konten-Schnittstelle -> { text, at } (Migration fehlt oder Datenbank weg)

  function adopt(store, captain, saved, name) {
    const e = { store, captain, name, all: WS.restoreWorkshops(saved?.data, now()), version: saved?.version ?? 0, at: now(), dirty: false, busy: 0, lock: Promise.resolve(), notes: new Map(), heard: [], spots: entries.get(captain)?.spots ?? [] };
    entries.set(captain, e);
    return e;
  }

  /** Werkstätten aller Konten laden, damit sie auch ohne ihren Besitzer laufen */
  async function loadAll(store) {
    try {
      const rows = await store.workshopsAll();
      for (const r of rows) if (!entries.has(r.owner)) adopt(store, r.owner, r, r.name);
      failed.delete(store);
    } catch (err) {
      failed.set(store, { text: err.missing ? 'Die Werkstätten brauchen die Datenbank-Migration 7 (docs/supabase.md).' : 'Die Werkstätten sind gerade nicht erreichbar.', at: now() });
      log(`Werkstätten nicht geladen: ${err.message}`);
    }
  }

  async function entry(store, captain, name) {
    const f = failed.get(store);
    if (f && now() - f.at > RETRY) await loadAll(store);
    if (failed.has(store)) throw playerError(failed.get(store).text);
    let e = entries.get(captain);
    if (!e || e.broken) {
      const saved = await store.workshopGet(captain);
      e = entries.get(captain);                              // inzwischen von einer anderen Anfrage geladen?
      if (!e || e.broken) e = adopt(store, captain, saved, name);
    }
    if (name) e.name = name;
    return e;
  }

  /** Nacheinander arbeiten: Solange die Datenbank schreibt, bleibt der Stand unverändert */
  async function locked(e, fn) {
    const before = e.lock;
    let release;
    e.lock = new Promise(ok => { release = ok; });
    e.busy++;
    await before;
    try { return await fn(); } finally { e.busy--; release(); }
  }

  // ------------------------------------------------------------ Handelsbuch

  /** Häfen, deren Preise der Spieler gerade aus erster Hand kennt: wo er liegt und wo eigene Leute sind. here: sein Hafen oder null */
  const livePorts = (all, here) => new Set([
    here, all.troops.home, ...all.shops.map(s => s.port), ...all.crew.list.map(e => (e.ship?.at === 'port' && !e.ship.lost ? e.ship.port : null)),
  ].filter(p => islandById(p ?? '')));

  function write(e, port, goods, at, by) { if (learn(e.all.book, port, goods, at, by)) e.dirty = true; }

  /** Handelsbuch auffrischen, während der Spieler im Hafen `here` liegt */
  function lookAround(e, here) {
    const t = now(), book = e.all.book;
    if (!book.started) {                                   // neuer Kapitän: Die Preise seines Reichs kennt er
      for (const port of realmPorts(here)) write(e, port, sheetOf(eco(), port), t, 'reich');
      book.started = true;
    }
    if (!islandById(here).realm) for (const [port, goods] of Object.entries(notice()?.ports ?? {})) write(e, port, goods, notice().at, 'windrose');
    for (const port of livePorts(e.all, here)) write(e, port, sheetOf(eco(), port), t, port === here ? 'besuch' : 'leute');
  }

  /** Produktion bis jetzt weiterlaufen lassen */
  function run(e) {
    for (const n of e.heard.splice(0)) write(e, n.port, n.goods, n.at, n.by);
    for (const { id, rec } of e.spots.splice(0)) { e.all.places[id] = rec; e.dirty = true; }
    const t = now(), seconds = Math.max(0, t - e.at) / 1000 * timeScale;
    e.at = t;
    const crew = e.all.crew, army = e.all.troops;
    if (army.home) {
      const waiting = army.queue && army.queue.qty - army.queue.done, news = settleTroops(army, t, islandOf(eco(), army.home), timeScale);
      if (news.length || (army.queue && waiting !== army.queue.qty - army.queue.done)) e.dirty = true;
      army.news = [...army.news, ...news].slice(-ARMY_RULES.newsMax);
      for (const n of news) onTroops(e.captain, n);
    }
    Crew.staffShops(e.all, portOf(e.captain), t);
    for (const shop of e.all.shops) {
      shop.mood = eco().ports[shop.port]?.mood ?? 0;
      const up = WS.settleUpgrade(shop, t);
      if (up) { e.dirty = true; note(`${e.name ?? 'Gast'}: ${nameOf(shop)} in ${portName(shop.port)} ausgebaut: ${WS.levelName(up.line, up.to)}`, shop.port); }
      if (!shop.type) continue;
      const halt = shop.halt;
      const cash = shop.cash, goods = JSON.stringify(shop.store);
      WS.advance(shop, seconds, managerMarket(eco(), shop.port, blocked));
      if (!shop.halt || halt !== shop.halt || cash !== shop.cash || goods !== JSON.stringify(shop.store)) e.dirty = true;
      report(e, shop, t);
      // Der Verwalter bekommt seinen Lohn aus der Kasse der Werkstatt, solange sie läuft
      const m = shop.staff.by === 'manager' && !shop.halt && crew.list.find(o => o.id === shop.staff.id);
      if (!m) continue;
      const level = Crew.levelOf(m);
      Crew.work(m, seconds);
      m.due = Math.min(m.due, Crew.CREW_RULES.maxDebt);
      const paid = Crew.payWage(m, shop.cash);
      shop.cash -= paid; shop.report.wages += paid;
      if (Crew.levelOf(m) > level) crew.news = [...crew.news, { text: `${m.name} ist jetzt Verwalter auf Stufe ${level + 1}.${Crew.openPerks(m).length ? ' Du kannst einen Perk wählen.' : ''}`, bad: false }].slice(-Crew.CREW_RULES.newsMax);
    }
  }

  /** Beobachter: alle paar Minuten eine Zeile statt jeder einzelnen Buchung */
  function report(e, shop, t) {
    const r = shop.report, last = e.notes.get(shop.id);
    const cur = { t, since: r.since, made: { ...r.made }, sold: Object.fromEntries(Object.entries(r.sold).map(([i, s]) => [i, s.n])) };
    if (!last || last.since !== r.since) { e.notes.set(shop.id, cur); return; }
    if (t - last.t < NOTE_EVERY * 1000 / timeScale) return;
    const diff = k => goodsText(Object.fromEntries(Object.entries(cur[k]).map(([i, n]) => [i, n - (last[k][i] ?? 0)])));
    const made = diff('made'), sold = diff('sold');
    if (made || sold) note(`${e.name ?? 'Gast'}, ${nameOf(shop)} in ${portName(shop.port)}: ${[made && `hergestellt ${made}`, sold && `verkauft ${sold}`].filter(Boolean).join(', ')}`, shop.port);
    e.notes.set(shop.id, cur);
  }

  /** Buchen. Danach ist klar, ob der Stand im Speicher noch stimmt. */
  async function book(e, captain, fn) {
    try { return await fn(); } catch (err) {
      if (err.missing) throw playerError('Kapitäne auf eigenen Schiffen brauchen die Datenbank-Migration 9 (docs/supabase.md).');
      // Ob gebucht wurde, ist unklar, oder der Stand in der Datenbank ist neuer: beim nächsten Mal neu laden
      if (!err.player || /gerade geändert|schon eine Werkstatt|noch keine Werkstatt/.test(err.player)) e.broken = true;
      throw err;
    }
  }

  return {
    entries, loadAll,

    /** Jede Sekunde aufrufen */
    tick() {
      for (const e of entries.values()) if (!e.busy && !e.broken) run(e);
      // Laufende Werkstätten verbrauchen Rum und Zigarren der Insel (economy.js)
      const { ports } = eco();
      for (const id in ports) ports[id].shops = 0;
      for (const e of entries.values()) for (const s of e.all.shops) if (s.type && !s.halt && ports[s.port]) ports[s.port].shops++;
    },

    /** Gast ist weg: seine Werkstätten auch */
    remove: captain => entries.delete(captain),

    /** Kapitän läuft aus: Ab jetzt zählt der nächste Bericht */
    startReport(captain) {
      const e = entries.get(captain);
      if (e) for (const s of e.all.shops) s.report = WS.newReport(now());
    },

    /** Daten für das Hafenfenster. withReport: Bericht über die Abwesenheit zeigen. ship: { port, hull }, danach richten sich neue Tagesaufträge */
    async view(store, captain, { name, withReport = false, ship = null } = {}) {
      let e;
      try { e = await entry(store, captain, name); } catch (err) {
        return { shops: [], unavailable: err.player || 'Die Werkstätten sind gerade nicht erreichbar.', now: now(), timeScale };
      }
      if (!e.busy) {
        run(e);
        if (ship) lookAround(e, ship.port);
        if (ship && rollDaily(e.all, { now: now(), port: ship.port, hull: ship.hull, random })) e.dirty = true;
      }
      return {
        shops: e.all.shops.map(s => ({ ...s, report: undefined, portName: portName(s.port) })),
        buildGold: WS.buildCost(e.all), now: now(), timeScale, crew: e.all.crew,
        troops: e.all.troops,
        daily: e.all.daily && { list: e.all.daily.list, until: nextReset(now()) },
        news: withReport ? e.all.shops.filter(WS.hasNews).map(s => ({ id: s.id, type: s.type, portName: portName(s.port), halt: s.halt, recipe: s.recipe, ...s.report })) : [],
      };
    },

    /** Städte, in denen gerade ein Verwalter des Spielers arbeitet: [{ port, name }] */
    townsOf: captain => { const e = entries.get(captain); return e && !e.broken ? Crew.townsOf(e.all, now()) : []; },

    /** Jemand hat für diesen Spieler die Preise eines Hafens gesehen. by: siehe SOURCES in src/trade/book.js */
    learn(captain, port, by) {
      const e = entries.get(captain);
      if (!e || e.broken) return;
      e.heard.push({ port, goods: sheetOf(eco(), port), at: now(), by });       // eingetragen wird, sobald niemand mehr bucht
    },
    /** Preistafel mit allem, was der Spieler weiß. live: Häfen, deren Preise von jetzt sind */
    board(captain, here) {
      const e = entries.get(captain);
      if (!e) return {};
      const board = boardOf(e.all.book);
      for (const port of livePorts(e.all, here)) if (board[port]) board[port].live = true;
      return board;
    },

    /** Verborgener Ort entdeckt oder besucht (discoveries.mjs), eingetragen wird wie bei learn */
    placeFound(captain, id, rec) { entries.get(captain)?.spots.push({ id, rec: { ...rec } }); },
    /** Orte, die dieser Kapitän kennt, als Kopie für seine Fahrt */
    placesOf(captain) {
      const e = entries.get(captain);
      return e ? { ...structuredClone(e.all.places), ...Object.fromEntries(e.spots.map(s => [s.id, { ...s.rec }])) } : {};
    },

    /** Mannschaft des Spielers für die Anzeige */
    crewOf: captain => entries.get(captain)?.all.crew ?? null,

    /**
     * Änderung ohne Zutun des Spielers buchen (z. B. ein gesunkenes Schiff).
     * fn(all) ändert den Entwurf und gibt { gold, ships } für store.crewApply zurück.
     */
    commit(captain, fn) {
      const e = entries.get(captain);
      return locked(e, async () => {
        const all = structuredClone(e.all), p = fn(all);
        const res = await book(e, captain, () => e.store.crewApply(captain, { version: e.version, data: all, gold: p.gold ?? 0, ...p.ships }));
        e.all = all; e.version = res.workshop.version; e.dirty = false;
        return res;
      });
    },

    /** Aktion eines Spielers. port: Hafen, in dem sein Schiff liegt. remote: Stadt, in der ihn sein Verwalter vertritt */
    async action(store, captain, req, { port, name, remote = false }) {
      const e = await entry(store, captain, name);
      return locked(e, async () => {
        run(e);
        if (req.action === 'ws_seen') {
          for (const s of e.all.shops) s.report = WS.newReport(now());
          e.dirty = true;
          return {};
        }
        if (req.action === 'troop_seen') { e.all.troops.news = []; e.dirty = true; return {}; }
        const { profile } = await store.portState(captain);
        const all = structuredClone(e.all);
        const planner = req.action.startsWith('crew_') ? planCrew : req.action.startsWith('daily_') ? planDaily : req.action.startsWith('troop_') ? planTroops : req.action.startsWith('book_') ? planBook : plan;
        const p = planner(all, req, { profile, port, now: now(), timeScale, remote, eco: eco(), live: livePorts(e.all, portOf(captain)) });
        const at = p.port ?? port, stock = eco().ports[at].stock, bought = Object.entries(p.buy ?? {});
        for (const [item, n] of bought) stock[item] -= n;                    // sofort reservieren
        let res;
        try {
          res = await book(e, captain, () => (p.ships
            ? store.crewApply(captain, { version: e.version, data: all, gold: p.gold ?? 0, message: p.message, ...p.ships })
            : store.workshopApply(captain, { version: e.version, port: at, data: all, gold: p.gold ?? 0, take: p.take, give: p.give, message: p.message, remote: remote || at !== port })));
        } catch (err) {
          for (const [item, n] of bought) stock[item] += n;
          throw err;
        }
        e.all = all; e.version = res.workshop.version; e.dirty = false;
        try { await p.after?.(captain, store); } catch (err) { log(`Nacharbeit zu ${req.action} fehlgeschlagen: ${err.message}`); }
        const { workshop, ...rest } = res;
        return rest;
      });
    },

    /** Zwischenstand aller laufenden Werkstätten sichern */
    async save() {
      // Unklarer Stand nach einem Datenbankfehler: neu laden, auch wenn der Besitzer nicht da ist
      for (const [owner, e] of [...entries]) {
        if (!e.broken || e.busy) continue;
        try { await entry(e.store, owner, e.name); } catch (err) { log(`Werkstatt nicht neu geladen: ${err.message}`); }
      }
      const byStore = new Map();
      for (const [owner, e] of entries) {
        if (!e.dirty || e.busy || e.broken || !e.store.workshopsSave) continue;
        if (!byStore.has(e.store)) byStore.set(e.store, []);
        byStore.get(e.store).push([owner, e]);
      }
      for (const [store, list] of byStore) {
        let open;
        const gate = new Promise(ok => { open = ok; });
        const locks = list.map(([, e]) => locked(e, () => gate));
        try {
          const saved = new Map((await store.workshopsSave(list.map(([owner, e]) => ({ owner, version: e.version, data: e.all })))).map(r => [r.owner, r.version]));
          for (const [owner, e] of list) {
            if (saved.has(owner)) { e.version = saved.get(owner); e.dirty = false; }
            else if (e.version) e.broken = true;                            // jemand anderes hat gespeichert
          }
        } catch (err) {
          log(`Werkstätten nicht gespeichert: ${err.message}`);
        } finally {
          open();
          await Promise.all(locks);
        }
      }
    },

    /** Für den Beobachter: alle Werkstätten mit Besitzer und Zustand */
    overview: () => [...entries.values()].flatMap(e => e.all.shops.map(s => ({
      port: s.port, owner: e.name ?? 'Gast', type: nameOf(s), recipe: s.recipe, halt: s.halt && WS.HALT[s.halt], cash: s.cash,
      store: s.store, levels: Object.values(s.levels).reduce((a, n) => a + n, 0),
    }))),
  };
}
