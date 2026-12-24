// Tests der Mannschaft: Freischaltung, Stufen, Perks, Lohn, Umstieg alter
// Werkstätten, Handelskapitän, Kriegskapitän, Steuermann und Verlust.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Sim from '../src/sim/index.js';
import * as Eco from '../src/world/economy.js';
import * as WS from '../src/craft/workshop.js';
import * as C from '../src/crew/crew.js';
import { BONUS_CAPS, FLEET_RULES } from '../src/config/mannschaft.js';
import { MAP, islandById } from '../src/world/map.js';
import { insurancePays } from '../src/config/schiffe.js';
import { toWorldView } from '../src/client/net.js';
import { setCourse, findEnemy, steer } from '../server/autopilot.mjs';
import { startServer, sanitizePortRequest } from '../server/index.mjs';

const HOUR = 3600;
const SEA = { x: MAP.pirateWaters[0].x, y: MAP.pirateWaters[0].y };         // Kronsee: freies Wasser
const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const settled = async () => { for (let i = 0; i < 4; i++) await new Promise(ok => setImmediate(ok)); };

/** Server ohne eigene Uhr mit einem verbundenen Gast. ask(): Hafen-Anfrage, Antwort ist die Ansicht */
async function game(world = {}) {
  const server = await startServer({ manual: true, log: () => {}, world: { npcs: false, captains: false, weather: false, random: seeded(), ...world } });
  const inbox = [], on = {};
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, on: (type, fn) => { on[type] = fn; }, send: d => inbox.push(JSON.parse(d)), close() {} };
  const id = server.connect(ws), captain = `gast-${id}`;
  const say = async msg => { on.message(JSON.stringify(msg)); await settled(); };
  const ask = async msg => { await say({ type: 'port', ...msg }); return inbox.filter(m => m.type === 'port').at(-1); };
  const ok = async msg => { const v = await ask(msg); assert.equal(v.error, undefined, v.error); return v; };
  await ok({ action: 'view' });
  const player = () => server.guests.players.get(captain), crew = () => server.workshops.entries.get(captain).all.crew;
  const wait = async seconds => { for (let i = 0; i < seconds; i += 10) { server.advance(10); await settled(); } };
  crew().trips = 100;
  player().gold = 20000;
  const shipNow = () => Sim.getShip(server.world.state, server.world.shipOf(id));
  return { server, id, captain, on, inbox, say, ask, ok, player, crew, wait, shipNow };
}

/** Einstellen und auf dem zweiten Schiff des Spielers einsetzen */
async function withCaptain(g, role, type = 'brigg') {
  const first = g.player().activeShip;
  await g.ok({ action: 'ship_buy', shipType: type });
  const second = g.player().activeShip;
  await g.ok({ action: 'ship_switch', ship: first });
  await g.ok({ action: 'crew_hire', role });
  await g.ok({ action: 'crew_cash', gold: 2000 });
  const e = g.crew().list.at(-1);
  await g.ok({ action: 'crew_ship', id: e.id, ship: second });
  return { id: e.id, first, second, get: () => g.crew().list.find(m => m.id === e.id) };
}

test('Freischaltung: erster Platz früh, zweiter erst mit Fahrten und einem Angestellten auf Stufe 3, mehr als zwei nie', () => {
  const crew = C.emptyCrew();
  assert.match(C.hire(crew, 'verwalter', 9999).error, /eigenen Fahrten/);
  crew.trips = C.CREW_RULES.slots[0].trips;
  assert.match(C.hire(crew, 'verwalter', 10).error, /Handgeld/);
  const { member } = C.hire(crew, 'verwalter', 9999);
  crew.trips = 1000;
  assert.match(C.hire(crew, 'krieger', 9999).error, /Stufe 3/);
  member.xp.verwalter = C.CREW_RULES.levelHours[2] * HOUR;
  assert.equal(C.hire(crew, 'krieger', 9999).gold, C.CREW_RULES.slots[1].gold);
  assert.match(C.hire(crew, 'krieger', 9999).error, /Mehr als 2/);
  crew.list.pop();
  assert.equal(C.hire(crew, 'haendler', 9999).gold, C.CREW_RULES.rehire, 'ein freier Platz kostet nur noch Handgeld');
});

