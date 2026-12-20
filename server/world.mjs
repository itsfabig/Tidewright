// =====================================================================
// WELT des Mehrspieler-Servers: hält den autoritativen State, nimmt
// Eingaben der Spieler an und rückt die Simulation in festen Takten vor.
// Kein Netzwerkcode hier, damit sich die Welt ohne Sockets testen lässt.
//
// Heute: ein Gefecht mit zwei Plätzen (Slots). Ein freier Platz wird von
// der KI gesegelt, weitere Verbindungen schauen zu.
//
// Später (offene Welt): viele Schiffe, Schiffe kommen und gehen einzeln,
// snapshotFor() filtert nach Interessengebiet (nur Schiffe in Sichtweite,
// entfernte seltener). Die Schnittstelle join/leave/input/tick/snapshot
// bleibt dabei gleich.
// =====================================================================

import * as Sim from '../src/sim/index.js';

/** Simulationsschritt in Sekunden (wie im Browser) */
export const TICK = 1 / 60;
/** Alle wie viele Takte ein Snapshot verschickt wird (60 / 3 = 20 pro Sekunde) */
export const SNAPSHOT_EVERY = 3;
/** Sekunden nach Gefechtsende bis zur nächsten Runde */
export const ROUND_RESTART = 6;

const SLOTS = [
  { id: 'a', team: 'a', name: 'Fregatte Möwe' },
  { id: 'b', team: 'b', name: 'Fregatte Albatros' },
];

const FIRE = new Set(['port', 'starboard', 'auto']);
const REPAIR = new Set(['hull', 'rig']);
const SAIL = new Set([0, 0.5, 1]);

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

/**
 * Eingabe eines Clients prüfen. Alles, was nicht exakt ins Kommandoformat
 * passt, wird verworfen: Der Server vertraut dem Browser nicht.
 */
export function sanitizeCommand(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { w, h } = Sim.CONFIG.world;
  const cmd = { rudder: num(raw.rudder, -1, 1) ?? 0 };
  if (SAIL.has(raw.sailSet)) cmd.sailSet = raw.sailSet;
  if (FIRE.has(raw.fire)) cmd.fire = raw.fire;
  if (REPAIR.has(raw.repair)) cmd.repair = raw.repair;
  if (typeof raw.ammo === 'string' && Object.hasOwn(Sim.CONFIG.ammo, raw.ammo)) cmd.ammo = raw.ammo;
  if (raw.aim && typeof raw.aim === 'object') {
    const x = num(raw.aim.x, -w, 2 * w), y = num(raw.aim.y, -h, 2 * h);
    if (x != null && y != null) cmd.aim = { x, y };
  }
  return cmd;
}

/**
 * Zustand aus der Datenbank (start_sortie) in die Sprache der Simulation:
 * Munition heißt dort round/chain/grape statt rundkugel/kettenkugel/kartaetsche.
 */
export function loadoutFromDb(lo) {
  const ammo = {};
  for (const [a, def] of Object.entries(Sim.CONFIG.ammo)) ammo[a] = lo.ammo?.[def.item] ?? 0;
  return { hull: lo.hull, rig: lo.rig, crew: lo.crew, ammo };
}

/** Zustand eines Schiffs für finish_sortie (Munition wieder mit Datenbank-Namen) */
export function conditionForDb(ship) {
  const c = Sim.shipCondition(ship);
  const ammo = {};
  if (c.ammo) for (const [a, def] of Object.entries(Sim.CONFIG.ammo)) ammo[def.item] = c.ammo[a] ?? 0;
  return { hull: c.hull, rig: c.rig, crew: c.crew, ammo };
}

const emptyInput = () => ({ rudder: 0, aim: null, sailSet: null, fire: null, ammo: null, repair: null });

/**
 * onResult(result) wird einmal pro Gefecht aufgerufen, sobald ein Sieger
 * feststeht: { winner: Team oder null, ships: [{ id, team, player, opponentHuman,
 * sortie, condition }] }. sortie ist das, was equip() bekommen hat (oder null),
 * condition der Zustand des Schiffs am Ende (für die Datenbank).
 * Der Server verbucht damit Siege, Schäden und Belohnungen.
 *
 * Ausfahrten (angemeldete Spieler): equip(playerId, loadout, sortie) setzt
 * den gespeicherten Zustand des Schiffs ein (Schaden, Mannschaft, Munition).
 * Die Ausfahrt endet mit dem Gefecht oder mit endSortie() (z. B. beim Gehen).
 */
