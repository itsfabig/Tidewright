// =====================================================================
// KONFIGURATION DER WIRTSCHAFT: Waren, Rezepte, Inseln und Werkstätten.
//
// Nur Zahlen, kein Code. Wer nachbalancieren will, ändert hier und
// startet den Server neu. Server, Browser, Bots und Tests lesen alle
// diese Datei.
//
// Neue Ware? Dann auch eine Zeile in item_types der Datenbank anlegen
// (siehe supabase/migrations/20261223000000_werkstaetten.sql), sonst
// kann ein angemeldeter Spieler sie nicht besitzen.
//
// Drei Produktionsketten:
//   Schiffbau   Holz -> Planken -> Rumpfteile (+ Eisen) · Hanf -> Tauwerk, Segeltuch
//   Eisen       Eisenerz + Holzkohle (aus Holz) -> Eisen -> Kanonen, Werkzeug, Munition
//   Genuss      Baumwolle -> Tuch -> Kleidung · Zucker -> Rum · Tabak -> Zigarren
// =====================================================================

/**
 * Waren. base = Grundpreis in Gold (Preis bei Normalbestand).
 * Kategorien: nahrung, rohstoff, bauteil, handelsware kommen in den
 * Laderaum, munition und proviant haben eigene Räume an Bord.
 * luxury: zählt zum Luxusbedarf (fehlt er, wächst die Insel nicht).
 */
export const GOODS = {
  // Rohstoffe und Nahrung
  fisch:       { name: 'Fisch',       category: 'nahrung',     base: 4 },
  getreide:    { name: 'Getreide',    category: 'nahrung',     base: 5 },
  holz:        { name: 'Holz',        category: 'rohstoff',    base: 6 },
  eisenerz:    { name: 'Eisenerz',    category: 'rohstoff',    base: 5 },
  hanf:        { name: 'Hanf',        category: 'rohstoff',    base: 5 },
  baumwolle:   { name: 'Baumwolle',   category: 'rohstoff',    base: 6 },
  zucker:      { name: 'Zucker',      category: 'handelsware', base: 15, luxury: true },
  tabak:       { name: 'Tabak',       category: 'handelsware', base: 22, luxury: true },
  // Zwischenprodukte
  holzkohle:   { name: 'Holzkohle',   category: 'rohstoff',    base: 9 },
  eisen:       { name: 'Eisen',       category: 'rohstoff',    base: 18 },
  planken:     { name: 'Planken',     category: 'bauteil',     base: 12 },
  tauwerk:     { name: 'Tauwerk',     category: 'bauteil',     base: 14 },
  segeltuch:   { name: 'Segeltuch',   category: 'bauteil',     base: 10 },
  tuch:        { name: 'Tuch',        category: 'handelsware', base: 16 },
  // Endprodukte
  rumpfteile:  { name: 'Rumpfteile',  category: 'bauteil',     base: 70 },
  kanone:      { name: 'Kanone',      category: 'bauteil',     base: 120 },
  werkzeug:    { name: 'Werkzeug',    category: 'bauteil',     base: 32 },
  kleidung:    { name: 'Kleidung',    category: 'handelsware', base: 45, luxury: true },
  rum:         { name: 'Rum',         category: 'handelsware', base: 28, luxury: true },
  zigarren:    { name: 'Zigarren',    category: 'handelsware', base: 34, luxury: true },
  proviant:    { name: 'Proviant',    category: 'proviant',    base: 3 },
  rundkugel:   { name: 'Rundkugel',   category: 'munition',    base: 1 },
  kettenkugel: { name: 'Kettenkugel', category: 'munition',    base: 2 },
  kartaetsche: { name: 'Kartätsche',  category: 'munition',    base: 1 },
};

/**
 * Rezepte: Eingänge und Ausgang je Durchgang, Dauer eines Durchgangs in
 * Sekunden (Werkstatt ohne Ausbau) und die Stufe des Zweigs "Handwerke",
 * ab der die Werkstatt das Rezept kann. Die Inseln stellen mit denselben
 * Verhältnissen her (Eingänge pro Stück = in / out).
 */
