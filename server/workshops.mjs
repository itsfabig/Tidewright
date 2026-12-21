// =====================================================================
// WERKSTÄTTEN auf dem Server: Anfragen aus dem Hafenfenster prüfen,
// mit den Regeln aus src/craft/workshop.js planen und über die
// Konten-Schnittstelle (accounts.mjs) als eine Transaktion speichern.
//
// Der Browser schickt { type: 'port', action: 'ws_...', ... }:
//   ws_build                         Werkstatt im aktuellen Hafen bauen
//   ws_craft   { item, batches }      Auftrag starten
//   ws_upgrade { branch }             Ausbau eines Zweigs starten
//   ws_collect { item, qty, place }   fertige Ware ins Hafenlager ('store') oder in den Laderaum ('hold')
//
// Timer laufen in echter Zeit (Date.now() des Servers). Mit ZEITRAFFER
// laufen sie entsprechend schneller.
// =====================================================================

import * as WS from '../src/craft/workshop.js';
import { GOODS, isCargo } from '../src/world/economy.js';
import { islandById } from '../src/world/map.js';
import { playerError } from './accounts.mjs';

const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/** Werkstatt-Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeWorkshopRequest(msg) {
  const a = msg?.action;
  if (a === 'ws_build') return { action: a, args: {} };
  if (a === 'ws_craft') {
    const batches = int(msg.batches, 1, WS.WORKSHOP.maxBatches);
    if (typeof msg.item !== 'string' || !Object.hasOwn(WS.RECIPES, msg.item) || !batches) return null;
    return { action: a, args: { item: msg.item, batches } };
  }
  if (a === 'ws_upgrade') {
    if (!WS.BRANCHES.includes(msg.branch)) return null;
    return { action: a, args: { branch: msg.branch } };
  }
  if (a === 'ws_collect') {
    if (typeof msg.item !== 'string' || !Object.hasOwn(GOODS, msg.item)) return null;
    const qty = msg.qty == null ? 0 : int(msg.qty, 1, 100000);
    if (qty == null) return null;
    return { action: a, args: { item: msg.item, qty, place: msg.place === 'hold' ? 'hold' : 'store' } };
  }
  return null;
}

const activeShip = profile => profile?.ships.find(s => s.id === profile.activeShip) ?? profile?.ships[0];
const portName = id => islandById(id)?.name ?? id;
const goodsText = items => Object.entries(items).map(([i, n]) => `${n} ${GOODS[i]?.name ?? i}`).join(', ');

/** Bestände des Spielers im Hafen: Hafenlager ('store') und Laderaum ('hold') */
function counter(profile, port) {
  const ship = activeShip(profile);
  return (item, place) => (profile?.items ?? [])
    .filter(i => i.type === item && (place === 'hold' ? i.ship === ship?.id : i.port === port))
    .reduce((a, i) => a + i.quantity, 0);
}

/**
 * Werkstatt für das Hafenfenster: Daten mit verbuchten Timern, Stufen,
 * Serverzeit und Zeitraffer (damit der Browser Countdowns zeigen kann).
 */
export async function workshopView(store, captain, { now = Date.now(), timeScale = 1 } = {}, saved = undefined) {
  let cur = saved;
  if (cur === undefined) {
    // Fehlt die Migration, soll wenigstens der Rest des Hafens funktionieren
    try { cur = await store.workshopGet(captain); } catch (err) {
      return { exists: false, unavailable: err.player || 'Die Werkstätten sind gerade nicht erreichbar.', buildGold: WS.WORKSHOP.buildGold, now, timeScale };
    }
  }
  const ws = WS.restoreWorkshop(cur?.data);
  if (!ws) return { exists: false, buildGold: WS.WORKSHOP.buildGold, now, timeScale };
  WS.settle(ws, now);
  return {
    exists: true, data: ws, version: cur.version, effects: WS.effects(ws), used: WS.storeUsed(ws),
    portName: portName(ws.port), now, timeScale,
  };
}

/**
 * Eine Werkstatt-Aktion ausführen. port: Hafen, in dem das Schiff liegt.
 * Rückgabe: Ergebnis von store.workshopApply ({ profile, port, workshop, message }).
 */
export async function workshopAction(store, captain, { action, args }, { port, now = Date.now(), timeScale = 1 }) {
  const st = await store.portState(captain);
  const profile = st.profile;
  const count = counter(profile, port);
  const have = item => count(item, 'store') + count(item, 'hold');
  const cur = await store.workshopGet(captain);
  const ws = WS.restoreWorkshop(cur?.data);
  const apply = (data, extra) => store.workshopApply(captain, { version: cur?.version ?? 0, port, data, ...extra });

  if (action === 'ws_build') {
    if (ws) throw playerError(`Du hast schon eine Werkstatt in ${portName(ws.port)}.`);
    if (profile.gold < WS.WORKSHOP.buildGold) throw playerError(`Die Werkstatt kostet ${WS.WORKSHOP.buildGold} Gold, du hast nur ${profile.gold}.`);
    return apply(WS.createWorkshop(port), { gold: WS.WORKSHOP.buildGold, message: `Deine Werkstatt in ${portName(port)} steht.` });
  }
  if (!ws) throw playerError('Du hast noch keine Werkstatt.');
  if (ws.port !== port) throw playerError(`Deine Werkstatt liegt in ${portName(ws.port)}. Segle dorthin, um sie zu benutzen.`);
  WS.settle(ws, now);

  if (action === 'ws_craft') {
    const plan = WS.planCraft(ws, args.item, args.batches, now, have, timeScale);
    if (plan.error) throw playerError(plan.error);
    WS.startJob(ws, plan.job);
    return apply(ws, {
      take: WS.splitTake(plan.take, count),
      message: `Auftrag gestartet: ${plan.job.qty} ${GOODS[args.item].name} aus ${goodsText(plan.take)}.`,
    });
  }
  if (action === 'ws_upgrade') {
    const plan = WS.planUpgrade(ws, args.branch, now, have, profile.gold, timeScale);
    if (plan.error) throw playerError(plan.error);
    ws.upgrade = plan.upgrade;
    const b = WS.WORKSHOP.branches[args.branch];
    return apply(ws, {
      gold: plan.gold, take: WS.splitTake(plan.items, count),
      message: `Ausbau begonnen: ${b.name} auf Stufe ${plan.upgrade.to}.`,
    });
  }
  if (action === 'ws_collect') {
    let n = WS.planCollect(ws, args.item, args.qty);
    if (n.error) throw playerError(n.error);
    if (args.place === 'hold') {
      if (!isCargo(args.item)) throw playerError(`${GOODS[args.item].name} kommt nicht in den Laderaum, nimm das Hafenlager.`);
      const ship = activeShip(profile);
      const aboard = (profile.items ?? []).filter(i => i.ship === ship?.id && isCargo(i.type)).reduce((a, i) => a + i.quantity, 0);
      n = Math.min(n, (ship?.cargoCapacity ?? 100) - aboard);
      if (n <= 0) throw playerError('Der Laderaum ist voll.');
    }
    WS.takeFromStore(ws, args.item, n);
    return apply(ws, {
      give: { [args.place]: { [args.item]: n } },
      message: `${n} ${GOODS[args.item].name} ${args.place === 'hold' ? 'in den Laderaum' : 'ins Hafenlager'} gebracht.`,
    });
  }
  throw playerError('Unbekannte Aktion.');
}
