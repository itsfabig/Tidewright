// =====================================================================
// INSELWIRTSCHAFT: Waren, Bevölkerung, Verbrauch, Produktion und Preise.
//
// Reine Logik ohne DOM und ohne Netzwerk. Der Weltserver hält den
// Zustand im Arbeitsspeicher und rückt ihn jede Sekunde vor, der Browser
// rechnet damit nur Preise vorab aus.
//
// Grundidee (wie in Port Royale, aber in Echtzeit):
//  * Jede Insel hat eine Bevölkerung. Sie verbraucht pro Minute Nahrung
//    (Fisch oder Getreide), Holz, Bauteile, Munition und Luxuswaren.
//  * Jede Insel stellt ihre Spezialwaren her. Manche brauchen dafür
//    Rohstoffe (Planken aus Holz, Rum aus Zucker). Fehlt der Rohstoff,
//    steht die Produktion.
//  * Jede Ware liegt als echter Bestand im Hafen. Der Preis ergibt sich
//    nur aus diesem Bestand. Ware kommt nur woanders an, wenn ein Schiff
//    sie hinbringt. Wird eine Route blockiert, leert sich das Lager am
//    Ziel und der Preis steigt.
//  * Satte Inseln wachsen und produzieren mehr, hungernde schrumpfen.
//    Bevölkerung und Bestände haben Grenzen, damit nichts kippt.
//
// Alle Raten gelten pro 1000 Einwohner und Minute.
// =====================================================================

import { unitPrice, buyTotal, sellTotal } from '../port/rules.js';
import { MAP } from './map.js';

/** Waren: Name, Kategorie und Grundpreis (wie item_types in der Datenbank) */
export const GOODS = {
  fisch: { name: 'Fisch', category: 'nahrung', base: 4 },
  getreide: { name: 'Getreide', category: 'nahrung', base: 5 },
  holz: { name: 'Holz', category: 'rohstoff', base: 6 },
  eisen: { name: 'Eisen', category: 'rohstoff', base: 14 },
  hanf: { name: 'Hanf', category: 'rohstoff', base: 5 },
  planken: { name: 'Planken', category: 'bauteil', base: 12 },
  segeltuch: { name: 'Segeltuch', category: 'bauteil', base: 10 },
  zucker: { name: 'Zucker', category: 'handelsware', base: 15 },
  rum: { name: 'Rum', category: 'handelsware', base: 28 },
  tabak: { name: 'Tabak', category: 'handelsware', base: 22 },
  proviant: { name: 'Proviant', category: 'proviant', base: 3 },
  rundkugel: { name: 'Rundkugel', category: 'munition', base: 1 },
  kettenkugel: { name: 'Kettenkugel', category: 'munition', base: 2 },
  kartaetsche: { name: 'Kartätsche', category: 'munition', base: 1 },
};

/** Diese Kategorien kommen in den Laderaum (Munition und Proviant haben eigene Räume) */
export const CARGO_CATEGORIES = new Set(['nahrung', 'rohstoff', 'bauteil', 'handelsware']);
export const isCargo = item => CARGO_CATEGORIES.has(GOODS[item]?.category);

const FOOD = ['fisch', 'getreide'];
const LUXURY = ['zucker', 'rum', 'tabak'];

/** Grundbedarf jeder Insel (pro 1000 Einwohner und Minute) */
export const DEMAND = {
  food: 4,                                  // Fisch und Getreide, gegenseitig austauschbar
  holz: 1.2, planken: 0.3, segeltuch: 0.25, eisen: 0.2, hanf: 0.2,
  proviant: 0.4, rundkugel: 2, kettenkugel: 0.5, kartaetsche: 0.5,
  zucker: 0.5, rum: 0.5, tabak: 0.5,        // Luxus: fehlt er, wächst die Insel nicht
};

/**
 * Charakter der Inseln: Startbevölkerung, Grenzen, Produktion (Rate und
 * benötigte Rohstoffe pro Stück) und Aufschläge auf den Bedarf.
 */
export const ISLAND_ECONOMY = {
  port_royal: {
    pop: 3000, popMin: 1200, popMax: 6000, luxury: 1.5,
    produce: [
      { item: 'rum', rate: 2.5, needs: { zucker: 1 } },
      { item: 'proviant', rate: 4, needs: { getreide: 0.5, fisch: 0.5 } },
    ],
  },
  eichenholm: {
    pop: 1500, popMin: 600, popMax: 3500,
    produce: [
      { item: 'holz', rate: 14 },
      { item: 'planken', rate: 4, needs: { holz: 1 } },
      { item: 'hanf', rate: 5 },
    ],
  },
  eisenfels: {
    pop: 1500, popMin: 600, popMax: 3500,
    produce: [
      { item: 'eisen', rate: 8 },
      { item: 'rundkugel', rate: 25, needs: { eisen: 0.08, holz: 0.04 } },
      { item: 'kettenkugel', rate: 6, needs: { eisen: 0.15 } },
      { item: 'kartaetsche', rate: 6, needs: { eisen: 0.1 } },
    ],
  },
  zuckerbucht: {
    pop: 1800, popMin: 700, popMax: 4000,
    produce: [
      { item: 'zucker', rate: 9 },
      { item: 'tabak', rate: 6 },
      { item: 'getreide', rate: 8 },
    ],
  },
  fischerhuk: {
    pop: 1600, popMin: 650, popMax: 3800,
    produce: [
      { item: 'fisch', rate: 16 },
      { item: 'getreide', rate: 4 },
      { item: 'segeltuch', rate: 3, needs: { hanf: 1.5 } },
    ],
  },
};

