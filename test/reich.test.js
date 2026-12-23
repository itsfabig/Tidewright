// Tests für die Reiche als Bauherren: Werften, Lieferungen, Händler-Ersatz und Kriegsschiffe.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../server/world.mjs';
import { createEmpire, restoreEmpire } from '../server/empire.mjs';
import { startServer } from '../server/index.mjs';
import { EMPIRE, EMPIRE_SHIPS } from '../src/config/reich.js';
import { DEMAND, ISLANDS } from '../src/config/wirtschaft.js';
import { PORT_RULES } from '../src/port/rules.js';
import { MAP, REALMS, islandById, isBlocked, dangerAt } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import * as Sim from '../src/sim/index.js';
import { toWorldView } from '../src/client/net.js';

function seeded(a = 5) {
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Nur die Werften, ohne Welt: time(minuten) lässt die Uhr laufen, ohne dass die Inseln etwas herstellen */
const REALM_LIST = Object.keys(REALMS);
/** traders: Zahl der Händler, abwechselnd aus beiden Reichen wie in npc.mjs */
function yard({ traders = 30, eco = Eco.createEconomy(), fill = null } = {}) {
  const built = [];
  if (fill != null) for (const id in eco.ports) for (const item in Eco.GOODS) eco.ports[id].stock[item] = fill;
  const empire = createEmpire({ eco, map: MAP, state: { ships: [], time: 0 }, random: seeded() }, { traders: Array.from({ length: traders }, (_, i) => REALM_LIST[i % 2]), onBuilt: (slot, port) => built.push({ slot, port }) });
  const run = minutes => { for (let i = 0; i < minutes * 4; i++) { eco.time += 0.25; empire.update(); } };
  return { eco, empire, built, run };
}
const SEA = { x: MAP.pirateWaters[0].x, y: MAP.pirateWaters[0].y };         // Kronsee: freies Wasser
const sum = o => Object.values(o).reduce((a, n) => a + n, 0);
const allStock = (eco, item) => Object.values(eco.ports).reduce((a, p) => a + p.stock[item], 0);

test('Schiffbauwaren verbraucht keine Insel von selbst, nur ihre eigene Produktion', () => {
  for (const item of ['holz', 'holzkohle', 'planken', 'tauwerk', 'segeltuch', 'eisen', 'hanf', 'rumpfteile', 'kanone']) assert.equal(DEMAND[item], undefined, item);
  const eco = Eco.createEconomy(), start = eco.ports.port_royal.stock.segeltuch;
  for (let m = 0; m < 30; m++) Eco.stepEconomy(eco, 1);
  assert.equal(eco.ports.port_royal.stock.segeltuch, start, 'ohne Bau bleibt das Segeltuch liegen');
  assert.ok(Eco.needed(eco, 'eichenholm', 'eisen'), 'für Rumpfteile');
  assert.ok(!Eco.needed(eco, 'kornfelde', 'eisen'));
});

test('Bau: Das Material kommt restlos aus den Lagern der Inseln, danach läuft das Schiff vom Stapel', () => {
  const { eco, empire, built, run } = yard({ fill: 200 });
  run(200);                                             // die Kriegsschiffe einer neuen Welt sind fertig
  assert.equal(empire.view().sites.length, 0);
  const before = Object.fromEntries(Object.keys(Eco.GOODS).map(i => [i, allStock(eco, i)]));
  assert.ok(empire.traderLost(3, 'gross', 'Fortuna'));
  assert.ok(empire.missing('trader', 3));
  run(1);
  const [site] = empire.view().sites;
  assert.match(site.ship, /Ostindienfahrer Fortuna/);
  assert.ok(sum(site.left) > 0 && sum(site.left) < sum(site.total), 'die Werft holt das Material nach und nach');
  run(60);
  assert.deepEqual(built, [{ slot: 3, port: site.port }]);
  assert.equal(islandById(site.port).realm, REALM_LIST[1], 'jedes Reich baut in seinen eigenen Häfen');
  assert.ok(!empire.missing('trader', 3));
  for (const i in Eco.GOODS) assert.equal(before[i] - allStock(eco, i), EMPIRE_SHIPS.gross.material[i] ?? 0, i);
});

test('Ohne Material wird nichts fertig, und die Werft räumt das Lager nicht leer', () => {
  const { eco, empire, run, built } = yard({ fill: 200 });
  run(200);
  for (const id in eco.ports) eco.ports[id].stock.rumpfteile = 0;
  empire.traderLost(0, 'klein', 'Delfin');
  run(120);
  const [site] = empire.view().sites;
  assert.equal(built.length, 0);
  assert.equal(site.left.rumpfteile, EMPIRE_SHIPS.klein.material.rumpfteile);
  eco.ports[site.port].stock.rumpfteile = Eco.targetStock(eco, site.port, 'rumpfteile') * EMPIRE.reserveLate + 1;
  run(30);
  assert.equal(empire.view().sites[0].left.rumpfteile, EMPIRE_SHIPS.klein.material.rumpfteile - 1, 'ein Rest bleibt für die anderen');
});

test('Zu wenige Händler: Ersatz kommt aus Übersee, sonst käme kein Baumaterial mehr an', () => {
  const { empire } = yard({ traders: (EMPIRE.minTraders + 2) * 2 });
  assert.equal(empire.traderLost(0, 'klein', 'A'), true);
  assert.equal(empire.traderLost(2, 'klein', 'B'), true);
  assert.equal(empire.traderLost(4, 'klein', 'C'), false);
  assert.equal(empire.traderLost(1, 'klein', 'D'), true, 'das andere Reich hat noch genug');
});

test('Lieferung: zählt nur bis zum Bedarf, lässt sich zurücknehmen, und kaufen und liefern bringt nie Gewinn', () => {
  assert.ok((1 + EMPIRE.bonus) * PORT_RULES.sellMarkdown < PORT_RULES.buyMarkup, 'Aufschlag kleiner als der Abstand zwischen Kauf und Verkauf');
  const { eco, empire, run } = yard({ fill: 40 });
  run(0.25);
  const { port, total } = empire.view().sites[0], need = empire.seeks(port, 'segeltuch');
  assert.ok(need > 0 && need <= total.segeltuch);
  const cost = Eco.buy(eco, port, 'segeltuch', need + 5);
  const d = empire.deliver(port, 'segeltuch', need + 5);
  assert.equal(d.n, need);
  assert.equal(empire.seeks(port, 'segeltuch'), 0);
  assert.ok(Eco.quoteSell(eco, port, 'segeltuch', need + 5) + d.gold < cost);
  d.undo();
  assert.equal(empire.seeks(port, 'segeltuch'), need, 'gescheiterter Verkauf zählt nicht');
  // Geliefertes geht durch das Lager der Insel und liegt danach nicht mehr dort
  const stock = eco.ports[port].stock;
  stock.segeltuch = 0;
  empire.deliver(port, 'segeltuch', need); stock.segeltuch += need;
  run(2);
  assert.equal(stock.segeltuch, 0);
});

test('Speichern: Baustellen und Warteliste überstehen einen Neustart, Unsinn wird verworfen', () => {
  const a = yard({ fill: 40 });
  for (let i = 0; i < 6; i++) a.empire.traderLost(i, 'klein', `Schiff ${i}`);
  a.run(3);
  const eco = Eco.restoreEconomy(JSON.parse(JSON.stringify(a.eco)));
  const b = yard({ eco });
  assert.deepEqual(b.empire.view(), a.empire.view());
  for (let i = 0; i < 6; i++) assert.ok(b.empire.missing('trader', i));
  assert.deepEqual(b.empire.navy.map(u => u.state), a.empire.navy.map(u => u.state));

  const slots = { trader: 30, navy: 6 }, ok = { kind: 'trader', slot: 1, type: 'klein', name: 'X' };
  for (const bad of [null, 5, {}, { sites: 'x', queue: 7 }, { queue: [null, { ...ok, slot: 99 }, { ...ok, type: '__proto__' }, { ...ok, kind: 'toString' }], sites: [{ ...ok, port: 'atlantis' }] }]) {
    assert.deepEqual(restoreEmpire(bad, slots), { sites: [], queue: [] });
  }
  assert.equal(restoreEmpire({ queue: [ok, ok] }, slots).queue.length, 1, 'kein Schiff doppelt');
});

test('Welt: Ein versenkter Händler fehlt, bis das Reich ihn neu gebaut hat', () => {
  const w = createWorld({ random: seeded(), weather: false, discoveries: false, empire: true, npcs: { pirates: [] } });
  const ticks = n => { for (let i = 0; i < n; i++) w.tick(); };
  ticks(60 * 5);
  const npc = w.npcs.list.find(n => n.shipId), s = Sim.getShip(w.state, npc.shipId), slot = w.npcs.list.indexOf(npc);
  s.leaks = 1e9; s.structure = 0; s.alive = false; s.struck = true;
  w.npcs.defeated(s.id);
  assert.equal(npc.state, 'lost');
  assert.ok(w.empire.missing('trader', slot));
  for (const id in w.economy.ports) for (const item in Eco.GOODS) w.economy.ports[id].stock[item] = Math.max(300, w.economy.ports[id].stock[item]);
  w.economy.time += 1; ticks(120);
  for (let i = 0; i < 60 && npc.state === 'lost'; i++) { w.economy.time += 1; ticks(60); }
  assert.equal(npc.state, 'docked');
  assert.ok(!w.empire.missing('trader', slot));

  // Nach einem Neustart fehlt er weiter, solange er nicht fertig ist
  w.empire.traderLost(slot, npc.type, 'Delfin');
  const again = createWorld({ random: seeded(), weather: false, empire: true, npcs: { pirates: [] }, economy: JSON.parse(JSON.stringify(w.economy)) });
  assert.equal(again.npcs.list[slot].state, 'lost');
});

test('Kriegsschiff: jagt Piraten, lässt Spieler in Ruhe und schießt nur zurück', () => {
  const w = createWorld({ random: seeded(), weather: false, discoveries: false, empire: true, npcs: { traders: [], pirates: [] } });
  const ticks = n => { for (let i = 0; i < n; i++) w.tick(); };
  ticks(60 * 25);
  const u = w.empire.navy.find(n => n.shipId), s = Sim.getShip(w.state, u.shipId);
  assert.equal(s.kind, 'navy');
  w.join(1); w.launch(1, 'port_royal');
  const p = Sim.getShip(w.state, w.shipOf(1)), c = SEA;
  const meet = () => { Object.assign(s, { x: c.x, y: c.y, heading: 0, speed: 0 }); Object.assign(p, { x: c.x + 250, y: c.y, heading: 0, speed: 0, sail: 0, sailTarget: 0 }); };
  meet(); ticks(60 * 5);
  assert.equal(u.target, null, 'ein Spieler in Sicht ist kein Ziel');
  s.lastHitBy = p.id; s.lastHitAt = w.state.time; meet(); ticks(60);
  assert.equal(u.target, p.id, 'wer schießt, wird bekämpft');
  w.dropShip(1);
  ticks(60);
  assert.equal(u.target, null);

  // Schwer beschädigt läuft es ein und wird mit Material vom Markt geflickt
  const planks = () => allStock(w.economy, 'planken');
  const isl = MAP.islands[0];
  Object.assign(s, { x: isl.port.x, y: isl.port.y, structure: s.structureMax * 0.3 });
  ticks(5);
  assert.equal(u.state, 'dock');
  const before = planks(), port = u.port;
  w.economy.ports[port].stock.planken = 100;
  u.timer = 0; ticks(1);
  assert.equal(u.state, 'see');
  assert.ok(w.economy.ports[port].stock.planken < 100 && before > 0);

  // Besiegt: Das Reich bestellt Ersatz
  const ship = Sim.getShip(w.state, u.shipId);
  w.empire.defeated(ship.id);
  assert.equal(u.state, 'build');
  assert.ok(w.empire.missing('navy', u.slot));
});

test('Im Browser hat jedes Reich eine eigene Farbe und ist kein Gegner', () => {
  const ships = [{ id: 'a', kind: 'player', team: 'p1', x: 0, y: 0, alive: true }, { id: 'r1', kind: 'navy', team: 'haendler', realm: 'freie', x: 50, y: 0, alive: true }];
  const msg = { you: 'a', focus: { x: 0, y: 0 }, state: { ships, balls: [] } };
  toWorldView(msg, new Map(), Sim.createShip);
  assert.equal(msg.state.ships[1].team, 'freie');
});

test('Im Hafen: Baustelle steht im Fenster, Lieferung bringt den Aufschlag und füllt sie', async () => {
  const server = await startServer({ manual: true, log: () => {}, world: { npcs: { traders: [], pirates: [] }, empire: true, captains: false, weather: false, random: seeded() } });
  const inbox = [], on = {};
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, on: (t, fn) => { on[t] = fn; }, send: d => inbox.push(JSON.parse(d)), close() {} };
  const id = server.connect(ws), player = () => server.guests.players.get(`gast-${id}`);
  const ask = async msg => {
    const before = inbox.length;
    on.message(JSON.stringify({ type: 'port', ...msg }));
    for (let i = 0; i < 100 && !inbox.slice(before).some(m => m.type === 'port'); i++) await new Promise(r => setTimeout(r, 0));
    return inbox.slice(before).find(m => m.type === 'port');
  };
  const stock = server.world.economy.ports.port_royal.stock;
  for (const item in Eco.GOODS) stock[item] = 400;      // dann baut die Werft hier
  server.advance(2);
  assert.ok(server.world.empire.view().sites.some(s => s.port === 'port_royal'));
  const need = server.world.empire.seeks('port_royal', 'tauwerk');
  player().items.push({ type: 'tauwerk', name: 'Tauwerk', category: 'bauteil', quantity: need, port: 'port_royal', ship: null });
  const view = await ask({ action: 'view' }), row = view.market.find(m => m.item === 'tauwerk');
  assert.deepEqual(row.empire, { left: need, bonus: EMPIRE.bonus });
  const gold = player().gold, plain = Eco.quoteSell(server.world.economy, 'port_royal', 'tauwerk', need);
  const sold = await ask({ action: 'trade', item: 'tauwerk', qty: -need, place: 'store' });
  assert.match(sold.message, /Bonus für die Werft am Hafen/);
  assert.equal(player().gold - gold, plain + Math.floor(plain * EMPIRE.bonus));
  assert.equal(sold.empire.sites.find(s => s.port === 'port_royal').left.tauwerk, 0);
});

