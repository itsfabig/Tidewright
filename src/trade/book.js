// =====================================================================
// HANDELSBUCH: Welche Preise kennt ein Spieler, und wie alt sind sie?
//
// Reine Logik ohne DOM und Netzwerk. Gemerkt wird je Hafen, wie viel von
// jeder Ware im Lager lag und wie viel dort normal ist. Daraus rechnen
// Server und Browser mit den üblichen Formeln (src/port/rules.js) jeden
// Preis aus, auch für größere Mengen. Neueres ersetzt Älteres, nie umgekehrt.
//
// Format (liegt in der Datenbank bei den Werkstätten des Spielers):
//   { started, ports: { [Hafen]: { at, by, goods: { [Ware]: [Bestand, Normalbestand] } } } }
//   started: Startwissen ist schon eingetragen. at: Uhrzeit in ms. by: siehe SOURCES
// =====================================================================

import { GOODS, quotesOf, marketRow } from '../world/economy.js';
import { MAP, islandById } from '../world/map.js';
import { BOOK_RULES } from '../config/handelsbuch.js';

export { BOOK_RULES };

/** Woher ein Eintrag stammt */
export const SOURCES = {
  besuch: 'selbst gesehen', leute: 'von deinen Leuten dort', kapitaen: 'von einem Kapitän in deinem Auftrag',
  geruecht: 'in der Taverne gehört', windrose: 'vom Aushang in Windrose', reich: 'zum Start bekannt',
};

export const emptyBook = () => ({ started: false, ports: {} });

const count = n => Number.isFinite(n) && n >= 0;
function cleanGoods(goods) {
  const out = {};
  for (const item in GOODS) {
    const v = goods?.[item];
    if (Array.isArray(v) && count(v[0]) && count(v[1]) && v[1] > 0) out[item] = [Math.floor(v[0]), Math.round(v[1])];
  }
  return out;
}

/** Gespeichertes Handelsbuch, Unsinn wird verworfen */
export function restoreBook(d) {
  const book = emptyBook();
  if (!d || typeof d !== 'object') return book;
  book.started = d.started === true;
  for (const { id } of MAP.islands) {
    const p = d.ports?.[id];
    if (p && Number.isFinite(p.at)) learn(book, id, cleanGoods(p.goods), p.at, p.by);
  }
  return book;
}

/** Was es in einem Hafen gerade gibt, als Eintrag für das Handelsbuch */
export const sheetOf = (eco, port) => Object.fromEntries(Object.keys(GOODS).map(item => {
  const m = marketRow(eco, port, item);
  return [item, [m.stock, m.target]];
}));

/** Preise eines Hafens eintragen. Rückgabe: false, wenn schon etwas Neueres dasteht */
export function learn(book, port, goods, at, by) {
  if (!Object.keys(goods).length || book.ports[port]?.at > at) return false;
  book.ports[port] = { at, by: Object.hasOwn(SOURCES, by ?? '') ? by : 'besuch', goods };
  return true;
}

/** Häfen eines Reichs, bei neutralen nur der Hafen selbst */
export function realmPorts(port) {
  const { realm } = islandById(port);
  return realm ? MAP.islands.filter(i => i.realm === realm).map(i => i.id) : [port];
}

/** Marktzeile einer Ware, so weit der Spieler sie kennt, oder null */
export function knownRow(book, port, item) {
  const v = book.ports[port]?.goods[item];
  return v ? { item, base: GOODS[item].base, factor: 1, stock: v[0], target: v[1] } : null;
}

/** Tafel für das Hafenfenster: nur Häfen, von denen der Spieler etwas weiß. { [Hafen]: { name, at, by, prices } } */
export function boardOf(book) {
  const board = {};
  for (const { id, name } of MAP.islands) {
    const p = book.ports[id];
    if (!p) continue;
    board[id] = { name, at: p.at, by: p.by, prices: Object.fromEntries(Object.keys(p.goods).map(item => [item, quotesOf(knownRow(book, id, item))])) };
  }
  return board;
}

/** Alter eines Eintrags in Worten. ms: Millisekunden */
export function ageText(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} min`;
  if (min < 48 * 60) return `vor ${Math.floor(min / 60)} h`;
  return `vor ${Math.floor(min / 1440)} Tagen`;
}
/** Wie blass ein Eintrag wird: 0 frisch, 1 älter, 2 alt */
export const fadeOf = ms => BOOK_RULES.fade.filter(min => ms >= min * 60000).length;
