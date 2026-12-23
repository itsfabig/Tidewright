// Tests der Inselwirtschaft: Verbrauch, Produktion, Bevölkerung und Preise.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';

const price = (eco, port, item) => Eco.priceBoard(eco)[port][item].sell;   // Ankaufpreis: gibt es auch bei leerem Lager
const run = (eco, minutes, every = null) => {
  for (let m = 0; m < minutes; m++) { every?.(eco); Eco.stepEconomy(eco, 1); }
};

test('Jede Insel erzeugt etwas und braucht etwas anderes', () => {
  const eco = Eco.createEconomy();
  const ids = Object.keys(eco.ports);
  assert.equal(ids.length, MAP.islands.length);
  for (const id of ids) {
    const made = Eco.marketView(eco, id).filter(m => m.produced).map(m => m.item);
    assert.ok(made.length >= 2, `${id} stellt etwas her`);
  }
  // Nichts kommt an: Zucker wird in Port Royal knapp, in der Zuckerbucht stapelt er sich
  const prBefore = price(eco, 'port_royal', 'zucker'), zbBefore = price(eco, 'zuckerbucht', 'zucker');
  run(eco, 60);
  assert.ok(price(eco, 'port_royal', 'zucker') > prBefore, 'ohne Lieferung steigt der Preis');
  assert.ok(price(eco, 'zuckerbucht', 'zucker') <= zbBefore, 'beim Erzeuger nicht');
});

test('Blockade: wo die Ware nicht mehr ankommt, steigt der Preis, Lieferung senkt ihn', () => {
  const free = Eco.createEconomy(), blocked = Eco.createEconomy();
  // Ein Händler bringt jede Minute Fisch nach Eisenfels, im zweiten Fall nicht mehr
  run(free, 45, e => Eco.sell(e, 'eisenfels', 'fisch', 8));
  run(blocked, 45);
  const a = price(free, 'eisenfels', 'fisch'), b = price(blocked, 'eisenfels', 'fisch');
  assert.ok(b > a, `blockiert ${b} Gold, beliefert ${a} Gold`);
});

test('Hunger lässt die Insel schrumpfen, aber nie unter die Untergrenze', () => {
  const eco = Eco.createEconomy();
  const port = eco.ports.eisenfels, start = port.pop;
  for (let m = 0; m < 600; m++) {
    port.stock.fisch = 0; port.stock.getreide = 0;
    Eco.stepEconomy(eco, 1);
  }
  assert.ok(port.pop < start, 'Bevölkerung schrumpft');
  assert.equal(port.pop, Eco.ISLAND_ECONOMY.eisenfels.popMin);
  assert.ok(port.foodSat < 0.1);
});

test('Gute Versorgung lässt die Insel wachsen, bis zur Obergrenze', () => {
  const eco = Eco.createEconomy();
  const port = eco.ports.port_royal;
  const fill = e => { for (const item in Eco.GOODS) e.ports.port_royal.stock[item] = Eco.targetStock(e, 'port_royal', item) * 2; };
  run(eco, 120, fill);
  assert.ok(port.pop > Eco.ISLAND_ECONOMY.port_royal.pop);
  run(eco, 20000, fill);
  assert.equal(port.pop, Eco.ISLAND_ECONOMY.port_royal.popMax);
});

test('Lager haben Grenzen: Produktion stoppt am Deckel, Überbestand verdirbt', () => {
  const eco = Eco.createEconomy();
  run(eco, 600);
  for (const id in eco.ports) {
    for (const item in Eco.GOODS) {
      const v = eco.ports[id].stock[item];
      assert.ok(v >= 0, `${id}/${item} nicht negativ`);
      assert.ok(v <= Eco.capStock(eco, id, item) + 1, `${id}/${item} höchstens am Deckel`);
    }
  }
  eco.ports.fischerhuk.stock.rum = Eco.capStock(eco, 'fischerhuk', 'rum') * 3;
  run(eco, 30);
  assert.ok(eco.ports.fischerhuk.stock.rum < Eco.capStock(eco, 'fischerhuk', 'rum') * 2);
});

test('Kaufen und sofort wieder Verkaufen bringt nie Gewinn, leeres Lager verkauft nichts', () => {
  const eco = Eco.createEconomy();
  for (const q of [1, 10, 40]) {
    const cost = Eco.buy(eco, 'port_royal', 'rum', q);
    const back = Eco.sell(eco, 'port_royal', 'rum', q);
    assert.ok(back < cost, `${q}: ${cost} bezahlt, ${back} zurück`);
  }
  eco.ports.port_royal.stock.rum = 3;
  assert.equal(Eco.quoteBuy(eco, 'port_royal', 'rum', 5), null);
  assert.throws(() => Eco.buy(eco, 'port_royal', 'rum', 5));
});

test('Gespeicherter Zustand wird übernommen, Unsinn wird verworfen', () => {
  const eco = Eco.createEconomy();
  run(eco, 30);
  const back = Eco.restoreEconomy(JSON.parse(JSON.stringify(eco)));
  assert.equal(back.time, eco.time);
  assert.equal(back.ports.port_royal.stock.rum, eco.ports.port_royal.stock.rum);
  const bad = Eco.restoreEconomy({ ports: { port_royal: { pop: 1e12, stock: { rum: -5, gold: 3 } } } });
  assert.equal(bad.ports.port_royal.pop, Eco.ISLAND_ECONOMY.port_royal.popMax);
  assert.ok(bad.ports.port_royal.stock.rum >= 0);
  assert.equal(bad.ports.port_royal.stock.gold, undefined);
  assert.ok(Eco.restoreEconomy(null).ports.eisenfels);
});

test('Viele Spieler: Der Hafen füllt Kugeln und Proviant selbst nach, aber nur bis zum halben Normalbestand', () => {
  const after = (players, minutes) => {
    const eco = Eco.createEconomy(), stock = eco.ports.zuckerbucht.stock;
    for (const i of ['rundkugel', 'proviant', 'eisen']) stock[i] = 0;
    for (let m = 0; m < minutes; m++) Eco.stepEconomy(eco, 1, players);
    return i => stock[i] / Eco.targetStock(eco, 'zuckerbucht', i);
  };
  const none = after(0, 60), some = after(20, 60), many = after(60, 60), long = after(1000, 600);
  for (const i of ['rundkugel', 'proviant']) {
    assert.ok(none(i) < 0.01, `${i}: ohne Spieler kommt nur, was Händler bringen`);
    assert.ok(some(i) > 0.2 && many(i) > some(i), `${i}: mehr Spieler, mehr Nachschub`);
    assert.ok(long(i) <= 0.51, `${i}: nie mehr als die Hälfte`);
  }
  assert.ok(many('eisen') < 0.01, 'andere Waren bringen weiter nur Schiffe');
});
