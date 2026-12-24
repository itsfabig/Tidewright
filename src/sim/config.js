// =====================================================================
// Alle Balancing-Werte an einer Stelle. Später werden Schiffstypen und
// Munition aus Stammdaten (ship_types, item_types) geladen, siehe
// docs/konzept.md. `ship` beschreibt die Fregatte, `hulls` leitet daraus die
// anderen Rümpfe ab (Anteile an den Werten der Fregatte, dazu eigene Maße und Masten).
// =====================================================================

import { DEG } from './util.js';

export const CONFIG = {
  world: { w: 4000, h: 4000, margin: 80 },
  // Der Wind pendelt um `base`, höchstens `maxShift` nach jeder Seite. every: Sekunden von einer Drehung
  // zur nächsten, shiftRate: Drehung je Sekunde. Im Duell wechselt er oft, auf der großen Karte dauert
  // eine Fahrt viele Minuten, dort hält er länger und dreht sanfter.
  wind: {
    base: 45 * DEG, maxShift: 35 * DEG,
    duel: { every: [25, 50], shiftRate: 1.2 * DEG },
    openWorld: { every: [180, 360], shiftRate: 0.5 * DEG },
  },
  knots: 0.8,                // Umrechnung Spiel-Einheiten/s -> Knoten (Anzeige)
  gravity: 16,               // Schwerkraft für Kugeln (Einheiten/s²)
  ship: {
    length: 46, beam: 13,
    hullTop: 4,              // Höhe des Schanzkleids über Wasser
    draft: 1.4,              // bis zu dieser Tiefe kann eine Kugel noch den Rumpf treffen
    rigTop: 34,              // Höhe der Mastspitzen
    gunHeight: 2.5,          // Höhe der Stückpforten
    maxSpeed: 18,            // Einheiten/s bei 100 % Segel und optimalem Kurs
    accel: 0.9, decel: 0.45,  // Annäherung an die Zielgeschwindigkeit je Sekunde: 0.9 = rund 90 % in 2,5 s
    rudderRate: 2.2, minTurnRadius: 28, minSteerSpeed: 4, turnInertia: 3.5, rudderDrag: 0.25,
    heelRate: 1.6,           // wie schnell die Krängung dem Wind folgt
    sailRate: 0.9,           // Segelfläche pro Sekunde (bei voller Mannschaft)
    heelMax: 5 * DEG,        // maximale Krängung
    heelAim: 0.35,           // so stark wirkt die Krängung auf die Rohrerhöhung
    structure: 260,          // Rumpfstruktur: 0 = Schiff bricht auseinander
    // Panzerung je Zone: Trefferpunkte und Holzdicke (gegen Durchschlag)
    armor: {
      bow: { hp: 80, thick: 52 }, stern: { hp: 45, thick: 26 },
      port: { hp: 100, thick: 48 }, starboard: { hp: 100, thick: 48 },
    },
    // Masten: Position entlang des Rumpfs (Anteil der Länge, + = achtern),
    // Anteil am Vortrieb (Summe 1), Mast-HP und Segel-HP. reach: so weit vor und hinter
    // dem Mast trifft eine Kugel seine Segel. steer: Wendigkeit, wenn er fehlt
    masts: [
      { name: 'Fockmast', pos: -0.24, share: 0.32, hp: 55, sail: 90, reach: 6, steer: 0.85 },
      { name: 'Großmast', pos: 0, share: 0.43, hp: 75, sail: 120, reach: 6, steer: 1 },
      { name: 'Besanmast', pos: 0.22, share: 0.25, hp: 45, sail: 70, reach: 6, steer: 0.75 },
    ],
    bareRow: 0.6,            // ohne einen einzigen Mast wird gerudert: Anteil am Rudertempo in der Flaute
    crew: 220,
    strikeAt: 0.12,          // unter 12 % Mannschaft wird die Flagge gestrichen
    guns: 8, gunInterval: 0.06,
    reload: 7,               // Sekunden je Seite mit voller Mannschaft, gilt für alle Schiffe
    muzzleSpeed: 170,
    elevMin: -2 * DEG, elevMax: 7 * DEG,
    spread: 1.5 * DEG, elevSpread: 0.3 * DEG, speedJitter: 0.04,
    penFalloff: 0.55,        // Durchschlag verliert bis zur Maximaldistanz 55 %
    maxRange: 430,
    waterMax: 100, leakRate: 0.75, pumpRate: 1.2,
    repair: {
      hull: { time: 12, cooldown: 60, charges: 3 },
      rig: { time: 10, cooldown: 50, charges: 3 },
    },
  },
  // Rümpfe: size = Maßstab, structure/armor/rig/turn = Anteil an der Fregatte, guns = Kanonen je Seite.
  // length, beam, hullTop, rigTop und masts ersetzen die Werte der Fregatte und werden noch mit size
  // malgenommen (die Mastwerte mit rig). Weniger Masten: jeder einzelne hält mehr aus und zählt mehr.
  //
  // handling = Fahrverhalten, alles gegenüber der Fregatte (1):
  //   accel   Fahrt aufnehmen           coast  Fahrt verlieren, klein = läuft lange nach
  //   swing   wie schnell das Schiff ins Drehen kommt und wieder aufhört
  //   sails   Segel setzen und reffen   row    Tempo beim Rudern
  //   cargo   so viel Fahrt kostet ein voller Laderaum
  // polar = eigenes Polardiagramm, sonst gilt POLAR. Jede Klasse erreicht irgendwo etwa 1, aber auf einem anderen
  // Kurs: Schratsegler (Schaluppe, Schoner) am Wind, große Rahsegler vor dem Wind. So ist kein Schiff überall
  // schneller. Das Höchsttempo selbst (speed in config/schiffe.js) liegt absichtlich nah beieinander.
  hulls: {
    schaluppe: { label: 'Schaluppe', size: 0.72, structure: 0.45, armor: 0.5, rig: 0.6, turn: 1.35, guns: 4, crew: 80,
      handling: { accel: 1.5, coast: 1.5, swing: 1.5, sails: 1.5, row: 1.1, cargo: 0.15 },
      polar: [[0, -0.08], [25, -0.02], [35, 0.16], [45, 0.48], [60, 0.79], [75, 0.93], [95, 1], [120, 0.96], [140, 0.88], [160, 0.75], [180, 0.64]],
      length: 46, beam: 11.6, hullTop: 3, rigTop: 36,
      masts: [{ name: 'Mast', pos: -0.1, share: 1, hp: 150, sail: 280, reach: 11, steer: 0.7 }] },
    // Schoner: Gaffelsegel an beiden Masten, läuft am höchsten am Wind. Vor dem Wind fehlt ihm das Rahtuch.
    schoner: { label: 'Schoner', size: 0.8, structure: 0.52, armor: 0.55, rig: 0.62, turn: 1.2, guns: 4, crew: 75,
      length: 49, beam: 12, hullTop: 3.1, rigTop: 35,
      handling: { accel: 1.3, coast: 1.1, swing: 1.25, sails: 1.35, row: 1, cargo: 0.18 },
      polar: [[0, -0.06], [25, 0], [35, 0.24], [45, 0.58], [60, 0.86], [75, 0.97], [95, 1], [120, 0.94], [140, 0.83], [160, 0.69], [180, 0.58]],
      masts: [
        { name: 'Fockmast', pos: -0.2, share: 0.42, hp: 75, sail: 130, reach: 8, steer: 0.8 },
        { name: 'Großmast', pos: 0.1, share: 0.58, hp: 95, sail: 170, reach: 9, steer: 0.75 },
      ] },
    brigg: { label: 'Brigg', size: 0.86, structure: 0.72, armor: 0.8, rig: 0.8, turn: 1.1, guns: 6, crew: 140,
      handling: { accel: 1, coast: 0.9, swing: 1.1, sails: 1.1, row: 0.9, cargo: 0.13 },
      polar: [[0, -0.08], [25, -0.04], [35, 0.06], [45, 0.34], [60, 0.66], [75, 0.85], [95, 0.96], [120, 1], [140, 0.97], [160, 0.87], [180, 0.78]],
      length: 45, beam: 14.6, hullTop: 4.2, rigTop: 34,
      masts: [
        { name: 'Fockmast', pos: -0.21, share: 0.45, hp: 80, sail: 130, reach: 7.5, steer: 0.8 },
        { name: 'Großmast', pos: 0.13, share: 0.55, hp: 95, sail: 150, reach: 8.5, steer: 0.75 },
      ] },
    // Fleute: runder Bauch, kleine Mannschaft. Kommt schwer in Fahrt, die Ladung bremst sie dafür kaum.
    fleute: { label: 'Fleute', size: 0.98, structure: 0.85, armor: 0.7, rig: 0.85, turn: 0.75, guns: 4, crew: 80,
      length: 46, beam: 15.6, hullTop: 4.4, rigTop: 33,
      handling: { accel: 0.5, coast: 0.45, swing: 0.7, sails: 0.8, row: 0.65, cargo: 0.05 },
      polar: [[0, -0.09], [25, -0.06], [35, 0.04], [45, 0.3], [60, 0.6], [75, 0.79], [95, 0.92], [120, 0.99], [140, 1], [160, 0.94], [180, 0.87]],
      masts: [
        { name: 'Fockmast', pos: -0.24, share: 0.35, hp: 60, sail: 95, reach: 6.5, steer: 0.85 },
        { name: 'Großmast', pos: 0, share: 0.45, hp: 75, sail: 120, reach: 6.5, steer: 1 },
        { name: 'Besanmast', pos: 0.24, share: 0.2, hp: 45, sail: 60, reach: 6, steer: 0.75 },
      ] },
    // Korvette: schlanker Jäger mit glattem Deck. Schnell auf halbem Wind, hält aber keinen langen Kampf aus.
    korvette: { label: 'Korvette', size: 0.92, structure: 0.68, armor: 0.65, rig: 0.75, turn: 1.12, guns: 7, crew: 150,
      length: 48, beam: 12, hullTop: 3.3, rigTop: 35,
      handling: { accel: 1.2, coast: 1, swing: 1.15, sails: 1.2, row: 1.2, cargo: 0.2 },
      polar: [[0, -0.08], [25, -0.03], [35, 0.09], [45, 0.41], [60, 0.74], [75, 0.91], [95, 1], [120, 0.99], [140, 0.91], [160, 0.77], [180, 0.67]] },
    fregatte: { label: 'Fregatte', size: 1, structure: 1, armor: 1, rig: 1, turn: 1, guns: 8, crew: 220 },
    schwer: { label: 'Schwere Fregatte', size: 1.15, structure: 1.45, armor: 1.3, rig: 1.25, turn: 0.75, guns: 11, crew: 300,
      handling: { accel: 0.55, coast: 0.5, swing: 0.7, sails: 0.8, row: 0.85, cargo: 0.12 },
      polar: [[0, -0.09], [25, -0.05], [35, 0.04], [45, 0.31], [60, 0.62], [75, 0.81], [95, 0.94], [120, 1], [140, 0.98], [160, 0.9], [180, 0.82]],
      length: 48, beam: 13.6, hullTop: 5.4, rigTop: 36 },
  },
  // Aktive Fähigkeiten: time = Wirkdauer in s, cooldown = Abklingzeit danach in s
  abilities: {
    // Vollzeug: jeder Fetzen Tuch an die Rahen, kurzer Sprint zum Einholen oder Fliehen
    sprint: { label: 'Vollzeug', time: 8, cooldown: 40, speed: 1.35, accel: 2 },
    // Hartruder: sehr enge Kurve, kostet aber Fahrt
    turn: { label: 'Hartruder', time: 3.5, cooldown: 25, turn: 1.9, drag: 0.3 },
    // Doppelladung: die nächste Breitseite trifft härter, schlägt auf Distanz aber schlechter durch
    double: { label: 'Doppelladung', time: 12, cooldown: 35, dmg: 1.6, pen: 0.85 },
  },
  // Munitionsarten: Gegenstand in der Datenbank (item_types), Durchschlag, Schaden an Panzer/Struktur, Takelage, Masten,
  // Mannschaft, Reichweite (Anteil) und Streuung
  ammo: {
    round: { label: 'Rundkugel', item: 'rundkugel', pen: 100, dmg: 13, rig: 6, mast: 5, crew: [1, 3], range: 1, spread: 1, stopsAtRig: false },
    chain: { label: 'Kettenkugel', item: 'kettenkugel', pen: 18, dmg: 2, rig: 20, mast: 3, crew: [0, 1], range: 0.6, spread: 1.6, stopsAtRig: true },
    grape: { label: 'Kartätsche', item: 'kartaetsche', pen: 32, dmg: 2.5, rig: 3, mast: 0, crew: [5, 9], range: 0.38, spread: 2.6, stopsAtRig: false },
  },
};

/** Polardiagramm der Fregatte: Winkel zum Wind (Grad) -> Anteil der Maximalgeschwindigkeit */
export const POLAR = [
  [0, -0.08], [25, -0.04], [35, 0.06], [45, 0.35], [60, 0.68], [75, 0.86],
  [95, 0.97], [120, 1.0], [140, 0.95], [160, 0.82], [180, 0.72],
];
