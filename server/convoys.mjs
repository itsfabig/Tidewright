// =====================================================================
// GELEITSCHUTZ auf See: Händler, die neben einem Spieler auslaufen und
// die er sicher ans Ziel bringen soll (Tagesauftrag, src/pve/daily.js).
//
// Der Händler segelt selbst (merchant.mjs) und flieht vor Piraten in die
// nächste Schutzzone, danach fährt er weiter. Er gehört zum Team des
// Spielers: Dessen Kugeln treffen ihn nicht, und seine Kriegskapitäne
// verteidigen ihn mit. Der Laderaum ist leer, damit niemand mit
// abgesprochenen Überfällen Ware aus dem Nichts holt.
// =====================================================================

import * as Sim from '../src/sim/index.js';
import { islandById, DOCK_RADIUS, SAFE_RADIUS } from '../src/world/map.js';
import { CONVOY as C } from '../src/config/pve.js';
import { createMerchantHelm } from './merchant.mjs';
import { NPC_RULES } from './npc.mjs';

const NAMES = ['Gute Fahrt', 'Morgenröte', 'Drei Brüder', 'Zuversicht', 'Kleine Johanna', 'Sankt Nikolaus'];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * ctx: wie bei createNpcs (npc.mjs). shipOf(playerId): Schiffs-ID auf See oder null.
 * joined(playerId): Ist der Spieler noch verbunden?
 * onEnd({ playerId, job, ok, reason }): reason bei Misserfolg 'verloren' oder 'allein'
 */
export function createConvoys(ctx, { shipOf, joined, onEnd = () => {} }) {
  const { map, state } = ctx;
  const merchant = createMerchantHelm(ctx, NPC_RULES);
  const units = new Map();         // Schiffs-ID -> Fahrt
  let serial = 0;

  /** Händler neben dem Schiff des Spielers in die Welt setzen. Rückgabe: Schiffs-ID oder null */
  function launch(playerId, { job, from, to }) {
    if ([...units.values()].some(u => u.playerId === playerId)) return null;
    const lead = Sim.getShip(state, shipOf(playerId)), isl = islandById(from);
    if (!lead || !islandById(to)) return null;
    // Die nächste Ausfahrt, in der nicht der Spieler selbst liegt
    const sp = isl.spawns.filter(p => dist(p, lead) > 120).sort((a, b) => dist(a, lead) - dist(b, lead))[0];
    const s = ctx.spawnShip({
      id: `g${++serial}`, team: lead.team, kind: 'trader', role: 'geleit', name: `Schoner ${NAMES[serial % NAMES.length]} (Geleit)`,
      x: sp.x, y: sp.y, heading: sp.heading, hull: C.hull, crew: C.crew, guns: C.guns, cap: 80, speedMul: C.speed,
    });
    const u = { playerId, job, dest: to, shipId: s.id, traits: C.traits, seconds: 0, near: 0 };
    merchant.start(u, s);
    units.set(s.id, u);
    return s.id;
  }

  function end(u, ok, reason = null) {
    units.delete(u.shipId);
    onEnd({ playerId: u.playerId, job: u.job, ok, reason });
  }

  function think(dt, events) {
    const commands = {};
    for (const [id, u] of [...units]) {
      const s = Sim.getShip(state, id);
      if (!s) { units.delete(id); continue; }
      if (!s.alive) continue;
      if (!joined(u.playerId)) { units.delete(id); ctx.removeShip(id); continue; }
      const goal = islandById(u.dest).port, lead = Sim.getShip(state, shipOf(u.playerId));
      u.seconds += dt;
      // Wer am Ziel kurz vor ihm einläuft, hat ihn auch begleitet
      if (lead ? lead.alive && dist(lead, s) < C.guard : dist(s, goal) < SAFE_RADIUS * 2) u.near += dt;
      if (dist(s, goal) < DOCK_RADIUS) {
        events.push({ type: 'convoyDocked', ship: id, name: s.name, port: u.dest, x: s.x, y: s.y });
        ctx.removeShip(id);
        const ok = u.near >= u.seconds * C.share;
        end(u, ok, ok ? null : 'allein');
        continue;
      }
      const cmd = merchant.think(u, s, dt, events);
      if (cmd) commands[id] = cmd;
    }
    return commands;
  }

  return {
    units, launch, think,
    isOwn: (shipId, playerId) => units.get(shipId)?.playerId === playerId,
    of: playerId => [...units.values()].find(u => u.playerId === playerId) ?? null,
    defeated(shipId) { const u = units.get(shipId); if (u) end(u, false, 'verloren'); },
  };
}
