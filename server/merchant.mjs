// =====================================================================
// HANDELSSCHIFFE AUF SEE: So segeln, fliehen und kämpfen die NPC-Händler
// (npc.mjs) und die freien Kapitäne aus der Taverne (captains.mjs).
//
// Wer das Schiff führt, ist ein Objekt `npc` mit
//   dest    Zielhafen
//   traits  { fights, strikeHull, strikeCrew, combat, seamanship?, sight? }
//     fights      wehrt sich, wenn der Gegner nah ist, statt nur zu fliehen.
//                 Auf Spieler schießt jedes Handelsschiff erst, wenn sie es getroffen haben
//     strikeHull  streicht die Flagge unter diesem Anteil am Rumpf (strikeCrew: Mannschaft)
//     combat      Geschick im Gefecht (0..1, siehe sim/ai.js)
//     seamanship  Segelkunst (0..1, siehe sailorCourse in nav.js), ohne Angabe normaler Kurs
//     sight       wie weit Gefahr erkannt wird (1 = normal)
//   avoid() bekannte Gefahren, um die der Weg einen Bogen macht (lanes.mjs), ohne Angabe fährt er den kürzesten
// Das Modul rechnet nur Kommandos aus. Wer im Hafen ankommt, entscheidet der Aufrufer.
// =====================================================================

import * as Sim from '../src/sim/index.js';
import { islandById } from '../src/world/map.js';
import { weatherAt } from '../src/world/weather.js';
import { noteRaid } from './lanes.mjs';
import { courseTo, sailorCourse, helm, fleeCourse, bearingTo, wayTo, nearestHaven, legClear } from '../src/world/nav.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const NONE = [];
const holdTotal = items => Object.values(items).reduce((a, n) => a + n, 0);

/** Abstand eines Punktes zur Strecke a-b */
export function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Abstand eines Punktes zum ganzen Weg ab `from` */
export const pathDist = (p, from, path) => Math.min(...path.map((q, i) => segDist(p, i ? path[i - 1] : from, q)));

