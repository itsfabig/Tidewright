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
//   Eisen       Eisenerz + Holzkohle (aus Holz) -> Eisen -> Kanonen, Werkzeug, Waffen, Munition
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
  tuch:        { name: 'Tuch',        category: 'handelsware', base: 18 },
  // Endprodukte
  rumpfteile:  { name: 'Rumpfteile',  category: 'bauteil',     base: 70 },
  kanone:      { name: 'Kanone',      category: 'bauteil',     base: 120 },
  werkzeug:    { name: 'Werkzeug',    category: 'bauteil',     base: 32 },
  waffen:      { name: 'Waffen',      category: 'bauteil',     base: 46 },
  kleidung:    { name: 'Kleidung',    category: 'handelsware', base: 52, luxury: true },
  rum:         { name: 'Rum',         category: 'handelsware', base: 28, luxury: true },
  zigarren:    { name: 'Zigarren',    category: 'handelsware', base: 34, luxury: true },
  proviant:    { name: 'Proviant',    category: 'proviant',    base: 3 },
  rundkugel:   { name: 'Rundkugel',   category: 'munition',    base: 1 },
  kettenkugel: { name: 'Kettenkugel', category: 'munition',    base: 2 },
  kartaetsche: { name: 'Kartätsche',  category: 'munition',    base: 1 },
};

/**
 * Rezepte: Eingänge und Ausgang je Durchgang, Dauer eines Durchgangs in
 * Sekunden (bei Tempo 100 %) und Lohn in Gold je Durchgang. Die Inseln
 * stellen mit denselben Verhältnissen her (Eingänge pro Stück = in / out).
 *
 * Der Lohn ist so gewählt, dass zum Grundpreis kaum etwas übrig bleibt:
 * Rohstoffe vom Markt holen und gleich hier verkaufen soll niemanden reich
 * machen. Gewinn bringen ein guter Standort und eigene Fahrten.
 */
export const RECIPES = {
  // Sägewerk
  planken:     { in: { holz: 1 },                     out: 1,  seconds: 30,  wage: 3 },
  holzkohle:   { in: { holz: 1 },                     out: 1,  seconds: 20,  wage: 1 },
  rumpfteile:  { in: { planken: 3, eisen: 1 },        out: 1,  seconds: 120, wage: 3 },
  // Schmiede
  eisen:       { in: { eisenerz: 1, holzkohle: 1 },   out: 1,  seconds: 40,  wage: 1 },
  werkzeug:    { in: { eisen: 1, holz: 1 },           out: 1,  seconds: 60,  wage: 2 },
  rundkugel:   { in: { eisen: 1 },                    out: 25, seconds: 60,  wage: 2 },
  kettenkugel: { in: { eisen: 1 },                    out: 10, seconds: 60,  wage: 1 },
  kartaetsche: { in: { eisen: 1 },                    out: 25, seconds: 60,  wage: 2 },
  kanone:      { in: { eisen: 4, holzkohle: 2 },      out: 1,  seconds: 180, wage: 6 },
  waffen:      { in: { eisen: 2, holz: 1 },           out: 1,  seconds: 90,  wage: 3 },
  // Weberei
  tuch:        { in: { baumwolle: 2 },                out: 1,  seconds: 40,  wage: 1 },
  segeltuch:   { in: { hanf: 3 },                     out: 2,  seconds: 40,  wage: 1 },
  tauwerk:     { in: { hanf: 2 },                     out: 1,  seconds: 30,  wage: 1 },
  kleidung:    { in: { tuch: 2 },                     out: 1,  seconds: 120, wage: 3 },
  // Brennerei und Tabakstube
  rum:         { in: { zucker: 1 },                   out: 1,  seconds: 60,  wage: 5 },
  zigarren:    { in: { tabak: 1 },                    out: 1,  seconds: 60,  wage: 4 },
  // Nur die Inseln selbst, bis es eine Bäckerei oder Räucherei gibt
  proviant:    { in: { fisch: 1, getreide: 1 },       out: 4,  seconds: 30,  wage: 1 },
};

