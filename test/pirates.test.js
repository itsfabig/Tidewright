// Tests der Rümpfe (Schaluppe bis schwere Fregatte) und der Piratenstufen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHIP_TYPES } from '../src/config/schiffe.js';
import * as Sim from '../src/sim/index.js';
import { createWorld } from '../server/world.mjs';
import { PIRATE_TYPES, NPC_RULES } from '../server/npc.mjs';
import { SALVAGE } from '../src/config/pve.js';
import { MAP, dangerAt } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { toWorldView } from '../src/client/net.js';
import { modelDims } from '../src/client/gfx/shipform.js';

const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
/** Freies Wasser: LAIR bei den starken Piraten (Totenkopfsee), SEA bei den kleinen (Kronsee) */
const LAIR = MAP.dangerWaters[1], SEA = MAP.pirateWaters[0];
const ticks = (w, n) => { for (let i = 0; i < n; i++) w.tick(); };

test('Rümpfe: die Fregatte bleibt wie sie war, größere halten mehr aus', () => {
  const c = Sim.CONFIG.ship, f = Sim.createShip('a', 'a', '', 0, 0, 0);
  assert.deepEqual([f.structure, f.crew, f.guns.port.length, f.size], [c.structure, c.crew, c.guns, 1]);
  const all = ['schaluppe', 'brigg', 'fregatte', 'schwer'].map(h => Sim.createShip(h, 'a', '', 0, 0, 0, h));
  for (let i = 1; i < all.length; i++) for (const k of ['size', 'structure', 'crew', 'gunsFitted', 'sails']) assert.ok(all[i][k] > all[i - 1][k], `${all[i].hull}: ${k}`);
});

test('Rümpfe: jede Kanone feuert, und die Trefferfläche folgt der Größe', () => {
  for (const hull of Object.keys(Sim.CONFIG.hulls)) {
    const st = Sim.createState();
    st.ships[0] = Sim.createShip('player', 'player', '', 1000, 1000, 0, hull);
    let shots = 0;
    for (let i = 0; i < 90; i++) shots += Sim.step(st, i ? {} : { player: { fire: 'port' } }, 1 / 60).filter(e => e.type === 'shot').length;
    assert.equal(shots, Sim.CONFIG.hulls[hull].guns, hull);
  }
  const at = hull => Sim.insideHull(Sim.createShip('x', 'x', '', 0, 0, 0, hull), 0, 19);
  assert.equal(at('schaluppe'), false); assert.equal(at('fregatte'), true);
});

test('Rümpfe: jede Klasse hat ihre eigenen Masten, zusammen tragen sie alles Tuch', () => {
  const count = { schaluppe: 1, schoner: 2, brigg: 2, fleute: 3, korvette: 3, fregatte: 3, schwer: 3 };
  for (const hull of Object.keys(Sim.CONFIG.hulls)) {
    const s = Sim.createShip('a', 'a', '', 0, 0, 0, hull), form = Sim.formOf(s);
    assert.equal(s.masts.length, count[hull], hull);
    assert.ok(Math.abs(Sim.rigFactor(s) - 1) < 1e-9, `${hull}: volle Takelage gibt vollen Vortrieb`);
    assert.equal(form.masts.filter(m => m.main).length, 1);
    for (const m of form.masts) assert.ok(Math.abs(m.f) < form.length / 2, 'Mast steht auf dem Schiff');
    assert.equal(modelDims(hull).masts.length, count[hull], 'das Modell zeigt dieselben Masten');
    assert.equal(modelDims(hull).guns, Sim.CONFIG.hulls[hull].guns, 'und dieselben Kanonen');
  }
  assert.equal(modelDims('fregatte', 3).guns, 3);
});

