// =====================================================================
// PARTEIEN: Wem gehört ein Schiff auf See? Farbe und Bezeichnung für
// Namen, Seekarte, Schiffskarte und Beobachter stehen nur hier, dazu
// passen Flagge (renderer3d.js) und Bemalung (gfx/ship3d.js).
//
// Der Server unterscheidet mit team und kind, wer auf wen schießt. Im
// selben Team fahren aber sehr verschiedene Schiffe, darum schickt er
// mit role, wer an Bord das Sagen hat, und mit realm, zu welchem Reich
// es gehört (spawnShip in server/world.mjs).
// =====================================================================

import { REALMS as NAMES } from '../world/map.js';

/**
 * Reiche: eine Farbe für alles, was unter der Flagge fährt, Händler wie Kriegsschiffe.
 * Ein weiteres Reich braucht hier einen Eintrag und unter demselben Schlüssel Flagge und Bemalung.
 */
export const REALMS = {
  krone: { color: '#8fdc7a', map: 'Krone (große Punkte: Kriegsschiffe)', of: NAMES.krone.of, peaceful: true },
  freie: { color: '#ffffff', map: 'Freie Häfen (ebenso)', of: NAMES.freie.of, peaceful: true },
};

export const PARTIES = {
  player: { color: '#8fd3ff', map: 'Du und deine Leute' },
  ...REALMS,
  haendler: { color: '#f0c75e', map: 'Freie Kapitäne, Händler von Spielern', peaceful: true },
  spieler: { color: '#d59bff', map: 'Andere Spieler' },
  piraten: { color: '#ff6a5c', map: 'Piraten' },
  enemy: { color: '#ff5a4e' },                       // Übungsgefecht
  bot: { color: '#c9a7ff' },                         // nur im Beobachter
};
export const colorOf = team => PARTIES[team]?.color ?? '#cccccc';
/** Schießt nicht von sich aus auf Spieler */
export const isPeaceful = team => !!PARTIES[team]?.peaceful;

/** Partei eines Schiffs aus dem Snapshot, gesehen vom Schiff myId */
export function partyOf(s, myId) {
  if (s.id === myId || s.mine) return 'player';
  if (REALMS[s.realm]) return s.realm;
  if (s.kind === 'pirate') return 'piraten';
  if (s.kind !== 'trader') return 'spieler';
  return 'haendler';
}

const MINE = { handelskapitaen: 'Dein Handelskapitän', kriegskapitaen: 'Dein Kriegskapitän', geleit: 'Dein Geleit', prise: 'Deine Prise' };
const OTHERS = { frei: 'Freier Kapitän', handelskapitaen: 'Händler eines Spielers', kriegskapitaen: 'Kriegskapitän eines Spielers', geleit: 'Händler im Geleit', prise: 'Prise eines Spielers' };

/** Was ist das für ein Schiff? Kurzer Text für die Zeile unter dem Namen */
export function describeShip(s) {
  if (s.mine) return MINE[s.role] ?? 'Gehört zu dir';
  if (REALMS[s.realm]) return `${s.kind === 'navy' ? 'Kriegsschiff' : 'Händler'} ${REALMS[s.realm].of}`;
  if (s.kind === 'pirate') return 'Pirat';
  return OTHERS[s.role] ?? (s.kind === 'trader' ? 'Händler' : 'Spieler');
}
