// =====================================================================
// HAFENLAGER: Wie viel Ware passt in das eigene Lager eines Hafens?
//
// Reine Logik ohne DOM und Netzwerk, läuft im Browser und im Server. Jeder
// Hafen hat eine eigene Stufe, gemerkt als { [Hafen]: Stufe } bei den
// Werkstätten des Spielers. Es zählt dieselbe Ware wie im Laderaum,
// Munition und Proviant brauchen keinen Platz.
//
// Die Grenze gilt nur für Ware, die der Spieler selbst hineinlegt oder kauft.
// Was ein Kapitän bringt, Beute und Belohnungen kommen immer an, auch wenn das
// Lager dann überfüllt ist. So geht nie etwas verloren.
// =====================================================================

import { DEPOT } from '../config/lager.js';
import { isCargo } from '../world/economy.js';
import { MAP } from '../world/map.js';

export { DEPOT };

/** Gespeicherte Stufen, Unsinn wird verworfen */
export function restoreDepots(d) {
  const out = {};
  for (const { id } of MAP.islands) {
    const n = d?.[id];
    if (Number.isInteger(n) && n > 0) out[id] = Math.min(n, DEPOT.levels.length);
  }
  return out;
}

export const depotLevel = (depots, port) => depots?.[port] ?? 0;
export const depotCapacity = (depots, port) => DEPOT.levels[depotLevel(depots, port) - 1]?.capacity ?? DEPOT.free;
/** Nächste Stufe { level, capacity, gold } oder null, wenn alles gekauft ist */
export function nextDepot(depots, port) {
  const n = depotLevel(depots, port), next = DEPOT.levels[n];
  return next ? { level: n + 1, ...next } : null;
}

/** Belegte Plätze. items: Ware des Spielers aus dem Profil ({ type, port, quantity }) */
export const depotUsed = (items, port) => (items ?? []).filter(i => i.port === port && isCargo(i.type)).reduce((a, i) => a + i.quantity, 0);
export const depotRoom = (depots, items, port) => Math.max(0, depotCapacity(depots, port) - depotUsed(items, port));
