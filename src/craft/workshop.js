// =====================================================================
// WERKSTÄTTEN: Regeln für die eigenen Werkstätten eines Spielers.
//
// Reine Logik ohne DOM, Netzwerk oder Datenbank. Der Server entscheidet
// damit, was erlaubt ist, und lässt die Produktion laufen. Der Browser
// rechnet damit nur Vorschauen. Zahlen: src/config/wirtschaft.js.
//
// Alle Werkstätten eines Spielers liegen in einem Objekt:
//   { v: 2, nextId, shops: [Werkstatt, ...] }
// Eine Werkstatt:
//   id, port
//   type      Schlüssel aus WORKSHOP_TYPES (null: alte Werkstatt, Handwerk noch nicht gewählt)
//   nodes     fertige Ausbauten im Forschungsbaum, z. B. ['t1', 'h1']
//   upgrade   laufender Ausbau { node, started, until } (Uhrzeit des Servers in ms) oder null
//   recipe    Ware, die in Schleife hergestellt wird, oder null
//   target    Stopp, sobald so viele Stück im Lager liegen, oder null
//   batch     laufender Durchgang { item, out, left, total } (Arbeitssekunden) oder null
//   cash      Kasse des Verwalters: Budget für Löhne und Einkäufe, Erlöse kommen hinein
//   input     Rohstofflager { ware: Menge }
//   store     fertige Ware  { ware: Menge }
//   buy/sell  Regeln des Verwalters { ware: Preisgrenze pro Stück }
//   extra     angesparte Mehrausbeute (0 bis 1 Stück), siehe batchOf
//   halt      warum die Produktion steht (Schlüssel aus HALT) oder null
//   report    was seit der letzten Kenntnisnahme passiert ist
//
// Der Verwalter handelt mit dem Markt der Insel über ein kleines
// Schnittstellen-Objekt, damit die Regeln ohne Server testbar bleiben:
//   market = { quoteBuy(item, n) -> Gold oder null, buy(item, n),
//              quoteSell(item, n) -> Gold, sell(item, n) }
// =====================================================================

import { GOODS, RECIPES, WORKSHOP, WORKSHOP_TYPES } from '../config/wirtschaft.js';
import { unitPrice, buyTotal, sellTotal } from '../port/rules.js';

export { RECIPES, WORKSHOP, WORKSHOP_TYPES };
export const TREE = WORKSHOP.tree;
export const MAX_SHOPS = WORKSHOP.buildGold.length;
export const LIMITS = { target: 2000, price: 9999, cash: 100000 };

