// Tests der freien Kapitäne: Angebot, Ausrüstung, Segelkunst, Fahrt, Verlust
// und die Buchung des Auftrags.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import * as Eco from '../src/world/economy.js';
import { MAP, islandById } from '../src/world/map.js';
import { CAPTAIN_RULES as R, wageFor, provisionsFor } from '../src/config/kapitaene.js';
import { buyTotal, lastPrice } from '../src/port/rules.js';
import { createWorld } from '../server/world.mjs';
import { createMemoryAccounts, playerError } from '../server/accounts.mjs';
import { createCharters } from '../server/charters.mjs';
import { createOrders } from '../server/orders.mjs';
import { startServer, sanitizePortRequest } from '../server/index.mjs';

const seeded = (seed = 3) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const ticks = (w, n) => { for (let i = 0; i < n; i++) w.tick(); };
const settled = () => new Promise(ok => setImmediate(ok));
const goldOf = (store, id = 'a') => store.players.get(id).gold;
const stored = (store, port, item, id = 'a') => store.players.get(id).items.filter(i => i.port === port && i.type === item).reduce((a, i) => a + i.quantity, 0);

/** Welt ohne Piraten mit einem Kapitän in Port Royal, Spieler 'a' mit Gold und Ware im Hafenlager */
async function tavern({ pool = [{ hull: 'brigg', sail: 3, fight: 3 }], store = createMemoryAccounts(), gold = 5000 } = {}) {
  const news = [];
  let charters = null;
  const world = createWorld({ random: seeded(), npcs: false, captains: { pool, onArrive: e => charters.arrived(e), onLost: e => charters.lost(e), onShelter: e => charters.shelter(e) } });
  const orders = createOrders({ eco: () => world.economy, now: () => world.state.time });
  charters = createCharters({ eco: () => world.economy, captains: () => world.captains, orders, onNews: (owner, n) => news.push(n), now: () => world.state.time });
  for (const c of world.captains.list) c.port = 'port_royal';
  if (!store.players.has('a')) {
    await store.ensurePlayer('a', 'Anna');
    const p = store.players.get('a');
    p.gold = gold;
    p.items.push({ type: 'rum', name: 'Rum', category: 'handelsware', quantity: 100, port: 'port_royal', ship: null });
  }
  const hire = (args = {}) => charters.action(store, 'a', { action: 'cap_hire', args: { captain: 'f1', to: 'eisenfels', cargo: { hold: {}, store: { rum: 60 }, market: {} }, sell: false, max: 1e6, ...args } }, { port: 'port_royal', name: 'Anna' });
  /** Schiff des Kapitäns an eine Stelle setzen und kurz weiterrechnen */
  const teleport = async at => { Object.assign(Sim.getShip(world.state, world.captains.list[0].shipId), { x: at.x, y: at.y }); ticks(world, 12); await settled(); };
  return { world, store, charters, orders, news, hire, teleport, captain: world.captains.list[0] };
}

test('Preis: bessere Kapitäne, weite und gefährliche Strecken kosten mehr, langsame essen mehr', () => {
  const c = { sail: 3, guns: 5, cap: 160 };
  assert.ok(wageFor({ ...c, sail: 5 }, 3) > wageFor(c, 3) && wageFor(c, 3) > wageFor({ ...c, sail: 1 }, 3));
  assert.ok(wageFor(c, 4) > wageFor(c, 2));
  assert.ok(wageFor(c, 3, 2) > wageFor(c, 3));
  assert.ok(provisionsFor(140, 600) > provisionsFor(140, 200));
});

