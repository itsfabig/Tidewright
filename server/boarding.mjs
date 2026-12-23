// =====================================================================
// TRUPPEN AUF SEE: Entern, Landen, Abholen und die Fahrt der Prisen.
// Zahlen: src/config/truppen.js, Kampfregeln: src/army/troops.js.
//
//  * Entern: längsseits an einen angeschlagenen Gegner. Einige Sekunden wird an
//    Deck gekämpft, beide Schiffe liegen solange fest und schießen nicht.
//  * Wer gewinnt, bekommt das Schiff samt ganzer Ladung. Eine kleine
//    Prisenmannschaft segelt es in den nächsten Hafen, unterwegs kann es
//    wieder verloren gehen. Dort liegt es als Wrack, bis der Spieler es herrichtet
//    oder zerlegt (server/troops.mjs).
//  * Landen und Abholen an den Piratennestern (server/nests.mjs).
// Was der Spieler gerade tun kann, steht als `action` in jedem Snapshot. Der
// Browser schickt nur „los“, ob es geht, entscheidet immer der Server.
// =====================================================================

import { randomUUID } from 'node:crypto';
import * as Sim from '../src/sim/index.js';
import { BOARDING as B, PRIZE, NESTS, TROOPS } from '../src/config/truppen.js';
import { SHIP_TYPES } from '../src/config/schiffe.js';
import * as Army from '../src/army/troops.js';
import { coveById, nearestPort, safeZoneAt, DOCK_RADIUS } from '../src/world/map.js';
import { nearestHaven } from '../src/world/nav.js';
import { createMerchantHelm } from './merchant.mjs';
import { NPC_RULES } from './npc.mjs';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const total = items => Object.values(items).reduce((a, n) => a + n, 0);
const HINT_RANGE = 260;          // ab hier sagt die Anzeige, was zum Entern noch fehlt

/** Anschluss an die Armee der Spieler (server/troops.mjs), ohne ihn (Tests der Welt) kämpfen nur die Truppen aus launch() */
const NO_ARMY = { changed() {}, known: () => true, raidOf: () => null, islets: () => new Set(), land: () => false, pickUp: () => null, prize() {}, news() {} };

/**
 * ctx: wie bei createNpcs (npc.mjs). crewOf(playerId): { ship, voyage } auf See oder null.
 * voyageOf(shipId): Fahrt des Spielers auf diesem Schiff oder null. isFriend(shipId, playerId): Schiff seiner eigenen Flotte
 */
