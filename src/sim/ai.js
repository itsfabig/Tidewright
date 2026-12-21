// =====================================================================
// KI-Gegner (reine Logik). Liefert ein Kommando im selben Format wie die
// Spielereingabe, siehe step() in sim.js. Ihr Gedächtnis (ship.ai) liegt
// im State, damit sie auch auf dem Server oder nach dem Laden weiterläuft.
// =====================================================================

import { CONFIG } from './config.js';
import { DEG, wrap, clamp, getShip, bearing } from './util.js';
import { elevationFor, rangeFor } from './ballistics.js';

export function think(state, shipId, targetId, dt) {
  const me = getShip(state, shipId), t = getShip(state, targetId);
  if (!me || !me.alive) return null;
  if (!t || !t.alive) return { rudder: 0, sailSet: 0.5, fire: null };
  const c = CONFIG.ship;
  const mem = me.ai || (me.ai = { side: 'starboard', aimT: 0, ammoT: 0 });
  mem.ammoT = Math.max(0, (mem.ammoT || 0) - dt);

  // Vorhalt: wohin bewegt sich das Ziel, bis unsere Kugeln ankommen?
  const v = c.muzzleSpeed * Math.sqrt(CONFIG.ammo[me.ammo].range);
  const d0 = Math.hypot(t.x - me.x, t.y - me.y);
  const tof = d0 / v;
  const aim = { x: t.x + Math.sin(t.heading) * t.speed * tof, y: t.y - Math.cos(t.heading) * t.speed * tof };
  const dist = Math.hypot(aim.x - me.x, aim.y - me.y);
  const brg = bearing(me, aim);
  const rel = wrap(brg - me.heading);
  const range = Math.min(c.maxRange * 0.8, c.maxRange * CONFIG.ammo[me.ammo].range);

  // 1) Seite wählen
  const near = rel > 0 ? 'starboard' : 'port';
  const other = near === 'port' ? 'starboard' : 'port';
  mem.side = (me.reload[near] > c.reload * 0.35 && me.reload[other] === 0) ? other : near;
  const sign = mem.side === 'starboard' ? 1 : -1;

  // 2) Wunschkurs: Ziel querab halten, Abstand je nach Munition
  const ideal = me.ammo === 'grape' ? 90 : me.ammo === 'chain' ? 160 : 190;
  const offset = 90 * DEG - clamp((dist - ideal) / 200, -0.6, 1) * 65 * DEG;
  let desired = brg - sign * offset;
  // In Reichweite und geladen: Breitseite zum Ziel drehen und feuern
  const loadedRange = c.maxRange * CONFIG.ammo[me.loaded[mem.side]].range * 0.85;
  if (me.reload[mem.side] === 0 && dist < loadedRange && dist > 60) desired = brg - sign * Math.PI / 2;

  // Raking-Chance: liegt das Heck des Ziels zu uns, darauf zuhalten und querab legen
  const fromTarget = wrap(bearing(t, me) - t.heading);
  if (Math.abs(fromTarget) > 145 * DEG && dist < 260) desired = brg - sign * 90 * DEG;

  // 3) Mindestwinkel zum Wind (kreuzen)
  const minOff = 50 * DEG;
  const off = wrap(desired - state.wind.from);
  if (Math.abs(off) < minOff) {
    const cur = wrap(me.heading - state.wind.from);
    const tack = Math.abs(off) < 10 * DEG ? (cur >= 0 ? 1 : -1) : Math.sign(off);
    desired = state.wind.from + tack * minOff;
  }

  // 4) Ruder: PD-Regler
  const err = wrap(desired - me.heading);
  const rudder = clamp(err * 2.2 - me.angVel * 4, -1, 1);

  // 5) Segel
  const absRel = Math.abs(rel);
  let sailSet = 1;
  if (dist < range * 1.2 && absRel > 105 * DEG) sailSet = absRel > 135 * DEG ? 0 : 0.5;
  if (dist < 70) sailSet = 1;

  // 6) Munition: Kartätsche auf kurze Distanz, Kette gegen intakte Takelage
  let ammo = null;
  if (mem.ammoT === 0) {
    const tSails = t.sails / t.sailsMax;
    let want = 'round';
    if (d0 < 120 && t.crew > t.crewMax * 0.25) want = 'grape';
    else if (d0 < 260 && tSails > 0.55 && me.structure > me.structureMax * 0.5 && (state.time % 90) < 30) want = 'chain';
    if (want !== me.ammo) { ammo = want; mem.ammoT = 18; }
  }

  // 7) Reparaturen
  let repair = null;
  if (me.leaks >= 2 || me.water > 35 || me.fire > 0 || me.structure < me.structureMax * 0.45) repair = 'hull';
  else if (me.sails < me.sailsMax * 0.4) repair = 'rig';

  // 8) Feuern, wenn das Ziel eine Weile in der Schussachse liegt
  let fire = null, aiming = false;
  for (const side of ['port', 'starboard']) {
    const sg = side === 'starboard' ? 1 : -1;
    const aimErr = Math.abs(wrap(rel - sg * Math.PI / 2));
    const tol = clamp(Math.atan2(c.length * 0.25, dist) + 1.5 * DEG, 3 * DEG, 20 * DEG);
    const inRange = dist < c.maxRange * CONFIG.ammo[me.loaded[side]].range * 0.9;
    if (me.reload[side] === 0 && !me.salvo && inRange && aimErr < tol) {
      aiming = true;
      if (mem.aimT > 0.2) { fire = side; break; }
    }
  }
  mem.aimT = aiming ? mem.aimT + dt : 0;
  if (fire) mem.aimT = 0;

  // Visier: Entfernung einstellen und die Krängung der gewählten Seite ausgleichen
  const h0 = c.gunHeight;
  const comp = elevationFor(dist, v, h0) - me.heel * c.heelAim * sign;
  const aimRange = rangeFor(clamp(comp, c.elevMin, c.elevMax), v, h0);

  return { rudder, sailSet, fire, aimRange, ammo, repair };
}