test('Segelkunst: gute Kapitäne kommen gegen den Wind deutlich schneller an', () => {
  const run = sail => {
    let done = 0;
    const w = createWorld({ random: seeded(), npcs: false, captains: { pool: [{ hull: 'brigg', sail, fight: 3 }], onArrive: () => { done = w.state.time; } } });
    const c = w.captains.list[0];
    c.port = 'zuckerbucht';
    const est = w.captains.quote(c, 'eichenholm').seconds;
    w.captains.launch(c, 'eichenholm', { holz: 160 }, { cargo: { holz: 160 } });
    while (!done && w.state.time < 1500) w.tick();
    assert.ok(done, `Segelkunst ${sail}: angekommen`);
    return { done, est };
  };
  const bad = run(1), best = run(5);
  assert.ok(bad.done > best.done * 1.2, `${Math.round(bad.done)} s gegen ${Math.round(best.done)} s`);
  assert.ok(bad.est > best.est * 1.2, 'die Schätzung zeigt den Unterschied');
});

test('Anheuern: Gold und Ware gehen weg, Proviant und Kugeln kommen aus dem Lager der Insel', async () => {
  const t = await tavern(), stock = t.world.economy.ports.port_royal.stock;
  t.captain.ammo.rundkugel -= 10;
  const before = { proviant: stock.proviant, rundkugel: stock.rundkugel, zucker: stock.zucker };
  const q = t.world.captains.quote(t.captain, 'eisenfels'), sugar = Eco.quoteBuy(t.world.economy, 'port_royal', 'zucker', 20);
  assert.ok(q.kit.items.proviant > 0);
  assert.equal(q.kit.items.rundkugel, 10);
  assert.ok(q.advance >= q.kit.gold && q.advance + q.rest === q.price);
  const res = await t.hire({ cargo: { hold: {}, store: { rum: 60 }, market: { zucker: 20 } } });
  assert.match(res.message, /läuft mit 60 Rum, 20 Zucker nach Eisenfels aus/);
  assert.equal(goldOf(t.store), 5000 - q.price - sugar);
  assert.equal(stored(t.store, 'port_royal', 'rum'), 40);
  assert.equal(before.proviant - stock.proviant, q.kit.items.proviant);
  assert.equal(before.rundkugel - stock.rundkugel, 10);
  assert.equal(before.zucker - stock.zucker, 20);
  const s = Sim.getShip(t.world.state, t.captain.shipId);
  assert.deepEqual(t.world.holds.get(s.id).items, { rum: 60, zucker: 20 });
  assert.ok(s.cargoLoad > 0.4);
  await assert.rejects(t.hire(), /nicht mehr frei/);
});

test('Ankunft: Ware liegt im Hafenlager am Ziel oder ist verkauft, der Kapitän ist dort wieder frei', async () => {
  const t = await tavern();
  await t.hire();
  const gold = goldOf(t.store);
  await t.teleport(islandById('eisenfels').port);
  assert.equal(stored(t.store, 'eisenfels', 'rum'), 60);
  assert.equal(goldOf(t.store), gold, 'der Rest geht an den Kapitän');
  assert.equal(t.charters.list.size, 0);
  assert.equal(t.captain.port, 'eisenfels');
  assert.ok(t.world.captains.hireable(t.captain));
  assert.equal(t.captain.trips, 1);
  assert.match(t.news[0].text, /60 Rum liegt in deinem Hafenlager/);

  const s = await tavern();
  await s.hire({ sell: true });
  const purse = goldOf(s.store), there = s.world.economy.ports.eisenfels.stock.rum;
  await s.teleport(islandById('eisenfels').port);
  assert.ok(goldOf(s.store) > purse, 'Erlös ist da');
  assert.ok(s.world.economy.ports.eisenfels.stock.rum > there + 59, 'Ware ist auf der Insel');
  assert.equal(stored(s.store, 'eisenfels', 'rum'), 0);
});

test('Verlust: Ladung weg, nur die Restzahlung kommt zurück, später kommt jemand Neues', async () => {
  const t = await tavern();
  await t.hire();
  const gold = goldOf(t.store), [ch] = t.charters.list.values(), name = t.captain.name;
  Sim.getShip(t.world.state, t.captain.shipId).crew = 0;
  ticks(t.world, 12); await settled();
  assert.equal(goldOf(t.store), gold + ch.rest);
  assert.equal(t.news.at(-1).bad, true);
  assert.equal(t.captain.state, 'gone');
  assert.equal(stored(t.store, 'eisenfels', 'rum'), 0);
  ticks(t.world, 60 * (R.respawn + 1));
  assert.equal(t.captain.state, 'port');
  assert.equal(t.captain.cond.hull, 100);
  assert.ok(t.captain.name && name);
});

