// =====================================================================
// ENTDECKUNGEN AUF SEE (zum Nachbalancieren): Riffe, Wracks zum Bergen,
// Schätze auf den kleinen Inseln und verborgene Orte. Wo Inseln und Riffe liegen, steht in
// src/world/map.js, den Ablauf rechnet server/discoveries.mjs.
//
// Zwei Regeln:
//  * Es gibt nur Ware, nie frisches Gold, und sie kommt aus Gütern, die den
//    Inseln oft fehlen.
//  * Bergen lohnt sich als Umweg auf einer Handelsfahrt. Wer nur noch Wracks
//    sucht, verdient weniger als ein Händler: Dafür sorgen die langen Pausen
//    (respawn), nicht die Größe der Beute.
// =====================================================================

/** Riff: shallow = Rümpfe mit wenig Tiefgang, die einfach darüber fahren */
export const REEF = {
  shallow: ['schaluppe'],
  drag: 0.8,                               // Fahrtverlust je Sekunde: es bleibt etwa das halbe Tempo
  damage: 0.012,                           // Anteil am Rumpf je Sekunde bei Tempo 10
  floor: 0.5,                              // darunter schadet es nicht mehr: Ein Riff allein versenkt niemanden
};

/** So wird geborgen, am Wrack wie am Schatz */
export const SALVAGE_WORK = {
  radius: 110,                             // so nah muss das Schiff liegen
  speed: 2.5,                              // höchstens so schnell (also Segel streichen)
  underFire: 8,                            // Sekunden nach einem Treffer ruht die Arbeit
  sight: 2200,                             // so weit sieht der Ausguck ein Wrack
};

/** Wracks. slots: so viele gibt es gleichzeitig, true = in den Gewässern der starken Piraten */
export const WRECK = {
  slots: [false, false, false, false, true, true],
  seconds: 20,                             // so lange dauert das Bergen
  life: [900, 1500],                       // Sekunden, bis die See es holt
  respawn: [420, 720],                     // Sekunden bis zum nächsten
  value: 70, outerValue: 140,              // Warenwert zum Grundpreis
  goods: ['planken', 'tauwerk', 'segeltuch', 'eisen', 'werkzeug', 'tuch', 'rum'],
  mapChance: 0.2,                          // so oft liegt eine Schatzkarte in der Kajüte
};

/** Schatz: nur wer die Karte hat, findet ihn. Mit dem Schiff geht auch die Karte unter. */
export const TREASURE = {
  seconds: 25,
  value: 260,
  goods: ['kleidung', 'zigarren', 'rum', 'werkzeug', 'tabak'],
};

/**
 * Verborgene Orte (MAP.hidden). find: So nah muss ein Schiff kommen, damit der Kapitän den Ort entdeckt.
 * seconds: Dauer der Arbeit vor Ort. again: Stunden, bis dort für denselben Kapitän wieder etwas zu holen ist.
 */
export const PLACES = {
  /** Versteck der Schmuggler. first: Warenwert beim ersten Mal, value: später */
  bucht: { find: 380, seconds: 25, again: 12, first: 350, value: 160, goods: ['rum', 'zigarren', 'tabak', 'kleidung'],
    about: 'Schmuggler lagern hier ihre Ware. Alle zwölf Stunden findest du etwas Neues.' },
  /** Wer das Feuer anzündet, sieht so viele Minuten lang jedes Wrack auf der Seekarte. Beim ersten Mal liegt oben eine Schatzkarte */
  leuchtturm: { find: 450, seconds: 20, again: 1, lampMinutes: 20,
    about: 'Zünde das Feuer an, dann siehst du für 20 Minuten jedes Wrack auf der Seekarte.' },
  /** Liegt manchmal am Nebelkap. Wer zuerst fertig ist, bekommt die Ladung, dann ist es weg. life, away: Sekunden */
  geist: { find: 800, seconds: 30, again: 0, value: 420, goods: ['rum', 'zigarren', 'kleidung', 'werkzeug'], life: [600, 900], away: [2700, 5400],
    about: 'Kein Mensch an Bord, aber der Laderaum ist voll. Es taucht nur manchmal hier auf.' },
};
