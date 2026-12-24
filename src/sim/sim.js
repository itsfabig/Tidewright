// =====================================================================
// Simulationskern: Welt erzeugen und um einen festen Zeitschritt
// vorrücken.
//
//   events = step(state, commands, dt)
//
// `state` ist reines JSON (Zahlen, Strings, Arrays, Objekte) und kann
// gespeichert, über das Netzwerk geschickt oder von einem beliebigen
// Renderer (2D-Canvas, später Three.js) dargestellt werden. Die Logik
// hat keinen Zugriff auf DOM, Canvas oder Fenster und läuft daher auch
// in Node.js (späterer Weltserver, Tests).
// =====================================================================

import { CONFIG } from './config.js';
import { DEG, clamp, wrap, wrapPos, rand, jitter } from './util.js';
import { createShip, formOf, handlingOf, updateAggregates, rigFactor, crewFactor, polar, checkDefeat } from './ship.js';
import { elevationFor, ammoSpeed } from './ballistics.js';
import { switchAmmo, tryFire, updateSalvo, updateBalls } from './combat.js';
import { MAPS, reefAt } from '../world/map.js';
import { REEF } from '../config/entdeckungen.js';
import { weatherAt, isRowing, rowSpeed, rowWind, CALM_RULES, JURY_RIG } from '../world/weather.js';

/** Karte der offenen Welt (state.map) oder null im Gefecht */
const mapOf = state => (state.map ? MAPS[state.map] ?? null : null);

/** Version des State-Formats; erhöhen, wenn sich die Struktur ändert */
export const STATE_VERSION = 10;

/** Standardbesetzung im Einzelspieler: Spielerfregatte gegen eine KI-Fregatte */
const DEFAULT_CREWS = [
  { id: 'player', team: 'player', name: 'Deine Fregatte' },
  { id: 'enemy', team: 'enemy', name: 'Feindliche Fregatte' },
];

/**
 * Neue Gefechtssituation mit zwei Fregatten.
 * options.ships: optional zwei Einträge { id, team, name }, z. B. für den
 * Mehrspieler-Server. Ohne Angabe: 'player' gegen 'enemy'.
 */
export function createState(seed = 12345, options = {}) {
  const { w, h } = CONFIG.world;
  const [a, b] = options.ships || DEFAULT_CREWS;
  return {
    version: STATE_VERSION,
    time: 0,
    rng: seed | 0,
    wind: { from: CONFIG.wind.base, target: CONFIG.wind.base, strength: 1, nextShift: 30 },
    ships: [
      createShip(a.id, a.team, a.name, w / 2 - 200, h / 2 + 170, 135 * DEG),
      createShip(b.id, b.team, b.name, w / 2 + 260, h / 2 - 210, 270 * DEG),
    ],
    balls: [],
    nextBallId: 1,
    result: null,     // 'win' | 'lose' aus Sicht des Teams 'player' (Einzelspieler)
    winner: null,     // Team, das als letztes schwimmt (null = noch offen oder alle besiegt)
    resultTime: 0,
  };
}

/**
 * Rückt die Welt um dt Sekunden vor (verändert `state` direkt).
 * commands: { [shipId]: { rudder, sailSet, row, fire, aim:{x,y}, aimRange, ammo, repair, ability } }
 *   rudder   -1..1 (Backbord..Steuerbord)
 *   sailSet  0 | 0.5 | 1 (gewünschte Segelfläche)
 *   row      true zusammen mit sailSet 0: rudern statt liegen bleiben
 *   fire     'port' | 'starboard' | 'auto' | null
 *   aim      Weltpunkt, dessen Abstand die Schussweite bestimmt
 *   aimRange alternativ direkt die Schussweite in Metern
 *   ammo     'round' | 'chain' | 'grape' | null
 *   repair   'hull' | 'rig' | null
 *   ability  'sprint' | 'turn' | 'double' | null (siehe CONFIG.abilities)
 * Rückgabe: Liste von Ereignissen für Grafik und Sound.
 */
export function step(state, commands, dt) {
  const events = [];
  state.time += dt;
  updateWind(state, dt);
  for (const ship of state.ships) {
    if (!ship.alive) { updateWreck(ship, dt); continue; }
    applyCommand(state, ship, commands[ship.id], events);
    updateShip(state, ship, dt, events);
  }
  updateBalls(state, dt, events, mapOf(state));
  resolveCollisions(state);
  if (!state.openWorld) checkResult(state, events);
  return events;
}

