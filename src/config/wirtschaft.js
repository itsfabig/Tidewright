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
  rumpfteile:  { in: { planken: 3, eisen: 1 },        out: 1,  seconds: 180, wage: 3 },
  // Schmiede
  eisen:       { in: { eisenerz: 1, holzkohle: 1 },   out: 1,  seconds: 60,  wage: 1 },
  werkzeug:    { in: { eisen: 1, holz: 1 },           out: 1,  seconds: 90,  wage: 2 },
  rundkugel:   { in: { eisen: 1 },                    out: 25, seconds: 60,  wage: 2 },
  kettenkugel: { in: { eisen: 1 },                    out: 10, seconds: 60,  wage: 1 },
  kartaetsche: { in: { eisen: 1 },                    out: 25, seconds: 60,  wage: 2 },
  kanone:      { in: { eisen: 4, holzkohle: 2 },      out: 1,  seconds: 240, wage: 6 },
  // Weberei
  tuch:        { in: { baumwolle: 2 },                out: 1,  seconds: 40,  wage: 1 },
  segeltuch:   { in: { hanf: 3 },                     out: 2,  seconds: 40,  wage: 1 },
  tauwerk:     { in: { hanf: 2 },                     out: 1,  seconds: 30,  wage: 1 },
  kleidung:    { in: { tuch: 2 },                     out: 1,  seconds: 150, wage: 3 },
  // Brennerei und Tabakstube
  rum:         { in: { zucker: 1 },                   out: 1,  seconds: 90,  wage: 5 },
  zigarren:    { in: { tabak: 1 },                    out: 1,  seconds: 90,  wage: 4 },
  // Nur die Inseln selbst, bis es eine Bäckerei oder Räucherei gibt
  proviant:    { in: { fisch: 1, getreide: 1 },       out: 4,  seconds: 30,  wage: 1 },
};

/**
 * Werkstatttypen: Jede Werkstatt kann nur die Rezepte ihres Typs. Jeder Typ
 * darf in jedem Hafen stehen, ob es sich lohnt, entscheiden die Preise dort.
 * start: Rezepte ab dem Bau. tree: Namen der Ausbauten im Forschungsbaum
 * (Werkzeug t1-t4, Handwerk h1-h3, Lager l1-l4), Kosten siehe WORKSHOP.tree.
 * unlock: Ausbau, der weitere Rezepte freischaltet, statt die Ausbeute zu heben.
 */
