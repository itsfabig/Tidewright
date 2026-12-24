// =====================================================================
// ENTDECKUNGEN auf See: Leiste am Wrack und am Schatz (was zu tun ist und wie
// weit die Mannschaft ist), Meldung „Wrack in Sicht“ und Warnung vor Riffen.
// Dazu verborgene Orte: Meldung beim Entdecken und was es dort zu tun gibt.
// Liest nur den State, gerechnet wird auf dem Server (server/discoveries.mjs).
// =====================================================================

import { coveById, reefAt, MAP } from '../world/map.js';
import { SALVAGE_WORK as WORK, REEF, PLACES } from '../config/entdeckungen.js';
import { direction } from './chart.js';

const NEAR = 320;                        // ab hier erklärt die Leiste, was zu tun ist
const REEF_AHEAD = 260;                  // so weit voraus wird vor einem Riff gewarnt
/** Name einer Stelle aus state.sites */
export const siteName = s => (s.kind === 'schatz' ? 'Schatz' : MAP.hidden.find(h => h.id === s.kind)?.name ?? 'Wrack');
/** Brennt das Feuer im Leuchtturm noch? Es wurde beim Anzünden für PLACES.leuchtturm.again Stunden verbraucht */
export const lampLit = s => s.kind === 'leuchtturm' && s.wait > PLACES.leuchtturm.again * 60 - PLACES.leuchtturm.lampMinutes;
const WORKING = { schatz: 'Die Mannschaft gräbt …', bucht: 'Die Mannschaft lädt die Schmuggelware ein …', leuchtturm: 'Deine Leute steigen hinauf und machen Feuer …', geist: 'Deine Leute durchsuchen das Geisterschiff …' };
/** Wartezeit in Worten. min: Minuten */
export const waitText = min => (min < 60 ? `${min} ${min === 1 ? 'Minute' : 'Minuten'}` : `${Math.round(min / 60)} ${Math.round(min / 60) === 1 ? 'Stunde' : 'Stunden'}`);
const meters = d => `${Math.round(d / 50) * 50} m`;

/** Was fehlt noch zum Bergen? Rückgabe: { text, progress } oder null, wenn nichts in der Nähe ist */
export function siteHint(state, me, touch = false) {
  let best = null, bd = NEAR;
  for (const s of state.sites ?? []) { if (s.away) continue; const d = Math.hypot(s.x - me.x, s.y - me.y); if (d < bd) { bd = d; best = s; } }
  if (!best) return null;
  const what = siteName(best);
  if (lampLit(best)) return { text: 'Das Leuchtfeuer brennt, die Seekarte zeigt jedes Wrack', progress: 1 };
  if (best.wait) return { text: `${what}: In ${waitText(best.wait)} ${best.kind === 'leuchtturm' ? 'liegt wieder genug Holz für das Feuer da' : 'gibt es hier wieder etwas zu holen'}`, progress: 0 };
  const text = bd >= WORK.radius ? `${what}: Segle in den gelben Ring`
    : state.time - me.lastHitAt < WORK.underFire ? 'Unter Beschuss ruht die Arbeit'
      : Math.abs(me.speed) >= WORK.speed ? (me.sailTarget > 0 ? `${what}: Streich hier die Segel (${touch ? '▼' : 'S'})` : me.rowing ? `${what}: Hör hier auf zu rudern (${touch ? '▲' : 'W'})` : 'Das Schiff läuft aus …')
        : WORKING[best.kind] ?? 'Die Mannschaft birgt die Ladung …';
  return { text, progress: best.p };
}

/** Riff voraus, das diesem Schiff schadet? Rückgabe: Riff oder null */
export function reefAhead(map, me) {
  if (REEF.shallow.includes(me.hull) || me.speed < 3) return null;
  for (let d = 60; d <= REEF_AHEAD; d += 50) {
    const r = reefAt(map, me.x + Math.sin(me.heading) * d, me.y - Math.cos(me.heading) * d);
    if (r) return r;
  }
  return null;
}

/** banner(titel, text, schlecht) und cue(name) wie in online.js */
export function createDiscovery(stage, map, { banner, cue }) {
  const bar = document.createElement('div'), label = document.createElement('span'), track = document.createElement('i'), fill = document.createElement('b');
  bar.id = 'siteBar'; bar.hidden = true;
  track.append(fill); bar.append(label, track);
  stage.append(bar);
  const seen = new Set();
  let warned = null, warnedAt = -Infinity;

  return {
    /** Jedes Bild. me: eigenes Schiff auf See oder null, auto: steuert gerade der Autopilot? */
    update(state, me, auto) {
      const hint = me?.alive && !me.ghost && !auto ? siteHint(state, me, document.body.classList.contains('touch')) : null;
      bar.hidden = !hint;
      if (hint) {
        if (label.textContent !== hint.text) label.textContent = hint.text;
        fill.style.width = `${Math.round(hint.progress * 100)}%`;
      }
      if (!me?.alive || me.ghost) return;
      for (const s of state.sites ?? []) {
        // Das Leuchtfeuer zeigt auch ferne Wracks, gemeldet wird nur, was der Ausguck sieht
        if (s.kind !== 'wrack' || seen.has(s.id) || Math.hypot(s.x - me.x, s.y - me.y) > WORK.sight) continue;
        seen.add(s.id);
        cue('ability');
        banner('Wrack in Sicht', `${meters(Math.hypot(s.x - me.x, s.y - me.y))} im ${direction(me, s)}. Die Seekarte zeigt es.`);
      }
      const reef = auto ? null : reefAhead(map, me), now = performance.now();
      if (reef && (reef.id !== warned || now - warnedAt > 25000)) {
        warned = reef.id; warnedAt = now;
        cue('alarm');
        banner('Riff voraus!', `${reef.name}: Nur Schaluppen kommen heil hinüber`, true);
      }
    },
    onEvents(events) {
      for (const e of events) {
        if (e.ship !== 'player') continue;
        if (e.type === 'reef') { cue('alarm'); banner('Auf Grund!', 'Das Riff bremst dich und reißt den Rumpf auf', true); }
        else if (e.type === 'found') { cue('ability'); banner(`Entdeckt: ${e.name}`, PLACES[e.place].about); }
        else if (e.type === 'lamp') {
          cue('ability');
          banner('Das Leuchtfeuer brennt', `Von hier oben sieht man weit: ${e.minutes} Minuten lang zeigt die Seekarte jedes Wrack.`);
          if (e.islet) setTimeout(() => { cue('ability'); banner('Eine Schatzkarte!', `Sie lag oben im Turm. Das rote Kreuz liegt auf: ${coveById(e.islet)?.name}.`); }, 4200);
        }
        // Erst die Meldung über die Ware, dann die Karte
        else if (e.type === 'salvaged' && e.kind === 'wrack' && e.islet) setTimeout(() => { cue('ability'); banner('Eine Schatzkarte!', `Das rote Kreuz liegt auf: ${coveById(e.islet)?.name}. Schau auf die Seekarte.`); }, 2300);
      }
    },
  };
}
