// =====================================================================
// Schiff: Erzeugen, abgeleitete Werte, Segeleigenschaften, Rumpfgeometrie
// und Niederlage-Prüfung. Reine Logik, der Zustand ist reines JSON.
// =====================================================================

import { CONFIG, POLAR } from './config.js';
import { DEG, clamp, wrap, sideSign } from './util.js';

/** Maße eines Rumpfs vor dem Maßstab (so rechnet auch das 3D-Modell) */
export function hullDims(hull) {
  const c = CONFIG.ship, H = CONFIG.hulls[hull] ?? CONFIG.hulls.fregatte;
  return { length: H.length ?? c.length, beam: H.beam ?? c.beam, hullTop: H.hullTop ?? c.hullTop, rigTop: H.rigTop ?? c.rigTop, masts: H.masts ?? c.masts, guns: H.guns, size: H.size };
}

const FORMS = Object.fromEntries(Object.keys(CONFIG.hulls).map(hull => {
  const d = hullDims(hull), k = d.size;
  return [hull, {
    length: d.length * k, beam: d.beam * k, hullTop: d.hullTop * k, rigTop: d.rigTop * k,
    // f = Abstand von der Schiffsmitte (+ = Bug), main = der Mast mit dem meisten Tuch
    masts: d.masts.map(m => ({ ...m, f: -m.pos * d.length * k, reach: m.reach * k, main: m.share === Math.max(...d.masts.map(o => o.share)) })),
  }];
}));
/** Tatsächliche Maße eines Schiffs in Metern, samt seiner Masten */
export const formOf = s => FORMS[s.hull] ?? FORMS.fregatte;

const HANDLING = { accel: 1, coast: 1, swing: 1, sails: 1, row: 1, cargo: 0.15 };
const HANDLINGS = Object.fromEntries(Object.entries(CONFIG.hulls).map(([hull, H]) => [hull, { ...HANDLING, ...H.handling }]));
/** Fahrverhalten eines Rumpfs, siehe hulls in config.js */
export const handlingOf = hull => HANDLINGS[hull] ?? HANDLING;

/** hull: Rumpf aus CONFIG.hulls */
export function createShip(id, team, name, x, y, heading, hull = 'fregatte') {
  const c = CONFIG.ship, H = CONFIG.hulls[hull];
  const structure = Math.round(c.structure * H.structure), part = v => Math.round(v * H.rig);
  const armor = {};
  for (const z in c.armor) { const hp = Math.round(c.armor[z].hp * H.armor); armor[z] = { hp, max: hp, thick: c.armor[z].thick }; }
  const ship = {
    id, team, name, x, y, heading,
    hull, size: H.size, turnMul: H.turn,
    speed: 0, angVel: 0, heel: 0,
    rudder: 0, rudderInput: 0,
    sail: 0.5, sailTarget: 0.5,
    rowing: false,                               // Befehl zum Rudern, wirkt nur bei gestrichenen Segeln
    structure, structureMax: structure,
    armor,
    masts: formOf({ hull }).masts.map(m => ({ hp: part(m.hp), max: part(m.hp), sail: part(m.sail), sailMax: part(m.sail), up: true })),
    sails: 0, sailsMax: 0,                       // Summe aller Segel (wird abgeleitet)
    crew: H.crew, crewMax: H.crew,
    water: 0, leaks: 0, fire: 0,
    guns: { port: Array(H.guns).fill(true), starboard: Array(H.guns).fill(true) }, gunsFitted: H.guns,
    ammo: 'round', loaded: { port: 'round', starboard: 'round' },
    ammoStock: null,                             // Kugeln an Bord je Art, null = unbegrenzt (Einzelspieler, KI, Gäste)
    reload: { port: 0, starboard: 0 },
    aimRange: 250, elev: { port: 0, starboard: 0 },
    salvo: null, salvoCount: 0,
    repair: {
      hull: { t: 0, cd: 0, charges: c.repair.hull.charges },
      rig: { t: 0, cd: 0, charges: c.repair.rig.charges },
    },
    // Aktive Fähigkeiten: t = Restdauer der Wirkung, cd = Restzeit bis zur nächsten Nutzung
    abilities: Object.fromEntries(Object.keys(CONFIG.abilities).map(k => [k, { t: 0, cd: 0 }])),
    alive: true, struck: false, sinkT: 0, cause: '',
    // Offene Welt: Schutzzone, Ladung (0..1 des Laderaums, macht langsamer), letzter Treffer und Schuss
    protected: false, cargoLoad: 0, speedMul: 1, lastHitBy: null, lastHitAt: -1e9, lastFiredAt: -1e9,
    strain: 0, juryRig: false,                   // Sturm: Sekunden bis zum Mastbruch (0 = heil), Notmast in Arbeit
    ai: null,                                    // Gedächtnis der KI (falls KI-gesteuert)
  };
  updateAggregates(ship);
  return ship;
}

