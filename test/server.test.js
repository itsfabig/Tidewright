// Tests der offenen Welt: Welt ohne Netzwerk (Anlegen, Schutzzonen, Beute,
// Interessengebiete, NPCs) und ein echter Durchlauf über WebSocket.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { createWorld, sanitizeCommand, WORLD_RULES, TICK } from '../server/world.mjs';
import { startServer } from '../server/index.mjs';
import { MAP, islandById, isLand, safeZoneAt, DOCK_RADIUS } from '../src/world/map.js';
import { sailTo } from '../src/world/nav.js';

const runTicks = (world, n) => { for (let i = 0; i < n; i++) world.tick(); };
const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const quietWorld = (opts = {}) => createWorld({ npcs: false, random: seeded(), ...opts });

test('Karte: Häfen und Ausfahrten liegen im Wasser, vor jedem Hafen eine Schutzzone', () => {
  assert.equal(MAP.islands.length, 11);
  for (const isl of MAP.islands) {
    assert.ok(!isLand(MAP, isl.port.x, isl.port.y), `${isl.name}: Hafeneinfahrt im Wasser`);
    for (const sp of isl.spawns) assert.ok(!isLand(MAP, sp.x, sp.y, 40), `${isl.name}: Ausfahrt im Wasser`);
    assert.equal(safeZoneAt(MAP, isl.port.x, isl.port.y)?.id, isl.id);
  }
  assert.equal(safeZoneAt(MAP, MAP.pirateWaters[0].x, MAP.pirateWaters[0].y), null, 'dazwischen ist offene See');
});

test('Navigation: ein Schiff findet aus eigener Kraft von Port Royal nach Eichenholm', () => {
  const w = quietWorld();
  w.join(1);
  const id = w.launch(1, 'port_royal');
  const s = Sim.getShip(w.state, id);
  const dest = islandById('eichenholm').port, mem = {};
  let docked = false;
  const origTick = w.tick;
  for (let i = 0; i < 60 * 60 * 8 && !docked; i++) {
    const cmd = sailTo(MAP, s, dest, w.state.wind, mem);
    w.input(1, cmd);
    origTick();
    docked = !w.atSea(1);
  }
  assert.ok(docked, 'in weniger als 8 Minuten angelegt');
});

test('Eingaben steuern nur das eigene Schiff, unsinnige Eingaben werden verworfen', () => {
  assert.equal(sanitizeCommand(null), null);
  assert.deepEqual(sanitizeCommand({ rudder: 'x', repair: '__proto__', ammo: 'toString', fire: 'up', sailSet: 0.3 }), { rudder: 0 });
  assert.equal(sanitizeCommand({ rudder: 9 }).rudder, 1);
  const w = quietWorld();
  w.join(1); w.join(2);
  w.input(1, { rudder: 1 });                       // noch im Hafen: nichts passiert
  const a = w.launch(1, 'port_royal'), b = w.launch(2, 'fischerhuk');
  assert.ok(a && b && a !== b);
  assert.equal(w.launch(1, 'port_royal'), null, 'schon auf See');
  w.input(1, { rudder: 1 });
  w.tick();
  assert.equal(Sim.getShip(w.state, a).rudderInput, 1);
  assert.equal(Sim.getShip(w.state, b).rudderInput, 0);
});

test('Schutzzone: kein Feuer, keine Treffer, aber wer schießt, verliert den Schutz', () => {
  const w = quietWorld();
  w.join(1);
  const id = w.launch(1, 'port_royal');
  const s = Sim.getShip(w.state, id);
  runTicks(w, 12);
  assert.ok(s.protected, 'vor dem Hafen geschützt');
  w.input(1, { fire: 'port' });
  w.tick();
  assert.equal(s.reload.port, 0, 'im Schutz kann man nicht feuern');
  // Draußen schießen, dann zurück in die Zone: der Schutz kommt erst nach einer Weile wieder
  s.x = MAP.width / 2; s.y = MAP.height / 2 - 500;
  runTicks(w, 6);
  assert.equal(s.protected, false);
  w.input(1, { fire: 'port' });
  w.tick();
  assert.ok(s.reload.port > 0, 'auf offener See wird gefeuert');
  const p = islandById('port_royal').spawns[0];
  s.x = p.x; s.y = p.y;
  w.input(1, { sailSet: 0 });              // Segel bergen, damit das Schiff in der Zone bleibt
  runTicks(w, 12);
  assert.equal(s.protected, false, 'Angreifer bekommt nicht sofort Schutz');
  runTicks(w, Math.ceil(WORLD_RULES.combatMemory / TICK));
  assert.ok(s.protected);
});

