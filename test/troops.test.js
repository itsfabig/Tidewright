// Tests der Armee: Kaserne, Ausbildung, Truppen an Bord, Entern, Prisen,
// Piratennester und Umzug. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Sim from '../src/sim/index.js';
import * as Eco from '../src/world/economy.js';
import * as Army from '../src/army/troops.js';
import { createWorld } from '../server/world.mjs';
import { TROOPS, BARRACKS, ARMY_RULES, BOARDING, NESTS, PRIZE, FORT } from '../src/config/truppen.js';
import { properName } from '../server/troops.mjs';
import { SHIP_RULES, SHIP_TYPES } from '../src/config/schiffe.js';
import { MAP, coveById, dangerAt } from '../src/world/map.js';
import { restoreWorkshops, canMake } from '../src/craft/workshop.js';
import { startServer, sanitizePortRequest } from '../server/index.mjs';

const HOUR = 3600000, T0 = 1e9;
const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const settled = async () => { for (let i = 0; i < 4; i++) await new Promise(ok => setImmediate(ok)); };
const isle = { pop: 3000, food: 1 };
const SEA = { x: MAP.pirateWaters[0].x, y: MAP.pirateWaters[0].y };         // Kronsee: freies Wasser
const total = items => Object.values(items).reduce((a, n) => a + n, 0);

/** Server ohne eigene Uhr mit einem Gast, wie in crew.test.js */
async function game(world = {}) {
  const server = await startServer({ manual: true, log: () => {}, world: { npcs: false, captains: false, weather: false, discoveries: false, random: seeded(), ...world } });
  function join() {
    const inbox = [], on = {};
    const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, on: (type, fn) => { on[type] = fn; }, send: d => inbox.push(JSON.parse(d)), close() {} };
    const id = server.connect(ws), captain = `gast-${id}`;
    const say = async msg => { on.message(JSON.stringify(msg)); await settled(); };
    const ask = async msg => { await say({ type: 'port', ...msg }); return inbox.filter(m => m.type === 'port').at(-1); };
    const ok = async msg => { const v = await ask(msg); assert.equal(v.error, undefined, v.error); return v; };
    return { id, captain, on, inbox, say, ask, ok,
      player: () => server.guests.players.get(captain), army: () => server.workshops.entries.get(captain).all.troops,
      ship: () => Sim.getShip(server.world.state, server.world.shipOf(id)), snap: () => server.world.snapshotFor(id) };
  }
  const wait = async seconds => { for (let i = 0; i < seconds; i += 10) { server.advance(Math.min(10, seconds - i)); await settled(); } };
  const me = join();
  await me.ok({ action: 'view' });
  me.player().gold = 20000;
  // Mit einer Fregatte, auf die Startschaluppe passen nur zehn Leute
  const { crewMax, ammoCapacity, provisionsCapacity, cargoCapacity } = SHIP_TYPES.fregatte;
  Object.assign(me.player().ships[0], { type: 'fregatte', crew: crewMax, crewMax, ammoCapacity, provisionsCapacity, cargoCapacity });
  return { server, wait, join, ...me };
}

/** Fertige Kaserne mit Truppen an Bord, der Spieler ist auf See an der Stelle at */
async function atSea(men, at = SEA, world) {
  const g = await game(world);
  await g.ok({ action: 'troop_build' });
  g.army().camp = { ...men };
  const ship = g.player().activeShip;
  for (const [tier, qty] of Object.entries(men)) await g.ok({ action: 'troop_load', ship, tier: Number(tier), qty });
  await g.say({ type: 'sail' });
  Object.assign(g.ship(), { ...at, speed: 0, sail: 0, sailTarget: 0 });
  await g.say({ type: 'input', cmd: { rudder: 0, sailSet: 0 } });
  /** Gegner längsseits */
  const foe = (over = {}, cargo = {}) => {
    const s = g.ship(), w = g.server.world;
    const o = Sim.createShip('x1', 'piraten', 'Piratenbrigg Kraken', s.x + 30, s.y, 0, 'brigg');
    Object.assign(o, { kind: 'pirate', tier: 2, bounty: 200, speed: 0, sail: 0, sailTarget: 0, ...over });
    w.state.ships.push(o); w.holds.set(o.id, { items: { ...cargo }, cap: 90 });
    return o;
  };
  return { ...g, foe, shipId: ship };
}

