// =====================================================================
// SICHERE SEEWEGE für die Kapitäne, die Spieler anheuern (captains.mjs) oder
// anstellen (fleet.mjs): Sie kennen die Orte, die auf jeder Seekarte rot
// umrandet sind, und hören in den Häfen von frischen Überfällen. Darum machen
// sie einen Bogen, solange der Umweg nicht zu groß wird.
//
//   Gewässer der starken Piraten und das Nadelöhr   am meisten gemieden. Ist die
//       Piratenfestung erobert, ist das Gewässer davor ruhig und der Weg frei
//   Reviere der kleinen Piraten   weniger. Wer mehr Kanonen hat als sie, fährt hindurch
//   Überfälle der letzten Minuten (ctx.dangerZones)
//
// Riffe umfährt der Seeweg (nav.js) ohnehin. Die Gewichte stehen als CAUTION
// in src/config/kapitaene.js.
// =====================================================================

import { islandById, dangerAt } from '../src/world/map.js';
import { seaRoute } from '../src/world/nav.js';
import { CAUTION as C } from '../src/config/kapitaene.js';
import { calmLeft } from './nests.mjs';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Überfall merken. Treffer dicht beieinander sind derselbe Überfall */
export function noteRaid(zones, at, until) {
  const known = zones.find(z => dist(z, at) < C.sameRaid);
  if (known) known.until = Math.max(known.until, until);
  else zones.push({ x: at.x, y: at.y, until });
}

/** ctx: { state, map, eco, dangerZones } wie bei createNpcs (npc.mjs) */
export function createLanes({ state, map, eco, dangerZones }) {
  let known = '', lists = {}, routes = new Map();

  /** Gemiedene Orte für ein Schiff mit so vielen Kanonen je Seite. Solange sich nichts ändert, ist es dieselbe Liste */
  function hazards(guns = 0) {
    const calm = calmLeft(eco) > 0, raids = dangerZones.filter(z => z.until > state.time);
    const now = `${calm} ${raids.map(z => `${z.x},${z.y}`).join(' ')}`;
    if (now !== known) { known = now; lists = {}; routes = new Map(); }
    const armed = guns > C.smallGuns;
    if (lists[armed]) return lists[armed];
    const quiet = calm ? dangerAt(map, map.fort.landing) : null;
    return lists[armed] = [
      ...map.dangerWaters.filter(w => w !== quiet).map(w => ({ ...w, w: C.strong })),
      ...(calm ? [] : [{ ...map.narrows, w: C.narrows }]),
      ...(armed ? [] : map.pirateWaters.map(w => ({ ...w, w: C.small }))),
      ...raids.map(z => ({ x: z.x, y: z.y, r: C.raidRadius, w: C.raid })),
    ];
  }

  /** Seeweg zwischen zwei Häfen, wie ihn so ein Kapitän heute fährt: { path, length } */
  function route(from, to, guns = 0) {
    const avoid = hazards(guns), key = `${from}>${to} ${guns > C.smallGuns}`;
    if (!routes.has(key)) {
      const start = islandById(from).port, path = from === to ? [] : seaRoute(map, start, islandById(to).port, avoid);
      routes.set(key, { path, length: path.reduce((sum, p, i) => sum + dist(p, i ? path[i - 1] : start), 0) });
    }
    return routes.get(key);
  }

  return { hazards, route };
}
