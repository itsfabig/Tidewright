// Tests für Farbe und Bezeichnung der Schiffe auf See. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Sim from '../src/sim/index.js';
import { PARTIES, REALMS, partyOf, describeShip, colorOf } from '../src/client/parties.js';
import { toWorldView } from '../src/client/net.js';
import { inDanger } from '../src/client/hud.js';
import { createWorld } from '../server/world.mjs';

const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test('Parteien: Händler der Reiche, freie Händler, Spieler und Piraten sind verschieden', () => {
  const of = (kind, role, o = {}) => { const s = { id: 'x', kind, role, ...o }; return [partyOf(s, 'ich'), describeShip(s)]; };
  assert.deepEqual(of('trader', undefined, { realm: 'krone' }), ['krone', 'Händler der Krone']);
  assert.deepEqual(of('navy', undefined, { realm: 'freie' }), ['freie', 'Kriegsschiff der Freien Häfen']);
  assert.deepEqual(of('trader', 'frei'), ['haendler', 'Freier Kapitän']);
  assert.deepEqual(of('trader', 'handelskapitaen'), ['haendler', 'Händler eines Spielers']);
  assert.deepEqual(of('trader', 'geleit', { team: 'p2' }), ['haendler', 'Händler im Geleit']);
  assert.deepEqual(of('player'), ['spieler', 'Spieler']);
  assert.deepEqual(of('player', 'kriegskapitaen'), ['spieler', 'Kriegskapitän eines Spielers']);
  assert.deepEqual(of('pirate'), ['piraten', 'Pirat']);
  assert.deepEqual(of('trader', 'handelskapitaen', { mine: true }), ['player', 'Dein Handelskapitän']);
  assert.deepEqual(of('trader'), ['haendler', 'Händler'], 'Server ohne role');
  const shown = Object.values(PARTIES).filter(p => p.map).map(p => p.color);
  assert.equal(new Set(shown).size, shown.length, 'jede Partei auf der Seekarte hat ihre eigene Farbe');
  assert.notEqual(colorOf('spieler'), colorOf('piraten'));
});

test('Schiffe aus der echten Welt: role und realm kommen nah und fern an, Kampfteams bleiben gleich', () => {
  const world = createWorld({ random: seeded(3) });
  world.join(1, 'Fabi');
  world.launch(1, 'port_royal', { name: 'Fabi', cargo: {}, cargoCap: 100 });
  for (let i = 0; i < 60 * 40; i++) world.tick();
  const traders = world.state.ships.filter(s => s.realm && s.kind === 'trader');
  assert.deepEqual([...new Set(traders.map(s => s.realm))].sort(), Object.keys(REALMS).sort());
  for (const s of traders) assert.equal(s.team, 'haendler', 'im selben Team wie Kriegsschiffe und freie Kapitäne');
  const me = world.state.ships.find(s => s.kind === 'player');
  Object.assign(traders[0], { x: me.x + 200, y: me.y });
  Object.assign(traders[1], { x: me.x + 2200, y: me.y });
  const msg = world.snapshotFor(1);
  const seen = id => msg.state.ships.find(s => s.id === id);
  assert.ok(!seen(traders[0].id).far && seen(traders[1].id).far, 'eins nah, eins fern');
  toWorldView(msg, new Map(), Sim.createShip);
  for (const t of traders.slice(0, 2)) {
    assert.equal(seen(t.id).team, t.realm);
    assert.equal(seen(t.id).what, `Händler ${REALMS[t.realm].of}`);
  }
});

test('Kampfanzeigen: Händler der Reiche gelten erst aus der Nähe als Gefahr', () => {
  const me = { x: 0, y: 0, reload: { port: 0, starboard: 0 }, abilities: { double: { t: 0 } } };
  const at = (team, x) => inDanger(me, { team, x, y: 0, alive: true });
  assert.equal(at('krone', 800), false);
  assert.equal(at('freie', 400), true);
  assert.equal(at('spieler', 1200), true);
});
