// Tests des Autopiloten: Kurs prüfen, Inseln umfahren, Tempo, Alarm, Übernehmen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { MAP, islandById, isLand, coveById } from '../src/world/map.js';
import { seaRoute, sailorCourse, wayTo, helm } from '../src/world/nav.js';
import { COURSE_RULES, checkCourse, planRoute, courseSeconds } from '../src/world/course.js';
import { createWorld } from '../server/world.mjs';
import { setCourse, steer } from '../server/autopilot.mjs';
import { startServer } from '../server/index.mjs';

const MID = { x: MAP.pirateWaters[0].x, y: MAP.pirateWaters[0].y };       // Kronsee: freies Wasser
const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const ticks = (w, n) => { for (let i = 0; i < n; i++) w.tick(); };

/** Welt ohne NPCs, ein Spieler läuft aus Port Royal aus */
function atSea(at = null, voyage = {}) {
  const ends = [];
  const w = createWorld({ npcs: false, random: seeded(), onVoyageEnd: e => ends.push(e) });
  w.join(1);
  const s = Sim.getShip(w.state, w.launch(1, 'port_royal', voyage));
  if (at) Object.assign(s, at);
  return { w, s, ends };
}
const autoOf = w => w.snapshotFor(1).auto;
const pirate = (w, x, y, extra = {}) => {
  const p = Object.assign(Sim.createShip('pirat', 'piraten', 'Piratenbrigg', x, y, 0, 'brigg'), { kind: 'pirate' }, extra);
  w.state.ships.push(p);
  return p;
};

test('Kurs prüfen: Land, Kartenrand, Hafen mitten in der Fahrt und Unsinn werden abgelehnt', () => {
  const sea = { ...MID };
  assert.deepEqual(checkCourse(MAP, [sea, { port: 'eisenfels' }]).port, 'eisenfels');
  assert.equal(checkCourse(MAP, [sea]).port, null);
  const isl = islandById('eichenholm');
  for (const bad of [null, [], 'x', [null], [{ x: 'a', y: 1 }], [{ x: NaN, y: 1 }], [{ port: 'atlantis' }], [{ port: '__proto__' }],
    [{ x: isl.x, y: isl.y }], [{ x: 110, y: MID.y }], [{ port: 'eisenfels' }, sea], Array(COURSE_RULES.maxPoints + 1).fill(sea)]) {
    assert.ok(checkCourse(MAP, bad).error, JSON.stringify(bad));
  }
});

test('Seeweg: führt um Inseln herum und nie über Land', () => {
  for (const a of MAP.islands) for (const b of MAP.islands) {
    // Von hinter der einen Insel bis hinter die andere: der schwierigste Fall
    const back = i => ({ x: 2 * i.x - i.port.x, y: 2 * i.y - i.port.y });
    const from = back(a), to = back(b);
    if (a === b || isLand(MAP, from.x, from.y, 60) || isLand(MAP, to.x, to.y, 60)) continue;
    let at = from;
    for (const p of seaRoute(MAP, from, to)) {
      const n = Math.ceil(Math.hypot(p.x - at.x, p.y - at.y) / 20);
      for (let i = 0; i <= n; i++) assert.ok(!isLand(MAP, at.x + (p.x - at.x) * i / n, at.y + (p.y - at.y) * i / n), `${a.name} -> ${b.name}`);
      at = p;
    }
    assert.deepEqual(at, to);
  }
  assert.equal(seaRoute(MAP, { x: MID.x, y: MID.y - 600 }, { x: MID.x, y: MID.y + 600 }).length, 1, 'freie Fahrt braucht keinen Umweg');
});

test('Autopilot: fährt über einen Punkt in den Zielhafen und legt dort an', () => {
  const { w, ends } = atSea();
  assert.deepEqual(w.autopilot(1, [{ ...MID }, { port: 'eisenfels' }]), {});
  assert.equal(autoOf(w).port, 'eisenfels');
  let nearest = Infinity;
  for (let i = 0; i < 60 * 900 && !ends.length; i++) {
    w.input(1, { rudder: 0, aim: { x: 1, y: 1 } });           // der Browser schickt weiter leere Eingaben
    w.tick();
    const s = w.shipOf(1) && Sim.getShip(w.state, w.shipOf(1));
    if (s) nearest = Math.min(nearest, Math.hypot(s.x - MID.x, s.y - MID.y));
  }
  assert.equal(ends[0]?.port, 'eisenfels');
  assert.equal(ends[0].outcome, 'angelegt');
  assert.ok(nearest <= COURSE_RULES.reach + 5, 'über den Zwischenpunkt gefahren');
});

