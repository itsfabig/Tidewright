// Tests der Rümpfe (Schaluppe bis schwere Fregatte) und der Piratenstufen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Sim from '../src/sim/index.js';
import { createWorld, WORLD_RULES } from '../server/world.mjs';
import { PIRATE_TYPES, NPC_RULES } from '../server/npc.mjs';
import * as Eco from '../src/world/economy.js';

const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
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

test('Piraten: alle Stufen fahren mit Kopfgeld und Ware, die stärksten nahe der Mitte', () => {
  const w = createWorld({ random: seeded(), npcs: { traders: [] } });
  ticks(w, 60 * 15);
  const ps = w.state.ships.filter(s => s.kind === 'pirate');
  assert.deepEqual(ps.map(s => s.tier).sort(), [1, 1, 2, 3, 4]);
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
    const crate = w.state.crates[0];
    assert.equal(Object.values(crate.items)[0], Math.floor(cargo * WORLD_RULES.lootShare.struck));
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

test('Ferne Piraten verraten Größe und Stufe für die Karte', () => {
  const w = createWorld({ random: seeded(), npcs: { traders: [], pirates: ['schwer'] } });
  ticks(w, 120);
  w.join(1); w.launch(1, 'port_royal');
  const p = w.state.ships.find(s => s.kind === 'pirate'), me = w.state.ships.find(s => s.kind === 'player');
  p.x = me.x; p.y = me.y + 2500;
  const far = w.snapshotFor(1).state.ships.find(s => s.id === p.id);
  assert.deepEqual([far.far, far.tier, far.size], [true, 4, 1.15]);
  assert.equal(NPC_RULES.pirates.length, 5);
});
