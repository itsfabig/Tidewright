// =====================================================================
// KI-SPIELER, Werkstatt-Entscheidungen: Standort, Rezept, Preisgrenzen
// des Verwalters und Ausbau. Reine Rechnung mit dem, was ein Spieler im
// Hafenfenster sieht (Preistafel, Markt, eigene Werkstätten).
// =====================================================================

import { GOODS, WORKSHOP_TYPES } from '../../src/config/wirtschaft.js';
import * as WS from '../../src/craft/workshop.js';
import { buyTotal, sellTotal } from '../../src/port/rules.js';

const LOT = 30;                  // mit dieser Menge werden Preise verglichen
const HAUL = 0.9;                // eigene Fahrt kostet Zeit: Preise anderswo zählen nur zu 90 %

/** Marktzeile aus der Preistafel, wie sie src/port/rules.js braucht */
export const rowAt = (board, port, item) => {
  const p = board[port].prices[item];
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
  const value = unitValue(board, shop.port, item, local);
  const costs = Object.fromEntries(Object.keys(b.in).map(i => [i, unitCost(board, shop.port, i, local)]));
  const cost = Object.entries(b.in).reduce((a, [i, n]) => a + costs[i] * n, 0);
  const profit = value * (b.out + b.bonus) - cost - b.wage;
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
  const k = Math.sqrt((e.value * out - e.batch.wage) / e.cost);
  if (!(k > 1)) return null;
  return {
    // So viel ist ein Rohstoff dem Spieler höchstens wert, wenn er die Ware selbst verkauft
    worth: Object.fromEntries(Object.entries(e.costs).map(([i, c]) => [i, c * k * k])),
    buy: Object.fromEntries(Object.entries(e.costs).map(([i, c]) => [i, WS.cleanPrice(c * k)])),
    sell: WS.cleanPrice((e.cost * k + e.batch.wage) / out),
  };
}

const ORDER = ['t1', 'h1', 't2', 'h2', 't3', 'l1', 'l2', 'h3', 't4', 'l3', 'l4'];

/** Preis eines Ausbaus mit Material zum heutigen Preis (nicht lieferbares zum dreifachen Grundpreis) */
export function upgradeCost(node, board, port) {
  const def = WS.TREE[node];
  return def.gold + Object.entries(def.items).reduce((a, [i, n]) => {
    const c = unitCost(board, port, i, false);
    return a + n * (Number.isFinite(c) ? c : GOODS[i].base * 3);
  }, 0);
}

/**
 * Nächster Ausbau. mode: 'nie', 'alles' (der Reihe nach) oder 'lohnt' (nur wenn er
 * sich in höchstens maxHours Stunden Dauerbetrieb bezahlt macht).
 */
export function nextUpgrade(shop, board, { mode = 'nie', maxHours = 40 } = {}) {
  if (mode === 'nie' || shop.upgrade) return null;
  const open = ORDER.filter(n => !shop.nodes.includes(n) && !WS.missingNeeds(shop, n).length);
  if (mode === 'alles') return open[0] ?? null;
  const now = Math.max(0, bestRecipe(shop, board).perHour);
  let best = null;
  for (const n of open) {
    const gain = bestRecipe({ ...shop, nodes: [...shop.nodes, n] }, board).perHour - now;
    const hours = gain > 0 ? upgradeCost(n, board, shop.port) / gain : Infinity;
    if (hours <= maxHours && (!best || hours < best.hours)) best = { n, hours };
  }
  return best?.n ?? null;
}