test('Kaserne: erst bauen, dann ausbilden, Truppen kommen einzeln und auch ohne den Spieler', () => {
  const t = Army.emptyTroops();
  assert.match(Army.train(t, 1, 5, T0).error, /noch keine Kaserne/);
  assert.ok(Army.raise(t, 'port_royal', T0, isle).built);
  assert.deepEqual([t.home, t.level, t.recruits.n], ['port_royal', 1, 60]);
  assert.match(Army.train(t, 2, 5, T0).error, /Stufe 2/);
  assert.match(Army.train(t, 1, 21, T0).error, /höchstens 20/);
  assert.ok(Army.train(t, 1, 20, T0).until > T0);
  assert.match(Army.train(t, 1, 1, T0).error, /läuft schon/);
  assert.equal(t.recruits.n, 40);
  assert.deepEqual(Army.settle(t, T0 + TROOPS[1].seconds * 1000 * 7.5, isle), []);
  assert.equal(t.camp[1], 7);
  const copy = Army.restoreTroops(JSON.parse(JSON.stringify(t)));
  assert.equal(Army.settle(copy, T0 + HOUR, isle).length, 1, 'nach dem Laden geht es weiter');
  assert.deepEqual([copy.camp[1], copy.queue], [20, null]);
});

test('Ausbau: jede Stufe schaltet Truppen frei und schafft Platz, Bauzeit läuft offline', () => {
  const t = Army.emptyTroops();
  Army.raise(t, 'port_royal', T0, isle);
  Army.raise(t, 'port_royal', T0, isle);
  assert.match(Army.raise(t, 'port_royal', T0, isle).error, /schon gebaut/);
  assert.equal(Army.settle(t, T0 + BARRACKS[1].minutes * 60000, isle).length, 1);
  assert.deepEqual([t.level, Army.armyLimit(t)], [2, BARRACKS[1].army]);
  t.camp = { 1: BARRACKS[1].army };
  assert.match(Army.train(t, 1, 1, T0).error, /Bau sie aus/);
});

test('Rekruten: eine satte Insel schickt mehr als eine hungernde, und nie mehr als ihr Vorrat', () => {
  const after = (food, hours) => { const t = { ...Army.emptyTroops(), home: 'port_royal', level: 1, recruits: { n: 0, at: T0 } }; Army.settle(t, T0 + hours * HOUR, { pop: 3000, food }); return t.recruits.n; };
  assert.equal(Math.round(after(1, 1)), 36);
  assert.ok(after(0, 1) < after(1, 1) / 3);
  assert.equal(after(1, 100), Army.recruitCap(isle));
});

test('Kosten: eigene Ware zuerst, der Rest mit Aufschlag vom Markt', () => {
  const eco = Eco.createEconomy(), row = i => Eco.marketRow(eco, 'port_royal', i);
  const none = Army.trainQuote(3, 10, () => 0, row), all = Army.trainQuote(3, 10, () => 1000, row);
  assert.deepEqual(none.buy, { proviant: 40, rum: 4, waffen: 5 });
  assert.equal(all.gold, TROOPS[3].gold * 10);
  assert.ok(none.gold > all.gold && Object.keys(all.buy).length === 0);
});

test('Kampf: der Stärkere gewinnt und verliert weniger, je größer sein Vorsprung ist', () => {
  const half = () => 0.5;
  const big = Army.fight(40, 10, half), small = Army.fight(12, 10, half), lost = Army.fight(5, 10, half);
  assert.ok(big.win && small.win && big.left > small.left);
  assert.ok(!lost.win && lost.enemy > 0.8 && lost.left < 0.5);
  assert.equal(Army.sizeOf(Army.thin({ 1: 10, 2: 7, 3: 3 }, 0.5)), 10);
  assert.ok(Army.thin({ 1: 10, 3: 10 }, 0.6)[3] > Army.thin({ 1: 10, 3: 10 }, 0.6)[1], 'die Besseren halten länger durch');
  assert.deepEqual(Army.thin({ 1: 3 }, 0), {});
});