test('Autopilot: findet auch gegen den Wind hinter eine Insel', () => {
  // Von Westen um ganz Kronland herum nach Nordosten: 3 km Land liegen dazwischen, und der Wind kommt von vorn
  const back = islandById('eichenholm').port, front = coveById('moeweninsel').landing;
  const goal = { x: front.x, y: front.y };
  const { w } = atSea({ x: back.x, y: back.y });
  assert.deepEqual(w.autopilot(1, [goal]), {});
  let done = false;
  for (let i = 0; i < 60 * 2400 && !done; i++) { w.tick(); if (i % 60 === 0) done = !autoOf(w); }
  assert.ok(done, 'Ziel in weniger als 40 Minuten erreicht');
  const s = Sim.getShip(w.state, w.shipOf(1));
  assert.ok(Math.hypot(s.x - goal.x, s.y - goal.y) < 200);
  assert.equal(s.sailTarget, 0, 'am Ziel sind die Segel geborgen');
  assert.ok(w.atSea(1));
});

test('Autopilot: läuft unterwegs nicht in fremde Häfen ein', () => {
  const p = islandById('eichenholm').port;
  const { w, ends } = atSea({ x: p.x, y: p.y });
  w.autopilot(1, [{ port: 'eisenfels' }]);
  ticks(w, 30);
  assert.equal(ends.length, 0);
  w.autopilot(1, null);
  ticks(w, 12);
  assert.equal(ends[0]?.port, 'eichenholm', 'ohne Autopilot legt man dort an');
});

test('Tempo: braucht 15 bis 20 % länger als ein guter Spieler, die Schätzung passt', () => {
  /** Fahrt in einer leeren Welt, control(state, ship) steuert. Rückgabe: Sekunden */
  const run = (from, port, seed, make) => {
    const state = Object.assign(Sim.createState(seed), { ships: [], map: MAP.id, openWorld: true, crates: [] });
    const s = Object.assign(Sim.createShip('a', 'a', '', from.x, from.y, from.heading, 'brigg'), { sail: 1, sailTarget: 1, speed: 4 });
    state.ships.push(s);
    const control = make(state, s);
    while (Math.hypot(s.x - port.x, s.y - port.y) > 120 && state.time < 2500) Sim.step(state, { a: control() }, 1 / 60);
    return state.time;
  };
  let auto = 0, hand = 0, guess = 0;
  for (const a of MAP.islands) for (const b of MAP.islands) {
    if (a === b) continue;
    const from = a.spawns[1];
    auto += run(from, b.port, 11, (state, s) => {
      const pilot = setCourse(MAP, s, [{ port: b.id }]);
      guess += courseSeconds(s, pilot.path, state.wind, 1, 0);
      s.speedMul = pilot.trim;
      return () => steer(pilot, MAP, state, s, 1 / 60).cmd;
    });
    hand += run(from, b.port, 11, (state, s) => {
      const mem = {};
      let n = 0, course = 0;
      return () => { if (n++ % 15 === 0) course = sailorCourse(MAP, s, wayTo(MAP, s, b.port, mem), state.wind, 1, state.time, mem); return { rudder: helm(s, course), sailSet: 1 }; };
    });
  }
  assert.ok(auto / hand > 1.13 && auto / hand < 1.22, `Faktor ${(auto / hand).toFixed(3)}`);
  assert.ok(Math.abs(guess / auto - 1) < 0.15, `Schätzung ${(guess / auto).toFixed(2)}`);
});

test('Übernehmen: Ruder, Segel oder Feuer schalten ihn aus, das Schiff wird wieder schneller', () => {
  for (const cmd of [{ rudder: 1 }, { rudder: 0, sailSet: 0.5 }, { rudder: 0, fire: 'port' }, { rudder: 0, ability: 'sprint' }]) {
    const { w, s } = atSea({ ...MID }, { speed: 1.2 });
    w.autopilot(1, [{ port: 'eisenfels' }]);
    assert.ok(s.speedMul < 1.2);
    w.input(1, { rudder: 0, ammo: 'chain', repair: 'hull' });
    w.tick();
    assert.ok(autoOf(w), 'Munition wechseln und flicken geht nebenbei');
    w.input(1, cmd);
    w.tick();
    const snap = w.snapshotFor(1);
    assert.equal(snap.auto, null);
    assert.equal(s.speedMul, 1.2);
    assert.deepEqual(snap.events.filter(e => e.type === 'autopilot').map(e => e.reason), ['hand']);
  }
});

