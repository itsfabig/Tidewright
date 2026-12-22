// =====================================================================
// SEEKARTE der offenen Welt: Größe, Inseln, Häfen, Schutzzonen und
// Ausfahrten. Reine Daten plus kleine Hilfsfunktionen, kein DOM.
// Wird von Simulation (Land, Riffe), Server (Häfen, NPCs), Browser (Grafik,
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

// Kleine Inseln ohne Hafen zwischen den großen: Land wie die anderen, dazu ein
// Landeplatz am Strand (cove = Peilung ab der Mitte), an dem Schätze liegen können.
// relief: Höhe der Hügel und Anteil Wald (nur Grafik), mark: Wahrzeichen (client/gfx/sights.js)
const ISLET_DEFS = [
  { id: 'moeweninsel', name: 'Möweninsel', x: 3050, y: 2920, blobs: [[0, 0, 120], [95, 45, 80]], cove: 200, color: '#8fa65a', relief: { peak: 18, wood: 0.25 }, mark: 'huette' },
  { id: 'kraehenfels', name: 'Krähenfels', x: 5170, y: 2830, blobs: [[0, 0, 125], [-80, -60, 80]], cove: 100, color: '#77775f', relief: { peak: 95, wood: 0.12 }, mark: 'kreuz' },
  { id: 'zwillinge', name: 'Die Zwillinge', x: 4150, y: 5680, blobs: [[-105, 0, 105], [110, 25, 115]], cove: 0, color: '#7fa04c', relief: { peak: 30, wood: 0.5 }, mark: 'boot' },
  { id: 'totenkopfinsel', name: 'Totenkopfinsel', x: 7330, y: 1480, blobs: [[0, 0, 150], [120, -70, 100], [-60, 120, 90]], cove: 235, color: '#6d7350', relief: { peak: 75, wood: 0.4 }, mark: 'galgen' },
  { id: 'alte_warte', name: 'Alte Warte', x: 4100, y: 7430, blobs: [[0, 0, 130], [-110, 40, 90]], cove: 45, color: '#84985a', relief: { peak: 42, wood: 0.35 }, mark: 'turm' },
  { id: 'schildkroeteninsel', name: 'Schildkröteninsel', x: 830, y: 5180, blobs: [[0, 0, 145], [30, 130, 75], [80, -90, 75]], cove: 90, color: '#5f9448', relief: { peak: 35, wood: 0.7 }, mark: 'steine' },
];

// Riffe: flaches Wasser, über das nur Schaluppen unbeschadet kommen (Zahlen: REEF in
// src/config/entdeckungen.js). Zwei liegen quer auf beliebten Handelswegen.
const REEF_DEFS = [
  { id: 'teufelszaehne', name: 'Teufelszähne', x: 4933, y: 4195, patches: [[0, 0, 165], [170, 110, 130], [-165, -115, 135]] },
  { id: 'haifischriff', name: 'Haifischriff', x: 2150, y: 4810, patches: [[0, 0, 160], [60, 185, 125], [-70, -180, 125]] },
  { id: 'knochenriff', name: 'Knochenriff', x: 1700, y: 1480, patches: [[0, 0, 170], [190, -60, 120], [-150, 120, 130]] },
  { id: 'korallengarten', name: 'Korallengarten', x: 6980, y: 5060, patches: [[0, 0, 180], [-60, 190, 130], [150, -110, 125]] },
];
const DEG = Math.PI / 180;
/** So weit vor dem Strand liegt der Landeplatz einer kleinen Insel */
export const LANDING_GAP = 85;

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

/** Kreise relativ zur Mitte in Weltkoordinaten, dazu die Reichweite für schnelle Vorprüfungen */
const circles = (def, list) => list.map(([dx, dy, r]) => ({ x: def.x + dx, y: def.y + dy, r }));
const reachOf = (def, list) => Math.max(...list.map(([dx, dy, r]) => Math.hypot(dx, dy) + r));

function buildIslet(def) {
  const blobs = circles(def, def.blobs), a = def.cove * DEG, dx = Math.sin(a), dy = -Math.cos(a);
  // Von außen auf die Insel zu, bis die Küste nah genug ist
  const gap = d => Math.min(...blobs.map(b => Math.hypot(def.x + dx * d - b.x, def.y + dy * d - b.y) - b.r));
  let d = reachOf(def, def.blobs) + LANDING_GAP;
  while (gap(d - 1) >= LANDING_GAP) d--;
  return { ...def, blobs, reach: reachOf(def, def.blobs), landing: { x: Math.round(def.x + dx * d), y: Math.round(def.y + dy * d), heading: a } };
}
const buildReef = def => ({ ...def, patches: circles(def, def.patches), reach: reachOf(def, def.patches) });

const islands = ISLAND_DEFS.map(def => ({ ...buildIsland(def), reach: reachOf(def, def.blobs) }));
const islets = ISLET_DEFS.map(buildIslet);

export const MAP = {
  id: MAP_ID,
  w: 8200, h: 8200, margin: 100,
  center: CENTER,
  /** Die fünf Inseln mit Hafen */
  islands,
  /** Kleine Inseln ohne Hafen */
  islets,
  /** Alles, woran ein Schiff aufläuft und Kugeln einschlagen */
  land: [...islands, ...islets],
  /** Untiefen: gefährlich für alles außer Schaluppen */
  reefs: REEF_DEFS.map(buildReef),
  /** Offene See in der Mitte: hier kreuzen nur kleine Piraten */
  pirateWaters: { x: CENTER.x, y: CENTER.y, r: 2050 },
  /** Gefährliche Gewässer am Kartenrand, hinter den Inseln: ab diesem Abstand zur Kartenmitte */
  outerWaters: { x: CENTER.x, y: CENTER.y, r: 3200 },
};

/** Alle Karten nach ID (falls später weitere dazukommen) */
export const MAPS = { [MAP_ID]: MAP };

export const islandById = id => MAP.islands.find(i => i.id === id);
export const isletById = id => MAP.islets.find(i => i.id === id);

/** Liegt der Punkt an Land (mit Sicherheitsabstand pad)? */
export function isLand(map, x, y, pad = 0) {
  for (const isl of map.land) {
    const far = isl.reach + pad;
    if (Math.abs(x - isl.x) > far || Math.abs(y - isl.y) > far) continue;
    for (const b of isl.blobs) if ((x - b.x) ** 2 + (y - b.y) ** 2 < (b.r + pad) ** 2) return true;
  }
  return false;
}

/** Abstand zum Rand eines Riffs, drinnen negativ */
export const reefGap = (reef, x, y) => Math.min(...reef.patches.map(p => Math.hypot(x - p.x, y - p.y) - p.r));

/** Riff an diesem Punkt (mit Sicherheitsabstand pad) oder null */
export function reefAt(map, x, y, pad = 0) {
  for (const r of map.reefs) {
    const far = r.reach + pad;
    if (Math.abs(x - r.x) > far || Math.abs(y - r.y) > far) continue;
    if (reefGap(r, x, y) < pad) return r;
  }
  return null;
}

/** Land oder Riff: Hier fährt kein vernünftiger Steuermann hin */
export const isBlocked = (map, x, y, pad = 0) => isLand(map, x, y, pad) || !!reefAt(map, x, y, pad);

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