test('Konfiguration: jedes Schiff der Reiche lässt sich in jeder ihrer Werften bauen', () => {
  for (const [type, t] of Object.entries(EMPIRE_SHIPS)) {
    assert.ok(t.minutes > 0 && Object.keys(t.material).every(i => Eco.isCargo(i)), type);
    for (const p of t.ports ?? []) assert.ok(Object.hasOwn(ISLANDS, p));
    // Mehr, als bei halbem Lager zu holen ist, käme nur mit Lieferungen zusammen
    for (const [item, n] of Object.entries(t.material)) assert.ok(n < Eco.ECONOMY_RULES.minTarget * 2, `${type}: ${item}`);
  }
  for (const n of EMPIRE.navy) assert.ok(EMPIRE_SHIPS[n.type].hull);
});

test('Handelsschiff: flieht vor Spielern, schießt aber erst, wenn es getroffen wurde', () => {
  for (const type of ['klein', 'gross']) {
    const w = createWorld({ random: seeded(), weather: false, discoveries: false, npcs: { traders: [type], pirates: [] } });
    const trader = () => w.state.ships.find(s => s.alive && s.kind === 'trader');
    for (let i = 0; i < 60 * 60 && !trader(); i++) w.tick();
    w.join(1); w.launch(1, 'port_royal');
    const s = trader(), p = Sim.getShip(w.state, w.shipOf(1)), c = SEA;
    let shots = 0;
    const sail = seconds => {
      for (let i = 0; i < seconds * 60; i++) {
        // Der Spieler liegt querab und kommt auf das Handelsschiff zu
        Object.assign(s, { x: c.x, y: c.y, heading: 0, speed: 4 });
        Object.assign(p, { x: c.x + 180, y: c.y, heading: -Math.PI / 2, speed: 8, protected: false, structure: p.structureMax, crew: p.crewMax });
        w.tick();
        for (const b of w.state.balls) if (b.owner === s.id) shots++;
      }
    };
    sail(20);
    assert.equal(w.npcs.describe().find(n => n.ship === s.id).threat, p.id, `${type}: der Spieler gilt als Gefahr`);
    assert.equal(shots, 0, `${type}: schießt nicht zuerst`);
    s.lastHitBy = p.id; s.lastHitAt = w.state.time;
    sail(20);
    assert.ok(shots > 0, `${type}: wehrt sich nach einem Treffer`);
  }
});

