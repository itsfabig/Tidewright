// =====================================================================
// DAS REICH ALS BAUHERR (zum Nachbalancieren). Nur Zahlen, kein Code.
//
// Das Reich besitzt die NPC-Handelsschiffe und eine kleine Kriegsflotte.
// Geht eines davon unter oder ist es zu alt, baut eine Werft Ersatz, und
// zwar aus echtem Material. Ablauf und Regeln: server/empire.mjs.
// Alle Zeiten sind Minuten der Inselwirtschaft (ZEITRAFFER gilt auch hier).
// =====================================================================

import { SHIP_TYPES } from './schiffe.js';

/** Bauteile wie beim Neubau eines Spielers, dazu Masten und Gerüst (Holz), Decks (Planken) und Beschläge (Eisen) */
const warship = (type, extra) => ({ ...SHIP_TYPES[type].material, ...extra });

/**
 * material: Bauteile für einen Neubau. minutes: Bauzeit, wenn alles da ist.
 * hull: Rumpf aus CONFIG.hulls (nur Kriegsschiffe). skill, cunning: siehe sim/ai.js.
 * ports: Werften, die diesen Typ bauen (ohne Angabe: alle).
 */
export const EMPIRE_SHIPS = {
  klein: { name: 'Schoner', minutes: 6, material: { rumpfteile: 2, segeltuch: 10, tauwerk: 8, kanone: 1, planken: 10, holz: 40, eisen: 6 } },
  gross: { name: 'Ostindienfahrer', minutes: 10, material: { rumpfteile: 4, segeltuch: 18, tauwerk: 14, kanone: 2, planken: 20, holz: 70, eisen: 12 } },
  brigg: { name: 'Reichsbrigg', minutes: 10, hull: 'brigg', skill: 0.55, speed: 1.1, material: warship('brigg', { planken: 20, holz: 60, eisen: 12 }) },
  fregatte: { name: 'Reichsfregatte', minutes: 15, hull: 'fregatte', skill: 0.6, cunning: true, speed: 1.1, ports: SHIP_TYPES.fregatte.ports, material: warship('fregatte', { planken: 30, holz: 90, eisen: 20 }) },
};

export const EMPIRE = {
  /** Kriegsflotte. ready: ist in einer neuen Welt schon da, die anderen werden erst gebaut */
  navy: [
    { type: 'brigg', name: 'Falke', ready: true },
    { type: 'fregatte', name: 'Leopard' },
    { type: 'brigg', name: 'Seeadler' },
  ],
  maxSites: 4,             // so viele Schiffe baut das Reich gleichzeitig, höchstens eines je Hafen
  haulEvery: 1,            // Minuten, nach denen die Werft wieder Material vom Markt holt ...
  haulShare: 0.1,          // ... höchstens so viel vom ganzen Bedarf auf einmal
  reserve: 0.5,            // so viel vom Normalbestand lässt sie den anderen übrig ...
  patience: 20,            // ... bis sie so lange gewartet hat, danach nur noch
  reserveLate: 0.2,
  bonus: 0.2,              // Aufschlag auf den Verkaufspreis, wenn Spieler direkt an die Baustelle liefern.
                           // Muss unter dem Abstand zwischen Kauf- und Verkaufspreis bleiben (Test), sonst entsteht Gold aus dem Nichts
  minTraders: 10,          // sind weniger Händler unterwegs, springt sofort einer aus Übersee ein: Ohne Händler kommt auch kein Baumaterial an
  // Kriegsschiffe auf See
  sight: 1400, giveUp: 2000,
  retreat: 0.45,           // unter diesem Anteil am Rumpf geht es in den nächsten Hafen
  dockMinutes: 2,          // so lange liegt ein Kriegsschiff mindestens zur Reparatur
};
