// =====================================================================
// SCHIFFE DER SPIELER: Preise, Laderaum, Versicherung (zum Nachbalancieren).
//
// Reine Daten, laufen im Browser (Anzeige in der Werft) und im Server
// (der bestimmt, was gezahlt wird). Kampfwerte stehen unter `hulls` in
// src/sim/config.js. Mannschaft, Laderaum, Munition und Proviant stehen
// zusätzlich in der Datenbank (ship_types, Migration 6): Wer sie hier
// ändert, ändert sie dort mit. Preise stehen nur hier.
// =====================================================================

import { CONFIG } from '../sim/config.js';

const ship = (hull, data) => ({ name: CONFIG.hulls[hull].label, crewMax: CONFIG.hulls[hull].crew, guns: CONFIG.hulls[hull].guns, ...data });

/**
 * price: Kaufpreis in Gold. speed: Tempo gegenüber der Fregatte.
 * ports: Werften, die diesen Typ bauen (ohne Angabe: alle).
 */
export const SHIP_TYPES = {
  schaluppe: ship('schaluppe', { price: 500, speed: 1.1, cargoCapacity: 60, ammoCapacity: 150, provisionsCapacity: 8,
    about: 'Einmaster, flach und wendig. Gut für Post und kleine Fuhren. Fällt der Mast, liegt sie fast still.' }),
  brigg: ship('brigg', { price: 1500, speed: 1.05, cargoCapacity: 160, ammoCapacity: 280, provisionsCapacity: 14,
    about: 'Bauchiger Zweimaster mit dem größten Laderaum und genug Kanonen gegen kleine Piraten.' }),
  fregatte: ship('fregatte', { price: 3500, speed: 1, cargoCapacity: 100, ammoCapacity: 400, provisionsCapacity: 20,
    ports: ['port_royal', 'eichenholm'], about: 'Ausgewogenes Kriegsschiff mit drei Masten.' }),
  schwer: ship('schwer', { price: 9000, speed: 0.92, cargoCapacity: 140, ammoCapacity: 600, provisionsCapacity: 30,
    ports: ['port_royal', 'eichenholm'], about: 'Dreimaster mit hohem Rumpf. Stark und zäh, aber langsam und träge.' }),
};

export const SHIP_RULES = {
  maxShips: 5,
  insurancePremium: 0.15,     // Beitrag, einmal pro Schiff, gilt bis zum Verlust
  insurancePayout: 0.6,       // Auszahlung beim Verlust, Anteil am Kaufpreis
  resale: 0.4,                // Verkauf an die Werft, Anteil am Kaufpreis bei heilem Schiff
  starter: 'schaluppe',       // kostenloser Ersatz, wenn das letzte Schiff verloren ist
};

const NAMES = ['Seeschwalbe', 'Albatros', 'Windsbraut', 'Morgenstern', 'Aurora', 'Seepferd', 'Kormoran', 'Merkur', 'Neptun', 'Wellenreiter', 'Isabella', 'Hoffnung'];
export const randomShipName = (random = Math.random) => NAMES[Math.floor(random() * NAMES.length)];

export const insuranceCost = type => Math.round(SHIP_TYPES[type].price * SHIP_RULES.insurancePremium);
export const insurancePays = type => Math.round(SHIP_TYPES[type].price * SHIP_RULES.insurancePayout);
/** Verkaufserlös, sinkt mit dem Zustand von Rumpf und Takelage */
export const resaleValue = s => Math.round(SHIP_TYPES[s.type].price * SHIP_RULES.resale * (s.hull + s.rig) / 200);
export const builtIn = (type, port) => !SHIP_TYPES[type].ports || SHIP_TYPES[type].ports.includes(port);

/** Das erste Schiff ist von Anfang an kostenlos versichert, die Ersatz-Schaluppe nie */
export const freeCover = s => !!s.starter && s.type !== SHIP_RULES.starter;
export const insurable = s => !s.insured && !s.starter;
/** Geschenkte Schiffe kann man nicht verkaufen */
export const sellable = s => !s.starter;
