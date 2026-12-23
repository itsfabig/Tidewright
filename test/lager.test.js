// Tests für das Hafenlager: Plätze je Hafen, Lagerraum kaufen, umladen,
// und dass ankommende Ware nie verloren geht. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as WS from '../src/craft/workshop.js';
import * as C from '../src/crew/crew.js';
import { DEPOT, depotCapacity, depotRoom, depotUsed, nextDepot, restoreDepots } from '../src/port/depot.js';
import { sanitizePortRequest, startServer } from '../server/index.mjs';
import { GOODS } from '../src/config/wirtschaft.js';
import { goodArt, hasArt } from '../src/client/goodsart.js';

const HOME = 'port_royal', FAR = 'eisenfels';
const settled = async () => { for (let i = 0; i < 6; i++) await new Promise(ok => setImmediate(ok)); };

async function game() {
  const server = await startServer({ manual: true, log: () => {}, world: { npcs: false, captains: false, weather: false } });
  const inbox = [], on = {};
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, on: (type, fn) => { on[type] = fn; }, send: d => inbox.push(JSON.parse(d)), close() {} };
  const captain = `gast-${server.connect(ws)}`;
  const ask = async msg => { on.message(JSON.stringify({ type: 'port', ...msg })); await settled(); return inbox.filter(m => m.type === 'port').at(-1); };
  const ok = async msg => { const v = await ask(msg); assert.equal(v.error, undefined, v.error); return v; };
  await ok({ action: 'view' });
  const start = server.guests.players.get(captain), all = () => server.workshops.entries.get(captain).all, ship = start.ships[0];
  start.items = start.items.filter(i => i.ship || !['nahrung', 'rohstoff', 'bauteil', 'handelsware'].includes(GOODS[i.type].category));
  start.gold = 50000;
  const player = () => server.guests.players.get(captain);          // jede Buchung legt ein neues Objekt an
  const put = (type, quantity, where) => player().items.push({ id: `${type}-${Math.random()}`, type, quantity, port: null, ship: null, ...where });
  const count = (type, where) => player().items.filter(i => i.type === type && (where === 'ship' ? i.ship === ship.id : i.port === where)).reduce((a, i) => a + i.quantity, 0);
  return { server, player, all, ship, ask, ok, put, count };
}

test('Hafenlager: Plätze, Stufen und gespeicherter Stand', () => {
  assert.equal(depotCapacity({}, HOME), DEPOT.free);
  assert.equal(nextDepot({}, HOME).level, 1);
  assert.equal(depotCapacity({ [HOME]: 2 }, HOME), DEPOT.levels[1].capacity);
  assert.equal(depotCapacity({ [HOME]: 2 }, FAR), DEPOT.free, 'jeder Hafen zählt für sich');
  assert.equal(nextDepot({ [HOME]: DEPOT.levels.length }, HOME), null);
  DEPOT.levels.reduce((a, l) => { assert.ok(l.capacity > a.capacity && l.gold > a.gold); return l; }, { capacity: DEPOT.free, gold: 0 });
  const items = [{ type: 'holz', port: HOME, quantity: 150 }, { type: 'rundkugel', port: HOME, quantity: 900 }, { type: 'holz', port: FAR, quantity: 7 }, { type: 'holz', ship: 's', quantity: 9 }];
  assert.equal(depotUsed(items, HOME), 150, 'Munition braucht keinen Platz');
  assert.equal(depotRoom({}, items, HOME), DEPOT.free - 150);
  assert.deepEqual(restoreDepots({ [HOME]: 2, [FAR]: 99, quatsch: 1, windrose: 'x' }), { [HOME]: 2, [FAR]: DEPOT.levels.length });
  assert.deepEqual(WS.restoreWorkshops({ shops: [], depots: { [HOME]: 1 } }).depots, { [HOME]: 1 });
  assert.deepEqual(WS.restoreWorkshops({ shops: [] }).depots, {}, 'alter Stand ohne Lagerraum');
});

test('Hafenlager: Anfragen werden geprüft', () => {
  const ok = m => sanitizePortRequest(m)?.args ?? null;
  assert.deepEqual(ok({ action: 'depot_buy', level: 1 }), { level: 1 });
  for (const level of [0, 1.5, 99, '1', undefined]) assert.equal(ok({ action: 'depot_buy', level }), null);
  assert.deepEqual(ok({ action: 'depot_move', items: { holz: 3 }, to: 'hold' }), { items: { holz: 3 }, to: 'hold' });
  for (const items of [{}, { holz: 0 }, { holz: -1 }, { gold: 5 }, null, 'holz', JSON.parse('{"__proto__":1}')]) assert.equal(ok({ action: 'depot_move', items, to: 'hold' }), null);
  assert.equal(ok({ action: 'depot_move', items: { holz: 3 }, to: 'markt' }), null);
  assert.equal(ok({ action: 'depot_quatsch' }), null);
});

