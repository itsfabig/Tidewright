// Tests der Spieler-Simulation: KI-Spieler in der echten Spielwelt, vorgespult.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate, castStyles, parseArgs } from '../scripts/spieler-sim.mjs';
import { nextUpgrade, bestSite, bestRecipe, limits } from '../scripts/ki/werkstatt.mjs';
import { summarize, printReport } from '../scripts/ki/auswertung.mjs';
import { startServer } from '../server/index.mjs';
import { createShop } from '../src/craft/workshop.js';
import { ISLANDS, WORKSHOP } from '../src/config/wirtschaft.js';
import * as Eco from '../src/world/economy.js';

const board = () => Object.fromEntries(Object.entries(Eco.priceBoard(Eco.createEconomy())).map(([p, prices]) => [p, { prices }]));

test('Mischung: Spieler verteilen sich im Verhältnis auf die Stile', () => {
  const list = castStyles(20, { haendler: 1, pirat: 3 });
  assert.equal(list.length, 20);
  assert.equal(list.filter(s => s === 'pirat').length, 15);
  assert.deepEqual(castStyles(3, { haendler: 0 }), []);
});

test('Kommandozeile: Optionen werden gelesen, Unsinn abgelehnt', () => {
  assert.deepEqual(parseArgs(['12', '--mix', 'haendler=2,cozy=3', '--startwert', '7']), { hours: 12, mix: { haendler: 2, cozy: 3 }, seed: 7, players: 5 });
  assert.ok(parseArgs(['--mix', 'admiral=2']).error);
  assert.ok(parseArgs(['--spieler', 'viele']).error);
  assert.ok(parseArgs(['--ausbau', 'vielleicht']).error);
  assert.ok(parseArgs(['--quatsch']).error);
});

test('Werkstatt-Planung: Standort, Preisgrenzen und Ausbau', () => {
  const b = board(), site = bestSite(b);
  assert.ok(Object.hasOwn(ISLANDS, site.port));
  const shop = createShop(1, site.port, site.type), e = bestRecipe(shop, b);
  const lim = limits({ ...e, value: e.value * 2 });
  for (const [i, p] of Object.entries(lim.buy)) assert.ok(p > e.costs[i], 'Einkaufsgrenze über den Kosten');
  assert.equal(limits({ ...e, value: 0.01 }), null, 'Ein Verlustgeschäft bekommt keine Preisgrenzen');
  assert.equal(nextUpgrade(shop, b, { mode: 'nie' }), null);
  assert.equal(nextUpgrade(shop, b, { mode: 'alles' }), 't1');
  assert.equal(nextUpgrade({ ...shop, nodes: Object.keys(WORKSHOP.tree) }, b, { mode: 'alles' }), null);
});

test('Server ohne eigene Uhr: Zeit läuft nur über advance(), auch für Werkstätten', async () => {
  const s = await startServer({ manual: true, log: () => {}, world: { npcs: false } });
  s.advance(90);
  assert.ok(Math.abs(s.world.state.time - 90) < 0.01);
  assert.ok(s.world.economy.time > 1.4);
  const v = await s.workshops.view({ workshopGet: async () => null }, 'x');
  assert.equal(v.now, 90000);
});

test('KI-Spieler segeln, handeln und bauen Werkstätten, und derselbe Startwert ergibt denselben Lauf', async () => {
  const opts = { hours: 0.6, mix: { haendler: 1, handwerker: 1, pirat: 1, cozy: 1 }, players: 4, seed: 3, alwaysOn: true };
  const [a, b] = [await simulate(opts), await simulate(opts)];
  assert.ok(a.players.reduce((n, p) => n + p.trips, 0) >= 6, 'es wird gesegelt');
  assert.ok(a.players.some(p => p.flow.verkauf > 0), 'es wird verkauft');
  for (const p of a.players) assert.ok(p.gold >= 0 && Number.isInteger(p.gold));
  const last = r => ({ gold: r.samples.at(-1).gold, players: r.players.map(p => [p.gold, p.trips, p.flow]) });
  assert.deepEqual(last(a), last(b));
  // Kontrolle der Buchführung: Startgold plus alle Flüsse ergibt das Gold am Ende
  for (const p of a.players) assert.equal(500 + Object.values(p.flow).reduce((x, y) => x + y, 0), p.gold);
  const z = summarize(a);
  assert.equal(z.gold.start, 2000);
  const log = console.log;
  try { console.log = () => {}; printReport(a); } finally { console.log = log; }
});
