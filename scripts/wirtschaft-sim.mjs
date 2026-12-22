// =====================================================================
// WIRTSCHAFTS-SIMULATION: Was bringen Werkstätten mit Dauerproduktion?
//
// Lässt die Welt mit NPC-Händlern und Piraten ohne Browser laufen, erst
// ohne und dann mit Werkstätten, deren Verwalter Rohstoffe am Markt kauft
// und Ware dort verkauft (reine Automatik, niemand segelt). Danach zeigt
// eine Tabelle den Gewinn und was mit den Preisen passiert ist.
//
//   npm run simulation                    6 Stunden, 20 Werkstätten
//   npm run simulation -- 12 --werkstaetten 50 --ausbau
//
// --ausbau: alle Werkstätten mit drei fertigen Linien statt frisch gebaut.
// Jede Werkstatt nimmt den Ort und das Rezept, die gerade den meisten
// Gewinn pro Minute versprechen, und stellt stündlich neu um.
// =====================================================================

import { createWorld } from '../server/world.mjs';
import { managerMarket } from '../server/workshops.mjs';
import { ISLANDS, GOODS, WORKSHOP_TYPES } from '../src/config/wirtschaft.js';
import * as WS from '../src/craft/workshop.js';
import * as Eco from '../src/world/economy.js';
import { prebuilt } from './ki/werkstatt.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : def; };
const HOURS = Number(args[0]) || 6;
const COUNT = opt('--werkstaetten', 20);
const FULL = args.includes('--ausbau');
const START = 1000;              // Gold in jeder Kasse
const f = (n, d = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Zufall mit festem Startwert, damit beide Läufe vergleichbar sind */
function rng(seed) {
  return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}

const boardOf = eco => Object.fromEntries(Object.entries(Eco.priceBoard(eco)).map(([p, prices]) => [p, { prices }]));

/** Bestes Rezept und bester Ort nach Gewinn pro Minute zu heutigen Preisen */
function bestSite(eco, shop, random) {
  let best = null;
  for (const port of shop ? [shop.port] : Object.keys(ISLANDS)) {
    for (const type of shop ? [shop.type] : Object.keys(WORKSHOP_TYPES)) {
      const probe = shop ?? FULL ? prebuilt(WS.createShop(0, port, type), 'tief', boardOf(eco), true) : WS.createShop(0, port, type);
      for (const item of WS.recipesOf(type).filter(r => WS.canMake(probe, r))) {
        const site = WS.siteReport(item, i => Eco.marketRow(eco, port, i), probe);
        const score = (site.perHour ?? -9e5) * (0.6 + 0.8 * random());
        if (!best || score > best.score) best = { port, type, item, score };
      }
    }
  }
  return best;
}

/** Rezept und Preisgrenzen: in der Mitte zwischen heutigem Einkauf und Erlös, damit kein Durchgang Verlust macht */
function setUp(eco, shop, item) {
  shop.recipe = item; shop.buy = {}; shop.sell = {};
  const r = WS.RECIPES[item], b = WS.batchOf(shop, item), fx = WS.effects(shop), n = 5;
  const price = {};
  for (const i of Object.keys(r.in)) price[i] = (Eco.quoteBuy(eco, shop.port, i, r.in[i] * n) ?? Infinity) / (r.in[i] * n) * (1 - fx.buy);
  const cost = Object.entries(b.use).reduce((a, [i, k]) => a + price[i] * k, 0);
  const out = b.out + b.bonus, pay = b.quality * b.master - b.wage;
  const k = Math.sqrt((Eco.quoteSell(eco, shop.port, item, r.out * n) / n / r.out * out * (1 + fx.sell) + pay) / cost);
  if (!(k > 1)) { shop.recipe = null; shop.sell[item] = 0.1; return; }          // lohnt sich gerade nicht: Rest verkaufen
  for (const i in price) shop.buy[i] = WS.cleanPrice(price[i] * k);
  shop.sell[item] = WS.cleanPrice(Math.max(0.1, (cost * k - pay) / out));
}

function simulate(count) {
  const random = rng(4711), world = createWorld({ random }), eco = world.economy;
  const shops = [];
  const history = [];
  for (let min = 0; min < HOURS * 60; min++) {
    if (min === 30) {                                        // erst einspielen lassen
      for (let i = 0; i < count; i++) {
        const b = bestSite(eco, null, random), s = WS.createShop(i + 1, b.port, b.type);
        if (FULL) Object.assign(s, prebuilt(s, 'tief', boardOf(eco), true));
        s.cash = START; setUp(eco, s, b.item); shops.push(s);
      }
    } else if (min > 30 && min % 60 === 30) for (const s of shops) setUp(eco, s, bestSite(eco, s, random).item);
    for (let sec = 0; sec < 60; sec++) {
      for (let t = 0; t < 60; t++) world.tick();
      for (const s of shops) WS.advance(s, 1, managerMarket(eco, s.port));
    }
    if (min % 10 === 0) history.push(Eco.priceBoard(eco));
  }
  // Durchschnittspreis im Verhältnis zum Grundpreis in der zweiten Hälfte
  const late = history.slice(history.length >> 1), level = {};
  for (const item in GOODS) {
    level[item] = {};
    for (const port in ISLANDS) level[item][port] = late.reduce((a, b) => a + b[port][item].sell / 0.9 / GOODS[item].base, 0) / late.length;
  }
  return { shops, level, eco };
}

const base = simulate(0), test = simulate(COUNT);
const hours = HOURS - 0.5;
console.log(`\n${COUNT} Werkstätten${FULL ? ' (voll ausgebaut)' : ''}, ${f(HOURS)} Stunden, nur Verwalter und Inselmarkt\n`);
/** Was die Ware in der Werkstatt noch wert ist, zum heutigen Verkaufspreis */
const stockValue = s => [s.input, s.store].reduce((a, o) => a + Object.entries(o).reduce((b, [i, n]) => b + Eco.quoteSell(test.eco, s.port, i, n), 0), 0);
console.log('Handwerk     Hafen         Gewinn/h  hergestellt        (Gewinn mit Restware zum Verkaufspreis)');
const profits = test.shops.map(s => ({ s, p: (s.cash + stockValue(s) - START) / hours })).sort((a, b) => b.p - a.p);
for (const { s, p } of profits) {
  const made = Object.entries(s.report.made).map(([i, n]) => `${f(n)} ${GOODS[i].name}`).join(', ');
  console.log(`${WORKSHOP_TYPES[s.type].name.padEnd(12)} ${s.port.padEnd(12)} ${f(p, 1).padStart(9)}  ${made || '–'}${s.halt ? `  (steht: ${WS.HALT[s.halt]})` : ''}`);
}
const mid = profits.length ? profits[profits.length >> 1].p : 0;
console.log(`\nGewinn pro Stunde: Mitte ${f(mid, 1)}, bester ${f(profits[0]?.p ?? 0, 1)}, Summe ${f(profits.reduce((a, x) => a + x.p, 0))} Gold`);

console.log('\nPreisniveau hergestellter Waren (100 % = Grundpreis, Schnitt der zweiten Hälfte), ohne -> mit Werkstätten');
console.log('Ware'.padEnd(12) + Object.keys(ISLANDS).map(p => p.padStart(14)).join(''));
for (const item of Object.keys(WS.RECIPES)) {
  console.log(GOODS[item].name.padEnd(12) + Object.keys(ISLANDS).map(p => `${f(base.level[item][p] * 100)} -> ${f(test.level[item][p] * 100)}`.padStart(14)).join(''));
}
console.log('\nEinwohner ohne -> mit: ' + Object.keys(ISLANDS).map(p => `${p} ${f(base.eco.ports[p].pop)} -> ${f(test.eco.ports[p].pop)}`).join(', '));