export function createBoarding(ctx, { nests, crewOf, voyageOf, isFriend = () => false, army = NO_ARMY }) {
  const { state, map, random } = ctx;
  const merchant = createMerchantHelm(ctx, NPC_RULES);
  const fights = new Map();        // Schiff des Angreifers -> { playerId, target, t }
  const paused = new Map();        // Schiff des Angreifers -> Zeit, ab der es wieder entern darf
  const prizes = new Map();        // Schiffs-ID -> Fahrt der Prise
  let serial = 0;

  const menOf = v => v?.troops ?? {};
  const defence = s => Army.defenceOf(s, menOf(voyageOf(s.id)));
  const reach = (a, b) => (Sim.formOf(a).length + Sim.formOf(b).length) / 2 + B.gap;
  const weak = s => { const w = s.kind === 'trader' ? B.weakTrader : B.weak; return s.structure < s.structureMax * w.hull || s.crew < s.crewMax * w.crew; };
  const safe = s => s.protected || !!safeZoneAt(map, s.x, s.y);
  const held = id => fights.has(id) || [...fights.values()].some(f => f.target === id);

  /** Was fehlt noch zum Entern? Text oder null, wenn es losgehen kann */
  function whyNot(s, o) {
    if ((paused.get(s.id) ?? 0) > state.time) return 'Deine Leute sammeln sich noch.';
    if (!weak(o)) return `Noch zu stark. Rumpf oder Mannschaft muss unter ${Math.round((o.kind === 'trader' ? B.weakTrader : B.weak).crew * 100)} %.`;
    if (dist(s, o) > reach(s, o)) return 'Näher heran, längsseits gehen.';
    const vx = Math.sin(s.heading) * s.speed - Math.sin(o.heading) * o.speed, vy = Math.cos(s.heading) * s.speed - Math.cos(o.heading) * o.speed;
    if (Math.hypot(vx, vy) > B.speed) return 'Zu schnell. Pass deine Fahrt an.';
    return null;
  }

  /** Liegt das Schiff richtig vor dem Landeplatz? Rückgabe: Text, was noch fehlt, oder null */
  function ashore(s, islet) {
    if (dist(s, coveById(islet).landing) > NESTS.radius) return 'Näher an den Strand.';
    return Math.abs(s.speed) > NESTS.speed ? 'Segel streichen und anhalten.' : null;
  }

  /** Was können die Truppen dieses Spielers gerade tun? */
  function actionOf(playerId) {
    const c = crewOf(playerId);
    if (!c?.ship.alive || held(c.ship.id)) return null;
    const { ship: s, voyage: v } = c, men = menOf(v), n = Army.sizeOf(men), raid = army.raidOf(v.captain);
    if (raid && raid.state !== 'kampf' && dist(s, coveById(raid.islet).landing) < NESTS.radius * 3) {
      const h = ctx.hold(s.id), full = n >= Army.roomAboard(v.hull) && total(h.items) >= h.cap && !raid.gold;
      const why = ashore(s, raid.islet) ?? (full ? 'Kein Platz mehr an Bord.' : null);
      return { kind: 'abholen', name: coveById(raid.islet).name, men: Army.sizeOf(raid.men), goods: total(raid.goods), ready: !why, why };
    }
    if (!n) return null;
    const own = Army.strengthOf(men), nest = nests?.at(s, NESTS.radius * 3);
    if (nest) {
      const L = NESTS.levels[nest.level], why = raid ? 'Deine Truppen sind schon woanders an Land.' : ashore(s, nest.islet);
      return { kind: 'landen', name: `${L.name} auf ${coveById(nest.islet).name}`, level: nest.level, own, enemy: L.strength, odds: Army.odds(own, L.strength), minutes: L.minutes, ready: !why, why };
    }
    let best = null, bd = HINT_RANGE;
    for (const o of state.ships) {
      const d = dist(o, s);
      if (d < bd && o.alive && o.team !== s.team && !safe(o) && !isFriend(o.id, playerId)) { bd = d; best = o; }
    }
    if (!best || safe(s)) return null;
    const enemy = defence(best), why = whyNot(s, best), force = Army.boardingStrength(men, best), level = Army.levelFor(best);
    const need = Army.TIERS.some(t => t < level && men[t]) ? TROOPS[level].name : null;        // zu schlecht ausgebildet für dieses Schiff
    return { kind: 'entern', target: best.id, name: best.name, own: Math.round(force), enemy: Math.round(enemy), odds: Army.odds(force, enemy), need, ready: !why, why };
  }

  /** Der Spieler gibt den Befehl. Neue Ereignisse landen in `events`. */
  function order(playerId, events) {
    const a = actionOf(playerId);
    if (!a?.ready) return false;
    const { ship: s, voyage: v } = crewOf(playerId);
    if (a.kind === 'entern') {
      fights.set(s.id, { playerId, target: a.target, t: 0 });
      s.salvo = null;
      events.push({ type: 'boarding', ship: a.target, by: s.id, x: s.x, y: s.y });
    } else if (a.kind === 'landen') {
      const nest = nests.at(s, NESTS.radius), men = menOf(v);
      if (!army.land(v.captain, v.shipDbId, nest, men)) return false;
      nests.take(nest);
      v.troops = {};
      events.push({ type: 'landing', ship: s.id, islet: nest.islet, x: s.x, y: s.y, men: Army.sizeOf(men) });
    } else {
      const h = ctx.hold(s.id), got = army.pickUp(v.captain, { men: Army.roomAboard(v.hull) - Army.sizeOf(menOf(v)), goods: h.cap - total(h.items) });
      if (!got) return false;
      for (const [i, n] of Object.entries(got.goods)) h.items[i] = (h.items[i] ?? 0) + n;
      ctx.updateLoad(s);
      v.gold += got.gold;
      setMen(v, Army.addMen(menOf(v), got.men));
      events.push({ type: 'pickup', ship: s.id, x: s.x, y: s.y, men: Army.sizeOf(got.men), items: got.goods, gold: got.gold });
    }
    return true;
  }

  function setMen(v, men) {
    v.troops = men;
    army.changed(v.captain, v.shipDbId, men);
  }

  /** Kampf an Deck entschieden */
  function decide(f, s, o, v, events) {
    const men = menOf(v), theirs = voyageOf(o.id), result = Army.fight(Army.boardingStrength(men, o), defence(o), random);
    const left = Army.thin(men, result.left);
    setMen(v, left);
    const fell = Army.sizeOf(men) - Army.sizeOf(left);
    if (result.win) {
      if (theirs) theirs.troops = {};
      o.lastHitBy = s.id; o.lastHitAt = state.time;
      Object.assign(o, { alive: false, struck: true, sinkT: 0, cause: 'Geentert', salvo: null });
      events.push({ type: 'captured', ship: o.id, by: s.id, x: o.x, y: o.y, name: o.name, fell });
      return;
    }
    if (theirs) setMen(theirs, Army.thin(menOf(theirs), result.enemy));
    o.crew *= result.enemy;
    paused.set(s.id, state.time + B.pause);
    events.push({ type: 'repelled', ship: o.id, by: s.id, x: o.x, y: o.y, name: o.name, fell });
  }

  /** Eroberte Schiffe übernehmen. Ladung und Zustand gehen auf die Prise über. */
  function takePrize(byShip, o, cargo) {
    const by = Sim.getShip(state, byShip), v = voyageOf(byShip);
    if (!by || !v) return null;
    const p = o.prize ?? {}, type = p.type ?? o.hull, t = SHIP_TYPES[type], cond = Sim.shipCondition(o);
    const name = (p.name ?? o.name).replace(/ \(.*\)$/, '');
    const s = ctx.spawnShip({
      id: `b${++serial}`, team: by.team, kind: 'trader', role: 'prise', name: `${name} (Prise)`, x: o.x, y: o.y, heading: o.heading, hull: type,
      cap: Math.max(total(cargo), t.cargoCapacity), speedMul: t.speed * PRIZE.speed,
      // Notdürftig geflickt, damit sie es in den Hafen schafft
      loadout: { hull: Math.max(30, cond.hull), rig: Math.max(40, cond.rig), crew: t.crewMax * PRIZE.crew },
    });
    ctx.hold(s.id).items = { ...cargo };
    ctx.updateLoad(s);
    const u = { shipId: s.id, captain: v.captain, store: v.store, team: by.team, name, type, keep: !p.ransom && !p.gift, ransom: p.ransom ? Math.round(t.price * PRIZE.ransom) : 0,
      dest: nearestHaven(map, s).id, traits: { fights: false, strikeHull: 0.08, strikeCrew: 0, combat: 0.3 } };
    merchant.start(u, s);
    prizes.set(s.id, u);
    return s;
  }

  function sailPrizes(dt, events, commands) {
    for (const [id, u] of [...prizes]) {
      const s = Sim.getShip(state, id);
      if (!s || !army.known(u.captain)) { prizes.delete(id); if (s) ctx.removeShip(id); continue; }
      if (!s.alive) continue;
      const port = nearestPort(map, s.x, s.y);
      if (port.dist < DOCK_RADIUS) {
        prizes.delete(id);
        army.prize(u.captain, u.store, { key: randomUUID(), type: u.keep ? u.type : null, name: u.name, port: port.island.id, goods: { ...ctx.hold(id).items }, gold: u.ransom });
        events.push({ type: 'prizeDocked', ship: id, port: port.island.id, x: s.x, y: s.y, name: u.name });
        ctx.removeShip(id);
        continue;
      }
      const cmd = merchant.think(u, s, dt, events);
      if (cmd) commands[id] = cmd;
    }
  }

  return {
    fights, prizes, order, actionOf, takePrize, held,
    /** Einmal je Takt, vor der Simulation: Prisen steuern, Enternde festhalten, Kämpfe entscheiden */
    think(dt, commands, events) {
      nests?.update();
      sailPrizes(dt, events, commands);
      for (const [id, f] of [...fights]) {
        const s = Sim.getShip(state, id), o = Sim.getShip(state, f.target), v = voyageOf(id);
        if (!s?.alive || !o?.alive || !v || dist(s, o) > reach(s, o) + 25) { fights.delete(id); continue; }
        for (const x of [s, o]) { commands[x.id] = { rudder: 0, sailSet: 0 }; x.speed *= Math.max(0, 1 - 2 * dt); }
        if ((f.t += dt) < B.seconds) continue;
        fights.delete(id);
        decide(f, s, o, v, events);
      }
    },
    isOwn: (shipId, playerId) => { const u = prizes.get(shipId); return !!u && (u.team === `p${playerId}` || (u.captain != null && crewOf(playerId)?.voyage.captain === u.captain)); },
    /** Prise unterwegs versenkt oder zurückerobert */
    defeated(shipId) {
      const u = prizes.get(shipId);
      if (!u) return;
      prizes.delete(shipId);
      army.news(u.captain, `Deine Prise ${u.name} hat es nicht in den Hafen geschafft.`, { bad: true, title: 'Prise verloren' });
    },
    /** Anzeige für den Snapshot */
    view(playerId) {
      const c = crewOf(playerId);
      if (!c) return null;
      const f = fights.get(c.ship.id), men = menOf(c.voyage), attacker = [...fights].find(([, o]) => o.target === c.ship.id);
      return { men, n: Army.sizeOf(men), action: actionOf(playerId),
        fight: f ? { p: +(f.t / B.seconds).toFixed(2), name: Sim.getShip(state, f.target)?.name ?? '' } : null,
        attacked: attacker ? { p: +(attacker[1].t / B.seconds).toFixed(2), name: Sim.getShip(state, attacker[0])?.name ?? '' } : null };
    },
  };
}
