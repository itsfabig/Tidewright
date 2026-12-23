// =====================================================================
// AUFTRÄGE: Stadtaufträge und Postfahrten (docs/konzept.md, Geldwirtschaft).
//
// Stadtaufträge: Fehlt einer Insel eine Ware, zahlt die Stadt für eine
// begrenzte Menge einen Bonus auf den Marktpreis. Niemand muss den
// Auftrag annehmen: Wer die Ware dort verkauft, bekommt den Bonus. Aufträge
// gelten für alle Spieler, wer zuerst liefert, verdient.
// Solange der Auftrag läuft, verkauft die Stadt diese Ware nicht an Spieler,
// sonst könnte man sie im selben Hafen kaufen und mit Bonus zurückgeben.
//
// Lieferungen an eine Baustelle des Reichs (empire.mjs) laufen auch hier
// durch, damit jeder Verkauf beides mitnimmt. Die Stadt sucht nie, was ihre
// Werft gerade braucht oder was niemand auf der Insel verbraucht.
//
// Postfahrten: immer verfügbar, wenig Gold, keine Ware nötig. Eine pro
// Kapitän. Bezahlt wird beim Einlaufen im Zielhafen.
//
// Beides liegt nur im Arbeitsspeicher und beginnt nach einem Neustart neu.
// Die Zahlen stehen in src/config/wirtschaft.js (ORDERS).
// =====================================================================

import { MAP, islandById } from '../src/world/map.js';
import { ORDERS as R } from '../src/config/wirtschaft.js';
import * as Eco from '../src/world/economy.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Lohn einer Postfahrt nach Entfernung */
export const mailReward = (from, to) =>
  Math.round(R.mailBase + dist(islandById(from).port, islandById(to).port) / 1000 * R.mailPerKm);

/** Alle Postfahrten, die ein Hafen anbietet */
export const mailOffers = from => MAP.islands.filter(i => i.id !== from)
  .map(i => ({ to: i.id, reward: mailReward(from, i.id) })).sort((a, b) => a.reward - b.reward);

/** eco(): Wirtschaftszustand. empire(): das Reich oder null. now(): Uhr in Sekunden. onEvent(text, port): für den Beobachter */
export function createOrders({ eco, now, empire = () => null, onEvent = () => {} }) {
  let list = [], serial = 0, nextAt = 0;
  const mails = new Map();              // Kapitän -> { from, to, reward }
  const recent = new Map();             // "hafen:ware" -> Zeitpunkt, ab dem es wieder einen Auftrag geben darf

  /** Dringendster Mangel in einem Hafen ohne Auftrag */
  function mostWanted() {
    let best = null;
    for (const isl of MAP.islands) {
      if (list.some(o => o.port === isl.id)) continue;
      for (const m of Eco.marketView(eco(), isl.id)) {
        if (!Eco.isCargo(m.item) || m.produced || R.never.includes(m.item) || !Eco.needed(eco(), isl.id, m.item) || empire()?.seeks(isl.id, m.item)) continue;
        const key = `${isl.id}:${m.item}`, ratio = m.stock / m.target;
        if (ratio > R.below || (recent.get(key) ?? 0) > now()) continue;
        if (!best || ratio < best.ratio) best = { port: isl.id, item: m.item, ratio, target: m.target };
      }
    }
    return best;
  }

  /** Regelmäßig aufrufen: abgelaufene Aufträge weg, neue bei Mangel */
  function update() {
    const t = now();
    list = list.filter(o => o.left > 0 && o.until > t);
    if (t < nextAt || list.length >= R.max) return;
    nextAt = t + R.every;
    const w = mostWanted();
    if (!w) return;
    const g = Eco.GOODS[w.item];
    const bonus = Math.max(R.minBonus, Math.round(g.base * R.bonusShare));
    const qty = Math.min(Math.floor(R.maxTotal / bonus), Math.max(R.minQty, Math.min(R.maxQty, Math.round(w.target * 0.5))));
    list.push({ id: ++serial, port: w.port, item: w.item, qty, left: qty, bonus, until: t + R.minutes * 60 });
    recent.set(`${w.port}:${w.item}`, t + R.minutes * 60 + R.pause * 60);
    onEvent(`${islandById(w.port).name} sucht ${qty} ${g.name}, ${bonus} Gold Bonus pro Stück`, w.port);
  }

  const find = (port, item) => list.find(o => o.port === port && o.item === item && o.left > 0 && o.until > now()) ?? null;

  return {
    update, find,
    /**
     * Lieferung vormerken, vor dem Verkauf aufrufen. Rückgabe: { n, gold, text, undo } (n Stück bekommen
     * den Bonus, text: wofür). undo() macht sie rückgängig, falls der Verkauf in der Datenbank scheitert.
     */
    deliver(port, item, qty) {
      const o = find(port, item);
      if (!o) return { text: 'die Werft des Reichs', ...(empire()?.deliver(port, item, qty) ?? { n: 0, gold: 0, undo() {} }) };
      const n = Math.min(qty, o.left);
      o.left -= n;
      return { n, gold: n * o.bonus, text: 'den Stadtauftrag', undo() { o.left += n; if (!list.includes(o)) list.push(o); } };
    },
    /** Für das Hafenfenster: Restlaufzeit statt Uhrzeit, der Browser hat eine andere Uhr */
    view: () => list.filter(o => o.left > 0 && o.until > now()).map(o => ({ ...o, until: undefined, seconds: Math.round(o.until - now()) })),
    mailOf: captain => mails.get(captain) ?? null,
    acceptMail(captain, from, to) {
      if (mails.has(captain) || from === to || !islandById(to)) return null;
      const m = { from, to, reward: mailReward(from, to) };
      mails.set(captain, m);
      return m;
    },
    dropMail: captain => mails.delete(captain),
  };
}
