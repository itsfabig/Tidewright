// =====================================================================
// WETTER der offenen Welt: Stürme und Flauten ziehen als Gebiete über
// die Karte. Reine Logik, ohne DOM.
//
// state.weather = { cells, next, serial } (fehlt im Einzelspieler)
//   cell: { id, type, x, y, r, vx, vy, from, until }
//     x, y      Mitte zum Zeitpunkt `from`, danach zieht sie mit vx, vy
//     from      ab hier wirkt das Gebiet, vorher ist es nur angekündigt
// Ort und Stärke folgen allein aus der Weltzeit. Der Browser zeigt darum
// ohne weitere Nachrichten genau dasselbe Wetter wie der Server.
//
// Wer rechnet was?
//   weatherAt()     Wetter an einem Ort (Simulation, Grafik, KI)
//   updateWeather() neue Gebiete anlegen, alte entfernen (nur Server)
//   stormDamage()   Schäden und Mastbruch (nur Server, der Browser sagt nur Bewegung voraus)
//   prudentSail()   so viel Segel führt ein vernünftiger Kapitän (alle KI-Schiffe)
//   forecast()      Vorhersage für den Hafen
// =====================================================================

import { formOf } from '../sim/ship.js';
import { WEATHER_RULES as R, WEATHER_TYPES, STORM_LEVELS, STORM_RINGS, STORM_RULES as S, CALM_RULES, JURY_RIG } from '../config/wetter.js';
import { nearestPort, SAFE_RADIUS } from './map.js';

export { WEATHER_TYPES, STORM_LEVELS, STORM_RINGS, CALM_RULES, JURY_RIG };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const FAIR = Object.freeze({ level: 0, storm: 0, calm: 0, wind: 1, spread: 1, drift: 0 });

/** Mitte eines Gebiets zur Zeit `time` */
export const cellPos = (c, time) => { const t = Math.max(0, time - c.from); return { x: c.x + c.vx * t, y: c.y + c.vy * t }; };
/** Wie weit ist das Gebiet entwickelt? 0 = nur angekündigt, 1 = voll da */
export const cellPower = (c, time) => clamp(Math.min((time - c.from) / R.grow, (c.until - time) / R.grow), 0, 1);
export const isStorm = c => WEATHER_TYPES[c.type].level > 0;

/**
 * Wetter an einem Punkt:
 *   level   Sturmstufe 0..3, storm: dasselbe fließend (für die Grafik)
 *   calm    Stärke der Flaute 0..1
 *   wind    Faktor für die Windstärke, spread für die Streuung, drift: Abdrift in Einheiten/s
 */
export function weatherAt(state, x, y, map = null) {
  const cells = state.weather?.cells;
  if (!cells?.length) return FAIR;
  let storm = 0, calm = 0;
  for (const c of cells) {
    const power = cellPower(c, state.time);
    if (!power) continue;
    const p = cellPos(c, state.time), d = Math.hypot(x - p.x, y - p.y) / c.r;
    if (d >= 1) continue;
    const top = WEATHER_TYPES[c.type].level;
    if (!top) { calm = Math.max(calm, power * smooth(1, 0.7, d)); continue; }
    // Fließende Stufe: an jeder Ringgrenze genau eine ganze Zahl, dazwischen steigend
    let s = 0;
    for (let i = 1; i <= top; i++) if (d < STORM_RINGS[i]) s = i + smooth(STORM_RINGS[i], STORM_RINGS[i + 1] ?? 0, d) * 0.99;
    storm = Math.max(storm, Math.min(s, top + 0.99) * power);
  }
  if (map && storm > R.shelter + 0.99 && nearestPort(map, x, y).dist < SAFE_RADIUS) storm = R.shelter + 0.99;
  const level = Math.floor(storm);
  if (!storm && !calm) return FAIR;
  // Der Wind wächst fließend mit, damit das Schiff an einer Grenze nicht springt
  const at = i => STORM_LEVELS[i]?.wind ?? 1;
  const gale = level ? at(level - 1) + (at(level) - at(level - 1)) * clamp((storm - level) * 3, 0, 1) : 1;
  return {
    level, storm, calm,
    wind: gale * (1 - (1 - CALM_RULES.wind) * calm * clamp(1 - storm, 0, 1)),
    spread: STORM_LEVELS[level]?.spread ?? 1, drift: STORM_LEVELS[level]?.drift ?? 0,
  };
}

