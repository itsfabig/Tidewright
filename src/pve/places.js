// =====================================================================
// VERBORGENE ORTE, die ein Kapitän schon entdeckt hat. Gespeichert werden
// sie als `places` mit seinen Werkstätten (server/workshops.mjs):
//   { [Ort]: { at, next } }
//   at    Zeitpunkt der Entdeckung in ms
//   next  ab dann ist dort wieder etwas zu holen (0 = sofort)
// Orte: MAP.hidden, Zahlen: PLACES in src/config/entdeckungen.js.
// =====================================================================

import { PLACES } from '../config/entdeckungen.js';

/** Gespeicherte Orte, Unsinn wird verworfen */
export function restorePlaces(d) {
  const time = v => (Number.isFinite(v) && v > 0 ? v : 0);
  return Object.fromEntries(Object.keys(PLACES).filter(id => time(d?.[id]?.at)).map(id => [id, { at: d[id].at, next: time(d[id].next) }]));
}
