// =====================================================================
// WERKSTÄTTEN: Regeln für die eigenen Werkstätten eines Spielers.
//
// Reine Logik ohne DOM, Netzwerk oder Datenbank. Der Server entscheidet
// damit, was erlaubt ist, und lässt die Produktion laufen. Der Browser
// rechnet damit nur Vorschauen. Zahlen: src/config/wirtschaft.js.
//
// Alle Werkstätten eines Spielers liegen in einem Objekt:
//   { v: 4, nextId, shops: [Werkstatt, ...], crew: Angestellte (src/crew/crew.js),
//     daily: Tagesaufträge (src/pve/daily.js), troops: Armee (src/army/troops.js) }
// Eine Werkstatt:
//   id, port
//   type      Schlüssel aus WORKSHOP_TYPES (null: alte Werkstatt, Handwerk noch nicht gewählt)
//   levels    fertige Stufen der Grundlinien { tempo: 2, lager: 1 }, fehlende = 0
//   perks     gewählte Wege { tempo3: 'a' }: Linie und Stufe -> 'a' oder 'b', endgültig
//   xp        Fachlinien { zuschnitt: Arbeitssekunden }, siehe craftLevel
//   upgrade   laufender Ausbau { line, to, started, until } (Uhrzeit des Servers in ms) oder null
//   recipe    Ware, die in Schleife hergestellt wird, oder null
//   target    Stopp, sobald so viele Stück im Lager liegen, oder null
//   second    zweiter Auftrag { recipe, target } für die Zeit, in der der erste steht, oder null
//   batch     laufender Durchgang { item, out, left, total } (Arbeitssekunden) oder null
//   cash      Kasse des Verwalters: Budget für Löhne und Einkäufe, Erlöse kommen hinein
//   input     Rohstofflager { ware: Menge }
//   store     fertige Ware  { ware: Menge }
//   buy/sell  Regeln des Verwalters { ware: Preisgrenze pro Stück }
//   extra     angesparte Mehrausbeute (0 bis 1 Stück), siehe batchOf
//   rest      weitere angesparte Bruchteile: { lohn, meister, 'in:holz' }
//   halt      warum die Produktion steht (Schlüssel aus HALT) oder null
//   report    was seit der letzten Kenntnisnahme passiert ist
//   staff     wer hier gerade arbeitet: { by: 'manager', boost } | { by: 'self' } (der Spieler,
//             ohne Lohn, aber auch ohne Einkauf und Verkauf) | { by: null } (niemand, sie steht).
//             Setzt der Server vor jedem Takt (crew.js, staffShops), gespeichert wird es nicht.
//             Fehlt es, gilt ein Verwalter ohne Boni.
//   mood      Stimmung der Insel (-1 bis 1), macht die Arbeit schneller oder langsamer (economy.js,
//             moodSpeed). Setzt der Server vor jedem Takt. Fehlt sie, gilt normales Tempo.
//
// Der Verwalter handelt mit dem Markt der Insel über ein kleines
// Schnittstellen-Objekt, damit die Regeln ohne Server testbar bleiben:
//   market = { quoteBuy(item, n) -> Gold oder null, buy(item, n),
//              quoteSell(item, n) -> Gold, sell(item, n) }
// =====================================================================

import { GOODS, RECIPES, WORKSHOP, WORKSHOP_TYPES } from '../config/wirtschaft.js';
import { BONUS_CAPS } from '../config/mannschaft.js';
import { emptyCrew, restoreCrew, crewForOldShops } from '../crew/crew.js';
import { unitPrice, buyTotal, sellTotal } from '../port/rules.js';
import { moodSpeed } from '../world/economy.js';
import { restoreDaily } from '../pve/daily.js';
import { emptyTroops, restoreTroops } from '../army/troops.js';
import { emptyBook, restoreBook } from '../trade/book.js';
import { restoreDepots } from '../port/depot.js';
import { restorePlaces } from '../pve/places.js';

export { RECIPES, WORKSHOP, WORKSHOP_TYPES };
export const LINES = WORKSHOP.lines;
export const MAX_LEVEL = WORKSHOP.levelMinutes.length;
export const PERK_LEVELS = [3, 5];
const LINE_IDS = Object.keys(WORKSHOP.lines);
export const MAX_SHOPS = WORKSHOP.buildGold.length;
export const LIMITS = { target: 2000, price: 9999, cash: 100000 };

