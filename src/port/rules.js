// =====================================================================
// HAFEN-REGELN: Preise, Reparatur, Mannschaft und Seetüchtigkeit.
//
// Reine Logik ohne DOM, läuft im Browser (Vorschau der Preise im Hafen)
// und im Server. Die Preise macht der Weltserver mit diesen Funktionen,
// die Datenbank bucht sie nur. (market_trade in Migration 2 rechnet noch
// mit der alten Formel, wird aber nicht mehr benutzt.)
// =====================================================================

export const PORT_RULES = {
  buyMarkup: 1.1,          // Kaufen kostet 10 % über dem Marktpreis ...
  sellMarkdown: 0.9,       // ... Verkaufen bringt 10 % darunter
  elasticity: 0.6,         // wie stark der Preis auf Knappheit reagiert
  minFactor: 0.35,         // Preis höchstens auf 35 % ...
  maxFactor: 3,            // ... und höchstens auf 300 % des Grundpreises
  regenHours: 6,           // Lagerbestand der Händler erholt sich mit dieser Zeitkonstante
  maxTrade: 1000,          // höchstens so viele Stück pro Handel
  repairPerMaterial: 10,   // je 10 Prozentpunkte braucht die Werft Planken bzw. Segeltuch, wie viel, steht beim Schiffstyp (repair)
  labourPerPct: 1,         // Arbeitslohn der Werft in Gold pro Prozentpunkt
  crewWage: 1,             // Handgeld pro angeheuertem Matrosen
  minCrewShare: 0.3,       // Mindestbesatzung zum Auslaufen: 30 %
  minHull: 10,             // Rumpf und Takelage mindestens 10 %
  minRig: 10,
  crewPerProvision: 50,    // 1 Proviant pro angefangene 50 Mann und Ausfahrt
  rationPrice: 12,         // Notration: Gold pro Proviant, teurer als der Markt je werden kann (3 G x 300 % + 10 %)
  aidGoldLimit: 50,        // Notversorgung für Kapitäne mit weniger Gold
  aidRepairTo: 25,         // Notversorgung flickt Rumpf und Takelage bis 25 %
};

const R = PORT_RULES;
const round2 = x => Math.round(x * 100) / 100;

/** Marktpreis eines Stücks bei gegebenem Händlerbestand */
export function unitPrice(base, stock, target, factor = 1) {
  const f = Math.min(R.maxFactor, Math.max(R.minFactor, (target / Math.max(stock, 1)) ** R.elasticity));
  return round2(base * factor * f);
}

/** Stammfunktion des Preisfaktors über den Bestand (Bestand als Anteil des Normalbestands) */
function priceArea(x) {
  const lo = R.maxFactor ** (-1 / R.elasticity), hi = R.minFactor ** (-1 / R.elasticity), p = 1 - R.elasticity;
  const mid = Math.min(hi, Math.max(lo, x));
  return R.maxFactor * Math.min(x, lo) + (mid ** p - lo ** p) / p + R.minFactor * Math.max(0, x - hi);
}

/**
 * Durchschnittspreis, während der Bestand von a nach b wandert. Jedes Stück
 * zählt zu dem Preis, der gerade gilt. So lohnt es nie, viel auf einmal zu
 * kaufen und in kleinen Mengen zurückzuverkaufen.
 */
function averagePrice(m, a, b) {
  if (a === b) return unitPrice(m.base, a, m.target, m.factor);
  return round2(m.base * (m.factor ?? 1) * (priceArea(b / m.target) - priceArea(a / m.target)) * m.target / (b - a));
}

// In ganzen Cent rechnen, damit keine krummen Gleitkommazahlen das Runden stören
const cents = x => Math.round(x * 100);

/** Gesamtpreis für den Kauf von qty Stück (Durchschnittspreis der Menge, plus Aufschlag) */
export function buyTotal(m, qty) {
  const unit = Math.round(cents(averagePrice(m, m.stock - qty, m.stock)) * Math.round(R.buyMarkup * 100) / 100);
  return Math.ceil(unit * qty / 100);
}

