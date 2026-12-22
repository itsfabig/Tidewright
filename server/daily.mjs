// =====================================================================
// TAGESAUFTRÄGE auf dem Server: Fortschritt von See und Aktionen im Hafen.
// Regeln: src/pve/daily.js, Zahlen: src/config/pve.js, Geleitschiff: convoys.mjs.
//
// Der Browser schickt { type: 'port', action: 'daily_...', id }:
//   daily_convoy { id, on }   Händler läuft beim nächsten Auslaufen mit (oder doch nicht)
//   daily_claim  { id }       Belohnung abholen: Gold in die Kasse, Ware ins Hafenlager
//
// Gespeichert wird mit den Werkstätten (workshops.mjs). Die Belohnung bucht die
// Datenbank zusammen mit „abgeholt“, sie kann also nie doppelt kommen.
// =====================================================================

import { GOODS } from '../src/world/economy.js';
import { islandById } from '../src/world/map.js';
import { progress, titleOf } from '../src/pve/daily.js';
import { playerError } from './accounts.mjs';

const isCargo = i => !['munition', 'proviant'].includes(GOODS[i]?.category);

/** Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeDailyRequest(msg) {
  const { action, id } = msg ?? {};
  if (!Number.isInteger(id) || id < 1 || id > 1e9) return null;
  if (action === 'daily_claim') return { action, args: { id } };
  if (action === 'daily_convoy') return typeof msg.on === 'boolean' ? { action, args: { id, on: msg.on } } : null;
  return null;
}

/** Aktion auf dem Entwurf `all` ausführen. Rückgabe: { gold, give, message } für store.workshopApply */
export function planDaily(all, { action, args }, { port }) {
  const j = all.daily?.list.find(o => o.id === args.id);
  if (!j) throw playerError('Diesen Auftrag gibt es nicht mehr.');
  if (action === 'daily_claim') {
    if (!j.done) throw playerError('Dieser Auftrag ist noch nicht erfüllt.');
    if (j.paid) throw playerError('Diese Belohnung hast du schon abgeholt.');
    j.paid = true;
    const goods = Object.entries(j.goods).map(([i, n]) => `${n} ${GOODS[i].name}`).join(', ');
    return { gold: -j.gold, give: { store: j.goods }, message: `Belohnung: ${j.gold} Gold und ${goods}. Die Ware liegt in deinem Hafenlager.` };
  }
  if (j.type !== 'geleit' || j.done) throw playerError('Hier gibt es niemanden zu begleiten.');
  if (j.from !== port) throw playerError(`Der Händler wartet in ${islandById(j.from).name}.`);
  j.on = args.on;
  return { message: args.on ? `Der Händler ist bereit. Sobald du ausläufst, folgt er dir hinaus nach ${islandById(j.to).name}.` : 'Der Händler wartet weiter.' };
}

/**
 * workshops: createWorkshops. captainOf(playerId): Konto-ID oder null.
 * tell(captain, { text, bad, daily }): Nachricht an den Browser. note(text): Beobachter.
 */
export function createDaily({ workshops, captainOf, tell = () => {}, note = () => {} }) {
  const queue = new Map();         // Kapitän -> Änderungen, die warten, solange die Datenbank schreibt

  function flush() {
    for (const [captain, list] of queue) {
      const e = workshops.entries.get(captain);
      if (!e) { queue.delete(captain); continue; }
      if (e.busy || e.broken) continue;
      queue.delete(captain);
      for (const fn of list) fn(e);
    }
  }
  function later(captain, fn) {
    if (!captain) return;
    queue.set(captain, [...(queue.get(captain) ?? []), fn]);
    flush();
  }

  function record(captain, what) {
    later(captain, e => {
      for (const j of progress(e.all.daily, what)) {
        e.dirty = true;
        if (j.done) note(`${e.name ?? 'Gast'} erfüllt einen Tagesauftrag: ${titleOf(j)}`);
        tell(captain, { text: j.done ? `${titleOf(j)}: geschafft! Hol dir die Belohnung im Hafen.` : `${titleOf(j)}: ${j.n} von ${j.goal}`, bad: false, done: j.done, daily: e.all.daily });
      }
    });
  }

  return {
    tick: flush,
    /** Aufträge eines Kapitäns oder null, solange er noch keine hat */
    of: captain => workshops.entries.get(captain)?.all.daily ?? null,
    /** Alle Ereignisse der Welt: Siege und Beute der Spieler zählen */
    worldEvents(list) {
      for (const e of list) {
        if (e.type === 'victory' && e.tier) record(captainOf(e.player), { win: e.tier });
        else if (e.type === 'loot' && e.player) {
          const n = Object.entries(e.items).reduce((a, [i, k]) => a + (isCargo(i) ? k : 0), 0);
          if (n) record(captainOf(e.player), { loot: n });
        }
      }
    },
    /** Welcher Händler läuft jetzt mit aus? Rückgabe: { job, from, to } oder null */
    convoyFrom(captain, port) {
      const j = workshops.entries.get(captain)?.all.daily?.list.find(o => o.type === 'geleit' && o.on && !o.done && o.from === port);
      return j ? { job: j.id, from: j.from, to: j.to } : null;
    },
    /** Fahrt des Händlers vorbei (convoys.mjs) */
    convoyEnd({ playerId, job, ok, reason }) {
      const captain = captainOf(playerId);
      later(captain, e => {
        const j = e.all.daily?.list.find(o => o.id === job);
        if (!j || j.done) return;
        j.on = false; e.dirty = true;
        if (!ok) {
          tell(captain, { bad: true, daily: e.all.daily, text: reason === 'verloren' ? 'Der Händler ist verloren. In seinem Hafen wartet ein anderer, du kannst es heute noch einmal versuchen.'
            : 'Der Händler ist angekommen, aber du warst zu selten bei ihm. Du kannst es heute noch einmal versuchen.' });
        }
      });
      if (ok) record(captain, { convoy: job });
    },
  };
}