/** Warum die Produktion steht */
export const HALT = {
  rezept: 'Kein Rezept gewählt',
  ziel: 'Ziel erreicht',
  voll: 'Lager für fertige Ware ist voll',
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

export const newReport = now => ({ since: now, made: {}, bought: {}, sold: {}, wages: 0 });
export const emptyWorkshops = () => ({ v: 2, nextId: 1, shops: [] });

export function createShop(id, port, type, now = 0) {
  return {
    id, port, type, nodes: [], upgrade: null,
    recipe: null, target: null, batch: null, cash: 0, input: {}, store: {}, buy: {}, sell: {}, extra: 0,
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

function restoreShop(d, id, now) {
  const type = Object.hasOwn(WORKSHOP_TYPES, d.type ?? '') ? d.type : null;
  const s = createShop(id, d.port, type, now);
  s.nodes = Object.keys(TREE).filter(n => d.nodes?.includes?.(n));
  const u = d.upgrade;
  if (u && Object.hasOwn(TREE, u.node ?? '') && !s.nodes.includes(u.node) && Number.isFinite(u.until)) {
    s.upgrade = { node: u.node, started: Number(u.started) || u.until, until: u.until };
  }
  s.store = goodsOnly(d.store);
  return s;
}

/** Alte Ausbauzweige mit Stufen: Jede Stufe über 1 ist ein Ausbau im Baum */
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
    return all;
  }
  for (const d of data.shops) {
    if (!d || typeof d.port !== 'string' || !whole(d.id, 1, 1e9)) continue;
    const s = restoreShop(d, d.id, now);
    if (canMake(s, d.recipe)) s.recipe = d.recipe;
    s.target = whole(d.target, 1, LIMITS.target);
    const b = d.batch;
    if (b && Object.hasOwn(RECIPES, b.item ?? '') && b.out > 0 && b.left >= 0 && b.total > 0) s.batch = { item: b.item, out: b.out, left: b.left, total: b.total };
    s.cash = Math.max(0, Math.floor(Number(d.cash) || 0));
    s.input = goodsOnly(d.input);
    s.buy = pricesOnly(d.buy); s.sell = pricesOnly(d.sell);
    s.extra = d.extra > 0 && d.extra < 1 ? d.extra : 0;
    s.halt = Object.hasOwn(HALT, d.halt ?? '') ? d.halt : null;
    if (d.report) s.report = { since: Number(d.report.since) || now, made: goodsOnly(d.report.made), bought: tradesOnly(d.report.bought), sold: tradesOnly(d.report.sold), wages: Number(d.report.wages) || 0 };
    all.shops.push(s);
  }
  all.nextId = Math.max(1, Number(data.nextId) | 0, ...all.shops.map(s => s.id + 1));
  return all;
}

// ------------------------------------------------------------ Was kann die Werkstatt?

/** Rezepte, die ein Ausbau bei diesem Typ freischaltet */
export const unlocks = (type, node) => WORKSHOP_TYPES[type]?.unlock[node] ?? [];
/** Alle Rezepte eines Typs, auch die noch gesperrten */
export const recipesOf = type => [...(WORKSHOP_TYPES[type]?.start ?? []), ...Object.values(WORKSHOP_TYPES[type]?.unlock ?? {}).flat()];
/** Ausbau, der ein Rezept freischaltet, oder null */
export const unlockedBy = (type, item) => Object.keys(WORKSHOP_TYPES[type].unlock).find(n => unlocks(type, n).includes(item)) ?? null;

/** Kann die Werkstatt diese Ware jetzt herstellen? */
export function canMake(shop, item) {
  return !!shop.type && (WORKSHOP_TYPES[shop.type].start.includes(item) || shop.nodes.some(n => unlocks(shop.type, n).includes(item)));
}

/** Wirkung aller fertigen Ausbauten */
export function effects(shop) {
  const fx = { speed: 1, capacity: WORKSHOP.capacity, yield: 0 };
  for (const n of shop.nodes) {
    fx.speed += TREE[n].speed ?? 0;
    fx.capacity += TREE[n].capacity ?? 0;
    if (!unlocks(shop.type, n).length) fx.yield += TREE[n].yield ?? 0;
  }
  return fx;
}

/**
 * Ein Durchgang in dieser Werkstatt: Eingänge, Ausbeute, Lohn und Tempo.
 * Produktion und Vorschau fragen nur hier. Alles, was einen Durchgang später
 * besser macht (etwa Meisterzeit oder Perks), gehört hierher.
 *   out: Stück je Durchgang · bonus: Mehrausbeute je Durchgang, wird als Bruchteil angespart
 *   seconds: Dauer in echten Sekunden · work: Arbeitssekunden bei Tempo 100 %
 */
export function batchOf(shop, item) {
  const r = RECIPES[item], fx = effects(shop), speed = fx.speed * WORKSHOP.autoSpeed;
  return { item, in: r.in, out: r.out, bonus: r.out * fx.yield, wage: r.wage, work: r.seconds, speed, seconds: r.seconds / speed };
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
  const have = batchesInStock(shop, b), room = effects(shop).capacity - inputUsed(shop);
  let why = 'rohstoffe';
  for (let k = WORKSHOP.bufferBatches; k > have; k = Math.floor(k / 2)) {
    const list = [];
    let gold = 0;
    why = null;
    for (const [item, n] of Object.entries(b.in)) {
      const miss = n * k - stockOf(shop, item);
      if (miss <= 0) continue;
      const limit = shop.buy[item];
      if (limit == null) { why = 'rohstoffe'; break; }
      const cost = market.quoteBuy(item, miss);
      if (cost == null) { why = 'markt'; break; }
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
  for (const [item, limit] of Object.entries(shop.sell)) {
    for (let n = shop.store[item] ?? 0; n > 0; n = Math.floor(n / 2)) {
      const gold = market.quoteSell(item, n);
      if (gold <= 0 || gold / n < limit) continue;
      market.sell(item, n);
      pull(shop.store, item, n); shop.cash += gold; record(shop.report.sold, item, n, gold);
      break;
    }
  }
}

// ------------------------------------------------------------ Produktion

/** Nächsten Durchgang beginnen. Rückgabe: null oder der Grund, warum es nicht geht */
function startBatch(shop, market) {
  if (!shop.recipe) return 'rezept';
  const b = batchOf(shop, shop.recipe);
  if (shop.target && (shop.store[b.item] ?? 0) >= shop.target) return 'ziel';
  const extra = shop.extra + b.bonus, out = b.out + Math.floor(extra + 1e-9);
  if (storeUsed(shop) + out > effects(shop).capacity) return 'voll';
  const have = batchesInStock(shop, b);
  if (have < WORKSHOP.bufferBatches / 2) {
    const why = restock(shop, b, market);
    if (why && have < 1) return why;
  }
  if (shop.cash < b.wage) return 'budget';
  for (const [item, n] of Object.entries(b.in)) {
    const fromInput = Math.min(n, shop.input[item] ?? 0);
    if (fromInput) pull(shop.input, item, fromInput);
    if (n > fromInput) pull(shop.store, item, n - fromInput);
  }
  shop.cash -= b.wage; shop.report.wages += b.wage;
  shop.extra = Math.max(0, extra - (out - b.out));
  shop.batch = { item: b.item, out, left: b.work, total: b.work };
  return null;
}

/**
 * Werkstatt um `seconds` Sekunden weiterlaufen lassen. Verändert shop.
 * Kann nichts begonnen werden, verfällt die Zeit, und shop.halt sagt warum.
 */
export function advance(shop, seconds, market) {
  let work = seconds * effects(shop).speed * WORKSHOP.autoSpeed;
  sellOff(shop, market);
  for (;;) {
    if (!shop.batch) {
      shop.halt = startBatch(shop, market);
      if (shop.halt) return;
    }
    if (work < shop.batch.left) { shop.batch.left -= work; return; }
    work -= shop.batch.left;
    put(shop.store, shop.batch.item, shop.batch.out);
    put(shop.report.made, shop.batch.item, shop.batch.out);
    shop.batch = null;
    sellOff(shop, market);
  }
}

/** Fertigen Ausbau verbuchen. Rückgabe: der Ausbau oder null */
export function settleUpgrade(shop, now) {
  const u = shop.upgrade;
  if (!u || u.until > now) return null;
  shop.nodes.push(u.node);
  shop.upgrade = null;
  return u;
}

/** Gibt es etwas zu berichten? Auch eine Werkstatt, die unerwartet steht, gehört in den Bericht. */
export const hasNews = shop => shop.report.wages > 0 || (!!shop.recipe && !!shop.halt && shop.halt !== 'ziel')
  || [shop.report.made, shop.report.bought, shop.report.sold].some(o => Object.keys(o).length > 0);

// ------------------------------------------------------------ Aktionen des Spielers

/** Preis der nächsten Werkstatt oder null, wenn alle Plätze belegt sind */
export const buildCost = all => WORKSHOP.buildGold[all.shops.length] ?? null;

/** Ausbauten, die für diesen noch fehlen */
export const missingNeeds = (shop, node) => TREE[node].needs.filter(n => !shop.nodes.includes(n));
/** Name eines Ausbaus bei diesem Typ */
export const nodeName = (type, node) => WORKSHOP_TYPES[type].tree[node];

/**
 * Ausbau planen. Rückgabe: { gold, items, upgrade } oder { error }
 * have(item): Bestand des Spielers hier, gold: Gold des Spielers.
 */
export function planUpgrade(shop, node, now, have, gold, timeScale = 1) {
  const def = TREE[node];
  if (!def || !shop.type) return err('Diesen Ausbau gibt es nicht.');
  if (shop.nodes.includes(node)) return err('Das ist schon gebaut.');
  if (shop.upgrade) return err(`Es wird schon gebaut: ${nodeName(shop.type, shop.upgrade.node)}.`);
  const first = missingNeeds(shop, node);
  if (first.length) return err(`Dafür brauchst du zuerst: ${first.map(n => nodeName(shop.type, n)).join(' und ')}.`);
  if (gold < def.gold) return err(`Der Ausbau kostet ${def.gold} Gold, du hast nur ${gold}.`);
  for (const [i, n] of Object.entries(def.items)) {
    if (have(i) < n) return err(`Für den Ausbau fehlen ${n - have(i)} ${GOODS[i].name}.`);
  }
  return { gold: def.gold, items: { ...def.items }, upgrade: { node, started: now, until: now + Math.round(def.minutes * 60000 / timeScale) } };
}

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
 * nach Lohn. null, wenn ein Rohstoff ausverkauft ist.
 */
export function siteReport(item, row) {
  const r = RECIPES[item];
  const inputs = Object.keys(r.in).map(i => ({ item: i, level: supplyLevel(row(i)) }));
  let cost = r.wage;
  for (const [i, n] of Object.entries(r.in)) cost = row(i).stock >= n ? cost + buyTotal(row(i), n) : Infinity;
  return { inputs, output: demandLevel(row(item)), profit: Number.isFinite(cost) ? sellTotal(row(item), r.out) - cost : null };
}
