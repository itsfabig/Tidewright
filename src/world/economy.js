// =====================================================================
// INSELWIRTSCHAFT: Waren, Bevölkerung, Verbrauch, Produktion und Preise.
//
// Reine Logik ohne DOM und ohne Netzwerk. Der Weltserver hält den
// Zustand im Arbeitsspeicher und rückt ihn jede Sekunde vor, der Browser
// rechnet damit nur Preise vorab aus.
//
// Grundidee (wie in Port Royale, aber in Echtzeit):
//  * Jede Insel hat eine Bevölkerung. Sie verbraucht pro Minute Nahrung
//    (Fisch oder Getreide), Holz, Bauteile, Werkzeug, Munition und
//    Luxuswaren.
//  * Jede Insel hat Schwerpunkte in ihrer Produktion. Weiterverarbeitung
//    braucht Rohstoffe nach denselben Rezepten wie die Werkstätten der
//    Spieler (Planken aus Holz, Eisen aus Erz und Holzkohle). Fehlt der
//    Rohstoff, steht die Produktion.
//  * Jede Ware liegt als echter Bestand im Hafen. Der Preis ergibt sich
//    nur aus diesem Bestand. Ware kommt nur woanders an, wenn ein Schiff
//    sie hinbringt. Wird eine Route blockiert, leert sich das Lager am
//    Ziel und der Preis steigt.
//  * Satte Inseln wachsen und produzieren mehr, hungernde schrumpfen.
//    Bevölkerung und Bestände haben Grenzen, damit nichts kippt.
//
// Alle Raten gelten pro 1000 Einwohner und Minute. Die Zahlen stehen in
// src/config/wirtschaft.js.
// =====================================================================

import { FORT } from '../config/truppen.js';
import { unitPrice, buyTotal, sellTotal } from '../port/rules.js';
import { MAP } from './map.js';

import * as CFG from '../config/wirtschaft.js';

/** Waren, Rezepte und Bedarf stehen in src/config/wirtschaft.js */
export const GOODS = CFG.GOODS;
export const RECIPES = CFG.RECIPES;
export const DEMAND = CFG.DEMAND;
export const ECONOMY_RULES = CFG.ECONOMY_RULES;
export const MOOD = CFG.MOOD;

/** Diese Kategorien kommen in den Laderaum (Munition und Proviant haben eigene Räume) */
export const CARGO_CATEGORIES = new Set(['nahrung', 'rohstoff', 'bauteil', 'handelsware']);
export const isCargo = item => CARGO_CATEGORIES.has(GOODS[item]?.category);

const FOOD = Object.keys(GOODS).filter(g => GOODS[g].category === 'nahrung');
const LUXURY = Object.keys(GOODS).filter(g => GOODS[g].luxury);

/** Rohstoffe pro hergestelltem Stück (aus dem Rezept), leer bei Rohstoffen */
export const needsPerUnit = item => {
  const r = RECIPES[item];
  return r ? Object.fromEntries(Object.entries(r.in).map(([i, n]) => [i, n / r.out])) : null;
};

/**
 * Charakter der Inseln aus der Konfiguration: Startbevölkerung, Grenzen,
 * Produktion (Rate und benötigte Rohstoffe pro Stück).
 */
export const ISLAND_ECONOMY = Object.fromEntries(Object.entries(CFG.ISLANDS).map(([id, def]) => [id, {
  ...def,
  produce: Object.entries(def.produce).map(([item, rate]) => ({ item, rate, needs: needsPerUnit(item) })),
}]));
const ER = ECONOMY_RULES;

const k = port => port.pop / 1000 * ER.rateScale;

/** Bedarf einer Ware pro Minute in diesem Hafen (Nahrung je Sorte: die Hälfte) */
function demandPerMin(id, port, item) {
  const def = ISLAND_ECONOMY[id];
  let d = FOOD.includes(item) ? DEMAND.food / 2 : DEMAND[item] ?? 0;
  if (LUXURY.includes(item)) d *= def.luxury ?? 1;
  // Rohstoffe der eigenen Produktion zählen mit
  for (const r of def.produce) if (r.needs?.[item]) d += r.rate * r.needs[item];
  return d * k(port) + shopDemand(port, item);
}

