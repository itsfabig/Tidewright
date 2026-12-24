// =====================================================================
// KI-Gegner (reine Logik). Liefert ein Kommando im selben Format wie die
// Spielereingabe, siehe step() in sim.js. Ihr Gedächtnis (ship.ai) liegt
// im State, damit sie auch auf dem Server oder nach dem Laden weiterläuft.
// =====================================================================

import { CONFIG } from './config.js';
import { DEG, wrap, clamp, getShip, bearing } from './util.js';
import { elevationFor, rangeFor } from './ballistics.js';

/**
 * skill 0..1: Geschick der Mannschaft. Weniger Geschick heißt, sie zögern länger
 * vor dem Schuss, schätzen die Entfernung schlechter und nutzen keine Fähigkeiten (unter 0.5).
 * cunning: erfahrene Kapitäne (starke Piraten). Sie schützen Bug und
 * Heck vor Längsfeuer, bleiben in Fahrt und nutzen Kartätschen und Fähigkeiten gezielt.
 */
export function think(state, shipId, targetId, dt, { skill = 1, cunning = false } = {}) {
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
  // Die Kugeln nehmen die eigene Fahrt mit, also zählt die Bewegung relativ zu uns.
  const aim = {
    x: t.x + (Math.sin(t.heading) * t.speed - Math.sin(me.heading) * me.speed) * tof,
    y: t.y - (Math.cos(t.heading) * t.speed - Math.cos(me.heading) * me.speed) * tof,
  };
  const dist = Math.hypot(aim.x - me.x, aim.y - me.y);
  const brg = bearing(me, aim);
  const rel = wrap(brg - me.heading);
  const range = Math.min(c.maxRange * 0.8, c.maxRange * CONFIG.ammo[me.ammo].range);

  // 1) Seite wählen
  const near = rel > 0 ? 'starboard' : 'port';
  const other = near === 'port' ? 'starboard' : 'port';
  // Laden geht schneller als Wenden: bei der nahen Seite bleiben, außer dort fehlen zu viele Kanonen
  const guns = side => me.guns[side].filter(Boolean).length;
  mem.side = guns(near) * 2 < guns(other) ? other : near;
  const sign = mem.side === 'starboard' ? 1 : -1;

  // 2) Wunschkurs: Ziel querab halten, Abstand je nach Munition
  const ideal = me.ammo === 'grape' ? 90 : me.ammo === 'chain' ? 160 : 190;
  // Erfahrene Kapitäne zeigen in Schussweite nie den Bug, sonst fegt die gegnerische Salve längs durchs Schiff
  const closing = cunning && dist < c.maxRange * 0.85 ? 38 * DEG : 65 * DEG;
  const offset = 90 * DEG - clamp((dist - ideal) / 200, -0.6, 1) * closing;
  let desired = brg - sign * offset;
  // In Reichweite und geladen: Breitseite zum Ziel drehen und feuern
  const loadedRange = c.maxRange * CONFIG.ammo[me.loaded[mem.side]].range * 0.85;
  if (me.reload[mem.side] === 0 && dist < loadedRange && dist > 60) desired = brg - sign * Math.PI / 2;

  // Raking-Chance: liegt das Heck des Ziels zu uns, darauf zuhalten und querab legen
  const fromTarget = wrap(bearing(t, me) - t.heading);
  if (Math.abs(fromTarget) > 145 * DEG && dist < 260) desired = brg - sign * 90 * DEG;

  // Heck in Gefahr: Der Gegner sitzt achtern und nah. Sofort die Breitseite zu ihm drehen, auch ungeladen
  const exposed = cunning && Math.abs(rel) > 125 * DEG && dist < 320;
  if (exposed) desired = brg - sign * 90 * DEG;

  // Festgefahren: geladen und in Reichweite, kommt aber (meist wegen des Winds) nicht zum Schuss.
  // Dann den Kurs ein paar Sekunden brechen: Wer besser dasteht, schließt auf, der andere fällt ab.
  const canShoot = dist < loadedRange && me.reload[mem.side] === 0;
  mem.breakT = Math.max(0, (mem.breakT || 0) - dt);
  mem.stuckT = canShoot && !mem.breakT ? (mem.stuckT || 0) + dt : 0;
  if (mem.stuckT > 20) mem.breakT = 7;
  if (mem.breakT > 0) {
    const tack = wrap(me.heading - state.wind.from) >= 0 ? 1 : -1;
    const upwind = Math.abs(wrap(brg - state.wind.from)) < 60 * DEG;
    desired = me.structure >= t.structure && dist > 90 && !upwind ? brg : state.wind.from + tack * 115 * DEG;
  }

  // 3) Mindestwinkel zum Wind (kreuzen)
  const minOff = 50 * DEG;
  const off = wrap(desired - state.wind.from);
  if (Math.abs(off) < minOff) {
    const cur = wrap(me.heading - state.wind.from);
    const tack = Math.abs(off) < 10 * DEG ? (cur >= 0 ? 1 : -1) : Math.sign(off);
    desired = state.wind.from + tack * minOff;
  }

  // Im Eisen (Bug im Wind, keine Fahrt): auf einem Bug hinausdrehen und dabei bleiben, sonst pendelt das Ruder und das Schiff liegt minutenlang fest
  const bow = wrap(me.heading - state.wind.from);
  if (mem.irons && Math.abs(bow) > 48 * DEG) mem.irons = 0;
  if (!mem.irons && Math.abs(bow) < 38 * DEG && me.speed < 1.5) mem.irons = Math.sign(wrap(desired - state.wind.from)) || 1;
  if (mem.irons) desired = state.wind.from + mem.irons * 65 * DEG;

  // 4) Ruder: PD-Regler
  const err = wrap(desired - me.heading);
  // Wie schnell wandert das Ziel aus? Dämpfen nur gegen diese Drehung, sonst hinkt die
  // Breitseite einem kreisenden Gegner ewig hinterher und kommt nie zum Schuss
  const drift = mem.brg == null ? 0 : wrap(brg - mem.brg) / dt;
  mem.brg = brg;
  mem.drift = (mem.drift || 0) + (clamp(drift, -0.5, 0.5) - (mem.drift || 0)) * Math.min(1, 3 * dt);
  const rudder = clamp(err * 2.2 - (me.angVel - mem.drift) * 4, -1, 1);

  // 5) Segel
  const absRel = Math.abs(rel);
  let sailSet = 1;
  if (dist < range * 1.2 && absRel > 105 * DEG) sailSet = absRel > 135 * DEG ? 0 : 0.5;
  // Ohne Fahrt dreht das Schiff kaum: nie treiben lassen
  if (dist < 70 || exposed || mem.breakT > 0 || me.speed < 5) sailSet = 1;

  // 6) Munition: Kartätsche auf kurze Distanz, Kette gegen intakte Takelage
  let ammo = null;
  if (mem.ammoT === 0) {
    const tSails = t.sails / t.sailsMax;
    let want = 'round';
    if (d0 < 120 && t.crew > t.crewMax * 0.25) want = 'grape';
    else if (d0 < 260 && tSails > 0.55 && me.structure > me.structureMax * 0.5 && (state.time % 90) < 30) want = 'chain';
    if (cunning) want = cunningAmmo(t, d0, fromTarget > 0 ? 'starboard' : 'port');
    if (want !== me.ammo) { ammo = want; mem.ammoT = 18; }
  }

  // 7) Reparaturen
  let repair = null;
  if (me.leaks >= 2 || me.water > 35 || me.fire > 0 || me.structure < me.structureMax * 0.45) repair = 'hull';
  else if (me.sails < me.sailsMax * 0.4) repair = 'rig';

  // 8) Feuern, wenn das Ziel eine Weile in der Schussachse liegt
  let fire = null, aiming = false, aimSign = sign;
  for (const side of ['port', 'starboard']) {
    const sg = side === 'starboard' ? 1 : -1;
    const aimErr = Math.abs(wrap(rel - sg * Math.PI / 2));
    const tol = clamp(Math.atan2(c.length * 0.25, dist) + 1.5 * DEG, 3 * DEG, 20 * DEG);
    const inRange = dist < c.maxRange * CONFIG.ammo[me.loaded[side]].range * 0.9;
    if (me.reload[side] === 0 && !me.salvo && inRange && aimErr < tol) {
      aiming = true; aimSign = sg;
      if (mem.aimT > 0.2 + (1 - skill) * 1.2) { fire = side; break; }
    }
  }
  mem.aimT = aiming ? mem.aimT + dt : 0;
  if (fire) mem.aimT = 0;

  // Visier: Entfernung einstellen und die Krängung der gewählten Seite ausgleichen
  const h0 = c.gunHeight;
  const comp = elevationFor(dist, v, h0) - me.heel * c.heelAim * aimSign;
  const misjudge = 1 + (1 - skill) * 0.3 * Math.sin(state.time * 0.9 + me.x * 0.01);
  const aimRange = rangeFor(clamp(comp, c.elevMin, c.elevMax), v, h0) * misjudge;

  // Fähigkeiten: Hartruder, wenn die Breitseite weit weg vom Ziel zeigt, Doppelladung kurz vor dem Schuss auf kurze Distanz
  let ability = null;
  if (skill < 0.5) ability = null;
  else if (dist < 260 && Math.abs(err) > 70 * DEG && me.speed > 6) ability = 'turn';
  else if (cunning && exposed && me.speed > 5) ability = 'turn';
  else if (aiming && dist < (cunning ? 230 : 170)) ability = 'double';
  else if (cunning && dist > 330 && absRel < 60 * DEG) ability = 'sprint';

  return { rudder, sailSet, fire, aimRange, ammo, repair, ability, course: desired };
}

/** Munition erfahrener Kapitäne: nah auf die Mannschaft, sobald die Bordwand offen ist, sonst auf den Rumpf */
function cunningAmmo(t, dist, side) {
  return dist < 130 && t.armor[side].hp < t.armor[side].max * 0.4 && t.crew > t.crewMax * 0.25 && t.structure > t.structureMax * 0.35 ? 'grape' : 'round';
}
