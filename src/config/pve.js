// =====================================================================
// PVE: Beute besiegter Piraten und Tagesaufträge (zum Nachbalancieren).
// Kopfgeld und Ladung je Piratenstufe stehen in server/npc.mjs (PIRATE_TYPES).
//
// Zwei Regeln für alle Belohnungen:
//  * Der größere Teil ist Ware, nicht frisches Gold. Sonst entsteht Gold aus
//    dem Nichts, und die Preise laufen davon.
//  * Jagen bringt pro Stunde ungefähr so viel wie Handel, mit mehr Risiko.
//    Nachmessen: npm run spieler -- 24 --mix haendler=4,pirat=4,abend=4
// =====================================================================

/** Treibgut nach einem Sieg. Gestrichene Flagge: Vom Schiff bleibt mehr übrig als beim Versenken. */
export const SALVAGE = {
  share: { struck: 0.75, sunk: 0.5 },      // Anteil der Piratenladung, der schwimmt
  scatter: [45, 100],                      // so weit treibt es vom Wrack weg
  crateLife: 240,                          // Sekunden, bis es untergeht
};

/**
 * Tagesaufträge: drei pro Kapitän und Tag, jeder dauert etwa 10 bis 20 Minuten.
 * Immer Piratenjagd und Geleitschutz, der dritte wechselt zwischen Bergung und
 * einem starken Gegner. goal: Ziel je nach Schiff beim Aushängen (Schaluppe bis
 * schwere Fregatte). gold: Belohnung in Gold, goods: Ware im Wert von so viel Gold
 * (zum Grundpreis), beides je Einheit des Ziels, beim Geleit je Kilometer.
 */
export const DAILY = {
  resetHour: 4,                            // neue Aufträge um 4 Uhr Weltzeit (5 Uhr in Deutschland, im Sommer 6)
  jagd:     { goal: [1, 2, 2, 3], gold: 90, goods: 150 },
  geleit:   { gold: 29, goods: 48, base: { gold: 40, goods: 60 } },
  bergung:  { goal: [15, 25, 30, 40], gold: 5, goods: 8 },
  stark:    { tier: [2, 2, 3, 3], gold: { 2: 160, 3: 260 }, goods: { 2: 260, 3: 420 } },
  /** Ware, die als Belohnung infrage kommt */
  rewards: ['rum', 'zigarren', 'kleidung', 'tuch', 'werkzeug', 'planken', 'segeltuch'],
};

/** Geleitschutz: der Händler, der neben dir ausläuft */
export const CONVOY = {
  hull: 'brigg', crew: 120, guns: 3,       // wenig Kanonen: Piraten halten ihn für leichte Beute
  speed: 0.88,                             // etwas langsamer als du, damit du bei ihm bleiben kannst
  traits: { fights: true, strikeHull: 0.3, strikeCrew: 0.35, combat: 0.4 },
  guard: 1200,                             // so nah musst du bleiben ...
  share: 0.6,                              // ... und zwar mindestens 60 % der Fahrt
};
