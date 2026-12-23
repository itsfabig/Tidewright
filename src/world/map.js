// =====================================================================
// SEEKARTE der offenen Welt: Größe, Inseln, Häfen, Reiche, Schutzzonen und
// Ausfahrten. Reine Daten plus kleine Hilfsfunktionen, kein DOM.
// Wird von Simulation (Land, Riffe), Server (Häfen, NPCs), Browser (Grafik,
// Karte) und Bots gleichermaßen benutzt.
//
// Koordinaten wie in der Simulation: x nach Osten, y nach Süden.
// Die Karte ist 12900 x 12900 Einheiten groß. Eine Fregatte schafft bei
// gutem Wind etwa 14 Einheiten pro Sekunde.
//
// Zwei Listen, die man nicht verwechseln darf:
//   map.land     Landmassen, an denen Schiffe auflaufen. Eine große Insel kann
//                mehrere Häfen haben, manche haben keinen.
//   map.islands  die Häfen. Jeder gehört zu einer Landmasse (land) und zu
//                einem Reich (realm). In der Wirtschaft ist jeder Hafen eine
//                eigene "Insel" mit Einwohnern und Lager.
//
// Die Wege sind ausgeglichen: Mit einer Fregatte sind es in beiden Reichen im
// Mittel etwa 6 Minuten zwischen zwei eigenen Häfen, 3,5 zum nächsten und
// 9 bis nach Windrose. Der Test in test/welt.test.js prüft das. Wie viel Gold
// ein Kapitän pro Stunde verdient, hängt stark an diesen Abständen: nach
// Änderungen mit npm run spieler nachmessen.
// =====================================================================

export const MAP_ID = 'karibik';

/** Radius um die Hafeneinfahrt: wer hineinsegelt, läuft ein */
export const DOCK_RADIUS = 120;
/** Schutzzone um die Hafeneinfahrt: hier kann niemand schießen oder getroffen werden */
export const SAFE_RADIUS = 650;
/** So weit liegt die Hafeneinfahrt vor der Kaikante */
export const PORT_GAP = 70;

/** Reiche der Karte, of: „Schiff der Krone“. Windrose gehört keinem (realm: null). Farben: src/client/parties.js */
export const REALMS = {
  krone: { name: 'Krone', of: 'der Krone' },
  freie: { name: 'Freie Häfen', of: 'der Freien Häfen' },
};

// Landmassen. `blobs` sind Kreise relativ zur Mitte, aus denen die Küste besteht
// (Land für die Simulation, Form für die Grafik). relief: Höhe der Berge und Anteil
// Wald (nur Grafik). Über die Berge der großen Inseln soll niemand hinwegsehen.
const LAND_DEFS = [
  // Krone, im Nordwesten
  { id: 'kronland', name: 'Kronland', x: 2789, y: 3558, color: '#6f9a4a', relief: { peak: 260, wood: 0.62 },
    blobs: [[49, -1580, 645], [-424, -1021, 585], [264, -849, 731], [-209, -204, 817], [393, 140, 671], [-80, 656, 757], [-682, 269, 516], [307, 1301, 654], [780, 1000, 413], [-338, 1344, 516]] },
  { id: 'eiseninsel', name: 'Eiseninsel', x: 6348, y: 3034, color: '#7d7a62', relief: { peak: 300, wood: 0.25 },
    blobs: [[-71, 77, 516], [402, -224, 387], [-415, -267, 370], [144, 464, 327]] },
  { id: 'wachtinsel', name: 'Wachtinsel', x: 4581, y: 7358, color: '#74904f', relief: { peak: 190, wood: 0.45 },
    blobs: [[85, 32, 516], [-345, 376, 413], [472, -312, 361], [-216, -269, 344]] },
  // Freie Häfen, im Südosten
  { id: 'zuckerland', name: 'Zuckerland', x: 6785, y: 10649, color: '#8aa650', relief: { peak: 170, wood: 0.42 },
    blobs: [[-46, -650, 654], [-519, -91, 602], [255, 124, 671], [-304, 597, 602], [771, -349, 396], [599, 683, 370]] },
  { id: 'rabeninsel', name: 'Rabeninsel', x: 8849, y: 7897, color: '#5d8648', relief: { peak: 230, wood: 0.55 },
    blobs: [[-554, 783, 361], [-683, 267, 404], [-382, -249, 413], [177, -464, 430], [736, -249, 387], [994, 181, 327]] },
  { id: 'schmuggelinsel', name: 'Schmuggelinsel', x: 10951, y: 10027, color: '#4c7d42', relief: { peak: 210, wood: 0.7 },
    blobs: [[-501, 10, 533], [101, 268, 516], [660, 10, 430], [-716, -463, 327], [875, -334, 284]] },
  { id: 'fischerinsel', name: 'Fischerinsel', x: 11409, y: 7482, color: '#5f9152', relief: { peak: 150, wood: 0.45 },
    blobs: [[-123, -27, 533], [135, 489, 447], [-252, -543, 387], [350, -70, 361]] },
  // Neutral
  { id: 'windroseninsel', name: 'Windroseninsel', x: 9899, y: 4013, color: '#7da155', relief: { peak: 180, wood: 0.5 },
    blobs: [[-183, 69, 550], [290, -275, 447], [204, 456, 413], [-355, -404, 327]] },
  // Unbewohnt, zwischen den Reichen. Dazwischen liegt das Nadelöhr
  { id: 'galgenberg', name: 'Galgenberg', x: 6152, y: 5942, color: '#6b7350', relief: { peak: 280, wood: 0.3 },
    blobs: [[-60, 109, 447], [-404, -63, 258], [327, -149, 344]] },
  { id: 'drachenruecken', name: 'Drachenrücken', x: 7912, y: 5356, color: '#6f7d54', relief: { peak: 320, wood: 0.35 },
    blobs: [[-22, 17, 413], [-409, 318, 292], [365, -284, 327]] },
];