/** Wind dreht langsam um die Grundrichtung und schwankt leicht in der Stärke */
function updateWind(state, dt) {
  const w = state.wind, cw = CONFIG.wind, { every: [min, max], shiftRate } = state.openWorld ? cw.openWorld : cw.duel;
  w.nextShift -= dt;
  if (w.nextShift <= 0) {
    w.target = wrapPos(cw.base + jitter(state) * cw.maxShift);
    w.nextShift = min + rand(state) * (max - min);
  }
  const d = wrap(w.target - w.from);
  w.from = wrapPos(w.from + clamp(d, -shiftRate * dt, shiftRate * dt));
  w.strength = 0.93 + 0.07 * Math.sin(state.time * 0.17);
}

function applyCommand(state, s, cmd, events) {
  if (!cmd) { s.rudderInput = 0; return; }
  s.rudderInput = clamp(cmd.rudder || 0, -1, 1);
  if (cmd.sailSet != null) {
    s.sailTarget = clamp(Math.round(cmd.sailSet * 2) / 2, 0, 1);
    s.rowing = !!cmd.row && s.sailTarget === 0;
  }
  if (cmd.aimRange) s.aimRange = clamp(cmd.aimRange, 20, 900);
  else if (cmd.aim) s.aimRange = clamp(Math.hypot(cmd.aim.x - s.x, cmd.aim.y - s.y), 20, 900);
  if (cmd.ammo && CONFIG.ammo[cmd.ammo] && cmd.ammo !== s.ammo) switchAmmo(s, cmd.ammo, events);
  if (cmd.repair) startRepair(s, cmd.repair, events);
  if (cmd.ability) startAbility(s, cmd.ability, events);
  if (cmd.fire) tryFire(state, s, cmd.fire, events);
}

/** Fähigkeit auslösen, falls sie bereit ist */
function startAbility(s, kind, events) {
  const a = Object.hasOwn(CONFIG.abilities, kind) ? s.abilities[kind] : null;
  if (!a || a.t > 0 || a.cd > 0) return;
  if (kind === 'sprint') {
    if (!s.masts.some(m => m.up)) return;                 // ohne Mast kein Tuch
    s.sailTarget = 1; s.rowing = false;
  }
  a.t = CONFIG.abilities[kind].time;
  events.push({ type: 'ability', ship: s.id, kind, x: s.x, y: s.y });
}

/** Wirkdauer herunterzählen, danach die Abklingzeit */
function updateAbilities(s, dt) {
  for (const kind in s.abilities) {
    const a = s.abilities[kind];
    if (a.t > 0) { a.t -= dt; if (a.t <= 0) { a.t = 0; a.cd = CONFIG.abilities[kind].cooldown; } }
    else if (a.cd > 0) a.cd = Math.max(0, a.cd - dt);
  }
}

function startRepair(s, kind, events) {
  const r = s.repair[kind];
  if (!r || r.t > 0 || r.cd > 0 || r.charges <= 0) return;
  r.t = CONFIG.ship.repair[kind].time;
  r.charges--;
  events.push({ type: 'repairStart', ship: s.id, kind, x: s.x, y: s.y });
}

function finishRepair(s, kind, events) {
  const c = CONFIG.ship;
  if (kind === 'hull') {
    for (const z in s.armor) { const a = s.armor[z]; a.hp = Math.min(a.max, a.hp + a.max * 0.3); }
    s.structure = Math.min(s.structureMax, s.structure + s.structureMax * 0.12);
    s.leaks = 0; s.fire = 0;
  } else {
    // Notmast aus Planken (juryRig setzt der Server, wenn welche an Bord sind)
    const fallen = s.juryRig ? s.masts.find(m => !m.up) : null;
    s.juryRig = false;
    if (fallen) { fallen.up = fallen.jury = true; }
    for (const m of s.masts) if (m.up) {
      const most = m.jury ? JURY_RIG.share : 1;            // ein Notmast trägt nur einen Teil der Segel
      m.sail = Math.max(m.sail, Math.min(m.sailMax * most, m.sail + m.sailMax * 0.4));
      m.hp = Math.max(m.hp, Math.min(m.max * most, m.hp + m.max * 0.25));
    }
    if (fallen) events.push({ type: 'juryRig', ship: s.id, x: s.x, y: s.y });
    updateAggregates(s);
  }
  s.repair[kind].cd = c.repair[kind].cooldown;
  events.push({ type: 'repairDone', ship: s.id, kind, x: s.x, y: s.y });
}

