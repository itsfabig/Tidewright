// =====================================================================
// PARTEIEN: Wem gehört ein Schiff auf See? Farbe und Bezeichnung für
// Namen, Seekarte, Schiffskarte und Beobachter stehen nur hier, dazu
// passen Flagge (renderer3d.js) und Bemalung (gfx/ship3d.js).
//
// Der Server unterscheidet mit team und kind, wer auf wen schießt. Im
// selben Team fahren aber sehr verschiedene Schiffe, darum schickt er
// mit role, wer an Bord das Sagen hat (spawnShip in server/world.mjs).
// =====================================================================

export const PARTIES = {
  player: { color: '#8fd3ff', map: 'Du und deine Leute' },
  reichshandel: { color: '#8fdc7a', map: 'Händler des Reichs', peaceful: true },
  reich: { color: '#f4f7fa', map: 'Kriegsschiffe des Reichs', peaceful: true },
  haendler: { color: '#f0c75e', map: 'Freie Kapitäne, Händler von Spielern', peaceful: true },
  spieler: { color: '#d59bff', map: 'Andere Spieler' },
  piraten: { color: '#ff6a5c', map: 'Piraten' },
  enemy: { color: '#ff5a4e' },                       // Übungsgefecht
  bot: { color: '#c9a7ff' },                         // nur im Beobachter
};
export const colorOf = team => PARTIES[team]?.color ?? '#ffffff';
/** Schießt nicht von sich aus auf Spieler */
export const isPeaceful = team => !!PARTIES[team]?.peaceful;

/** Partei eines Schiffs aus dem Snapshot, gesehen vom Schiff myId */
export function partyOf(s, myId) {
  if (s.id === myId || s.mine) return 'player';
  if (s.kind === 'navy') return 'reich';
  if (s.kind === 'pirate') return 'piraten';
  if (s.kind !== 'trader') return 'spieler';
  return s.role === 'reich' ? 'reichshandel' : 'haendler';
}

const MINE = { handelskapitaen: 'Dein Handelskapitän', kriegskapitaen: 'Dein Kriegskapitän', geleit: 'Dein Geleit', prise: 'Deine Prise' };
const OTHERS = { reich: 'Händler des Reichs', frei: 'Freier Kapitän', handelskapitaen: 'Händler eines Spielers', kriegskapitaen: 'Kriegskapitän eines Spielers', geleit: 'Händler im Geleit', prise: 'Prise eines Spielers' };

/** Was ist das für ein Schiff? Kurzer Text für die Zeile unter dem Namen */
export function describeShip(s) {
  if (s.mine) return MINE[s.role] ?? 'Gehört zu dir';
  if (s.kind === 'navy') return 'Kriegsschiff des Reichs';
  if (s.kind === 'pirate') return 'Pirat';
  return OTHERS[s.role] ?? (s.kind === 'trader' ? 'Händler' : 'Spieler');
}