test('Anfragen: nur gültige Truppenbefehle kommen durch', () => {
  assert.deepEqual(sanitizePortRequest({ action: 'troop_train', tier: 1, qty: 5, max: 90 }), { action: 'troop_train', args: { tier: 1, qty: 5, max: 90 } });
  for (const bad of [{ action: 'troop_train', tier: 4, qty: 5 }, { action: 'troop_train', tier: 1, qty: -5 }, { action: 'troop_load', tier: 1, qty: 1 }, { action: 'troop_x', tier: 1 }]) assert.equal(sanitizePortRequest(bad), null);
});

test('Im Hafen: bauen, ausbilden und an Bord bringen, Kosten und Bevölkerung stimmen', async () => {
  const g = await game(), pop = g.server.world.economy.ports.port_royal.pop, gold = g.player().gold;
  assert.match((await g.ask({ action: 'troop_train', tier: 1, qty: 5 })).error, /noch keine Kaserne/);
  assert.match((await g.ask({ action: 'troop_build', max: 1 })).error, /teurer/);
  assert.match((await g.ok({ action: 'troop_build' })).message, /Heimathafen/);
  assert.equal(g.player().gold, gold - BARRACKS[0].gold, '10 Planken lagen schon da');
  const v = await g.ok({ action: 'troop_train', tier: 1, qty: 10 });
  assert.equal(v.workshop.troops.queue.qty, 10);
  assert.ok(g.server.world.economy.ports.port_royal.pop < pop - 9);
  await g.wait(460);
  assert.equal(g.army().camp[1], 10);
  assert.ok(g.inbox.some(m => m.type === 'troops' && /fertig ausgebildet/.test(m.text)));
  const ship = g.player().activeShip;
  assert.match((await g.ok({ action: 'troop_load', ship, tier: 1, qty: 99 })).message, /10 Landratten an Bord/);
  await g.ok({ action: 'ship_buy', shipType: 'schaluppe' });
  const sloop = g.player().activeShip;
  g.army().camp = { 1: 12 };
  assert.match((await g.ok({ action: 'troop_load', ship: sloop, tier: 1, qty: 12 })).message, /10 Landratten/, 'mehr passen nicht auf eine Schaluppe');
  assert.match((await g.ask({ action: 'ship_sell' })).error, /noch Truppen/);
  await g.ok({ action: 'troop_load', ship: sloop, tier: 1, qty: -10 });
  assert.equal(g.army().camp[1], 12);
  await g.ok({ action: 'ship_sell' });
});

test('Scheitert die Buchung, liegt die Ware wieder auf dem Markt und nichts ist passiert', async () => {
  const g = await game(), stock = g.server.world.economy.ports.port_royal.stock;
  await g.ok({ action: 'troop_build' });
  g.player().gold = 3;
  const before = stock.rum;
  assert.match((await g.ask({ action: 'troop_train', tier: 1, qty: 10 })).error, /kostet/);
  assert.deepEqual([stock.rum, g.army().queue], [before, null]);
});

test('Umzug: Kaserne ist eine Weile zu, Truppen kommen mit, Heimathafen wechselt', async () => {
  const g = await game();
  await g.ok({ action: 'troop_build' });
  g.army().camp = { 1: 5 };
  assert.match((await g.ask({ action: 'troop_move' })).error, /schon dein Heimathafen/);
  await g.say({ type: 'sail' });
  const { port } = MAP.islands.find(i => i.id === 'eisenfels');
  Object.assign(g.ship(), { x: port.x, y: port.y });
  await g.wait(2);
  assert.match((await g.ok({ action: 'troop_move' })).message, /Eisenfels/);
  assert.deepEqual([g.player().homePort, g.player().gold], ['eisenfels', 20000 - BARRACKS[0].gold - ARMY_RULES.move.gold]);
  assert.match((await g.ask({ action: 'troop_train', tier: 1, qty: 1 })).error, /zieht gerade um/);
  await g.wait(ARMY_RULES.move.hours * 3600 / 60);
  const t = Army.restoreTroops(g.army());
  Army.settle(t, t.closedUntil, isle);
  assert.ok(Army.trainBlock(t, 1, t.closedUntil) === null && t.camp[1] === 5);
});

