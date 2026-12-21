// Tests der Grafik-Qualitätsstufen (ohne Browser).
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, guessLevel, createFrameGovernor } from '../src/client/quality.js';

test('Stufen werden von niedrig nach hoch teurer', () => {
  const [lo, mid, hi] = [LEVELS.niedrig, LEVELS.mittel, LEVELS.hoch];
  assert.ok(lo.maxDpr < mid.maxDpr && mid.maxDpr < hi.maxDpr);
  assert.ok(lo.waves < mid.waves && mid.waves < hi.waves);
  assert.equal(lo.shadows, false);
  assert.equal(hi.shadows, true);
});

test('Gerät schätzen: schwaches Handy niedrig, gutes Handy mittel, PC hoch', () => {
  const media = coarse => () => ({ matches: coarse });
  assert.equal(guessLevel({ deviceMemory: 2, hardwareConcurrency: 4 }, media(true)), 'niedrig');
  assert.equal(guessLevel({ deviceMemory: 8, hardwareConcurrency: 8 }, media(true)), 'mittel');
  assert.equal(guessLevel({ hardwareConcurrency: 8 }, media(false)), 'hoch');
});

test('Automatik: Ruckeln senkt die Auflösung, langes flüssiges Laufen hebt sie wieder', () => {
  const g = createFrameGovernor({ min: 0.75, max: 1.5, start: 1.5 });
  let changed = null;
  for (let i = 0; i < 120 && changed == null; i++) changed = g.sample(1 / 25);
  assert.equal(changed, 1.25);
  for (let i = 0; i < 600; i++) g.sample(1 / 20);
  assert.equal(g.dpr, 0.75, 'nie unter das Minimum');
  for (let i = 0; i < 60 * 40; i++) g.sample(1 / 60);
  assert.equal(g.dpr, 1.5, 'nie über das Maximum');
  assert.equal(g.sample(3), null, 'Tab im Hintergrund zählt nicht');
});