// Häfen: x/y ist die Einfahrt, sea die Peilung aufs offene Wasser (0 = Norden, im Uhrzeigersinn).
// Die Stadt liegt gegenüber. capital: Hauptstadt des Reichs.
const PORT_DEFS = [
  { id: 'port_royal', name: 'Port Royal', realm: 'krone', capital: true, land: 'kronland', x: 3918, y: 3665, sea: 107, character: 'Hauptstadt der Krone: Kleidung, Waffen, Werkzeug, große Werft' },
  { id: 'kornfelde', name: 'Kornfelde', realm: 'krone', land: 'kronland', x: 3436, y: 1583, sea: 60, character: 'Kornkammer: Getreide, Fisch, Tuch, Proviant' },
  { id: 'eichenholm', name: 'Eichenholm', realm: 'krone', land: 'kronland', x: 2308, y: 5470, sea: 185, character: 'Holzhafen: Holz, Planken, Hanf, Rumpfteile, große Werft' },
  { id: 'eisenfels', name: 'Eisenfels', realm: 'krone', land: 'eiseninsel', x: 5972, y: 3609, sea: 195, character: 'Schmiede: Erz, Eisen, Kanonen, Werkzeug' },
  { id: 'ankerwacht', name: 'Ankerwacht', realm: 'krone', land: 'wachtinsel', x: 4622, y: 6796, sea: 355, character: 'Grenzposten: Kugeln, Tauwerk, Segeltuch, Holzkohle' },
  { id: 'rabennest', name: 'Rabennest', realm: 'freie', capital: true, land: 'rabeninsel', x: 8794, y: 7976, sea: 176, character: 'Hauptstadt der Freien Häfen: Rum, Zigarren, Kleidung, große Werft' },
  { id: 'zuckerbucht', name: 'Zuckerbucht', realm: 'freie', land: 'zuckerland', x: 6865, y: 9286, sea: 10, character: 'Plantagen: Zucker, Baumwolle, Getreide, etwas Rum' },
  { id: 'goldblatt', name: 'Goldblatt', realm: 'freie', land: 'zuckerland', x: 7780, y: 10810, sea: 93, character: 'Tabakhafen: Tabak, Zigarren, Baumwolle' },
  { id: 'schmugglerbucht', name: 'Schmugglerbucht', realm: 'freie', land: 'schmuggelinsel', x: 10993, y: 9710, sea: 358, character: 'Versteckte Bucht: Rum, Zucker, Hanf, Holz, große Werft' },
  { id: 'fischerhuk', name: 'Fischerhuk', realm: 'freie', land: 'fischerinsel', x: 10702, y: 7612, sea: 255, character: 'Fischerdörfer: Fisch, Segeltuch, Tuch, etwas Erz' },
  { id: 'windrose', name: 'Windrose', realm: null, land: 'windroseninsel', x: 9172, y: 4383, sea: 241, character: 'Freihafen: großer Markt für alle, stellt fast nichts selbst her' },
];