/**
 * Gespeicherten Zustand auf ein frisches Schiff übertragen (Mehrspieler mit Konto).
 * loadout: { hull, rig } in Prozent, crew in Köpfen, ammo: { round, chain, grape } Kugeln.
 * Werte, die fehlen, bleiben voll. Das Schiff wird dadurch nie besser als vorher.
 */
export function applyLoadout(s, lo) {
  if (!lo) return s;
  const pct = v => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v / 100)) : 1);
  const h = pct(lo.hull), r = pct(lo.rig);
  s.structure = Math.min(s.structure, s.structureMax * h);
  for (const z in s.armor) s.armor[z].hp = Math.min(s.armor[z].hp, s.armor[z].max * h);
  for (const m of s.masts) {
    m.hp = Math.min(m.hp, m.max * r);
    m.sail = Math.min(m.sail, m.sailMax * r);
    if (m.hp <= 0) { m.up = false; m.sail = 0; }
  }
  updateAggregates(s);
  if (typeof lo.crew === 'number') s.crew = Math.min(s.crew, Math.max(0, Math.floor(lo.crew)));
  if (lo.ammo) {
    s.ammoStock = {};
    for (const a in CONFIG.ammo) s.ammoStock[a] = Math.max(0, Math.floor(lo.ammo[a] || 0));
  }
  return s;
}

/**
 * Zustand des Schiffs zum Speichern: Rumpf und Takelage in Prozent (0-100,
 * abgerundet), Mannschaft in Köpfen, Munition je Art (null = unbegrenzt).
 * applyLoadout(createShip(...), shipCondition(s)) ergibt ein höchstens so gutes Schiff.
 */
export function shipCondition(s) {
  let armor = 0, armorMax = 0;
  for (const z in s.armor) { armor += Math.max(0, s.armor[z].hp); armorMax += s.armor[z].max; }
  // Rumpf: Mittel aus Struktur und Panzerung. Ist die Struktur weg, ist der Rumpf es auch.
  const struct = Math.max(0, s.structure) / s.structureMax;
  const hull = struct > 0 ? (struct + armor / armorMax) / 2 : 0;
  let rig = 0, rigMax = 0;
  for (const m of s.masts) { rig += m.up ? Math.max(0, m.hp) + Math.max(0, m.sail) : 0; rigMax += m.max + m.sailMax; }
  return {
    hull: Math.floor(100 * hull + 1e-9),
    rig: Math.floor(100 * rig / rigMax + 1e-9),
    crew: Math.max(0, Math.floor(s.crew)),
    ammo: s.ammoStock ? { ...s.ammoStock } : null,
  };
}

/** Abgeleitete Summen neu berechnen (z. B. nach Segelschaden) */
export function updateAggregates(s) {
  s.sails = s.masts.reduce((a, m) => a + m.sail, 0);
  s.sailsMax = s.masts.reduce((a, m) => a + m.sailMax, 0);
}