/** Warum die Produktion steht */
export const HALT = {
  rezept: 'Kein Rezept gewählt',
  ziel: 'Ziel erreicht',
  voll: 'Lager für fertige Ware ist voll',
  verwalter: 'Kein Verwalter, und du bist nicht im Hafen',
  leer: 'Rohstoffe fehlen. Bring welche ins Lager oder setz einen Verwalter ein',
  rohstoffe: 'Rohstoffe fehlen, und der Verwalter darf sie nicht nachkaufen',
  preis: 'Rohstoffe sind teurer als deine Preisgrenze',
  markt: 'Der Markt hat zu wenig Rohstoffe',
  platz: 'Das Rohstofflager ist mit anderen Rohstoffen voll',
  budget: 'Die Kasse reicht nicht für Rohstoffe und Lohn',
};

const sum = obj => Object.values(obj).reduce((a, n) => a + n, 0);
const err = text => ({ error: text });
const put = (obj, item, n) => { obj[item] = (obj[item] || 0) + n; };
const pull = (obj, item, n) => { obj[item] -= n; if (obj[item] <= 0) delete obj[item]; };

// ------------------------------------------------------------ Anlegen und Laden

export const newReport = now => ({ since: now, made: {}, bought: {}, sold: {}, wages: 0, masters: { n: 0, gold: 0 } });
export const emptyWorkshops = () => ({ v: 4, nextId: 1, shops: [], crew: emptyCrew(), daily: null, troops: emptyTroops(), book: emptyBook(), places: {}, depots: {} });

export function createShop(id, port, type, now = 0) {
  return {
    id, port, type, levels: {}, perks: {}, xp: {}, upgrade: null,
    recipe: null, target: null, second: null, batch: null, cash: 0, input: {}, store: {}, buy: {}, sell: {}, extra: 0, rest: {},
    halt: 'rezept', report: newReport(now),
  };
}

const whole = (n, lo, hi) => (Number.isInteger(n) && n >= lo && n <= hi ? n : null);
const goodsOnly = obj => Object.fromEntries(Object.entries(obj ?? {}).filter(([i, n]) => Object.hasOwn(GOODS, i) && Number.isInteger(n) && n > 0));
const tradesOnly = obj => Object.fromEntries(Object.entries(obj ?? {})
  .filter(([i, t]) => Object.hasOwn(GOODS, i) && t?.n > 0 && Number.isFinite(t.gold)).map(([i, t]) => [i, { n: t.n, gold: t.gold }]));
/** Preisgrenze auf 0,1 Gold genau, oder null */
export const cleanPrice = p => (Number.isFinite(p) && p >= 0.1 && p <= LIMITS.price ? Math.round(p * 10) / 10 : null);
const pricesOnly = obj => Object.fromEntries(Object.entries(obj ?? {}).filter(([i, p]) => Object.hasOwn(GOODS, i) && cleanPrice(p) != null).map(([i, p]) => [i, cleanPrice(p)]));

const isPerk = (key, pick) => PERK_LEVELS.some(k => LINE_IDS.some(l => key === l + k)) && (pick === 'a' || pick === 'b');

function restoreShop(d, id, now) {
  const type = Object.hasOwn(WORKSHOP_TYPES, d.type ?? '') ? d.type : null;
  const s = createShop(id, d.port, type, now);
  const old = Array.isArray(d.nodes);
  if (old) d = { ...d, ...fromNodes(d) };
  for (const l of LINE_IDS) { const n = whole(d.levels?.[l], 1, MAX_LEVEL); if (n) s.levels[l] = n; }
  for (const [k, pick] of Object.entries(d.perks ?? {})) if (isPerk(k, pick) && levelOf(s, k.slice(0, -1)) >= Number(k.slice(-1))) s.perks[k] = pick;
  for (const c of Object.keys(WORKSHOP_TYPES[type]?.crafts ?? {})) if (d.xp?.[c] > 0 && Number.isFinite(d.xp[c])) s.xp[c] = d.xp[c];
  const u = d.upgrade;
  if (u && Object.hasOwn(LINES, u.line ?? '') && whole(u.to, levelOf(s, u.line) + 1, MAX_LEVEL) && Number.isFinite(u.until)) {
    s.upgrade = { line: u.line, to: u.to, started: Number(u.started) || u.until, until: u.until };
    if (u.old) s.upgrade.old = true;
  }
  s.store = goodsOnly(d.store);
  if (old) keepRecipes(s);
  return s;
}

