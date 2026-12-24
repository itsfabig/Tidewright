// =====================================================================
// WETTER zum Nachbalancieren: Stürme in drei Stufen und Flauten.
//
// Ein Sturm ist außen immer schwächer als in der Mitte. Wer am Rand merkt,
// dass es rauer wird, kann also noch abdrehen. Die Regeln dazu stehen in
// src/world/weather.js.
// =====================================================================

export const WEATHER_RULES = {
  first: [150, 300],          // Sekunden bis zum ersten Wetter nach dem Serverstart
  pause: [60, 150],           // Sekunden bis zum nächsten Versuch
  max: { storm: 2, calm: 2 },  // so viele Stürme und Flauten gleichzeitig auf der ganzen Karte
  grow: 45,                   // Sekunden, in denen ein Gebiet entsteht und sich wieder auflöst
  shelter: 1,                 // in den Schutzzonen vor den Häfen höchstens diese Sturmstufe
};

/**
 * Wetterarten. weight: Häufigkeit, warn: Vorwarnung in Sekunden, life: Dauer in Sekunden,
 * r: Radius, speed: Zuggeschwindigkeit, level: höchste Sturmstufe (0 = Flaute).
 */
export const WEATHER_TYPES = {
  rau: { label: 'Raue See', level: 1, weight: 30, warn: 90, life: [420, 660], r: [1000, 1400], speed: [6, 10] },
  sturm: { label: 'Sturm', level: 2, weight: 32, warn: 150, life: [420, 660], r: [1150, 1550], speed: [6, 9] },
  orkan: { label: 'Orkan', level: 3, weight: 8, warn: 300, life: [480, 660], r: [1400, 1650], speed: [6, 8] },
  flaute: { label: 'Flaute', level: 0, weight: 30, warn: 90, life: [240, 360], r: [850, 1200], speed: [1, 3] },
};

/**
 * Sturmstufen. inner: bis zu diesem Anteil am Radius gilt die Stufe (die höchste des Gebiets ganz innen).
 * wind: Windstärke gegenüber normal, spread: Streuung der Kanonen, drift: Abdrift ohne Segel (Einheiten/s).
 * full/half/bare: was je nach Segelfläche (100, 50, 0 %) passiert, jeweils pro Sekunde:
 *   sail/hull  Schaden an Segeln und Rumpf als Anteil am vollen Wert
 *   crack      Wahrscheinlichkeit, dass ein Mast anfängt zu reißen
 */
export const STORM_LEVELS = [
  null,
  { name: 'Raue See', wind: 1.12, spread: 1.35, drift: 0,
    full: { sail: 0, hull: 0, crack: 0 }, half: { sail: 0, hull: 0, crack: 0 }, bare: { sail: 0, hull: 0, crack: 0 } },
  { name: 'Sturm', wind: 1.3, spread: 1.8, drift: 1.5,
    full: { sail: 0.003, hull: 0.0004, crack: 0.012 }, half: { sail: 0.0004, hull: 0, crack: 0 }, bare: { sail: 0, hull: 0, crack: 0 } },
  { name: 'Orkan', wind: 1.42, spread: 2.4, drift: 4,
    full: { sail: 0.008, hull: 0.003, crack: 0.08 }, half: { sail: 0.002, hull: 0.0012, crack: 0 }, bare: { sail: 0.0004, hull: 0.0006, crack: 0 } },
];
/** Reichweite der Stufen als Anteil am Radius: ein Sturm der Stufe 3 hat außen Stufe 1, dann 2, innen 3 */
export const STORM_RINGS = [0, 1, 0.78, 0.5];

export const STORM_RULES = {
  warnTime: 7,                // Sekunden vom ersten Knarzen bis zum Bruch
  heal: 2,                    // so viel schneller beruhigt sich der Mast mit weniger Segel
  restAfter: 25,              // nach einem Bruch so lange kein neuer Riss
  crewLost: 3,                // Verluste, wenn ein Mast fällt
  soloMast: 0.4,              // Einmaster: statt des Mastes reißt das Segel ab, der Mast hält noch diesen Anteil aus
  // Schlechtes Wetter allein versenkt niemanden: Tiefer sinken Rumpf und Segel nicht.
  // Nur wer schon darunter liegt (aus einem Gefecht), verliert im Sturm mit zu viel Segel weiter Rumpf.
  hullFloor: { full: 0.25, reefed: 0.75 },
  sailFloor: { full: 0.2, reefed: 0.7 },
};

export const CALM_RULES = {
  wind: 0.08,                 // so viel Wind bleibt mitten in der Flaute
  row: 3.6,                   // Tempo beim Rudern (Fregatte), kleine Schiffe sind schneller
  rowFrom: 0.5,               // ab dieser Stärke der Flaute wird bei gestrichenen Segeln von allein gerudert
  // Sonst rudert die Mannschaft nur auf Befehl. Der Wind drückt dabei auf Rumpf und Masten, mit dem Quadrat seiner
  // Stärke: So viel Tempo kostet er genau von vorn und genau von der Seite. Von hinten bremst er nicht.
  headwind: 0.5, crosswind: 0.2,
};

/** Notmast: auf See mit Planken aus dem Laderaum (Takelage reparieren), trägt nur halb so viel Segel */
export const JURY_RIG = { planks: 6, share: 0.5 };