test('Schaluppe ohne Mast: sie wird gerudert und kommt kaum voran, mit Notmast geht es weiter', () => {
  const st = Sim.createState();
  const s = st.ships[0] = Sim.createShip('player', 'player', '', 1000, 1000, 0, 'schaluppe');
  Object.assign(s.masts[0], { up: false, hp: 0, sail: 0 }); Sim.updateAggregates(s);
  const run = (sec, cmd) => { for (let i = 0; i < sec * 60; i++) Sim.step(st, { player: i ? {} : cmd }, 1 / 60); };
  st.wind.nextShift = 1e9;                                  // gleichmäßiger Wind, Kurs raumschots
  s.heading = st.wind.from + 2; run(20, { sailSet: 1 });
  assert.ok(s.speed > 1 && s.speed < 4, `Tempo ${s.speed}`);
  run(20, { sailSet: 0 });
  assert.ok(s.speed < 0.2, 'ohne Fahrtbefehl liegt sie still');
  s.juryRig = true; run(12, { repair: 'rig' });
  assert.ok(s.masts[0].up && s.masts[0].jury);
  run(15, { sailSet: 1 });
  assert.ok(s.speed > 5, `mit Notmast ${s.speed}`);
});

test('Ferne Schiffe bekommen in der Ansicht den Rumpf ihrer Klasse', () => {
  const far = { id: 'p', team: 'piraten', kind: 'pirate', name: 'P', x: 0, y: 0, heading: 0, hull: 'schaluppe', size: 0.72, alive: true, far: true };
  const cache = new Map(), view = hull => { const state = { ships: [{ ...far, hull }], balls: [] }; toWorldView({ you: null, focus: { x: 0, y: 0 }, state }, cache, Sim.createShip); return state.ships[0]; };
  assert.equal(view('schaluppe').masts.length, 1);
  assert.equal(view('brigg').masts.length, 2);
});

test('Piraten: alle Stufen fahren mit Kopfgeld und Ware', () => {
  const w = createWorld({ random: seeded(), npcs: { traders: [] } });
  ticks(w, 60 * 70);
  const ps = w.state.ships.filter(s => s.kind === 'pirate');
  assert.deepEqual(ps.map(s => s.tier).sort(), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 4, 4], 'dazu Schaluppe und Brigg der Piratenfestung');
  for (const s of ps) {
    const t = Object.values(PIRATE_TYPES).find(x => x.tier === s.tier), hold = w.holds.get(s.id);
    assert.equal(s.bounty, t.bounty); assert.equal(s.hull, t.hull);
    const value = Object.entries(hold.items).reduce((a, [i, n]) => a + n * Eco.GOODS[i].base, 0);
    assert.ok(Math.abs(value - t.loot) < 40, `${s.name}: Ware für ${value}`);
    assert.ok(Object.values(hold.items).reduce((a, n) => a + n, 0) <= t.cap);
  }
});

test('Piraten: Kopfgeld und Beute richten sich nach der Stufe', () => {
  for (const [type, t] of Object.entries(PIRATE_TYPES)) {
    const w = createWorld({ random: seeded(), npcs: { traders: [], pirates: [type] } });
    const got = [];
    ticks(w, 120);
    w.join(1);
    const me = Sim.getShip(w.state, w.launch(1, 'port_royal'));
    const pirate = w.state.ships.find(s => s.kind === 'pirate');
    const cargo = Object.values(w.holds.get(pirate.id).items)[0];
    pirate.lastHitBy = me.id; pirate.lastHitAt = w.state.time; pirate.crew = 0;      // streicht die Flagge
    for (let i = 0; i < 12; i++) if (w.tick()) got.push(...w.snapshotFor(1).events);
    assert.equal(got.find(e => e.type === 'victory')?.bounty, t.bounty, type);
    const [goods, gear] = w.state.crates;
    assert.equal(Object.values(goods.items)[0], Math.floor(cargo * SALVAGE.share.struck));
    assert.equal(gear.items.planken, Math.floor(t.gear.planken * SALVAGE.share.struck));
    assert.ok(gear.items.rundkugel > 0, 'auch Munition treibt');
  }
});

