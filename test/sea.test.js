// Tests des Seegangs für die 3D-Ansicht (ohne Browser).
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAP } from '../src/world/map.js';
import { swellAt } from '../src/client/gfx/sea.js';

test('Wellen heben sich überall auf der Karte gleich ruhig', () => {
  // Summe aus Höhe mal Kreisfrequenz aller vier Wellen: schneller darf sich die Fläche nie heben
  const max = 1.2, dt = 1 / 60;
  for (const [x, y] of [[0, 0], [MAP.w / 2, MAP.h / 2], [MAP.w, MAP.h]]) for (let t = 0; t < 120; t += dt) {
    const v = Math.abs(swellAt(x, y, t + dt, 1).h - swellAt(x, y, t, 1).h) / dt;
    assert.ok(v < max, `Hebung ${v.toFixed(2)} bei ${x}, ${y}`);
  }
});

test('Das Muster des Meeres hängt nicht am drehenden Wind', () => {
  // Ein Muster, das sich mit dem Wind dreht, rast fern vom Kartenursprung über das Wasser
  for (const f of ['water', 'sea']) {
    const src = readFileSync(new URL(`../src/client/gfx/${f}.js`, import.meta.url), 'utf8');
    assert.ok(!/uWind|wind\.(x|y|from)\b/.test(src), `${f}.js benutzt den aktuellen Wind`);
  }
});