test('In die Hafeneinfahrt segeln: Fahrt endet mit Ladung im Zielhafen', () => {
  const ends = [];
  const w = quietWorld({ onVoyageEnd: e => ends.push(e) });
  w.join(1);
  const id = w.launch(1, 'port_royal', { cargo: { rum: 20 }, cargoCap: 100 });
  assert.deepEqual(w.holdOf(1).items, { rum: 20 });
  const s = Sim.getShip(w.state, id);
  assert.ok(s.cargoLoad > 0.19 && s.cargoLoad < 0.21, 'Ladung macht das Schiff schwerer');
  const dest = islandById('zuckerbucht').port;
  s.x = dest.x + DOCK_RADIUS / 2; s.y = dest.y;
  runTicks(w, 6);
  assert.equal(ends.length, 1);
  assert.equal(ends[0].outcome, 'angelegt');
  assert.equal(ends[0].port, 'zuckerbucht');
  assert.deepEqual(ends[0].cargo, { rum: 20 });
  assert.equal(w.atSea(1), false);
  assert.equal(Sim.getShip(w.state, id), undefined, 'Schiff ist aus der Welt');
});

test('Besiegtes Schiff: Kiste mit Teil der Ladung, der Sieg zählt für den Schützen', () => {
  const ends = [];
  const w = quietWorld({ onVoyageEnd: e => ends.push(e) });
  w.join(1); w.join(2);
  const a = w.launch(1, 'port_royal', { cargoCap: 100 });
  const b = w.launch(2, 'fischerhuk', { cargo: { zucker: 50 }, cargoCap: 100 });
  const sa = Sim.getShip(w.state, a), sb = Sim.getShip(w.state, b);
  Object.assign(sa, { x: 3000, y: 3000 });
  Object.assign(sb, { x: 3400, y: 3400 });
  runTicks(w, 6);
  sb.lastHitBy = a; sb.lastHitAt = w.state.time;
  sb.crew = 0;                                          // Mannschaft am Ende: Flagge streichen
  runTicks(w, 12);
  assert.ok(sb.struck || !sb.alive);
  const crate = w.state.crates[0];
  assert.ok(crate, 'Kiste schwimmt');
  assert.equal(crate.items.zucker, Math.floor(50 * WORLD_RULES.lootShare.struck));
  // Sieger segelt über die Kiste und nimmt die Ladung
  sa.x = crate.x; sa.y = crate.y;
  runTicks(w, 12);
  assert.equal(w.holdOf(1).items.zucker, 30);
  assert.equal(w.state.crates.length, 0);
  // Verlierer kommt nach einer Weile im Heimathafen an, ohne Ladung
  runTicks(w, Math.ceil(WORLD_RULES.defeatReport / TICK) + 12);
  const lost = ends.find(e => e.playerId === 2);
  assert.equal(lost.outcome, 'niederlage');
  assert.equal(lost.port, 'fischerhuk');
  assert.deepEqual(lost.cargo, {});
  // Sieger legt an: ein Sieg auf dem Konto
  const pr = islandById('port_royal').port;
  sa.x = pr.x; sa.y = pr.y;
  runTicks(w, 6);
  const won = ends.find(e => e.playerId === 1);
  assert.equal(won.voyage.wins, 1);
  assert.deepEqual(won.cargo, { zucker: 30 });
});

