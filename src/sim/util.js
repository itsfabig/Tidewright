// =====================================================================
// Mathematische Hilfsfunktionen und deterministischer Zufall.
// Reine Funktionen ohne DOM-, Canvas- oder Fensterzugriff.
//
// Koordinatensystem der gesamten Simulation:
//   x nach rechts (Osten), y nach unten (Süden), Einheit ~ 1 Meter.
//   Kurswinkel (heading) in Radiant: 0 = Norden, im Uhrzeigersinn.
//   Vorwärtsvektor = (sin h, -cos h), Steuerbord = (cos h, sin h).
//   wind.from = Richtung, AUS der der Wind weht (wie in der Seefahrt).
// =====================================================================

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Winkel auf den Bereich -PI..PI normieren */
export const wrap = a => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };

/** Winkel auf den Bereich 0..2PI normieren */
export const wrapPos = a => ((a % TAU) + TAU) % TAU;

/**
 * Deterministischer Zufall (mulberry32). Der Seed liegt im State (state.rng),
 * damit Server und Browser bei gleichen Eingaben exakt gleich rechnen.
 */
export function rand(state) {
  state.rng = (state.rng + 0x6D2B79F5) | 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Zufallswert im Intervall [a, b] */
export const between = (state, [a, b]) => a + (b - a) * rand(state);

/** Zufallswert im Intervall [-1, 1] */
export const jitter = state => rand(state) * 2 - 1;

/** Peilung von Punkt a zu Punkt b (0 = Norden, im Uhrzeigersinn) */
export const bearing = (a, b) => Math.atan2(b.x - a.x, -(b.y - a.y));

/** +1 für Steuerbord, -1 für Backbord */
export const sideSign = side => (side === 'starboard' ? 1 : -1);

export const getShip = (state, id) => state.ships.find(s => s.id === id);
