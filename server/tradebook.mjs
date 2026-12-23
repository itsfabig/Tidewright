// =====================================================================
// HANDELSBUCH auf dem Server: Gerüchte in der Taverne und der Aushang in
// Windrose. Regeln: src/trade/book.js, Zahlen: src/config/handelsbuch.js.
//
// Der Browser bekommt nur Preise, die der Spieler kennt. Eingetragen werden
// sie in workshops.mjs: beim Anlegen, durch eigene Leute und am Aushang.
//
// Der Browser schickt { type: 'port', action: 'book_rumor', port: <Hafen> }:
//   Für etwas Gold erzählt der Wirt, was dort gerade im Lager liegt.
// =====================================================================

import { islandById, MAP } from '../src/world/map.js';
import { BOOK_RULES, learn, sheetOf } from '../src/trade/book.js';
import { playerError } from './accounts.mjs';

/** Anfrage prüfen. Rückgabe: { action, args } oder null */
export const sanitizeBookRequest = msg =>
  (msg?.action === 'book_rumor' && typeof msg.port === 'string' && islandById(msg.port) ? { action: msg.action, args: { about: msg.port } } : null);

/** Aktion auf dem Entwurf `all` ausführen, wie plan() in workshops.mjs. live: Häfen, deren Preise er ohnehin sieht */
export function planBook(all, { args: { about } }, { profile, now, eco, live }) {
  const gold = BOOK_RULES.rumorGold, { name } = islandById(about);
  if (live.has(about)) throw playerError(`Die Preise in ${name} kennst du schon aus erster Hand.`);
  if (profile.gold < gold) throw playerError(`Der Wirt will ${gold} Gold, du hast nur ${profile.gold}.`);
  learn(all.book, about, sheetOf(eco, about), now, 'geruecht');
  return { gold, message: `Der Wirt erzählt dir, was in ${name} gerade los ist. Die Preise stehen in deinem Handelsbuch.` };
}

/**
 * Aushang am neutralen Markt: Preise aller Häfen, 15 bis 30 Minuten alt. Er liegt im
 * Wirtschaftszustand (eco.notice) und wird mit ihm gespeichert:
 *   { at, ports: { [Hafen]: Eintrag }, next: { at, ports } }   next: hängt ab dem nächsten Wechsel aus
 * Nach dem Start einer Welt oder einer langen Pause hängt zuerst der Stand von jetzt aus.
 */
export function createNotice({ eco, now }) {
  const wait = BOOK_RULES.noticeMinutes * 60000;
  const fresh = () => ({ at: now(), ports: Object.fromEntries(MAP.islands.map(i => [i.id, sheetOf(eco(), i.id)])) });
  const ok = s => Number.isFinite(s?.at) && s.at <= now() && now() - s.at < 2 * wait && MAP.islands.every(i => s.ports?.[i.id]);
  return {
    /** Regelmäßig aufrufen */
    update() {
      const n = eco().notice;
      if (!ok(n?.next)) { const s = fresh(); eco().notice = { ...s, next: s }; }
      else if (now() - n.next.at >= wait) eco().notice = { ...n.next, next: fresh() };
    },
    view: () => eco().notice ?? null,
  };
}
