// Tests für die Anzeigen auf See: Wann braucht man die Kampfanzeigen? Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inDanger } from '../src/client/hud.js';

const me = (o = {}) => ({ x: 0, y: 0, reload: { port: 0, starboard: 0 }, abilities: { double: { t: 0 } }, protected: false, ...o });
const ship = (team, x, o = {}) => ({ team, x, y: 0, alive: true, ...o });

test('Kampfanzeigen: bei Piraten und Spielern früh, bei Händlern erst nah', () => {
  assert.equal(inDanger(me(), ship('piraten', 1200)), true);
  assert.equal(inDanger(me(), ship('piraten', 1500)), false);
  assert.equal(inDanger(me(), ship('enemy', 1200)), true);
  assert.equal(inDanger(me(), ship('haendler', 800)), false);
  assert.equal(inDanger(me(), ship('haendler', 400)), true);
  assert.equal(inDanger(me(), null), false);
});

test('Kampfanzeigen: Ruhe in der Schutzzone, beim eigenen Geleit und nach dem Sieg', () => {
  assert.equal(inDanger(me({ protected: true }), ship('piraten', 200)), false);
  assert.equal(inDanger(me(), ship('haendler', 100, { mine: true })), false);
  assert.equal(inDanger(me(), ship('piraten', 100, { alive: false })), false);
  assert.equal(inDanger(me(), ship('piraten', 100, { struck: true })), false);
});

test('Kampfanzeigen: Wer schießt, sieht sie immer', () => {
  assert.equal(inDanger(me({ protected: true, reload: { port: 3, starboard: 0 } }), null), true);
  assert.equal(inDanger(me({ abilities: { double: { t: 2 } } }), null), true);
});