/**
 * Früherer Forschungsbaum (t1-t4 Werkzeug, h1-h3 Handwerk, l1-l4 Lager): Jeder
 * Ausbau wird zu Stufen, ein fertiger Zweig zu einer fertigen Linie. Die Wege
 * auf Stufe 3 und 5 darf der Spieler danach noch frei wählen.
 */
const OLD_NODES = { t: ['tempo', [1, 2, 3, 5]], h: ['ausbeute', [1, 3, 5]], l: ['lager', [1, 2, 3, 5]] };
const oldLevel = node => { const [line, to] = OLD_NODES[node?.[0]] ?? [], n = to?.[Number(node.slice(1)) - 1]; return n ? { line, to: n } : null; };
function fromNodes(d) {
  const levels = {};
  for (const x of d.nodes) {
    const n = typeof x === 'string' ? oldLevel(x) : null;
    if (n) levels[n.line] = Math.max(levels[n.line] ?? 0, n.to);
  }
  const u = d.upgrade, n = typeof u?.node === 'string' ? oldLevel(u.node) : null;
  return { levels, perks: {}, xp: {}, upgrade: n ? { ...n, started: u.started, until: u.until, old: true } : null };
}

/** Der alte Zweig Handwerk schaltete Rezepte frei, heute tun das die Fachlinien: Was freigeschaltet war, bleibt es. Waffen gab es damals noch nicht. */
function keepRecipes(shop) {
  for (const [item, [craft, level]] of Object.entries(WORKSHOP_TYPES[shop.type]?.needs ?? {})) {
    if (levelOf(shop, 'ausbeute') >= (item === 'kanone' || item === 'waffen' ? 3 : 1)) shop.xp[craft] = Math.max(shop.xp[craft] ?? 0, craftWork(level));
  }
}

/** Alte Werkstatt: Handwerk einmalig wählen */
export function chooseType(shop, type) {
  shop.type = type;
  keepRecipes(shop);
}

/** Noch älteres Format mit Stufen je Zweig: Jede Stufe über 1 war ein Ausbau */
const OLD_BRANCH = { werkbank: 't', handwerk: 'h', lager: 'l' };
function oldNodes(d) {
  const nodes = [];
  for (const [branch, col] of Object.entries(OLD_BRANCH)) {
    for (let k = 1; k < (d.levels?.[branch] ?? 1); k++) nodes.push(col + k);
  }
  const u = d.upgrade, col = OLD_BRANCH[u?.branch];
  return { nodes, upgrade: col ? { node: col + ((d.levels?.[u.branch] ?? 1)), until: u.until } : null };
}

/**
 * Werkstätten aus gespeicherten Daten, Unsinn wird verworfen. Das alte Format
 * (eine Werkstatt für alles, { port, levels, jobs, store }) wird übernommen:
 * Ausbauten und Ware bleiben, laufende Aufträge gelten als fertig, und
 * der Spieler wählt sein Handwerk einmal kostenlos.
 */