/** ctx: wie bei createNpcs (npc.mjs). R: NPC_RULES */
export function createMerchantHelm(ctx, R) {
  const { map } = ctx;

  /** Neue Fahrt: Gedächtnis leeren */
  function start(npc, s) {
    npc.state = 'sailing'; npc.mem = {}; npc.threat = null; npc.attackers = new Set(); npc.held = 0;
    npc.lastJettison = -1e9; npc.lastHitSeen = s.lastHitAt;
  }

  /** Orte, um die dieses Schiff einen Bogen macht. Dieselbe Liste, solange sich nichts ändert */
  function dangers(npc) {
    const known = npc.avoid?.() ?? NONE;
    if (npc.fear?.until < ctx.state.time) npc.fear = null;
    if (!npc.fear) return known;
    if (npc.dreadOf !== npc.fear || npc.dreadWith !== known) Object.assign(npc, { dreadOf: npc.fear, dreadWith: known, dread: [...known, npc.fear] });
    return npc.dread;
  }

  /**
   * Soll das Schiff noch im Hafen bleiben? Ja, wenn davor ein Sturm tobt oder Piraten lauern, die es überfallen
   * würden. Auf Piraten wartet es höchstens portWaits Mal, sonst käme mancher Hafen zum Erliegen. guns: Kanonen je Seite
   */
  function mustWait(npc, portId, guns) {
    const out = islandById(portId).spawns[1], x = out.x + Math.sin(out.heading) * 400, y = out.y - Math.cos(out.heading) * 400;
    if (weatherAt(ctx.state, x, y).level >= 2) return true;
    if ((npc.held ?? 0) >= R.portWaits || !ctx.state.ships.some(o => o.kind === 'pirate' && o.alive && o.gunsFitted >= guns && Math.hypot(o.x - x, o.y - y) < R.portWatch)) return false;
    npc.held = (npc.held ?? 0) + 1;
    return true;
  }

  /** Wer bedroht dieses Schiff? Rückgabe: Schiff oder null */
  function findThreat(npc, s) {
    const sight = npc.traits.sight ?? 1;
    let best = null, bd = Infinity;
    for (const o of ctx.state.ships) {
      if (!o.alive || o.id === s.id || o.team === s.team) continue;
      if (o.kind === 'navy' && s.lastHitBy !== o.id) continue;       // Kriegsschiffe der Reiche sind keine Gefahr
      const d = dist(o, s);
      if (d > R.threatRange * sight * 1.3) continue;
      // Wie schnell kommt das andere Schiff näher?
      const vx = Math.sin(o.heading) * o.speed - Math.sin(s.heading) * s.speed;
      const vy = -Math.cos(o.heading) * o.speed + Math.cos(s.heading) * s.speed;
      const closing = ((s.x - o.x) * vx + (s.y - o.y) * vy) / (d || 1);
      let hostile = false;
      if (s.lastHitBy === o.id && ctx.state.time - s.lastHitAt < 60) hostile = true;
      else if (o.protected) hostile = false;
      else if (o.kind === 'pirate' && o.gunsFitted < s.gunsFitted) hostile = false;      // kleine Piraten wagen sich nicht heran
      else if (o.kind === 'pirate') hostile = d < 450 * sight || (d < R.threatRange * sight && o.hunting === s.id && closing > 0);
      else if (d < R.playerThreat) hostile = closing > 1.5;
      if (hostile && d < bd) { bd = d; best = o; }
    }
    return best;
  }

  /** Wohin fliehen? In den nächsten Hafen, oder zu einem Kriegsschiff der Reiche, wenn es näher ist und nicht hinter dem Feind liegt */
  function findRefuge(npc, s, threat) {
    const port = nearestHaven(map, s).port;
    if (threat.kind !== 'pirate') return port;
    let best = port, bd = dist(s, port);
    for (const o of ctx.state.ships) {
      if (o.kind !== 'navy' || !o.alive || o.structure < o.structureMax * 0.5) continue;
      const d = dist(o, s) * 1.3;
      if (d < bd && Math.abs(Sim.wrap(bearingTo(s, o) - bearingTo(s, threat))) > Math.PI / 3 && legClear(map, s, o)) { bd = d; best = o; }
    }
    return best;
  }

  function strike(s, events) {
    s.alive = false; s.struck = true; s.sinkT = 0; s.cause = 'Flagge gestrichen'; s.salvo = null;
    events.push({ type: 'struck', ship: s.id, x: s.x, y: s.y, cause: s.cause });
  }

  function jettison(npc, s, events) {
    const h = ctx.hold(s.id), total = holdTotal(h.items);
    if (!total) return;
    const drop = {};
    for (const [item, n] of Object.entries(h.items)) {
      const k = Math.ceil(n * R.jettisonShare);
      if (k > 0) { drop[item] = k; h.items[item] = n - k; }
    }
    const bx = s.x - Math.sin(s.heading) * 45, by = s.y + Math.cos(s.heading) * 45;
    ctx.addCrate(bx, by, drop);
    npc.lastJettison = ctx.state.time;
    events.push({ type: 'jettison', ship: s.id, x: bx, y: by, n: holdTotal(drop) });
  }

  /** Was die Mannschaft jetzt flickt. pressed: Feind dicht dran, dann nur das Nötigste, denn Flicken bremst das Nachladen */
  function repairs(s, pressed) {
    if (s.leaks >= 2 || s.water > 35 || s.fire > 0 || s.structure < s.structureMax * (pressed ? 0.6 : 0.8)) return 'hull';
    return s.sails < s.sailsMax * (pressed ? 0.5 : 0.75) ? 'rig' : null;
  }

  function think(npc, s, dt, events) {
    const t = npc.traits, now = ctx.state.time;
    // Getroffen worden: Stelle für die Routenplanung merken
    if (s.lastHitAt !== npc.lastHitSeen) {
      npc.lastHitSeen = s.lastHitAt;
      npc.attackers.add(s.lastHitBy);
      noteRaid(ctx.dangerZones, s, now + R.dangerMemory);
    }
    // Aufgeben, bevor das Schiff sinkt
    if (s.structure < s.structureMax * t.strikeHull || s.crew < s.crewMax * t.strikeCrew) { strike(s, events); return null; }

    if ((npc.scanT = (npc.scanT || 0) - dt) <= 0) {
      npc.scanT = 0.5;
      const threat = findThreat(npc, s);
      if (threat) {
        npc.threat = threat.id; npc.state = 'fleeing'; npc.calm = 0;
        // Nach der Flucht fährt er nicht gleich wieder dorthin, wo der Feind lauert
        npc.fear = { x: threat.x, y: threat.y, r: R.fearRadius, w: R.fearWeight, until: now + R.fearTime };
      }
      else if (npc.state === 'fleeing' && (npc.calm += 0.5) >= R.calmAfter) { npc.state = 'sailing'; npc.threat = null; npc.mem = {}; npc.attackers.clear(); }
    }

    const dest = islandById(npc.dest);
    if (npc.state === 'sailing') {
      if ((npc.mem.courseT = (npc.mem.courseT || 0) - dt) <= 0) {
        npc.mem.courseT = 0.25;
        const avoid = dangers(npc);
        if (npc.mem.dangers !== avoid) { npc.mem.dangers = avoid; npc.mem.way = null; }
        const next = wayTo(map, s, dest.port, npc.mem, avoid);
        npc.mem.course = t.seamanship == null ? courseTo(map, s, next, ctx.state.wind, npc.mem)
          : sailorCourse(map, s, next, ctx.state.wind, t.seamanship, now, npc.mem);
      }
      return { rudder: helm(s, npc.mem.course), sailSet: 1, repair: repairs(s, false) };
    }

    // Flucht
    const threat = Sim.getShip(ctx.state, npc.threat);
    if (!threat || !threat.alive) { npc.state = 'sailing'; npc.threat = null; return { rudder: 0, sailSet: 1 }; }
    const d = dist(threat, s);
    // Die Zuflucht nicht dauernd neu suchen
    if (!npc.mem.refuge || (npc.mem.refugeT -= dt) <= 0) { npc.mem.refuge = findRefuge(npc, s, threat); npc.mem.refugeT = 3; }
    const refuge = npc.mem.refuge, way = wayTo(map, s, refuge, npc.mem.haven ??= {});
    const toRefuge = bearingTo(s, way), toThreat = bearingTo(s, threat);
    const safeWay = Math.abs(Sim.wrap(toRefuge - toThreat)) > 70 * Math.PI / 180 || dist(s, refuge) < d;
    // Wer nur nahe kommt, hat noch nichts getan: Spieler werden erst beschossen, wenn sie getroffen haben
    const mayFire = threat.kind === 'pirate' || npc.attackers.has(threat.id);
    let cmd;
    if (t.fights && mayFire && d < 230) {
      cmd = Sim.think(ctx.state, s.id, threat.id, dt, { skill: t.combat }) || {};        // in die Enge getrieben: kämpfen
    } else {
      if ((npc.mem.fleeT = (npc.mem.fleeT || 0) - dt) <= 0) {
        npc.mem.fleeT = 0.25;
        npc.mem.flee = safeWay ? courseTo(map, s, way, ctx.state.wind, npc.mem) : fleeCourse(map, s, threat, ctx.state.wind, way);
      }
      cmd = { rudder: helm(s, npc.mem.flee), sailSet: 1 };
      // Abwehrfeuer, wenn der Gegner gerade querab liegt
      if (mayFire && d < 380) {
        const fight = Sim.think(ctx.state, s.id, threat.id, dt, { skill: t.combat });
        if (fight?.fire) { cmd.fire = fight.fire; cmd.aimRange = fight.aimRange; }
        if (!t.fights && s.ammo !== 'chain') cmd.ammo = 'chain';
      }
    }
    // Vollzeug, wenn der Jäger dicht dran ist und nicht querab liegt: Die Mannschaft holt den letzten Knoten heraus
    if (d < R.sprintRange && !cmd.ability && cmd.sailSet === 1 && Math.abs(Sim.wrap(s.heading - toThreat)) > Math.PI / 2) cmd.ability = 'sprint';
    cmd.repair ??= repairs(s, d < R.repairRange);
    // Ladung über Bord: schneller werden, wenn der Jäger aufholt oder es schon kracht
    if (d < 420 && now - npc.lastJettison > R.jettisonEvery && (s.structure < s.structureMax * 0.8 || (d < 300 && threat.speed > s.speed))) {
      jettison(npc, s, events);
    }
    return cmd;
  }

  return { start, think, mustWait };
}