test('Stufen: Lohn und Wirkung steigen, Perks auf Stufe 3 und 5, je Aufgabe getrennt', () => {
  const crew = C.emptyCrew(), e = C.addMember(crew, 'verwalter');
  assert.equal(C.levelOf(e), 1);
  assert.match(C.choosePerk(e, 3, 'a').error, /Stufe 3/);
  e.xp.verwalter = 1e9;
  assert.equal(C.levelOf(e), C.MAX_LEVEL);
  assert.deepEqual(C.openPerks(e), [3, 5]);
  assert.equal(C.choosePerk(e, 3, 'a').perk.name, 'Geizhals');
  assert.match(C.choosePerk(e, 3, 'b').error, /schon gewählt/);
  assert.ok(C.boost(e).buy > 0 && C.wage(e) > C.wage(e, 1));
  C.changeRole(e, 'steuermann', 0);
  assert.equal(C.levelOf(e), 1);
  assert.ok(C.absence(e, 1000) === 'einarbeitung' && !C.absence(e, 25 * HOUR * 1000));
  C.changeRole(e, 'verwalter', 0);
  assert.equal(C.levelOf(e), C.MAX_LEVEL, 'sein altes Können bleibt');
});

test('Obergrenze: Verwalter und Ausbau zusammen überschreiten sie nicht, der Ausbau allein wird nie gekürzt', () => {
  const s = Object.assign(WS.createShop(1, 'eisenfels', 'schmiede'), { levels: { tempo: 1 } });
  const own = WS.effects(s).speed;
  s.staff = { by: 'manager', boost: { speed: 5 } };
  assert.ok(Math.abs(WS.effects(s).speed - 1 - BONUS_CAPS.speed) < 1e-9);
  s.staff.boost.speed = 0.01;
  assert.ok(Math.abs(WS.effects(s).speed - own - 0.01) < 1e-9);
  s.levels = { tempo: 5 }; s.perks = { tempo3: 'a', tempo5: 'a' };
  s.staff = undefined;
  const full = WS.effects(s).speed;
  s.staff = { by: 'manager', boost: { speed: 0.18 } };
  assert.ok(WS.effects(s).speed >= full);
});

test('Umstieg: Alte Werkstätten bekommen bis zu zwei Verwalter geschenkt, eine dritte wartet', () => {
  const shop = (id, extra) => ({ ...WS.createShop(id, 'eisenfels', 'schmiede'), ...extra });
  const old = { v: 3, nextId: 4, shops: [shop(1, {}), shop(2, { recipe: 'eisen' }), shop(3, { recipe: 'eisen', levels: { tempo: 2 } })] };
  const all = WS.restoreWorkshops(JSON.parse(JSON.stringify(old)), 5000);
  assert.deepEqual(all.crew.intro, { managed: 2, idle: 1 });
  assert.deepEqual(all.crew.list.map(e => e.shop), [3, 2]);
  assert.deepEqual(WS.restoreWorkshops(JSON.parse(JSON.stringify(all)), 9000).crew, all.crew, 'nur einmal, und es überlebt das Speichern');
  assert.equal(WS.restoreWorkshops({ v: 3, nextId: 1, shops: [] }).crew.slots, 0);
  C.staffShops(all, null, 0);
  assert.deepEqual(all.shops.map(s => s.staff.by), [null, 'manager', 'manager']);
  C.staffShops(all, 'eisenfels', 0);
  assert.equal(all.shops[0].staff.by, 'self');
});

