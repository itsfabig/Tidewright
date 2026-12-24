// =====================================================================
// TAGESAUFTRÄGE: Regeln ohne Server und ohne DOM. Zahlen: src/config/pve.js.
//
// Gespeichert werden sie als `daily` zusammen mit Werkstätten und Mannschaft
// (server/workshops.mjs): { day, nextId, list: [Auftrag] }
//   Auftrag { id, type, goal, n, gold, goods, done, paid }
//     type    'jagd' (goal Piraten), 'stark' (dazu tier: ab dieser Stufe),
//             'bergung' (goal Stück Treibgut), 'geleit' (from, to, on: beim nächsten Auslaufen)
//     done    erfüllt, die Belohnung liegt bereit · paid  abgeholt
// Neue Aufträge gibt es beim ersten Blick in den Hafen am neuen Tag. Erfüllte,
// noch nicht abgeholte bleiben dabei erhalten.
// =====================================================================

import { DAILY } from '../config/pve.js';
import { GOODS } from '../config/wirtschaft.js';
import { MAP, islandById } from '../world/map.js';
import { seaMiles } from '../world/nav.js';

const HOUR = 3600000, DAY = 24 * HOUR;
/** Kampfkraft je Schiff: Stelle in den Listen von DAILY */
const POWER = { schaluppe: 0, schoner: 0, fleute: 0, brigg: 1, korvette: 1, fregatte: 2, schwer: 3 };
const TYPES = ['jagd', 'geleit', 'bergung', 'stark'];
const TIER = ['', 'I', 'II', 'III', 'IV'];
const portName = id => islandById(id)?.name ?? id;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const round5 = n => Math.max(5, Math.round(n / 5) * 5);

export const dayOf = ms => Math.floor((ms - DAILY.resetHour * HOUR) / DAY);
/** Zeitpunkt (ms), ab dem es neue Aufträge gibt */
export const nextReset = ms => (dayOf(ms) + 1) * DAY + DAILY.resetHour * HOUR;

/** Drei neue Aufträge. port: Hafen, in dem der Spieler liegt, hull: sein Schiff */
function draw(d, port, hull, random) {
  const power = POWER[hull] ?? 0, pick = a => a[Math.floor(random() * a.length)];
  const used = new Set();
  const add = (type, gold, goods, more) => {
    const item = pick(DAILY.rewards.filter(i => !used.has(i)));
    used.add(item);
    d.list.push({ id: d.nextId++, type, goal: 1, n: 0, gold: round5(gold), goods: { [item]: Math.max(1, Math.round(goods / GOODS[item].base)) }, done: false, paid: false, ...more });
  };
  const J = DAILY.jagd, B = DAILY.bergung, S = DAILY.stark, G = DAILY.geleit;
  add('jagd', J.goal[power] * J.gold, J.goal[power] * J.goods, { goal: J.goal[power] });
  const to = pick(MAP.islands.filter(i => i.id !== port)), km = seaMiles(MAP, port, to.id) / 1000;
  add('geleit', G.base.gold + km * G.gold, G.base.goods + km * G.goods, { from: port, to: to.id, on: false });
  // Eine Schaluppe schickt niemand gegen starke Gegner
  if (power && random() < 0.5) add('stark', S.gold[S.tier[power]], S.goods[S.tier[power]], { tier: S.tier[power] });
  else add('bergung', B.goal[power] * B.gold, B.goal[power] * B.goods, { goal: B.goal[power] });
}

/** Neuer Tag? Dann neue Aufträge in all.daily. Rückgabe: true, wenn sich etwas geändert hat */
export function rollDaily(all, { now, port, hull, random = Math.random }) {
  const day = dayOf(now), old = all.daily;
  if (old && day <= old.day) return false;
  const d = { day, nextId: old?.nextId ?? 1, list: (old?.list ?? []).filter(j => j.done && !j.paid) };
  draw(d, port, hull, random);
  all.daily = d;
  return true;
}

/**
 * Fortschritt eintragen. what: { win: Stufe } | { loot: Stück } | { convoy: Auftrags-ID }
 * Rückgabe: Aufträge, bei denen sich etwas getan hat
 */
export function progress(daily, what) {
  const moved = [];
  for (const j of daily?.list ?? []) {
    if (j.done) continue;
    const add = j.type === 'jagd' ? (what.win ? 1 : 0)
      : j.type === 'stark' ? (what.win >= j.tier ? 1 : 0)
        : j.type === 'bergung' ? what.loot ?? 0
          : what.convoy === j.id ? 1 : 0;
    if (!add) continue;
    j.n = Math.min(j.goal, j.n + add);
    j.done = j.n >= j.goal;
    moved.push(j);
  }
  return moved;
}

/** Was ist zu tun? */
export function titleOf(j) {
  if (j.type === 'jagd') return j.goal === 1 ? 'Besiege einen Piraten' : `Besiege ${j.goal} Piraten`;
  if (j.type === 'stark') return `Besiege einen Piraten ab Stufe ${TIER[j.tier]}`;
  if (j.type === 'bergung') return `Berge ${j.goal} Stück Treibgut`;
  return `Bring einen Händler sicher nach ${portName(j.to)}`;
}
/** Wie geht das? */
export function hintOf(j) {
  if (j.type === 'jagd') return 'Jede Stufe zählt. Die kleinen kreuzen an den Handelswegen beider Reiche.';
  if (j.type === 'stark') return j.tier >= 3 ? 'Stufe III und IV lauern in den rot markierten Gewässern der Seekarte.' : 'Stufe II kreuzt an den Handelswegen, die stärkeren in den rot markierten Gewässern.';
  if (j.type === 'bergung') return 'Segle über die Kisten besiegter Schiffe oder birg ein Wrack. Es zählt, was in den Laderaum passt.';
  return `Er wartet in ${portName(j.from)} und läuft mit dir aus. Bleib in seiner Nähe und halte Piraten fern.`;
}

/** Aufträge aus gespeicherten Daten, Unsinn wird verworfen */
export function restoreDaily(d) {
  if (!d || !Number.isInteger(d.day) || !Array.isArray(d.list)) return null;
  const int = (v, lo, hi, or) => (Number.isInteger(v) && v >= lo && v <= hi ? v : or);
  const list = [];
  for (const j of d.list.slice(0, 30)) {
    if (!TYPES.includes(j?.type) || !int(j.id, 1, 1e9) || !int(j.goal, 1, 1000)) continue;
    if (j.type === 'geleit' && !(islandById(j.from) && islandById(j.to))) continue;
    if (j.type === 'stark' && !int(j.tier, 1, 4)) continue;
    const goods = Object.fromEntries(Object.entries(j.goods ?? {}).filter(([i, n]) => Object.hasOwn(GOODS, i) && int(n, 1, 1000)));
    list.push({ id: j.id, type: j.type, goal: j.goal, n: int(j.n, 0, j.goal, 0), gold: int(j.gold, 0, 5000, 0), goods, done: j.done === true, paid: j.paid === true,
      ...(j.type === 'geleit' ? { from: j.from, to: j.to, on: j.on === true } : j.type === 'stark' ? { tier: j.tier } : {}) });
  }
  return { day: d.day, nextId: Math.max(int(d.nextId, 1, 1e9, 1), ...list.map(j => j.id + 1)), list };
}