/** Wird an Bord gerudert? Nur mit gestrichenen Segeln: auf Befehl, in der Flaute von allein */
export const isRowing = (wx, ship) => (ship.rowing || wx.calm > CALM_RULES.rowFrom) && ship.sail < 0.05 && ship.sailTarget === 0;
export const rowSpeed = ship => CALM_RULES.row / ship.size;
/** Was der Wind beim Rudern übrig lässt (0..1). off: Winkel zwischen Kurs und Wind */
export function rowWind(wx, off) {
  const head = Math.cos(off), { headwind: h, crosswind: c } = CALM_RULES;
  return clamp(1 - wx.wind ** 2 * (head > 0 ? c + (h - c) * head : c * (1 + head)), 0, 1);
}

// ------------------------------------------------------------ Entstehen und Vergehen (Server)

const between = (random, [a, b]) => a + random() * (b - a);

export const createWeather = (time, random) => ({ cells: [], next: time + between(random, R.first), serial: 0 });

/**
 * Neues Gebiet. at: { x, y } = dort soll es mitten in seiner Lebenszeit sein, sonst zufällig.
 * now: ohne Vorwarnung sofort wirksam (zum Testen)
 */
export function spawnCell(state, map, type, random, { at = null, now = false } = {}) {
  const t = WEATHER_TYPES[type], w = state.weather;
  const life = between(random, t.life), speed = between(random, t.speed);
  // Zieht ungefähr mit dem Wind
  const dir = state.wind.from + Math.PI + (random() - 0.5) * 1.6;
  const vx = Math.sin(dir) * speed, vy = -Math.cos(dir) * speed;
  const mid = at ?? { x: map.w * (0.15 + 0.7 * random()), y: map.h * (0.15 + 0.7 * random()) };
  const from = state.time + (now ? -R.grow : t.warn), back = now ? R.grow : life / 2;
  const c = {
    id: ++w.serial, type, x: Math.round(mid.x - vx * back), y: Math.round(mid.y - vy * back), r: Math.round(between(random, t.r)),
    vx: +vx.toFixed(2), vy: +vy.toFixed(2), from: Math.round(from), until: Math.round(from + life),
  };
  w.cells.push(c);
  return c;
}

/** Wetter weiterführen. Rückgabe: neu angekündigte Gebiete */
export function updateWeather(state, map, random) {
  const w = state.weather, born = [];
  if (!w) return born;
  w.cells = w.cells.filter(c => c.until > state.time);
  if (state.time < w.next) return born;
  w.next = state.time + between(random, R.pause);
  const types = Object.entries(WEATHER_TYPES);
  let roll = random() * types.reduce((a, [, t]) => a + t.weight, 0);
  const [type, t] = types.find(([, o]) => (roll -= o.weight) < 0) ?? types[0];
  // Sind schon genug davon unterwegs, bleibt es diesmal dabei
  if (w.cells.filter(c => isStorm(c) === t.level > 0).length < R.max[t.level ? 'storm' : 'calm']) born.push(spawnCell(state, map, type, random));
  return born;
}

// ------------------------------------------------------------ Schäden (Server)

const sailKey = sail => (sail > 0.6 ? 'full' : sail > 0.1 ? 'half' : 'bare');

/**
 * Schäden an einem Schiff für dt Sekunden. ship.strain = Restzeit bis zum
 * Mastbruch in Sekunden (0 = alles in Ordnung). Meldet Ereignisse:
 *   mastCrack  der Mast knarzt und reißt: jetzt Segel streichen
 *   mastSafe   rechtzeitig gestrichen
 *   mastFall   { storm: true } der Mast ist gebrochen
 *   sailTorn   Schiffe mit nur einem Mast: er bleibt stehen, aber das Segel reißt ab
 */
export function stormDamage(state, ship, map, dt, random, events) {
  const wx = weatherAt(state, ship.x, ship.y, map), L = STORM_LEVELS[wx.level];
  const key = sailKey(ship.sail), risk = L?.[key];
  if (ship.strain > 0) {
    if (risk?.crack) ship.strain -= dt;
    else {
      ship.strain += dt * S.heal;
      if (ship.strain >= S.warnTime) { ship.strain = 0; events.push({ type: 'mastSafe', ship: ship.id, x: ship.x, y: ship.y }); }
    }
    if (ship.strain < 0) breakMast(state, ship, random, events);
  }
  if (!risk) return;
  const floor = key === 'full' ? 'full' : 'reefed';
  if (risk.sail) {
    for (const m of ship.masts) {
      const min = m.sailMax * S.sailFloor[floor];
      if (m.up && m.sail > min) m.sail = Math.max(min, m.sail - m.sailMax * risk.sail * dt);
    }
    ship.sails = ship.masts.reduce((a, m) => a + m.sail, 0);
  }
  if (risk.hull) {
    const min = ship.structureMax * S.hullFloor[floor], worn = ship.structureMax * S.hullFloor.full;
    // Schwer angeschlagen und trotzdem volle Segel: Dann kann der Sturm das Schiff auch versenken
    if (ship.structure > min || (key === 'full' && ship.structure < worn)) {
      const next = ship.structure - ship.structureMax * risk.hull * dt;
      ship.structure = ship.structure > min ? Math.max(min, next) : next;
    }
  }
  const standing = ship.masts.filter(m => m.up).length, only = ship.masts.length === 1 && standing === 1 && ship.sails > 0;
  if (risk.crack && !ship.strain && (standing > 1 || only) && state.time > (ship.strainRest ?? -1) && random() < risk.crack * dt) {
    ship.strain = S.warnTime;
    events.push({ type: 'mastCrack', ship: ship.id, x: ship.x, y: ship.y, seconds: S.warnTime });
  }
}

