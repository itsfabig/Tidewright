// =====================================================================
// FREIE KAPITÄNE: Zahlen zum Nachbalancieren und die Preisformel.
//
// Reine Daten und Rechenregeln, laufen im Browser (Anzeige in der Taverne)
// und im Server (der bestimmt, was gezahlt wird). Wie die Kapitäne segeln
// und sich ausrüsten, steht in server/captains.mjs.
// =====================================================================

/** sail = Segelkunst, fight = Kampfkraft, beides 1 bis 5 */
export const CAPTAIN_RULES = {
  // Wer in der Welt unterwegs ist. Rümpfe wie in src/config/schiffe.js
  pool: [
    { hull: 'schaluppe', sail: 1, fight: 1 },
    { hull: 'brigg', sail: 1, fight: 2 },
    { hull: 'schaluppe', sail: 2, fight: 2 },
    { hull: 'brigg', sail: 2, fight: 3 },
    { hull: 'schaluppe', sail: 3, fight: 2 },
    { hull: 'brigg', sail: 3, fight: 3 },
    { hull: 'brigg', sail: 4, fight: 3 },
    { hull: 'schaluppe', sail: 5, fight: 3 },
    { hull: 'fregatte', sail: 4, fight: 5 },
    { hull: 'brigg', sail: 5, fight: 4 },
    { hull: 'schaluppe', sail: 2, fight: 1 },
    { hull: 'brigg', sail: 2, fight: 2 },
    { hull: 'brigg', sail: 3, fight: 4 },
    { hull: 'schaluppe', sail: 4, fight: 2 },
    { hull: 'fregatte', sail: 3, fight: 4 },
    { hull: 'brigg', sail: 1, fight: 1 },
    { hull: 'schaluppe', sail: 3, fight: 1 },
    { hull: 'brigg', sail: 4, fight: 4 },
  ],
  maxPerPlayer: 2,             // so viele Fahrten darf ein Spieler gleichzeitig laufen haben
  // Heuer: Grundbetrag plus Strecke mal Laderaum, je nach Können teurer
  baseWage: 20,
  perKmSlot: 0.22,             // Gold pro Kilometer und Platz im Laderaum
  perKmGun: 1.9,                // Gold pro Kilometer und Kanone je Seite
  skillWage: [0.6, 0.8, 1, 1.2, 1.45],   // Faktor je Stufe der Segelkunst
  dangerWage: 0.2,             // Aufschlag je Überfall auf der Strecke in letzter Zeit ...
  dangerMax: 3,                // ... höchstens so viele zählen
  backWage: 0.8,               // Rückfahrt im selben Auftrag: so viel von der Heuer der Hinfahrt, denn er muss keine Fracht suchen
  limitReserve: 0.2,           // Vorschlag für den Höchstpreis beim Einkauf am Ziel: bekannter oder üblicher Preis plus so viel Reserve
  advance: 0.5,                // Anzahlung. Der Rest liegt beim Wirt, bis das Schiff ankommt.
  // Ausrüstung aus dem echten Lager des Hafens
  provisionMinutes: 3,         // 1 Proviant je 50 Mann und angefangene 3 Minuten Fahrt
  roundPerGun: 12, chainPerGun: 4,       // Kugeln, die ein Kapitän an Bord haben will
  minCondition: 50,            // unter 50 % Rumpf oder Takelage nimmt niemand einen Auftrag an
  repairEvery: 30,             // Sekunden, dann kauft er 1 Planke oder 1 Segeltuch und flickt 10 %
  // Leben im Hafen
  idle: [600, 1200],           // Sekunden ohne Auftrag, dann zieht er in einen anderen Hafen weiter
  shelter: 40,                 // Sekunden Pause, wenn er vor Gefahr in einen fremden Hafen flieht
  respawn: 300,                // Sekunden, bis nach einem Verlust ein neuer Kapitän auftaucht
  turnaround: 30,              // Sekunden zum Aus- und Einladen vor der Rückfahrt
  restart: 10,                 // Sekunden, bis eine Fahrt nach einem Neustart des Servers weitergeht
};
const R = CAPTAIN_RULES;

