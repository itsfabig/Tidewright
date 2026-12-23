// =====================================================================
// ARMEE (zum Nachbalancieren): Kaserne, Truppen, Entern, Piratennester.
//
// Nur Zahlen, kein Code. Die Regeln stehen in src/army/troops.js, der
// Ablauf auf dem Server in server/troops.mjs (Hafen), server/boarding.mjs
// (Entern) und server/nests.mjs (Piratennester).
//
// Truppen sind weder die Angestellten („Mannschaft“) noch die Matrosen, die
// das Schiff segeln: Sie werden ausgebildet, gehen im Heimathafen an Bord
// und kämpfen beim Entern und an Land.
// =====================================================================

/**
 * Truppenstufen. strength: Kampfkraft je Mann. seconds: Ausbildung je Mann.
 * gold und goods: Kosten je Mann (goods wird für den ganzen Auftrag aufgerundet).
 */
export const TROOPS = {
  1: { name: 'Landratten', short: 'T1', strength: 1, seconds: 45, gold: 5, goods: { proviant: 2, rum: 0.1 },
    about: 'Freiwillige mit Entermesser. Billig und schnell bereit, gut gegen Schoner und kleine Piraten.' },
  2: { name: 'Musketiere', short: 'T2', strength: 1.6, seconds: 90, gold: 10, goods: { proviant: 3, rum: 0.25 },
    about: 'Geübte Schützen. Nehmen es mit einer Brigg auf.' },
  3: { name: 'Seesoldaten', short: 'T3', strength: 2.6, seconds: 180, gold: 20, goods: { proviant: 4, rum: 0.4, waffen: 0.5 },
    about: 'Gedrillte Soldaten mit Waffen aus der Schmiede. Für Fregatten und große Nester.' },
};

/**
 * Kaserne im Heimathafen, belegt keinen Werkstattplatz. Jede Stufe schaltet die gleiche
 * Truppenstufe frei. army: so viele Truppen insgesamt (Lager, Schiffe, an Land und in
 * Ausbildung). batch: so viele auf einmal in Ausbildung. minutes: Bauzeit.
 */
export const BARRACKS = [
  { gold: 300, goods: { planken: 10 }, minutes: 0, army: 40, batch: 20 },
  { gold: 1200, goods: { planken: 30, werkzeug: 5, eisen: 10 }, minutes: 120, army: 80, batch: 40 },
  { gold: 4000, goods: { planken: 60, werkzeug: 15, eisen: 40, tuch: 20 }, minutes: 720, army: 150, batch: 60 },
];

export const ARMY_RULES = {
  markup: 1.15,                            // Was im Hafenlager fehlt, kauft die Kaserne mit 15 % Aufschlag am Markt
  // Rekruten: höchstens pop / perHead warten gleichzeitig, je Stunde kommen perHour je 1000 Einwohner dazu,
  // wenn die Insel satt ist. Eine hungernde Insel schickt nur den Anteil hungry davon.
  recruits: { perHead: 50, perHour: 12, hungry: 0.3 },
  move: { gold: 1500, hours: 8 },          // Umzug: so lange ist die Kaserne zu
  aboard: { schaluppe: 10, brigg: 20, fregatte: 30, schwer: 50 },    // Platz für Truppen je Schiff
  newsMax: 8,
};

/** Kampf Mann gegen Mann, an Deck wie an Land */
export const MELEE = {
  luck: 0.15,                              // Zufall: ± 15 % auf die Kraft der Angreifer
  retreat: 0.35,                           // so viele Angreifer kommen nach einer Niederlage zurück
};

export const BOARDING = {
  gap: 18,                                 // Meter zwischen den Schiffen, zusätzlich zur halben Länge beider
  speed: 8,                                // höchster Unterschied in der Fahrt
  weak: { hull: 0.7, crew: 0.7, sails: 0.6 },   // angeschlagen: eines davon liegt darunter
  seconds: 12,                             // so lange wird an Deck gekämpft, beide Schiffe liegen fest
  pause: 20,                               // Sekunden nach einem abgeschlagenen Angriff
  crew: 0.15,                              // Kraft je Matrose des Gegners ...
  pirate: { 1: 1, 2: 1.15, 3: 1.3, 4: 1.5 }, trader: 0.6, navy: 1.3,     // ... mal diesem Faktor
};

/** Prise: das erbeutete Schiff segelt von allein in den nächsten Hafen */
export const PRIZE = {
  crew: 0.2,                               // Prisenmannschaft, Anteil an der vollen Mannschaft
  speed: 0.95,
  ransom: 0.1,                             // versicherte Schiffe von Spielern: Bergelohn, Anteil am Wert
};

/** Piratennester auf den kleinen Inseln, je Stufe */
export const NESTS = {
  slots: [1, 1, 2, 3],                     // so viele gibt es gleichzeitig, mit diesen Stufen
  respawn: [1200, 2400],                   // Sekunden, bis woanders ein neues entsteht
  radius: 110, speed: 2.5,                 // so nah und so langsam muss das Schiff liegen
  guard: { radius: 900, pace: 2, power: 0.25, spare: 0.5 },   // eigenes Schiff in der Nähe: schneller, stärker, weniger Verluste
  goods: ['rum', 'zigarren', 'tuch', 'kleidung', 'werkzeug', 'tabak'],
  levels: {
    1: { name: 'Schmugglerlager', strength: 12, minutes: 10, value: 250, gold: 60 },
    2: { name: 'Piratennest', strength: 28, minutes: 25, value: 600, gold: 150 },
    3: { name: 'Piratenfestung', strength: 60, minutes: 45, value: 1300, gold: 350 },
  },
};
