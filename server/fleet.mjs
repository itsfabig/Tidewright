// =====================================================================
// FLOTTE: Schiffe der Spieler, die ihre festen Kapitäne führen.
//
//  * Handelskapitäne segeln wie die freien Kapitäne (merchant.mjs) von
//    Hafen zu Hafen, auch wenn der Spieler nicht da ist.
//  * Kriegskapitäne bleiben neben dem Schiff des Spielers. Sie kämpfen
//    gegen jeden, der ihn oder sie beschießt, gegen Schiffe, die er selbst
//    angreift, und gegen Piraten auf der Jagd. Auf andere Spieler schießen
//    sie nie zuerst. Läuft er ein, folgen sie ihm in den Hafen. Schwer
//    beschädigt retten sie sich in den nächsten.
//
// Hier geht es nur um die Fahrt. Was sie kostet, was geladen wird und wann
// ein Kapitän ausläuft, steht in crew.mjs.
// =====================================================================

import * as Sim from '../src/sim/index.js';
import { islandById, nearestPort, DOCK_RADIUS, SAFE_RADIUS } from '../src/world/map.js';
import { courseTo, helm, rayClear, sailTrim, nearestHaven } from '../src/world/nav.js';
import { SHIP_TYPES } from '../src/config/schiffe.js';
import { FLEET_RULES as R } from '../src/config/mannschaft.js';
import { createMerchantHelm } from './merchant.mjs';
import { traitsOf } from './captains.mjs';
import { setCourse, steer } from './autopilot.mjs';
import { NPC_RULES } from './npc.mjs';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const ahead = (s, d) => ({ x: s.x + Math.sin(s.heading) * d, y: s.y - Math.cos(s.heading) * d });

/**
 * ctx: wie bei createNpcs (npc.mjs), dazu updateLoad(ship).
 * presence(owner): { playerId, port } des Spielers, wenn er verbunden ist, sonst null
 * shipOf(playerId): Schiffs-ID auf See oder null
 * onDock(unit, { port, cond, ammo, cargo }), onLost(unit), onWin(unit, { gold, name })
 */
