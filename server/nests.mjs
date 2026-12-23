// =====================================================================
// PIRATENNESTER auf den kleinen Inseln und den Kaps der großen: wo gerade welche sind. Wer dort
// Truppen landet, vertreibt die Bewohner, und nach einer Pause entsteht
// woanders ein neues. Die Landung selbst rechnet server/troops.mjs, sie läuft
// auch weiter, wenn der Spieler nicht da ist. Zahlen: src/config/truppen.js.
// =====================================================================

import { NESTS } from '../src/config/truppen.js';
import { coveById, dangerAt } from '../src/world/map.js';
import { lootOf } from './discoveries.mjs';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** ctx: { state, map, random() } wie bei createNpcs. busy(): Inseln, auf denen gerade Truppen von Spielern sind */
export function createNests(ctx, { busy = () => new Set() } = {}) {
  const { state, map, random } = ctx;
  const slots = NESTS.slots.map(level => ({ level, nest: null, at: 0 }));
  let serial = 0;
  // Lager gibt es überall. Echte Nester liegen an den Kaps der großen Inseln oder in den Gewässern
  // der starken Piraten, die Festungen nur dort
  const isOuter = i => !!dangerAt(map, i), isCape = i => !!i.land;
  const fits = (i, level) => (level === 1 ? !isOuter(i) : isOuter(i) || (level === 2 && isCape(i)));

  function spawn(slot) {
    const taken = busy(), free = map.coves.filter(i => fits(i, slot.level) && !taken.has(i.id) && !slots.some(s => s.nest?.islet === i.id));
    if (!free.length) { slot.at = state.time + 60; return; }
    const L = NESTS.levels[slot.level];
    slot.nest = { id: `n${++serial}`, islet: free[Math.floor(random() * free.length)].id, level: slot.level,
      goods: lootOf(NESTS.goods, L.value, random), gold: Math.round(L.gold * (0.8 + 0.4 * random())) };
  }
  const place = islet => { const i = coveById(islet); return { islet, x: i.x, y: i.y, land: { x: i.landing.x, y: i.landing.y } }; };
  const view = n => ({ id: n.id, kind: 'nest', level: n.level, ...place(n.islet) });

  return {
    slots,
    update() { for (const s of slots) if (!s.nest && state.time >= s.at) spawn(s); },
    /** Nest, vor dem ein Schiff an dieser Stelle liegt, höchstens r entfernt vom Landeplatz */
    at: (p, r) => slots.map(s => s.nest).find(n => n && dist(coveById(n.islet).landing, p) < r) ?? null,
    take(nest) {
      const s = slots.find(o => o.nest === nest), [a, b] = NESTS.respawn;
      if (s) { s.nest = null; s.at = state.time + a + random() * (b - a); }
    },
    all: () => slots.filter(s => s.nest).map(s => view(s.nest)),
    /** Was ein Spieler sieht: alle Nester und sein eigenes Lager an Land */
    seenBy(raid) {
      const list = slots.filter(s => s.nest && s.nest.islet !== raid?.islet).map(s => view(s.nest));
      if (raid) list.push({ id: 'lager', kind: 'lager', level: raid.level, state: raid.state, p: +(1 - raid.left / raid.total).toFixed(3), left: Math.ceil(raid.left), men: { ...raid.men }, ...place(raid.islet) });
      return list;
    },
  };
}