test('Kriegsschiff: folgt keinem Piraten in die gefährlichen Gewässer und zieht sich beschädigt zurück', () => {
  const w = createWorld({ random: seeded(), weather: false, discoveries: false, empire: true, npcs: { traders: [], pirates: ['schaluppe'] } });
  const ticks = n => { for (let i = 0; i < n; i++) w.tick(); };
  const pirate = () => w.state.ships.find(s => s.alive && s.kind === 'pirate'), unit = () => w.empire.navy.find(n => n.shipId);
  for (let i = 0; i < 60 * 120 && !(pirate() && unit()); i++) w.tick();
  const u = unit(), s = Sim.getShip(w.state, u.shipId), p = pirate(), o = MAP.dangerWaters[1];
  // Freies Wasser suchen, in dem beide beiderseits der Grenze liegen können
  const at = (a, r) => ({ x: o.x + Math.sin(a) * r, y: o.y - Math.cos(a) * r });
  const angle = [...Array(72).keys()].map(i => i * Math.PI / 36).find(a => [-100, 100, 350, 600].every(d => !isBlocked(MAP, at(a, o.r + d).x, at(a, o.r + d).y, 200) && (d < 0 || !dangerAt(MAP, at(a, o.r + d)))));
  const meet = r => {
    Object.assign(s, { ...at(angle, r + 500), heading: 0, speed: 0, structure: s.structureMax });
    Object.assign(p, { ...at(angle, r), heading: 0, speed: 0, structure: p.structureMax });
    ticks(40);
  };
  meet(o.r + 100);
  assert.equal(u.target, p.id, 'draußen wird er gejagt');
  meet(o.r - 100);
  assert.equal(u.target, null, 'drinnen nicht');
  s.structure = s.structureMax * (EMPIRE.retreat - 0.05);
  ticks(2);
  assert.equal(u.home, true);
});
