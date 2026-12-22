// Tests des Wetters: Stürme in drei Stufen, Mastbruch, Flaute, Vorhersage.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Sim from '../src/sim/index.js';
import { createWorld } from '../server/world.mjs';
import { MAP, islandById } from '../src/world/map.js';
import { weatherAt, updateWeather, createWeather, prudentSail, forecast, cellPos, WEATHER_TYPES, JURY_RIG } from '../src/world/weather.js';
import { STORM_RULES, WEATHER_RULES } from '../src/config/wetter.js';

const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const cell = (type, x, y, k = {}) => ({ id: 1, type, x, y, r: 1000, vx: 0, vy: 0, from: -1000, until: 1e6, ...k });
const SEA = { x: 3200, y: 3200 };

/** Welt mit einem Spielerschiff mitten auf See in einem festen Wettergebiet */
function atSea(type, { sail = 1, seed = 5, hold = {}, hull = 'fregatte' } = {}) {
  const w = createWorld({ random: seeded(seed), npcs: false });
  w.state.weather = { cells: type ? [cell(type, SEA.x, SEA.y, { r: 1300 })] : [], next: 1e9, serial: 1 };
  w.join(1);
  const s = Sim.getShip(w.state, w.launch(1, 'port_royal', { cargo: hold, hull }));
  Object.assign(s, { ...SEA, heading: w.state.wind.from + 2, sail, sailTarget: sail });
  const events = [];
  const run = sec => {
    for (let i = 0; i < sec * 60; i++) {
      if (w.tick()) events.push(...w.snapshotFor(1).events);
      if (s.alive) Object.assign(s, SEA);                   // auf der Stelle halten, damit er im Kern bleibt
    }
  };
  return { w, s, run, events, input: cmd => w.input(1, cmd) };
}

test('Sturm: außen schwächer als innen, Wind ohne Sprünge', () => {
  const st = { time: 0, weather: { cells: [cell('orkan', 0, 0)] } };
  assert.deepEqual([990, 700, 100, 1001].map(x => weatherAt(st, x, 0).level), [1, 2, 3, 0]);
  let last = weatherAt(st, 1100, 0).wind;
  for (let x = 1100; x >= 0; x--) {
    const wind = weatherAt(st, x, 0).wind;
    assert.ok(Math.abs(wind - last) < 0.02, `Sprung bei ${x}: ${last} -> ${wind}`);
    last = wind;
  }
  assert.ok(weatherAt({ time: 0, weather: { cells: [cell('rau', 0, 0)] } }, 0, 0).wind < 1.13);
});

test('Sturm: angekündigt wirkt er noch nicht, vor den Häfen bleibt es bei Stufe 1', () => {
  const port = islandById('port_royal').port;
  const st = { time: 0, weather: { cells: [cell('orkan', port.x, port.y, { from: 10 })] } };
  assert.equal(weatherAt(st, port.x, port.y).level, 0);
  st.time = 200;
  assert.equal(weatherAt(st, port.x, port.y).level, 3);
  assert.equal(weatherAt(st, port.x, port.y, MAP).level, 1);
});

test('Sturm Stufe 2: schneller mit vollen Segeln, irgendwann bricht nach Vorwarnung der Mast', () => {
  const fair = atSea(null), storm = atSea('sturm');
  fair.run(8); storm.run(8);
  assert.ok(storm.s.speed > fair.s.speed * 1.15, `${storm.s.speed} gegen ${fair.s.speed}`);
  storm.input({ sailSet: 1 });
  for (let i = 0; i < 60 && !storm.events.some(e => e.type === 'mastFall'); i++) storm.run(10);
  const crack = storm.events.findIndex(e => e.type === 'mastCrack'), fall = storm.events.findIndex(e => e.type === 'mastFall');
  assert.ok(crack >= 0 && fall > crack, 'erst knarzt es, dann bricht er');
  assert.equal(storm.events[fall].name, 'Großmast');
  assert.ok(storm.s.sailTarget <= 0.5 && storm.s.alive);
});

test('Sturm: Wer beim Knarzen refft, behält den Mast', () => {
  const t = atSea('orkan');
  while (!t.events.some(e => e.type === 'mastCrack')) t.run(0.5);
  t.input({ sailSet: 0.5 });
  t.run(20);
  assert.ok(t.events.some(e => e.type === 'mastSafe'));
  assert.ok(t.s.masts.every(m => m.up));
});