/**
 * Werkstatttypen: Jede Werkstatt kann nur die Rezepte ihres Typs. Jeder Typ
 * darf in jedem Hafen stehen, ob es sich lohnt, entscheiden die Preise dort.
 * start: Rezepte ab dem Bau. crafts: Fachlinien, sie steigen durch Herstellen
 * (Stufen und Wirkung siehe WORKSHOP.craft). needs: Rezept -> [Fachlinie, Stufe],
 * ab der es freigeschaltet ist.
 */
export const WORKSHOP_TYPES = {
  saegewerk: {
    name: 'Sägewerk', about: 'Holz wird zu Planken, Holzkohle und Rumpfteilen',
    start: ['planken', 'holzkohle'],
    crafts: {
      zuschnitt: { name: 'Zuschnitt', items: ['planken'] },
      koehlerei: { name: 'Köhlerei', items: ['holzkohle'] },
      schiffsteile: { name: 'Schiffsteile', items: ['rumpfteile'] },
    },
    needs: { rumpfteile: ['zuschnitt', 2] },
  },
  schmiede: {
    name: 'Schmiede', about: 'Erz und Holzkohle werden zu Eisen, daraus Kanonen, Werkzeug, Waffen und Munition',
    start: ['eisen'],
    crafts: {
      verhuettung: { name: 'Verhüttung', items: ['eisen'] },
      werkzeugbau: { name: 'Werkzeug', items: ['werkzeug'] },
      munition: { name: 'Munition', items: ['rundkugel', 'kettenkugel', 'kartaetsche'] },
      geschuetze: { name: 'Kanonen', items: ['kanone'] },
      waffenbau: { name: 'Waffen', items: ['waffen'] },
    },
    needs: { werkzeug: ['verhuettung', 1], rundkugel: ['verhuettung', 1], kettenkugel: ['verhuettung', 1], kartaetsche: ['verhuettung', 1], kanone: ['verhuettung', 2], waffen: ['verhuettung', 2] },
  },
  weberei: {
    name: 'Weberei', about: 'Baumwolle wird zu Tuch und Kleidung, Hanf zu Segeltuch und Tauwerk',
    start: ['tuch', 'segeltuch', 'tauwerk'],
    crafts: {
      tuchmacherei: { name: 'Tuchmacherei', items: ['tuch'] },
      schiffsbedarf: { name: 'Segel und Taue', items: ['segeltuch', 'tauwerk'] },
      schneiderei: { name: 'Schneiderei', items: ['kleidung'] },
    },
    needs: { kleidung: ['tuchmacherei', 2] },
  },
  brennerei: {
    name: 'Brennerei', about: 'Zucker wird zu Rum',
    start: ['rum'],
    crafts: { brennkunst: { name: 'Brennkunst', items: ['rum'] } },
    needs: {},
  },
  tabakstube: {
    name: 'Tabakstube', about: 'Tabak wird zu Zigarren',
    start: ['zigarren'],
    crafts: { zigarrendrehen: { name: 'Zigarrendrehen', items: ['zigarren'] } },
    needs: {},
  },
};

/**
 * Grundbedarf jeder Insel pro 1000 Einwohner und Minute. food: Fisch und
 * Getreide zusammen, gegenseitig austauschbar. Dazu kommen die Eingänge
 * der eigenen Produktion. Holz, Eisen, Segeltuch und andere Schiffbauwaren
 * fehlen mit Absicht: Sie verbraucht nur, wer wirklich baut oder repariert,
 * also Spieler und die Reiche (src/config/reich.js).
 */
export const DEMAND = {
  food: 4,
  tuch: 0.1, werkzeug: 0.15,
  proviant: 0.4, rundkugel: 2, kettenkugel: 0.5, kartaetsche: 0.5,
  zucker: 0.5, rum: 0.5, tabak: 0.5, zigarren: 0.3, kleidung: 0.25,
};