/** Verbraucht diese Insel die Ware selbst (Einwohner oder eigene Produktion)? */
export const needed = (eco, id, item) => demandPerMin(id, eco.ports[id], item) > 0;

/** Rum und Zigarren für die laufenden Werkstätten der Spieler, pro Minute */
const shopDemand = (port, item) => (MOOD.perShopHour[item] ?? 0) / 60 * port.shops;

/** Stimmung, auf die ein Hafen mit seinem heutigen Vorrat zusteuert (-1 bis 1). Es zählt die knappere Ware: Rum ersetzt keine Zigarren */
export function moodGoal(eco, id) {
  return Math.min(...Object.keys(MOOD.perShopHour).map(item => {
    const s = eco.ports[id].stock[item] / targetStock(eco, id, item);
    const m = s >= MOOD.normal ? (s - MOOD.normal) / (MOOD.good - MOOD.normal) : (s - MOOD.normal) / (MOOD.normal - MOOD.bad);
    return Math.min(1, Math.max(-1, m));
  }));
}

/** Tempo einer Werkstatt bei dieser Stimmung (1 = normal). type: Handwerk */
export const moodSpeed = (mood, type) =>
  1 + (mood > 0 ? mood * MOOD.bonus : MOOD.noMalus.includes(type) ? 0 : mood * MOOD.malus);

function productionPerMin(id, port, item) {
  let p = 0;
  for (const r of ISLAND_ECONOMY[id].produce) if (r.item === item) p += r.rate;
  return p * k(port);
}

/** Normalbestand: dort liegt der Preis beim Grundpreis */
export function targetStock(eco, id, item) {
  const port = eco.ports[id];
  const turnover = demandPerMin(id, port, item) + productionPerMin(id, port, item);
  return Math.max(ER.minTarget, Math.round(turnover * ER.targetMinutes));
}
export const capStock = (eco, id, item) => targetStock(eco, id, item) * ER.capFactor;

/** Neuer Wirtschaftszustand mit den Startlagern aus der Konfiguration (gespeicherte Welten behalten ihre) */
export function createEconomy(map = MAP) {
  const eco = { version: 1, time: 0, ports: {} };
  for (const isl of map.islands) {
    const def = ISLAND_ECONOMY[isl.id];
    eco.ports[isl.id] = { pop: def.pop, foodSat: 1, luxSat: 1, mood: 0, shops: 0, stock: {} };       // shops: laufende Werkstätten, meldet der Server
  }
  for (const id in eco.ports) {
    for (const item in GOODS) {
      const { start, produce } = ISLAND_ECONOMY[id];
      eco.ports[id].stock[item] = targetStock(eco, id, item) * (start[item] ?? (produce.some(r => r.item === item) ? 1.5 : 1));
    }
  }
  return eco;
}

/** Gespeicherten Zustand übernehmen (fehlende Häfen oder Waren bekommen Startwerte) */
export function restoreEconomy(saved, map = MAP) {
  const eco = createEconomy(map);
  if (!saved || typeof saved !== 'object' || !saved.ports) return eco;
  eco.time = Number(saved.time) || 0;
  if (saved.empire) eco.empire = saved.empire;             // Baustellen des Reichs, geprüft in server/empire.mjs
  if (saved.notice) eco.notice = saved.notice;             // Aushang in Windrose, geprüft in server/tradebook.mjs
  if (Number.isFinite(saved.fort?.calmUntil)) eco.fort = { calmUntil: Math.min(saved.fort.calmUntil, eco.time + FORT.calmMinutes) };      // eroberte Piratenfestung (server/nests.mjs)
  for (const id in eco.ports) {
    const s = saved.ports[id];
    if (!s) continue;
    const def = ISLAND_ECONOMY[id], port = eco.ports[id];
    if (Number.isFinite(s.pop)) port.pop = Math.min(def.popMax, Math.max(def.popMin, s.pop));
    if (Number.isFinite(s.mood)) port.mood = Math.min(1, Math.max(-1, s.mood));
    for (const item in GOODS) {
      const v = s.stock?.[item];
      if (Number.isFinite(v) && v >= 0) port.stock[item] = v;
    }
  }
  return eco;
}