test('Entern: erst sturmreif schießen, dann längsseits. Die Ladung ist sicher, das Schiff muss erst in die Werft', async () => {
  const g = await atSea({ 2: 30 }), o = g.foe({ sails: 0 }, { rum: 20, tuch: 5 });
  let a = g.snap().troops.action;
  assert.deepEqual([a.kind, a.ready], ['entern', false]);
  assert.match(a.why, /Zu stark|zu stark/);
  o.structure = o.structureMax * 0.4; o.crew = o.crewMax * 0.4;
  a = g.snap().troops.action;
  assert.ok(a.ready, a.why);
  assert.equal(a.odds, 'gut');
  await g.say({ type: 'troops' });
  assert.ok(g.snap().troops.fight);
  await g.wait(BOARDING.seconds + 1);
  assert.equal(Sim.getShip(g.server.world.state, 'x1'), undefined);
  const prize = g.server.world.state.ships.find(s => /Prise/.test(s.name));
  assert.ok(prize && prize.hull === 'brigg' && g.snap().state.ships.find(s => s.id === prize.id).mine);
  assert.deepEqual(g.server.world.holds.get(prize.id).items, { rum: 20, tuch: 5 });
  assert.equal(g.server.world.state.crates.length, 0, 'nichts geht über Bord');
  assert.ok(Army.sizeOf(g.army().aboard[g.shipId]) > 0 && Army.sizeOf(g.army().aboard[g.shipId]) < 30);
  const port = MAP.islands.find(i => i.id === 'fischerhuk');
  Object.assign(prize, { x: port.port.x, y: port.port.y });
  await g.wait(3);
  assert.equal(g.player().ships.length, 1, 'noch kein Schiff der Flotte');
  const [w] = g.army().wrecks;
  assert.deepEqual([w.type, w.port, w.paid], ['brigg', 'fischerhuk', false]);
  assert.equal(g.player().items.find(i => i.type === 'rum' && i.port === 'fischerhuk').quantity, 20);
  assert.ok(g.inbox.some(m => m.type === 'troops' && m.title === 'Prise eingebracht'));
  assert.ok(g.snap().state.ships.find(s => s.id === g.server.world.shipOf(g.id)));
});

test('Entern: Ein Kriegsschiff des Reichs wird zur Prise, und das Reich baut es neu', async () => {
  const g = await atSea({ 2: 30 }, undefined, { npcs: { traders: [], pirates: [] }, empire: true }), w = g.server.world;
  await g.wait(25);
  const u = w.empire.navy.find(n => n.shipId), o = Sim.getShip(w.state, u.shipId), id = o.id;
  Object.assign(g.ship(), { ...SEA, speed: 0, sail: 0 });
  Object.assign(o, { x: SEA.x + 30, y: SEA.y, speed: 0, sail: 0, sailTarget: 0, crew: 60, structure: o.structureMax * 0.4, protected: false });
  const a = g.snap().troops.action;
  assert.deepEqual([a?.kind, a?.target, a?.ready], ['entern', id, true], a?.why);
  await g.say({ type: 'troops' });
  await g.wait(BOARDING.seconds + 1);
  assert.equal(Sim.getShip(w.state, id), undefined);
  assert.ok(w.state.ships.some(s => /Prise/.test(s.name)));
  assert.deepEqual([u.state, u.shipId], ['build', null]);
  assert.ok(w.empire.view().sites.length + w.empire.view().waiting > 0);
});

test('Entern: Abgeschlagen, wenn die eigenen Leute zu wenige sind, danach eine Pause', async () => {
  const g = await atSea({ 1: 10 }), o = g.foe();
  o.structure = o.structureMax * 0.4;
  const a = g.snap().troops.action;
  assert.deepEqual([a.ready, a.odds], [true, 'schlecht']);
  const crew = o.crew;
  await g.say({ type: 'troops' });
  await g.wait(BOARDING.seconds + 1);
  assert.ok(Sim.getShip(g.server.world.state, 'x1').alive && o.crew < crew);
  assert.equal(Army.sizeOf(g.army().aboard[g.shipId]), 4);
  assert.match(g.snap().troops.action.why, /sammeln/);
});

test('Volle Flotte: Der Hafen kauft die Prise, und dieselbe Prise zählt nie zweimal', async () => {
  const g = await game(), store = g.server.guests, p = { key: 'k1', type: 'brigg', name: 'Kraken', port: 'eisenfels', cond: { hull: 50, rig: 50, crew: 20 }, goods: { rum: 3 }, gold: 300 };
  const r = await store.prizeShip(g.captain, p), again = await store.prizeShip(g.captain, p);
  assert.ok(r.kept && again.kept && g.player().ships.length === 2);
  while (g.player().ships.length < SHIP_RULES.maxShips) await store.prizeShip(g.captain, { ...p, key: `k${g.player().ships.length + 1}` });
  const gold = g.player().gold, sold = await store.prizeShip(g.captain, { ...p, key: 'voll' });
  assert.deepEqual([sold.kept, g.player().gold - gold], [false, 300]);
});