export function createWorld({ random = Math.random, onResult = null } = {}) {
  let state;
  let tickCount = 0;
  let reported = false;                  // Ergebnis dieser Runde schon gemeldet?
  const labels = new Map();              // Spieler-ID -> Anzeigename (angemeldete Kapitäne)
  let events = [];                       // Ereignisse seit dem letzten Snapshot
  const slots = SLOTS.map(s => ({ ...s, player: null, input: emptyInput(), loadout: null, sortie: null }));
  const spectators = [];                 // Verbindungen ohne Schiff, in Beitrittsreihenfolge

  function newRound() {
    // Laufende Ausfahrten nehmen ihren Schaden mit in die neue Runde
    if (state && !state.result) {
      for (const slot of slots) if (slot.sortie) slot.loadout = Sim.shipCondition(Sim.getShip(state, slot.id));
    }
    state = Sim.createState((random() * 2 ** 31) | 0, { ships: SLOTS });
    for (const slot of slots) {
      slot.input = emptyInput();
      if (slot.sortie) Sim.applyLoadout(Sim.getShip(state, slot.id), slot.loadout);
    }
    events = [];
    reported = false;
    refreshNames();
  }

  /** Von der KI gesegelte Schiffe tragen ein (KI) im Namen, angemeldete den Kapitän */
  function refreshNames() {
    for (const slot of slots) {
      const ship = Sim.getShip(state, slot.id);
      if (!ship) continue;
      const label = slot.player != null ? labels.get(slot.player) : null;
      ship.name = label ? `${slot.name} (${label})` : slot.name + (slot.player ? '' : ' (KI)');
    }
  }

  /** Anzeigename eines Spielers setzen (null = Gast) */
  function setLabel(playerId, label) {
    if (label) labels.set(playerId, String(label).slice(0, 24)); else labels.delete(playerId);
    refreshNames();
  }

  const humans = () => slots.filter(s => s.player).length;

  /** Neuer Spieler: bekommt einen freien Platz oder schaut zu. Rückgabe: Schiffs-ID oder null */
  function join(playerId) {
    const slot = slots.find(s => !s.player);
    if (!slot) { spectators.push(playerId); return null; }
    slot.player = playerId;
    slot.input = emptyInput();
    // Sobald zwei Menschen da sind, beginnt ein frisches Gefecht
    if (humans() === 2) newRound(); else refreshNames();
    return slot.id;
  }

  /**
   * Ausfahrt beginnen: gespeicherten Zustand ins Schiff des Spielers übernehmen.
   * Segelt auf der anderen Seite die KI, beginnt ein frisches Gefecht. Sonst
   * wird das eigene Schiff an Ort und Stelle angepasst (nie besser als vorher).
   * Rückgabe: true, wenn der Spieler ein Schiff hat.
   */
  function equip(playerId, loadout, sortie = true) {
    const slot = slots.find(s => s.player === playerId);
    if (!slot) return false;
    const other = slots.find(s => s !== slot);
    if (!other.player || state.result) { slot.sortie = null; newRound(); }
    slot.loadout = loadout; slot.sortie = sortie;
    Sim.applyLoadout(Sim.getShip(state, slot.id), loadout);
    return true;
  }

  /** Ausfahrt vorzeitig beenden (Spieler geht). Rückgabe: { sortie, ship } oder null */
  function endSortie(playerId) {
    const slot = slots.find(s => s.player === playerId);
    if (!slot?.sortie) return null;
    const out = { sortie: slot.sortie, ship: Sim.getShip(state, slot.id) };
    slot.sortie = slot.loadout = null;
    return out;
  }

  /** Spieler weg: die KI übernimmt sein Schiff, ein Zuschauer rückt nach */
  function leave(playerId) {
    labels.delete(playerId);
    const i = spectators.indexOf(playerId);
    if (i >= 0) { spectators.splice(i, 1); return; }
    const slot = slots.find(s => s.player === playerId);
    if (!slot) return;
    slot.sortie = slot.loadout = null;
    slot.player = spectators.shift() ?? null;
    slot.input = emptyInput();
    refreshNames();
  }

  /** Eingabe merken: Ruder und Visier gelten bis zur nächsten, Einmal-Aktionen bis zum nächsten Takt */
  function input(playerId, raw) {
    const slot = slots.find(s => s.player === playerId);
    const cmd = sanitizeCommand(raw);
    if (!slot || !cmd) return;
    const inp = slot.input;
    inp.rudder = cmd.rudder;
    if (cmd.aim) inp.aim = cmd.aim;
    for (const k of ['sailSet', 'fire', 'ammo', 'repair']) if (cmd[k] != null) inp[k] = cmd[k];
  }

  /** Ein Simulationstakt */
  function tick() {
    if (state.result && state.time - state.resultTime > ROUND_RESTART) newRound();
    const commands = {};
    for (const slot of slots) {
      if (slot.player) {
        const inp = slot.input;
        commands[slot.id] = { ...inp };
        inp.sailSet = inp.fire = inp.ammo = inp.repair = null;
      } else {
        const other = slots.find(s => s !== slot);
        commands[slot.id] = Sim.think(state, slot.id, other.id, TICK);
      }
    }
    events.push(...Sim.step(state, commands, TICK));
    tickCount++;
    if (state.result && !reported) {
      reported = true;
      const result = {
        winner: state.winner ?? null,
        ships: slots.map(s => ({
          id: s.id, team: s.team, player: s.player,
          opponentHuman: slots.some(o => o !== s && o.player != null),
          sortie: s.sortie,
          ship: Sim.getShip(state, s.id),
        })),
      };
      // Die Ausfahrt endet mit dem Gefecht, die nächste Runde beginnt mit einem Übungsschiff
      for (const s of slots) s.sortie = s.loadout = null;
      onResult?.(result);
    }
    return tickCount % SNAPSHOT_EVERY === 0;
  }

  /**
   * Gemeinsamer Teil des Snapshots (für alle gleich, daher nur einmal
   * serialisiert). Leert den Ereignispuffer.
   */
  function snapshot() {
    const snap = {
      tick: tickCount,
      state,
      events,
      slots: slots.map(s => ({ id: s.id, name: s.name, human: !!s.player, sortie: !!s.sortie })),
    };
    events = [];
    return snap;
  }

  const sortieOf = playerId => slots.find(s => s.player === playerId)?.sortie ?? null;
  const shipOf = playerId => slots.find(s => s.player === playerId)?.id ?? null;

  newRound();
  return {
    join, leave, input, tick, snapshot, shipOf, setLabel, equip, endSortie, sortieOf,
    get state() { return state; },
    get players() { return humans() + spectators.length; },
  };
}