test('Flucht in einen fremden Hafen: Der Kapitän wartet kurz und fährt mit derselben Ladung weiter', async () => {
  const t = await tavern();
  await t.hire();
  t.captain.state = 'fleeing'; t.captain.calm = 0;
  await t.teleport(islandById('fischerhuk').port);
  assert.equal(t.captain.port, 'fischerhuk');
  assert.match(t.news[0].text, /nach Fischerhuk geflohen/);
  assert.equal(t.charters.running('a')[0].state, 'shelter');
  assert.equal(t.world.captains.hireable(t.captain), false);
  ticks(t.world, 60 * (R.shelter + 1));
  assert.deepEqual(t.world.holds.get(t.captain.shipId).items, { rum: 60 });
  await t.teleport(islandById('eisenfels').port);
  assert.equal(stored(t.store, 'eisenfels', 'rum'), 60);
});

test('Anheuern scheitert ohne Folgen: Proviant fehlt, zu teuer, zu viel, Datenbankfehler', async () => {
  const t = await tavern(), stock = t.world.economy.ports.port_royal.stock;
  const same = async (promise, re) => {
    const before = [goldOf(t.store), stored(t.store, 'port_royal', 'rum'), JSON.stringify(stock), JSON.stringify(t.captain.ammo)];
    await assert.rejects(promise(), re);
    assert.deepEqual([goldOf(t.store), stored(t.store, 'port_royal', 'rum'), JSON.stringify(stock), JSON.stringify(t.captain.ammo)], before);
    assert.ok(t.world.captains.hireable(t.captain));
    assert.equal(t.charters.list.size, 0);
  };
  await same(() => t.hire({ max: 1, cargo: { hold: {}, store: {}, market: { zucker: 20 } } }), /Preise haben sich geändert/);
  await same(() => t.hire({ cargo: { hold: {}, store: { rum: 161 }, market: {} } }), /nur 160/);
  await same(() => t.hire({ cargo: { hold: {}, store: { rum: 120 }, market: { zucker: 10 } } }), /nicht genug da/);
  await same(() => t.hire({ to: 'port_royal' }), /liegt das Schiff schon/);
  const start = t.store.charterStart;
  t.store.charterStart = async () => { throw new Error('Verbindung weg'); };
  await same(() => t.hire({ cargo: { hold: {}, store: { rum: 5 }, market: { zucker: 20 } } }), /Verbindung weg/);
  t.store.charterStart = start;
  for (const food of ['proviant', 'getreide', 'fisch']) stock[food] = 0;
  await same(() => t.hire(), /nicht genug Proviant/);
  stock.fisch = 100;
  await t.hire();                                          // notfalls gibt es Fisch
  assert.ok(stock.fisch < 100);
});

/** Auftrag hin und zurück: 60 Rum nach Eisenfels verkaufen, 30 Eisenerz aus dem Lager dort und 20 Eisen vom Markt zurück */
const roundTrip = { sell: true, back: { cargo: { store: { eisenerz: 30 }, market: { eisen: 20 } }, sell: false, limits: { eisen: 60 } } };
const withOre = async (n = 30, opts) => {
  const t = await tavern(opts);
  t.store.players.get('a').items.push({ type: 'eisenerz', name: 'Eisenerz', category: 'rohstoff', quantity: n, port: 'eisenfels', ship: null });
  return t;
};