test('Jede Truppenstufe hat ihr Ziel: gleich große Schiffe, halbe Mannschaft', () => {
  const o = (tier, hull, crew) => ({ kind: 'pirate', tier, hull, crew: crew / 2 });
  const look = (men, s) => Army.odds(Army.boardingStrength(men, s), Army.defenceOf(s));
  assert.equal(look({ 1: 10 }, o(1, 'schaluppe', 80)), 'gut');
  assert.deepEqual([1, 2].map(t => look({ [t]: 20 }, o(2, 'brigg', 140))), ['schlecht', 'gut']);
  assert.deepEqual([1, 2, 3].map(t => look({ [t]: 30 }, o(3, 'fregatte', 220))), ['schlecht', 'schlecht', 'gut']);
  assert.equal(look({ 3: 50 }, o(4, 'schwer', 300)), 'gut');
});

test('Prise in der Werft: herrichten kostet Material und Lohn, zerlegen bringt Bauteile', async () => {
  const g = await game(), wreck = (id, port = 'port_royal') => ({ id, type: 'fregatte', name: 'Totenkopf', port, paid: false });
  await g.ok({ action: 'view' });
  const army = () => g.server.workshops.entries.get(g.captain).all.troops, stock = g.server.world.economy.ports.port_royal.stock;
  army().wrecks = [wreck('a'), wreck('b'), wreck('c', 'eisenfels')];
  assert.match((await g.ask({ action: 'troop_refit', id: 'c' })).error, /Eisenfels/);
  assert.match((await g.ask({ action: 'troop_scrap', id: 'x' })).error, /nicht mehr/);
  const need = Army.refitGoods('fregatte'), lager = i => g.player().items.filter(o => o.type === i && o.port === 'port_royal').reduce((a, o) => a + o.quantity, 0);
  for (const i of Object.keys(need)) stock[i] = 100;
  stock.kanone = 0; g.player().gold = 9000;
  assert.match((await g.ask({ action: 'troop_refit', id: 'a' })).error, /fehlt gerade.*Kanone/);
  assert.equal(g.player().gold, 9000);
  stock.kanone = 100;
  assert.match((await g.ask({ action: 'troop_refit', id: 'a', max: 10 })).error, /teurer/);
  const before = { ...stock };
  await g.ok({ action: 'troop_refit', id: 'a' });
  assert.ok(before.rumpfteile - stock.rumpfteile + 1 >= need.rumpfteile && g.player().gold < 9000 - SHIP_TYPES.fregatte.labour * PRIZE.refit);
  assert.match((await g.ask({ action: 'troop_refit', id: 'a' })).error, /nicht mehr/, 'nicht zweimal bezahlen');
  await g.wait(3);
  assert.equal(g.player().ships.filter(s => s.name === 'Totenkopf' && s.hull === 100).length, 1);
  assert.deepEqual(army().wrecks.map(w => w.id), ['b', 'c']);
  const had = lager('rumpfteile');
  await g.ok({ action: 'troop_scrap', id: 'b' });
  assert.equal(lager('rumpfteile') - had, Army.scrapGoods('fregatte').rumpfteile);
  assert.deepEqual(army().wrecks.map(w => w.id), ['c']);
});

test('Prisen heißen in der Werft nur noch nach ihrem Eigennamen', () => {
  assert.equal(properName('Piratenbrigg Schwarze Witwe'), 'Schwarze Witwe');
  assert.equal(properName('Brigg Seestern (Hein)'), 'Seestern');
  assert.equal(properName('Totenkopf'), 'Totenkopf');
});