// Kleine Inseln ohne Hafen zwischen den großen: Land wie die anderen, dazu ein
// Landeplatz am Strand (cove = Peilung ab der Mitte), an dem Schätze und Piratennester
// liegen können. mark: Wahrzeichen (client/gfx/sights.js)
const ISLET_DEFS = [
  { id: 'moeweninsel', name: 'Möweninsel', x: 8379, y: 1694, blobs: [[-37, -17, 163], [92, 43, 103]], cove: 200, color: '#8fa65a', relief: { peak: 30, wood: 0.25 }, mark: 'huette' },
  { id: 'kraehenfels', name: 'Krähenfels', x: 1172, y: 6769, blobs: [[32, 25, 189], [-80, -61, 120]], cove: 100, color: '#77775f', relief: { peak: 130, wood: 0.12 }, mark: 'kreuz' },
  { id: 'zwillinge', name: 'Die Zwillinge', x: 6166, y: 8064, blobs: [[-180, -23, 163], [164, 20, 172]], cove: 0, color: '#7fa04c', relief: { peak: 45, wood: 0.5 }, mark: 'boot' },
  { id: 'schildkroeteninsel', name: 'Schildkröteninsel', x: 12071, y: 5605, blobs: [[-31, -15, 215], [21, 174, 120], [89, -144, 112]], cove: 270, color: '#5f9448', relief: { peak: 55, wood: 0.7 }, mark: 'steine' },
  { id: 'totenkopfinsel', name: 'Totenkopfinsel', x: 2006, y: 9212, blobs: [[-28, -10, 258], [170, -130, 172], [-131, 188, 155]], cove: 120, color: '#6d7350', relief: { peak: 120, wood: 0.4 }, mark: 'galgen' },
  { id: 'alte_warte', name: 'Alte Warte', x: 3645, y: 11114, blobs: [[53, -20, 198], [-110, 40, 138]], cove: 45, color: '#84985a', relief: { peak: 65, wood: 0.35 }, mark: 'leuchtturm' },
  { id: 'nebelkap', name: 'Nebelkap', x: 11743, y: 1493, blobs: [[39, -31, 206], [-99, 81, 129]], cove: 220, color: '#7c8468', relief: { peak: 105, wood: 0.2 }, mark: 'kreuz' },
  { id: 'sankt_elmo', name: 'Sankt Elmo', x: 10874, y: 11772, blobs: [[-38, 10, 146], [91, -24, 95]], cove: 340, color: '#a3ab68', relief: { peak: 26, wood: 0.2 }, mark: 'steine' },
];

// Abgelegene Landeplätze an den großen Inseln, weit weg vom Hafen: auch hier nisten Piraten.
// from: Peilung ab der Mitte der Insel, von dort liegt der Platz an der Küste.
const CAPE_DEFS = [
  { id: 'kap_finster', name: 'Kap Finster', land: 'kronland', from: 262 },
  { id: 'kap_sturm', name: 'Kap Sturm', land: 'eiseninsel', from: 15 },
  { id: 'kap_holm', name: 'Kap Holm', land: 'wachtinsel', from: 165 },
  { id: 'kap_melasse', name: 'Kap Melasse', land: 'zuckerland', from: 235 },
  { id: 'kap_rabenschnabel', name: 'Kap Rabenschnabel', land: 'rabeninsel', from: 5 },
  { id: 'kap_dorn', name: 'Kap Dorn', land: 'schmuggelinsel', from: 175 },
  { id: 'kap_morgen', name: 'Kap Morgen', land: 'fischerinsel', from: 75 },
  { id: 'kap_kompass', name: 'Kap Kompass', land: 'windroseninsel', from: 80 },
];

/** Piratenfestung hoch über dem Nadelöhr: steht immer hier, anders als die Nester (Zahlen: FORT in src/config/truppen.js) */
const FORT_DEF = { id: 'galgenfeste', name: 'Galgenberg', land: 'galgenberg', from: 60 };
/** Hier lauern die Piraten der Festung: die Durchfahrt zwischen Galgenberg und Drachenrücken */
const NARROWS = { name: 'Nadelöhr', x: 6990, y: 5480, r: 1000 };

// Verborgene Orte: Die Seekarte zeigt sie erst, wenn der Spieler selbst dort war (server/discoveries.mjs,
// Zahlen: PLACES in src/config/entdeckungen.js). Das Geisterschiff taucht mal hier, mal dort um seine Insel auf.
const HIDDEN_DEFS = [
  { id: 'bucht', name: 'Geheime Bucht', land: 'drachenruecken', from: 105 },
  { id: 'leuchtturm', name: 'Alter Leuchtturm', land: 'alte_warte', from: 240 },
  { id: 'geist', name: 'Geisterschiff', land: 'nebelkap', from: 160 },
];