export const RECIPES = {
  holzkohle:   { in: { holz: 1 },                     out: 1,  seconds: 20,  tier: 1, craft: 'Köhlerei' },
  planken:     { in: { holz: 1 },                     out: 1,  seconds: 30,  tier: 1, craft: 'Zimmerei' },
  tauwerk:     { in: { hanf: 2 },                     out: 1,  seconds: 30,  tier: 1, craft: 'Seilerei' },
  segeltuch:   { in: { hanf: 3 },                     out: 2,  seconds: 40,  tier: 1, craft: 'Weberei' },
  tuch:        { in: { baumwolle: 2 },                out: 1,  seconds: 40,  tier: 1, craft: 'Weberei' },
  proviant:    { in: { fisch: 1, getreide: 1 },       out: 4,  seconds: 30,  tier: 1, craft: 'Küche' },
  eisen:       { in: { eisenerz: 1, holzkohle: 1 },   out: 1,  seconds: 60,  tier: 2, craft: 'Schmiede' },
  werkzeug:    { in: { eisen: 1, holz: 1 },           out: 1,  seconds: 90,  tier: 2, craft: 'Schmiede' },
  rundkugel:   { in: { eisen: 1 },                    out: 25, seconds: 60,  tier: 2, craft: 'Schmiede' },
  kettenkugel: { in: { eisen: 1 },                    out: 10, seconds: 60,  tier: 2, craft: 'Schmiede' },
  kartaetsche: { in: { eisen: 1 },                    out: 25, seconds: 60,  tier: 2, craft: 'Schmiede' },
  rum:         { in: { zucker: 1 },                   out: 1,  seconds: 90,  tier: 2, craft: 'Brennerei' },
  zigarren:    { in: { tabak: 1 },                    out: 1,  seconds: 90,  tier: 2, craft: 'Tabakstube' },
  rumpfteile:  { in: { planken: 3, eisen: 1 },        out: 1,  seconds: 180, tier: 3, craft: 'Zimmerei' },
  kanone:      { in: { eisen: 4, holzkohle: 2 },      out: 1,  seconds: 240, tier: 3, craft: 'Schmiede' },
  kleidung:    { in: { tuch: 2 },                     out: 1,  seconds: 150, tier: 3, craft: 'Schneiderei' },
};

/**
 * Grundbedarf jeder Insel pro 1000 Einwohner und Minute. food: Fisch und
 * Getreide zusammen, gegenseitig austauschbar. Dazu kommen die Eingänge
 * der eigenen Produktion.
 */
export const DEMAND = {
  food: 4,
  holz: 1.2, holzkohle: 0.3, planken: 0.3, tauwerk: 0.2, segeltuch: 0.25, tuch: 0.1,
  eisen: 0.1, hanf: 0.2, werkzeug: 0.15, rumpfteile: 0.08, kanone: 0.03,
  proviant: 0.4, rundkugel: 2, kettenkugel: 0.5, kartaetsche: 0.5,
  zucker: 0.5, rum: 0.5, tabak: 0.5, zigarren: 0.3, kleidung: 0.25,
};

/**
 * Inseln: Startbevölkerung, Grenzen, Luxusaufschlag und Produktion
 * (Stück pro 1000 Einwohner und Minute). Jede Insel hat Schwerpunkte,
 * aber keine Monopole: jeden Rohstoff gibt es auf mindestens zwei Inseln.
 */
export const ISLANDS = {
  port_royal: {
    pop: 3000, popMin: 1200, popMax: 6000, luxury: 1.5,
    produce: { rum: 2.5, proviant: 4, zigarren: 1.5, kleidung: 0.6, zucker: 2, fisch: 4 },
  },
  eichenholm: {
    pop: 1500, popMin: 600, popMax: 3500,
    produce: { holz: 16, planken: 4, hanf: 5, tauwerk: 1.5, holzkohle: 3, rumpfteile: 0.6, eisenerz: 2 },
  },
  eisenfels: {
    pop: 1500, popMin: 600, popMax: 3500,
    produce: { eisenerz: 9, holzkohle: 4, eisen: 5, holz: 5, rundkugel: 25, kettenkugel: 6, kartaetsche: 6, werkzeug: 1.2, kanone: 0.3 },
  },
  zuckerbucht: {
    pop: 1800, popMin: 700, popMax: 4000,
    produce: { zucker: 9, tabak: 6, getreide: 8, baumwolle: 6, rum: 1 },
  },
  fischerhuk: {
    pop: 1600, popMin: 650, popMax: 3800,
    produce: { fisch: 16, getreide: 4, hanf: 3, baumwolle: 2, tabak: 1.5, segeltuch: 3, tuch: 2 },
  },
};

/** Stellschrauben der Inselwirtschaft */
export const ECONOMY_RULES = {
  rateScale: 0.6,        // alle Raten oben mal diesem Faktor (Stellschraube für das Tempo)
  targetMinutes: 35,     // Normalbestand = so viele Minuten Umsatz (Verbrauch + Produktion)
  minTarget: 30,         // ... aber mindestens so viele Stück
  capFactor: 3,          // Obergrenze = 3 x Normalbestand, darüber stoppt die Produktion
  spoilRate: 0.05,       // Überbestand verdirbt mit 5 % pro Minute
  growth: 0.002,         // satte Insel wächst bis 0,2 % pro Minute
  decline: 0.004,        // hungernde Insel schrumpft bis 0,4 % pro Minute
  hungerAt: 0.6,         // unter 60 % Nahrungsversorgung beginnt der Hunger
  fedAt: 0.9,            // ab 90 % wächst die Insel
};

