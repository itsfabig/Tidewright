// Tests der Schiffs-KI: Kapitäne im Dienst von Spielern meiden bekannte Gefahren, Schiffe
// weichen einander aus und bleiben weder an der Küste noch mit dem Bug im Wind liegen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Sim from '../src/sim/index.js';
import { MAP, islandById, dangerAt } from '../src/world/map.js';
import { seaRoute, portRoute, legRisk, legClear, courseTo, sailTo, helm, giveWay, seaRoom } from '../src/world/nav.js';
import { CAUTION } from '../src/config/kapitaene.js';
import { NPC_RULES } from '../server/npc.mjs';
import { createWorld } from '../server/world.mjs';
import { noteRaid } from '../server/lanes.mjs';

const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const ticks = (w, n) => { for (let i = 0; i < n; i++) w.tick(); };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** So viele Einheiten des Wegs liegen in diesen Kreisen */
const inside = (from, path, circles) => path.reduce((sum, p, i) => sum + legRisk(i ? path[i - 1] : from, p, circles.map(c => ({ ...c, w: 1 }))), 0);
const WILD = [...MAP.dangerWaters, MAP.narrows];
const oneCaptain = (pool, options = {}) => createWorld({ random: seeded(), npcs: false, weather: false, captains: { pool: [pool] }, ...options });

test('Sichere Seewege: Zwischen allen Häfen geht es ohne großen Umweg um Nadelöhr und starke Piraten herum', () => {
  const w = oneCaptain({ hull: 'brigg', sail: 3, fight: 3 }), { lanes } = w;
  let before = 0;
  for (const a of MAP.islands) for (const b of MAP.islands) {
    if (a === b) continue;
    const short = portRoute(MAP, a.id, b.id), safe = lanes.route(a.id, b.id, 4);
    before += inside(a.port, short.path, WILD) > 300;
    assert.ok(inside(a.port, safe.path, WILD) < 50, `${a.name} nach ${b.name} führt durch gefährliches Wasser`);
    assert.ok(safe.length <= short.length * 1.2, `${a.name} nach ${b.name}: Umweg ${(safe.length / short.length).toFixed(2)}`);
    for (const [i, p] of safe.path.entries()) assert.ok(legClear(MAP, i ? safe.path[i - 1] : a.port, p), 'und nie über Land');
  }
  assert.ok(before > 10, 'der kürzeste Weg führt dagegen oft hindurch');
});

test('Sichere Seewege: Ist die Festung erobert, ist der kurze Weg durchs Nadelöhr wieder frei', () => {
  const w = oneCaptain({ hull: 'brigg', sail: 3, fight: 3 }), through = () => inside(islandById('eisenfels').port, w.lanes.route('eisenfels', 'zuckerbucht', 9).path, [MAP.narrows]);
  assert.equal(through(), 0);
  w.economy.fort = { calmUntil: w.economy.time + 60 };
  assert.ok(through() > 500);
});

test('Sichere Seewege: Ein frischer Überfall wird umfahren, mehrere Treffer zählen als einer', () => {
  const w = oneCaptain({ hull: 'brigg', sail: 3, fight: 3 }), from = islandById('eichenholm').port, c = w.captains.list[0];
  c.port = 'eichenholm';
  const old = w.lanes.route('eichenholm', 'zuckerbucht', c.guns).path, spot = { x: (old[0].x + from.x) / 2, y: (old[0].y + from.y) / 2 };
  for (const at of [spot, { x: spot.x + 100, y: spot.y }, spot]) noteRaid(w.dangerZones, at, w.state.time + 600);
  assert.equal(w.dangerZones.length, 1);
  const zone = [{ ...spot, r: CAUTION.raidRadius }], now = w.lanes.route('eichenholm', 'zuckerbucht', c.guns);
  assert.ok(inside(from, now.path, zone) < inside(from, old, zone));
  w.dangerZones[0].until = 0;
  assert.deepEqual(w.lanes.route('eichenholm', 'zuckerbucht', c.guns).path, old, 'und später ist die Stelle vergessen');
});

test('Freier Kapitän: Er segelt von Eisenfels nach Rabennest um das Nadelöhr herum', () => {
  const w = oneCaptain({ hull: 'brigg', sail: 4, fight: 3 }), c = w.captains.list[0];
  c.port = 'eisenfels';
  w.captains.launch(c, 'rabennest');
  let danger = 0;
  while (c.shipId && w.state.time < 1800) {
    ticks(w, 30);
    const s = c.shipId && Sim.getShip(w.state, c.shipId);
    if (s && (dangerAt(MAP, s) || dist(s, MAP.narrows) < MAP.narrows.r - 100)) danger += 0.5;
  }
  assert.equal(c.port, 'rabennest');
  assert.ok(danger < 10, `${danger} s in Gefahr`);
});