// Riffe: flaches Wasser, über das nur Schaluppen unbeschadet kommen (Zahlen: REEF in
// src/config/entdeckungen.js). Teufelszähne liegen an der Ausfahrt des Nadelöhrs.
const REEF_DEFS = [
  { id: 'teufelszaehne', name: 'Teufelszähne', x: 6846, y: 6175, patches: [[0, 0, 129], [112, 112, 103]] },
  { id: 'haifischriff', name: 'Haifischriff', x: 2881, y: 7697, patches: [[0, 0, 189], [103, 206, 146], [-146, -163, 138]] },
  { id: 'knochenriff', name: 'Knochenriff', x: 9150, y: 10449, patches: [[0, 0, 163], [52, 241, 146], [-43, -224, 146]] },
  { id: 'korallengarten', name: 'Korallengarten', x: 9589, y: 11610, patches: [[0, 0, 172], [-52, 215, 129], [129, -163, 129]] },
  { id: 'nadelbank', name: 'Nadelbank', x: 4375, y: 1270, patches: [[0, 0, 163], [52, 198, 120]] },
  { id: 'mondriff', name: 'Mondriff', x: 10836, y: 4902, patches: [[0, 0, 172], [155, -103, 120]] },
];

/** Starke Piraten (Fregatten): die kurze Durchfahrt zwischen den Reichen und die Ecken der Karte */
const DANGER_WATERS = [
  { name: 'Galgensee', x: 6850, y: 5850, r: 1050 },
  { name: 'Totenkopfsee', x: 2350, y: 10500, r: 2000 },
  { name: 'Nebelsee', x: 11600, y: 1500, r: 1600 },
  { name: 'Elmssee', x: 11300, y: 12300, r: 1350 },
];
/** Kleine Piraten: an den Handelswegen beider Reiche und dazwischen. realm: Hier fährt nur dessen Kriegsflotte Streife, sonst beide */
const PIRATE_WATERS = [
  { name: 'Kronsee', realm: 'krone', x: 5000, y: 5100, r: 850 },
  { name: 'Eisensee', realm: 'krone', x: 7800, y: 3300, r: 1000 },
  { name: 'Galgenstraße', x: 5900, y: 7900, r: 900 },
  { name: 'Königspassage', x: 9300, y: 6050, r: 950 },
  { name: 'Knochensee', realm: 'freie', x: 9000, y: 9900, r: 1000 },
  { name: 'Rabensee', realm: 'freie', x: 10050, y: 8750, r: 750 },
];

const DEG = Math.PI / 180;
/** So weit vor dem Strand liegt der Landeplatz einer kleinen Insel */
export const LANDING_GAP = 85;

/** Kreise relativ zur Mitte in Weltkoordinaten, dazu die Reichweite für schnelle Vorprüfungen */
const circles = (def, list) => list.map(([dx, dy, r]) => ({ x: def.x + dx, y: def.y + dy, r }));
const reachOf = (def, list) => Math.max(...list.map(([dx, dy, r]) => Math.hypot(dx, dy) + r));

const buildLand = def => ({ ...def, blobs: circles(def, def.blobs), reach: reachOf(def, def.blobs), ports: [] });
const buildReef = def => ({ ...def, patches: circles(def, def.patches), reach: reachOf(def, def.patches) });

/** Landeplatz in Richtung `bearing`: von außen auf die Küste zu, bis sie nah genug ist */
function landingAt(land, bearing) {
  const a = bearing * DEG, dx = Math.sin(a), dy = -Math.cos(a);
  const gap = d => Math.min(...land.blobs.map(b => Math.hypot(land.x + dx * d - b.x, land.y + dy * d - b.y) - b.r));
  let d = land.reach + LANDING_GAP;
  while (gap(d - 1) >= LANDING_GAP) d--;
  return { x: Math.round(land.x + dx * d), y: Math.round(land.y + dy * d), heading: a };
}

const islets = ISLET_DEFS.map(def => { const l = buildLand(def); return { ...l, landing: landingAt(l, def.cove) }; });
const bigLand = LAND_DEFS.map(buildLand);
const land = [...bigLand, ...islets];

/** Nächstes Land von diesem Punkt aus in Richtung a, höchstens max weit (für freie Ausfahrten) */
function seaRoom(x, y, a, max) {
  for (let d = 0; d <= max; d += 20) for (const l of land) for (const b of l.blobs) {
    if (Math.hypot(x + Math.sin(a) * d - b.x, y - Math.cos(a) * d - b.y) < b.r + 90 * Math.min(1, d / 200)) return d;
  }
  return max;
}

