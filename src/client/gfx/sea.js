// =====================================================================
// SEEGANG: Richtung und Form der großen Wellen. Shader und Schiffe rechnen
// mit denselben Werten. Braucht kein Three.js und ist deshalb testbar.
//
// Die Wellen laufen immer in dieselbe Richtung, die mittlere Windrichtung.
// Sie dürfen dem Wind NICHT folgen: Ihr Muster hängt an der Weltposition.
// Dreht man es auch nur um 1 Grad, wandert es 4000 Einheiten vom Ursprung
// entfernt um 70 Einheiten, und das Meer rast, solange der Wind dreht.
// =====================================================================

import { CONFIG } from '../../sim/config.js';

const to = CONFIG.wind.base + Math.PI;
/** Laufrichtung von Wellen und Wolken (Einheitsvektor in Weltkoordinaten) */
export const SEA = { x: Math.sin(to), y: -Math.cos(to) };

// Große Wellen: [Länge, Höhe, Winkel zur Laufrichtung]
const WAVES = [[118, 0.5, 0.1], [74, 0.32, -0.45], [49, 0.2, 0.55], [34, 0.12, -0.15]].map(([len, amp, ang], i) => {
  const k = 2 * Math.PI / len, c = Math.cos(ang), s = Math.sin(ang);
  return { k, amp, speed: Math.sqrt(9.8 * k), phase: i * 2.3, dx: c * SEA.x - s * SEA.y, dy: s * SEA.x + c * SEA.y };
});

const n = x => x.toFixed(5);
export const SEA_GLSL = `const vec2 SEA = vec2(${n(SEA.x)}, ${n(SEA.y)});`;
/** GLSL: Höhe (x) und Neigung (yz) der großen Wellen am Punkt p */
export const SWELL_GLSL = /* glsl */`
  uniform float uTime, uAmp;
  vec3 swell(vec2 p) {
    vec3 r = vec3(0.0); vec2 d; float a;
    ${WAVES.map(w => `d = vec2(${n(w.dx)}, ${n(w.dy)});
    a = dot(d, p) * ${n(w.k)} - ${n(w.speed)} * uTime + ${n(w.phase)};
    r += vec3(sin(a), d * (${n(w.k)} * cos(a))) * ${n(w.amp)};`).join('\n    ')}
    return r * uAmp;
  }`;

/** Dieselben Wellen in JavaScript: { h, sx, sz } für das Schaukeln der Schiffe */
export function swellAt(x, y, time, amp) {
  let h = 0, sx = 0, sz = 0;
  for (const w of WAVES) {
    const a = (w.dx * x + w.dy * y) * w.k - w.speed * time + w.phase, c = Math.cos(a) * w.k * w.amp;
    h += Math.sin(a) * w.amp; sx += w.dx * c; sz += w.dy * c;
  }
  return { h: h * amp, sx: sx * amp, sz: sz * amp };
}