test('Sturm: Der Schaluppe reißt das Segel ab, ihr einziger Mast bleibt stehen', () => {
  const t = atSea('orkan', { hull: 'schaluppe' });
  for (let i = 0; i < 40 && !t.events.some(e => e.type === 'sailTorn'); i++) { t.input({ sailSet: 1 }); t.run(5); }
  assert.ok(t.events.some(e => e.type === 'mastCrack') && t.events.some(e => e.type === 'sailTorn'));
  assert.ok(t.s.masts[0].up && t.s.sails === 0);
  t.input({ sailSet: 0, repair: 'rig' }); t.run(12);
  assert.ok(t.s.sails > t.s.sailsMax * 0.3, 'neues Tuch braucht keine Planken');
});

test('Sturm: gerefft kaum Schaden, und schlechtes Wetter allein versenkt niemanden', () => {
  const reefed = atSea('sturm', { sail: 0.5 });
  reefed.run(180);
  assert.ok(reefed.s.masts.every(m => m.up) && reefed.s.structure === reefed.s.structureMax);
  assert.ok(reefed.s.sails > reefed.s.sailsMax * 0.9);
  const bare = atSea('orkan', { sail: 0 });
  bare.run(180);
  assert.ok(bare.s.structure > bare.s.structureMax * 0.85 && bare.s.masts.every(m => m.up));
  const mad = atSea('orkan');
  for (let i = 0; i < 40; i++) { mad.input({ sailSet: 1 }); mad.run(15); }
  assert.ok(mad.s.alive && mad.s.structure >= mad.s.structureMax * STORM_RULES.hullFloor.full - 1e-6);
  assert.equal(mad.s.masts.filter(m => m.up).length, 1);
  // Vorher schon zerschossen und trotzdem alles Tuch oben: Dann geht er unter
  mad.s.structure = mad.s.structureMax * 0.2;
  mad.input({ sailSet: 1 });
  for (let i = 0; i < 20 && mad.s.alive; i++) mad.run(10);
  assert.equal(mad.s.cause, 'Im Sturm gesunken');
});

test('Orkan: Ohne Segel treibt das Schiff vor dem Wind', () => {
  const st = { ...Sim.createState(1), openWorld: true, map: MAP.id, weather: { cells: [cell('orkan', SEA.x, SEA.y)] } };
  st.ships = [Object.assign(Sim.createShip('a', 'a', '', SEA.x, SEA.y, 0), { sail: 0, sailTarget: 0 })];
  for (let i = 0; i < 600; i++) Sim.step(st, {}, 1 / 60);
  const along = -(st.ships[0].x - SEA.x) * Math.sin(st.wind.from) + (st.ships[0].y - SEA.y) * Math.cos(st.wind.from);
  assert.ok(along > 30, `${along}`);
});

test('Sturm: Kugeln streuen stärker', () => {
  const width = type => {
    const st = { ...Sim.createState(3), openWorld: true, map: MAP.id, weather: { cells: type ? [cell(type, SEA.x, SEA.y)] : [] } };
    st.ships = [Sim.createShip('a', 'a', '', SEA.x, SEA.y, 0)];
    Sim.step(st, { a: { fire: 'port' } }, 1 / 60);
    for (let i = 0; i < 40; i++) Sim.step(st, {}, 1 / 60);
    const yaw = st.balls.map(b => Math.atan2(b.vy + 0, b.vx));
    return yaw.map(a => Math.abs(Sim.wrap(a - Math.PI))).reduce((a, b) => a + b, 0);
  };
  assert.ok(width('sturm') > width(null) * 1.4);
});

test('Flaute: kaum Fahrt unter Segeln, gerudert geht es auch gegen den Wind', () => {
  const sail = atSea('flaute'), row = atSea('flaute', { sail: 0 }), small = atSea('flaute', { sail: 0, hull: 'schaluppe' });
  row.s.heading = small.s.heading = row.w.state.wind.from;
  sail.run(20); row.run(20); small.run(20);
  assert.ok(sail.s.speed < 2, `${sail.s.speed}`);
  assert.ok(row.s.speed > 3 && small.s.speed > row.s.speed * 1.2, `${row.s.speed}, ${small.s.speed}`);
  const calm = atSea(null, { sail: 0 });
  calm.run(20);
  assert.ok(Math.abs(calm.s.speed) < 0.5, 'bei Wind wird nicht gerudert');
});

test('Notmast: nur mit Planken an Bord, danach trägt er halb so viel Segel', () => {
  const t = atSea(null, { hold: { planken: 10 } }), poor = atSea(null);
  for (const x of [t, poor]) { Object.assign(x.s.masts[1], { up: false, hp: 0, sail: 0 }); x.input({ repair: 'rig' }); x.run(12); }
  const m = t.s.masts[1];
  assert.ok(m.up && m.jury && m.sail > 0 && m.sail <= m.sailMax * JURY_RIG.share);
  assert.equal(t.w.holdOf(1).items.planken, 10 - JURY_RIG.planks);
  assert.ok(t.events.some(e => e.type === 'juryRig'));
  assert.ok(!poor.s.masts[1].up && poor.events.some(e => e.type === 'noPlanks'));
});

