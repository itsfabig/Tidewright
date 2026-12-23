// Tests der Inselform für die 3D-Ansicht (ohne Browser).
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP, isLand } from '../src/world/map.js';
import { createIslandShape } from '../src/client/gfx/coast.js';

const shapes = MAP.land.map(l => createIslandShape(l, MAP.islands.filter(i => i.land === l.id)));
const STEP = 13;

test('Sichtbares Land liegt nie dort, wo Schiffe fahren dürfen', () => {
  // Die Simulation hält Schiffsmitten 18 Einheiten von den Kreisen der Karte fern, die
  // Ecken der Kaimauer dürfen deshalb ein kleines Stück überstehen
  for (const s of shapes) for (let y = s.box.y0 - 60; y < s.box.y1 + 60; y += STEP) for (let x = s.box.x0 - 60; x < s.box.x1 + 60; x += STEP) {
    if (s.coast(x, y) < 0) assert.ok(isLand(MAP, x, y, 9), `${s.land.id}: Land im Fahrwasser bei ${Math.round(x)}, ${Math.round(y)}`);
  }
});

test('Küste folgt der Karte: nirgends fehlt mehr als ein schmaler Streifen Land', () => {
  for (const s of shapes) for (const b of s.land.blobs.filter(o => !o.quay)) for (let a = 0; a < 6.28; a += 0.1) {
    const x = b.x + Math.cos(a) * (b.r - 60), y = b.y + Math.sin(a) * (b.r - 60);
    assert.ok(s.coast(x, y) < 0, `${s.land.id}: Wasser mitten im Land`);
  }
});

test('Hafen: Einfahrt liegt im Wasser, die Stadt auf flachem Boden', () => {
  assert.equal(shapes.flatMap(s => s.towns).length, MAP.islands.length);
  for (const s of shapes) for (const town of s.towns) {
    const isl = MAP.islands.find(i => i.id === town.isl.id);
    assert.ok(s.coast(isl.port.x, isl.port.y) > 40, isl.id);
    for (const u of [-80, 0, 80]) for (const v of [20, 80, 150]) {
      const p = town.toWorld(u, v), h = s.height(p.x, p.y);
      assert.ok(h > 3 && h < 8, `${isl.id}: Baugrund ${h.toFixed(1)} hoch`);
    }
  }
});

test('Große Inseln sind hoch genug, dass man nicht über sie hinwegsieht', () => {
  for (const s of shapes.filter(o => o.towns.length)) {
    let top = 0;
    for (let y = s.box.y0; y < s.box.y1; y += 40) for (let x = s.box.x0; x < s.box.x1; x += 40) top = Math.max(top, s.height(x, y));
    assert.ok(top > 60, `${s.land.id}: höchster Punkt ${top.toFixed(0)}`);
  }
});