test('Ohne Verwalter läuft eine Werkstatt nur, solange der Spieler im Hafen liegt', async () => {
  const g = await game(), shop = () => g.server.workshops.entries.get(g.captain).all.shops[0];
  g.server.world.economy.ports.port_royal.stock.holz = 150;
  await g.ok({ action: 'ws_build', kind: 'saegewerk' });
  await g.ok({ action: 'trade', item: 'holz', qty: 40, place: 'hold' });
  assert.match((await g.ok({ action: 'ws_set', shop: 1, recipe: 'planken' })).message, /Rezept gewählt: Planken. Es fehlen noch Rohstoffe/);
  await g.ok({ action: 'ws_put', shop: 1, item: 'holz', qty: 40 });
  assert.match((await g.ok({ action: 'ws_set', shop: 1, recipe: 'planken' })).message, /Stellt jetzt laufend Planken her/);
  await g.wait(600);
  const made = shop().store.planken;
  assert.ok(made > 0 && shop().cash === 0, 'selbst arbeiten kostet keinen Lohn');
  await g.say({ type: 'sail' });
  await g.say({ type: 'input', cmd: { rudder: 0, sailSet: 0 } });
  Object.assign(g.shipNow(), { ...SEA, speed: 0, sail: 0 });          // auf See, weit weg von jedem Hafen
  await g.wait(600);
  assert.ok((shop().store.planken ?? 0) - made <= 1);
  assert.equal(shop().halt, 'verwalter');
  // Mit Verwalter geht es auch auf See weiter, sein Lohn kommt aus der Kasse der Werkstatt
  const e = C.addMember(Object.assign(g.crew(), { slots: 1 }), 'verwalter');
  e.shop = 1; shop().cash = 500; shop().buy.holz = 50;
  await g.wait(1200);
  assert.ok(shop().store.planken > made + 5);
  assert.ok(e.xp.verwalter > 1000 && shop().report.wages > 0);
});

test('Handelskapitän: fährt seine Route, auch wenn der Spieler auf See ist, und füllt die Mannschaftskasse', async () => {
  const g = await game(), cap = await withCaptain(g, 'haendler'), eco = g.server.world.economy;
  // Zuckerbucht hat Rum im Überfluss, Port Royal keinen
  Object.assign(eco.ports.zuckerbucht.stock, { rum: 2000 });
  eco.ports.port_royal.stock.rum = 0;
  assert.match((await g.ask({ action: 'crew_order', id: cap.id, on: true })).error, /Route/);
  await g.ok({ action: 'crew_route', id: cap.id, a: 'port_royal', b: 'zuckerbucht', out: null, back: 'rum' });
  await g.ok({ action: 'crew_order', id: cap.id, on: true });
  await g.say({ type: 'sail' });
  for (let i = 0; i < 36; i++) { Object.assign(g.shipNow(), { ...SEA, speed: 0 }); await g.wait(100); }
  const e = cap.get();
  assert.ok(e.earned > 0, `Gewinn ${e.earned}, ${e.ship.why}`);
  assert.equal(g.crew().cash, 2000 + e.earned - (C.wage(e) * e.xp.haendler / C.ROLES.haendler.learn / HOUR - e.due | 0) , 'Kasse = Einlage + Gewinn - Lohn');
  assert.match((await g.ask({ action: 'view' })).error, /auf See/);
});

test('Handelskapitän: wartet, statt mit Verlust zu fahren, und sagt warum', async () => {
  const g = await game(), cap = await withCaptain(g, 'haendler');
  await g.ok({ action: 'crew_route', id: cap.id, a: 'port_royal', b: 'zuckerbucht', out: 'rum', back: null });
  await g.ok({ action: 'crew_order', id: cap.id, on: true });
  g.server.world.economy.ports.port_royal.stock.rum = 500;
  g.server.world.economy.ports.zuckerbucht.stock.rum = 5000;
  await g.wait(60);
  assert.equal(cap.get().ship.why, 'preis');
  g.server.world.economy.ports.port_royal.stock.rum = 0;
  await g.wait(90);
  assert.equal(cap.get().ship.why, 'markt');
});