test('Piraten: eine Schaluppe lässt große Händler in Ruhe, jagt aber kleine', () => {
  for (const [guns, hunted] of [[8, false], [3, true]]) {
    const w = createWorld({ random: () => 0.5, npcs: { traders: [], pirates: ['schaluppe'] } });
    ticks(w, 120);
    const pirate = w.state.ships.find(s => s.kind === 'pirate');
    const prey = Sim.createShip('h', 'haendler', 'Händler', pirate.x + 500, pirate.y, 0);
    prey.kind = 'trader'; prey.gunsFitted = guns;
    w.state.ships.push(prey); w.holds.set('h', { items: {}, cap: 80 });
    ticks(w, 60);
    assert.equal(pirate.hunting === 'h', hunted, `${guns} Kanonen`);
  }
});

test('Piraten: die starken bleiben in ihren Gewässern, die kleinen draußen, und sie verteilen sich', () => {
  const gap = (list, s) => Math.min(...list.map(c => Math.hypot(s.x - c.x, s.y - c.y) - c.r));
  for (const seed of [3, 8]) {
    const w = createWorld({ random: seeded(seed), npcs: { traders: [] }, discoveries: false });
    let moved = 0;
    const start = new Map();
    for (let i = 0; i < 60 * 60 * 6; i++) {
      w.tick();
      if (i % 60) continue;
      for (const s of w.state.ships) {
        if (!start.has(s.id)) start.set(s.id, { x: s.x, y: s.y });
        if (s.tier < 3) { assert.ok(gap([...MAP.pirateWaters, MAP.narrows], s) < 400, `kleiner Pirat bei ${Math.round(s.x)}, ${Math.round(s.y)}`); continue; }
        assert.ok(gap(MAP.dangerWaters, s) < 400, `starker Pirat bei ${Math.round(s.x)}, ${Math.round(s.y)}`);
        moved = Math.max(moved, Math.hypot(s.x - start.get(s.id).x, s.y - start.get(s.id).y));
      }
    }
    assert.ok(moved > 500, 'und sie kreuzen wirklich');
    const waters = w.state.ships.filter(s => s.kind === 'pirate').map(s => (s.tier < 3 ? null : dangerAt(MAP, s)?.name)).filter(Boolean);
    assert.ok(new Set(waters).size >= 2, 'nicht alle starken im selben Gewässer');
  }
});

test('Piraten: starke brechen die Jagd ab, sobald das Ziel aus ihren Gewässern flieht', () => {
  const w = createWorld({ random: seeded(), npcs: { traders: [], pirates: ['schwer'] } });
  ticks(w, 120);
  w.join(1); w.launch(1, 'port_royal');
  const p = w.state.ships.find(s => s.kind === 'pirate'), me = w.state.ships.find(s => s.kind === 'player');
  Object.assign(p, { x: LAIR.x, y: LAIR.y }); Object.assign(me, { x: LAIR.x + 400, y: LAIR.y });
  ticks(w, 60);
  assert.equal(p.hunting, me.id);
  me.x = SEA.x; me.y = SEA.y; p.x = me.x + 400; p.y = me.y;
  ticks(w, 60);
  assert.equal(p.hunting, null);
});

test('Ferne Piraten verraten Größe und Stufe für die Karte', () => {
  const w = createWorld({ random: seeded(), npcs: { traders: [], pirates: ['schwer'] } });
  ticks(w, 120);
  w.join(1); w.launch(1, 'port_royal');
  const p = w.state.ships.find(s => s.kind === 'pirate'), me = w.state.ships.find(s => s.kind === 'player');
  p.x = me.x; p.y = me.y + 2500;
  const far = w.snapshotFor(1).state.ships.find(s => s.id === p.id);
  assert.deepEqual([far.far, far.tier, far.size], [true, 4, 1.15]);
  assert.equal(NPC_RULES.pirates.length, 10);
});

