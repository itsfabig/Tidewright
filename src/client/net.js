// =====================================================================
// NETZWERK im Browser: WebSocket-Verbindung zum Mehrspieler-Server und
// Umrechnung der Server-Sicht in die Sicht dieses Spielers.
//
// Renderer, HUD und Sound zeigen immer das Schiff mit der ID 'player' als
// "eigenes" und 'enemy' als Gegner. toView() benennt die Schiffe im
// Snapshot entsprechend um, damit diese Module unverändert bleiben
// (auch ein späterer Three.js-Renderer).
// =====================================================================

import { createDecoder } from '../net/snapshot.js';

const SILENCE = 8000;                // ms: Der Server meldet sich mehrmals pro Sekunde. So lange nichts heißt: Leitung tot

/** Verbindet sich mit dem Server und baut die Verbindung nach Abbrüchen neu auf */
export function connect(url, { onMessage, onStatus }) {
  let ws = null, retry = 1000, closed = false, heard = 0, timer = null;
  const address = new URL(url, location.href);
  address.searchParams.set('delta', '1');            // sparsame Snapshots (src/net/snapshot.js)

  function open() {
    clearTimeout(timer); timer = null;
    onStatus('connecting');
    const sock = ws = new WebSocket(address), decode = createDecoder();
    heard = Date.now();
    sock.addEventListener('open', () => { if (sock === ws) { retry = 1000; onStatus('open'); } });
    sock.addEventListener('message', e => {
      if (sock !== ws) return;
      heard = Date.now();
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      onMessage(msg.type === 'snapshot' ? decode(msg) : msg);
    });
    sock.addEventListener('close', e => { if (sock === ws) lost(e.code); });
  }

  function lost(code) {
    if (closed) return;
    ws = null;
    // 4001: dasselbe Konto hat sich in einem anderen Fenster angemeldet. Nicht neu verbinden,
    // sonst werfen sich zwei Fenster gegenseitig hinaus.
    if (code === 4001) { closed = true; onStatus('kicked'); return; }
    onStatus('closed');
    timer = setTimeout(open, retry);
    retry = Math.min(retry * 2, 10000);
  }

  // Beim Netzwechsel am Handy meldet der Browser oft minutenlang keinen Abbruch
  setInterval(() => {
    if (!ws || Date.now() - heard < SILENCE) return;
    const dead = ws;
    lost(1006);
    dead.close(4000, 'Leitung stumm');               // kommt das doch noch an, hält der Server die Fahrt offen
  }, 1000);
  // Netz wieder da oder Handy entsperrt: nicht erst die Wartezeit absitzen
  const hurry = () => { if (timer && document.visibilityState === 'visible') open(); };
  addEventListener('online', hurry);
  document.addEventListener('visibilitychange', hurry);
  open();

  return {
    send(msg) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); },
    close() { closed = true; ws?.close(); },
  };
}

/** Standard-Adresse: derselbe Server, der die Seite ausgeliefert hat */
export const defaultUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

/**
 * Gleichmäßige Spieluhr zwischen den Snapshots. Snapshots treffen nie ganz
 * pünktlich ein. Würde die Anzeige bei jedem Snapshot auf dessen Zeit springen,
 * liefen Schiff und Meer mal schneller, mal langsamer. Darum läuft die Uhr mit
 * der echten Zeit und gleicht Abweichungen nur sanft aus.
 *   sync(snapTime, now)  Snapshot mit Serverzeit snapTime ist da (now: echte Sekunden)
 *   time(now)            Serverzeit, die jetzt gezeigt werden soll
 */
export function createClock({ lead = 0.05, gain = 0.08, snap = 0.5 } = {}) {
  let offset = null;
  return {
    sync(snapTime, now) {
      const err = snapTime + lead - now - (offset ?? Infinity);      // lead: Reserve, damit Snapshots selten voraus sind
      if (offset == null || Math.abs(err) > snap) offset = snapTime + lead - now;
      else offset += err * gain;
    },
    time: now => now + (offset ?? 0),
  };
}

/** State mit den letzten Rudern bis zur gewünschten Zeit weiterrechnen, höchstens `max` Sekunden */
export function predict(state, until, step, { dt = 1 / 60, max = 0.4 } = {}) {
  let left = Math.min(until - state.time, max);
  while (left > 1e-4) {
    const commands = {};
    for (const s of state.ships) if (!s.ghost) commands[s.id] = { rudder: s.rudderInput };
    const h = Math.min(dt, left);                    // letzter Schritt kürzer, sonst ruckelt es zwischen zwei Bildern
    step(state, commands, h);
    left -= h;
  }
}