export function restoreWorkshops(data, now = 0) {
  const all = emptyWorkshops();
  if (!data || typeof data !== 'object') return all;
  if (!Array.isArray(data.shops)) {
    if (typeof data.port !== 'string') return all;
    const s = restoreShop({ ...data, ...oldNodes(data) }, all.nextId++, now);
    for (const j of Array.isArray(data.jobs) ? data.jobs : []) {
      if (Object.hasOwn(RECIPES, j?.item ?? '') && Number.isInteger(j.qty) && j.qty > 0) put(s.store, j.item, j.qty);
    }
    all.shops.push(s);
    all.crew = crewForOldShops(all.shops, () => 0, now);
    return all;
  }
  for (const d of data.shops) {
    if (!d || typeof d.port !== 'string' || !whole(d.id, 1, 1e9)) continue;
    const s = restoreShop(d, d.id, now);
    if (canMake(s, d.recipe)) s.recipe = d.recipe;
    s.target = whole(d.target, 1, LIMITS.target);
    if (effects(s).second && canMake(s, d.second?.recipe)) s.second = { recipe: d.second.recipe, target: whole(d.second.target, 1, LIMITS.target) };
    const b = d.batch;
    if (b && Object.hasOwn(RECIPES, b.item ?? '') && b.out > 0 && b.left >= 0 && b.total > 0) s.batch = { item: b.item, out: b.out, left: b.left, total: b.total };
    s.cash = Math.max(0, Math.floor(Number(d.cash) || 0));
    s.input = goodsOnly(d.input);
    s.buy = pricesOnly(d.buy); s.sell = pricesOnly(d.sell);
    s.extra = d.extra > 0 && d.extra < 1 ? d.extra : 0;
    for (const [k, n] of Object.entries(d.rest ?? {})) if ((k === 'lohn' || k === 'meister' || Object.hasOwn(GOODS, k.replace(/^in:/, ''))) && n > 0 && n < 1) s.rest[k] = n;
    s.halt = Object.hasOwn(HALT, d.halt ?? '') ? d.halt : null;
    if (d.report) s.report = { since: Number(d.report.since) || now, made: goodsOnly(d.report.made), bought: tradesOnly(d.report.bought), sold: tradesOnly(d.report.sold), wages: Number(d.report.wages) || 0,
      masters: { n: whole(d.report.masters?.n, 0, 1e9) ?? 0, gold: whole(d.report.masters?.gold, 0, 1e12) ?? 0 } };
    all.shops.push(s);
  }
  all.daily = restoreDaily(data.daily);
  all.troops = restoreTroops(data.troops);
  all.book = restoreBook(data.book);
  all.depots = restoreDepots(data.depots);
  all.places = restorePlaces(data.places);
  all.nextId = Math.max(1, Number(data.nextId) | 0, ...all.shops.map(s => s.id + 1));
  // Vor Version 4 lief jede Werkstatt von allein
  all.crew = data.crew ? restoreCrew(data.crew, all.shops, item => ['nahrung', 'rohstoff', 'bauteil', 'handelsware'].includes(GOODS[item].category))
    : crewForOldShops(all.shops, s => (s.recipe ? 100 : 0) + levelsUsed(s), now);
  return all;
}

// ------------------------------------------------------------ Was kann die Werkstatt?

/** Alle Rezepte eines Typs, auch die noch gesperrten */
export const recipesOf = type => [...(WORKSHOP_TYPES[type]?.start ?? []), ...Object.keys(WORKSHOP_TYPES[type]?.needs ?? {})];
/** Fertige Stufe einer Grundlinie */
export const levelOf = (shop, line) => shop.levels[line] ?? 0;
/** Vergebene Stufen, ein laufender Ausbau zählt mit */
export const levelsUsed = shop => LINE_IDS.reduce((a, l) => a + levelOf(shop, l), 0) + (shop.upgrade ? shop.upgrade.to - levelOf(shop, shop.upgrade.line) : 0);

/** Arbeitssekunden, die eine Fachlinie bis zu dieser Stufe braucht (0 für Stufe 0) */
export const craftWork = level => (WORKSHOP.craft.hours[level - 1] ?? 0) * 3600 * WORKSHOP.autoSpeed;
/** Stufe einer Fachlinie */
export const craftLevel = (shop, craft) => WORKSHOP.craft.hours.filter((_, i) => (shop.xp[craft] ?? 0) >= craftWork(i + 1) - 1e-6).length;
/** Fachlinie, zu der ein Rezept gehört */
export const craftOf = (type, item) => Object.keys(WORKSHOP_TYPES[type]?.crafts ?? {}).find(c => WORKSHOP_TYPES[type].crafts[c].items.includes(item)) ?? null;

/** Kann die Werkstatt diese Ware jetzt herstellen? */
export function canMake(shop, item) {
  const t = WORKSHOP_TYPES[shop.type];
  if (!t) return false;
  if (t.start.includes(item)) return true;
  const need = Object.hasOwn(t.needs, item ?? '') ? t.needs[item] : null;
  return !!need && craftLevel(shop, need[0]) >= need[1];
}

/** Wege, die offen sind: Stufe erreicht, aber noch nicht gewählt. [{ line, level }] */
export const openPerks = shop => LINE_IDS.flatMap(line => PERK_LEVELS.filter(k => levelOf(shop, line) >= k && !shop.perks[line + k]).map(level => ({ line, level })));

