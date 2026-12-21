// Tests der Spieluhr im Browser: Schiffe müssen gleichmäßig fahren, auch wenn
// Bilder und Snapshots unregelmäßig kommen. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Sim from '../src/sim/index.js';
import { createClock, predict } from '../src/client/net.js';

/** Fahrt mit Snapshots (Hz, Verspätung bis `jitter` s) und Bildern (fps) nachstellen. Rückgabe: Tempo je Bild, gezeigt durch echt */
function ride({ fps, hz, jitter }) {
  const server = Sim.createState();
  server.openWorld = true; server.ships = server.ships.slice(0, 1);
  const me = server.ships[0];
  me.sail = me.sailTarget = 1; me.heading = server.wind.from + 2;
  for (let i = 0; i < 900; i++) Sim.step(server, {}, 1 / 60);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const start = server.time, snaps = [];
  for (let i = 1; i <= 10 * 60; i++) {
    Sim.step(server, {}, 1 / 60);
    if (i % (60 / hz) === 0) snaps.push({ at: server.time - start + rnd() * jitter, state: structuredClone(server) });
  }
  const clock = createClock(), ratios = [];
  let state = null, last = null;
  for (let t = 0; t < 10; t += 1 / fps) {
    while (snaps.length && snaps[0].at <= t) { const s = snaps.shift(); state = s.state; clock.sync(state.time, s.at); }
    if (!state) continue;
    predict(state, clock.time(t), Sim.step);
    const s = state.ships[0];
    if (last && t > 2) ratios.push(Math.hypot(s.x - last.x, s.y - last.y) * fps / s.speed);
    last = { x: s.x, y: s.y };
  }
  return ratios;
}

for (const o of [{ fps: 60, hz: 10, jitter: 0.02 }, { fps: 25, hz: 10, jitter: 0.03 }, { fps: 25, hz: 5, jitter: 0.03 }, { fps: 144, hz: 5, jitter: 0.02 }]) {
  test(`Anzeige läuft gleichmäßig: ${o.fps} Bilder, ${o.hz} Snapshots pro Sekunde`, () => {
    const r = ride(o);
    assert.ok(r.length > 100);
    assert.ok(Math.min(...r) > 0.7 && Math.max(...r) < 1.3, `Tempo schwankt zwischen ${Math.min(...r).toFixed(2)} und ${Math.max(...r).toFixed(2)}`);
  });
}

test('Spieluhr: große Abweichung (Server neu, Tab war im Hintergrund) wird sofort übernommen', () => {
  const c = createClock({ lead: 0 });
  c.sync(100, 5); assert.equal(c.time(5), 100);
  c.sync(20, 6); assert.equal(c.time(6), 20);
  c.sync(21.1, 7);
  assert.ok(c.time(7) > 21 && c.time(7) < 21.05, 'kleine Abweichung nur sanft');
});
