// =====================================================================
// TREFFER-RÜCKMELDUNG: Was hat meine Breitseite bewirkt?
//
// Fasst jede eigene Salve zusammen („6 von 8 Kugeln treffen, 142 Schaden“) und
// sagt bei einem Fehlschuss, ob das Visier zu kurz oder zu weit stand.
// Dazu kurze Töne, wenn eine Seite geladen oder eine Fähigkeit bereit ist.
// Liest nur Ereignisse und State, unabhängig vom Renderer.
// =====================================================================

import * as Sim from '../sim/index.js';

const JUDGE_AFTER = 3;        // Sekunden nach dem Schuss: dann ist jede Kugel angekommen
const SHOW = 2.6;             // so lange bleibt das Ergebnis stehen (ab der letzten Änderung)

/**
 * Text zu einer Salve. sv: { guns, hits, bounced, rig, dmg, crew, rake, double, aim, dist, reach }
 * Rückgabe: { title, sub, tone: 'great' | 'hit' | 'miss' }
 */
export function salvoText(sv) {
  if (!sv.hits && !sv.bounced && !sv.rig) {
    let sub = '';
    if (sv.dist > sv.reach) sub = `Außer Reichweite: ${Math.round(sv.dist)} m, höchstens ${Math.round(sv.reach)} m`;
    else if (sv.dist != null && sv.aim < sv.dist * 0.88) sub = `Zu kurz gezielt: ${Math.round(sv.aim)} m, Gegner ${Math.round(sv.dist)} m`;
    else if (sv.dist != null && sv.aim > sv.dist * 1.15) sub = `Zu weit gezielt: ${Math.round(sv.aim)} m, Gegner ${Math.round(sv.dist)} m`;
    return { title: 'Daneben', sub, tone: 'miss' };
  }
  const parts = [];
  if (sv.rake) parts.push('Längsfeuer');
  if (sv.double) parts.push('Doppelladung');
  if (sv.crew >= 1) parts.push(`${Math.round(sv.crew)} Mann`);
  if (sv.rig) parts.push(`${sv.rig} in die Takelage`);
  if (sv.bounced) parts.push(`${sv.bounced} abgeprallt`);
  const title = sv.hits ? `${sv.hits} von ${sv.guns} Kugeln treffen, ${Math.round(sv.dmg)} Schaden`
    : sv.rig ? 'Takelage getroffen' : 'Abgeprallt';
  return { title, sub: parts.join(' · '), tone: sv.hits && (sv.rake || sv.hits >= sv.guns * 0.75) ? 'great' : 'hit' };
}

export function createFeedback(stage, sound) {
  const box = document.createElement('div');
  box.id = 'salvo';
  box.append(document.createElement('b'), document.createElement('small'));
  stage.append(box);
  const salvos = new Map();
  let shownUntil = -1, lastTime = 0, ready = null;

  function show(sv, now) {
    const { title, sub, tone } = salvoText(sv);
    box.firstChild.textContent = title;
    box.lastChild.textContent = sub;
    box.className = `show ${tone}`;
    shownUntil = now + SHOW;
  }

  function onEvents(events, state) {
    let rang = false;
    for (const e of events) {
      if (e.type === 'broadside' && e.ship === 'player') {
        const me = Sim.getShip(state, 'player'), foe = Sim.getShip(state, state.enemyId ?? 'enemy');
        // Nur wenn der Gegner auf dieser Seite liegt, lässt sich über die Entfernung urteilen
        const side = foe && Sim.wrap(Sim.bearing(me, foe) - me.heading) > 0 ? 'starboard' : 'port';
        const dist = foe?.alive && side === e.side ? Math.hypot(foe.x - me.x, foe.y - me.y) : null;
        salvos.set(e.salvo, { t: state.time, guns: e.guns, hits: 0, bounced: 0, rig: 0, dmg: 0, crew: 0, rake: false,
          double: !!e.double, aim: me.aimRange, dist: dist != null && dist < 700 ? dist : null,
          reach: Sim.CONFIG.ship.maxRange * Sim.CONFIG.ammo[me.loaded[e.side]].range });
        continue;
      }
      if (e.by !== 'player' || !['hit', 'bounce', 'rig'].includes(e.type)) continue;
      const sv = salvos.get(e.salvo);
      if (!sv) continue;
      if (e.type === 'hit') { sv.hits++; sv.dmg += e.dmg; sv.crew += e.crew; sv.rake ||= e.rake; rang = true; }
      else if (e.type === 'bounce') sv.bounced++;
      else sv.rig++;
      sv.seen = true;
      show(sv, state.time);
    }
    if (rang) sound?.cue('hit');
  }

  function update(state) {
    const now = state.time;
    if (now < lastTime - 1) { salvos.clear(); shownUntil = -1; ready = null; }      // neues Gefecht
    lastTime = now;
    for (const [n, sv] of salvos) {
      if (now - sv.t < JUDGE_AFTER) continue;
      salvos.delete(n);
      if (!sv.seen && sv.dist != null) show(sv, now);
    }
    if (now > shownUntil) box.classList.remove('show');

    // Töne beim Übergang auf „bereit“
    const p = Sim.getShip(state, 'player');
    if (!p || p.ghost || !p.alive) { ready = null; return; }
    const cur = { port: p.reload.port === 0, starboard: p.reload.starboard === 0 };
    for (const k in p.abilities) cur[k] = p.abilities[k].t === 0 && p.abilities[k].cd === 0;
    if (ready) for (const k in cur) if (cur[k] && !ready[k]) sound?.cue(k in p.abilities ? 'ability' : 'loaded');
    ready = cur;
  }

  return { onEvents, update };
}