/**
 * Gefahren, um die Kapitäne im Dienst von Spielern einen Bogen machen (server/lanes.mjs). Die Zahlen sind
 * Gewichte: Bei 2 nimmt er für 1000 Einheiten durch dieses Gewässer bis zu 2000 Einheiten Umweg in Kauf.
 */
export const CAUTION = {
  strong: 2,                   // Gewässer der starken Piraten
  narrows: 1,                  // Nadelöhr, dazu kommt das Gewässer, in dem es liegt
  small: 0.4,                  // Reviere der kleinen Piraten ...
  smallGuns: 6,                // ... mit mehr Kanonen je Seite lassen sie ihn in Ruhe
  raid: 1.5, raidRadius: 900,  // Überfälle der letzten zehn Minuten (dangerMemory in server/npc.mjs)
  sameRaid: 500,               // Treffer, die so dicht beieinander liegen, gehören zum selben Überfall
};

export const CAPTAIN_NAMES = [
  'Hinnerk Brandt', 'Jette Claasen', 'Einauge Morgan', 'Isabel Moreno', 'Klaas Vermeer', 'Rosa Delgado', 'Tom Hartlepool', 'Anne Fairwind',
  'Diego Santoro', 'Grete Petersen', 'Finn O’Malley', 'Marguerite Leclerc', 'Jan Störtebecker', 'Black Mary', 'Pieter de Graaf', 'Lucia Ferrante',
  'Ole Knudsen', 'Catalina Reyes', 'Silberbart Jones', 'Wiebke Harms',
];
/** Diese Kapitäne tragen auf ihrem Bild einen Bart */
export const BEARDED = new Set(['Hinnerk Brandt', 'Einauge Morgan', 'Klaas Vermeer', 'Tom Hartlepool', 'Finn O’Malley', 'Jan Störtebecker', 'Ole Knudsen', 'Silberbart Jones']);
export const CAPTAIN_SHIPS = [
  'Kleine Freiheit', 'Sturmvogel', 'Rote Laterne', 'Santa Rosa', 'Flinke Marie', 'Alte Liebe', 'Meerjungfrau', 'Glückspfennig', 'Nordstern', 'Salzige Dirn',
  'Passatwind', 'Goldfisch', 'Wilde Hilde', 'Silbermöwe', 'Treue Seele', 'Pelikan',
];

/** Stufe 1 bis 5 als Anteil 0..1 */
export const skillShare = level => (level - 1) / 4;

/** Heuer ohne Ausrüstung. km: Strecke, danger: Überfälle auf der Strecke in letzter Zeit */
export const wageFor = ({ sail, guns, cap }, km, danger = 0) => Math.round(
  (R.baseWage + km * (cap * R.perKmSlot + guns * R.perKmGun)) * R.skillWage[sail - 1] * (1 + R.dangerWage * Math.min(R.dangerMax, danger)));

/** Vorschlag für den Höchstpreis einer Ware, die `price` je Stück kostet */
export const suggestLimit = price => Math.ceil(price * (1 + R.limitReserve));
/** Einkaufsgeld für die Rückfahrt: genug für jedes Stück zum Höchstpreis. Was übrig bleibt, kommt zurück */
export const purseFor = (market, limits) => Object.entries(market).reduce((a, [item, n]) => a + n * limits[item], 0);

/** Proviant für eine Fahrt: Wer länger braucht, isst mehr */
export const provisionsFor = (crew, seconds) => Math.ceil(crew / 50 * Math.ceil(seconds / 60 / R.provisionMinutes));

export const DANGER_LABELS = ['ruhig', 'unruhig', 'gefährlich', 'sehr gefährlich'];
export const dangerLabel = n => DANGER_LABELS[Math.min(DANGER_LABELS.length - 1, n)];