/** Wirkung aller fertigen Stufen und gewählten Wege. Fachlinien wirken nur auf ihre Waren, siehe batchOf */
export function effects(shop) {
  const fx = { speed: 1, yield: 0, thrift: 0, quality: 0, capacity: WORKSHOP.capacity, space: 1, wage: 0, buy: 0, sell: 0, masterPay: 1, learn: 1, supply: 1, build: 0, material: 0, craft: 1, second: false, noMasters: false };
  const add = (e, n = 1) => { for (const k in fx) if (e[k]) fx[k] = e[k] === true ? true : fx[k] + e[k] * n; };
  for (const line of LINE_IDS) {
    add(LINES[line].each, levelOf(shop, line));
    for (const k of PERK_LEVELS) if (shop.perks[line + k] && levelOf(shop, line) >= k) add(LINES[line].perks[k][shop.perks[line + k]]);
  }
  fx.capacity *= fx.space;
  // Der Verwalter hilft nur bis zur gemeinsamen Obergrenze, der Ausbau selbst zählt immer voll
  for (const [k, n] of Object.entries(shop.staff?.boost ?? {})) {
    const own = k === 'speed' ? fx.speed - 1 : fx[k];
    fx[k] += Math.max(0, Math.min(n, BONUS_CAPS[k] - own));
  }
  if (shop.staff?.by === 'self') { fx.wage = 1; fx.buy = fx.sell = 0; }        // sich selbst zahlt man keinen Lohn
  return fx;
}

/**
 * Ein Durchgang in dieser Werkstatt: Eingänge, Ausbeute, Lohn und Tempo.
 * Produktion und Vorschau fragen nur hier. Alles, was einen Durchgang
 * besser macht, gehört hierher.
 *   in: Rohstoffe laut Rezept · use: im Schnitt wirklich verbraucht (Sparsamkeit)
 *   out: Stück je Durchgang · bonus: Mehrausbeute, wird als Bruchteil angespart
 *   wage: Lohn im Schnitt · quality: Chance auf ein Meisterstück · master: Gold, das eines bringt
 *   seconds: Dauer in echten Sekunden · work: Arbeitssekunden bei Tempo 100 %
 */
export function batchOf(shop, item) {
  const r = RECIPES[item], fx = effects(shop), craft = craftOf(shop.type, item);
  const lvl = craft ? craftLevel(shop, craft) * fx.craft : 0, each = WORKSHOP.craft.each;
  const speed = (fx.speed + lvl * each.speed) * WORKSHOP.autoSpeed * moodSpeed(shop.mood ?? 0, shop.type);
  return {
    item, in: r.in, use: Object.fromEntries(Object.entries(r.in).map(([i, n]) => [i, n * (1 - fx.thrift)])),
    out: r.out, bonus: r.out * (fx.yield + lvl * each.yield), wage: r.wage * (1 - fx.wage),
    quality: fx.noMasters ? 0 : fx.quality, master: Math.round(GOODS[item].base * r.out * WORKSHOP.masterValue * fx.masterPay),
    work: r.seconds, speed, seconds: r.seconds / speed,
  };
}

/** Gewinn eines Durchgangs im Schnitt. value: Erlös pro Stück, cost(item): Preis eines Rohstoffs */
export const batchProfit = (b, value, cost) =>
  value * (b.out + b.bonus) + b.quality * b.master - b.wage - Object.entries(b.use).reduce((a, [i, n]) => a + cost(i) * n, 0);

/** Bruchteile ansparen: Rückgabe ist der ganze Teil, der Rest bleibt für den nächsten Durchgang */
function saveUp(shop, key, n) {
  const sum = (shop.rest[key] ?? 0) + n, full = Math.floor(sum + 1e-9), rest = Math.max(0, sum - full);
  if (rest > 1e-9) shop.rest[key] = rest; else delete shop.rest[key];
  return full;
}

export const inputUsed = shop => sum(shop.input);
export const storeUsed = shop => sum(shop.store) + (shop.batch?.out ?? 0);
/** Vorrat eines Rohstoffs. Eigene fertige Ware zählt mit (Eisen für Kanonen aus derselben Schmiede). */
const stockOf = (shop, item) => (shop.input[item] || 0) + (shop.store[item] || 0);
const batchesInStock = (shop, b) => Math.min(...Object.entries(b.in).map(([i, n]) => Math.floor(stockOf(shop, i) / n)));

// ------------------------------------------------------------ Verwalter

function record(list, item, n, gold) {
  const t = list[item] ??= { n: 0, gold: 0 };
  t.n += n; t.gold += gold;
}

/**
 * Rohstoffe für mehrere Durchgänge nachkaufen, immer in ganzen Sätzen, damit
 * das Budget nicht für nur einen von zwei Rohstoffen draufgeht. Der Lohn
 * für alle Durchgänge im Vorrat bleibt in der Kasse.
 * Rückgabe: null (gekauft) oder der Grund, warum nicht einmal ein Durchgang geht.
 */
