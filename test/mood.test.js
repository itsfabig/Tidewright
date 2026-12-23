// Tests zu Rum und Zigarren: Bedarf der Werkstätten, Stimmung der Insel und Rum an Bord.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Eco from '../src/world/economy.js';
import * as WS from '../src/craft/workshop.js';
import { MOOD, SHIP_RUM } from '../src/config/wirtschaft.js';
import { SHIP_TYPES } from '../src/config/schiffe.js';
import { createWorld } from '../server/world.mjs';
import { createWorkshops } from '../server/workshops.mjs';
import { moodName, moodEffect } from '../src/client/port.js';
import { blockadeMoves, createGuild } from '../scripts/ki/gilde.mjs';

const goods = Object.keys(MOOD.perShopHour);
const fill = (eco, id, share) => { for (const i of goods) eco.ports[id].stock[i] = Eco.targetStock(eco, id, i) * share; };
/** Minuten vergehen, der Vorrat wird dabei auf einem festen Anteil gehalten */
const keep = (eco, id, share, minutes) => { for (let m = 0; m < minutes; m++) { fill(eco, id, share); Eco.stepEconomy(eco, 1); } };

test('Jede laufende Werkstatt erhöht den Bedarf der Insel an Rum und Zigarren', () => {
  const used = shops => {
    const eco = Eco.createEconomy(), p = eco.ports.eisenfels;
    p.shops = shops; fill(eco, 'eisenfels', 2);
    const before = goods.map(i => p.stock[i]);
    Eco.stepEconomy(eco, 1);
    return goods.map((i, k) => before[k] - p.stock[i]);
  };
  const none = used(0), ten = used(10);
  goods.forEach((i, k) => assert.ok(Math.abs(ten[k] - none[k] - MOOD.perShopHour[i] / 6) < 1e-6, i));
  // Mehr Bedarf heißt höherer Normalbestand und damit ein höherer Preis bei gleichem Lager
  const eco = Eco.createEconomy(), price = () => Eco.priceBoard(eco).port_royal.rum.sell;
  eco.ports.port_royal.stock.rum = 60;
  const before = price();
  eco.ports.port_royal.shops = 20;
  assert.ok(price() > before);
});

test('Stimmung: folgt dem Vorrat langsam, der Malus ist begrenzt, Lieferungen helfen schneller', () => {
  const eco = Eco.createEconomy(), p = eco.ports.eichenholm;
  keep(eco, 'eichenholm', 1.2, 200);
  assert.equal(p.mood, 1);
  keep(eco, 'eichenholm', 0, 10);
  assert.ok(p.mood > 0.8, 'eine kurze Lücke schadet kaum');
  keep(eco, 'eichenholm', 0, 500);
  assert.equal(p.mood, -1);
  assert.equal(Eco.moodSpeed(p.mood, 'saegewerk'), 1 - MOOD.malus);
  assert.equal(Eco.moodSpeed(p.mood, 'brennerei'), 1, 'wer den Mangel behebt, wird nicht gebremst');
  assert.equal(Eco.moodSpeed(1, 'brennerei'), 1 + MOOD.bonus);
  keep(eco, 'eichenholm', 1.2, MOOD.riseMinutes + 1);
  assert.ok(p.mood > -0.01, 'nach einer Lieferung schnell wieder normal');
  // Es zählt die knappere Ware
  fill(eco, 'eichenholm', 2); p.stock.rum = 0;
  assert.equal(Eco.moodGoal(eco, 'eichenholm'), -1, 'volle Zigarrenlager ersetzen keinen Rum');
  // Speichern: Die Stimmung bleibt, die Zahl der Werkstätten meldet der Server neu
  p.mood = -0.4; p.shops = 5;
  const back = Eco.restoreEconomy(JSON.parse(JSON.stringify(eco))).ports.eichenholm;
  assert.deepEqual([back.mood, back.shops], [-0.4, 0]);
  assert.equal(Eco.restoreEconomy({ ports: { eichenholm: { pop: 1500, mood: 99 } } }).ports.eichenholm.mood, 1);
  assert.equal(Eco.restoreEconomy({ ports: { eichenholm: { pop: 1500 } } }).ports.eichenholm.mood, 0, 'alte Spielstände starten normal');
});