/** Preis des letzten Stücks, wenn man qty Stück kauft. Jedes Stück macht das nächste etwas teurer */
export const lastPrice = (m, qty) => buyTotal({ ...m, stock: m.stock - qty + 1 }, 1);

/** So viele von qty Stück bekommt man, ohne für eines mehr als limit zu zahlen */
export function countBelow(m, qty, limit) {
  let n = Math.max(0, Math.min(qty, Math.floor(m.stock)));
  while (n > 0 && lastPrice(m, n) > limit) n--;
  return n;
}

/** Erlös für den Verkauf von qty Stück */
export function sellTotal(m, qty) {
  const unit = Math.round(cents(averagePrice(m, m.stock, m.stock + qty)) * Math.round(R.sellMarkdown * 100) / 100);
  return Math.floor(unit * qty / 100);
}

/**
 * Aufschlag in Gold, wenn von qty verkauften Stück ein Teil an eine Baustelle des Reichs geht.
 * empire: { left: so viel sucht sie noch, bonus: Anteil am Erlös } oder nichts
 */
export const yardBonus = (m, qty, empire) => (empire?.left > 0 ? Math.floor(sellTotal(m, Math.min(qty, empire.left)) * empire.bonus) : 0);

/** Händlerbestand nach `hours` Stunden Erholung Richtung Zielbestand */
export const regenStock = (stock, target, hours) =>
  Math.round(target + (stock - target) * Math.exp(-Math.max(0, hours) / R.regenHours));

export const provisionsNeeded = crew => Math.ceil(Math.max(0, crew) / R.crewPerProvision);
export const minCrew = crewMax => Math.ceil(crewMax * R.minCrewShare);

/**
 * Notration der Hafenbehörde: Haben Schiff, Hafenlager und Markt zusammen zu wenig
 * Proviant für eine Ausfahrt, gibt sie beim Auslaufen genau das Fehlende aus.
 * Man kann sie nicht mitnehmen, einlagern oder verkaufen. Wer zu wenig Gold hat,
 * zahlt, was er hat, damit niemand festsitzt.
 * Rückgabe: { own, missing, gold } (own: vorher aus dem Hafenlager laden) oder null
 */
export function rationFor({ crew, gold, aboard, store, market }) {
  const short = provisionsNeeded(crew) - aboard;
  if (short <= 0 || store + Math.floor(market) >= short) return null;
  const missing = short - store;
  return { own: store, missing, gold: Math.min(gold, missing * R.rationPrice) };
}

/** Material (Planken bzw. Segeltuch) für pct Prozentpunkte Reparatur. per: Bedarf des Schiffstyps je 10 % */
export const repairMaterial = (pct, per = 1) => Math.ceil(Math.max(0, pct) * per / R.repairPerMaterial);

/**
 * Warum kann das Schiff nicht auslaufen? Rückgabe: Liste deutscher Gründe
 * (leer = seetüchtig). ship: { hull, rig, crew, crewMax, status }, provisions an Bord.
 */
export function seaworthiness(ship, provisions) {
  const why = [];
  if (!ship) return ['Du hast kein Schiff.'];
  if (ship.status && ship.status !== 'im_hafen') why.push('Dein Schiff ist nicht im Hafen.');
  if (ship.hull < R.minHull) why.push(`Rumpf nur ${ship.hull} %, mindestens ${R.minHull} % nötig.`);
  if (ship.rig < R.minRig) why.push(`Takelage nur ${ship.rig} %, mindestens ${R.minRig} % nötig.`);
  if (ship.crew < minCrew(ship.crewMax)) why.push(`Nur ${ship.crew} Mann an Bord, mindestens ${minCrew(ship.crewMax)} nötig.`);
  const need = provisionsNeeded(ship.crew);
  if (provisions < need) why.push(`Proviant: ${provisions} an Bord, ${need} nötig.`);
  return why;
}