function restock(shop, b, market) {
  const fx = effects(shop), have = batchesInStock(shop, b), room = fx.capacity - inputUsed(shop);
  let why = 'rohstoffe';
  for (let k = WORKSHOP.bufferBatches * fx.supply; k > have; k = Math.floor(k / 2)) {
    const list = [];
    let gold = 0;
    why = null;
    for (const [item, n] of Object.entries(b.in)) {
      const miss = n * k - stockOf(shop, item);
      if (miss <= 0) continue;
      const limit = shop.buy[item];
      if (limit == null) { why = 'rohstoffe'; break; }
      const quote = market.quoteBuy(item, miss);
      if (quote == null) { why = 'markt'; break; }
      const cost = Math.ceil(quote * (1 - fx.buy) - 1e-9);
      if (cost / miss > limit) { why = 'preis'; break; }
      list.push([item, miss, cost]); gold += cost;
    }
    if (!why && list.reduce((a, [, n]) => a + n, 0) > room) why = 'platz';
    if (!why && gold + b.wage * k > shop.cash) why = 'budget';
    if (why) continue;
    for (const [item, n, cost] of list) {
      market.buy(item, n);
      shop.cash -= cost; put(shop.input, item, n); record(shop.report.bought, item, n, cost);
    }
    return null;
  }
  return why;
}

/** Fertige Ware verkaufen, solange der Preis pro Stück nicht unter die Grenze fällt */
function sellOff(shop, market) {
  const bonus = 1 + effects(shop).sell;
  for (const [item, limit] of Object.entries(shop.sell)) {
    for (let n = shop.store[item] ?? 0; n > 0; n = Math.floor(n / 2)) {
      const gold = Math.floor(market.quoteSell(item, n) * bonus + 1e-9);
      if (gold <= 0 || gold / n < limit) continue;
      market.sell(item, n);
      pull(shop.store, item, n); shop.cash += gold; record(shop.report.sold, item, n, gold);
      break;
    }
  }
}

// ------------------------------------------------------------ Produktion

/** Durchgang eines Auftrags beginnen. Rückgabe: null oder der Grund, warum es nicht geht */
function startBatch(shop, market, recipe, target) {
  if (!recipe) return 'rezept';
  const b = batchOf(shop, recipe), fx = effects(shop);
  if (target && (shop.store[b.item] ?? 0) >= target) return 'ziel';
  const extra = shop.extra + b.bonus, out = b.out + Math.floor(extra + 1e-9);
  if (storeUsed(shop) + out > fx.capacity) return 'voll';
  const have = batchesInStock(shop, b);
  if (!market) { if (have < 1) return 'leer'; }
  else if (have < WORKSHOP.bufferBatches * fx.supply / 2) {
    const why = restock(shop, b, market);
    if (why && have < 1) return why;
  }
  if (shop.cash < b.wage) return 'budget';
  for (const [item, full] of Object.entries(b.in)) {
    const n = full - saveUp(shop, `in:${item}`, full - b.use[item]);         // gespart wird in ganzen Stück
    const fromInput = Math.min(n, shop.input[item] ?? 0);
    if (fromInput) pull(shop.input, item, fromInput);
    if (n > fromInput) pull(shop.store, item, n - fromInput);
  }
  const wage = saveUp(shop, 'lohn', b.wage);
  shop.cash -= wage; shop.report.wages += wage;
  shop.extra = Math.max(0, extra - (out - b.out));
  shop.batch = { item: b.item, out, left: b.work, total: b.work };
  return null;
}

/** Durchgang fertig: Ware ins Lager, die Fachlinie lernt dazu, vielleicht ist ein Meisterstück dabei */
function finishBatch(shop) {
  const { item, out, total } = shop.batch, b = batchOf(shop, item), craft = craftOf(shop.type, item);
  put(shop.store, item, out);
  put(shop.report.made, item, out);
  if (craft) shop.xp[craft] = (shop.xp[craft] ?? 0) + total * effects(shop).learn;
  const masters = b.quality ? saveUp(shop, 'meister', b.quality) : 0;
  shop.cash += masters * b.master;
  shop.report.masters.n += masters; shop.report.masters.gold += masters * b.master;
  shop.batch = null;
}

/**
 * Werkstatt um `seconds` Sekunden weiterlaufen lassen. Verändert shop.
 * Steht der erste Auftrag, ist der zweite dran, falls es einen gibt. Geht
 * gar nichts, verfällt die Zeit, und shop.halt sagt warum.
 */