test('Hin und zurück: Ware am Ziel verkaufen, aus dem Lager und vom Markt laden und heimbringen', async () => {
  const t = await withOre(), eco = t.world.economy;
  const q = t.world.captains.quote(t.captain, 'eisenfels', true), one = t.world.captains.quote(t.captain, 'eisenfels');
  assert.ok(q.wage > one.wage && q.wage < 2 * one.wage, 'günstiger als zwei einzelne Fahrten');
  assert.ok(q.kit.items.proviant > one.kit.items.proviant, 'Proviant für beide Strecken');
  const res = await t.hire(roundTrip);
  assert.match(res.message, /kommt mit 30 Eisenerz, 20 Eisen zurück/);
  const [ch] = t.charters.list.values(), paid = goldOf(t.store);
  assert.equal(ch.purse, 20 * 60, 'Menge mal Höchstpreis');
  assert.ok(ch.purse > Eco.quoteBuy(eco, 'eisenfels', 'eisen', 20));
  assert.equal(paid, 5000 - q.price - ch.purse);
  assert.deepEqual(t.charters.running('a')[0].back, { cargo: { eisenerz: 30, eisen: 20 }, sell: false, limits: { eisen: 60 } });

  await t.teleport(islandById('eisenfels').port);
  assert.ok(goldOf(t.store) > paid + 60, 'Erlös und übriges Einkaufsgeld sind da');
  assert.equal(stored(t.store, 'eisenfels', 'eisenerz'), 0);
  assert.match(t.news.at(-1).text, /60 Rum für \d+ Gold verkauft.*Zurück nach Port Royal geht es mit 20 Eisen, 30 Eisenerz\. \d+ Gold Einkaufsgeld/);
  assert.equal(t.news.at(-1).bad, false);
  const [v] = t.charters.running('a');
  assert.deepEqual([v.leg, v.from, v.to, v.state, v.back, v.purse], ['zurueck', 'eisenfels', 'port_royal', 'shelter', null, 0]);
  assert.equal(t.world.captains.hireable(t.captain), false);

  ticks(t.world, 60 * (R.turnaround + 1));
  assert.deepEqual(t.world.holds.get(t.captain.shipId).items, { eisen: 20, eisenerz: 30 });
  const gold = goldOf(t.store);
  await t.teleport(islandById('port_royal').port);
  assert.deepEqual([stored(t.store, 'port_royal', 'eisenerz'), stored(t.store, 'port_royal', 'eisen'), goldOf(t.store)], [30, 20, gold]);
  assert.equal(t.charters.list.size, 0);
  assert.equal(t.captain.port, 'port_royal');
  assert.equal(t.captain.trips, 1, 'hin und zurück zählt als ein Auftrag');
  assert.ok(t.world.captains.hireable(t.captain));
});

test('Rückfahrt: Leer hin geht, und was am Ziel fehlt oder zu teuer ist, bleibt da', async () => {
  const t = await withOre(12);
  await t.hire({ ...roundTrip, cargo: { hold: {}, store: {}, market: {} } });
  t.world.economy.ports.eisenfels.stock.eisen = 5;          // inzwischen fast ausverkauft, also teuer
  const [{ purse }] = t.charters.list.values(), gold = goldOf(t.store);
  await t.teleport(islandById('eisenfels').port);
  const [v] = t.charters.running('a');
  assert.equal(v.cargo.eisenerz, 12);
  assert.ok((v.cargo.eisen ?? 0) <= 5);
  assert.ok(goldOf(t.store) >= gold && goldOf(t.store) <= gold + purse);
  assert.match(t.news.at(-1).text, /Nicht zu bekommen: 18 Eisenerz, \d+ Eisen/);

  const none = await withOre(1);
  await assert.rejects(none.hire({ back: { cargo: { store: {}, market: {} }, sell: false } }), /Ware für die Rückfahrt/);
  await assert.rejects(none.hire({ back: { cargo: { store: { eisenerz: 161 }, market: {} }, sell: false } }), /nur 160/);
  assert.equal(goldOf(none.store), 5000);
});

