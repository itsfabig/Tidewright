// Tests der Inselform für die 3D-Ansicht (ohne Browser).
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP, isLand } from '../src/world/map.js';
import { createIslandShape } from '../src/client/gfx/coast.js';

const shapes = MAP.islands.map(createIslandShape);

test('Sichtbares Land liegt nie dort, wo Schiffe fahren dürfen', () => {
  // Die Simulation hält Schiffsmitten 18 Einheiten von den Kreisen der Karte fern, die
  // Ecken der Kaimauer dürfen deshalb ein kleines Stück überstehen
  for (const s of shapes) for (let y = s.box.y0 - 60; y < s.box.y1 + 60; y += 9) for (let x = s.box.x0 - 60; x < s.box.x1 + 60; x += 9) {
    if (s.coast(x, y) < 0) assert.ok(isLand(MAP, x, y, 9), `${s.isl.id}: Land im Fahrwasser bei ${Math.round(x)}, ${Math.round(y)}`);
  }
});

test('Küste folgt der Karte: nirgends fehlt mehr als ein schmaler Streifen Land', () => {
  for (const s of shapes) for (const b of s.isl.blobs) for (let a = 0; a < 6.28; a += 0.1) {
    const x = b.x + Math.cos(a) * (b.r - 60), y = b.y + Math.sin(a) * (b.r - 60);
    assert.ok(s.coast(x, y) < 0, `${s.isl.id}: Wasser mitten im Land`);
  }
});

test('Hafen: Einfahrt liegt im Wasser, die Stadt auf flachem Boden', () => {
  for (const s of shapes) {
    assert.ok(s.coast(s.isl.port.x, s.isl.port.y) > 40);
    for (const u of [-80, 0, 80]) for (const v of [20, 80, 150]) {
      const p = s.town.toWorld(u, v), h = s.height(p.x, p.y);
      assert.ok(h > 3 && h < 8, `${s.isl.id}: Baugrund ${h.toFixed(1)} hoch`);
    }
  }
});
