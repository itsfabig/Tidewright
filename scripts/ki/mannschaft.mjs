// =====================================================================
// KI-SPIELER, Mannschaft: Wen stellt er ein, welches Schiff gibt er ihm,
// welche Route fährt der Handelskapitän, wie viel Gold liegt in der Kasse?
// Er benutzt dieselben Aktionen wie das Fenster „Mannschaft“.
// =====================================================================

import { GOODS, isCargo } from '../../src/world/economy.js';
import * as C from '../../src/crew/crew.js';
import { SHIP_RULES, insurable, insuranceCost, builtIn } from '../../src/config/schiffe.js';
import { buildQuote, canBuild } from '../../src/port/shipyard.js';
import { rowAt } from './werkstatt.mjs';

/** Preis eines Neubaus im Hafen dieser Ansicht, unendlich, wenn Material fehlt */
export function yardPrice(view, type) {
  const have = item => view.profile.items.filter(i => i.type === item && (i.port === view.port.id || i.ship === view.profile.activeShip)).reduce((a, i) => a + i.quantity, 0);
  const q = buildQuote(type, have, item => view.market.find(m => m.item === item));
  return canBuild(q) ? q.gold : Infinity;
}

const CARGO = Object.keys(GOODS).filter(isCargo);
const PERK = { verwalter3: 'b', verwalter5: 'a', haendler3: 'b', haendler5: 'a', krieger3: 'a', krieger5: 'a', steuermann3: 'b', steuermann5: 'a' };
const PURSE = { haendler: 900, krieger: 700, steuermann: 40 };       // so viel Gold liegt je Angestelltem in der Kasse

/** Lohnendste Route laut Handelsbuch */
export const pickRoute = (board, e, others = []) => C.bestRoute((port, item) => rowAt(board, port, item), CARGO, C.capOf(e), C.haggleOf(e), others, Object.keys(board));

/**
 * Nur zum Messen: Mannschaft, die schon da ist und Erfahrung hat.
 * all: Werkstätten und Mannschaft des Spielers auf dem Server, roles: Aufgaben, level: Stufe
 */
export function veterans(all, roles, level) {
  const crew = all.crew;
  crew.slots = C.CREW_RULES.slots.length;
  for (const role of roles.slice(0, crew.slots)) {
    const e = C.addMember(crew, role, crew.nextId * 97);
    e.xp[role] = C.CREW_RULES.levelHours[level - 1] * 3600;
    for (const k of C.openPerks(e)) C.choosePerk(e, k, PERK[role + k]);
  }
}

/**
 * Bei jedem Hafenbesuch: einstellen, Schiffe kaufen und übergeben, Route und Kasse prüfen.
 * roles: gewünschte Aufgaben. view(): letzte Antwort des Hafens, act(msg, konto): Aktion schicken
 * worth(shop): Gewinn pro Stunde, den eine Werkstatt gerade verspricht
 * hulls: Schiffstypen für die Kapitäne, die besten zuerst. reserve: so viel Gold behält er
 */
export async function manageCrew({ roles, view, act, hulls, worth = () => 0, reserve = 300 }) {
  const crew = () => view().workshop.crew, gold = () => view().profile.gold, member = id => crew().list.find(e => e.id === id);
  const port = view().port.id;

  // Einstellen, sobald ein Platz frei ist und er Arbeit für ihn hat
  const role = roles[crew().list.length], slot = C.nextSlot(crew());
  const managed = crew().list.filter(e => e.role === 'verwalter').length;
  if (role && (crew().list.length < crew().slots || (slot && !slot.missing.length)) && (role !== 'verwalter' || view().workshop.shops.length > managed)) {
    const cost = crew().list.length < crew().slots ? C.CREW_RULES.rehire : slot.gold;
    if (gold() >= cost + reserve) await act({ action: 'crew_hire', role }, 'handgeld');
  }

  for (const { id } of [...crew().list]) {
    let e = member(id);
    for (const level of C.openPerks(e)) await act({ action: 'crew_perk', id, level, pick: PERK[e.role + level] }, 'kasse');
    if (e.role === 'verwalter') {
      // Er führt die Werkstatt, die am meisten verspricht. Ohne ihn läuft sie nur, solange der Spieler dort liegt.
      const shops = view().workshop.shops, own = shops.find(s => s.id === e.shop);
      const shop = shops.filter(s => !crew().list.some(m => m.shop === s.id)).sort((a, b) => worth(b) - worth(a))[0];
      if (shop && (!own || worth(shop) > worth(own) * 1.5 + 50)) await act({ action: 'crew_shop', id, shop: shop.id }, 'kasse');
      continue;
    }
    if (C.ROLES[e.role].place !== 'ship' || e.hurtUntil > view().workshop.now) continue;
    if (!e.ship) {
      const own = view().profile.activeShip;
      const type = hulls.find(t => builtIn(t, port) && gold() > yardPrice(view(), t) + (insurable({ type: t }) ? insuranceCost(t) : 0) + reserve + PURSE[e.role]);
      if (!type || view().profile.ships.length >= SHIP_RULES.maxShips) continue;
      if (await act({ action: 'ship_buy', shipType: type }, 'schiffe') == null) continue;
      const ship = view().profile.activeShip;
      if (insurable({ type })) await act({ action: 'ship_insure' }, 'versicherung');
      await act({ action: 'ship_switch', ship: own }, 'kasse');
      await act({ action: 'crew_ship', id, ship }, 'kasse');
    }
    e = member(id);
    if (e.role !== 'haendler' || !e.ship) continue;
    // Wartet er auf bessere Preise, bekommt er eine andere Route
    if (!e.route || e.ship.why === 'preis' || e.ship.why === 'markt') {
      const { gain, ...route } = pickRoute(view().board, e, crew().list.filter(o => o.id !== id && o.route).map(o => o.route));
      if (gain > 0) await act({ action: 'crew_route', id, ...route }, 'kasse');
    }
    if (member(id).route && !member(id).on) await act({ action: 'crew_order', id, on: true }, 'kasse');
  }

  // Kasse auffüllen und den Gewinn der Handelskapitäne abholen
  const want = crew().list.reduce((a, e) => a + (e.ship || e.role === 'steuermann' ? PURSE[e.role] ?? 0 : 0), 0);
  const diff = want - crew().cash, pay = Math.min(diff, gold() - reserve);
  if (diff > want * 0.4 ? pay > 0 : diff < -want * 0.5) await act({ action: 'crew_cash', gold: Math.round(pay) }, 'mannschaft');
}
