// Tests der reinen Spiellogik in Node.js (ohne Browser).
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as Sim from '../src/sim/index.js';

const STEP = 1 / 60;

/** Lässt zwei KI-Schiffe gegeneinander kämpfen */
function runDuel(seed, seconds) {
  const state = Sim.createState(seed);
  const events = [];
  for (let i = 0; i < seconds / STEP && !state.result; i++) {
    const cmds = {
      player: Sim.think(state, 'player', 'enemy', STEP),
      enemy: Sim.think(state, 'enemy', 'player', STEP),
    };
    events.push(...Sim.step(state, cmds, STEP));
  }
  return { state, events };
}

test('Spiellogik greift nicht auf DOM, Canvas oder Fenster zu', () => {
  const dir = new URL('../src/sim/', import.meta.url);
  const forbidden = /\b(document|window|canvas|getContext|requestAnimationFrame|HTMLElement|navigator|localStorage)\b/;
  for (const f of readdirSync(dir)) {
    const code = readFileSync(new URL(f, dir), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, forbidden, `${f} nutzt Browser-APIs`);
  }
});

test('State ist reines JSON', () => {
  const { state } = runDuel(7, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
});

test('Gleicher Seed und gleiche Eingaben ergeben denselben Verlauf', () => {
  const a = runDuel(42, 60).state, b = runDuel(42, 60).state;
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('Im Eisen ist das Schiff fast still, halber Wind ist schnell', () => {
  assert.ok(Sim.polar(0) < 0.05);
  assert.ok(Sim.polar(Math.PI / 2) > 0.9);
  assert.ok(Sim.polar(Math.PI * 2 / 3) >= Sim.polar(Math.PI));
});

test('Schiff nimmt bei vollen Segeln und halbem Wind Fahrt auf', () => {
  const state = Sim.createState(1);
  const p = Sim.getShip(state, 'player');
  p.heading = state.wind.from + Math.PI / 2;
  for (let i = 0; i < 30 / STEP; i++) Sim.step(state, { player: { rudder: 0, sailSet: 1 } }, STEP);
  assert.ok(p.speed > 8, `Geschwindigkeit ${p.speed}`);
});

test('Schiff reagiert schnell: 85 % der Fahrt in 3 s, halbe Wende in unter 10 s', () => {
  const state = Sim.createState(1);
  const p = Sim.getShip(state, 'player');
  p.heading = state.wind.from + Math.PI / 2;
  p.sail = p.sailTarget = 1;
  for (let i = 0; i < 20 / STEP; i++) Sim.step(state, { player: { rudder: 0, sailSet: 1 } }, STEP);
  const top = p.speed;
  p.speed = 0;
  for (let i = 0; i < 3 / STEP; i++) Sim.step(state, { player: { rudder: 0, sailSet: 1 } }, STEP);
  assert.ok(p.speed > 0.85 * top, `nach 3 s erst ${p.speed.toFixed(1)} von ${top.toFixed(1)}`);
  let turned = 0, prev = p.heading, t = 0;
  while (turned < Math.PI && t < 30) {
    Sim.step(state, { player: { rudder: 1, sailSet: 1 } }, STEP);
    turned += Sim.wrap(p.heading - prev); prev = p.heading; t += STEP;
  }
  assert.ok(t < 10, `Wende um 180° dauert ${t.toFixed(1)} s`);
});

test('Breitseite startet Nachladezeit und erzeugt Kugeln', () => {
  const state = Sim.createState(1);
  const events = Sim.step(state, { player: { fire: 'port' } }, STEP);
  assert.ok(events.some(e => e.type === 'broadside'));
  assert.ok(Sim.getShip(state, 'player').reload.port > 0);
  for (let i = 0; i < 60; i++) Sim.step(state, {}, STEP);
  assert.ok(state.balls.length > 0);
});

test('KI-Duell richtet Schaden an', () => {
  const { state, events } = runDuel(3, 180);
  assert.ok(events.some(e => e.type === 'hit' || e.type === 'rig'), 'keine Treffer in 3 Minuten');
  const damaged = state.ships.some(s => s.structure < s.structureMax || s.sails < s.sailsMax);
  assert.ok(damaged);
});