test('Wetter: höchstens ein Sturm und eine Flaute, Orkane sind selten und lange angekündigt', () => {
  const st = { time: 0, wind: { from: 1 } }, random = seeded(11), seen = {};
  st.weather = createWeather(0, random);
  for (; st.time < 400 * 3600; st.time += 5) {
    for (const c of updateWeather(st, MAP, random)) {
      seen[c.type] = (seen[c.type] || 0) + 1;
      assert.ok(c.from - st.time >= WEATHER_TYPES[c.type].warn - 1);
    }
    const storms = st.weather.cells.filter(c => c.type !== 'flaute').length;
    assert.ok(storms <= 1 && st.weather.cells.length - storms <= 1);
  }
  assert.ok(seen.orkan > 0 && seen.orkan < seen.sturm / 2 && seen.flaute > 0 && seen.rau > 0, JSON.stringify(seen));
});

test('Vorhersage: nennt den bedrohten Hafen und die Zeit bis dahin', () => {
  const p = islandById('eisenfels').port;
  const st = { time: 100, weather: { cells: [cell('sturm', p.x - 2000, p.y, { vx: 10, from: 160, until: 700 })] } };
  const [f] = forecast(st, MAP);
  const hit = f.ports.find(x => x.id === 'eisenfels');
  assert.equal(f.starts, 60);
  assert.ok(Math.abs(hit.at - 160) <= 20, `${hit.at}`);
  assert.equal(Math.round(cellPos(st.weather.cells[0], 260).x), Math.round(p.x - 1000));
  st.weather.cells = [cell('flaute', SEA.x, SEA.y)];
  assert.deepEqual(forecast(st, MAP)[0].ports, []);
  assert.ok(forecast(st, MAP)[0].near);
});

test('KI: refft im Sturm, streicht im Orkan alles und rudert in der Flaute', () => {
  const s = Sim.createShip('a', 'a', '', SEA.x, SEA.y, 0);
  const want = type => prudentSail({ time: 0, weather: { cells: type ? [cell(type, SEA.x, SEA.y)] : [] } }, s, MAP, 1);
  assert.deepEqual([null, 'rau', 'sturm', 'orkan', 'flaute'].map(want), [1, 1, 0.5, 0, 0]);
});

test('KI: Händler und freie Kapitäne verlieren im Dauersturm keinen Mast', () => {
  const w = createWorld({ random: seeded(3), npcs: { pirates: [] }, captains: {} });
  w.state.weather.next = 1e9;
  let falls = 0, reefed = 0, struck = 0;
  for (let i = 0; i < 60 * 60 * 8; i++) {
    // Erst wenn alle unterwegs sind, sonst warten sie das Wetter im Hafen ab
    if (i === 60 * 100) w.state.weather.cells = [cell('orkan', SEA.x, SEA.y, { r: 2200 })];
    w.tick();
    if (i % 60) continue;
    for (const s of w.state.ships) {
      if (s.masts.some(m => !m.up)) falls++;
      if (s.struck) struck++;
      if (s.sailTarget < 1) reefed++;
    }
  }
  assert.ok(reefed > 0, 'niemand kam in den Sturm');
  assert.equal(falls, 0); assert.equal(struck, 0);
});

test('Autopilot: refft im Sturm und rudert in der Flaute, ohne den Kurs abzugeben', () => {
  for (const [type, sail] of [['sturm', 0.5], ['orkan', 0], ['flaute', 0]]) {
    const t = atSea(type);
    assert.deepEqual(t.w.autopilot(1, [{ port: 'eisenfels' }]), {});
    t.run(60);
    assert.equal(t.s.sailTarget, sail, type);
    assert.ok(t.w.snapshotFor(1).auto, type);
    assert.ok(t.s.masts.every(m => m.up));
  }
});

test('Welt: Wetter lässt sich abschalten oder sofort erzwingen', () => {
  assert.equal(createWorld({ npcs: false, weather: false }).state.weather, undefined);
  const w = createWorld({ npcs: false, weather: 'sturm', random: seeded() });
  const out = islandById('port_royal').spawns[1];
  assert.equal(weatherAt(w.state, out.x, out.y + 500, MAP).level, 2);
  assert.ok(WEATHER_RULES.first[0] >= 60);
});
