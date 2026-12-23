// =====================================================================
// MANNSCHAFT: Zahlen der fest angestellten Leute (zum Nachbalancieren).
//
// Reine Daten, laufen im Browser (Fenster „Mannschaft“) und im Server.
// Die Regeln dazu stehen in src/crew/crew.js, die freien Kapitäne aus der
// Taverne in kapitaene.js.
//
// Löhne gelten pro Stunde Arbeit: der Verwalter, solange die Werkstatt
// läuft, Kapitäne auf See, der Steuermann, solange er steuert.
// =====================================================================

export const CREW_RULES = {
  // Plätze nacheinander: Gold und Erfolge. trips: eigene Fahrten in einen anderen Hafen, level: so gut muss schon einer deiner Leute sein
  slots: [{ gold: 200, trips: 3 }, { gold: 2500, trips: 15, level: 3 }],
  rehire: 100,                     // Handgeld, wenn der Platz schon freigeschaltet ist
  levelHours: [0, 8, 40, 120, 240],// Dienststunden bis zur Stufe 1 bis 5
  trainHours: 24,                  // Einarbeitung nach dem Wechsel der Aufgabe
  hurtHours: 8,                    // so lange fällt ein Kapitän aus, dessen Schiff gesunken ist
  maxDebt: 60,                     // so viel Lohn lassen Kapitäne anschreiben, dann laufen sie nicht mehr aus
  cashMax: 100000,
  newsMax: 12,
};

/**
 * Höchstwert je Bonus über Werkstatt und Verwalter zusammen (später auch den eigenen
 * Charakter). Der Ausbau einer Werkstatt wird nie gekürzt, nur was dazukommt.
 */
export const BONUS_CAPS = { speed: 0.6, buy: 0.06, sell: 0.05, wage: 0.6 };

/** Aufgaben. place: Arbeitsplatz ('shop', 'ship' oder null). each: Wirkung je Stufe über 1. learn: Dienststunden je Stunde Arbeit */
export const ROLES = {
  verwalter: {
    name: 'Verwalter', place: 'shop', learn: 1, wage: [3, 4, 5, 7, 9],
    about: 'Führt eine Werkstatt: Sie produziert, kauft ein und verkauft auch, wenn du weg bist.',
    each: { speed: 0.02 },
    perks: {
      3: { a: { name: 'Geizhals', buy: 0.02 }, b: { name: 'Antreiber', speed: 0.1 } },
      5: { a: { name: 'Rechenmeister', wage: 0.25 }, b: { name: 'Kaufmann', sell: 0.02 } },
    },
  },
  haendler: {
    name: 'Handelskapitän', place: 'ship', learn: 3, wage: [25, 32, 40, 50, 60],
    about: 'Fährt mit einem deiner Schiffe eine feste Handelsroute, auch wenn du offline bist.',
    each: { seamanship: 0.12, fight: 0.5, load: 0.13, haggle: 0.01 },
    perks: {
      3: { a: { name: 'Feilscher', haggle: 0.02 }, b: { name: 'Stauer', cap: 0.15 } },
      5: { a: { name: 'Windhund', speed: 0.06 }, b: { name: 'Haudegen', fight: 2 } },
    },
  },
  krieger: {
    name: 'Kriegskapitän', place: 'ship', learn: 6, wage: [40, 50, 62, 76, 90],
    about: 'Segelt mit einem deiner Schiffe neben dir her und kämpft für dich.',
    each: { skill: 0.08 },
    perks: {
      3: { a: { name: 'Kanonier', reload: 0.12 }, b: { name: 'Enterer', board: 0.3 } },
      5: { a: { name: 'Schiffszimmermann', repair: 0.4 }, b: { name: 'Windhund', speed: 0.05 } },
    },
  },
  steuermann: {
    name: 'Steuermann', place: null, learn: 6, wage: [8, 10, 13, 17, 22],
    about: 'Steuert dein eigenes Schiff besser als der einfache Autopilot und sieht Feinde früher.',
    each: { skill: 0.08, sight: 0.1 },
    perks: {
      3: { a: { name: 'Adlerauge', sight: 0.4 }, b: { name: 'Schnellsegler', speed: 0.04 } },
      5: { a: { name: 'Ausweicher', avoid: true }, b: { name: 'Alter Seebär', skill: 0.1, speed: 0.02 } },
    },
  },
};

/** Kapitäne auf deinen Schiffen */
export const FLEET_RULES = {
  // Heuer für größere Schiffe: Lohn mal (hullBase + Mannschaft / hullCrew)
  hullBase: 0.6, hullCrew: 350,
  careEvery: 30,                   // Sekunden, dann flickt er 10 % Rumpf und Takelage und heuert Leute an
  minCondition: 60,                // unter 60 % Rumpf oder Takelage läuft er nicht aus
  minCrew: 0.6,                    // und nicht mit weniger als 60 % der Leute
  // Handelskapitän
  dwell: 600,                      // Sekunden zum Löschen und Laden auf Stufe 1, jede Stufe spart (load) davon
  haggle: -0.06,                   // er kauft teurer ein und verkauft billiger als du, jede Stufe macht einen Teil davon gut
  wait: 60,                        // Sekunden, bis er wieder nach den Preisen sieht
  spare: 0.5,                      // die Insel behält so viel vom Normalbestand
  minGain: 1.15,                   // er fährt nur, wenn mehr herauskommt als die Kosten mal dieser Faktor
  wear: 20, risk: 0.04,            // zu den Kosten zählt er auch Verschleiß (Gold je Fahrt) und Überfälle (Anteil am Wert der Ladung)
  fled: 240,                       // Sekunden, die er nach einer Flucht im Hafen abwartet
  minQty: 5,
  roundPerGun: 12, chainPerGun: 4,
  // Kriegskapitän
  skill: 0.4,                      // Geschick auf Stufe 1 (0..1, siehe sim/ai.js)
  station: 130,                    // Abstand zu deinem Schiff in der Formation
  engage: 900,                     // so weit entfernt er sich im Kampf höchstens von dir
  help: 40,                        // Sekunden, in denen ein Schütze als Feind gilt
  retreat: 0.35,                   // unter diesem Anteil am Rumpf rettet er sich in den nächsten Hafen
  warRoundPerGun: 20, warChainPerGun: 5, warGrapePerGun: 5,
  winHours: 0.5,                   // Dienststunden für jeden besiegten Gegner
  joinWithin: 90,                  // Sekunden nach deinem Auslaufen, in denen er noch mitkommt
};

/** Steuermann auf Stufe 1: Segelkunst (der einfache Autopilot hat 0,44) und Sichtweite */
export const MATE_RULES = { skill: 0.55, sight: 1.25 };
