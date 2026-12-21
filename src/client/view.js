// =====================================================================
// KAMERA-ANSICHTEN: „hinten“ (Verfolger: hinter dem Schiff, Horizont im
// Bild) und „oben“ (schräge Draufsicht). Reine Rechnung ohne Three.js.
//
// Verfolger-Kamera: Sie dreht mit dem Schiff mit. Zum Zielen schwenkt sie
// mit der Maus zur Seite: Zeiger nach rechts = Blick nach Steuerbord. Beim
// Blick zur Seite steigt sie etwas, damit sich Entfernungen gut ablesen
// und mit der Maus einstellen lassen.
// =====================================================================

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const VIEWS = { hinten: 'Hinter dem Schiff', oben: 'Von oben' };
const KEY = 'tidewright.kamera';

export function savedView() {
  try { const v = localStorage.getItem(KEY); if (v in VIEWS) return v; } catch { /* privater Modus */ }
  return 'hinten';
}
export function saveView(view) {
  try { localStorage.setItem(KEY, view); } catch { /* egal */ }
}

export const CHASE = {
  dist: 135, minDist: 75, maxDist: 420,
  tilt: 19 * DEG, minTilt: 7 * DEG, maxTilt: 60 * DEG,
  fov: 50,
  pivot: 9,                     // Höhe des Punkts am Schiff, um den sich die Kamera dreht
  pitch: 0.6,                   // Anteil der Neigung, um den der Blick nach unten geht: klein = Horizont im Bild
  sideTilt: 10 * DEG, sideDist: 0.3,
  glance: 78 * DEG, dead: 0.22, // Schwenk am Bildrand und ruhige Zone in der Bildmitte
};

/** Schwenk zur Zeigerposition nx (-1 links, 1 rechts): in der Mitte 0, am Rand volle Breitseite */
export function glanceFor(nx) {
  const t = clamp((Math.abs(nx) - CHASE.dead) / (0.85 - CHASE.dead), 0, 1);
  return t === 0 ? 0 : Math.sign(nx) * t * t * (3 - 2 * t) * CHASE.glance;
}

/**
 * Blick der Verfolger-Kamera. touch: Am Handy liegen unten Bedienelemente, darum sitzt das
 * Schiff dort höher im Bild (hochkant noch mehr). offset: Drehung gegenüber dem Bug (positiv = Steuerbord).
 * Rückgabe: tilt = Höhenwinkel über dem Schiff, dist = Abstand, pitch = Blick nach unten
 */
export function chasePose({ offset, tilt, dist, touch = false, portrait = false }) {
  const side = Math.abs(Math.sin(offset));
  const t = Math.min(CHASE.maxTilt, tilt + CHASE.sideTilt * side) - (touch ? 5 * DEG : 0);
  const pitch = touch ? t * 0.8 + (portrait ? 6 * DEG : 0) : t * CHASE.pitch;
  return { tilt: t, dist: dist * (1 + CHASE.sideDist * side), pitch };
}