test('Nach einer Flucht fährt der Händler nicht gleich zurück zum Feind', () => {
  const w = createWorld({ random: seeded(), weather: false, npcs: { traders: ['klein'], pirates: [] } });
  ticks(w, 60 * 40);
  const npc = w.npcs.list[0], s = Sim.getShip(w.state, npc.shipId);
  const p = Sim.createShip('pirat', 'piraten', 'P', s.x + 300, s.y, 0, 'brigg');
  p.kind = 'pirate'; p.hunting = s.id; w.state.ships.push(p);
  ticks(w, 60);
  assert.equal(npc.state, 'fleeing');
  assert.ok(dist(npc.fear, p) < 100 && npc.fear.until > w.state.time);
  w.state.ships = w.state.ships.filter(o => o !== p);
  ticks(w, 60 * (NPC_RULES.fearTime + 5));
  assert.equal(npc.fear, null, 'nach einer Weile traut er sich wieder');
});

test('Händler warten im Hafen, solange Piraten davor lauern, aber nicht ewig', () => {
  const w = createWorld({ random: seeded(), weather: false, npcs: { traders: ['klein'], pirates: [] } });
  const npc = w.npcs.list[0], out = islandById(npc.port).spawns[1];
  const p = Sim.createShip('pirat', 'piraten', 'P', out.x + Math.sin(out.heading) * 900, out.y - Math.cos(out.heading) * 900, 0, 'brigg');
  p.kind = 'pirate'; w.state.ships.push(p);
  ticks(w, 60 * 60);
  assert.equal(npc.state, 'docked');
  ticks(w, 60 * NPC_RULES.portWait * (NPC_RULES.portWaits + 1));
  assert.notEqual(npc.state, 'docked');
});

test('Händler flicken auf See, und auf der Flucht rettet sie ein Kriegsschiff in der Nähe', () => {
  const w = createWorld({ random: seeded(), weather: false, npcs: { traders: ['klein'], pirates: [] } });
  ticks(w, 60 * 60);
  const npc = w.npcs.list[0], s = Sim.getShip(w.state, npc.shipId), at = MAP.pirateWaters[3];
  s.structure = s.structureMax * 0.7;
  ticks(w, 5);
  assert.ok(s.repair.hull.t > 0, 'die Mannschaft flickt');
  Object.assign(s, { x: at.x, y: at.y, structure: s.structureMax });
  const p = Sim.createShip('pirat', 'piraten', 'P', at.x + 400, at.y, 0, 'brigg'), n = Sim.createShip('kreuzer', 'haendler', 'N', at.x - 500, at.y, 0, 'brigg');
  p.kind = 'pirate'; p.hunting = s.id; n.kind = 'navy'; w.state.ships.push(p, n);
  ticks(w, 60);
  assert.equal(npc.state, 'fleeing');
  assert.equal(npc.mem.refuge, n);
});

test('Ausweichen: Zwei Schiffe auf Kollisionskurs fahren aneinander vorbei', () => {
  /** Sekunden, in denen sich die Rümpfe fast berühren. turn: Winkel zwischen den Kursen, das zweite Schiff kommt gleichzeitig an der Kreuzung an */
  const close = (avoid, turn) => {
    const st = Sim.createState(), mid = MAP.dangerWaters[1], h = [2.2, 2.2 + turn];
    Object.assign(st, { map: MAP.id, openWorld: true });
    st.wind = { ...st.wind, from: 2.2 + turn / 2 + Math.PI, target: 2.2 + turn / 2 + Math.PI, nextShift: 1e9 };       // für beide gleich
    st.ships = h.map((a, i) => Sim.createShip(`s${i}`, 'x', '', mid.x - Math.sin(a) * 300, mid.y + Math.cos(a) * 300, a));
    let t = 0;
    for (let i = 0; i < 60 * 60; i++) {
      const cmd = Object.fromEntries(st.ships.map((s, k) => [s.id, { rudder: (avoid ? giveWay(MAP, s, st.ships) : null) ?? helm(s, h[k]), sailSet: 1 }]));
      Sim.step(st, cmd, 1 / 60);
      if (dist(...st.ships) < 44) t += 1 / 60;
    }
    return t;
  };
  for (const turn of [1.2, 2, 3.1]) {
    const hit = close(false, turn), free = close(true, turn);
    assert.ok(hit > 1 && free < hit / 3, `Winkel ${turn}: ${hit.toFixed(1)} s ohne, ${free.toFixed(1)} s mit Ausweichen`);
  }
});

test('Küste: Wer zu dicht an Land geraten ist, findet wieder hinaus', () => {
  const wind = { from: Math.PI / 4 };
  const s = Sim.createShip('a', 'x', '', 0, 0, 0), b = MAP.land[0].blobs[2], a = 80 * Math.PI / 180, r = b.r + 25;
  Object.assign(s, { x: b.x + Math.sin(a) * r, y: b.y - Math.cos(a) * r });
  const h = courseTo(MAP, s, { x: s.x + 900, y: s.y + 700 }, wind);
  assert.ok(Math.sin(h) * Math.sin(a) + Math.cos(h) * Math.cos(a) > 0, 'der Kurs führt von der Küste weg');
});