test('Schiff übergeben und zurücknehmen: nicht das eigene, nicht zweimal, Zustand und Vorräte kommen zurück', async () => {
  const g = await game(), cap = await withCaptain(g, 'krieger');
  assert.match((await g.ask({ action: 'ship_switch', ship: cap.second })).error, /Kapitäne/);
  assert.match((await g.ask({ action: 'crew_ship', id: cap.id, ship: cap.first })).error, /führt schon/);
  const s = cap.get().ship;
  s.cond.hull = 71.4; s.ammo.rundkugel = 33; s.food = 2;
  await g.ok({ action: 'crew_ship', id: cap.id, ship: null });
  const ship = g.player().ships.find(o => o.id === cap.second);
  assert.deepEqual([ship.hull, ship.captain], [71, null]);
  const items = Object.fromEntries(g.player().items.filter(i => i.ship === cap.second).map(i => [i.type, i.quantity]));
  assert.deepEqual([items.rundkugel, items.proviant], [33, 2]);
  assert.match((await g.ask({ action: 'crew_ship', id: cap.id, ship: cap.first })).error, /führst du selbst/);
});

test('Kriegskapitän: läuft mit aus, bleibt neben dem Spieler und folgt ihm in den Hafen', async () => {
  const g = await game(), cap = await withCaptain(g, 'krieger');
  await g.say({ type: 'sail' });
  await g.wait(10);
  const fleet = g.server.world.fleet, u = [...fleet.units.values()][0];
  assert.ok(u, 'er ist mit ausgelaufen');
  g.server.world.autopilot(g.id, [{ port: 'eisenfels' }]);
  await g.wait(90);                                         // noch unterwegs: Bei gutem Wind dauert die Fahrt nur gut zwei Minuten
  const mate = Sim.getShip(g.server.world.state, u.shipId), me = g.shipNow();
  assert.ok(Math.hypot(mate.x - me.x, mate.y - me.y) < 500, `Abstand ${Math.round(Math.hypot(mate.x - me.x, mate.y - me.y))}`);
  assert.equal(mate.team, me.team);
  assert.equal(g.server.world.snapshotFor(g.id).state.ships.find(s => s.id === u.shipId).mine, true);
  await g.wait(900);
  assert.equal(g.server.world.atSea(g.id), false);
  assert.deepEqual([cap.get().ship.at, cap.get().ship.port], ['port', 'eisenfels']);
  assert.ok(cap.get().xp.krieger > 600, 'Erfahrung zählt für die Zeit auf See, bei gutem Wind gut zwei Minuten');
});

test('Kriegskapitän: hilft gegen Angreifer, schießt nicht zuerst auf Spieler, Siege zählen für den Spieler', async () => {
  const g = await game();
  await withCaptain(g, 'krieger', 'schwer');
  await g.say({ type: 'sail' });
  await g.wait(10);
  const w = g.server.world, u = [...w.fleet.units.values()][0], me = g.shipNow(), mate = Sim.getShip(w.state, u.shipId);
  Object.assign(me, { x: SEA.x, y: SEA.y, heading: 1.5, speed: 0 });
  Object.assign(mate, { x: SEA.x, y: SEA.y + 120, heading: 1.5 });
  const foe = Object.assign(Sim.createShip('fremd', 'p99', 'Fremder', SEA.x + 180, SEA.y + 50, 0, 'schaluppe'), { kind: 'player' });
  w.state.ships.push(foe);
  g.server.advance(5);
  assert.equal(u.target, null);
  Object.assign(me, { lastHitBy: 'fremd', lastHitAt: w.state.time });
  g.server.advance(1);
  assert.equal(u.target, 'fremd');
  for (let i = 0; i < 90 && foe.alive; i++) { Object.assign(me, { x: SEA.x, y: SEA.y, lastHitBy: 'fremd', lastHitAt: w.state.time }); Object.assign(foe, { x: SEA.x + 180, y: SEA.y + 50 }); await g.wait(10); }
  assert.ok(!foe.alive, 'zusammen mit dem Kapitän besiegt');
  assert.ok(g.inbox.some(m => m.type) && w.snapshotFor(g.id).events.some(e => e.type === 'victory'));
});