test('Interessengebiet: nahe Schiffe ganz, ferne nur als Position, ganz ferne gar nicht', () => {
  const w = quietWorld();
  for (const p of [1, 2, 3]) w.join(p);
  const a = w.launch(1, 'port_royal'), b = w.launch(2, 'eichenholm'), c = w.launch(3, 'zuckerbucht');
  const sa = Sim.getShip(w.state, a), sb = Sim.getShip(w.state, b), sc = Sim.getShip(w.state, c);
  Object.assign(sa, { x: 1000, y: 3200 });
  Object.assign(sb, { x: 1000 + WORLD_RULES.near + 500, y: 3200 });
  Object.assign(sc, { x: 1000 + WORLD_RULES.far + 200, y: 3200 });
  const snap = w.snapshotFor(1);
  assert.equal(snap.you, a);
  const ids = snap.state.ships.map(s => s.id);
  assert.ok(ids.includes(a) && ids.includes(b) && !ids.includes(c));
  assert.equal(snap.state.ships.find(s => s.id === b).far, true);
  assert.equal(snap.state.ships.find(s => s.id === a).far, undefined);
  assert.equal(w.busy(1), false, 'niemand nah: langsamer Takt reicht');
  sb.x = 1300;
  assert.equal(w.busy(1), true);
  assert.ok(JSON.stringify(snap).length < 20000, 'Snapshot bleibt klein');
});

test('Wer mitten im Gefecht geht, lässt sein Schiff noch eine Weile zurück', () => {
  const ends = [];
  const w = quietWorld({ onVoyageEnd: e => ends.push(e) });
  w.join(1); w.join(2);
  const a = w.launch(1, 'port_royal');
  w.launch(2, 'fischerhuk');
  w.leave(2);
  assert.equal(ends.length, 1, 'ohne Gefecht endet die Fahrt sofort');
  assert.equal(ends[0].outcome, 'flucht');
  const s = Sim.getShip(w.state, a);
  s.lastHitAt = w.state.time;
  w.leave(1);
  assert.equal(ends.length, 1);
  assert.match(s.name, /verlassen/);
  runTicks(w, Math.ceil((WORLD_RULES.logoutGrace + 1) / TICK));
  assert.equal(ends.length, 2);
  assert.equal(ends[1].outcome, 'flucht');
  assert.equal(Sim.getShip(w.state, a), undefined);
});

test('NPC-Händler fahren Waren zwischen den Inseln, Piraten starten auf offener See', () => {
  const w = createWorld({ random: seeded(7), npcs: { pirates: 0 } });
  const traders = w.npcs.describe().filter(n => n.role === 'trader');
  assert.ok(traders.length >= 20 && traders.length <= 36);
  const before = JSON.stringify(w.economy.ports);
  const visited = new Set();
  for (let i = 0; i < 60 * 60 * 6; i++) {
    w.tick();
    if (i % 600 === 0) for (const n of w.npcs.describe()) if (n.state === 'docked') visited.add(n.port);
  }
  assert.ok(visited.size >= 3, `Händler legen in mehreren Häfen an (${[...visited]})`);
  assert.notEqual(JSON.stringify(w.economy.ports), before);

  const p = createWorld({ random: seeded(3), npcs: { traders: [] } });
  runTicks(p, 60 * 20);
  const pirates = p.state.ships.filter(s => s.kind === 'pirate');
  assert.ok(pirates.length >= 1);
  for (const s of pirates) assert.ok(!safeZoneAt(MAP, s.x, s.y), 'Piraten starten nicht im Schutz');
});

// ------------------------------------------------------------ über das Netzwerk

async function withServer(opts, fn) {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false }, ...opts });
  const url = `ws://127.0.0.1:${server.port}/ws`;
  const open = () => new Promise((ok, fail) => {
    const ws = new WebSocket(url), inbox = [];
    ws.on('message', d => inbox.push(JSON.parse(d)));
    ws.once('open', () => ok({ ws, inbox, send: m => ws.send(JSON.stringify(m)) }));
    ws.once('error', fail);
  });
  try { await fn({ server, open }); } finally { await server.close(); }
}

