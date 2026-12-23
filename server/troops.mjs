// =====================================================================
// ARMEE auf dem Server: Kaserne im Hafen, Verluste auf See, Landungen und
// Prisen. Regeln: src/army/troops.js, Zahlen: src/config/truppen.js.
//
// Der Browser schickt { type: 'port', action: 'troop_...', ... }:
//   troop_build { max }              Kaserne im aktuellen Hafen bauen oder ausbauen
//   troop_train { tier, qty, max }   ausbilden (max: höchstens so viel will der Spieler zahlen)
//   troop_load  { ship, tier, qty }  qty > 0: aus dem Lager an Bord, qty < 0: zurück ins Lager
//   troop_move  {}                   Heimathafen hierher verlegen
//   troop_refit { id, max }          geentertes Schiff herrichten, danach gehört es zur Flotte
//   troop_scrap { id }               geentertes Schiff zerlegen, Bauteile kommen ins Hafenlager
//   troop_seen  {}                   Neuigkeiten gelesen
// Die Kaserne lässt sich aus jedem Hafen führen. Bezahlt wird mit Ware aus dem
// Hafenlager des Heimathafens, der Rest kommt mit Aufschlag vom Markt dort.
//
// Auf See schickt er { type: 'troops' }: Entern, Landen oder Abholen, was gerade
// möglich ist, entscheidet server/boarding.mjs. Gespeichert wird die Armee mit
// den Werkstätten (workshops.mjs).
// =====================================================================

import { randomUUID } from 'node:crypto';
import * as Army from '../src/army/troops.js';
import { TROOPS, ARMY_RULES, NESTS, PRIZE } from '../src/config/truppen.js';
import { PIRATE_TYPES, TRADER_TYPES } from './npc.mjs';
import { SHIP_TYPES, SHIP_RULES } from '../src/config/schiffe.js';
import * as Eco from '../src/world/economy.js';
import { MAP, islandById, coveById } from '../src/world/map.js';
import { playerError } from './accounts.mjs';

const RETRY = 30000;             // ms bis zum nächsten Versuch, eine Prise zu buchen
const portName = id => islandById(id)?.name ?? id;
const goodsText = items => Object.entries(items).filter(([, n]) => n > 0).map(([i, n]) => `${n} ${Eco.GOODS[i]?.name ?? i}`).join(', ');
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/** Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeTroopRequest(msg) {
  const a = msg?.action, max = int(msg?.max, 1, 1e6), limit = max ? { max } : {};
  if (a === 'troop_move' || a === 'troop_seen') return { action: a, args: {} };
  if (a === 'troop_refit' || a === 'troop_scrap') return typeof msg.id === 'string' && msg.id.length <= 64 ? { action: a, args: { id: msg.id, ...limit } } : null;
  if (a === 'troop_build') return { action: a, args: limit };
  const tier = int(msg?.tier, 1, Army.TIERS.length);
  if (!tier) return null;
  if (a === 'troop_train') { const qty = int(msg.qty, 1, 1000); return qty ? { action: a, args: { tier, qty, ...limit } } : null; }
  if (a === 'troop_load') {
    const qty = int(msg.qty, -1000, 1000);
    return qty && typeof msg.ship === 'string' && msg.ship.length <= 64 ? { action: a, args: { ship: msg.ship, tier, qty } } : null;
  }
  return null;
}

/** Bevölkerung und Versorgung einer Insel, davon hängen die Rekruten ab */
export const islandOf = (eco, port) => ({ pop: eco.ports[port].pop, food: eco.ports[port].foodSat });

/**
 * Aktion auf dem Entwurf `all` ausführen.
 * Rückgabe: { port, gold, take, buy, message, after(captain, store) } für workshops.mjs.
 *   port: hier wird gebucht. buy: Ware, die der Markt dort dazugibt. after: sobald gebucht ist
 */