test('Verlust: Schiff ist weg, Versicherung zahlt, der Kapitän ist eine Weile verletzt', async () => {
  const g = await game(), cap = await withCaptain(g, 'krieger');
  cap.get().ship.insured = true;
  await g.say({ type: 'sail' });
  await g.wait(10);
  const u = [...g.server.world.fleet.units.values()][0], gold = g.player().gold;
  Sim.getShip(g.server.world.state, u.shipId).structure = -1;
  await g.wait(10);
  assert.equal(g.player().ships.length, 1);
  assert.equal(g.player().gold, gold + insurancePays('brigg'));
  const e = cap.get();
  assert.equal(e.ship, null);
  assert.equal(C.absence(e, g.server.world.state.time * 1000), 'verletzt');
  assert.match(g.crew().news.at(-1).text, /verloren/);
  assert.ok(g.inbox.some(m => m.type === 'crew' && m.bad && m.profile));
});

test('Gast geht: Seine Kapitäne verschwinden aus der Welt', async () => {
  const g = await game();
  await withCaptain(g, 'krieger');
  await g.say({ type: 'sail' });
  await g.wait(10);
  assert.equal(g.server.world.fleet.units.size, 1);
  g.on.close();
  g.server.advance(5);
  assert.equal(g.server.world.fleet.units.size, 0);
});

test('Eigene Kugeln treffen die eigene Flotte nicht', () => {
  const run = team => {
    const state = Sim.createState(3);
    const a = Sim.createShip('a', 'x', 'A', 1000, 1000, 0), b = Sim.createShip('b', team, 'B', 1090, 1000, 0);
    Object.assign(state, { ships: [a, b] });
    const full = b.structure + Object.values(b.armor).reduce((n, z) => n + z.hp, 0);
    for (let i = 0; i < 600; i++) Sim.step(state, { a: { rudder: 0, sailSet: 0, fire: i % 60 ? null : 'starboard', aimRange: 90 } }, 1 / 60);
    return full - b.structure - Object.values(b.armor).reduce((n, z) => n + z.hp, 0);
  };
  assert.ok(run('y') > 0);
  assert.equal(run('x'), 0);
});

test('Steuermann: sieht Feinde früher, segelt besser und weicht mit dem passenden Perk aus', async () => {
  const crew = C.emptyCrew(), e = C.addMember(crew, 'steuermann');
  assert.ok(C.mateOf(crew, 0), 'Lohn wird erst fällig, wenn er steuert');
  e.xp.steuermann = 1e9; crew.cash = 100;
  C.choosePerk(e, 5, 'a');
  const mate = C.mateOf(crew, 0), s = Object.assign(Sim.createShip('p', 'p1', 'P', SEA.x, SEA.y, 0), { kind: 'player' });
  const plain = setCourse(MAP, s, [{ port: 'eisenfels' }]), better = setCourse(MAP, s, [{ port: 'eisenfels' }], mate);
  assert.ok(better.trim > plain.trim && better.skill > plain.skill && better.sight > plain.sight);
  const foe = Object.assign(Sim.createShip('k', 'piraten', 'K', SEA.x, SEA.y + 1000, 0), { kind: 'pirate' });
  const state = Object.assign(Sim.createState(1), { ships: [s, foe] });
  assert.equal(findEnemy(state, s, null, plain.sight), null);
  assert.equal(findEnemy(state, s, null, better.sight)?.id, 'k');
  const near = islandById('zuckerbucht').port;
  Object.assign(s, { x: near.x + 900, y: near.y - 900 }); Object.assign(foe, { x: s.x + 500, y: s.y - 300 });
  const pilot = setCourse(MAP, s, [{ port: 'eisenfels' }], mate);
  const { dodge } = steer(pilot, MAP, state, s, 1 / 60);
  assert.ok(dodge && pilot.port === dodge && dodge !== 'eisenfels', `${dodge}`);
});