/**
 * Häfen: Startbevölkerung, Grenzen, Luxusaufschlag und Produktion
 * (Stück pro 1000 Einwohner und Minute). Nahrung, Holz und Proviant macht jedes
 * Reich selbst. Darüber hinaus hat jedes seine Schwerpunkte und muss den Rest beim
 * anderen kaufen. Keine Monopole: Jeden Rohstoff gibt es in mindestens zwei Häfen.
 *
 * start: Lager in einer frischen Welt als Anteil am Normalbestand. Die Werte
 * stammen aus einer Welt, die einige Stunden nur mit NPC-Händlern lief: Erzeuger
 * sind voll, Abnehmer knapp. Lägen alle Lager gleich, brächte am Anfang keine
 * Fuhre Gewinn. Fehlende Waren starten normal, beim Erzeuger mit 150 %.
 */
export const ISLANDS = {
  // Krone: Holz, Erz und Eisen, Waffen und Kleidung. Zucker und Tabak wachsen hier kaum
  port_royal: {
    pop: 3000, popMin: 1200, popMax: 6000, luxury: 1.5,
    produce: { kleidung: 1.1, waffen: 0.25, werkzeug: 0.5, proviant: 3, fisch: 4, tuch: 1, tabak: 1.5, rum: 0.6 },
    start: {
      fisch: 1.2, getreide: 0.8, holz: 0.5, eisenerz: 1.5, hanf: 1.6, baumwolle: 0.3, zucker: 0.7, tabak: 0.8, holzkohle: 1.8,
      eisen: 0.5, planken: 1.2, tuch: 0.8, waffen: 2.2, kleidung: 2.2, rum: 0.7, zigarren: 0.3, proviant: 2.1, kartaetsche: 1.2,
    },
  },
  kornfelde: {
    pop: 1600, popMin: 650, popMax: 3800,
    produce: { getreide: 19, fisch: 6, baumwolle: 10, tuch: 3, proviant: 4, zucker: 1.2, kleidung: 0.2 },
    start: {
      fisch: 2.3, getreide: 2.3, eisenerz: 1.6, hanf: 1.6, baumwolle: 0.9, zucker: 1.2, tabak: 0.5, holzkohle: 1.5, eisen: 0.8,
      segeltuch: 0.8, werkzeug: 1.2, waffen: 0.8, kleidung: 1.3, rum: 0.5, zigarren: 0.4, proviant: 3, rundkugel: 0.4, kettenkugel: 0.6,
      kartaetsche: 0.5,
    },
  },
  eichenholm: {
    pop: 1500, popMin: 600, popMax: 3500,
    produce: { holz: 17, planken: 3, hanf: 8, rumpfteile: 0.32, holzkohle: 3, eisenerz: 2 },
    start: {
      fisch: 0.6, getreide: 0.4, holz: 1.9, eisenerz: 2.8, hanf: 3, baumwolle: 0.6, tabak: 0.5, holzkohle: 2.6, eisen: 0.5,
      planken: 1.8, werkzeug: 1.2, waffen: 1.3, rum: 0.6, zigarren: 0.6, proviant: 1.2, rundkugel: 0.7, kettenkugel: 1.2,
    },
  },
  eisenfels: {
    pop: 1500, popMin: 600, popMax: 3500,
    produce: { eisenerz: 12, eisen: 8.5, holzkohle: 6, holz: 5, kanone: 0.17, werkzeug: 0.8, waffen: 0.3, rundkugel: 10 },
    start: {
      fisch: 0.8, getreide: 0.8, holz: 0.9, eisenerz: 2.2, hanf: 1.5, baumwolle: 0.6, zucker: 0.6, tabak: 0.6, eisen: 1,
      planken: 1.2, waffen: 1.8, kleidung: 0.5, rum: 0.3, zigarren: 0.4, proviant: 1.5, rundkugel: 1.8,
    },
  },
  ankerwacht: {
    pop: 1400, popMin: 550, popMax: 3300,
    produce: { rundkugel: 25, kettenkugel: 7, kartaetsche: 7, tauwerk: 0.8, segeltuch: 0.7, holzkohle: 4, hanf: 3, fisch: 6, holz: 4 },
    start: {
      getreide: 0.8, holz: 1.1, eisenerz: 1.6, baumwolle: 0.6, zucker: 1.2, tabak: 0.6, holzkohle: 2.7, eisen: 0.5, planken: 1.3,
      waffen: 1.3, rum: 0.6, zigarren: 0.5, rundkugel: 2.1, kettenkugel: 1.7, kartaetsche: 1.9,
    },
  },
  // Freie Häfen: Zucker, Rum, Tabak, Zigarren, Baumwolle. Eisen und Holz reichen nicht für die eigenen Werften
  rabennest: {
    pop: 3000, popMin: 1200, popMax: 6000, luxury: 1.5,
    produce: { rum: 1.9, zigarren: 1.1, zucker: 1.5, tabak: 0.8, kleidung: 0.9, proviant: 4, fisch: 4, werkzeug: 0.25 },
    start: {
      fisch: 1.3, getreide: 0.5, eisenerz: 1.3, hanf: 1.7, baumwolle: 0.7, zucker: 1.1, tabak: 1, holzkohle: 1.7, eisen: 0.7,
      segeltuch: 1.2, tuch: 0.6, rum: 1.2, zigarren: 1, proviant: 2.4, rundkugel: 0.8, kartaetsche: 1.2,
    },
  },
  zuckerbucht: {
    pop: 1700, popMin: 700, popMax: 4000,
    produce: { zucker: 16, baumwolle: 19, getreide: 11, rum: 1, tuch: 1.5 },
    start: {
      fisch: 1.3, getreide: 2.3, holz: 1.4, eisenerz: 1.5, hanf: 2, baumwolle: 2.8, zucker: 2.7, holzkohle: 1.8, eisen: 0.7,
      planken: 1.2, segeltuch: 0.8, tuch: 2, waffen: 1.2, kleidung: 0.8, rum: 1.2, rundkugel: 0.8, kartaetsche: 0.8,
    },
  },
  goldblatt: {
    pop: 1500, popMin: 600, popMax: 3500,
    produce: { tabak: 17, zigarren: 2, baumwolle: 9, getreide: 6, tuch: 1, planken: 0.6 },
    start: {
      getreide: 1.8, holz: 0.8, eisenerz: 1.4, hanf: 1.7, baumwolle: 2.3, zucker: 1.4, tabak: 2.3, holzkohle: 1.8, planken: 2.2,
      tuch: 1.7, waffen: 1.2, proviant: 1.5, rundkugel: 1.9, kettenkugel: 1.2, kartaetsche: 1.2,
    },
  },
  schmugglerbucht: {
    pop: 1400, popMin: 550, popMax: 3300,
    produce: { rum: 1.6, zucker: 5, hanf: 9, holz: 8, planken: 1.2, holzkohle: 2.5, tauwerk: 0.6, rumpfteile: 0.1, fisch: 3 },
    start: {
      fisch: 1.3, getreide: 0.6, holz: 1.9, eisenerz: 1.3, hanf: 3, zucker: 1.8, tabak: 0.7, holzkohle: 2.9, eisen: 0.6,
      planken: 1.7, tauwerk: 1.7, segeltuch: 1.2, rumpfteile: 1, kanone: 0.9, rum: 1.3, zigarren: 0.7, proviant: 1.3, rundkugel: 0.5,
      kettenkugel: 0.8,
    },
  },
  fischerhuk: {
    pop: 1600, popMin: 650, popMax: 3800,
    produce: { fisch: 14, segeltuch: 1.1, hanf: 4, tuch: 2.5, eisenerz: 4, eisen: 2.4, holzkohle: 2, holz: 3, kettenkugel: 3, kartaetsche: 4, rundkugel: 9, getreide: 3 },
    start: {
      fisch: 2.7, getreide: 1.2, holz: 1.3, eisenerz: 2.2, hanf: 2.8, baumwolle: 0.2, tabak: 0.8, eisen: 1, segeltuch: 1.9,
      rum: 0.7, zigarren: 0.8, kettenkugel: 1.7, kartaetsche: 2.2,
    },
  },
  // Freihafen: viele Einwohner, viel Bedarf, kaum eigene Ware
  windrose: {
    pop: 2000, popMin: 800, popMax: 4500, luxury: 1.3,
    produce: { fisch: 5, proviant: 2, tuch: 0.3 },
    start: {
      getreide: 0.5, eisenerz: 1.2, hanf: 1.6, baumwolle: 0.4, zucker: 0.8, tabak: 0.5, holzkohle: 1.6, eisen: 0.6, tuch: 1.2,
      waffen: 1.2, kleidung: 0.8, rum: 0.5, zigarren: 0.4, proviant: 1.9, rundkugel: 0.8,
    },
  },
};