export function planTroops(all, { action, args }, { profile, port, now, timeScale, eco, remote = false }) {
  const t = all.troops, home = t.home ?? port;
  const check = r => { if (r?.error) throw playerError(r.error); return r; };
  const have = item => (profile.items ?? []).filter(i => i.type === item && i.port === home).reduce((a, i) => a + i.quantity, 0);
  const pay = q => {
    if (Object.keys(q.missing).length) throw playerError(`In ${portName(home)} fehlt gerade: ${goodsText(q.missing)}. Bring es ins Hafenlager oder warte auf Nachschub.`);
    if (args.max && q.gold > args.max) throw playerError(`Der Markt ist gerade teurer geworden: Es kostet jetzt ${q.gold} Gold.`);
    return { port: home, gold: q.gold, take: { store: q.own }, buy: q.buy };
  };
  const row = item => Eco.marketRow(eco, home, item);

  if (action === 'troop_refit' || action === 'troop_scrap') return planWreck(t, action, args, { profile, port, eco, remote });
  if (action === 'troop_build') {
    const q = Army.barracksQuote(t.level, have, row), r = check(Army.raise(t, port, now, islandOf(eco, home), timeScale));
    return { ...pay(q), message: r.built ? `Deine Kaserne steht in ${portName(home)}. Hier ist ab jetzt dein Heimathafen.` : `Der Ausbau auf Stufe ${t.build.to} hat begonnen.`,
      ...(r.built ? { after: (captain, store) => store.setHome?.(captain, home) } : {}) };
  }
  if (action === 'troop_train') {
    check(Army.train(t, args.tier, args.qty, now, timeScale));
    return { ...pay(Army.trainQuote(args.tier, args.qty, have, row)), message: `${args.qty} Rekruten beginnen ihre Ausbildung: ${TROOPS[args.tier].name}.`,
      after() { const p = eco.ports[home]; p.pop = Math.max(Eco.ISLAND_ECONOMY[home].popMin, p.pop - args.qty); } };
  }
  if (action === 'troop_move') {
    const r = check(Army.move(t, port, now, timeScale));
    return { gold: r.gold, message: `Der Umzug nach ${portName(port)} läuft. Etwa ${ARMY_RULES.move.hours} Stunden bleibt die Kaserne geschlossen.`, after: (captain, store) => store.setHome?.(captain, port) };
  }
  if (action === 'troop_load') {
    if (!t.level) throw playerError('Du hast noch keine Kaserne.');
    if (Army.isClosed(t, now)) throw playerError('Die Kaserne zieht gerade um.');
    const ship = profile.ships.find(s => s.id === args.ship);
    if (!ship || ship.captain || ship.status !== 'im_hafen') throw playerError('Dieses Schiff ist nicht frei.');
    if (ship.port !== t.home) throw playerError(`Truppen gehen nur in ${portName(t.home)} an und von Bord, dort steht deine Kaserne.`);
    const { n } = check(Army.load(t, ship, args.tier, args.qty));
    return { message: `${n} ${TROOPS[args.tier].name} ${args.qty > 0 ? `an Bord der ${ship.name}` : 'zurück im Truppenlager'}.` };
  }
  throw playerError('Unbekannte Aktion.');
}

/** Eigenname eines geenterten Schiffs: „Piratenbrigg Schwarze Witwe“ heißt in der Werft nur „Schwarze Witwe“ */
const LABELS = [...Object.values(PIRATE_TYPES), ...Object.values(TRADER_TYPES)].map(t => t.label).concat(Object.values(SHIP_TYPES).map(t => t.name));
export function properName(name) {
  const label = LABELS.find(l => name.startsWith(`${l} `));
  return (label ? name.slice(label.length + 1) : name).replace(/ \([^)]*\)$/, '') || name;
}

