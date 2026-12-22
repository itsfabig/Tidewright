// =====================================================================
// SPARSAME SNAPSHOTS: Der Server schickt von jedem Schiff nur, was sich
// seit dem letzten Snapshot dieser Verbindung geändert hat. Panzerung,
// Masten oder Namen gehen so nur einmal über die Leitung.
//
// Der Browser verlangt das mit ?delta in der Adresse der Verbindung. Wer
// es nicht verlangt (Bots, Tests), bekommt weiter vollständige Schiffe.
//
// Beide Seiten merken sich den letzten Stand. Das klappt, weil über einen
// WebSocket nichts verloren geht und nichts überholt. Eine neue Verbindung
// beginnt auf beiden Seiten leer.
// =====================================================================

/** Millimeter reichen: kürzt 4617.496771561316 auf 4617.497. Die Uhr bleibt genau. */
export const round = (key, v) => (typeof v === 'number' && !Number.isInteger(v) && key !== 'time' ? Math.round(v * 1000) / 1000 : v);

/** Schiff -> { Feld: JSON-Text }. Sehen mehrere Spieler dasselbe Schiff, wird es nur einmal umgewandelt. */
const texts = new WeakMap();
function fieldsOf(ship) {
  let f = texts.get(ship);
  if (!f) {
    f = {};
    for (const k in ship) {
      const text = JSON.stringify(typeof ship[k] === 'number' ? round(k, ship[k]) : ship[k], round);
      if (text !== undefined) f[k] = text;
    }
    texts.set(ship, f);
  }
  return f;
}

/** Server: eine pro Verbindung. encode(msg) -> Text. Schiffe in msg.state.ships danach nicht mehr verändern */
export function createEncoder() {
  let known = new Map();                    // Schiffs-ID -> { Feld: JSON-Text }
  return function encode(msg) {
    const next = new Map(), parts = [];
    for (const ship of msg.state.ships) {
      const old = known.get(ship.id), now = fieldsOf(ship);
      // Fällt ein Feld weg (fern wird nah, Geleit endet), kommt das Schiff noch einmal ganz
      const full = !old || Object.keys(old).some(k => !(k in now));
      const fields = Object.keys(now).filter(k => k !== 'id' && (full || old[k] !== now[k]));
      parts.push(`{"id":${now.id}${full ? ',"full":true' : ''}${fields.map(k => `,${JSON.stringify(k)}:${now[k]}`).join('')}}`);
      next.set(ship.id, now);
    }
    known = next;
    const { ships, ...state } = msg.state;
    const head = JSON.stringify({ ...msg, state }, round);
    return `${head.slice(0, -1)},"ships":[${parts.join(',')}]}`;
  };
}

/** Browser: eine pro Verbindung. decode(msg) setzt msg.state.ships wieder vollständig ein */
export function createDecoder() {
  let known = new Map();
  return function decode(msg) {
    if (!msg.ships) return msg;             // Server ohne sparsame Snapshots
    const next = new Map();
    for (const { full, ...s } of msg.ships) {
      const old = known.get(s.id);
      if (full || old) next.set(s.id, full ? s : { ...old, ...s });
    }
    known = next;
    // Kopie: Die Vorhersage im Browser rechnet auf den Schiffen weiter
    msg.state.ships = structuredClone([...next.values()]);
    delete msg.ships;
    return msg;
  };
}
