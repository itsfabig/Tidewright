// =====================================================================
// KI-SPIELER, Werkstatt-Entscheidungen: Standort, Rezept, Preisgrenzen
// des Verwalters und Ausbau. Reine Rechnung mit dem, was ein Spieler im
// Hafenfenster sieht (Handelsbuch, Markt, eigene Werkstätten).
// =====================================================================

import { GOODS, WORKSHOP_TYPES } from '../../src/config/wirtschaft.js';
import * as WS from '../../src/craft/workshop.js';
import { buyTotal, sellTotal } from '../../src/port/rules.js';

const LOT = 30;                  // mit dieser Menge werden Preise verglichen
const HAUL = 0.9;                // eigene Fahrt kostet Zeit: Preise anderswo zählen nur zu 90 %

/** Marktzeile aus dem Handelsbuch, wie sie src/port/rules.js braucht. Kennt er den Hafen nicht, rechnet er vorsichtig mit gut gefüllten Lagern */
export const rowAt = (board, port, item) => {
  const p = board[port]?.prices[item] ?? { stock: 130, target: 100 };
  return { base: GOODS[item].base, factor: 1, stock: p.stock, target: p.target };
};
export const quoteBuy = (board, port, item, n) => {
  const row = rowAt(board, port, item);
  return row.stock >= n ? buyTotal(row, n) : null;
};
export const quoteSell = (board, port, item, n) => sellTotal(rowAt(board, port, item), n);

/** Billigster Einkauf und bester Verkauf pro Stück. local: nur in diesem Hafen */
function unitCost(board, port, item, local) {
  let best = Infinity;
  for (const id of local ? [port] : Object.keys(board)) {
    const c = quoteBuy(board, id, item, LOT);
    if (c != null) best = Math.min(best, c / LOT / (id === port ? 1 : HAUL));
  }
  return best;
}
function unitValue(board, port, item, local) {
  // Munition und Proviant passen nicht in den Laderaum, sie lassen sich nur vor Ort verkaufen
  const fixed = GOODS[item].category === 'munition' || GOODS[item].category === 'proviant';
  let best = 0;
  for (const id of local || fixed ? [port] : Object.keys(board)) best = Math.max(best, quoteSell(board, id, item, LOT) / LOT * (id === port ? 1 : HAUL));
  return best;
}

/** Ein Rezept in dieser Werkstatt: Erlös, Kosten und Gewinn pro Stunde. local: nur Markt vor Ort */
export function evaluate(shop, item, board, local = false) {
  const b = WS.batchOf(shop, item);
  // Billiger einkaufen und teurer verkaufen kann nur der Verwalter vor Ort
  const fx = WS.effects(shop), up = local ? 1 + fx.sell : 1, down = local ? 1 - fx.buy : 1;
  const value = unitValue(board, shop.port, item, local) * up;
  const costs = Object.fromEntries(Object.keys(b.in).map(i => [i, unitCost(board, shop.port, i, local) * down]));
  const cost = Object.entries(b.use).reduce((a, [i, n]) => a + costs[i] * n, 0);
  const profit = WS.batchProfit(b, value, i => costs[i]);
  return { item, value, costs, cost, batch: b, perHour: Number.isFinite(profit) ? profit * 3600 / b.seconds : -Infinity };
}

/** Bestes Rezept, das die Werkstatt jetzt kann */
export function bestRecipe(shop, board, local = false) {
  return WS.recipesOf(shop.type).filter(r => WS.canMake(shop, r)).map(r => evaluate(shop, r, board, local))
    .sort((a, b) => b.perHour - a.perHour)[0];
}

/** Bester Standort für eine neue Werkstatt. taste(port, type): Vorliebe des Spielers */
export function bestSite(board, { local = false, ports = Object.keys(board), taste = () => 1 } = {}) {
  let best = null;
  for (const port of ports) {
    for (const type of Object.keys(WORKSHOP_TYPES)) {
      const r = bestRecipe(WS.createShop(0, port, type), board, local);
      const score = r.perHour > 0 ? r.perHour * taste(port, type) : r.perHour;
      if (!best || score > best.score) best = { port, type, score, ...r };
    }
  }
  return best;
}