export function advance(shop, seconds, market) {
  let time = seconds;
  const by = shop.staff ? shop.staff.by : 'manager';
  if (!by) { shop.halt = shop.recipe || shop.batch ? 'verwalter' : 'rezept'; return; }
  if (by === 'self') market = null;                        // Einkauf und Verkauf erledigt nur ein Verwalter
  if (market) sellOff(shop, market);
  if (shop.batch) shop.halt = null;
  for (;;) {
    if (!shop.batch) {
      shop.halt = startBatch(shop, market, shop.recipe, shop.target);
      if (shop.halt && shop.second && !startBatch(shop, market, shop.second.recipe, shop.second.target)) shop.halt = null;
      if (shop.halt) return;
    }
    const { speed } = batchOf(shop, shop.batch.item), left = shop.batch.left - time * speed;
    if (left > 1e-9) { shop.batch.left = left; return; }
    time -= shop.batch.left / speed;
    finishBatch(shop);
    if (market) sellOff(shop, market);
  }
}

/** Fertigen Ausbau verbuchen. Rückgabe: der Ausbau oder null */
export function settleUpgrade(shop, now) {
  const u = shop.upgrade;
  if (!u || u.until > now) return null;
  shop.levels[u.line] = u.to;
  shop.upgrade = null;
  if (u.old) keepRecipes(shop);
  return u;
}

/** Gibt es etwas zu berichten? Auch eine Werkstatt, die unerwartet steht, gehört in den Bericht. */
export const hasNews = shop => shop.report.wages > 0 || (!!shop.recipe && !!shop.halt && shop.halt !== 'ziel')
  || [shop.report.made, shop.report.bought, shop.report.sold].some(o => Object.keys(o).length > 0);

// ------------------------------------------------------------ Aktionen des Spielers

/** Preis der nächsten Werkstatt oder null, wenn alle Plätze belegt sind */
export const buildCost = all => WORKSHOP.buildGold[all.shops.length] ?? null;

/** Name einer Stufe, z. B. „Tempo Stufe 3“ */
export const levelName = (line, level) => `${LINES[line].name} Stufe ${level}`;

/** Nächste Stufe einer Linie in dieser Werkstatt: { level, gold, items, minutes } oder null, wenn sie fertig ist */
export function nextLevel(shop, line) {
  const level = levelOf(shop, line) + 1, def = LINES[line], fx = effects(shop);
  if (level > MAX_LEVEL) return null;
  return {
    level, gold: def.gold[level - 1], minutes: WORKSHOP.levelMinutes[level - 1] * (1 - fx.build),
    items: Object.fromEntries(Object.entries(def.items[level - 1]).map(([i, n]) => [i, Math.ceil(n * (1 - fx.material) - 1e-9)])),
  };
}

/**
 * Nächste Stufe planen. Rückgabe: { gold, items, upgrade } oder { error }
 * have(item): Bestand des Spielers hier, gold: Gold des Spielers.
 */
export function planUpgrade(shop, line, now, have, gold, timeScale = 1) {
  if (!Object.hasOwn(LINES, line) || !shop.type) return err('Diesen Ausbau gibt es nicht.');
  if (shop.upgrade) return err(`Es wird schon gebaut: ${levelName(shop.upgrade.line, shop.upgrade.to)}.`);
  const next = nextLevel(shop, line);
  if (!next) return err(`${LINES[line].name} ist schon voll ausgebaut.`);
  if (levelsUsed(shop) >= WORKSHOP.maxLevels) return err(`Diese Werkstatt hat nur Platz für ${WORKSHOP.maxLevels} Stufen.`);
  if (gold < next.gold) return err(`Der Ausbau kostet ${next.gold} Gold, du hast nur ${gold}.`);
  for (const [i, n] of Object.entries(next.items)) {
    if (have(i) < n) return err(`Für den Ausbau fehlen ${n - have(i)} ${GOODS[i].name}.`);
  }
  return { gold: next.gold, items: next.items, upgrade: { line, to: next.level, started: now, until: now + Math.round(next.minutes * 60000 / timeScale) } };
}

/** Weg auf Stufe 3 oder 5 wählen, einmalig. Rückgabe: { key, perk } oder { error } */
export function planPerk(shop, line, level, pick) {
  const perk = Object.hasOwn(LINES, line) ? LINES[line].perks[level]?.[pick] : null;
  if (!perk) return err('Diesen Weg gibt es nicht.');
  if (levelOf(shop, line) < level) return err(`Dafür brauchst du zuerst ${levelName(line, level)}.`);
  if (shop.perks[line + level]) return err('Dieser Weg ist schon gewählt.');
  return { key: line + level, perk };
}

