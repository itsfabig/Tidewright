// =====================================================================
// PIRATENNESTER auf den kleinen Inseln und den Kaps der großen: wo gerade welche sind. Wer dort
// Truppen landet, vertreibt die Bewohner, und nach einer Pause entsteht
// woanders ein neues. Die Landung selbst rechnet server/troops.mjs, sie läuft
// auch weiter, wenn der Spieler nicht da ist. Zahlen: src/config/truppen.js.
//
// Dazu die Piratenfestung auf dem Galgenberg. Sie steht immer am selben Ort.
// Nach einer Eroberung ist die Durchfahrt davor eine Zeit lang ruhig: Das
// steht als eco.fort = { calmUntil } im Wirtschaftszustand und wird mit ihm
// gespeichert. Die Schiffe der Festung fährt npc.mjs.
// =====================================================================

import { NESTS, FORT } from '../src/config/truppen.js';
import { coveById, dangerAt } from '../src/world/map.js';
import { lootOf } from './discoveries.mjs';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Minuten, die das Nadelöhr nach einer Eroberung der Festung noch ruhig ist, sonst 0 */
export const calmLeft = eco => Math.max(0, (eco.fort?.calmUntil ?? 0) - eco.time);

/**
 * ctx: { state, map, eco, random() } wie bei createNpcs. busy(): Inseln, auf denen gerade Truppen von Spielern sind.
 * onFort(besetzt): Festung erobert (false) oder wieder in der Hand der Piraten (true)
 */
export function createNests(ctx, { busy = () => new Set(), onFort = () => {} } = {}) {
  const { state, map, random, eco } = ctx;
  const fort = { level: FORT.level, nest: null, at: 0 };
  const slots = NESTS.slots.map(level => ({ level, nest: null, at: 0 }));
  let serial = 0;
  // Lager gibt es überall. Echte Nester liegen an den Kaps der großen Inseln oder in den Gewässern
  // der starken Piraten, die Festungen nur dort
  const isOuter = i => !!dangerAt(map, i), isCape = i => !!i.land;
  const fits = (i, level) => (level === 1 ? !isOuter(i) : isOuter(i) || (level === 2 && isCape(i)));

  function spawn(slot) {
    const taken = busy(), free = map.coves.filter(i => fits(i, slot.level) && !taken.has(i.id) && !slots.some(s => s.nest?.islet === i.id));
    if (!free.length) { slot.at = state.time + 60; return; }
    settle(slot, free[Math.floor(random() * free.length)].id);
  }
  function settle(slot, islet) {
    const L = NESTS.levels[slot.level];
    slot.nest = { id: `n${++serial}`, islet, level: slot.level, goods: lootOf(NESTS.goods, L.value, random), gold: Math.round(L.gold * (0.8 + 0.4 * random())) };
  }
  /** Die Festung ist wieder besetzt, sobald die Ruhe vorbei ist und keine fremden Truppen mehr dort sind */
  function manFort() {
    fort.at = state.time + 5;
    if (calmLeft(eco) || busy().has(map.fort.id)) return;
    settle(fort, map.fort.id);
    if (eco.fort) { delete eco.fort; onFort(true); }
  }
  const all = () => [...slots, fort];
  const place = islet => { const i = coveById(islet); return { islet, x: i.x, y: i.y, land: { x: i.landing.x, y: i.landing.y } }; };
  const view = n => ({ id: n.id, kind: 'nest', level: n.level, ...place(n.islet) });

  return {
    slots, fort,
    update() {
      for (const s of slots) if (!s.nest && state.time >= s.at) spawn(s);
      if (!fort.nest && state.time >= fort.at) manFort();
    },
    /** Nest, vor dem ein Schiff an dieser Stelle liegt, höchstens r entfernt vom Landeplatz */
    at: (p, r) => all().map(s => s.nest).find(n => n && dist(coveById(n.islet).landing, p) < r) ?? null,
    take(nest) {
      if (nest === fort.nest) { fort.nest = null; fort.at = state.time + 5; return; }
      const s = slots.find(o => o.nest === nest), [a, b] = NESTS.respawn;
      if (s) { s.nest = null; s.at = state.time + a + random() * (b - a); }
    },
    /** Eine Landung ist entschieden */
    raidOver(islet, won) {
      if (islet !== map.fort.id || !won) return;
      eco.fort = { calmUntil: eco.time + FORT.calmMinutes };
      onFort(false);
    },
    /** Zustand der Festung, wenn sie gerade nicht in der Hand der Piraten ist: { calm: Minuten } oder { fight: true }, sonst null */
    fortView() { const calm = calmLeft(eco); return calm ? { calm: Math.ceil(calm) } : fort.nest ? null : { fight: true }; },
    all: () => all().filter(s => s.nest).map(s => view(s.nest)),
    /** Was ein Spieler sieht: alle Nester und sein eigenes Lager an Land */
    seenBy(raid) {
      const list = all().filter(s => s.nest && s.nest.islet !== raid?.islet).map(s => view(s.nest));
      if (raid) list.push({ id: 'lager', kind: 'lager', level: raid.level, state: raid.state, p: +(1 - raid.left / raid.total).toFixed(3), left: Math.ceil(raid.left), men: { ...raid.men }, ...place(raid.islet) });
      return list;
    },
  };
}