/** Stellschrauben der Inselwirtschaft */
export const ECONOMY_RULES = {
  rateScale: 0.6,        // alle Raten oben mal diesem Faktor (Stellschraube für das Tempo)
  targetMinutes: 35,     // Normalbestand = so viele Minuten Umsatz (Verbrauch + Produktion)
  minTarget: 60,         // ... aber mindestens so viele Stück
  capFactor: 3,          // Obergrenze = 3 x Normalbestand, darüber stoppt die Produktion
  spoilRate: 0.05,       // Überbestand verdirbt mit 5 % pro Minute
  growth: 0.002,         // satte Insel wächst bis 0,2 % pro Minute
  decline: 0.004,        // hungernde Insel schrumpft bis 0,4 % pro Minute
  hungerAt: 0.6,         // unter 60 % Nahrungsversorgung beginnt der Hunger
  fedAt: 0.9,            // ab 90 % wächst die Insel
  // Kugeln und Proviant verbrauchen vor allem die Spieler. Je mehr online sind, desto schneller füllt
  // der Hafen sie selbst nach, aber nur bis zum halben Normalbestand: Liefern lohnt sich weiter.
  portSupply: { categories: ['munition', 'proviant'], upTo: 0.5, perPlayer: 0.006, max: 0.3 },   // Anteil der Lücke je Minute
};