/** Dieselbe Werkstatt mit einer Stufe mehr, für Vorschauen */
export const withLevel = (shop, line, perks = {}) => ({ ...shop, levels: { ...shop.levels, [line]: Math.min(MAX_LEVEL, levelOf(shop, line) + 1) }, perks: { ...shop.perks, ...perks } });

/** Alle Rohstoffe, die dieser Typ verarbeiten kann */
export const inputsOf = type => [...new Set(recipesOf(type).flatMap(r => Object.keys(RECIPES[r].in)))];

/** Rohstoffe einlagern. Rückgabe: Menge oder { error } */
export function planPut(shop, item, qty, have) {
  if (!inputsOf(shop.type).includes(item)) return err(`${GOODS[item].name} wird hier nicht verarbeitet.`);
  const n = Math.min(qty, have, effects(shop).capacity - inputUsed(shop));
  if (have <= 0) return err(`Du hast hier kein ${GOODS[item].name}.`);
  return n > 0 ? n : err('Das Rohstofflager ist voll.');
}

/** Ware abholen. from: 'store' (fertige Ware) oder 'input' (Rohstoffe). Rückgabe: Menge oder { error } */
export function planCollect(shop, item, qty, from = 'store') {
  const have = shop[from][item] ?? 0;
  if (!have) return err('Davon liegt nichts in der Werkstatt.');
  return Math.min(have, qty > 0 ? qty : have);
}

export const takeOut = (shop, item, n, from = 'store') => pull(shop[from], item, n);
export const putIn = (shop, item, n) => put(shop.input, item, n);

/**
 * Eine Menge auf Hafenlager und Laderaum aufteilen: erst das Hafenlager,
 * der Rest aus dem Laderaum. count(item, 'store' | 'hold').
 * Rückgabe: { store: {...}, hold: {...} }
 */
export function splitTake(items, count) {
  const out = { store: {}, hold: {} };
  for (const [i, n] of Object.entries(items)) {
    const s = Math.min(n, count(i, 'store'));
    if (s > 0) out.store[i] = s;
    if (n - s > 0) out.hold[i] = n - s;
  }
  return out;
}

// ------------------------------------------------------------ Standort

/** Wert der Eingänge und des Ausgangs zum Grundpreis */
export function recipeMargin(item) {
  const r = RECIPES[item];
  const cost = Object.entries(r.in).reduce((a, [i, n]) => a + GOODS[i].base * n, 0);
  return { cost, value: GOODS[item].base * r.out };
}

/** Preisniveau eines Rohstoffs hier: billig, normal, teuer oder ausverkauft */
export function supplyLevel(row) {
  if (!row || row.stock < 1) return 'ausverkauft';
  const f = unitPrice(row.base, row.stock, row.target) / row.base;
  return f <= 0.85 ? 'billig' : f >= 1.2 ? 'teuer' : 'normal';
}

/** Nachfrage nach einer Ware hier: gefragt, normal oder reichlich da */
export function demandLevel(row) {
  const f = unitPrice(row.base, row.stock, row.target) / row.base;
  return f >= 1.15 ? 'gefragt' : f <= 0.85 ? 'reichlich da' : 'normal';
}

/**
 * Lohnt sich ein Rezept in diesem Hafen? row(item) liefert die Marktzeile.
 * profit: Gewinn eines Durchgangs, wenn man hier kauft und hier verkauft,
 * nach Lohn. null, wenn ein Rohstoff ausverkauft ist. Mit shop zählen deren
 * Ausbauten mit, perHour ist dann der Gewinn pro Stunde Dauerproduktion.
 */
export function siteReport(item, row, shop = createShop(0, '', null)) {
  const r = RECIPES[item];
  const inputs = Object.keys(r.in).map(i => ({ item: i, level: supplyLevel(row(i)) }));
  const b = batchOf(shop, item), fx = effects(shop);
  const sold = Object.entries(r.in).some(([i, n]) => row(i).stock < n);
  const profit = sold ? null : batchProfit(b, sellTotal(row(item), r.out) * (1 + fx.sell) / r.out, i => buyTotal(row(i), r.in[i]) * (1 - fx.buy) / r.in[i]);
  return { inputs, output: demandLevel(row(item)), profit, perHour: profit == null ? null : profit * 3600 / b.seconds };
}