test('Anfragen des Browsers werden streng geprüft', () => {
  const ok = m => sanitizePortRequest(m)?.args ?? null;
  assert.deepEqual(ok({ action: 'crew_hire', role: 'verwalter' }), { role: 'verwalter' });
  assert.equal(ok({ action: 'crew_hire', role: '__proto__' }), null);
  assert.equal(ok({ action: 'crew_perk', id: 1, level: 4, pick: 'a' }), null);
  assert.equal(ok({ action: 'crew_route', id: 1, a: 'eisenfels', b: 'eisenfels', out: 'rum' }), null);
  assert.equal(ok({ action: 'crew_route', id: 1, a: 'eisenfels', b: 'port_royal', out: 'rundkugel' }), null);
  assert.deepEqual(ok({ action: 'crew_route', id: 1, a: 'eisenfels', b: 'port_royal', out: 'eisen' }), { id: 1, a: 'eisenfels', b: 'port_royal', out: 'eisen', back: null });
  assert.equal(ok({ action: 'crew_cash', gold: 1.5 }), null);
  assert.equal(ok({ action: 'crew_shop', id: 0, shop: 1 }), null);
  assert.ok(FLEET_RULES.minCrew < 1 && Eco.isCargo('rum'));
});

test('Beste Menge und beste Route: große Mengen drücken den Preis, die Insel behält einen Rest', () => {
  const row = stock => ({ base: 20, stock, target: 100 });
  const load = C.bestLoad(row(300), row(10), 500);
  assert.ok(load.gain > 0 && load.qty <= 300 - 100 * FLEET_RULES.spare);
  assert.equal(C.bestLoad(row(300), row(10), 500, 10).why, 'kasse');
  assert.equal(C.bestLoad(row(40), row(10), 500).why, 'markt');
  assert.equal(C.bestLoad(row(100), row(300), 500).why, 'preis');
  // Holz ist nur in Eichenholm billig und nur in Eisenfels gefragt, zurück geht es mit Eisen
  const stock = { holz: { eichenholm: 300, eisenfels: 10 }, eisen: { eisenfels: 300, eichenholm: 10 } };
  const best = C.bestRoute((port, item) => row(stock[item][port] ?? 100), ['holz', 'eisen'], 100);
  const byPort = { [best.a]: best.out, [best.b]: best.back };
  assert.deepEqual(byPort, { eichenholm: 'holz', eisenfels: 'eisen' });
});

test('Eigene Sicht im Browser: Schiffe der eigenen Kapitäne sind Freunde und nie der Gegner', () => {
  const ship = (id, x, o = {}) => ({ ...Sim.createShip(id, 'x', id, x, 0, 0), kind: 'player', ...o });
  const view = mine => {
    const state = { ...Sim.createState(1), balls: [], ships: [ship('p1-1', 0), ship('e1-1', 50, { mine }), ship('p2-1', 300)] };
    toWorldView({ you: 'p1-1', state }, new Map(), Sim.createShip);
    return state;
  };
  assert.equal(view(true).ships.find(s => s.id === 'e1-1').team, 'player');
  assert.equal(view(true).enemyId, 'p2-1');
  assert.equal(view(false).enemyId, 'e1-1');
});

test('Beste Route: lohnt sich gerade nichts, gibt es trotzdem einen Vorschlag', () => {
  const r = C.bestRoute(() => ({ base: 20, stock: 100, target: 100 }), ['holz'], 100, FLEET_RULES.haggle);
  assert.equal(r.gain, 0);
  assert.ok(r.out || r.back);
});

test('Das erste Schiff bleibt auch unter einem Kapitän kostenlos versichert, die Ersatz-Schaluppe nicht', () => {
  const s = (type, o) => C.shipFor({ id: 'x', type, name: 'Möwe', port: 'port_royal', hull: 100, rig: 100, crew: 50, ...o }, []);
  assert.equal(s('fregatte', { starter: true }).insured, true);
  assert.equal(s('schaluppe', { starter: true }).insured, false);
  assert.equal(s('brigg', { insured: true }).insured, true);
  assert.equal(s('brigg', {}).insured, false);
});
