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

test('Nachladen: mit gehaltener Feuertaste kommt alle 7 Sekunden eine Breitseite je Seite', () => {
  const state = Sim.createState(), at = [];
  for (let i = 0; i < 60 * 20; i++) {
    if (Sim.step(state, { player: { fire: 'port' } }, 1 / 60).some(e => e.type === 'broadside' && e.ship === 'player')) at.push(state.time);
  }
  assert.equal(at.length, 3);
  for (let i = 1; i < at.length; i++) assert.ok(Math.abs(at[i] - at[i - 1] - 7) < 0.1, `Abstand ${at[i] - at[i - 1]}`);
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

test('KI-Duelle dauern im Mittel 1 bis 3 Minuten und bleiben nicht hängen', () => {
  const times = [];
  for (let k = 0; k < 15; k++) {
    const state = Sim.createState(100 + k * 7919);
    const [a, b] = state.ships;
    a.heading = k; b.heading = k * 2.3;                  // aus verschiedenen Kursen aufeinandertreffen
    while (!state.result && state.time < 400) {
      Sim.step(state, { player: Sim.think(state, 'player', 'enemy', STEP), enemy: Sim.think(state, 'enemy', 'player', STEP) }, STEP);
    }
    times.push(state.time);
  }
  times.sort((x, y) => x - y);
  assert.ok(times[7] > 40 && times[7] < 180, `mittlere Dauer ${times[7].toFixed(0)} s`);
  assert.ok(times.filter(t => t >= 400).length <= 1, `${times.filter(t => t >= 400).length} Duelle ohne Ende`);
});

/** Schiff mit Fahrt bei halbem Wind, Gegner weit weg */
function sailing() {
  const state = Sim.createState(1);
  const [p, e] = state.ships;
  e.x = e.y = 200; p.x = p.y = 2000;
  p.heading = state.wind.from + 115 * Sim.DEG;
  for (let i = 0; i < 20 / STEP; i++) Sim.step(state, { player: { rudder: 0, sailSet: 1 } }, STEP);
  return { state, p };
}

test('Vollzeug macht kurz schneller und muss danach abklingen', () => {
  const { state, p } = sailing(), before = p.speed;
  assert.ok(Sim.sailsFull(p, state.wind));
  assert.ok(Sim.step(state, { player: { ability: 'sprint' } }, STEP).some(e => e.type === 'ability' && e.kind === 'sprint'));
  for (let i = 0; i < 4 / STEP; i++) Sim.step(state, {}, STEP);
  assert.ok(p.speed > before * 1.2, `${before.toFixed(1)} -> ${p.speed.toFixed(1)}`);
  for (let i = 0; i < 5 / STEP; i++) Sim.step(state, {}, STEP);
  assert.equal(p.abilities.sprint.t, 0);
  assert.ok(p.abilities.sprint.cd > 0);
  assert.equal(Sim.step(state, { player: { ability: 'sprint' } }, STEP).filter(e => e.type === 'ability').length, 0);
});

test('Hartruder dreht deutlich weiter als normales Ruder', () => {
  const turn = ability => {
    const { state, p } = sailing(), h = p.heading;
    Sim.step(state, { player: { rudder: 1, ability } }, STEP);
    for (let i = 0; i < 2 / STEP; i++) Sim.step(state, { player: { rudder: 1 } }, STEP);
    return Sim.wrap(p.heading - h);
  };
  assert.ok(turn('turn') > turn(null) * 1.3);
});

test('Doppelladung gilt für genau eine Breitseite und trifft härter', () => {
  const salvo = double => {
    const state = Sim.createState(5);
    const [p, e] = state.ships;
    p.x = p.y = 2000; p.heading = 0; e.x = 2080; e.y = 2000; e.heading = 0;
    p.speed = e.speed = p.sail = p.sailTarget = e.sail = e.sailTarget = 0;
    let dmg = 0;
    if (double) Sim.step(state, { player: { ability: 'double', aimRange: 80 } }, STEP);
    for (let i = 0; i < 2 / STEP; i++) {
      const ev = Sim.step(state, { player: { fire: i === 1 ? 'starboard' : null, aimRange: 80 } }, STEP);
      for (const x of ev) if (x.type === 'hit') dmg += x.dmg;
    }
    return { dmg, p };
  };
  const a = salvo(false), b = salvo(true);
  assert.ok(a.dmg > 0 && b.dmg > a.dmg * 1.3, `${a.dmg.toFixed(0)} -> ${b.dmg.toFixed(0)}`);
  assert.equal(b.p.abilities.double.t, 0);
  assert.ok(b.p.abilities.double.cd > 0);
});

test('Rückmeldung zur Breitseite: Treffer, Fehlschuss zu kurz und zu weit', async () => {
  const { salvoText } = await import('../src/client/feedback.js');
  const base = { guns: 8, hits: 0, bounced: 0, rig: 0, dmg: 0, crew: 0, rake: false, double: false, aim: 200, dist: 210 };
  assert.equal(salvoText({ ...base, hits: 6, dmg: 142.4 }).title, '6 von 8 Kugeln treffen, 142 Schaden');
  assert.match(salvoText({ ...base, dist: 300 }).sub, /Zu kurz/);
  assert.match(salvoText({ ...base, dist: 120 }).sub, /Zu weit/);
  assert.match(salvoText({ ...base, dist: 600, reach: 430 }).sub, /Außer Reichweite/);
  assert.equal(salvoText(base).sub, '');
});

test('Wind in der offenen Welt: hält mehrere Minuten, dreht sanft und bleibt in seinem Bereich', () => {
  /** Reiner Wind ohne Schiffe. Rückgabe: Drehungen je Stunde, Anteil der Zeit, in der er dreht, größter Ausschlag */
  const blow = openWorld => {
    const state = Object.assign(Sim.createState(9), { ships: [], openWorld }), hours = 20, { wind } = state;
    let turns = 0, turning = 0, off = 0;
    for (let i = 0; i < hours * 3600 * 4; i++) {
      const { from, target } = wind;
      Sim.step(state, {}, 1 / 4);
      if (wind.target !== target) turns++;
      if (wind.from !== from) turning++;
      off = Math.max(off, Math.abs(Sim.wrap(wind.from - Sim.CONFIG.wind.base)));
    }
    return { turns: turns / hours, turning: turning / (hours * 3600 * 4), off };
  };
  const sea = blow(true), duel = blow(false);
  assert.ok(sea.turns > 10 && sea.turns < 20, `${sea.turns} Drehungen je Stunde`);
  assert.ok(sea.turning < 0.25, `dreht ${Math.round(sea.turning * 100)} % der Zeit`);
  assert.ok(sea.off > 30 * Sim.DEG && sea.off <= Sim.CONFIG.wind.maxShift + 1e-9);
  assert.ok(duel.turns > 80, 'im Duell wechselt er weiter oft');
});