/** Antriebsfaktor aus den Masten: gefallene Masten tragen nichts bei */
export function rigFactor(s) {
  let f = 0;
  formOf(s).masts.forEach((cm, i) => {
    const m = s.masts[i];
    if (m.up) f += cm.share * (0.2 + 0.8 * m.sail / m.sailMax);
  });
  return f;
}

/** Mannschaftsfaktor: weniger Leute = langsameres Nachladen, Segeln, Pumpen */
export const crewFactor = s => clamp(0.3 + 0.7 * s.crew / s.crewMax, 0.3, 1);

/** Anhebung einer Bordwand durch Krängung (positiv = Seite liegt höher) */
export const sideRaise = (s, side) => Math.sin(s.heel) * formOf(s).beam / 2 * sideSign(side);

/** Anteil der Maximalgeschwindigkeit für einen Winkel zum Wind (lineare Interpolation im Polardiagramm des Rumpfs) */
export function polar(offWind, hull = 'fregatte') {
  const curve = CONFIG.hulls[hull]?.polar ?? POLAR;
  const d = Math.abs(wrap(offWind)) / DEG;
  for (let i = 1; i < curve.length; i++) {
    const [a0, v0] = curve[i - 1], [a1, v1] = curve[i];
    if (d <= a1) return v0 + (v1 - v0) * (d - a0) / (a1 - a0);
  }
  return curve[curve.length - 1][1];
}

/** Stehen die Segel voll? Alles Tuch oben und ein Kurs, der (fast) die Höchstfahrt bringt */
export const sailsFull = (ship, wind) => ship.sail > 0.95 && polar(ship.heading - wind.from, ship.hull) >= 0.95;

/** Kurs zum Wind als Schlüssel und deutscher Bezeichnung */
export function pointOfSail(ship, wind) {
  const d = Math.abs(wrap(ship.heading - wind.from)) / DEG;
  if (d < 38) return { key: 'irons', label: 'Im Eisen' };
  if (d < 60) return { key: 'close', label: 'Hart am Wind' };
  if (d < 80) return { key: 'closereach', label: 'Am Wind' };
  if (d < 110) return { key: 'beam', label: 'Halber Wind' };
  if (d < 155) return { key: 'broad', label: 'Raumschots' };
  return { key: 'run', label: 'Vor dem Wind' };
}

/** Lokale Koordinaten eines Punktes relativ zum Schiff: f = Richtung Bug, r = Richtung Steuerbord */
export function toLocal(s, x, y) {
  const dx = x - s.x, dy = y - s.y;
  return { f: dx * Math.sin(s.heading) - dy * Math.cos(s.heading), r: dx * Math.cos(s.heading) + dy * Math.sin(s.heading) };
}

/** Liegt Punkt (x,y) innerhalb des (vorne spitz zulaufenden) Rumpfs? */
export function insideHull(s, x, y) {
  const c = formOf(s), { f, r } = toLocal(s, x, y);
  const t = f / (c.length / 2);            // +1 = Bug, -1 = Heck
  if (t < -1 || t > 1) return false;
  const half = (c.beam / 2) * (t > 0.3 ? (1 - t) / 0.7 : 1);
  return Math.abs(r) <= half;
}

/** Ist das Schiff besiegt? Setzt alive/struck/cause und meldet ein Ereignis. */
export function checkDefeat(s, events) {
  const c = CONFIG.ship;
  let cause = '';
  if (s.structure <= 0) cause = 'Rumpf zerbrochen';
  else if (s.water >= c.waterMax) cause = 'Vollgelaufen';
  else if (s.crew <= s.crewMax * c.strikeAt) cause = 'Flagge gestrichen';
  if (!cause || !s.alive) return;
  s.alive = false; s.sinkT = 0; s.cause = cause;
  s.struck = cause === 'Flagge gestrichen';
  s.salvo = null;
  events.push({ type: s.struck ? 'struck' : 'sunk', ship: s.id, x: s.x, y: s.y, cause });
}