/** Stellschrauben der Wirtschaft */
export const ECONOMY_RULES = {
  rateScale: 0.6,        // alle Raten oben mal diesem Faktor (Stellschraube für das Tempo)
  targetMinutes: 35,     // Normalbestand = so viele Minuten Umsatz (Verbrauch + Produktion)
  minTarget: 30,         // ... aber mindestens so viele Stück
  capFactor: 3,          // Obergrenze = 3 x Normalbestand, darüber stoppt die Produktion
  spoilRate: 0.05,       // Überbestand verdirbt mit 5 % pro Minute
  growth: 0.002,         // satte Insel wächst bis 0,2 % pro Minute
  decline: 0.004,        // hungernde Insel schrumpft bis 0,4 % pro Minute
  hungerAt: 0.6,         // unter 60 % Nahrungsversorgung beginnt der Hunger
  fedAt: 0.9,            // ab 90 % wächst die Insel
};
const ER = ECONOMY_RULES;

const k = port => port.pop / 1000 * ER.rateScale;

/** Bedarf einer Ware pro Minute in diesem Hafen (Nahrung je Sorte: die Hälfte) */
function demandPerMin(id, port, item) {
  const def = ISLAND_ECONOMY[id];
  let d = FOOD.includes(item) ? DEMAND.food / 2 : DEMAND[item] ?? 0;
  if (LUXURY.includes(item)) d *= def.luxury ?? 1;
  // Rohstoffe der eigenen Produktion zählen mit
  for (const r of def.produce) if (r.needs?.[item]) d += r.rate * r.needs[item];
  return d * k(port);
}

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

/** Neuer Wirtschaftszustand: alle Lager auf Normalbestand, Erzeuger etwas voller */
export function createEconomy(map = MAP) {
  const eco = { version: 1, time: 0, ports: {} };
  for (const isl of map.islands) {
    const def = ISLAND_ECONOMY[isl.id];
    eco.ports[isl.id] = { pop: def.pop, foodSat: 1, luxSat: 1, stock: {} };
  }
  for (const id in eco.ports) {
    for (const item in GOODS) {
      const produced = ISLAND_ECONOMY[id].produce.some(r => r.item === item);
      eco.ports[id].stock[item] = targetStock(eco, id, item) * (produced ? 1.5 : 1);
    }
  }
  return eco;
}

/** Gespeicherten Zustand übernehmen (fehlende Häfen oder Waren bekommen Startwerte) */
export function restoreEconomy(saved, map = MAP) {
  const eco = createEconomy(map);
  if (!saved || typeof saved !== 'object' || !saved.ports) return eco;
  eco.time = Number(saved.time) || 0;
  for (const id in eco.ports) {
    const s = saved.ports[id];
    if (!s) continue;
    const def = ISLAND_ECONOMY[id], port = eco.ports[id];
    if (Number.isFinite(s.pop)) port.pop = Math.min(def.popMax, Math.max(def.popMin, s.pop));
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
 * Bevölkerung anpassen. Verändert `eco` direkt.
 */
export function stepEconomy(eco, dtMin) {
  eco.time += dtMin;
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
      const want = rate * kk * (LUXURY.includes(item) ? def.luxury ?? 1 : 1);
      const got = consume(port, item, want);
      if (LUXURY.includes(item)) lux += want > 0 ? got / want : 1;
    }
    // Weich mitteln, damit ein einzelner Takt nichts umwirft
    const a = Math.min(1, dtMin / 2);
    port.foodSat += (foodSat - port.foodSat) * a;
    port.luxSat += (lux / LUXURY.length - port.luxSat) * a;

    // 4) Bevölkerung
    if (port.foodSat >= ER.fedAt) port.pop *= 1 + ER.growth * (0.3 + 0.7 * port.luxSat) * dtMin;
    else if (port.foodSat < ER.hungerAt) port.pop *= 1 - ER.decline * (1 - port.foodSat / ER.hungerAt) * dtMin;
    port.pop = Math.min(def.popMax, Math.max(def.popMin, port.pop));

    // 5) Überbestand verdirbt langsam
    for (const item in GOODS) {
      const cap = capStock(eco, id, item);
      if (port.stock[item] > cap) port.stock[item] -= (port.stock[item] - cap) * Math.min(1, ER.spoilRate * dtMin);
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

/** Stückpreise aller Häfen (Preistafel im Hafen, Routenwahl der Händler und Bots) */
export function priceBoard(eco) {
  const board = {};
  for (const id in eco.ports) {
    board[id] = {};
    for (const item in GOODS) {
      const m = marketRow(eco, id, item);
      board[id][item] = { buy: m.stock > 0 ? buyTotal(m, 1) : null, sell: sellTotal(m, 1), stock: m.stock, target: m.target };
    }
  }
  return board;
}

/** Kurzinfo über eine Insel für die Oberfläche */
export function islandInfo(eco, id) {
  const p = eco.ports[id];
  return { pop: Math.round(p.pop), food: Math.round(p.foodSat * 100), luxury: Math.round(p.luxSat * 100) };
}

export { unitPrice };