test('Lagerraum kaufen: kostet einmal Gold und gilt nur in diesem Hafen', async () => {
  const g = await game(), first = DEPOT.levels[0];
  const v = await g.ok({ action: 'depot_buy', level: 1 });
  assert.equal(v.profile.gold, 50000 - first.gold);
  assert.deepEqual(v.workshop.depots, { [HOME]: 1 });
  assert.match((await g.ask({ action: 'depot_buy', level: 1 })).error, /hast du schon/, 'Doppelklick kauft nicht zweimal');
  assert.equal(g.player().gold, 50000 - first.gold);
  g.player().gold = DEPOT.levels[1].gold - 1;
  assert.match((await g.ask({ action: 'depot_buy', level: 2 })).error, /kostet/);
  g.player().gold = 50000;
  for (let level = 2; level <= DEPOT.levels.length; level++) await g.ok({ action: 'depot_buy', level });
  assert.match((await g.ask({ action: 'depot_buy', level: DEPOT.levels.length })).error, /keinen weiteren/);
});

test('Umladen ohne Werkstatt: einzeln, alles auf einmal und nur so viel wie passt', async () => {
  const g = await game();
  g.put('holz', 30, { ship: g.ship.id }); g.put('rum', 10, { ship: g.ship.id });
  await g.ok({ action: 'depot_move', items: { holz: 10 }, to: 'store' });
  assert.equal(g.count('holz', HOME), 10);
  const v = await g.ok({ action: 'depot_move', items: { holz: 20, rum: 10 }, to: 'store' });
  assert.match(v.message, /20 Holz, 10 Rum ins Hafenlager/);
  assert.equal(g.count('holz', 'ship') + g.count('rum', 'ship'), 0);
  // Der Laderaum begrenzt den Rückweg
  g.put('eisen', 100, { port: HOME });
  const back = await g.ok({ action: 'depot_move', items: { eisen: 100 }, to: 'hold' });
  assert.equal(g.count('eisen', 'ship'), g.ship.cargoCapacity);
  assert.match(back.message, /kein Platz mehr/);
  assert.match((await g.ask({ action: 'depot_move', items: { holz: 1 }, to: 'hold' })).error, /Laderaum ist voll/);
  assert.match((await g.ask({ action: 'depot_move', items: { zucker: 1 }, to: 'hold' })).error, /liegt nichts/);
  assert.match((await g.ask({ action: 'depot_move', items: { proviant: 1, rundkugel: 1 }, to: 'hold' })).error, /Ausrüstung|liegt nichts/);
});

test('Volles Lager: nichts geht verloren, aber selbst einlagern und kaufen geht nicht mehr', async () => {
  const g = await game();
  g.put('holz', DEPOT.free + 50, { port: HOME }); g.put('rum', 5, { ship: g.ship.id });
  assert.match((await g.ask({ action: 'depot_move', items: { rum: 5 }, to: 'store' })).error, /ist voll/);
  assert.match((await g.ask({ action: 'trade', item: 'holz', qty: 1, place: 'store' })).error, /ist voll/);
  await g.ok({ action: 'trade', item: 'rundkugel', qty: 10, place: 'store' });               // Munition braucht keinen Platz
  assert.equal(g.count('holz', HOME), DEPOT.free + 50, 'alte Ware bleibt liegen');
  await g.ok({ action: 'trade', item: 'holz', qty: -60, place: 'store' });
  assert.match((await g.ask({ action: 'trade', item: 'holz', qty: 11, place: 'store' })).error, /nur noch Platz für 10/);
  await g.ok({ action: 'trade', item: 'holz', qty: 10, place: 'store' });
  await g.ok({ action: 'depot_buy', level: 1 });
  await g.ok({ action: 'depot_move', items: { rum: 5 }, to: 'store' });
});

test('Werkstatt: abholen füllt das Lager nur bis zum Rand, aufgeben bringt alles hinein', async () => {
  const g = await game();
  g.all().shops.push(WS.createShop(g.all().nextId++, HOME, 'saegewerk'));
  const id = g.all().shops[0].id;
  g.all().shops[0].store = { planken: 40 };
  g.put('holz', DEPOT.free - 15, { port: HOME });
  await g.ok({ action: 'ws_collect', shop: id, item: 'planken', qty: 40, from: 'store', place: 'store' });
  assert.equal(g.count('planken', HOME), 15);
  assert.equal(g.all().shops[0].store.planken, 25);
  assert.match((await g.ask({ action: 'ws_collect', shop: id, item: 'planken', qty: 5, from: 'store', place: 'store' })).error, /ist voll/);
  await g.ok({ action: 'ws_close', shop: id });
  assert.equal(g.count('planken', HOME), 40);
});

test('Aus der Ferne: Lagerraum kaufen geht über den Verwalter, umladen nicht', async () => {
  const g = await game();
  g.all().shops.push(WS.createShop(g.all().nextId++, FAR, 'saegewerk'));
  C.addMember(g.all().crew, 'verwalter');
  g.all().crew.list[0].shop = g.all().shops[0].id;
  const v = await g.ok({ action: 'depot_buy', level: 1, town: FAR });
  assert.deepEqual(v.workshop.depots, { [FAR]: 1 });
  g.put('holz', 5, { port: FAR });
  assert.match((await g.ask({ action: 'depot_move', items: { holz: 5 }, to: 'hold', town: FAR })).error, /nicht hier/);
  g.put('holz', depotCapacity(g.all().depots, FAR), { port: FAR });
  assert.match((await g.ask({ action: 'trade', item: 'eisen', qty: 1, place: 'hold', town: FAR })).error, /ist voll/);
});

test('Jede Ware hat ein Bild', () => {
  for (const item in GOODS) assert.ok(hasArt(item), item);
  assert.match(goodArt('unbekannt'), /<svg/);
});