/** Nimmt bis zu `want` Stück aus dem Lager. Rückgabe: tatsächlich genommen */
function consume(port, item, want) {
  const got = Math.min(want, port.stock[item]);
  port.stock[item] -= got;
  return got;
}

/**
 * Wirtschaft um dtMin Minuten vorrücken: produzieren, verbrauchen,
 * Bevölkerung anpassen. Verändert `eco` direkt. players: Spieler, die gerade online sind.
 */
export function stepEconomy(eco, dtMin, players = 0) {
  eco.time += dtMin;
  const supply = ER.portSupply, refill = 1 - Math.exp(-dtMin * Math.min(supply.max, supply.perPlayer * players));
  for (const id in eco.ports) {
    const port = eco.ports[id], def = ISLAND_ECONOMY[id], kk = k(port) * dtMin;

    // 1) Produktion: satte Inseln arbeiten mehr. Rohstoffe und Lagerplatz begrenzen.
    const prodFactor = 0.6 + 0.4 * port.foodSat;
    for (const r of def.produce) {
      let amount = r.rate * kk * prodFactor;
      amount = Math.min(amount, Math.max(0, capStock(eco, id, r.item) - port.stock[r.item]));
      for (const [inp, per] of Object.entries(r.needs ?? {})) amount = Math.min(amount, port.stock[inp] / per);
      if (amount <= 0) continue;
      for (const [inp, per] of Object.entries(r.needs ?? {})) port.stock[inp] = Math.max(0, port.stock[inp] - amount * per);
      port.stock[r.item] += amount;
    }

    // 2) Nahrung: Fisch und Getreide ersetzen sich, genommen wird anteilig zum Vorrat
    const foodNeed = DEMAND.food * kk;
    const fs = FOOD.map(f => port.stock[f]), total = fs[0] + fs[1];
    let eaten = 0;
    if (total > 0) FOOD.forEach((f, i) => { eaten += consume(port, f, foodNeed * fs[i] / total); });
    if (eaten < foodNeed) FOOD.forEach(f => { eaten += consume(port, f, foodNeed - eaten); });
    const foodSat = foodNeed > 0 ? eaten / foodNeed : 1;

    // 3) Übriger Bedarf, Luxus zählt für das Wachstum
    let lux = 0;
    for (const [item, rate] of Object.entries(DEMAND)) {
      if (item === 'food') continue;
      const want = rate * kk * (LUXURY.includes(item) ? def.luxury ?? 1 : 1) + shopDemand(port, item) * dtMin;
      const got = consume(port, item, want);
      if (LUXURY.includes(item)) lux += want > 0 ? got / want : 1;
    }
    // Weich mitteln, damit ein einzelner Takt nichts umwirft
    const a = Math.min(1, dtMin / 2);
    port.foodSat += (foodSat - port.foodSat) * a;
    port.luxSat += (lux / LUXURY.length - port.luxSat) * a;

    // Die Stimmung folgt dem Vorrat langsam: Kurze Lücken schaden nicht, Lieferungen helfen schneller
    const goal = moodGoal(eco, id);
    port.mood = goal < port.mood ? Math.max(goal, port.mood - dtMin / MOOD.fallMinutes) : Math.min(goal, port.mood + dtMin / MOOD.riseMinutes);

    // 4) Bevölkerung
    if (port.foodSat >= ER.fedAt) port.pop *= 1 + ER.growth * (0.3 + 0.7 * port.luxSat) * dtMin;
    else if (port.foodSat < ER.hungerAt) port.pop *= 1 - ER.decline * (1 - port.foodSat / ER.hungerAt) * dtMin;
    port.pop = Math.min(def.popMax, Math.max(def.popMin, port.pop));

    // 5) Überbestand verdirbt langsam
    for (const item in GOODS) {
      const cap = capStock(eco, id, item);
      if (port.stock[item] > cap) port.stock[item] -= (port.stock[item] - cap) * Math.min(1, ER.spoilRate * dtMin);
    }

    // 6) Nachschub für die Spieler: Kugeln und Proviant
    if (refill > 0) for (const item in GOODS) {
      if (!supply.categories.includes(GOODS[item].category)) continue;
      const gap = targetStock(eco, id, item) * supply.upTo - port.stock[item];
      if (gap > 0) port.stock[item] += gap * refill;
    }
  }
}