export function createFleet(ctx, { presence = () => null, shipOf = () => null, onDock = () => {}, onLost = () => {}, onWin = () => {} } = {}) {
  const { map, state, lanes } = ctx;
  const merchant = createMerchantHelm(ctx, NPC_RULES);
  const units = new Map();         // Schiffs-ID -> Fahrt { owner, id, role, ... }
  let serial = 0;

  const leaderShip = u => {
    const p = presence(u.owner), s = p && Sim.getShip(state, shipOf(p.playerId));
    return s?.alive ? s : null;
  };
  /** Platz in der Formation: abwechselnd Steuerbord und Backbord neben dem Spieler */
  const placeOf = u => [...units.values()].filter(o => o.owner === u.owner && o.role === 'krieger').indexOf(u);

  /**
   * Auslaufen. o: { owner, id, role, name, ship (siehe crew.js, shipFor), to, cargo, cap, boost, level }
   * to: Zielhafen, beim Kriegskapitän null (er folgt dem Spieler)
   */
  function launch(o) {
    const t = SHIP_TYPES[o.ship.type], isl = islandById(o.ship.port), b = o.boost;
    const war = o.role === 'krieger', leader = war && presence(o.owner);
    const skill = war ? Math.min(1, R.skill + (b.skill ?? 0)) : Math.min(1, 0.3 + (b.seamanship ?? 0));
    const sp = isl.spawns[(serial + 1) % isl.spawns.length], speed = t.speed * (1 + (b.speed ?? 0)) * sailTrim(skill);
    const s = ctx.spawnShip({
      id: `e${++serial}-${o.id}`, team: leader ? `p${leader.playerId}` : war ? `f${o.owner}` : 'haendler', kind: war ? 'player' : 'trader', role: war ? 'kriegskapitaen' : 'handelskapitaen',
      name: `${o.ship.name} (${o.name})`, x: sp.x, y: sp.y, heading: sp.heading, hull: o.ship.type, cap: o.cap, speedMul: speed,
      loadout: { ...o.ship.cond, ammo: { round: o.ship.ammo.rundkugel, chain: o.ship.ammo.kettenkugel, grape: o.ship.ammo.kartaetsche } },
    });
    s.prize = { ransom: !!o.ship.insured };
    if (b.reload) s.reloadMul = 1 + b.reload;
    if (b.board) s.crewMul = 1 + b.board;
    if (b.repair) s.repairMul = 1 + b.repair;
    ctx.hold(s.id).items = { ...o.cargo };
    ctx.updateLoad(s);
    const u = { owner: o.owner, id: o.id, role: o.role, name: o.name, board: !!b.board, shipId: s.id, dest: o.to, from: isl.id, speed, skill, mem: {}, scanT: 0, target: null, seen: false };
    if (!war) {
      u.traits = traitsOf(Math.min(5, 1 + (b.fight ?? 0)), skill);
      u.avoid = () => lanes.hazards(s.gunsFitted);
      merchant.start(u, s);
    }
    units.set(s.id, u);
    return u;
  }

  function dock(u, s, port, events) {
    const c = Sim.shipCondition(s), cargo = Object.fromEntries(Object.entries(ctx.hold(s.id).items).filter(([, n]) => n > 0));
    ctx.removeShip(s.id);
    units.delete(s.id);
    if (u.role === 'haendler') events.push({ type: 'captainDocked', ship: s.id, name: s.name, port, x: s.x, y: s.y, items: cargo });
    onDock(u, { port, cond: { hull: c.hull, rig: c.rig, crew: c.crew }, ammo: { rundkugel: c.ammo?.round ?? 0, kettenkugel: c.ammo?.chain ?? 0, kartaetsche: c.ammo?.grape ?? 0 }, cargo });
  }

  // ------------------------------------------------------------ Kriegskapitän

  /** Wen bekämpft er? Schützen, die Angriffsziele des Spielers und Piraten auf der Jagd nach der Flotte */
  function findTarget(u, s, leader) {
    const now = state.time, center = leader ?? s;
    const friends = state.ships.filter(o => o.alive && o.team === s.team);
    let best = null, bs = Infinity;
    for (const o of state.ships) {
      if (!o.alive || o.team === s.team || o.protected || dist(o, center) > R.engage) continue;
      const shooter = friends.some(f => f.lastHitBy === o.id && now - f.lastHitAt < R.help);
      const attacked = leader && o.lastHitBy === leader.id && now - o.lastHitAt < R.help;
      const hunter = o.kind === 'pirate' && friends.some(f => f.id === o.hunting) && dist(o, s) < 700;
      if (!shooter && !attacked && !hunter) continue;
      const score = dist(o, s) * (o.id === u.target ? 0.7 : 1);          // nicht dauernd wechseln
      if (score < bs) { bs = score; best = o; }
    }
    return best;
  }

  /** Zu einem Hafen segeln, um Inseln herum */
  function sailHome(u, s, port, dt) {
    if (u.pilot?.port !== port) {
      u.pilot = setCourse(map, s, [{ port }], { skill: u.skill });
      if (u.pilot.error) { u.pilot = null; return { rudder: helm(s, courseTo(map, s, islandById(port).port, state.wind, u.mem)), sailSet: 1 }; }
    }
    return steer(u.pilot, map, state, s, dt).cmd;
  }

  function fight(u, s, target, dt) {
    const cmd = Sim.think(state, s.id, target.id, dt, { skill: u.skill }) || { rudder: 0 };
    // Der Enterer will die Mannschaft treffen
    if (u.board && !cmd.ammo && s.ammo !== 'grape' && dist(s, target) < 150 && (s.ammoStock?.grape ?? 1) > 0 && target.crew > target.crewMax * 0.2) cmd.ammo = 'grape';
    const next = ahead(s, 250);
    if (!rayClear(map, s.x, s.y, s.heading, 260) || nearestPort(map, next.x, next.y).dist < SAFE_RADIUS + 60) {
      cmd.rudder = helm(s, courseTo(map, s, target, state.wind, u.mem));
    }
    return cmd;
  }

  /** Neben dem Spieler bleiben */
  function follow(u, s, leader) {
    const n = placeOf(u), side = n % 2 ? -1 : 1, off = R.station * (1 + Math.floor(n / 2));
    const lead = Math.min(8, dist(s, leader) / 20) * leader.speed;
    const post = {
      x: leader.x + Math.cos(leader.heading) * side * off + Math.sin(leader.heading) * lead,
      y: leader.y + Math.sin(leader.heading) * side * off - Math.cos(leader.heading) * lead,
    };
    const d = dist(s, post), front = (s.x - post.x) * Math.sin(leader.heading) - (s.y - post.y) * Math.cos(leader.heading);
    s.speedMul = u.speed * (d > 200 ? 1.15 : 1);           // Rückstand aufholen
    if (d > 160) return { rudder: helm(s, courseTo(map, s, post, state.wind, u.mem)), sailSet: front > 60 ? 0.5 : 1 };
    // Auf Position: gleicher Kurs, zu weit vorn die Segel reffen
    const drift = Math.max(-0.35, Math.min(0.35, ((post.x - s.x) * Math.cos(leader.heading) + (post.y - s.y) * Math.sin(leader.heading)) / 250));
    const want = leader.heading + drift;
    const clear = rayClear(map, s.x, s.y, want, 250);
    return { rudder: helm(s, clear ? want : courseTo(map, s, post, state.wind, u.mem)), sailSet: front > 40 && leader.speed < s.speed ? (leader.sail < 0.1 ? 0 : 0.5) : leader.sail < 0.1 ? 0.5 : 1 };
  }

  function warThink(u, s, dt, events) {
    const p = presence(u.owner), leader = leaderShip(u);
    if (p) s.team = `p${p.playerId}`;
    if (leader) u.seen = true;
    if (s.structure < s.structureMax * R.retreat) u.retreat = true;
    const near = u.pilot?.port ?? nearestHaven(map, s).id;       // nicht unterwegs den Hafen wechseln
    // Wohin, wenn er dem Spieler nicht folgt: zu ihm in den Hafen, sonst in den nächsten
    const goal = u.retreat ? near : leader ? null : p?.port ?? near;
    if (goal && dist(s, islandById(goal).port) < DOCK_RADIUS) { dock(u, s, goal, events); return null; }
    if ((u.scanT -= dt) <= 0) {
      u.scanT = 0.5;
      u.target = (!u.retreat && findTarget(u, s, leader)?.id) || null;
    }
    const target = u.target && Sim.getShip(state, u.target);
    if (target?.alive && !u.retreat) { s.speedMul = u.speed; return fight(u, s, target, dt); }
    if (goal) {
      const cmd = sailHome(u, s, goal, dt);
      if (u.retreat) cmd.repair = 'hull';
      return cmd;
    }
    u.pilot = null;
    const cmd = follow(u, s, leader);
    if (s.structure < s.structureMax * 0.8 || s.leaks) cmd.repair = 'hull';
    else if (s.sails < s.sailsMax * 0.7) cmd.repair = 'rig';
    return cmd;
  }

  /** Kommandos aller Kapitäne für diesen Takt */
  function think(dt, events) {
    const commands = {};
    for (const [id, u] of [...units]) {
      const s = Sim.getShip(state, id);
      if (!s) { units.delete(id); continue; }
      if (!s.alive) continue;
      let cmd;
      if (u.role === 'krieger') cmd = warThink(u, s, dt, events);
      else {
        const harbour = u.state === 'fleeing' ? nearestPort(map, s.x, s.y).island : islandById(u.dest);
        if (dist(s, harbour.port) < DOCK_RADIUS) { dock(u, s, harbour.id, events); continue; }
        cmd = merchant.think(u, s, dt, events);
      }
      if (cmd) commands[id] = cmd;
    }
    return commands;
  }

  return {
    units, launch, think,
    /** Seeweg eines Handelskapitäns zwischen zwei Häfen */
    lane: (from, to, guns) => lanes.route(from, to, guns),
    of: (owner, id) => [...units.values()].find(u => u.owner === owner && u.id === id) ?? null,
    get: shipId => units.get(shipId) ?? null,
    /** Gehört dieses Schiff zur Flotte des Spielers? */
    isOwn(shipId, playerId) { const u = units.get(shipId); return !!u && presence(u.owner)?.playerId === playerId; },
    won: (shipId, win) => onWin(units.get(shipId), win),
    defeated(shipId) {
      const u = units.get(shipId);
      if (!u) return;
      units.delete(shipId);
      onLost(u);
    },
    /** Schiff ohne Folgen aus der Welt nehmen (Gast ist weg) */
    drop(u) { units.delete(u.shipId); ctx.removeShip(u.shipId); },
  };
}
