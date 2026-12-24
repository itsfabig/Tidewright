// =====================================================================
// SCHIFFE DER SPIELER: Preise, Laderaum, Versicherung (zum Nachbalancieren).
//
// Reine Daten, laufen im Browser (Anzeige in der Werft) und im Server
// (der bestimmt, was gezahlt wird). Kampfwerte stehen unter `hulls` in
// src/sim/config.js. Mannschaft, Laderaum, Munition und Proviant stehen
// zusätzlich in der Datenbank (ship_types, Migrationen 6 und 15): Wer sie hier
// ändert, ändert sie dort mit. Preise und Baumaterial stehen nur hier.
// =====================================================================

import { CONFIG } from '../sim/config.js';

const ship = (hull, data) => ({ name: CONFIG.hulls[hull].label, crewMax: CONFIG.hulls[hull].crew, guns: CONFIG.hulls[hull].guns, ...data });

/** Große Werften, zwei je Reich: Hier entstehen auch Fregatten */
const YARDS = ['port_royal', 'eichenholm', 'rabennest', 'schmugglerbucht'];

/**
 * price: Wert in Gold, danach richten sich Versicherung und Wiederverkauf. Was ein Neubau
 *   wirklich kostet, hängt vom Material ab (src/port/shipyard.js): am Normalbestand etwa so viel.
 * material: Bauteile für einen Neubau. Rumpfteile sind der Engpass (nur zwei Häfen stellen sie her):
 *   In der Simulation kosten sie damit gut das Doppelte des Grundpreises, mit mehr werden sie zu knapp.
 * labour: Arbeitslohn der Werft in Gold.
 * repair: Planken bzw. Segeltuch je 10 % Schaden.
 * speed: Höchsttempo gegenüber der Fregatte. Bleibt absichtlich eng beieinander: Wer überall schneller ist, sucht sich
 *   jeden Kampf aus. Auf welchem Kurs ein Schiff schnell ist und wie es sich fährt, steht unter hulls in src/sim/config.js.
 * ports: Werften, die diesen Typ bauen (ohne Angabe: alle).
 */
export const SHIP_TYPES = {
  schaluppe: ship('schaluppe', { price: 500, labour: 110, repair: 1, material: { rumpfteile: 1, segeltuch: 6, tauwerk: 5, kanone: 1 },
    speed: 1.06, cargoCapacity: 60, ammoCapacity: 150, provisionsCapacity: 8,
    about: 'Einmaster, flach und sehr wendig, gut am Wind. Gut für Post und kleine Fuhren. Fällt der Mast, liegt sie fast still.' }),
  schoner: ship('schoner', { price: 1000, labour: 300, repair: 1, material: { rumpfteile: 2, segeltuch: 9, tauwerk: 7, kanone: 2 },
    speed: 1.05, cargoCapacity: 95, ammoCapacity: 160, provisionsCapacity: 12,
    about: 'Schneller Händler für eilige Ware. Am Wind holt ihn kaum jemand ein, vor dem Wind schon. Hält wenig aus.' }),
  brigg: ship('brigg', { price: 1500, labour: 480, repair: 2, material: { rumpfteile: 4, segeltuch: 12, tauwerk: 9, kanone: 2 },
    speed: 1.02, cargoCapacity: 160, ammoCapacity: 280, provisionsCapacity: 14,
    about: 'Zweimaster für alles: viel Laderaum, genug Kanonen gegen kleine Piraten und auf jedem Kurs brauchbar.' }),
  fleute: ship('fleute', { price: 2200, labour: 720, repair: 2, material: { rumpfteile: 6, segeltuch: 16, tauwerk: 11, kanone: 3 },
    speed: 0.95, cargoCapacity: 240, ammoCapacity: 150, provisionsCapacity: 16,
    about: 'Bauchiger Frachter mit dem größten Laderaum und kleiner Mannschaft. Träge und fast wehrlos, läuft aber voll beladen kaum langsamer und vor dem Wind gut.' }),
  korvette: ship('korvette', { price: 2800, labour: 940, repair: 2, material: { rumpfteile: 7, segeltuch: 19, tauwerk: 13, kanone: 4 },
    speed: 1.04, cargoCapacity: 70, ammoCapacity: 320, provisionsCapacity: 18,
    ports: YARDS, about: 'Schlanker Jäger: holt Händler ein und weicht großen Kriegsschiffen aus. Einen langen Schlagabtausch mit einer Fregatte verliert sie.' }),
  fregatte: ship('fregatte', { price: 3500, labour: 1200, repair: 2, material: { rumpfteile: 8, segeltuch: 22, tauwerk: 15, kanone: 5 },
    speed: 1, cargoCapacity: 100, ammoCapacity: 400, provisionsCapacity: 20,
    ports: YARDS, about: 'Ausgewogenes Kriegsschiff mit drei Masten.' }),
  schwer: ship('schwer', { price: 9000, labour: 3700, repair: 3, material: { rumpfteile: 20, segeltuch: 35, tauwerk: 25, kanone: 12 },
    speed: 0.96, cargoCapacity: 140, ammoCapacity: 600, provisionsCapacity: 30,
    ports: YARDS, about: 'Dreimaster mit hohem Rumpf. Stark und zäh, aber träge. Mit Wind von hinten holt sie auch schnelle Schiffe ein.' }),
};