test('Rückfahrt mit Höchstpreis: Teurer kauft der Kapitän nicht, das Geld kommt zurück', async () => {
  const send = async (limit, stock) => {
    const t = await tavern(), eco = t.world.economy;
    await t.hire({ cargo: { hold: {}, store: {}, market: {} }, back: { cargo: { store: {}, market: { eisen: 20 } }, sell: false, limits: { eisen: limit } } });
    eco.ports.eisenfels.stock.eisen = stock(eco);
    const before = goldOf(t.store), row = Eco.marketRow(eco, 'eisenfels', 'eisen');
    await t.teleport(islandById('eisenfels').port);
    const n = t.charters.running('a')[0].cargo.eisen ?? 0;
    assert.equal(goldOf(t.store), before + 20 * limit - (n ? buyTotal(row, n) : 0), 'der Rest ist wieder da');
    return { n, row, news: t.news.at(-1) };
  };
  const target = eco => eco.ports.eisenfels.stock.eisen, cheap = await send(1, target);
  assert.equal(cheap.n, 0);
  assert.match(cheap.news.text, /fährt das Schiff leer\. Teurer als dein Höchstpreis: 20 Eisen\. 20 Gold/);
  // Der Preis steigt beim Einkaufen: Er hört auf, sobald das nächste Stück über dem Höchstpreis liegt
  const limit = lastPrice(cheap.row, 10), some = await send(limit, target);
  assert.ok(some.n >= 10 && some.n <= 20 && lastPrice(some.row, some.n) <= limit);
  if (some.n < 20) assert.ok(lastPrice(some.row, some.n + 1) > limit);
  const rare = await send(200, () => 5);
  assert.equal(rare.n, 5);
  assert.match(rare.news.text, /Nicht zu bekommen: 15 Eisen/);
});

test('Verlust hin: Rest und Einkaufsgeld zurück. Verlust auf der Rückfahrt: nur der Rest', async () => {
  const sink = async t => { Sim.getShip(t.world.state, t.captain.shipId).crew = 0; ticks(t.world, 12); await settled(); };
  const a = await withOre();
  await a.hire(roundTrip);
  const [ch] = a.charters.list.values(), gold = goldOf(a.store);
  await sink(a);
  assert.equal(goldOf(a.store), gold + ch.rest + ch.purse);
  assert.equal(stored(a.store, 'eisenfels', 'eisenerz'), 30, 'das Lager am Ziel ist unberührt');

  const b = await withOre();
  await b.hire(roundTrip);
  await b.teleport(islandById('eisenfels').port);
  ticks(b.world, 60 * (R.turnaround + 1));
  const later = goldOf(b.store), [{ rest }] = b.charters.list.values();
  await sink(b);
  assert.equal(goldOf(b.store), later + rest);
  assert.equal(b.charters.list.size, 0);
});

test('Rückfahrt: Buchung am Ziel klappt erst beim zweiten Mal, auch wenn nur die Antwort verloren ging', async () => {
  const t = await withOre();
  await t.hire(roundTrip);
  const leg = t.store.charterLeg;
  t.store.charterLeg = async (...args) => { await leg(...args); throw new Error('Antwort verloren'); };
  await t.teleport(islandById('eisenfels').port);
  const gold = goldOf(t.store);
  assert.equal(t.charters.running('a')[0].state, 'booking');
  t.store.charterLeg = leg;
  ticks(t.world, 60 * 31);
  assert.equal(t.captain.port, 'eisenfels', 'wartet auf die Buchung');
  t.charters.tick(); await settled();
  assert.equal(goldOf(t.store), gold);
  assert.deepEqual(t.charters.running('a')[0].cargo, { eisen: 20, eisenerz: 30 });
});