test('Werkstatt: arbeitet je nach Stimmung schneller oder langsamer', () => {
  const at = mood => WS.batchOf({ ...WS.createShop(1, 'eichenholm', 'saegewerk'), mood }, 'planken').seconds;
  const normal = WS.batchOf(WS.createShop(1, 'eichenholm', 'saegewerk'), 'planken').seconds;
  assert.equal(at(0), normal);
  assert.ok(Math.abs(at(-1) - normal / (1 - MOOD.malus)) < 1e-9);
  assert.ok(Math.abs(at(1) - normal / (1 + MOOD.bonus)) < 1e-9);
});

test('Server: zählt nur laufende Werkstätten und gibt ihnen die Stimmung ihrer Insel', async () => {
  const eco = Eco.createEconomy();
  let t = 0;
  const w = createWorkshops({ eco: () => eco, now: () => t, portOf: () => 'eichenholm' });
  const store = { workshopGet: async () => null };
  await w.view(store, 'a', { name: 'Anna' });
  const { all } = w.entries.get('a');
  const run = WS.createShop(1, 'eichenholm', 'saegewerk'), idle = WS.createShop(2, 'eichenholm', 'schmiede');
  run.recipe = 'planken'; run.input = { holz: 50 };
  all.shops.push(run, idle);
  eco.ports.eichenholm.mood = -0.5;
  t = 1000; w.tick();
  assert.equal(eco.ports.eichenholm.shops, 1);
  assert.equal(all.shops[0].mood, -0.5);
  run.recipe = null; run.batch = null;
  t = 2000; w.tick();
  assert.equal(eco.ports.eichenholm.shops, 0);
});

test('Rum an Bord: Mannschaft trinkt laufend und segelt schneller, ohne Rum normal', () => {
  assert.deepEqual(Object.keys(SHIP_RUM.minutes).sort(), Object.keys(SHIP_TYPES).sort(), 'jeder Schiffstyp hat einen Verbrauch');
  const w = createWorld({ npcs: false, weather: false, discoveries: false, random: () => 0.5 });
  const ends = [];
  const world = createWorld({ npcs: false, weather: false, discoveries: false, random: () => 0.5, onVoyageEnd: e => ends.push(e) });
  world.join(1);
  world.launch(1, 'port_royal', { hull: 'brigg', speed: 0.9, cargo: { rum: 2, holz: 5 } });
  const ship = () => world.state.ships[0], { x, y } = ship();
  // Niemand steuert: auf der Stelle halten, sonst treibt es je nach Wind zurück in den Hafen
  const wait = s => { for (let i = 0; i < s * 60; i++) { world.tick(); Object.assign(ship(), { x, y }); } };
  wait(2);
  assert.equal(world.holdOf(1).items.rum, 1);
  assert.ok(Math.abs(ship().speedMul - 0.9 * (1 + SHIP_RUM.speed)) < 1e-9);
  wait(SHIP_RUM.minutes.brigg * 60);
  assert.equal(world.holdOf(1).items.rum, undefined, 'die zweite Ration ist angebrochen');
  assert.ok(ship().speedMul > 0.9);
  wait(SHIP_RUM.minutes.brigg * 60 + 2);
  assert.equal(ship().speedMul, 0.9);
  world.leave(1);
  assert.deepEqual(ends[0].cargo, { holz: 5 }, 'nur der Rum ist weg');
  // Ohne Rum passiert nichts
  w.join(1); w.launch(1, 'port_royal', { hull: 'schwer', speed: 1, cargo: {} });
  for (let i = 0; i < 300; i++) w.tick();
  assert.equal(w.state.ships[0].speedMul, 1);
});

test('Anzeige: Stimmung in Worten', () => {
  assert.equal(moodName(1), 'ausgelassen');
  assert.equal(moodName(-1), 'schlecht');
  assert.match(moodEffect(-1), /20 % langsamer/);
  assert.match(moodEffect(1), /10 % schneller/);
  assert.match(moodEffect(0), /normal/);
});

test('Gilde mit Ziel „rum“ kauft nur Rum und Zigarren weg', () => {
  const eco = Eco.createEconomy(), board = Object.fromEntries(Object.entries(Eco.priceBoard(eco)).map(([p, prices]) => [p, { prices }]));
  const job = createGuild({ goal: 'rum', random: () => 0.5 }).job(0);
  assert.deepEqual(job.denies, goods);
  const moves = blockadeMoves({ board, port: job.post, gold: 1e6, items: job.denies });
  assert.deepEqual(moves.map(m => m.item).sort(), [...goods].sort());
});
