// =====================================================================
// AUTOPILOT: der Steuermann auf dem Schiff eines Spielers.
//
// Er fährt genau eine Fahrt über die gewählten Punkte, umfährt Inseln und
// segelt dabei etwas schlechter als ein guter Spieler (src/world/course.js).
// Er weicht Feinden nicht aus und schießt nicht, sondern schlägt nur Alarm.
// Sobald der Spieler selbst steuert, Segel setzt oder feuert, gibt er ab.
//
// Ein angestellter Steuermann (mate, siehe mateOf in src/crew/crew.js) segelt
// besser, sieht Feinde früher und weicht ihnen mit dem passenden Perk aus.
//
// Kennt nur Schiff, Karte und Wind. Wer ihn wann ein- und ausschaltet,
// entscheidet world.mjs.
// =====================================================================

import { inFog, nearestPort } from '../src/world/map.js';
import { sailorCourse, helm, sailTrim } from '../src/world/nav.js';
import { COURSE_RULES as R, checkCourse, planRoute } from '../src/world/course.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Neuer Kurs für Schiff s. mate: { skill, sight, speed, avoid } oder null (einfacher Autopilot). Rückgabe: Autopilot oder { error } */
export function setCourse(map, s, raw, mate = null) {
  const c = checkCourse(map, raw);
  if (c.error) return c;
  if (inFog(map, s.x, s.y)) return { error: 'Im Nebel fehlt die Orientierung. Hier musst du selbst steuern.' };
  return { port: c.port, path: planRoute(map, s, c.points), mem: {}, courseT: 0, course: s.heading, scanT: 0, alarm: null,
    skill: mate?.skill ?? R.skill, sight: mate?.sight ?? 1, avoid: !!mate?.avoid, mate: mate && { name: mate.name, skill: mate.skill, speed: mate.speed }, trim: sailTrim(mate?.skill ?? R.skill) * (1 + (mate?.speed ?? 0)) };
}

/** Feind in Sicht? Rückgabe: Schiff oder null */
export function findEnemy(state, s, known = null, sight = 1) {
  if (s.protected) return null;
  let best = null, bd = Infinity;
  for (const o of state.ships) {
    if (!o.alive || o.id === s.id || o.team === s.team || o.protected) continue;
    const d = dist(o, s);
    const range = s.lastHitBy === o.id && state.time - s.lastHitAt < R.hitMemory ? Infinity
      : o.kind === 'pirate' ? (o.hunting === s.id ? R.sightHunter : R.sightPirate)
      : o.kind === 'player' ? R.sightPlayer : 0;
    // Ein gemeldeter Feind bleibt etwas länger gemeldet, sonst flackert der Alarm an der Grenze
    if (d < range * sight * (o.id === known ? 1.2 : 1) && d < bd) { best = o; bd = d; }
  }
  return best;
}

/**
 * Kommando für diesen Takt: { cmd, done }. done: 'ziel' (Punkt auf See erreicht),
 * 'nebel' (ab hier muss der Spieler steuern) oder null. dodge: Er weicht gerade in diesen Hafen aus.
 */
export function steer(pilot, map, state, s, dt) {
  let dodge = null;
  if ((pilot.scanT -= dt) <= 0) {
    pilot.scanT = 0.5;
    const enemy = findEnemy(state, s, pilot.alarm, pilot.sight);
    pilot.alarm = enemy?.id ?? null;
    // Ausweichen: in den nächsten Hafen, wenn das Ziel nicht ohnehin näher ist
    if (enemy && pilot.avoid && !pilot.dodged) {
      const isl = nearestPort(map, s.x, s.y).island;
      pilot.dodged = true;
      if (isl.id !== pilot.port && dist(s, isl.port) < dist(s, pilot.path.at(-1))) {
        const c = checkCourse(map, [{ port: isl.id }]);
        Object.assign(pilot, { port: c.port, path: planRoute(map, s, c.points), mem: {}, courseT: 0 });
        dodge = isl.id;
      }
    }
  }
  if ((pilot.courseT -= dt) <= 0) {
    pilot.courseT = 0.25;
    if (inFog(map, s.x, s.y)) return { cmd: { rudder: 0 }, done: 'nebel' };
    while (pilot.path.length > 1 && dist(s, pilot.path[0]) < R.reach) { pilot.path.shift(); pilot.mem = {}; }
    const next = pilot.path[0];
    // In einen Hafen läuft die Welt selbst ein, dort endet die Fahrt
    if (!pilot.port && pilot.path.length === 1 && dist(s, next) < R.arrive) return { cmd: { rudder: 0, sailSet: 0 }, done: 'ziel' };
    pilot.course = sailorCourse(map, s, next, state.wind, pilot.skill, state.time, pilot.mem);
  }
  return { cmd: { rudder: helm(s, pilot.course), sailSet: 1 }, done: null, dodge };
}