/**
 * Eigene Werkstätten: begrenzte Plätze pro Kapitän, jede weitere kostet mehr.
 *
 * lines: Grundlinien mit je fünf Stufen, für alle Typen gleich. Jede Stufe kostet
 * Gold und Material aus Hafenlager oder Laderaum und braucht levelMinutes Bauzeit.
 * Pro Werkstatt läuft immer nur ein Ausbau, und sie hat nur Platz für maxLevels
 * Stufen von 30: Man muss sich entscheiden.
 *   each: Wirkung jeder Stufe. perks: Auf Stufe 3 und 5 wählt der Spieler einmalig
 *   einen von zwei Wegen.
 * Wirkungen (0.08 = 8 Prozentpunkte):
 *   speed       Tempo                        yield       Ware zusätzlich aus denselben Rohstoffen
 *   thrift      weniger Rohstoffe            quality     Chance auf ein Meisterstück je Durchgang
 *   capacity    Plätze, je für Rohstoffe und für fertige Ware (space: Faktor darauf)
 *   wage        weniger Lohn                 buy / sell  Verwalter kauft billiger, verkauft teurer
 *   masterPay   Sammler zahlen mehr          learn       Fachlinien steigen schneller
 *   supply      Verwalter hält so viel mal mehr Rohstoffe vorrätig
 *   build       Ausbauten gehen schneller    material    Ausbauten brauchen weniger Material
 *   craft       Fachlinien wirken so viel stärker
 *   second      Platz für einen zweiten Auftrag, wenn der erste steht
 *   noMasters   keine Meisterstücke mehr
 * buy und sell dürfen zusammen den Abstand zwischen Kauf- und Verkaufspreis im
 * Hafen (10 % + 10 %) nie überbrücken, sonst entsteht Gold aus dem Nichts (Test).
 */
