// =====================================================================
// Gefecht: Breitseiten abfeuern, Kugeln fliegen lassen und Treffer an
// Rumpf und Takelage auswerten. Alles, was der Renderer zeigen oder der
// Sound hören soll, wird als Ereignis in `events` gemeldet.
// =====================================================================

import { CONFIG } from './config.js';
import { rand, between, jitter, wrap, bearing, sideSign } from './util.js';
import { toLocal, insideHull, sideRaise, updateAggregates, checkDefeat } from './ship.js';
import { ammoSpeed } from './ballistics.js';
import { MAPS, isLand } from '../world/map.js';
import { weatherAt } from '../world/weather.js';

/** Welche Seite zeigt zum nächsten lebenden Gegner? (für "Leertaste = auto") */
export function sideFacingEnemy(state, s) {
  let best = null, bestD = Infinity;
  for (const o of state.ships) {
    if (!o.alive || o.team === s.team) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < bestD) { bestD = d; best = o; }
  }
  if (!best) return null;
  return wrap(bearing(s, best) - s.heading) > 0 ? 'starboard' : 'port';
}

/** Munition wechseln: Seiten mit anderer Ladung müssen komplett neu laden */
export function switchAmmo(s, ammo, events) {
  s.ammo = ammo;
  for (const side of ['port', 'starboard']) {
    if (s.loaded[side] !== ammo) { s.loaded[side] = ammo; s.reload[side] = CONFIG.ship.reload; }
  }
  events.push({ type: 'ammo', ship: s.id, ammo });
}

/** Startet eine Salve, falls die Seite geladen ist. Die Kanonen feuern dann nacheinander. */
export function tryFire(state, s, side, events) {
  if (side === 'auto') side = sideFacingEnemy(state, s);
  if (side !== 'port' && side !== 'starboard') return false;
  if (s.protected) return false;                          // in der Schutzzone wird nicht geschossen
  if (s.reload[side] > 0 || s.salvo) return false;
  if (!s.guns[side].some(Boolean)) return false;
  if (s.ammoStock && !(s.ammoStock[s.loaded[side]] > 0)) {
    // Diese Sorte ist alle: auf die Sorte mit dem größten Vorrat umladen (kostet ein Nachladen)
    const empty = s.loaded[side];
    const next = Object.keys(s.ammoStock).filter(a => s.ammoStock[a] > 0).sort((a, b) => s.ammoStock[b] - s.ammoStock[a])[0] ?? null;
    events.push({ type: 'noAmmo', ship: s.id, ammo: empty, next });
    if (next) switchAmmo(s, next, events);
    return false;
  }
  s.reload[side] = CONFIG.ship.reload;
  s.lastFiredAt = state.time;
  s.salvoCount++;
  // Doppelladung: gilt für genau diese Breitseite, danach läuft die Abklingzeit
  const dbl = s.abilities.double, double = dbl.t > 0;
  if (double) { dbl.t = 0; dbl.cd = CONFIG.abilities.double.cooldown; }
  s.salvo = { side, idx: 0, t: 0, n: s.salvoCount, double };
  events.push({ type: 'broadside', ship: s.id, side, salvo: s.salvoCount, double, x: s.x, y: s.y,
    guns: s.guns[side].filter(Boolean).length });
  return true;
}

/** Arbeitet die laufende Salve ab (eine Kanone alle gunInterval Sekunden) */
export function updateSalvo(state, s, dt, events) {
  const c = CONFIG.ship;
  if (!s.salvo) return;
  s.salvo.t -= dt;
  while (s.salvo && s.salvo.t <= 0) {
    const ammo = s.loaded[s.salvo.side];
    if (s.guns[s.salvo.side][s.salvo.idx] && (!s.ammoStock || s.ammoStock[ammo] > 0)) {
      if (s.ammoStock) s.ammoStock[ammo]--;
      fireGun(state, s, s.salvo.side, s.salvo.idx, events);
    }
    s.salvo.idx++;
    s.salvo.t += c.gunInterval;
    if (s.salvo.idx >= s.guns[s.salvo.side].length) s.salvo = null;
  }
}

