// =====================================================================
// SCHIFFBAU: Was kostet ein Neubau hier und jetzt?
//
// Reine Logik ohne DOM, läuft im Browser (Vorschau in der Werft) und im
// Server (der bestimmt, was gezahlt wird). Eigenes Material zählt zuerst,
// den Rest kauft die Werft mit Aufschlag aus dem echten Lager der Insel.
// Mengen und Lohn stehen in src/config/schiffe.js.
// =====================================================================

import { SHIP_TYPES, SHIP_RULES } from '../config/schiffe.js';
import { buyTotal } from './rules.js';

/**
 * have(item): eigenes Material hier (Hafenlager und Laderaum).
 * row(item): Marktzeile der Insel ({ base, factor, stock, target }).
 * Rückgabe: { gold, labour, market, own, buy, missing }
 *   gold: Endpreis (Lohn + market), market: Preis für das Material der Werft.
 *   own, buy, missing: { ware: menge } aus eigenem Bestand, vom Markt, nirgends hier zu haben.
 *   Fehlt etwas, kann die Werft nicht bauen, und gold gilt nur für den vorhandenen Teil.
 */
export function buildQuote(type, have, row) {
  const { material, labour } = SHIP_TYPES[type], q = materialQuote(material, have, row, SHIP_RULES.yardMarkup);
  return { ...q, gold: labour + q.market, labour };
}

/** Material { ware: menge } aus eigenem Bestand, der Rest vom Markt mit Aufschlag. Rückgabe: { market, own, buy, missing } wie oben */
export function materialQuote(material, have, row, markup) {
  const own = {}, buy = {}, missing = {};
  let market = 0;
  for (const [item, need] of Object.entries(material)) {
    const mine = Math.min(need, have(item)), m = row(item);
    const bought = Math.min(need - mine, Math.max(0, Math.floor(m?.stock ?? 0))), rest = need - mine - bought;
    if (mine > 0) own[item] = mine;
    if (bought > 0) { buy[item] = bought; market += Math.ceil(buyTotal(m, bought) * markup); }
    if (rest > 0) missing[item] = rest;
  }
  return { market, own, buy, missing };
}

export const canBuild = q => !Object.keys(q.missing).length;