/**
 * Server-State in die eigene Sicht umbenennen (verändert `state` direkt).
 * myId: eigene Schiffs-ID oder null (Zuschauer: erstes Schiff wird gezeigt).
 * Rückgabe: Funktion, die Ereignisse desselben Snapshots umbenennt.
 */
export function toView(state, myId) {
  const me = state.ships.find(s => s.id === myId) || state.ships[0];
  const ids = {}, teams = {};
  let enemyNamed = false;
  for (const s of state.ships) {
    if (s === me) ids[s.id] = 'player';
    else if (!enemyNamed) { ids[s.id] = 'enemy'; enemyNamed = true; }
    teams[s.team] = s.team === me.team ? 'player' : 'enemy';
  }
  const id = x => ids[x] ?? x;
  for (const s of state.ships) { s.id = id(s.id); s.team = teams[s.team] ?? s.team; }
  for (const b of state.balls) b.owner = id(b.owner);
  if (state.result) {
    state.winner = state.winner == null ? null : teams[state.winner] ?? state.winner;
    state.result = state.winner === 'player' ? 'win' : 'lose';
  }
  return events => {
    for (const e of events) {
      if (e.ship != null) e.ship = id(e.ship);
      if (e.by != null) e.by = id(e.by);
      if (e.type === 'result') {
        e.winner = e.winner == null ? null : teams[e.winner] ?? e.winner;
        e.result = e.winner === 'player' ? 'win' : 'lose';
      }
    }
    return events;
  };
}

/**
 * Snapshot der offenen Welt in die eigene Sicht bringen.
 *  * Ferne Schiffe kommen nur als Position (far: true). Sie werden zu
 *    vollständigen Schiffen ergänzt (aus dem letzten Stand oder frisch),
 *    damit Renderer und Vorhersage überall dieselben Felder finden.
 *  * Das eigene Schiff heißt 'player', sein Team 'player'. Andere Spieler
 *    bekommen das Team 'enemy', Händler und Piraten behalten ihres, Kriegsschiffe des Reichs bekommen 'reich'. Schiffe der
 *    eigenen Kapitäne (mine) gehören zum Team 'player' und sind nie der Gegner.
 *  * Liegt man im Hafen, steht ein unsichtbares Kamera-Schiff (ghost) vor
 *    der Einfahrt, damit Renderer und HUD weiter ein 'player' finden.
 *  * state.enemyId: das nächste andere Schiff (für HUD und Zielpfeil).
 * cache: Map vom letzten Aufruf (Schiffs-ID -> Schiff), wird aktualisiert.
 * Rückgabe: Funktion, die Ereignisse desselben Snapshots umbenennt.
 */
export function toWorldView(msg, cache, createShip) {
  const state = msg.state, myId = msg.you;
  const next = new Map();
  state.ships = state.ships.map(s => {
    let full = s;
    if (s.far) {
      const old = cache.get(s.id);
      full = old && old.masts && old.hull === (s.hull ?? old.hull) ? old : createShip(s.id, s.team, s.name, s.x, s.y, s.heading, s.hull);
      Object.assign(full, s);
    }
    next.set(s.id, full);
    return full;
  });
  cache.clear();
  for (const [k, v] of next) cache.set(k, v);

  const teamOf = s => (s.id === myId || s.mine ? 'player' : s.kind === 'navy' ? 'reich' : s.kind === 'trader' || s.kind === 'pirate' ? s.team : 'enemy');
  const ids = { [myId]: 'player' };
  for (const s of state.ships) { s.team = teamOf(s); if (s.id === myId) s.id = 'player'; }
  if (!myId) {
    const ghost = createShip('player', 'player', '', msg.focus.x, msg.focus.y, 0);
    ghost.ghost = true; ghost.sail = ghost.sailTarget = 0;
    state.ships.push(ghost);
  }
  for (const b of state.balls) if (b.owner === myId) b.owner = 'player';
  const me = state.ships.find(s => s.id === 'player');
  let best = null, bd = 1300;
  if (myId) for (const s of state.ships) {
    if (s === me || !s.alive || s.far || s.mine) continue;
    const d = Math.hypot(s.x - me.x, s.y - me.y);
    if (d < bd) { bd = d; best = s; }
  }
  state.enemyId = best?.id ?? null;
  return events => {
    for (const e of events) {
      if (e.ship != null && ids[e.ship]) e.ship = ids[e.ship];
      if (e.by != null && ids[e.by]) e.by = ids[e.by];
    }
    return events;
  };
}