/** Geentertes Schiff in der Werft: herrichten oder zerlegen. Beides geht nur dort, wo es liegt. */
function planWreck(t, action, { id, max }, { profile, port, eco, remote }) {
  const w = t.wrecks.find(o => o.id === id);
  if (!w || w.paid) throw playerError('Dieses Schiff liegt nicht mehr in der Werft.');
  if (w.port !== port || remote) throw playerError(`Die ${w.name} liegt in ${portName(w.port)}. Segle dorthin.`);
  if (action === 'troop_scrap') {
    const goods = Army.scrapGoods(w.type);
    t.wrecks = t.wrecks.filter(o => o !== w);
    return { give: { store: goods }, message: `Die ${w.name} ist zerlegt. Im Hafenlager liegen jetzt ${goodsText(goods)} mehr.` };
  }
  if (profile.ships.length + t.wrecks.filter(o => o.paid).length >= SHIP_RULES.maxShips) throw playerError(`Mehr als ${SHIP_RULES.maxShips} Schiffe kannst du nicht haben.`);
  const count = (item, here) => (profile.items ?? []).filter(i => i.type === item && here(i)).reduce((a, i) => a + i.quantity, 0);
  const store = item => count(item, i => i.port === port), hold = item => count(item, i => i.ship && i.ship === profile.activeShip);
  const q = Army.refitQuote(w.type, item => store(item) + hold(item), item => Eco.marketRow(eco, port, item));
  if (Object.keys(q.missing).length) throw playerError(`In ${portName(port)} fehlt gerade: ${goodsText(q.missing)}. Bring es selbst mit oder warte auf Nachschub.`);
  if (max && q.gold > max) throw playerError(`Der Markt ist gerade teurer geworden: Es kostet jetzt ${q.gold} Gold.`);
  if (profile.gold < q.gold) throw playerError(`Das Herrichten kostet ${q.gold} Gold, du hast nur ${profile.gold}.`);
  const take = { store: {}, hold: {} };
  for (const [item, n] of Object.entries(q.own)) {
    const k = Math.min(n, store(item));
    if (k) take.store[item] = k;
    if (n > k) take.hold[item] = n - k;
  }
  w.paid = true;                                  // den Rest erledigt createTroops, auch nach einem Neustart
  return { gold: q.gold, take, buy: q.buy, message: `Die Werft macht die ${w.name} seetüchtig.` };
}

/**
 * Armee aller Spieler auf See und an Land.
 * workshops: createWorkshops. guarded(captain, punkt): Sichert ein Schiff des Spielers diese Stelle?
 * onRaid(insel, gewonnen): Landung entschieden.
 * tell(captain, { text, bad, title?, profile? }): Nachricht an den Browser
 */