test('Prisen: Herrichten und verkaufen lohnt sich nicht, bezahlte überstehen einen Neustart, zu viele werden zerlegt', async () => {
  const worth = goods => Object.entries(goods).reduce((a, [i, n]) => a + n * Eco.GOODS[i].base, 0);
  for (const [type, t] of Object.entries(SHIP_TYPES)) assert.ok(worth(Army.refitGoods(type)) + t.labour * PRIZE.refit > t.price * SHIP_RULES.resale, type);
  const g = await game();
  await g.ok({ action: 'view' });
  const e = g.server.workshops.entries.get(g.captain);
  e.all.troops = Army.restoreTroops(JSON.parse(JSON.stringify({ ...Army.emptyTroops(), wrecks: [{ id: 'alt', type: 'brigg', name: 'Kraken', port: 'eisenfels', paid: true }] })));
  await g.wait(3);
  assert.ok(g.player().ships.some(s => s.name === 'Kraken' && s.port === 'eisenfels'));
  const w = n => ({ id: `w${n}`, type: 'brigg', name: 'Alt', port: 'eisenfels', paid: false });
  e.all.troops.wrecks = Array.from({ length: PRIZE.wrecks }, (_, n) => w(n));
  g.server.troops.prize(g.captain, g.server.guests, { key: 'neu', type: 'brigg', name: 'Neu', port: 'eisenfels', goods: { rum: 2 }, gold: 0 });
  await g.wait(3);
  assert.equal(e.all.troops.wrecks.length, PRIZE.wrecks);
  const segel = g.player().items.find(i => i.type === 'segeltuch' && i.port === 'eisenfels');
  assert.equal(segel?.quantity, Army.scrapGoods('brigg').segeltuch);
});

test('Spieler gegen Spieler: Der Verlierer liegt sofort im Hafen, Truppen und Ladung sind weg, die geschenkte Schaluppe gibt es nicht umsonst', async () => {
  const g = await atSea({ 3: 30 }), b = g.join();
  await b.ok({ action: 'view' });
  await b.say({ type: 'sail' });
  const theirs = b.ship();
  Object.assign(theirs, { x: g.ship().x + 32, y: g.ship().y, speed: 0, sail: 0, sailTarget: 0, crew: 30 });
  g.server.world.holds.get(theirs.id).items = { tabak: 7 };
  await g.say({ type: 'troops' });
  assert.ok(b.snap().troops.attacked);
  await g.wait(BOARDING.seconds + 1);
  assert.equal(b.ship(), undefined);
  assert.equal(b.inbox.find(m => m.type === 'docked')?.outcome, 'niederlage');
  const [u] = [...g.server.world.boarding.prizes.values()];
  assert.equal(u.keep, false);
  assert.deepEqual(g.server.world.holds.get(u.shipId).items, { tabak: 7 });
});

test('Schiff versenkt: Die Truppen an Bord sind verloren', async () => {
  const g = await atSea({ 1: 10 });
  g.ship().structure = 0;
  await g.wait(20);
  assert.deepEqual(g.army().aboard, {});
});

test('Piratennest: landen, die Landung sichern, Beute und Truppen abholen', async () => {
  const g = await atSea({ 1: 30 });
  await g.wait(1);
  const nests = g.server.world.nests;
  assert.equal(nests.all().length, NESTS.slots.length + 1, 'dazu die Piratenfestung');
  assert.equal(new Set(nests.all().map(n => n.islet)).size, NESTS.slots.length + 1, 'auf jeder Insel höchstens eines');
  const nest = nests.slots.find(s => s.level === 1).nest, land = coveById(nest.islet).landing;
  Object.assign(g.ship(), { x: land.x, y: land.y, speed: 0 });
  const a = g.snap().troops.action;
  assert.deepEqual([a.kind, a.ready, a.odds], ['landen', true, 'gut']);
  await g.say({ type: 'troops' });
  assert.ok(g.army().raid && !g.army().aboard[g.shipId] && !nests.all().some(n => n.id === nest.id));
  assert.equal(g.snap().state.nests.find(n => n.kind === 'lager').state, 'kampf');
  await g.wait(NESTS.levels[1].minutes * 60 / NESTS.guard.pace + 20);
  assert.equal(g.army().raid.state, 'sieg', 'mit Schiff vor der Küste geht es doppelt so schnell');
  Object.assign(g.ship(), { x: land.x, y: land.y, speed: 0 });
  assert.equal(g.snap().troops.action.kind, 'abholen');
  await g.say({ type: 'troops' });
  assert.equal(g.army().raid, null);
  assert.ok(Army.sizeOf(g.army().aboard[g.shipId]) > 20);
  assert.ok(total(g.server.world.holdOf(g.id).items) > 3);
});

