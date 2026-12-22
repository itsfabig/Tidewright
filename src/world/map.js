// =====================================================================
// SEEKARTE der offenen Welt: Größe, Inseln, Häfen, Schutzzonen und
// Ausfahrten. Reine Daten plus kleine Hilfsfunktionen, kein DOM.
// Wird von Simulation (Land), Server (Häfen, NPCs), Browser (Grafik,
// Karte) und Bots gleichermaßen benutzt.
//
// Koordinaten wie in der Simulation: x nach Osten, y nach Süden.
// Die Karte ist 8200 x 8200 Einheiten groß. Eine Fregatte schafft bei
// gutem Wind etwa 14 Einheiten pro Sekunde, von Rand zu Rand dauert es
// also knapp 10 Minuten. Die Häfen liegen 2900 bis 5000 Einheiten auseinander.
// Wie viel Gold ein Kapitän pro Stunde verdient, hängt stark an diesen
// Abständen: nach Änderungen mit npm run spieler nachmessen.
// =====================================================================

export const MAP_ID = 'karibik';

/** Radius um die Hafeneinfahrt: wer hineinsegelt, läuft ein */
export const DOCK_RADIUS = 120;
/** Schutzzone um die Hafeneinfahrt: hier kann niemand schießen oder getroffen werden */
export const SAFE_RADIUS = 650;

// Fünf Inseln im Kreis um die offene See in der Mitte. `blobs` sind
// Kreise relativ zur Inselmitte, aus denen die Küste besteht (Land für
// die Simulation, Form für die Grafik). Der Hafen liegt auf der Seite,
// die zur Kartenmitte zeigt.
const ISLAND_DEFS = [
  {
    id: 'port_royal', name: 'Port Royal', character: 'Hauptstadt: Rum, Zigarren, Kleidung, Proviant',
    x: 4100, y: 1150, blobs: [[0, 0, 420], [-330, -140, 260], [300, -170, 240], [80, -330, 200]],
    color: '#6f9a4a',
  },
  {
    id: 'eichenholm', name: 'Eichenholm', character: 'Holzinsel: Holz, Planken, Hanf, Rumpfteile',
    x: 6910, y: 3240, blobs: [[0, 0, 380], [240, -260, 250], [260, 230, 230], [-60, 330, 180]],
    color: '#3f7a3a',
  },
  {
    id: 'eisenfels', name: 'Eisenfels', character: 'Schmiede: Erz, Eisen, Kanonen, Werkzeug, Kugeln',
    x: 5860, y: 6640, blobs: [[0, 0, 360], [260, 200, 240], [-120, 300, 220], [320, -80, 170]],
    color: '#7d7a62',
  },
  {
    id: 'zuckerbucht', name: 'Zuckerbucht', character: 'Plantagen: Zucker, Tabak, Baumwolle, Getreide',
    x: 2340, y: 6640, blobs: [[0, 0, 390], [-280, 220, 260], [130, 300, 210], [-330, -90, 180]],
    color: '#8aa650',
  },
  {
    id: 'fischerhuk', name: 'Fischerhuk', character: 'Fischerdörfer: Fisch, Getreide, Segeltuch, Tuch',
    x: 1290, y: 3240, blobs: [[0, 0, 360], [-250, -240, 230], [-270, 220, 240], [40, -320, 170]],
    color: '#5f9152',
  },
];

const CENTER = { x: 4100, y: 4100 };

function buildIsland(def) {
  const blobs = def.blobs.map(([dx, dy, r]) => ({ x: def.x + dx, y: def.y + dy, r }));
  // Hafeneinfahrt: von der Inselmitte Richtung Kartenmitte, knapp vor der Küste
  const ang = Math.atan2(CENTER.x - def.x, -(CENTER.y - def.y));       // Peilung zur Mitte (0 = Norden)
  const dir = { x: Math.sin(ang), y: -Math.cos(ang) };
  let reach = 0;
  for (const b of blobs) {
    // Wie weit reicht das Land entlang dieser Richtung?
    const along = (b.x - def.x) * dir.x + (b.y - def.y) * dir.y;
    const across = Math.abs((b.x - def.x) * -dir.y + (b.y - def.y) * dir.x);
    if (across < b.r) reach = Math.max(reach, along + Math.sqrt(b.r * b.r - across * across));
  }
  const port = { x: def.x + dir.x * (reach + 70), y: def.y + dir.y * (reach + 70), heading: ang };
  // Drei Ausfahrten, fächerförmig vor dem Hafen verteilt, Bug zeigt hinaus
  const spawns = [-48, 0, 48].map(off => {
    const a = ang + off * Math.PI / 180;
    return { x: port.x + Math.sin(a) * 400, y: port.y - Math.cos(a) * 400, heading: a };
  });
  return { ...def, blobs, port, spawns };
}

export const MAP = {
  id: MAP_ID,
  w: 8200, h: 8200, margin: 100,
  center: CENTER,
  islands: ISLAND_DEFS.map(buildIsland),
  /** Offene See in der Mitte: hier kreuzen nur kleine Piraten */
  pirateWaters: { x: CENTER.x, y: CENTER.y, r: 2050 },
  /** Gefährliche Gewässer am Kartenrand, hinter den Inseln: ab diesem Abstand zur Kartenmitte */
  outerWaters: { x: CENTER.x, y: CENTER.y, r: 3200 },
};

/** Alle Karten nach ID (falls später weitere dazukommen) */
export const MAPS = { [MAP_ID]: MAP };

export const islandById = id => MAP.islands.find(i => i.id === id);

/** Liegt der Punkt an Land (mit Sicherheitsabstand pad)? */
export function isLand(map, x, y, pad = 0) {
  for (const isl of map.islands) {
    if (Math.abs(x - isl.x) > 900 || Math.abs(y - isl.y) > 900) continue;
    for (const b of isl.blobs) if ((x - b.x) ** 2 + (y - b.y) ** 2 < (b.r + pad) ** 2) return true;
  }
  return false;
}

/** Nächster Hafen zu einem Punkt: { island, dist } */
export function nearestPort(map, x, y) {
  let best = null, bd = Infinity;
  for (const isl of map.islands) {
    const d = Math.hypot(isl.port.x - x, isl.port.y - y);
    if (d < bd) { bd = d; best = isl; }
  }
  return { island: best, dist: bd };
}

/**
 * Liegt der Punkt im Nebel? Auf der heutigen Karte gibt es keinen. Karten mit
 * Nebel bekommen eine Liste `fog` aus Kreisen { x, y, r }.
 */
export const inFog = (map, x, y) => (map.fog ?? []).some(f => (x - f.x) ** 2 + (y - f.y) ** 2 < f.r ** 2);

/** In welcher Schutzzone liegt der Punkt? Insel oder null */
export function safeZoneAt(map, x, y) {
  const { island, dist } = nearestPort(map, x, y);
  return dist < SAFE_RADIUS ? island : null;
}
