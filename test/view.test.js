// Tests der Kamera-Ansichten (ohne Browser).
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHASE, glanceFor, chasePose } from '../src/client/view.js';

test('Verfolger-Kamera: Mausmitte schaut voraus, die Ränder zur Breitseite', () => {
  assert.equal(glanceFor(0.1), 0);
  assert.equal(glanceFor(-0.2), 0);
  assert.ok(glanceFor(0.95) > 1.2 && glanceFor(-0.95) < -1.2, 'fast 90 Grad am Rand');
  for (let x = 0; x < 1; x += 0.05) assert.ok(glanceFor(x + 0.05) >= glanceFor(x), 'schwenkt nie zurück');
});

test('Verfolger-Kamera: Horizont bleibt in Grundstellung im Bild, auch beim Blick zur Seite', () => {
  for (const offset of [0, 0.6, Math.PI / 2]) {
    const p = chasePose({ offset, tilt: CHASE.tilt, dist: CHASE.dist });
    assert.ok(p.pitch < CHASE.fov / 2 * Math.PI / 180 * 0.8, 'Horizont mit Abstand zum oberen Rand');
    assert.ok(p.tilt > p.pitch, 'Schiff liegt unterhalb der Bildmitte');
    const t = chasePose({ offset, tilt: CHASE.tilt, dist: CHASE.dist, touch: true });
    assert.ok(t.pitch < CHASE.fov / 2 * Math.PI / 180, 'auch am Handy');
  }
  const a = chasePose({ offset: 0, tilt: CHASE.tilt, dist: CHASE.dist }), b = chasePose({ offset: Math.PI / 2, tilt: CHASE.tilt, dist: CHASE.dist });
  assert.ok(b.tilt > a.tilt && b.dist > a.dist, 'zur Seite höher und weiter weg');
});