export const WORKSHOP = {
  buildGold: [250, 750, 2000],    // Preis der ersten, zweiten, dritten Werkstatt. Die Länge ist die Zahl der Plätze.
  autoSpeed: 0.5,                 // Dauerproduktion läuft bewusst langsam: halbes Tempo der Rezepte
  bufferBatches: 10,              // so viele Durchgänge Rohstoffe hält der Verwalter vorrätig
  capacity: 100,                  // Plätze ohne Ausbau
  masterValue: 1,                 // Meisterstück: Ein Sammler zahlt den Grundpreis des Durchgangs noch einmal in die Kasse
  maxLevels: 18,                  // so viele Stufen der Grundlinien passen in eine Werkstatt
  levelMinutes: [30, 120, 480, 1440, 4320],   // 30 Minuten, 2 Stunden, 8 Stunden, 1 Tag, 3 Tage
  /** Fachlinien: hours = Stunden Herstellung bei Tempo 100 % bis zur Stufe, each = Wirkung je Stufe auf die eigenen Waren */
  craft: { hours: [1, 6, 24, 72, 168], each: { speed: 0.04, yield: 0.01 } },
  lines: {
    tempo: {
      name: 'Tempo', each: { speed: 0.08 },
      gold: [100, 350, 1500, 2500, 7500],
      items: [{ planken: 5 }, { planken: 10, werkzeug: 1 }, { werkzeug: 8, eisen: 15 }, { werkzeug: 10, rumpfteile: 3 }, { werkzeug: 25, rumpfteile: 8, kanone: 1 }],
      perks: {
        3: { a: { name: 'Nachtschicht', speed: 0.15, wage: -0.2 }, b: { name: 'Auftragsbuch', second: true } },
        5: { a: { name: 'Massenware', speed: 0.3, noMasters: true }, b: { name: 'Meisterstücke', quality: 0.12 } },
      },
    },
    ausbeute: {
      name: 'Ausbeute', each: { yield: 0.03 },
      gold: [100, 350, 1500, 2500, 7500],
      items: [{ planken: 5 }, { werkzeug: 1, tuch: 5 }, { werkzeug: 8, eisen: 15 }, { werkzeug: 10, eisen: 20 }, { werkzeug: 25, eisen: 50, tuch: 20 }],
      perks: {
        3: { a: { name: 'Resteverwertung', yield: 0.03, thrift: 0.03 }, b: { name: 'Bis zum letzten Rest', yield: 0.1, speed: -0.1 } },
        5: { a: { name: 'Volle Kisten', yield: 0.1 }, b: { name: 'Fachbetrieb', craft: 1 } },
      },
    },
    sparsamkeit: {
      name: 'Sparsamkeit', each: { thrift: 0.03 },
      gold: [60, 200, 800, 1300, 4000],
      items: [{ planken: 3 }, { planken: 5, werkzeug: 1 }, { werkzeug: 4, eisen: 8 }, { werkzeug: 6, eisen: 12 }, { werkzeug: 15, eisen: 30, tauwerk: 15 }],
      perks: {
        3: { a: { name: 'Gute Lagerung', thrift: 0.05 }, b: { name: 'Großeinkauf', buy: 0.02, supply: 1 } },
        5: { a: { name: 'Nichts verkommt', thrift: 0.1 }, b: { name: 'Eingespielte Leute', wage: 0.5 } },
      },
    },
    qualitaet: {
      name: 'Qualität', each: { quality: 0.03 },
      gold: [80, 250, 1200, 2000, 6000],
      items: [{ planken: 3 }, { werkzeug: 1, tuch: 3 }, { werkzeug: 5, tuch: 10 }, { werkzeug: 8, tuch: 15 }, { werkzeug: 20, tuch: 30, kleidung: 5 }],
      perks: {
        3: { a: { name: 'Meisterzeichen', masterPay: 0.5 }, b: { name: 'Lehrlinge', learn: 0.5 } },
        5: { a: { name: 'Hoflieferant', quality: 0.1 }, b: { name: 'Guter Ruf', sell: 0.03 } },
      },
    },
    lager: {
      name: 'Lager', each: { capacity: 100 },
      gold: [60, 150, 500, 1000, 2500],
      items: [{ planken: 5 }, { planken: 10, tauwerk: 3 }, { planken: 20, tauwerk: 8 }, { tauwerk: 15, rumpfteile: 2 }, { tauwerk: 30, rumpfteile: 5 }],
      perks: {
        3: { a: { name: 'Großlager', capacity: 200 }, b: { name: 'Vorratskeller', supply: 2 } },
        5: { a: { name: 'Speicherhaus', space: 1 }, b: { name: 'Bauhof', material: 0.4 } },
      },
    },
    verwalter: {
      name: 'Verwalter', each: { wage: 0.05, buy: 0.008 },
      gold: [50, 150, 600, 900, 2500],
      items: [{ tuch: 2 }, { tuch: 3, zigarren: 2 }, { tuch: 6, rum: 6 }, { tuch: 8, zigarren: 8 }, { kleidung: 4, zigarren: 15, rum: 15 }],
      perks: {
        3: { a: { name: 'Fester Stamm', wage: 0.2 }, b: { name: 'Einkäufer', buy: 0.02 } },
        5: { a: { name: 'Zäher Verkäufer', sell: 0.03 }, b: { name: 'Vorarbeiter', build: 0.3 } },
      },
    },
  },
};