/** Preisgrenzen: Mitte zwischen Kosten und Erlös, damit kein Durchgang Verlust macht */
export function limits(e) {
  const out = e.batch.out + e.batch.bonus;
  const pay = e.batch.quality * e.batch.master - e.batch.wage;       // Meisterstücke bezahlt ein Sammler
  const k = Math.sqrt((e.value * out + pay) / e.cost);
  if (!(k > 1)) return null;
  return {
    // So viel ist ein Rohstoff dem Spieler höchstens wert, wenn er die Ware selbst verkauft
    worth: Object.fromEntries(Object.entries(e.costs).map(([i, c]) => [i, c * k * k])),
    buy: Object.fromEntries(Object.entries(e.costs).map(([i, c]) => [i, WS.cleanPrice(c * k)])),
    sell: WS.cleanPrice(Math.max(0.1, (e.cost * k - pay) / out)),
  };
}

const ORDER = ['tempo', 'qualitaet', 'ausbeute', 'sparsamkeit', 'verwalter', 'lager'];

/** Bester Weg auf Stufe 3 oder 5 für das, was die Werkstatt gerade am besten kann */
export function bestPerk(shop, line, level, board, local = false) {
  const worth = pick => bestRecipe({ ...shop, perks: { ...shop.perks, [line + level]: pick } }, board, local).perHour;
  return worth('b') > worth('a') ? 'b' : 'a';
}

/** Werkstatt mit einer Stufe mehr, samt dem Weg, den der Spieler dort wählen würde */
function withNext(shop, line, board, local) {
  const next = WS.withLevel(shop, line), level = WS.levelOf(next, line);
  if (WS.PERK_LEVELS.includes(level)) next.perks[line + level] = bestPerk(next, line, level, board, local);
  return next;
}

/**
 * Fertig ausgebaute Werkstatt, um spätere Spielphasen ohne wochenlangen Vorlauf zu messen.
 * breit: alle sechs Linien auf Stufe 3 · tief: drei Linien auf Stufe 5, eine auf 3
 */
export const BUILDS = {
  breit: { levels: { tempo: 3, ausbeute: 3, sparsamkeit: 3, qualitaet: 3, lager: 3, verwalter: 3 }, craft: 3 },
  tief: { levels: { tempo: 5, ausbeute: 5, qualitaet: 5, lager: 3 }, craft: 4 },
};
export function prebuilt(shop, name, board, local = false) {
  const { levels, craft } = BUILDS[name];
  let s = { ...shop, xp: Object.fromEntries(Object.keys(WORKSHOP_TYPES[shop.type].crafts).map(c => [c, WS.craftWork(craft)])) };
  for (const [line, n] of Object.entries(levels)) for (let k = 0; k < n; k++) s = withNext(s, line, board, local);
  return s;
}

/** Preis der nächsten Stufe mit Material zum heutigen Preis (nicht lieferbares zum dreifachen Grundpreis) */
export function upgradeCost(shop, line, board) {
  const next = WS.nextLevel(shop, line);
  return next.gold + Object.entries(next.items).reduce((a, [i, n]) => {
    const c = unitCost(board, shop.port, i, false);
    return a + n * (Number.isFinite(c) ? c : GOODS[i].base * 3);
  }, 0);
}

/** Gewinn pro Stunde, den die nächste Stufe einer Linie bringt */
export const upgradeGain = (shop, line, board, local = false) =>
  Math.max(0, bestRecipe(withNext(shop, line, board, local), board, local).perHour) - Math.max(0, bestRecipe(shop, board, local).perHour);

/**
 * Nächster Ausbau (Grundlinie). mode: 'nie', 'alles' (gleichmäßig, bis kein Platz mehr ist)
 * oder 'lohnt' (nur wenn er sich in höchstens maxHours Stunden Dauerbetrieb bezahlt macht).
 */
export function nextUpgrade(shop, board, { mode = 'nie', maxHours = 48, local = false } = {}) {
  if (mode === 'nie' || shop.upgrade || WS.levelsUsed(shop) >= WS.WORKSHOP.maxLevels) return null;
  const open = ORDER.filter(l => WS.nextLevel(shop, l)).sort((a, b) => WS.levelOf(shop, a) - WS.levelOf(shop, b));
  if (mode === 'alles') return open[0] ?? null;
  let best = null;
  for (const line of open) {
    const gain = upgradeGain(shop, line, board, local);
    const hours = gain > 0 ? upgradeCost(shop, line, board) / gain : Infinity;
    if (hours <= maxHours && (!best || hours < best.hours)) best = { line, hours };
  }
  return best?.line ?? null;
}