function updateShip(state, s, dt, events) {
  const c = CONFIG.ship, w = state.wind, cf = crewFactor(s), map = mapOf(state), hd = handlingOf(s.hull);
  const wx = weatherAt(state, s.x, s.y, map);
  const busy = s.repair.hull.t > 0 || s.repair.rig.t > 0;   // Mannschaft repariert

  // Ruder und Segel (Segelmanöver brauchen Mannschaft)
  s.rudder += clamp(s.rudderInput - s.rudder, -c.rudderRate * dt, c.rudderRate * dt);
  const sr = c.sailRate * hd.sails * cf * dt;
  s.sail += clamp(s.sailTarget - s.sail, -sr, sr);

  // Zielgeschwindigkeit: Wind x Kurs x Segelfläche x Takelage x Wasser im Rumpf
  const waterDrag = 1 - 0.4 * s.water / c.waterMax;
  const cargoDrag = 1 - hd.cargo * (s.cargoLoad || 0);    // voller Laderaum bremst, schlanke Rümpfe mehr als bauchige
  const maxV = c.maxSpeed * (s.speedMul || 1) * w.strength * wx.wind * rigFactor(s) * waterDrag * cargoDrag;
  const A = CONFIG.abilities, sprint = s.abilities.sprint.t > 0, hard = s.abilities.turn.t > 0;
  let target = maxV * polar(s.heading - w.from, s.hull) * s.sail * (sprint ? A.sprint.speed : 1);
  const bare = !s.masts.some(m => m.up);
  // Rudern geht in jede Richtung, gegen den Wind aber nur mühsam
  if (isRowing(wx, s)) target = rowSpeed(s) * hd.row * cf * rowWind(wx, s.heading - w.from) * (bare && wx.calm <= CALM_RULES.rowFrom ? c.bareRow : 1);
  // Kein Mast steht mehr: Die Mannschaft rudert, solange Fahrt befohlen ist, und kommt kaum voran
  else if (s.sailTarget > 0 && bare) target = rowSpeed(s) * hd.row * cf * c.bareRow;
  target *= 1 - (c.rudderDrag + (hard ? A.turn.drag : 0)) * Math.abs(s.rudder);
  const rate = Math.abs(target) > Math.abs(s.speed) ? c.accel * hd.accel * (sprint ? A.sprint.accel : 1) : c.decel * hd.coast;
  s.speed += (target - s.speed) * Math.min(1, rate * dt);

  // Drehung: Jeder fehlende Mast (außer dem Großmast der Fregatten) macht das Schiff träger
  const form = formOf(s);
  const turnMul = s.masts.reduce((k, m, i) => (m.up ? k : k * form.masts[i].steer), s.turnMul) * (hard ? A.turn.turn : 1);
  const steer = Math.max(Math.abs(s.speed), c.minSteerSpeed);
  const targetAng = s.rudder * steer / c.minTurnRadius * turnMul;
  s.angVel += (targetAng - s.angVel) * Math.min(1, c.turnInertia * hd.swing * dt);
  s.heading = wrapPos(s.heading + s.angVel * dt);

  // Krängung: Wind von Steuerbord drückt das Schiff nach Backbord (heel > 0)
  const windRel = wrap(w.from - s.heading);
  const heelTarget = Math.sin(windRel) * c.heelMax * s.sail * rigFactor(s) * clamp(Math.abs(s.speed) / 10, 0.3, 1);
  s.heel += (heelTarget - s.heel) * Math.min(1, dt * c.heelRate);

  // Bewegung, am Kartenrand abbremsen
  s.x += Math.sin(s.heading) * s.speed * dt;
  s.y -= Math.cos(s.heading) * s.speed * dt;
  if (wx.drift) {                                          // Im Sturm treibt ein Schiff ohne Segel vor dem Wind
    const d = wx.drift * (1 - s.sail) * dt;
    s.x -= Math.sin(w.from) * d; s.y += Math.cos(w.from) * d;
  }
  const { w: W, h: H, margin: m } = map ?? CONFIG.world;
  if (s.x < m || s.x > W - m || s.y < m || s.y > H - m) {
    s.x = clamp(s.x, m, W - m); s.y = clamp(s.y, m, H - m);
    s.speed *= 0.9;
  }
  if (map) { groundOnLand(map, s, dt); scrapeReef(map, s, dt, events); }

  // Visier: Elevation je Seite für die gewünschte Weite (ohne Krängung!)
  for (const side of ['port', 'starboard']) {
    s.elev[side] = elevationFor(s.aimRange, ammoSpeed(s.loaded[side]), c.gunHeight);
  }

  // Nachladen: hängt von der Mannschaft ab, Reparaturen bremsen
  const rl = dt * cf * (busy ? 0.5 : 1) * (s.reloadMul ?? 1);
  s.reload.port = Math.max(0, s.reload.port - rl);
  s.reload.starboard = Math.max(0, s.reload.starboard - rl);

  updateAbilities(s, dt);

  // Laufende Salve
  updateSalvo(state, s, dt, events);

  // Reparaturen
  for (const kind of ['hull', 'rig']) {
    const r = s.repair[kind];
    const rd = dt * (s.repairMul ?? 1);
    if (r.cd > 0) r.cd = Math.max(0, r.cd - rd);
    if (r.t > 0) { r.t -= rd; if (r.t <= 0) { r.t = 0; finishRepair(s, kind, events); } }
  }

  // Wasser: Lecks gegen Pumpen
  s.water = clamp(s.water + (s.leaks * c.leakRate - c.pumpRate * cf) * dt, 0, c.waterMax);

  // Feuer an Bord: frisst Struktur und Mannschaft, wird langsam gelöscht
  if (s.fire > 0) {
    s.fire = Math.max(0, s.fire - dt * (0.4 + 0.8 * cf));
    s.structure -= 0.5 * dt;
    s.crew = Math.max(0, s.crew - 0.15 * dt);
    const mm = s.masts[form.masts.findIndex(m => m.main)]; if (mm.up) mm.sail = Math.max(0, mm.sail - 0.6 * dt);
    updateAggregates(s);
    if (s.fire === 0) events.push({ type: 'fireOut', ship: s.id });
  }

  checkDefeat(s, events);
}

