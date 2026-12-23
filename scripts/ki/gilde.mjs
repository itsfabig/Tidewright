// =====================================================================
// KI-GILDE: eine Gruppe, die zusammen online ist und den anderen Spielern
// gezielt schadet. Sie hält sich an dieselben Regeln wie jeder Spieler,
// startet mit demselben Gold und kann sich nichts gegenseitig überweisen.
//
// Ziele (GOALS):
//   handel      nur Händler, die zur selben Zeit spielen. Vergleichslauf:
//               gleich viele Köpfe, aber keine bösen Absichten.
//   blockade    handelt und kauft in jedem Hafen Proviant und Munition leer
//   markt       sitzt in den Häfen, kauft Ware leer und verkauft sie teuer
//               zurück, am liebsten an einen Stadtauftrag
//   auftrag     sitzt in den Häfen, macht Waren knapp, damit die Stadt sie
//               sucht, und gibt ihr dieselbe Ware mit Bonus zurück
//   ueberfall   jagt im Rudel Spieler und Händler vor den Häfen
//   rum         sitzt in den Häfen und kauft Rum und Zigarren weg, ohne sie je
//               zurückzugeben: drückt die Stimmung und damit alle Werkstätten
//   alles       die Hälfte überfällt, die andere sitzt in den Häfen und
//               kauft dort zusätzlich Proviant und Munition leer
// =====================================================================

import { MAP, safeZoneAt, isLand } from '../../src/world/map.js';
import { GOODS, isCargo } from '../../src/world/economy.js';
import { ISLANDS, ORDERS, MOOD } from '../../src/config/wirtschaft.js';
import { quoteBuy, quoteSell } from './werkstatt.mjs';

export const GOALS = ['handel', 'blockade', 'markt', 'auftrag', 'ueberfall', 'rum', 'alles'];
const SUPPLIES = ['proviant', 'rundkugel', 'kettenkugel', 'kartaetsche'];
const MOOD_GOODS = Object.keys(MOOD.perShopHour);

const BUY_BELOW = 2.05;          // kauft leer, solange das Stück im Schnitt höchstens so viele Grundpreise kostet
const SELL_ABOVE = 2.3;          // verkauft nur, wenn das Stück so viele Grundpreise bringt, der Preis bleibt also oben
const MARGIN = 1.1;              // und mindestens 10 % über dem eigenen Einkauf
const HOARD = 2;                 // höchstens so viele Normalbestände einer Ware horten
const CAMP = 950;                // so weit vor dem Hafen lauert das Rudel (die Schutzzone endet vorher)
const CAMP_TIME = 600;           // nach so vielen Sekunden wechselt es zum nächsten Hafen

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Gemeinsamer Stand der Gilde und die Aufgabe jedes Mitglieds. ownerOf(shipId): Wem gehört das Schiff eines angestellten Kapitäns? */
export function createGuild({ goal, random, ownerOf = () => null }) {
  const ships = new Map();       // Konto -> Schiff, das gerade auf See ist
  const members = new Set();
  const ports = MAP.islands.map(i => i.id);
  const start = random() * 1800;
  let prey = null;
  return {
    goal, start,
    /** Aufgabe des i-ten Mitglieds: { role, post, blocks, ring, denies }. denies: diese Waren kauft er auf seinem Posten weg */
    job(i) {
      const raids = goal === 'ueberfall' || (goal === 'alles' && i % 2 === 0);
      const sits = ['markt', 'auftrag', 'rum'].includes(goal) || (goal === 'alles' && !raids);
      const n = goal === 'alles' ? i >> 1 : i;
      return { role: raids ? 'raeuber' : sits ? 'markt' : 'handel', ring: goal === 'auftrag', denies: goal === 'rum' ? MOOD_GOODS : null, post: sits ? ports[n % ports.length] : null, blocks: goal === 'blockade' || (goal === 'alles' && sits) };
    },
    report(captain, ship) { members.add(captain); if (ship) ships.set(captain, ship); else ships.delete(captain); },
    has: shipId => [...ships.values()].includes(shipId) || members.has(ownerOf(shipId)),
    /** Gemeinsames Ziel: Wen einer sieht, den jagen alle. seen: was dieses Mitglied gerade sieht */
    prey(state, self, seen) {
      const free = o => o?.alive && !o.protected && !safeZoneAt(MAP, o.x, o.y);
      const now = prey && state.ships.find(o => o.id === prey);
      if (now && free(now) && [...ships.values()].some(id => { const m = state.ships.find(o => o.id === id); return m && dist(m, now) < 1600; })) return now;
      // Spieler vor NPC-Händlern, Piraten lohnen sich nicht
      const rank = o => dist(o, self) + (o.kind === 'trader' ? 700 : 0);
      const next = seen.filter(o => o.kind !== 'pirate' && !this.has(o.id) && free(o)).sort((a, b) => rank(a) - rank(b))[0] ?? null;
      prey = next?.id ?? null;
      return next;
    },
    camp(time) {
      // Seewärts vor der Einfahrt: isl liegt landeinwärts vom Hafen
      const isl = MAP.islands[Math.floor(time / CAMP_TIME) % MAP.islands.length], { x, y } = isl.port, d = dist(isl, isl.port);
      for (let r = CAMP; r < CAMP * 4; r += 100) {
        const p = { x: x + (x - isl.x) * r / d, y: y + (y - isl.y) * r / d };
        if (!safeZoneAt(MAP, p.x, p.y) && !isLand(MAP, p.x, p.y, 200)) return p;
      }
      return isl.port;
    },
  };
}