test('Piratenfestung: erobern beruhigt das Nadelöhr, danach ist sie wieder besetzt', async () => {
  const g = await atSea({ 3: 30 }), { world } = g.server, { nests, economy: eco } = world, at = MAP.fort.landing;
  await g.wait(1);
  assert.equal(nests.fort.nest.level, FORT.level);
  assert.equal(g.snap().state.fort, null);
  g.server.world.nests.fort.nest.goods = { rum: 20 };
  // Mehr Leute, als auf eine Fregatte passen: Es geht um den Ablauf, nicht um das Glück im Kampf
  world.boarding.view(g.id).men[3] = 80;
  Object.assign(g.ship(), { x: at.x, y: at.y, speed: 0 });
  assert.match(g.snap().troops.action.name, /^Piratenfestung/);
  await g.say({ type: 'troops' });
  assert.deepEqual(g.snap().state.fort, { fight: true });
  assert.ok(!nests.all().some(n => n.islet === MAP.fort.id), 'niemand sonst kann jetzt landen');
  await g.wait(NESTS.levels[4].minutes * 60 / NESTS.guard.pace + 20);
  assert.equal(g.army().raid.state, 'sieg');
  assert.ok(g.snap().state.fort.calm > FORT.calmMinutes - 5);
  assert.ok(g.inbox.some(m => m.type === 'troops' && m.title === 'Festung erobert!'));
  g.army().raid.men = { 3: 20 };
  Object.assign(g.ship(), { x: at.x, y: at.y, speed: 0 });
  await g.say({ type: 'troops' });
  assert.equal(g.army().raid, null);
  // Die Ruhe übersteht einen Neustart, Unsinn nicht
  assert.deepEqual(Eco.restoreEconomy(JSON.parse(JSON.stringify(eco))).fort, eco.fort);
  assert.equal(Eco.restoreEconomy({ ports: {}, fort: { calmUntil: 'x' } }).fort, undefined);
  assert.equal(Eco.restoreEconomy({ ports: {}, time: 10, fort: { calmUntil: 1e9 } }).fort.calmUntil, 10 + FORT.calmMinutes);
  eco.fort.calmUntil = eco.time;
  await g.wait(10);
  assert.ok(nests.fort.nest && !eco.fort, 'wieder besetzt');
  assert.ok(g.snap().events.some(e => e.type === 'fort' && e.held));
});

test('Piratenfestung: ein gescheiterter Angriff ändert nichts', async () => {
  const g = await atSea({ 1: 5 }), { nests, economy } = g.server.world, at = MAP.fort.landing;
  await g.wait(1);
  Object.assign(g.ship(), { x: at.x, y: at.y, speed: 0 });
  await g.say({ type: 'troops' });
  await g.wait(NESTS.levels[4].minutes * 60 / NESTS.guard.pace + 20);
  assert.equal(economy.fort, undefined);
  g.army().raid = null;                    // Überlebende abgeholt
  await g.wait(10);
  assert.ok(nests.fort.nest);
});

test('Nadelöhr: Piraten der Festung bleiben dort, nach der Eroberung ziehen sie und die starken Piraten ab', () => {
  const w = createWorld({ random: seeded(4), npcs: { traders: [] }, discoveries: false, weather: false }), run = s => { for (let i = 0; i < s * 60; i++) w.tick(); };
  const raiders = w.npcs.list.filter(n => n.fort), water = dangerAt(MAP, MAP.fort.landing), ships = () => w.state.ships.filter(s => s.kind === 'pirate');
  run(200);
  assert.equal(raiders.filter(n => n.shipId).length, FORT.raiders.length);
  for (const n of raiders) { const s = Sim.getShip(w.state, n.shipId); assert.ok(Math.hypot(s.x - MAP.narrows.x, s.y - MAP.narrows.y) < MAP.narrows.r + 300); }
  // Ein Spieler sieht zu: Niemand löst sich vor seinen Augen in Luft auf
  w.join(1); const me = Sim.getShip(w.state, w.launch(1, 'port_royal')), one = Sim.getShip(w.state, raiders[0].shipId);
  Object.assign(me, { x: one.x + 300, y: one.y });
  w.nests.raidOver(MAP.fort.id, true);
  run(0.1);
  assert.ok(Sim.getShip(w.state, one.id));
  w.dropShip(1);
  run(30);
  assert.equal(raiders.filter(n => n.shipId).length, 0);
  assert.ok(!w.npcs.list.some(n => n.shipId && n.waters === water), 'auch die starken sind weg');
  assert.equal(ships().length, w.npcs.list.length - raiders.length, 'sie kreuzen jetzt woanders');
  w.economy.fort.calmUntil = w.economy.time;
  run(30);
  assert.equal(raiders.filter(n => n.shipId).length, FORT.raiders.length);
});