/** Inseln: Wer auf die Küste hält, wird zurückgeschoben und verliert Fahrt */
function groundOnLand(map, s, dt) {
  const R = formOf(s).length * 0.4;
  for (const isl of map.land) {
    const far = isl.reach + R;
    if (Math.abs(s.x - isl.x) > far || Math.abs(s.y - isl.y) > far) continue;
    for (const b of isl.blobs) {
      const dx = s.x - b.x, dy = s.y - b.y, d = Math.hypot(dx, dy) || 0.001;
      const o = b.r + R - d;
      if (o <= 0) continue;
      s.x += dx / d * o; s.y += dy / d * o;
      s.speed *= Math.max(0, 1 - 2 * dt);
    }
  }
}

/** Riffe: Tiefe Rümpfe schrammen über den Grund, werden langsam und leck. Schaluppen gleiten darüber. */
function scrapeReef(map, s, dt, events) {
  const reef = REEF.shallow.includes(s.hull) ? null : reefAt(map, s.x, s.y);
  if (reef && !s.reef) events.push({ type: 'reef', ship: s.id, x: s.x, y: s.y });
  s.reef = !!reef;
  if (!reef) return;
  s.speed *= Math.max(0, 1 - REEF.drag * dt);
  const floor = s.structureMax * REEF.floor;
  if (s.structure > floor) s.structure = Math.max(floor, s.structure - s.structureMax * REEF.damage * Math.abs(s.speed) / 10 * dt);
}

/** Besiegte Schiffe treiben aus und sinken (sinkT zählt für die Darstellung hoch) */
function updateWreck(s, dt) {
  s.sinkT += dt;
  s.speed *= Math.max(0, 1 - dt * 0.6);
  s.x += Math.sin(s.heading) * s.speed * dt;
  s.y -= Math.cos(s.heading) * s.speed * dt;
  s.salvo = null;
}

/** Schiffe als drei Kreise entlang des Rumpfs nähern und auseinanderschieben */
function resolveCollisions(state) {
  const pts = s => [-0.3, 0, 0.3].map(k => ({
    x: s.x + Math.sin(s.heading) * formOf(s).length * k,
    y: s.y - Math.cos(s.heading) * formOf(s).length * k,
  }));
  const live = state.ships.filter(s => s.alive || s.struck);
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j];
    if (a.protected || b.protected) continue;          // in der Schutzzone kein Gedränge
    const A = formOf(a), B = formOf(b), gap = 0.55 * (A.beam + B.beam);      // Summe der Kreisradien
    if (Math.hypot(a.x - b.x, a.y - b.y) > (A.length + B.length) / 2 + gap) continue;
    let best = null;
    for (const p of pts(a)) for (const q of pts(b)) {
      const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 0.001;
      const o = gap - d;
      if (o > 0 && (!best || o > best.o)) best = { o, nx: dx / d, ny: dy / d };
    }
    if (best) {
      a.x -= best.nx * best.o / 2; a.y -= best.ny * best.o / 2;
      b.x += best.nx * best.o / 2; b.y += best.ny * best.o / 2;
      a.speed *= 0.97; b.speed *= 0.97;
    }
  }
}

/** Gefecht vorbei, sobald höchstens noch ein Team schwimmt */
function checkResult(state, events) {
  if (state.result) return;
  const alive = new Set(state.ships.filter(s => s.alive).map(s => s.team));
  if (alive.size > 1) return;
  const winner = alive.size === 1 ? [...alive][0] : null;
  const loser = state.ships.find(s => !s.alive && s.team !== winner);
  state.winner = winner;
  state.result = winner === 'player' ? 'win' : 'lose';
  state.resultTime = state.time;
  events.push({ type: 'result', result: state.result, winner, cause: loser ? loser.cause : '' });
}