test('Neustart auf der Rückfahrt: Der Kapitän läuft noch einmal vom Ziel der Hinfahrt aus', async () => {
  const a = await withOre();
  await a.hire(roundTrip);
  await a.teleport(islandById('eisenfels').port);
  const gold = goldOf(a.store), b = await tavern({ store: a.store });
  await b.charters.loadAll(a.store);
  const c = b.world.captains.get(b.charters.running('a')[0].captainId);
  assert.equal(c.port, 'eisenfels');
  ticks(b.world, 60 * (R.restart + 1));
  assert.deepEqual(b.world.holds.get(c.shipId).items, { eisen: 20, eisenerz: 30 });
  await b.teleport(islandById('port_royal').port);
  assert.equal(stored(a.store, 'port_royal', 'eisenerz'), 30);
  assert.equal(goldOf(a.store), gold);
});

test('Ohne Migration 10 gibt es nur einfache Fahrten', async () => {
  const t = await withOre();
  t.store.charterLeg = async () => { throw Object.assign(playerError('fehlt'), { missing: true }); };
  await t.charters.loadAll(t.store);
  assert.equal(t.charters.view(t.store, 'a', 'port_royal').oneWay, true);
  await assert.rejects(t.hire(roundTrip), /Migration 10/);
  await t.hire();
});

test('Höchstens zwei Fahrten gleichzeitig', async () => {
  const t = await tavern({ pool: Array(3).fill({ hull: 'schaluppe', sail: 1, fight: 1 }) });
  const cargo = { hold: {}, store: { rum: 5 }, market: {} };
  const got = await Promise.allSettled(['f1', 'f2', 'f3'].map(captain => t.hire({ captain, cargo })));
  assert.deepEqual(got.map(g => g.status), ['fulfilled', 'fulfilled', 'rejected']);
  assert.equal(stored(t.store, 'port_royal', 'rum'), 90);
});

test('Buchung am Ziel scheitert: später noch einmal, aber nie doppelt', async () => {
  const t = await tavern();
  await t.hire();
  const finish = t.store.charterFinish;
  t.store.charterFinish = async () => { throw new Error('Datenbank weg'); };
  await t.teleport(islandById('eisenfels').port);
  assert.equal(t.charters.running('a')[0].state, 'booking');
  t.store.charterFinish = finish;
  ticks(t.world, 60 * 31);
  t.charters.tick(); await settled();
  t.charters.tick(); await settled();
  assert.equal(stored(t.store, 'eisenfels', 'rum'), 60);
  assert.equal(t.charters.list.size, 0);
});

test('Neustart des Servers: Die Fahrt geht mit demselben Kapitän und derselben Ladung weiter', async () => {
  const a = await tavern();
  await a.hire();
  const gold = goldOf(a.store), b = await tavern({ store: a.store });
  await b.charters.loadAll(a.store);
  const [v] = b.charters.running('a');
  assert.equal(v.captain, a.captain.name);
  ticks(b.world, 60 * (R.restart + 1));
  const c = b.world.captains.get(v.captainId);
  assert.deepEqual(b.world.holds.get(c.shipId).items, { rum: 60 });
  await b.teleport(islandById('eisenfels').port);
  assert.equal(stored(a.store, 'eisenfels', 'rum'), 60);
  assert.equal(goldOf(a.store), gold);
});

test('Ohne Migration 8 ist die Taverne für Konten geschlossen', async () => {
  const t = await tavern();
  t.store.chartersAll = async () => { throw Object.assign(playerError('fehlt'), { missing: true }); };
  await t.charters.loadAll(t.store);
  assert.match(t.charters.view(t.store, 'a', 'port_royal').unavailable, /Migration 8/);
  await assert.rejects(t.hire(), /Migration 8/);
});

test('Ohne Auftrag ziehen Kapitäne weiter und flicken ihr Schiff mit Material vom Markt', () => {
  // Die Insel stellt selbst Planken her: Vergleich mit derselben Welt ohne Schaden am Schiff
  const make = () => createWorld({ random: seeded(), npcs: false, captains: { pool: [{ hull: 'brigg', sail: 4, fight: 3 }] } });
  const w = make(), whole = make();
  const c = w.captains.list[0], from = c.port;
  c.cond.hull = 80;
  for (const x of [w, whole]) ticks(x, 60 * R.repairEvery + 60);
  assert.equal(c.cond.hull, 90);
  assert.ok(w.economy.ports[from].stock.planken < whole.economy.ports[from].stock.planken - 0.5);
  c.timer = 0;
  ticks(w, 2);
  assert.ok(c.shipId && c.dest !== from);
  ticks(w, 60 * 900);
  assert.equal(c.port !== from || !!c.shipId, true);
});