test('Gefecht: Mit dem Bug im Wind dreht das Schiff auf einer Seite hinaus, statt liegen zu bleiben', () => {
  const st = Sim.createState(), [a, b] = st.ships;
  st.wind.nextShift = 1e9;
  Object.assign(a, { x: 2000, y: 2000, speed: 0, heading: st.wind.from }); Object.assign(b, { x: 1900, y: 2060, speed: 0, heading: st.wind.from });
  let still = 0;
  for (let i = 0; i < 60 * 40; i++) {
    Object.assign(b, { x: a.x - 100, y: a.y + 60 });
    Sim.step(st, { player: Sim.think(st, 'player', 'enemy', 1 / 60) }, 1 / 60);
    if (i > 60 * 15 && a.speed < 1) still++;
  }
  assert.ok(still < 60 * 5, `${still / 60} s ohne Fahrt`);
});

test('Gefecht vor einer Schutzzone: Der freie Kurs wird ein paar Sekunden gehalten', () => {
  const port = islandById('port_royal').port, s = Sim.createShip('a', 'x', '', port.x + Math.sin(port.heading) * 800, port.y - Math.cos(port.heading) * 800, port.heading + Math.PI), mem = {}, wind = { from: Math.PI / 4 };
  assert.notEqual(seaRoom(MAP, s, s.heading, wind, mem, 1 / 60), null);
  const held = mem.room;
  assert.ok(Math.cos(held - port.heading) > -0.5, 'nicht weiter in die Zone hinein');
  seaRoom(MAP, s, s.heading + 2, wind, mem, 1);
  assert.equal(mem.room, held);
  s.heading = port.heading;
  assert.equal(seaRoom(MAP, s, s.heading, wind, {}, 1 / 60), null, 'hinaus ist frei');
});

test('Gefecht in einer Bucht, die zum Wind hin offen ist: Das Schiff kommt wieder heraus', () => {
  const st = Sim.createState(), s = Sim.createShip('a', 'x', '', 7404, 9918, 3.9), mem = {};      // Nordostküste von Zuckerland
  Object.assign(st, { map: MAP.id, openWorld: true, ships: [s] });
  st.wind.nextShift = 1e9;
  for (let i = 0; i < 60 * 90; i++) Sim.step(st, { a: { rudder: seaRoom(MAP, s, Math.PI, st.wind, mem, 1 / 60) ?? helm(s, s.heading), sailSet: 1 } }, 1 / 60);
  assert.ok(dist(s, { x: 7404, y: 9918 }) > 250, `nach 90 s bei ${Math.round(s.x)}, ${Math.round(s.y)}`);
});

test('Enge Durchfahrt gegen den Wind: Das Schiff kreist nicht davor, sondern kommt hindurch oder fährt außen herum', () => {
  const o = MAP.reefs.find(r => r.id === 'mondriff'), far = o.reach + 420;
  for (const hull of ['brigg', 'schwer', 'fleute']) for (const wind of [20, 40, 60]) {
    const state = Object.assign(Sim.createState(3), { ships: [], map: MAP.id, openWorld: true, crates: [] }), mem = {}, to = { x: o.x, y: o.y - far };
    const s = Object.assign(Sim.createShip('a', 'a', '', o.x, o.y + far, 0, hull), { sail: 1, sailTarget: 1, speed: 10 });
    state.ships.push(s);
    Object.assign(state.wind, { from: wind * Math.PI / 180, target: wind * Math.PI / 180, nextShift: 1e9 });
    while (dist(s, to) > 120 && state.time < 600) Sim.step(state, { a: sailTo(MAP, s, to, state.wind, mem) }, 1 / 60);
    assert.ok(state.time < 600, `${hull} bei Wind aus ${wind} Grad kommt nicht an`);
  }
});

test('Piraten: Spieler jagen sie erst aus der Nähe, Händler schon von weitem', () => {
  for (const [kind, hunted] of [['player', false], ['trader', true]]) {
    const w = createWorld({ random: seeded(), weather: false, npcs: { traders: [], pirates: ['brigg'] } });
    ticks(w, 120);
    const pirate = w.state.ships.find(s => s.kind === 'pirate'), sea = MAP.pirateWaters[0];
    Object.assign(pirate, { x: sea.x, y: sea.y });
    const prey = Sim.createShip('beute', 'x', 'B', sea.x + NPC_RULES.playerSight + 250, sea.y, 0, 'schaluppe');
    prey.kind = kind; w.state.ships.push(prey); w.holds.set('beute', { items: {}, cap: 80 });
    ticks(w, 40);
    assert.equal(pirate.hunting === 'beute', hunted, kind);
    prey.x = pirate.x + NPC_RULES.playerSight - 200; prey.y = pirate.y;
    ticks(w, 40);
    assert.equal(pirate.hunting, 'beute', `${kind} in der Nähe`);
  }
});