/** Duelle auf offener See: So oft gewinnt ein Spielerschiff, das die KI mit vollem Geschick steuert */
function duels(type, hull, n) {
  let wins = 0, losses = 0;
  for (let i = 0; i < n; i++) {
    const w = createWorld({ random: seeded(i * 31 + 7), weather: false, npcs: { traders: [], pirates: [type] } });
    ticks(w, 120);
    w.join(1);
    const me = Sim.getShip(w.state, w.launch(1, 'port_royal', { hull, speed: SHIP_TYPES[hull].speed })), p = w.state.ships.find(s => s.kind === 'pirate');
    const at = PIRATE_TYPES[type].rand ? LAIR : SEA, a = i * 2.4;
    Object.assign(me, { x: at.x, y: at.y, heading: i * 1.7 });
    Object.assign(p, { x: at.x + Math.sin(a) * 450, y: at.y - Math.cos(a) * 450, heading: i * 0.9 });
    for (let t = 0; t < 60 * 400 && me.alive && p.alive; t++) {
      if (t % 6 === 0) {
        const order = Sim.think(w.state, me.id, p.id, 0.1);
        if (!order) break;                                  // in einen Hafen geraten und eingelaufen: kein Sieg
        const { aimRange, ...cmd } = order;
        w.input(1, { ...cmd, aim: { x: me.x + Math.sin(me.heading) * aimRange, y: me.y - Math.cos(me.heading) * aimRange } });
      }
      w.tick();
    }
    if (me.alive && !p.alive) wins++;
    if (!me.alive) losses++;
  }
  return { wins: wins / n, losses: losses / n };
}

test('Piraten: Die schwere Fregatte ist mit einer Fregatte gefährlich, kleine bleiben machbar, auch mit der Schaluppe vom Start', () => {
  const heavy = duels('schwer', 'fregatte', 16), small = duels('schaluppe', 'fregatte', 24);        // bei wenigen Duellen entscheidet der Zufall
  assert.ok(heavy.wins <= 0.4, `gegen die schwere Fregatte ${heavy.wins}`);
  assert.ok(small.wins >= 0.7, `gegen die Schaluppe ${small.wins}`);
  const first = duels('schaluppe', 'schaluppe', 12);          // gleich stark: dauert oft lange, geht aber selten verloren
  assert.ok(first.wins >= 0.3 && first.losses <= 0.2, `Schaluppe gegen Schaluppe ${JSON.stringify(first)}`);
});

test('Piraten: starke setzen sich angeschlagen einmal zum Flicken ab und kommen zurück', () => {
  const w = createWorld({ random: seeded(), weather: false, npcs: { traders: [], pirates: ['schwer'] } });
  ticks(w, 120);
  w.join(1); w.launch(1, 'port_royal');
  const p = w.state.ships.find(s => s.kind === 'pirate'), me = w.state.ships.find(s => s.kind === 'player'), npc = w.npcs.list[0];
  const place = () => Object.assign(me, { x: p.x + 350, y: p.y, structure: me.structureMax });
  Object.assign(p, { x: LAIR.x, y: LAIR.y }); place();
  ticks(w, 60);
  assert.equal(npc.state, 'hunt');
  p.structure = p.structureMax * 0.4; place();
  ticks(w, 40);
  assert.equal(npc.state, 'retreat');
  assert.ok(p.repair.hull.t > 0, 'die Mannschaft flickt');
  for (let i = 0; i < 60 * 20; i++) { place(); w.tick(); }
  assert.equal(npc.state, 'hunt', 'danach greift er wieder an');
  p.structure = p.structureMax * 0.4; p.repair.hull.cd = 0;
  for (let i = 0; i < 60; i++) { place(); w.tick(); }
  assert.equal(npc.state, 'hunt', 'ein zweites Mal flieht er nicht');
});

test('KI: erfahrene Kapitäne zeigen in Schussweite nicht den Bug', () => {
  const angle = cunning => {
    const st = Sim.createState(), [a, b] = st.ships;
    Object.assign(a, { x: 2000, y: 2000, heading: 2.4, speed: 12 }); Object.assign(b, { x: 2200, y: 2280, speed: 0, heading: 1 });
    a.reload.port = a.reload.starboard = 99;
    for (let i = 0; i < 600; i++) { a.x = 2000; a.y = 2000; Sim.step(st, { player: { ...Sim.think(st, 'player', 'enemy', 1 / 60, { cunning }), fire: null } }, 1 / 60); }
    return Math.abs(Sim.wrap(Math.atan2(b.x - a.x, a.y - b.y) - a.heading));
  };
  assert.ok(angle(true) > angle(false) + 0.1, `${angle(true)} gegen ${angle(false)}`);
});