test('Landung ohne Schiff: läuft auch nach dem Laden weiter, dauert länger und kostet mehr', () => {
  const run = guarded => {
    const t = { ...Army.emptyTroops(), home: 'port_royal', level: 1 };
    Army.startRaid(t, { islet: MAP.islets[0].id, level: 2, goods: { rum: 9 }, gold: 50 }, { 1: 40 }, T0);
    const c = Army.restoreTroops(JSON.parse(JSON.stringify(t)));
    const half = NESTS.levels[2].minutes * 30000;
    const early = Army.advanceRaid(c, T0 + half, guarded, () => 0.5);
    if (!early) assert.ok(Army.advanceRaid(c, T0 + 2 * half, guarded, () => 0.5));
    return { early, left: Army.sizeOf(c.raid.men), state: c.raid.state };
  };
  const alone = run(false), covered = run(true);
  assert.deepEqual([alone.early, covered.early, alone.state], [false, true, 'sieg']);
  assert.ok(covered.left > alone.left);
});

test('Speichern: Unsinn wird verworfen, alte Spielstände bekommen eine leere Armee', () => {
  assert.deepEqual(restoreWorkshops({ v: 4, nextId: 1, shops: [], crew: null }).troops, Army.emptyTroops());
  const t = Army.restoreTroops({ home: 'atlantis', level: 9, camp: { 1: -4, 2: 3, 9: 5 }, queue: { tier: 7, qty: 3 }, raid: { islet: 'nirgends' }, aboard: { a: { 1: 0 } } });
  assert.deepEqual([t.home, t.level, t.camp, t.queue, t.raid, t.aboard], [null, 0, { 2: 3 }, null, null, {}]);
});

test('Leiste auf See: nennt, was geht oder fehlt, und drängt sich bei fremden Händlern nicht auf', async () => {
  const { troopHint, troopBanner } = await import('../src/client/troopbar.js');
  const entern = { n: 10, fight: null, attacked: null, action: { kind: 'entern', target: 'h1', name: 'Brigg Anna', own: 26, enemy: 9, odds: 'gut', ready: false, why: 'Näher heran, längsseits gehen.' } };
  assert.equal(troopHint(null), null);
  assert.equal(troopHint(entern, { enemyId: 'h2' }), null, 'nur im Vorbeifahren');
  assert.match(troopHint(entern, { enemyId: 'h1' }).text, /längsseits/);
  assert.equal(troopHint(entern, { enemyId: 'h1' }).ready, false);
  const ready = { ...entern, action: { ...entern.action, ready: true, why: null } };
  assert.deepEqual([troopHint(ready).ready, troopHint(ready).text], [true, 'Kraft 26 gegen 9']);
  assert.equal(troopHint(ready, { auto: true }), null, 'unter dem Steuermann nicht');
  assert.ok(troopHint({ ...entern, attacked: { p: 0.4, name: 'Seeteufel' } }, { auto: true }).alarm, 'ein Überfall wird immer gezeigt');
  assert.equal(troopBanner({ type: 'captured', ship: 'h1', by: 'p2', name: 'Anna', fell: 0 }, String), null, 'Sache anderer Spieler');
  assert.match(troopBanner({ type: 'captured', ship: 'h1', by: 'player', name: 'Anna', fell: 1 }, String)[1], /1 deiner Leute ist gefallen/);
});

test('Alte Werkstätten: Waffen sind nur frei, wo schon Kanonen freigeschaltet waren', () => {
  const smith = nodes => restoreWorkshops({ v: 2, nextId: 2, shops: [{ id: 1, port: 'eisenfels', type: 'schmiede', nodes }] }).shops[0];
  assert.ok(!canMake(smith(['h1']), 'waffen'));
  assert.ok(canMake(smith(['h1', 'h2']), 'waffen'));
});