export function createTroops({ workshops, guarded = () => false, onRaid = () => {}, tell = () => {}, note = () => {}, log = () => {}, now = Date.now, timeScale = 1, random = Math.random }) {
  const queue = new Map();         // Kapitän -> Änderungen, die warten, solange die Datenbank schreibt
  const fitting = new Map();       // bezahltes Wrack -> Zeit, ab der es neu versucht werden darf
  const prizes = [];               // angekommene Prisen, bis sie gebucht sind

  const entryOf = captain => { const e = workshops.entries.get(captain); return e && !e.busy && !e.broken ? e : null; };
  function flush() {
    for (const [captain, list] of queue) {
      if (!workshops.entries.has(captain)) { queue.delete(captain); continue; }
      const e = entryOf(captain);
      if (!e) continue;
      queue.delete(captain);
      for (const fn of list) { fn(e.all.troops, e); e.dirty = true; }
    }
  }
  const later = (captain, fn) => { queue.set(captain, [...(queue.get(captain) ?? []), fn]); flush(); };

  function news(captain, text, { bad = false, title, profile } = {}) {
    later(captain, t => { t.news = [...t.news, { text, bad }].slice(-ARMY_RULES.newsMax); });
    tell(captain, { text, bad, title, profile });
  }

  /** Bezahlte Prise wird ein Schiff der Flotte. Klappt das nicht, kauft die Werft sie zum üblichen Preis. */
  async function commission(captain, e, w) {
    fitting.set(w.id, now() + RETRY);
    try {
      const t = SHIP_TYPES[w.type], gold = Math.round(t.price * SHIP_RULES.resale);
      const { profile, kept } = await e.store.prizeShip(captain, { key: w.id, type: w.type, name: w.name, port: w.port,
        cond: { hull: 100, rig: 100, crew: Math.floor(t.crewMax * PRIZE.crew) }, goods: {}, gold });
      fitting.set(w.id, Infinity);
      later(captain, a => { a.wrecks = a.wrecks.filter(o => o.id !== w.id); });
      news(captain, kept ? `Die ${w.name} ist seetüchtig und gehört zu deiner Flotte. Sie liegt in ${portName(w.port)} und braucht noch Matrosen.`
        : `Die ${w.name} konnte nicht in deine Flotte aufgenommen werden. Die Werft kauft sie dir für ${gold} Gold ab.`, { title: 'Neues Schiff', bad: !kept, profile });
    } catch (err) { log(`Prise ${w.name} nicht übernommen, neuer Versuch folgt: ${err.message}`); }
  }

  async function bookPrize(p) {
    p.at = now() + RETRY;
    p.busy = true;
    try {
      const { type, name, port } = p.data;
      p.wreck ??= !!type && !(workshops.entries.get(p.captain)?.all.troops.wrecks.length >= PRIZE.wrecks);
      const goodsIn = { ...p.data.goods };
      if (type && !p.wreck) for (const [i, n] of Object.entries(Army.scrapGoods(type))) goodsIn[i] = (goodsIn[i] ?? 0) + n;
      const { profile, gold } = await p.store.prizeShip(p.captain, { ...p.data, type: null, cond: { hull: 0, rig: 0, crew: 0 }, goods: goodsIn });
      prizes.splice(prizes.indexOf(p), 1);
      if (p.wreck) later(p.captain, t => { t.wrecks.push({ id: randomUUID(), type, name: properName(name), port, paid: false }); });
      const goods = goodsText(goodsIn), where = portName(port);
      const what = p.wreck ? `Die ${name} liegt schwer beschädigt in ${where}. In der Werft kannst du sie herrichten oder zerlegen.`
        : type ? `Die ${name} wurde in ${where} zerlegt, du hast schon ${PRIZE.wrecks} Prisen liegen.` : gold ? `${where} zahlt ${gold} Gold für die ${name}.` : `Die ${name} hat ${where} erreicht.`;
      news(p.captain, `${what}${goods ? ` Im Hafenlager liegen jetzt ${goods}.` : ''}`, { title: 'Prise eingebracht', profile });
      note(`${p.owner} bringt eine Prise nach ${where}: ${p.data.name}${goods ? ` mit ${goods}` : ''}`, p.data.port);
    } catch (err) {
      log(`Prise ${p.data.name} nicht gebucht, neuer Versuch folgt: ${err.message}`);
    } finally { p.busy = false; }
  }

  return {
    news,
    /** Truppen an Bord beim Auslaufen */
    aboard: (captain, ship) => ({ ...(workshops.entries.get(captain)?.all.troops.aboard[ship] ?? {}) }),
    /** Truppen an Bord haben sich auf See geändert */
    changed(captain, ship, men) {
      later(captain, t => { if (Army.sizeOf(men)) t.aboard[ship] = { ...men }; else delete t.aboard[ship]; });
    },
    /** Schiff versenkt: Die Truppen an Bord sind verloren */
    lost(captain, ship) {
      later(captain, t => { delete t.aboard[ship]; });
    },
    known: captain => workshops.entries.has(captain),
    raidOf: captain => workshops.entries.get(captain)?.all.troops.raid ?? null,
    /** Inseln, auf denen gerade gekämpft wird oder jemand wartet */
    islets: () => new Set([...workshops.entries.values()].map(e => e.all.troops.raid?.islet).filter(Boolean)),

    /** Truppen gehen an Land. Rückgabe: true, wenn es geklappt hat */
    land(captain, ship, nest, men) {
      const e = entryOf(captain);
      if (!e || e.all.troops.raid) return false;
      Army.startRaid(e.all.troops, nest, men, now(), timeScale);
      delete e.all.troops.aboard[ship];
      e.dirty = true;
      note(`${e.name ?? 'Gast'} landet mit ${Army.menText(men)} auf ${coveById(nest.islet).name}`);
      return true;
    },
    /** Truppen und Beute zurück an Bord. room: { men, goods }. Rückgabe: { men, goods, gold } oder null */
    pickUp(captain, room) {
      const e = entryOf(captain), r = e?.all.troops.raid;
      if (!r || r.state === 'kampf') return null;
      const got = { men: {}, goods: {}, gold: r.gold };
      for (const t of [...Army.TIERS].reverse()) {
        const n = Math.min(r.men[t] ?? 0, room.men);
        if (n) { got.men[t] = n; r.men[t] -= n; room.men -= n; }
      }
      for (const [i, n] of Object.entries(r.goods).sort((a, b) => Eco.GOODS[b[0]].base - Eco.GOODS[a[0]].base)) {
        const k = Math.min(n, Math.max(0, room.goods));
        if (k) { got.goods[i] = k; r.goods[i] -= k; room.goods -= k; }
      }
      r.gold = 0;
      if (!Army.sizeOf(r.men) && !Object.values(r.goods).some(n => n > 0)) e.all.troops.raid = null;
      e.dirty = true;
      return got;
    },

    /** Prise im Hafen (boarding.mjs). data: siehe store.prizeShip in accounts.mjs */
    prize(captain, store, data) { prizes.push({ captain, store, data, at: 0, busy: false, owner: workshops.entries.get(captain)?.name ?? 'Gast' }); },

    /** Einmal pro Sekunde */
    tick() {
      flush();
      for (const [captain, e] of workshops.entries) {
        const r = e.all.troops.raid;
        if (r?.state !== 'kampf' || e.busy || e.broken) continue;
        const isl = coveById(r.islet), over = Army.advanceRaid(e.all.troops, now(), guarded(captain, isl.landing), random);
        if (!over) continue;
        e.dirty = true;
        onRaid(r.islet, r.state === 'sieg');
        const left = Army.menText(r.men) || 'Niemand', fell = r.fell ? ` ${r.fell} ${r.fell === 1 ? 'ist' : 'sind'} gefallen.` : ' Niemand ist gefallen.';
        if (r.state === 'niederlage' && !Army.sizeOf(r.men)) e.all.troops.raid = null;
        news(captain, r.state === 'sieg' ? `${NESTS.levels[r.level].name} auf ${isl.name} erobert!${fell} ${left} warten mit der Beute am Strand. Hol sie ab.`
          : `Der Angriff auf ${isl.name} ist gescheitert.${fell}${e.all.troops.raid ? ` ${left} warten am Strand auf dich.` : ''}`, { bad: r.state !== 'sieg', title: r.state === 'sieg' ? r.islet === MAP.fort.id ? 'Festung erobert!' : 'Nest erobert!' : 'Landung gescheitert' });
        note(`Landung von ${e.name ?? 'Gast'} auf ${isl.name}: ${r.state}`);
      }
      for (const [captain, e] of workshops.entries) {
        for (const w of e.busy || e.broken ? [] : e.all.troops.wrecks) if (w.paid && (fitting.get(w.id) ?? 0) <= now()) commission(captain, e, w);
      }
      for (const p of [...prizes]) if (!p.busy && p.at <= now()) bookPrize(p);
      for (let i = prizes.length - 1; i >= 0; i--) if (!workshops.entries.has(prizes[i].captain) && !prizes[i].busy) prizes.splice(i, 1);
    },
  };
}