function buildPort({ x, y, sea, ...def }) {
  const a = sea * DEG, port = { x, y, heading: a };
  const l = bigLand.find(o => o.id === def.land), dx = Math.sin(a), dy = -Math.cos(a);
  l.ports.push(def.id);
  // Fester Grund unter der Kaimauer: Sonst ragt sie in einer Bucht über das Land hinaus, und Schiffe führen hindurch
  for (const u of [-60, 0, 60]) l.blobs.push({ x: x - dx * (PORT_GAP + 50) - dy * u, y: y - dy * (PORT_GAP + 50) + dx * u, r: 50, quay: true });
  // Drei Ausfahrten, fächerförmig vor dem Hafen, Bug zeigt hinaus. In einer engen Bucht rücken sie zusammen
  const spawns = [-1, 0, 1].map(side => {
    let off = side * 48;
    while (off && seaRoom(x, y, a + off * DEG, 520) < 520) off -= side * 4;
    const h = a + off * DEG;
    return { x: x + Math.sin(h) * 400, y: y - Math.cos(h) * 400, heading: h };
  });
  // Mitte der Stadt, für Beschriftungen und als Anhaltspunkt für „diese Insel“
  return { ...def, x: Math.round(x - Math.sin(a) * 190), y: Math.round(y + Math.cos(a) * 190), port, spawns };
}

const islands = PORT_DEFS.map(buildPort);
const atCoast = def => {
  const l = land.find(o => o.id === def.land), landing = landingAt(l, def.from);
  return { ...def, x: Math.round(landing.x - Math.sin(landing.heading) * 180), y: Math.round(landing.y + Math.cos(landing.heading) * 180), landing };
};
const capes = CAPE_DEFS.map(atCoast), fort = atCoast(FORT_DEF), hidden = HIDDEN_DEFS.map(atCoast);

export const MAP = {
  id: MAP_ID,
  w: 12900, h: 12900, margin: 100,
  center: { x: 6450, y: 6450 },
  /** Alle Häfen */
  islands,
  /** Kleine Inseln ohne Hafen */
  islets,
  /** Alles, woran ein Schiff aufläuft und Kugeln einschlagen */
  land,
  /** Landeplätze für Truppen: am Strand der kleinen Inseln und an abgelegenen Kaps der großen */
  coves: [...islets, ...capes],
  /** Die Piratenfestung und die Durchfahrt, die sie bewacht */
  fort, narrows: NARROWS,
  /** Verborgene Orte, jeder mit Landeplatz */
  hidden,
  /** Untiefen: gefährlich für alles außer Schaluppen */
  reefs: REEF_DEFS.map(buildReef),
  /** Hier kreuzen nur kleine Piraten */
  pirateWaters: PIRATE_WATERS,
  /** Hier lauern die starken Piraten */
  dangerWaters: DANGER_WATERS,
};

/** Alle Karten nach ID (falls später weitere dazukommen) */
export const MAPS = { [MAP_ID]: MAP };

export const islandById = id => MAP.islands.find(i => i.id === id);
export const landById = id => MAP.land.find(l => l.id === id);
/** Landeplatz: kleine Insel, Kap, Piratenfestung oder verborgener Ort */
export const coveById = id => [...MAP.coves, MAP.fort, ...MAP.hidden].find(i => i.id === id);

/** Gewässer der starken Piraten an diesem Punkt oder null */
export const dangerAt = (map, p) => map.dangerWaters.find(c => (p.x - c.x) ** 2 + (p.y - c.y) ** 2 < c.r ** 2) ?? null;

/** Liegt der Punkt an Land (mit Sicherheitsabstand pad)? */
export function isLand(map, x, y, pad = 0) {
  for (const isl of map.land) {
    const far = isl.reach + pad;
    if (Math.abs(x - isl.x) > far || Math.abs(y - isl.y) > far) continue;
    for (const b of isl.blobs) if ((x - b.x) ** 2 + (y - b.y) ** 2 < (b.r + pad) ** 2) return true;
  }
  return false;
}

/** Abstand zur nächsten Küste, an Land negativ */
export const coastGap = (map, x, y) => Math.min(...map.land.map(l => (Math.hypot(x - l.x, y - l.y) > l.reach + 500 ? Infinity : Math.min(...l.blobs.map(b => Math.hypot(x - b.x, y - b.y) - b.r)))));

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