export const SHIP_RULES = {
  maxShips: 5,
  yardMarkup: 1.15,           // Material, das die Werft für dich am Markt kauft, kostet 15 % mehr
  insurancePremium: 0.15,     // Beitrag, einmal pro Schiff, gilt bis zum Verlust
  insurancePayout: 0.6,       // Auszahlung beim Verlust, Anteil am Wert
  resale: 0.4,                // Verkauf an die Werft, Anteil am Wert bei heilem Schiff
  starter: 'schaluppe',       // kostenloser Ersatz, wenn das letzte Schiff verloren ist
};

/**
 * Womit jeder neue Kapitän beginnt. Für Konten steht dasselbe in der Datenbank
 * (ensure_player, Migration 14), test/ships.test.js vergleicht beide.
 * aboard: Munition und Proviant an Bord, store: Bauteile im Hafenlager.
 */
export const START = {
  type: 'schaluppe', name: 'Möwe', port: 'port_royal', gold: 500,
  aboard: { rundkugel: 90, kettenkugel: 25, kartaetsche: 25, proviant: 8 },
  store: { planken: 10, segeltuch: 5 },
};

const NAMES = ['Seeschwalbe', 'Albatros', 'Windsbraut', 'Morgenstern', 'Aurora', 'Seepferd', 'Kormoran', 'Merkur', 'Neptun', 'Wellenreiter', 'Isabella', 'Hoffnung'];
export const randomShipName = (random = Math.random) => NAMES[Math.floor(random() * NAMES.length)];

export const insuranceCost = type => Math.round(SHIP_TYPES[type].price * SHIP_RULES.insurancePremium);
export const insurancePays = type => Math.round(SHIP_TYPES[type].price * SHIP_RULES.insurancePayout);
/** Verkaufserlös, sinkt mit dem Zustand von Rumpf und Takelage */
export const resaleValue = s => Math.round(SHIP_TYPES[s.type].price * SHIP_RULES.resale * (s.hull + s.rig) / 200);
export const builtIn = (type, port) => !SHIP_TYPES[type].ports || SHIP_TYPES[type].ports.includes(port);

/** Geschenkte Schiffe sind kostenlos versichert, nur die Schaluppe nicht: Sie wird umsonst ersetzt, wenn sie das letzte Schiff war */
export const freeCover = s => !!s.starter && s.type !== SHIP_RULES.starter;
export const insurable = s => !s.insured && !s.starter;
/** Geschenkte Schiffe kann man nicht verkaufen */
export const sellable = s => !s.starter;
