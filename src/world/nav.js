// =====================================================================
// NAVIGATION für KI-Schiffe und Bots: Kurs zum Ziel finden, um Inseln
// herumfahren, gegen den Wind kreuzen und das Ruder legen.
//
// Reine Logik: arbeitet mit einem Schiff aus dem Sim-State, der Karte
// und dem Wind. Liefert Kommandos im selben Format wie ein Spieler.
// Das Gedächtnis (Kreuzschlag) liegt in `mem`, das der Aufrufer hält.
// =====================================================================

import { isLand } from './map.js';

const DEG = Math.PI / 180;
const wrap = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const bearingTo = (from, to) => Math.atan2(to.x - from.x, -(to.y - from.y));

/** Kürzester Winkel zum Wind, unter dem ein Rahsegler noch Fahrt macht */
export const MIN_OFF_WIND = 52 * DEG;

/** Ist der Weg in Richtung `heading` auf `dist` Einheiten frei von Land? */
export function rayClear(map, x, y, heading, dist, pad = 55) {
  const sx = Math.sin(heading), sy = -Math.cos(heading);
  for (let d = 40; d <= dist; d += 40) if (isLand(map, x + sx * d, y + sy * d, pad)) return false;
  // Am Kartenrand ist auch Schluss
  const ex = x + sx * dist, ey = y + sy * dist;
  return ex > map.margin + 60 && ex < map.w - map.margin - 60 && ey > map.margin + 60 && ey < map.h - map.margin - 60;
}

/**
 * Wunschkurs Richtung `target` ({x, y}): kreuzt gegen den Wind und weicht
 * Land aus. mem: Objekt für das Gedächtnis (Kreuzschlag), z. B. ship.ai.
 * offWind: so hoch am Wind wird gekreuzt. Rückgabe: Kurs in Radiant.
 */
export function courseTo(map, ship, target, wind, mem = {}, { offWind = MIN_OFF_WIND } = {}) {
  const dist = Math.hypot(target.x - ship.x, target.y - ship.y);
  const brg = bearingTo(ship, target);
  // Nicht über das Ziel hinaus nach Land suchen (Häfen liegen dicht an der Küste)
  const look = Math.min(clamp(dist, 120, 520), Math.max(40, dist - 20));

  // 1) Gegen den Wind: auf dem besseren Bug kreuzen (mit Trägheit gegen ständiges Wenden)
  let want = brg;
  const off = wrap(brg - wind.from);
  if (Math.abs(off) < offWind) {
    const h = s => wind.from + s * offWind;
    const score = s => Math.cos(h(s) - brg) + (rayClear(map, ship.x, ship.y, h(s), look) ? 0 : -2);
    let tack = mem.tack || (off >= 0 ? 1 : -1);
    if (score(-tack) > score(tack) + 0.25) tack = -tack;
    mem.tack = tack;
    want = h(tack);
  } else mem.tack = 0;

  // 2) Land voraus? Nächsten freien Kurs suchen, abwechselnd links und rechts
  if (rayClear(map, ship.x, ship.y, want, look)) return want;
  const side = mem.avoid || 1;
  for (let a = 15; a <= 165; a += 15) {
    for (const s of [side, -side]) {
      const h = want + s * a * DEG;
      if (Math.abs(wrap(h - wind.from)) < MIN_OFF_WIND - 4 * DEG) continue;
      if (rayClear(map, ship.x, ship.y, h, look)) { mem.avoid = s; return h; }
    }
  }
  return want + Math.PI / 2;
}

/** Segelkunst (0..1): Winkel zum Wind beim Kreuzen. Am besten kommt man mit 60 Grad voran. */
export const tackAngle = skill => (60 + 14 * (1 - skill)) * DEG;
/** Segelkunst (0..1): So gut stehen die Segel (Anteil am möglichen Tempo) */
export const sailTrim = skill => 0.84 + 0.16 * skill;

/**
 * Kurs eines Kapitäns mit Segelkunst `skill` (0..1). Gute Kapitäne kreuzen im
 * besten Winkel und meiden den langsamen Kurs platt vor dem Wind. Schlechte
 * kreuzen zu flach und pendeln um den Kurs, das kostet Weg.
 */
export function sailorCourse(map, ship, target, wind, skill, time, mem = {}) {
  const dist = Math.hypot(target.x - ship.x, target.y - ship.y);
  if (dist < 450) return courseTo(map, ship, target, wind, mem);     // Hafen ansteuern kann jeder
  let brg = bearingTo(ship, target);
  const off = wrap(brg - wind.from);
  if (skill >= 0.7 && Math.abs(off) > 160 * DEG) {
    mem.gybe ||= off >= 0 ? 1 : -1;
    brg = wind.from + mem.gybe * 152 * DEG;
  } else mem.gybe = 0;
  brg += (1 - skill) * 28 * DEG * Math.sin(time / 14 + (mem.phase ??= ship.x));
  const look = Math.min(dist, 700);
  const aim = { x: ship.x + Math.sin(brg) * look, y: ship.y - Math.cos(brg) * look };
  return courseTo(map, ship, aim, wind, mem, { offWind: tackAngle(skill) });
}

/** Ruder für einen Wunschkurs (PD-Regler wie in src/sim/ai.js) */
export function helm(ship, desired) {
  const err = wrap(desired - ship.heading);
  return clamp(err * 2.2 - ship.angVel * 4, -1, 1);
}

/**
 * Komplettes Kommando, um zu einem Punkt zu segeln. Kurz vor dem Ziel
 * werden die Segel gerefft, damit das Schiff nicht vorbeischießt.
 */
export function sailTo(map, ship, target, wind, mem = {}, { arrive = 0 } = {}) {
  const course = courseTo(map, ship, target, wind, mem);
  const dist = Math.hypot(target.x - ship.x, target.y - ship.y);
  const sailSet = arrive && dist < arrive ? 0.5 : 1;
  return { rudder: helm(ship, course), sailSet };
}

/** Kurs weg von einer Gefahr, möglichst mit gutem Wind und ohne Land */
export function fleeCourse(map, ship, threat, wind, refuge = null) {
  const away = bearingTo(threat, ship);
  let best = away, bestScore = -Infinity;
  for (let a = -90; a <= 90; a += 15) {
    const h = away + a * DEG;
    const offWind = Math.abs(wrap(h - wind.from));
    if (offWind < MIN_OFF_WIND + 10 * DEG) continue;
    let score = Math.cos(a * DEG) + (offWind > 90 * DEG && offWind < 150 * DEG ? 0.4 : 0);
    if (refuge) score += 0.8 * Math.cos(wrap(h - bearingTo(ship, refuge)));
    if (!rayClear(map, ship.x, ship.y, h, 400)) score -= 3;
    if (score > bestScore) { bestScore = score; best = h; }
  }
  return best;
}