test('Alarm: meldet Piraten und fremde Spieler, weicht aber nicht aus und schießt nicht', () => {
  const { w, s } = atSea({ ...MID });
  w.autopilot(1, [{ port: 'eisenfels' }]);
  const p = pirate(w, MID.x, MID.y + COURSE_RULES.sightPirate + 200);
  ticks(w, 40);
  assert.equal(autoOf(w).alarm, null, 'zu weit weg');
  p.hunting = s.id;
  ticks(w, 40);
  assert.equal(autoOf(w).alarm, 'pirat', 'Jäger fallen früher auf');
  p.x = s.x + 300; p.y = s.y;
  ticks(w, 40);
  assert.ok(autoOf(w), 'der Autopilot fährt weiter, bis der Spieler übernimmt');
  assert.equal(s.reload.port + s.reload.starboard, 0, 'kein Schuss');
  p.x = 300; p.y = MAP.h - 300; p.hunting = null;
  ticks(w, 40);
  assert.equal(autoOf(w).alarm, null);

  w.join(2);
  const o = Sim.getShip(w.state, w.launch(2, 'port_royal'));
  o.x = s.x + 400; o.y = s.y;
  ticks(w, 40);
  assert.equal(autoOf(w).alarm, o.id);
});

test('Nebel: kein Ziel im Nebel, und wer hineinfährt, muss selbst steuern', () => {
  const map = { ...MAP, fog: [{ x: MID.x, y: MID.y + 600, r: 400 }] };
  const { w, s } = atSea({ x: MID.x, y: MID.y - 200 });
  assert.match(setCourse(map, s, [{ x: MID.x, y: MID.y + 600 }]).error, /Nebel/);
  const pilot = setCourse(map, s, [{ x: MID.x, y: MID.y + 1400 }]);
  assert.equal(steer(pilot, map, w.state, s, 1 / 60).done, null);
  s.y = MID.y + 400;
  assert.equal(steer(pilot, map, w.state, s, 1).done, 'nebel');
  assert.match(setCourse(map, s, [{ x: MID.x, y: MID.y + 1400 }]).error, /Nebel/);
});

test('Nur online: wer geht, dessen Autopilot fährt nicht weiter. Im Hafen gibt es ihn nicht', () => {
  const { w, ends } = atSea({ ...MID });
  w.autopilot(1, [{ port: 'eisenfels' }]);
  w.leave(1);
  assert.equal(ends[0].outcome, 'flucht');
  assert.equal(w.state.ships.length, 0);
  w.join(3);
  assert.ok(w.autopilot(3, [{ port: 'eisenfels' }]).error);
});

test('planRoute: gewählte Punkte bleiben, Umwege um Inseln sind als via markiert', () => {
  const isl = islandById('zuckerbucht');
  const path = planRoute(MAP, { x: isl.x - 900, y: isl.y - 300 }, [{ x: isl.x + 800, y: isl.y + 300 }, { ...MID }]);
  assert.ok(path.some(p => p.via));
  assert.deepEqual(path.filter(p => !p.via), [{ x: isl.x + 800, y: isl.y + 300 }, { ...MID }]);
});

test('WebSocket: Kurs setzen, Fehler melden und wieder übernehmen', async () => {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
  const seen = [];
  ws.on('message', d => seen.push(JSON.parse(d)));
  const send = m => ws.send(JSON.stringify(m));
  const until = async f => {
    for (let i = 0; i < 200; i++) { const m = seen.find(f); if (m) return m; await new Promise(ok => setTimeout(ok, 25)); }
    assert.fail('keine Antwort');
  };
  try {
    await until(m => m.type === 'welcome');
    send({ type: 'autopilot', points: [{ port: 'eisenfels' }] });
    assert.ok((await until(m => m.type === 'autopilot')).error, 'im Hafen geht es nicht');
    send({ type: 'sail' });
    await until(m => m.type === 'sailed');
    send({ type: 'autopilot', points: [{ port: 'eisenfels' }] });
    assert.equal((await until(m => m.type === 'snapshot' && m.auto)).auto.port, 'eisenfels');
    seen.length = 0;
    send({ type: 'autopilot', points: null });
    await until(m => m.type === 'snapshot' && m.events.some(e => e.type === 'autopilot' && e.reason === 'hand'));
  } finally {
    ws.close();
    await server.close();
  }
});