export const WORKSHOP_TYPES = {
  saegewerk: {
    name: 'Sägewerk', about: 'Holz wird zu Planken, Holzkohle und Rumpfteilen',
    start: ['planken', 'holzkohle'],
    unlock: { h1: ['rumpfteile'] },
    tree: {
      t1: 'Bügelsägen', t2: 'Wasserrad', t3: 'Gattersäge', t4: 'Doppelgatter',
      h1: 'Mallboden', h2: 'Feine Sägeblätter', h3: 'Schablonen vom Schiffbaumeister',
      l1: 'Holzplatz', l2: 'Trockenschuppen', l3: 'Lagerhalle', l4: 'Eigener Holzkai',
    },
  },
  schmiede: {
    name: 'Schmiede', about: 'Erz und Holzkohle werden zu Eisen, daraus Kanonen, Werkzeug und Munition',
    start: ['eisen'],
    unlock: { h1: ['werkzeug', 'rundkugel', 'kettenkugel', 'kartaetsche'], h2: ['kanone'] },
    tree: {
      t1: 'Zweiter Amboss', t2: 'Großer Blasebalg', t3: 'Fallhammer', t4: 'Hammerwerk am Wasser',
      h1: 'Gussformen', h2: 'Geschützgießerei', h3: 'Hochofen',
      l1: 'Erzbunker', l2: 'Kohlenschuppen', l3: 'Zeughaus', l4: 'Eigener Erzkai',
    },
  },
  weberei: {
    name: 'Weberei', about: 'Baumwolle wird zu Tuch und Kleidung, Hanf zu Segeltuch und Tauwerk',
    start: ['tuch', 'segeltuch', 'tauwerk'],
    unlock: { h1: ['kleidung'] },
    tree: {
      t1: 'Spinnräder', t2: 'Trittwebstuhl', t3: 'Schnellschütze', t4: 'Großer Websaal',
      h1: 'Schneiderstube', h2: 'Feine Webkämme', h3: 'Musterbücher',
      l1: 'Ballenlager', l2: 'Tuchkammer', l3: 'Speicherhaus', l4: 'Eigener Tuchkai',
    },
  },
  brennerei: {
    name: 'Brennerei', about: 'Zucker wird zu Rum',
    start: ['rum'],
    unlock: {},
    tree: {
      t1: 'Gärbottiche', t2: 'Zweite Brennblase', t3: 'Zuckermühle', t4: 'Große Brennhalle',
      h1: 'Kupferkessel', h2: 'Kühlschlange', h3: 'Eichenfässer',
      l1: 'Fasskeller', l2: 'Gewölbe', l3: 'Rumspeicher', l4: 'Eigener Rumkai',
    },
  },
  tabakstube: {
    name: 'Tabakstube', about: 'Tabak wird zu Zigarren',
    start: ['zigarren'],
    unlock: {},
    tree: {
      t1: 'Schneidbretter', t2: 'Zigarrenpressen', t3: 'Rollsaal', t4: 'Manufaktur',
      h1: 'Trockenboden', h2: 'Deckblattauslese', h3: 'Zedernkisten',
      l1: 'Blattkammer', l2: 'Humidor', l3: 'Speicherhaus', l4: 'Eigener Tabakkai',
    },
  },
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
 * Eigene Werkstätten: begrenzte Plätze pro Kapitän, jede weitere kostet mehr.
 *
 * tree: der Ausbau- und Forschungsbaum, für alle Typen gleich gebaut, die Namen
 * stehen beim Typ. col/row: Platz im Baum. needs: Ausbauten, die fertig sein müssen.
 * Jeder Ausbau kostet Gold und Material aus Hafenlager oder Laderaum und
 * braucht `minutes` Bauzeit. Pro Werkstatt läuft immer nur einer.
 *   speed     hebt das Tempo (0.25 = 25 Prozentpunkte)
 *   capacity  mehr Plätze, je für Rohstoffe und für fertige Ware
 *   yield     zusätzliche Ware aus denselben Rohstoffen (0.05 = 5 %),
 *             entfällt, wenn der Ausbau beim Typ Rezepte freischaltet (unlock)
 */
export const WORKSHOP = {
  buildGold: [250, 750, 2000],    // Preis der ersten, zweiten, dritten Werkstatt. Die Länge ist die Zahl der Plätze.
  autoSpeed: 0.5,                 // Dauerproduktion läuft bewusst langsam: halbes Tempo der Rezepte
  bufferBatches: 10,              // so viele Durchgänge Rohstoffe hält der Verwalter vorrätig
  capacity: 100,                  // Plätze ohne Ausbau
  tree: {
    t1: { col: 0, row: 0, needs: [],           speed: 0.25,    gold: 300,  items: { planken: 20, werkzeug: 2 },                minutes: 10 },
    t2: { col: 0, row: 1, needs: ['t1'],       speed: 0.35,    gold: 800,  items: { planken: 40, werkzeug: 6, eisen: 10 },     minutes: 60 },
    t3: { col: 0, row: 2, needs: ['t2'],       speed: 0.4,     gold: 2000, items: { rumpfteile: 4, werkzeug: 12 },             minutes: 240 },
    t4: { col: 0, row: 3, needs: ['t3', 'h2'], speed: 0.5,     gold: 5000, items: { rumpfteile: 10, werkzeug: 25, kanone: 1 }, minutes: 720 },
    h1: { col: 1, row: 0, needs: [],           yield: 0.05,    gold: 400,  items: { planken: 20, holzkohle: 20 },              minutes: 20 },
    h2: { col: 1, row: 1, needs: ['h1', 't1'], yield: 0.05,    gold: 1500, items: { eisen: 20, werkzeug: 8, tuch: 10 },        minutes: 120 },
    h3: { col: 1, row: 2, needs: ['h2', 'l2'], yield: 0.05,    gold: 3500, items: { eisen: 40, werkzeug: 15, tuch: 20 },       minutes: 480 },
    l1: { col: 2, row: 0, needs: [],           capacity: 150,  gold: 200,  items: { planken: 30 },                             minutes: 10 },
    l2: { col: 2, row: 1, needs: ['l1'],       capacity: 250,  gold: 600,  items: { planken: 60, tauwerk: 10 },                minutes: 60 },
    l3: { col: 2, row: 2, needs: ['l2'],       capacity: 500,  gold: 1500, items: { rumpfteile: 4, tauwerk: 20 },              minutes: 240 },
    l4: { col: 2, row: 3, needs: ['l3'],       capacity: 1000, gold: 4000, items: { rumpfteile: 10, eisen: 30 },               minutes: 720 },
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