/** Der Großmast trägt am meisten und bricht zuerst, danach irgendeiner. Einer bleibt immer stehen:
 *  Wer nur einen hat, verliert stattdessen das Segel und behält den angeknacksten Mast. */
function breakMast(state, ship, random, events) {
  const up = ship.masts.map((m, i) => i).filter(i => ship.masts[i].up);
  ship.strain = 0; ship.strainRest = state.time + S.restAfter;
  if (ship.masts.length === 1 && up.length) {
    const m = ship.masts[0];
    m.sail = 0; m.hp = Math.min(m.hp, m.max * S.soloMast);
    ship.sails = 0;
    ship.sailTarget = Math.min(ship.sailTarget, 0.5);
    events.push({ type: 'sailTorn', ship: ship.id, x: ship.x, y: ship.y });
    return;
  }
  if (up.length < 2) return;
  const masts = formOf(ship).masts, main = masts.findIndex(m => m.main);
  const i = up.includes(main) ? main : up[Math.floor(random() * up.length)], m = ship.masts[i];
  m.up = false; m.hp = 0; m.sail = 0; m.jury = false;
  ship.sails = ship.masts.reduce((a, o) => a + o.sail, 0);
  ship.crew = Math.max(0, ship.crew - S.crewLost);
  ship.sailTarget = Math.min(ship.sailTarget, 0.5);        // die Mannschaft holt vor Schreck das Tuch herunter
  events.push({ type: 'mastFall', ship: ship.id, mast: i, name: masts[i].name, x: ship.x, y: ship.y, storm: true });
}

// ------------------------------------------------------------ KI

/**
 * Segelfläche, die ein vernünftiger Kapitän bei diesem Wetter führt: im Sturm
 * reffen, im Orkan alles streichen, in der Flaute rudern. sailSet: was er sonst täte.
 */
export function prudentSail(state, ship, map, sailSet) {
  if (!state.weather?.cells.length) return sailSet;
  const here = weatherAt(state, ship.x, ship.y, map);
  // Etwas vorausschauen, damit beim Hineinsegeln schon gerefft ist
  const ahead = weatherAt(state, ship.x + Math.sin(ship.heading) * 60, ship.y - Math.cos(ship.heading) * 60, map);
  const level = Math.max(here.level, ahead.level);
  if (level >= 3) return 0;
  if (level === 2 || ship.strain > 0) return Math.min(sailSet ?? ship.sailTarget, 0.5);
  return here.calm > 0.8 ? 0 : sailSet;                    // am Rand der Flaute ist Segeln noch schneller
}

// ------------------------------------------------------------ Vorhersage

/**
 * Was kommt? Liste für den Hafen, das Nächste zuerst:
 * { type, label, level, ports: [{ id, at }], near, starts, ends } (Sekunden ab jetzt, starts 0 = schon da).
 * ports: Häfen, über die das Gebiet zieht, und wann. near: der nächste Hafen, falls es keinen trifft.
 */
export function forecast(state, map) {
  const now = state.time;
  return (state.weather?.cells ?? []).filter(c => c.until > now).map(c => {
    const hit = new Map();
    let near = null, nd = Infinity;
    for (let t = Math.max(now, c.from); t <= c.until; t += 20) {
      const p = cellPos(c, t);
      for (const isl of map.islands) {
        const d = Math.hypot(isl.port.x - p.x, isl.port.y - p.y) - c.r;
        if (d < 0 && !hit.has(isl.id)) hit.set(isl.id, Math.round(t - now));
        if (d < nd) { nd = d; near = isl.id; }
      }
    }
    const { label, level } = WEATHER_TYPES[c.type];
    return { id: c.id, type: c.type, label, level, ports: [...hit].map(([id, at]) => ({ id, at })), near,
      starts: Math.max(0, Math.round(c.from - now)), ends: Math.round(c.until - now) };
  }).sort((a, b) => a.starts - b.starts || b.level - a.level);
}