/** Eine einzelne Kanone: Kugel mit Streuung erzeugen */
function fireGun(state, s, side, i, events) {
  const c = CONFIG.ship, sg = sideSign(side);
  const ammo = s.loaded[side], A = CONFIG.ammo[ammo];
  const spread = A.spread * weatherAt(state, s.x, s.y, MAPS[state.map]).spread;      // bei Seegang streuen die Kugeln mehr
  const fx = Math.sin(s.heading), fy = -Math.cos(s.heading);
  const rx = Math.cos(s.heading), ry = Math.sin(s.heading);
  const along = (0.5 - i / (s.guns[side].length - 1)) * c.length * s.size * 0.62;
  const ox = s.x + fx * along + rx * sg * c.beam * s.size * 0.5;
  const oy = s.y + fy * along + ry * sg * c.beam * s.size * 0.5;
  const oz = c.gunHeight + sideRaise(s, side);
  const yaw = s.heading + sg * Math.PI / 2 + jitter(state) * c.spread * spread;
  // Elevation = Visier + Krängung der Bordwand + Streuung
  const el = s.elev[side] + s.heel * c.heelAim * sg + jitter(state) * c.elevSpread * spread;
  const v = ammoSpeed(ammo) * (1 + jitter(state) * c.speedJitter);
  const hv = v * Math.cos(el);
  const dx = Math.sin(yaw), dy = -Math.cos(yaw);
  state.balls.push({
    id: state.nextBallId++, owner: s.id, team: s.team, ...(s.crewMul ? { crewMul: s.crewMul } : {}), ammo, salvo: s.salvo ? s.salvo.n : 0, double: !!s.salvo?.double,
    x: ox, y: oy, z: oz, sx: ox, sy: oy,
    vx: dx * hv + fx * s.speed, vy: dy * hv + fy * s.speed, vz: v * Math.sin(el),
    age: 0, wet: false, rigHit: null,
  });
  events.push({ type: 'shot', ship: s.id, x: ox, y: oy, dx, dy, ammo });
}

/** Kugeln bewegen (mit Schwerkraft) und Kollisionen mit Rumpf und Takelage prüfen */
export function updateBalls(state, dt, events, map = null) {
  const g = CONFIG.gravity, c = CONFIG.ship;
  const keep = [];
  for (const b of state.balls) {
    b.x += b.vx * dt; b.y += b.vy * dt;
    b.vz -= g * dt; b.z += b.vz * dt;
    b.age += dt;
    let gone = false;
    for (const s of state.ships) {
      if (!s.alive || s.id === b.owner || s.protected || s.team === b.team) continue;      // die eigene Flotte trifft man nicht
      if (Math.abs(b.x - s.x) > c.length * s.size || Math.abs(b.y - s.y) > c.length * s.size) continue;
      if (b.z <= c.hullTop * s.size && b.z >= -c.draft && insideHull(s, b.x, b.y)) {
        hitHull(state, s, b, events); gone = true; break;
      }
      if (b.z > c.hullTop * s.size && b.z < c.rigTop * s.size && b.rigHit !== s.id && hitRigging(state, s, b, events)) {
        b.rigHit = s.id;
        if (CONFIG.ammo[b.ammo].stopsAtRig) { gone = true; break; }
      }
    }
    if (gone) continue;
    // Insel getroffen: Kugel schlägt am Ufer ein
    if (map && b.z < 6 && isLand(map, b.x, b.y)) { events.push({ type: 'landHit', x: b.x, y: b.y }); continue; }
    if (b.z < 0 && !b.wet) { b.wet = true; events.push({ type: 'splash', x: b.x, y: b.y }); }
    if (b.z < -c.draft || b.age > 8) continue;
    keep.push(b);
  }
  state.balls = keep;
}