/** Eine Marktzeile im Format von src/port/rules.js (buyTotal, sellTotal) */
export function marketRow(eco, id, item) {
  const g = GOODS[item];
  return {
    item, name: g.name, category: g.category, base: g.base, factor: 1,
    stock: Math.floor(eco.ports[id].stock[item]), target: targetStock(eco, id, item),
    produced: ISLAND_ECONOMY[id].produce.some(r => r.item === item),
  };
}

/** Der ganze Markt eines Hafens */
export const marketView = (eco, id) => Object.keys(GOODS).map(item => marketRow(eco, id, item));

/** Preis für qty Stück. Rückgabe: Gold oder null, wenn nicht genug da ist */
export function quoteBuy(eco, id, item, qty) {
  const m = marketRow(eco, id, item);
  return qty > 0 && m.stock >= qty ? buyTotal(m, qty) : null;
}
export const quoteSell = (eco, id, item, qty) => sellTotal(marketRow(eco, id, item), qty);

/** Kaufen: Ware verlässt das Lager. Rückgabe: Preis (wirft, wenn zu wenig da ist) */
export function buy(eco, id, item, qty) {
  const cost = quoteBuy(eco, id, item, qty);
  if (cost == null) throw new Error(`Nicht genug ${GOODS[item]?.name ?? item} in ${id}`);
  eco.ports[id].stock[item] -= qty;
  return cost;
}

/** Verkaufen: Ware kommt ins Lager. Rückgabe: Erlös */
export function sell(eco, id, item, qty) {
  const gold = quoteSell(eco, id, item, qty);
  eco.ports[id].stock[item] += qty;
  return gold;
}

/** Stückpreise zu einer Marktzeile */
export const quotesOf = m => ({ buy: m.stock > 0 ? buyTotal(m, 1) : null, sell: sellTotal(m, 1), stock: m.stock, target: m.target });

/** Stückpreise aller Häfen von jetzt (Beobachter, Simulation). Spieler sehen nur ihr Handelsbuch, src/trade/book.js */
export function priceBoard(eco) {
  const board = {};
  for (const id in eco.ports) {
    board[id] = {};
    for (const item in GOODS) {
      board[id][item] = quotesOf(marketRow(eco, id, item));
    }
  }
  return board;
}

/** Kurzinfo über eine Insel für die Oberfläche */
export function islandInfo(eco, id) {
  const p = eco.ports[id];
  // Stimmung: Tempo der Werkstätten jetzt und wohin es geht, dazu Vorrat und Verbrauch pro Stunde
  const mood = {
    now: +p.mood.toFixed(3), goal: +moodGoal(eco, id).toFixed(3), shops: p.shops,
    goods: Object.keys(MOOD.perShopHour).map(item => ({
      item, stock: Math.floor(p.stock[item]), target: targetStock(eco, id, item), perHour: Math.round(demandPerMin(id, p, item) * 60),
    })),
  };
  return { pop: Math.round(p.pop), food: Math.round(p.foodSat * 100), luxury: Math.round(p.luxSat * 100), mood };
}

export { unitPrice };