/** Proviant und Munition (oder items): alles, was da ist und bezahlt werden kann. Rückgabe: [{ item, n }] */
export function blockadeMoves({ board, port, gold, items = SUPPLIES }) {
  const out = [];
  for (const item of items) {
    let n = Math.min(board[port].prices[item].stock, 1000), cost = n > 0 ? quoteBuy(board, port, item, n) : null;
    while (n > 0 && cost > gold) { n = Math.floor(n / 2); cost = n > 0 ? quoteBuy(board, port, item, n) : null; }
    if (n > 0) { out.push({ item, n }); gold -= cost; }
  }
  return out;
}

/** So groß wäre ein Stadtauftrag für diese Ware (server/orders.mjs) */
function orderFor(item, target) {
  const bonus = Math.max(ORDERS.minBonus, Math.round(GOODS[item].base * ORDERS.bonusShare));
  return { bonus, qty: Math.min(Math.floor(ORDERS.maxTotal / bonus), Math.max(ORDERS.minQty, Math.min(ORDERS.maxQty, Math.round(target * 0.5)))) };
}

/**
 * Was der Marktbesetzer jetzt verkauft und kauft.
 * store: eigene Ware im Hafenlager, cost: Einkaufspreis pro Stück, orders: Stadtaufträge.
 * ring: nur so viel kaufen, wie ein Auftrag verlangt, und nur an Aufträge verkaufen.
 * Rückgabe: { sells: [{ item, n }], buys: [{ item, n }] }
 */
export function marketMoves({ board, port, orders, store, cost, gold, ring = false }) {
  const sells = [], buys = [];
  for (const [item, held] of Object.entries(store)) {
    if (!isCargo(item) || held < 1) continue;
    const paid = cost[item] ?? GOODS[item].base, order = orders.find(o => o.port === port && o.item === item);
    if (order) {
      const n = Math.min(held, order.left);
      if (n > 0 && quoteSell(board, port, item, n) / n + order.bonus > paid) sells.push({ item, n });
      continue;
    }
    if (ring) continue;
    const n = [held, 80, 40, 20, 10, 5].filter(x => x <= held)
      .find(x => quoteSell(board, port, item, x) / x >= Math.max(SELL_ABOVE * GOODS[item].base, MARGIN * paid));
    if (n) sells.push({ item, n });
  }
  const offers = [];
  for (const item of Object.keys(GOODS).filter(isCargo)) {
    const { stock, target } = board[port].prices[item], base = GOODS[item].base;
    if (sells.some(s => s.item === item) || orders.some(o => o.port === port && o.item === item)) continue;
    if (ring) {
      const { bonus, qty } = orderFor(item, target), n = qty - (store[item] ?? 0);
      if (n < 1 || stock < n || ORDERS.never.includes(item) || Object.hasOwn(ISLANDS[port].produce, item)) continue;
      const price = quoteBuy(board, port, item, n);
      // Kaufen und Zurückgeben kostet rund 18 %, der Bonus muss das klar übertreffen
      if (price * 0.18 < bonus * n * 0.7) offers.push({ item, n, price, gain: bonus * n - price * 0.18 });
      continue;
    }
    if (stock < 5 || (store[item] ?? 0) + stock > HOARD * target) continue;
    const n = Math.min(stock, 1000), price = quoteBuy(board, port, item, n);
    if (price / n <= BUY_BELOW * base) offers.push({ item, n, price, gain: (SELL_ABOVE * base - price / n) * n });
  }
  // Mit wenig Gold zuerst, was am meisten bringt. Halb leer kaufen treibt keinen Preis.
  for (const o of offers.sort((a, b) => b.gain / b.price - a.gain / a.price)) if (o.price <= gold) { buys.push({ item: o.item, n: o.n }); gold -= o.price; }
  return { sells, buys };
}