/**
 * Die eigene Werkstatt: eine pro Spieler, in einem Hafen seiner Wahl.
 * Drei Ausbauzweige mit langen Timern. Stufe 1 hat man nach dem Bau.
 * Jede weitere Stufe kostet Gold und Material aus dem Hafenlager oder
 * Laderaum und braucht `minutes` Bauzeit. Es baut immer nur ein Zweig.
 */
export const WORKSHOP = {
  buildGold: 250,
  maxBatches: 50,                 // höchstens so viele Durchgänge pro Auftrag
  branches: {
    werkbank: {
      name: 'Werkbänke',
      about: 'Mehr Aufträge gleichzeitig und schnellere Arbeit',
      levels: [
        { slots: 1, speed: 1 },
        { slots: 1, speed: 0.8,  gold: 300,  items: { planken: 20, werkzeug: 2 },                minutes: 10 },
        { slots: 2, speed: 0.8,  gold: 800,  items: { planken: 40, werkzeug: 6, eisen: 10 },     minutes: 60 },
        { slots: 2, speed: 0.65, gold: 2000, items: { rumpfteile: 4, werkzeug: 12 },             minutes: 240 },
        { slots: 3, speed: 0.55, gold: 5000, items: { rumpfteile: 10, werkzeug: 25, kanone: 1 }, minutes: 720 },
      ],
    },
    lager: {
      name: 'Lager',
      about: 'Mehr Platz für fertige Ware im Werkstattlager',
      levels: [
        { capacity: 100 },
        { capacity: 250,  gold: 200,  items: { planken: 30 },                minutes: 10 },
        { capacity: 500,  gold: 600,  items: { planken: 60, tauwerk: 10 },   minutes: 60 },
        { capacity: 1000, gold: 1500, items: { rumpfteile: 4, tauwerk: 20 }, minutes: 240 },
        { capacity: 2000, gold: 4000, items: { rumpfteile: 10, eisen: 30 },  minutes: 720 },
      ],
    },
    handwerk: {
      name: 'Handwerke',
      about: 'Schaltet schwierigere Rezepte frei',
      levels: [
        { tier: 1 },
        { tier: 2, gold: 400,  items: { planken: 20, holzkohle: 20 },        minutes: 20 },
        { tier: 3, gold: 1500, items: { eisen: 20, werkzeug: 8, tuch: 10 },  minutes: 120 },
      ],
    },
  },
};

/** Stadtaufträge (Bonus bei Mangel) und Postfahrten, siehe server/orders.mjs */
export const ORDERS = {
  max: 3,                // so viele Stadtaufträge gleichzeitig, höchstens einer pro Hafen
  every: 45,             // Sekunden zwischen zwei neuen Aufträgen
  below: 0.85,           // nur Waren, von denen weniger als 85 % des Normalbestands da sind
  minutes: 25,           // so lange gilt ein Auftrag
  pause: 10,             // Minuten, bis derselbe Hafen dieselbe Ware wieder sucht
  minQty: 20, maxQty: 80,
  bonusShare: 0.5,       // Bonus pro Stück: Hälfte des Grundpreises ...
  minBonus: 4,           // ... aber mindestens so viel Gold
  maxTotal: 400,         // höchstens so viel Bonus pro Auftrag
  never: ['planken', 'segeltuch'],   // braucht die Werft, darf nie gesperrt sein
  mailBase: 25, mailPerKm: 14,       // Lohn einer Postfahrt
};

/** Auktionshaus in jedem Hafen: Angebote, Gesuche und NPC-Käufer, siehe server/auction.mjs */
export const AUCTION = {
  hours: 48,             // so lange läuft ein Auftrag (echte Zeit), danach kommt alles zurück
  maxOpen: 10,           // höchstens so viele offene Aufträge pro Kapitän
  maxQty: 1000, maxPrice: 10000,
  feePct: 2,             // Einstellgebühr in Prozent des Werts, mindestens 1 Gold
  taxPct: 3,             // Abgabe des Verkäufers vom Erlös
  npcEvery: 15,          // Sekunden, bis in jedem Hafen der nächste NPC-Käufer kommt
  npcMin: 0.8,           // ein Käufer zahlt je nach Laune zwischen 80 % ...
  npcMax: 0.97,          // ... und 97 % von dem, was der Markt für die Menge verlangen würde
  npcQty: 6,             // meist bis zu so viele Stück, bei großem Bedarf mehr
  npcPurse: 400,         // höchstens so viel Gold pro Einkauf (ein Stück geht immer)
};