test('Anfragen an die Taverne werden streng geprüft', () => {
  const ok = { action: 'cap_hire', captain: 'f1', to: 'eisenfels', cargo: { store: { rum: 5 } }, sell: true, max: 100 };
  assert.deepEqual(sanitizePortRequest(ok).args, { captain: 'f1', to: 'eisenfels', cargo: { hold: {}, store: { rum: 5 }, market: {} }, sell: true, back: null, max: 100 });
  assert.deepEqual(sanitizePortRequest({ ...ok, back: { cargo: { market: { eisenerz: 5 } }, limits: { eisenerz: 7, rum: 3 } } }).args.back, { cargo: { store: {}, market: { eisenerz: 5 } }, sell: false, limits: { eisenerz: 7 } });
  for (const bad of [{ to: 'x' }, { captain: 5 }, { max: 1.5 }, { cargo: null }, { cargo: { store: { rum: -5 } } }, { cargo: { store: { rum: 0.5 } } }, { cargo: { hold: { rundkugel: 5 } } }, { cargo: { market: { __proto__x: 5 } } }, { back: 5 }, { back: {} }, { back: { cargo: { market: { eisenerz: 0 } } } }, { back: { cargo: { market: { eisenerz: 5 } } } }, { back: { cargo: { market: { eisenerz: 5 } }, limits: { eisenerz: 0 } } }, { back: { cargo: { market: { eisenerz: 5 } }, limits: { eisenerz: 1.5 } } }]) {
    assert.equal(sanitizePortRequest({ ...ok, ...bad }), null, JSON.stringify(bad));
  }
  assert.equal(sanitizePortRequest({ action: 'cap_steal' }), null);
});

test('Über WebSocket: Gast sieht die Kapitäne im Hafen, heuert an und bekommt die Nachricht', async () => {
  const s = await startServer({ port: 0, log: () => {}, world: { npcs: false, random: seeded() } });
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`), inbox = [];
  const next = type => new Promise((ok, fail) => {
    const timer = setTimeout(() => { clearInterval(poll); fail(new Error(`keine Nachricht ${type}`)); }, 4000);
    const poll = setInterval(() => { const i = inbox.findIndex(m => m.type === type); if (i >= 0) { clearTimeout(timer); clearInterval(poll); ok(inbox.splice(i, 1)[0]); } }, 5);
  });
  ws.on('message', d => { const m = JSON.parse(d); if (m.type !== 'snapshot') inbox.push(m); });
  try {
    await next('welcome');
    const c = s.world.captains.list[0];
    c.port = 'port_royal';
    ws.send(JSON.stringify({ type: 'port', action: 'view' }));
    const { tavern: t } = await next('port');
    const mine = t.captains.find(x => x.id === c.id);
    assert.equal(Object.keys(mine.quotes).length, MAP.islands.length - 1);
    ws.send(JSON.stringify({ type: 'port', action: 'cap_hire', captain: c.id, to: 'fischerhuk', cargo: { market: { rum: 3 } }, sell: false, max: 5000 }));
    const hired = await next('port');
    assert.equal(hired.error, undefined);
    assert.equal(hired.tavern.mine[0].captainId, c.id);
    Object.assign(Sim.getShip(s.world.state, c.shipId), islandById('fischerhuk').port);
    const msg = await next('charter');
    assert.match(msg.text, /Fischerhuk angekommen/);
    assert.equal(msg.mine.length, 0);
    assert.ok(msg.profile.items.some(i => i.port === 'fischerhuk' && i.type === 'rum' && i.quantity === 3));
  } finally { ws.terminate(); await s.close(); }
});
