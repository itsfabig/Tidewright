// =====================================================================
// AUKTIONSHAUS: Kapitäne handeln untereinander, in jedem Hafen einzeln.
//
// Angebot ('sell'): Ware liegt beim Auktionshaus, jeder kann davon kaufen,
//   auch NPC-Käufer. Gesuch ('buy'): Das Gold ist hinterlegt, jeder kann
//   liefern. Ware bleibt immer in dem Hafen, in dem gehandelt wurde.
//
// Der Browser schickt { type: 'port', action: 'ah_...', ... }:
//   ah_place  { kind, item, qty, price }   Auftrag einstellen
//   ah_take   { order, qty }               von einem Angebot kaufen bzw. ein Gesuch beliefern
//   ah_cancel { order }                    eigenen Auftrag zurückziehen (von überall)
//   cargo     { item, qty }                Hafenlager -> Laderaum (qty < 0: zurück)
//
// NPC-Käufer: Alle paar Sekunden kommt in jedem Hafen jemand vorbei und
// kauft vom günstigsten Angebot einer Ware, wenn der Preis stimmt. Die Ware
// landet im Lager der Insel. Dadurch sinkt dort der Preis, und die Käufer
// werden wählerischer, bis die Insel wieder etwas verbraucht hat.
//
// Gäste und Konten haben getrennte Auktionshäuser. Sonst könnte man sich
// mit Gästen und ihrem Startgold beliebig viel Gold aufs Konto schieben.
// =====================================================================

import { AUCTION as A, GOODS } from '../src/config/wirtschaft.js';
import { listingFee, salesTax, npcLimit } from '../src/port/auction.js';
import * as Eco from '../src/world/economy.js';

const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const isId = v => typeof v === 'string' && v.length > 0 && v.length <= 64;

/** Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeAuctionRequest(msg) {
  const a = msg?.action;
  if (a === 'ah_place') {
    const qty = int(msg.qty, 1, A.maxQty), price = int(msg.price, 1, A.maxPrice);
    if ((msg.kind !== 'sell' && msg.kind !== 'buy') || typeof msg.item !== 'string' || !Object.hasOwn(GOODS, msg.item) || !qty || !price) return null;
    return { action: a, args: { kind: msg.kind, item: msg.item, qty, price } };
  }
  if (a === 'ah_take') {
    const qty = int(msg.qty, 1, A.maxQty);
    return isId(msg.order) && qty ? { action: a, args: { order: msg.order, qty } } : null;
  }
  if (a === 'ah_cancel') return isId(msg.order) ? { action: a, args: { order: msg.order } } : null;
  if (a === 'cargo') {
    const qty = int(msg.qty, -1000, 1000);
    return typeof msg.item === 'string' && Object.hasOwn(GOODS, msg.item) && qty ? { action: a, args: { item: msg.item, qty } } : null;
  }
  return null;
}

/** Offene Aufträge in allen Häfen und die eigenen. Fehlt die Migration, nur ein Hinweis. */
export async function auctionView(store, captain) {
  try { return await store.auctionView(captain); }
  catch (err) { return { orders: [], mine: [], unavailable: err.player || 'Das Auktionshaus ist gerade nicht erreichbar.' }; }
}

/** Aktion ausführen. Gebühr und Abgabe bestimmt der Server. Rückgabe: { profile, message, deal? } */
export function auctionAction(store, captain, { action, args }, port) {
  if (action === 'ah_place') {
    return store.auctionPlace(captain, { ...args, port, fee: listingFee(args.qty, args.price), hours: A.hours, max: A.maxOpen });
  }
  if (action === 'ah_take') return store.auctionTake(captain, { ...args, tax: A.taxPct });
  if (action === 'ah_cancel') return store.auctionCancel(captain, args);
  return store.moveCargo(captain, args);
}

const BUYERS = ['Ein Wirt', 'Eine Händlerin', 'Der Schiffszimmermann', 'Ein Bäcker', 'Die Kaufmannswitwe', 'Ein Plantagenbesitzer', 'Der Hafenmeister', 'Eine Schneiderin'];

/**
 * NPC-Käufer für eine Konten-Schnittstelle. eco(): Wirtschaftszustand.
 * onSale({ order, qty, gold, left, buyer }): nach jedem Einkauf.
 */
export function createBuyers({ store, eco, random = Math.random, onSale = () => {}, log = () => {} }) {
  let running = false, off = false;

  /** Ein Käufer sieht sich in einem Hafen um. offers: offene Angebote dieses Hafens */
  async function visit(port, offers) {
    // Erst die Ware wählen, dann das günstigste Angebot: Wer unterbietet, verkauft zuerst
    const items = [...new Set(offers.map(o => o.item))];
    const item = items[Math.floor(random() * items.length)];
    const order = offers.filter(o => o.item === item).reduce((a, b) => (b.price < a.price ? b : a));
    const row = Eco.marketRow(eco(), port, item);
    const most = Math.max(A.npcQty, 3 * Eco.demandPerMin(port, eco().ports[port], item));
    const qty = Math.min(order.left, 1 + Math.floor(random() * most), Math.max(1, Math.floor(A.npcPurse / order.price)));
    if (order.price > npcLimit(row, qty, A.npcMin + random() * (A.npcMax - A.npcMin))) return null;
    const sale = await store.auctionNpc(order.id, { qty, price: order.price, tax: salesTax(order.price * qty) });
    if (!sale) return null;                                // inzwischen verkauft oder zurückgezogen
    eco().ports[port].stock[item] += qty;
    const done = { order, qty, gold: order.price * qty, buyer: BUYERS[Math.floor(random() * BUYERS.length)], ...sale };
    onSale(done);
    return done;
  }

  /** Eine Runde: abgelaufene Aufträge zurückgeben, dann in jeden Hafen mit Angeboten ein Käufer */
  async function round() {
    if (running || off) return;
    running = true;
    try {
      await store.auctionExpire();
      const open = await store.auctionOffers();
      for (const port of new Set(open.map(o => o.port))) {
        if (eco().ports[port]) await visit(port, open.filter(o => o.port === port));
      }
    } catch (err) {
      if (err.missing) { off = true; log('Migration 7 fehlt (docs/supabase.md): Angemeldete Spieler haben noch kein Auktionshaus.'); }
      else log(`Auktionshaus: ${err.message}`);
    } finally { running = false; }
  }
  return { round, visit };
}