/**
 * Rum und Zigarren: Zusätzlich zur Bevölkerung (DEMAND) verbraucht jede laufende
 * Werkstatt eines Spielers beides aus dem Lager der Insel. Wie gut der Hafen
 * versorgt ist, macht die Stimmung der Insel (-1 bis 1), und die macht alle
 * Werkstätten dort schneller oder langsamer. Eine Insel darf leer gekauft werden:
 * Der Malus ist begrenzt, und der hohe Preis lockt Lieferanten an.
 */
export const MOOD = {
  perShopHour: { rum: 4, zigarren: 3 },   // Verbrauch je laufender Werkstatt und Stunde
  // Vorrat als Anteil am Normalbestand: ab good beste, bei normal keine, ab bad schlechteste Wirkung (die knappere Ware zählt)
  good: 1, normal: 0.5, bad: 0.1,
  bonus: 0.1, malus: 0.2,                 // Tempo der Werkstätten bei Stimmung 1 und -1
  fallMinutes: 60, riseMinutes: 30,       // so lange dauert es von normal ganz nach unten und von ganz unten zurück
  noMalus: ['brennerei', 'tabakstube'],   // sonst käme eine Insel schwer aus dem Mangel heraus
};

/**
 * Rum an Bord: Auf See trinkt die Mannschaft eines Spielers Rum aus dem Laderaum
 * und segelt dafür etwas schneller. Ohne Rum gibt es keinen Nachteil.
 */
export const SHIP_RUM = {
  minutes: { schaluppe: 6, schoner: 6, brigg: 4, fleute: 6, korvette: 4, fregatte: 3, schwer: 2 },   // so lange reicht 1 Rum
  speed: 0.05,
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
  mailBase: 25, mailPerKm: 9,        // Lohn einer Postfahrt
};
