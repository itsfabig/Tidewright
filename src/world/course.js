// =====================================================================
// KURS FÜR DEN AUTOPILOTEN: Regeln, Prüfung der gewählten Punkte, Seeweg
// und geschätzte Fahrtzeit.
//
// Reine Rechenregeln für Server und Browser: Die Seekarte (chart.js) zeigt
// damit dieselbe Linie, die der Steuermann (server/autopilot.mjs) fährt.
// =====================================================================

import { islandById, isBlocked, inFog } from './map.js';
import { bearingTo, cruiseSpeed, seaRoute, sailTrim } from './nav.js';

export const COURSE_RULES = {
  skill: 0.44,             // Segelkunst des Steuermanns (0..1): braucht etwa 15 bis 20 % länger als ein guter Spieler
  maxPoints: 8,            // so viele Punkte darf eine Fahrt haben, Zielhafen eingeschlossen
  coast: 60,               // so weit muss ein Punkt von Land und Riffen weg sein
  reach: 200,              // ein Punkt unterwegs gilt ab diesem Abstand als erreicht ...
  arrive: 90,              // ... das Ziel auf offener See ab diesem
  // Alarm: ab wann der Steuermann einen Feind meldet
  sightPirate: 900,        // Piraten
  sightHunter: 1400,       // Piraten, die schon Jagd auf dich machen
  sightPlayer: 700,        // andere Spieler außerhalb der Schutzzone
  hitMemory: 30,           // Sekunden, in denen ein Schütze gemeldet bleibt, egal wie weit weg
};
const R = COURSE_RULES;

/**
 * Gewählte Punkte prüfen: [{ x, y } oder { port: Insel-ID }]. Ein Hafen darf nur
 * am Ende stehen, dort ist die Fahrt vorbei. Rückgabe: { points, port } (port: Zielhafen
 * oder null) oder { error }.
 */
export function checkCourse(map, raw) {
  if (!Array.isArray(raw) || !raw.length) return { error: 'Wähle auf der Seekarte ein Ziel.' };
  if (raw.length > R.maxPoints) return { error: `Mehr als ${R.maxPoints} Punkte merkt sich der Steuermann nicht.` };
  const points = [];
  let port = null;
  for (const [i, p] of raw.entries()) {
    if (typeof p?.port === 'string') {
      const isl = islandById(p.port);
      if (!isl) return { error: 'Diesen Hafen gibt es nicht.' };
      if (i < raw.length - 1) return { error: 'Im Hafen endet die Fahrt, danach geht es nicht weiter.' };
      port = isl.id;
      points.push({ x: isl.port.x, y: isl.port.y });
      continue;
    }
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return { error: 'Ungültiger Punkt.' };
    const edge = map.margin + 80;
    if (p.x < edge || p.y < edge || p.x > map.w - edge || p.y > map.h - edge) return { error: 'Zu nah am Kartenrand.' };
    if (isBlocked(map, p.x, p.y, R.coast)) return { error: 'Dort ist Land oder zu flaches Wasser.' };
    if (inFog(map, p.x, p.y)) return { error: 'Im Nebel findet der Steuermann den Weg nicht. Dort musst du selbst steuern.' };
    points.push({ x: Math.round(p.x), y: Math.round(p.y) });
  }
  return { points, port };
}

/** Ganzer Seeweg ab `from` über alle Punkte. Zwischenpunkte um Inseln haben via: true. */
export function planRoute(map, from, points) {
  const path = [];
  let at = from;
  for (const p of points) {
    const leg = seaRoute(map, at, p);
    path.push(...leg.slice(0, -1).map(v => ({ ...v, via: true })), { x: p.x, y: p.y });
    at = p;
  }
  return path;
}

/**
 * Geschätzte Sekunden mit Autopilot. speedMul: Tempo des Schiffs, wenn du selbst
 * steuerst, load: wie voll der Laderaum ist (0..1, siehe updateShip in sim.js),
 * skill: Segelkunst dessen, der steuert (Steuermann oder einfacher Autopilot)
 */
export function courseSeconds(from, path, wind, speedMul = 1, load = 1, skill = R.skill) {
  const pace = speedMul * sailTrim(skill) * (1 - 0.15 * load) / 0.85;       // cruiseSpeed rechnet mit vollem Schiff
  let at = from, t = 0;
  for (const p of path) {
    t += Math.hypot(p.x - at.x, p.y - at.y) / cruiseSpeed(bearingTo(at, p), wind, skill, pace);
    at = p;
  }
  return t;
}
