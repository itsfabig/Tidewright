// =====================================================================
// HAFENLAGER auf dem Server: Lagerraum kaufen und Ware zwischen Laderaum
// und Hafenlager umladen. Die Regeln stehen in src/port/depot.js. Die
// Stufen werden mit den Werkstätten gespeichert (workshops.mjs).
//
// Der Browser schickt { type: 'port', action: 'depot_...', ... }:
//   depot_buy  { level }        nächste Stufe in diesem Hafen kaufen. level: welche der Spieler gesehen hat
//   depot_move { items, to }    { ware: menge } umladen: to 'hold' (Laderaum) | 'store' (Hafenlager), so viel wie passt
// =====================================================================

import { GOODS, isCargo } from '../src/world/economy.js';
import { islandById } from '../src/world/map.js';
import { DEPOT, depotRoom, nextDepot } from '../src/port/depot.js';
import { playerError } from './accounts.mjs';

const qtyOk = n => Number.isInteger(n) && n >= 1 && n <= 100000;

/** Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeDepotRequest(msg) {
  const a = msg?.action;
  if (a === 'depot_buy') return Number.isInteger(msg.level) && msg.level >= 1 && msg.level <= DEPOT.levels.length ? { action: a, args: { level: msg.level } } : null;
  if (a !== 'depot_move' || (msg.to !== 'hold' && msg.to !== 'store') || !msg.items || typeof msg.items !== 'object') return null;
  const list = Object.entries(msg.items);
  if (!list.length || !list.every(([i, n]) => Object.hasOwn(GOODS, i) && qtyOk(n))) return null;
  return { action: a, args: { items: Object.fromEntries(list), to: msg.to } };
}

const activeShip = profile => profile?.ships.find(s => s.id === profile.activeShip) ?? profile?.ships[0];
const portName = id => islandById(id)?.name ?? id;

/** Freie Plätze im Laderaum des eigenen Schiffs */
function roomAboard(profile) {
  const ship = activeShip(profile);
  const aboard = (profile.items ?? []).filter(i => i.ship === ship?.id && isCargo(i.type)).reduce((a, i) => a + i.quantity, 0);
  return Math.max(0, (ship?.cargoCapacity ?? 100) - aboard);
}

/** Wie viel davon noch in den Laderaum passt, höchstens n */
export function fitsAboard(profile, item, n) {
  if (!isCargo(item)) throw playerError(`${GOODS[item].name} kommt nicht in den Laderaum, nimm das Hafenlager.`);
  const fits = Math.min(n, roomAboard(profile));
  if (fits <= 0) throw playerError('Der Laderaum ist voll.');
  return fits;
}

export const depotFull = port => playerError(`Dein Hafenlager in ${portName(port)} ist voll. Unter „Lager“ kannst du mehr Lagerraum kaufen.`);

/** Wie viel davon noch ins Hafenlager passt, höchstens n */
export function fitsInDepot(depots, profile, port, item, n) {
  const fits = isCargo(item) ? Math.min(n, depotRoom(depots, profile.items, port)) : n;
  if (fits <= 0) throw depotFull(port);
  return fits;
}

/** Aktion auf dem Entwurf `all` ausführen. Rückgabe: { gold, take, give, message } für store.workshopApply */
export function planDepot(all, { action, args }, { profile, port, remote }) {
  if (action === 'depot_buy') {
    const next = nextDepot(all.depots, port), name = portName(port);
    if (!next) throw playerError(`In ${name} gibt es keinen weiteren Lagerraum zu kaufen.`);
    if (next.level !== args.level) throw playerError('Diesen Lagerraum hast du schon.');
    if (profile.gold < next.gold) throw playerError(`Der Lagerraum kostet ${next.gold} Gold, du hast nur ${profile.gold}.`);
    all.depots[port] = next.level;
    return { gold: next.gold, message: `Dein Hafenlager in ${name} hat jetzt ${next.capacity.toLocaleString('de-DE')} Plätze.` };
  }
  return planMove(all, args, { profile, port, remote });
}

/** Ware zwischen Laderaum und Hafenlager umladen, so viel wie da ist und passt */
export function planMove(all, { items, to }, { profile, port, remote }) {
  if (remote) throw playerError('Dein Schiff liegt nicht hier, umladen kannst du nur vor Ort.');
  const ship = activeShip(profile), from = to === 'hold' ? 'store' : 'hold';
  const have = item => profile.items.filter(i => i.type === item && (from === 'hold' ? ship && i.ship === ship.id : i.port === port)).reduce((a, i) => a + i.quantity, 0);
  const wanted = Object.entries(items).map(([item, n]) => [item, Math.min(n, have(item))]).filter(([, n]) => n > 0);
  if (!wanted.length) throw playerError(`Davon liegt nichts ${from === 'hold' ? 'im Laderaum' : 'im Hafenlager'}.`);
  const cargo = wanted.filter(([item]) => isCargo(item));
  if (!cargo.length) throw playerError(`${GOODS[wanted[0][0]].name} lädst du unter Ausrüstung um.`);
  let room = to === 'hold' ? roomAboard(profile) : depotRoom(all.depots, profile.items, port), left = 0;
  if (!room) throw to === 'hold' ? playerError('Der Laderaum ist voll.') : depotFull(port);
  const moved = {};
  for (const [item, n] of cargo) {
    const k = Math.min(n, room);
    if (k) moved[item] = k;
    room -= k; left += n - k;
  }
  const text = Object.entries(moved).map(([item, n]) => `${n} ${GOODS[item].name}`).join(', ');
  return {
    take: { [from]: moved }, give: { [to]: moved },
    message: `${text} ${to === 'hold' ? 'in den Laderaum' : 'ins Hafenlager'} gebracht.${left ? ` Für ${left} Stück war kein Platz mehr.` : ''}`,
  };
}