const waitFor = async (inbox, pred, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const i = inbox.findIndex(pred);
    if (i >= 0) return inbox.splice(i, 1)[0];
    await new Promise(r => setTimeout(r, 15));
  }
  throw new Error('Nachricht kam nicht an');
};

test('Gast im Netzwerk: handeln, auslaufen, in einem anderen Hafen anlegen und verkaufen', async () => {
  await withServer({}, async ({ server, open }) => {
    const p = await open();
    const hello = await waitFor(p.inbox, m => m.type === 'welcome');
    assert.equal(hello.port, 'port_royal');
    p.send({ type: 'port', action: 'view' });
    let r = await waitFor(p.inbox, m => m.type === 'port');
    assert.equal(r.port.name, 'Port Royal');
    assert.deepEqual(Object.keys(r.board), MAP.islands.filter(i => i.realm === 'krone').map(i => i.id), 'zum Start nur die Preise des eigenen Reichs');
    const stock0 = server.world.economy.ports.port_royal.stock.tuch;
    p.send({ type: 'port', action: 'trade', item: 'tuch', qty: 20 });
    r = await waitFor(p.inbox, m => m.type === 'port');
    assert.match(r.message, /20 × Tuch/);
    assert.ok(Math.abs(server.world.economy.ports.port_royal.stock.tuch - (stock0 - 20)) < 1, 'Ware verlässt das Lager der Insel');

    p.send({ type: 'sail' });
    assert.ok((await waitFor(p.inbox, m => m.type === 'sailed')).profile);
    const snap = await waitFor(p.inbox, m => m.type === 'snapshot' && m.you);
    assert.deepEqual(snap.hold.items, { tuch: 20 });
    p.send({ type: 'port', action: 'view' });
    assert.match((await waitFor(p.inbox, m => m.type === 'port')).error, /auf See/);

    const s = Sim.getShip(server.world.state, snap.you);
    const dest = islandById('fischerhuk').port;
    s.x = dest.x; s.y = dest.y;
    const docked = await waitFor(p.inbox, m => m.type === 'docked');
    assert.equal(docked.port, 'fischerhuk');
    assert.equal(docked.outcome, 'angelegt');
    const fisch0 = server.world.economy.ports.fischerhuk.stock.tuch;
    p.send({ type: 'port', action: 'trade', item: 'tuch', qty: -20 });
    r = await waitFor(p.inbox, m => m.type === 'port');
    assert.match(r.message, /verkauft/, r.error);
    assert.ok(server.world.economy.ports.fischerhuk.stock.tuch >= fisch0 + 19, 'Ware kommt auf der Insel an');
    p.ws.close();
  });
});

test('Server lauscht auf dem gewünschten Port', async () => {
  const probe = await startServer({ port: 0, log: () => {}, world: { npcs: false } });
  const free = probe.port;
  await probe.close();
  const server = await startServer({ port: free, log: () => {}, world: { npcs: false } });
  assert.equal(server.port, free);
  await server.close();
});

test('Pirat verkraftet, dass sein Ziel mitten in der Jagd verschwindet', () => {
  const world = createWorld({ random: () => 0.5, npcs: { traders: [], pirates: 1 } });
  world.join(1);
  for (let i = 0; i < 120; i++) world.tick();                       // der Pirat taucht auf
  const pirate = world.state.ships.find(s => s.kind === 'pirate');
  const id = world.launch(1, 'port_royal');
  const prey = world.state.ships.find(s => s.id === id);
  prey.x = pirate.x + 500; prey.y = pirate.y;
  const npc = world.npcs.list.find(n => n.role === 'pirate');
  for (let i = 0; i < 120 && npc.state !== 'hunt'; i++) world.tick();
  assert.equal(npc.state, 'hunt');
  npc.scanT = 0.4;                                                    // die nächste Umschau kommt erst später
  world.dropShip(1);
  for (let i = 0; i < 60; i++) world.tick();
  assert.notEqual(npc.state, 'hunt');
});
