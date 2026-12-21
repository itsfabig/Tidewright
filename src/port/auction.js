// =====================================================================
// AUKTIONSHAUS-REGELN: Gebühren und Zahlungsbereitschaft der NPC-Käufer.
//
// Reine Logik ohne DOM, läuft im Server und als Vorschau im Browser.
// Die Zahlen stehen in src/config/wirtschaft.js (AUCTION).
// =====================================================================

import { AUCTION as A } from '../config/wirtschaft.js';
import { buyTotal } from './rules.js';

/** Einstellgebühr für qty Stück zum Stückpreis price (bleibt weg, auch beim Zurückziehen) */
export const listingFee = (qty, price) => Math.max(1, Math.round(qty * price * A.feePct / 100));

/** Abgabe des Verkäufers vom Erlös */
export const salesTax = gold => Math.round(gold * A.taxPct / 100);

/**
 * Höchster Stückpreis, den NPC-Käufer für qty Stück zahlen. m: Marktzeile
 * (Eco.marketRow). Gerechnet wird der Marktpreis, nachdem die Ware auf der
 * Insel angekommen ist: Wer auf dem Markt einkauft und hier wieder
 * anbietet, verdient deshalb nie daran.
 */
export const npcLimit = (m, qty, mood = A.npcMax) => buyTotal({ ...m, stock: m.stock + qty }, qty) / qty * mood;