/** Rumpftreffer: Zone, Auftreffwinkel, Durchschlag, Raking und Folgeschäden */
function hitHull(state, s, b, events) {
  const c = CONFIG.ship, A = CONFIG.ammo[b.ammo];
  const { f, r } = toLocal(s, b.x, b.y);
  const tb = f / (c.length * s.size / 2);
  const zone = tb > 0.7 ? 'bow' : tb < -0.78 ? 'stern' : r > 0 ? 'starboard' : 'port';
  const armor = s.armor[zone];

  // Flugrichtung der Kugel im Schiffssystem
  const sp = Math.hypot(b.vx, b.vy) || 1;
  const vf = (b.vx * Math.sin(s.heading) - b.vy * Math.cos(s.heading)) / sp;
  const vr = (b.vx * Math.cos(s.heading) + b.vy * Math.sin(s.heading)) / sp;
  // Flächennormale der getroffenen Zone (Bug ist schräg)
  const n = zone === 'bow' ? { f: 0.77, r: Math.sign(r || 1) * 0.64 }
    : zone === 'stern' ? { f: -1, r: 0 }
    : { f: 0, r: zone === 'starboard' ? 1 : -1 };
  const cos = -(vf * n.f + vr * n.r);                   // 1 = senkrecht, 0 = streifend
  const rake = (zone === 'stern' && vf > 0.72) || (zone === 'bow' && vf < -0.72);

  // Durchschlag nimmt mit der Entfernung ab
  const traveled = Math.hypot(b.x - b.sx, b.y - b.sy);
  const D = b.double ? CONFIG.abilities.double : { dmg: 1, pen: 1 };
  const pen = A.pen * D.pen * (1 - c.penFalloff * Math.min(1, traveled / c.maxRange));
  const effThick = armor.thick / Math.max(0.08, cos);

  s.lastHitBy = b.owner; s.lastHitAt = state.time;
  const base = { ship: s.id, by: b.owner, salvo: b.salvo, x: b.x, y: b.y, z: b.z, zone, ammo: b.ammo };
  if (!rake && (cos <= 0.08 || pen < effThick * (0.9 + 0.2 * rand(state)))) {
    armor.hp = Math.max(0, armor.hp - A.dmg * 0.15);
    events.push({ type: 'bounce', ...base });
    return;
  }

  // Durchschlagen: Panzer schluckt, Überschuss geht in die Struktur
  const mult = (rake ? (zone === 'stern' ? 1.6 : 1.3) : 1) * D.dmg;
  const dmg = A.dmg * mult;
  const absorbed = Math.min(armor.hp, dmg);
  armor.hp -= absorbed;
  const structDmg = (dmg - absorbed) + dmg * 0.2 + (rake ? dmg * 0.4 : 0);
  s.structure -= structDmg;

  // Mannschaftsverluste: hinter intaktem Panzer weniger
  const crewLoss = between(state, A.crew) * (b.crewMul ?? 1) * (rake ? 2.5 : 1) * (armor.hp > 0 ? 0.6 : 1);
  s.crew = Math.max(0, s.crew - crewLoss);

  // Kanonen zerstören
  let gunLost = null;
  const gunChance = rake ? 0.3 : (zone === 'port' || zone === 'starboard') ? 0.07 : 0;
  if (b.ammo !== 'chain' && rand(state) < gunChance) {
    const side = (zone === 'port' || zone === 'starboard') ? zone : (rand(state) < 0.5 ? 'port' : 'starboard');
    const alive = s.guns[side].map((ok, i) => (ok ? i : -1)).filter(i => i >= 0);
    if (alive.length) { s.guns[side][alive[Math.floor(rand(state) * alive.length)]] = false; gunLost = side; }
  }

  // Lecks: Treffer an oder unter der Wasserlinie (Krängung legt den Rumpf frei)
  let leak = false;
  const raise = zone === 'port' || zone === 'starboard' ? Math.max(0, sideRaise(s, zone)) : 0;
  if (b.ammo !== 'chain' && b.z < 0.4 + raise && rand(state) < 0.55) { s.leaks++; leak = true; }

  // Feuer
  let fire = false;
  if (b.ammo === 'round' && s.fire === 0 && rand(state) < (rake ? 0.05 : 0.012)) { s.fire = 22; fire = true; }

  events.push({ type: 'hit', ...base, dmg: absorbed + structDmg, crew: crewLoss, rake, leak, fire, gunLost });
  if (gunLost) events.push({ type: 'gunLost', ship: s.id, side: gunLost });
  if (leak) events.push({ type: 'leak', ship: s.id, x: b.x, y: b.y });
  if (fire) events.push({ type: 'fire', ship: s.id, x: b.x, y: b.y });
  checkDefeat(s, events);
}

/** Takelagetreffer: Segel und Masten in der Nähe der Kugel */
function hitRigging(state, s, b, events) {
  const c = CONFIG.ship, A = CONFIG.ammo[b.ammo];
  const { f, r } = toLocal(s, b.x, b.y);
  for (let i = 0; i < c.masts.length; i++) {
    const m = s.masts[i];
    if (!m.up) continue;
    const mf = -c.masts[i].pos * c.length * s.size;               // pos + = achtern, f + = Bug
    if (Math.abs(f - mf) > 6 * s.size || Math.abs(r) > c.beam * s.size) continue;
    // Segeltuch ist dünn: nicht jede Kugel bleibt "hängen"
    if (rand(state) > 0.75) return false;
    s.lastHitBy = b.owner; s.lastHitAt = state.time;
    const sailDmg = A.rig * (0.8 + 0.4 * rand(state));
    m.sail = Math.max(0, m.sail - sailDmg);
    const mastDmg = Math.abs(r) < 2.5 ? A.mast * 3 : A.mast * (0.5 + rand(state));
    m.hp = Math.max(0, m.hp - mastDmg);
    s.crew = Math.max(0, s.crew - (rand(state) < 0.3 ? 1 : 0));
    events.push({ type: 'rig', ship: s.id, by: b.owner, salvo: b.salvo, x: b.x, y: b.y, z: b.z, mast: i, dmg: sailDmg });
    if (m.hp <= 0) {
      m.up = false; m.sail = 0;
      s.crew = Math.max(0, s.crew - 6);
      events.push({ type: 'mastFall', ship: s.id, by: b.owner, mast: i, name: c.masts[i].name, x: s.x, y: s.y });
    }
    updateAggregates(s);
    checkDefeat(s, events);
    return true;
  }
  return false;
}
