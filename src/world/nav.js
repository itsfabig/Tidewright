// =====================================================================
// NAVIGATION für KI-Schiffe und Bots: Kurs zum Ziel finden, um Inseln
// herumfahren, gegen den Wind kreuzen und das Ruder legen.
//
// Reine Logik: arbeitet mit einem Schiff aus dem Sim-State, der Karte
// und dem Wind. Liefert Kommandos im selben Format wie ein Spieler.
// Das Gedächtnis (Kreuzschlag) liegt in `mem`, das der Aufrufer hält.
// =====================================================================

import { CONFIG } from '../sim/config.js';
import { polar } from '../sim/ship.js';
import { isLand, isBlocked, reefAt, reefGap } from './map.js';

const DEG = Math.PI / 180;
const wrap = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const bearingTo = (from, to) => Math.atan2(to.x - from.x, -(to.y - from.y));

/** Kürzester Winkel zum Wind, unter dem ein Rahsegler noch Fahrt macht */
export const MIN_OFF_WIND = 52 * DEG;

/** Ist der Weg in Richtung `heading` auf `dist` Einheiten frei von Land und Riffen? */
export function rayClear(map, x, y, heading, dist, pad = 55) {
  const sx = Math.sin(heading), sy = -Math.cos(heading);
  // Dicht am Riff genügt es, nicht näher heranzukommen. Wer schon drin ist, darf hinaus.
  const near = reefAt(map, x, y, pad), gap = near && reefGap(near, x, y);
  for (let d = 40; d <= dist; d += 40) {
    const px = x + sx * d, py = y + sy * d;
    if (isLand(map, px, py, pad)) return false;
    const reef = reefAt(map, px, py, pad);
    if (reef && (reef !== near || (gap > 0 && reefGap(reef, px, py) < gap - 1))) return false;
  }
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

/**
 * Wie viel von der Höchstfahrt bleibt in Richtung `bearing` übrig (0..1)?
 * Gegen den Wind zählt der Zickzackkurs. Der Wind dreht unterwegs, darum das
 * Mittel mehrerer Richtungen.
 */
export function headway(bearing, wind, skill) {
  const { base, maxShift } = CONFIG.wind, tack = tackAngle(skill);
  const winds = [wind.from, base - maxShift, base - maxShift / 2, base, base + maxShift / 2, base + maxShift];
  return winds.reduce((sum, from) => {
    const off = Math.abs(wrap(bearing - from));
    return sum + (off < tack ? polar(tack) * Math.cos(tack) / Math.cos(off) : polar(off));
  }, 0) / winds.length;
}

/** Fahrt über Grund (Einheiten/s) in Richtung `bearing`, geschätzt für ein volles Schiff */
export const cruiseSpeed = (bearing, wind, skill, speedMul = 1) =>
  CONFIG.ship.maxSpeed * 0.93 * speedMul * 0.85 * headway(bearing, wind, skill) * (0.9 + 0.1 * skill);

// ---------------------------------------------------------------------
// SEEWEG: courseTo weicht nur dem Land aus, das es vor sich sieht. Liegt eine
// ganze Insel zwischen Schiff und Ziel, noch dazu gegen den Wind, dreht es
// davor Kreise. seaRoute legt deshalb Zwischenpunkte um die Inseln herum.
// ---------------------------------------------------------------------

const ROUTE_PAD = 90, ROUTE_NODES = 12, ROUTE_NODES_SMALL = 8;
const nodesOf = new WeakMap();

/** Freies Wasser auf der Strecke a-b? Dicht an den Enden darf Land näher liegen (Häfen). */
function legClear(map, a, b) {
  const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(d / 40);
  const inside = [reefAt(map, a.x, a.y, 20), reefAt(map, b.x, b.y, 20)];       // aus einem Riff heraus geht es immer
  for (let i = 1; i < n; i++) {
    const t = i / n, end = Math.min(t, 1 - t) * d, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, pad = end < 200 ? 20 : ROUTE_PAD;
    if (isLand(map, x, y, pad)) return false;
    const reef = reefAt(map, x, y, pad);
    if (reef && !inside.includes(reef)) return false;
  }
  return true;
}

/** Punkte rund um jede Insel und jedes Riff, zwischen denen freie Fahrt ist (einmal je Karte berechnet) */
function routeNodes(map) {
  if (nodesOf.has(map)) return nodesOf.get(map);
  const nodes = [], edge = map.margin + 120;
  for (const o of [...map.land, ...map.reefs]) {
    const r = o.reach + 160, n = o.port ? ROUTE_NODES : ROUTE_NODES_SMALL;
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * Math.PI, x = o.x + Math.sin(a) * r, y = o.y - Math.cos(a) * r;
      if (x > edge && y > edge && x < map.w - edge && y < map.h - edge && !isBlocked(map, x, y, ROUTE_PAD)) nodes.push({ x, y, links: [] });
    }
  }
  nodes.forEach((a, i) => { for (const b of nodes.slice(i + 1)) if (legClear(map, a, b)) { a.links.push(b); b.links.push(a); } });
  nodesOf.set(map, nodes);
  return nodes;
}

/** Kürzester Weg übers Wasser von `from` nach `to`: Liste von Punkten, der letzte ist `to` */
export function seaRoute(map, from, to) {
  if (legClear(map, from, to)) return [to];
  const nodes = routeNodes(map), cost = new Map(), back = new Map(), open = new Set();
  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const n of nodes) if (legClear(map, from, n)) { cost.set(n, far(from, n)); open.add(n); }
  const toEnd = new Map(nodes.filter(n => legClear(map, n, to)).map(n => [n, far(n, to)]));
  let best = null, bestCost = Infinity;
  while (open.size) {
    let n = null;
    for (const o of open) if (!n || cost.get(o) < cost.get(n)) n = o;
    open.delete(n);
    const c = cost.get(n);
    if (c >= bestCost) break;
    if (toEnd.has(n) && c + toEnd.get(n) < bestCost) { best = n; bestCost = c + toEnd.get(n); }
    for (const m of n.links) {
      const d = c + far(n, m);
      if (d < (cost.get(m) ?? Infinity)) { cost.set(m, d); back.set(m, n); open.add(m); }
    }
  }
  const path = [to];
  for (let n = best; n; n = back.get(n)) path.unshift({ x: n.x, y: n.y });
  return path;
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
