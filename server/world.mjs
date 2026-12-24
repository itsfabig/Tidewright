// =====================================================================
// OFFENE WELT des Mehrspieler-Servers: eine durchgehende Seekarte mit
// zwei Reichen, ihren Häfen, NPC-Händlern, Piraten und einer echten Wirtschaft.
// Kein Netzwerkcode hier, damit sich die Welt ohne Sockets testen lässt.
//
//  * Spieler liegen im Hafen (kein Schiff in der Welt) oder sind auf See.
//    launch() setzt ein Schiff an eine Ausfahrt vor dem Hafen, wer in eine
//    Hafeneinfahrt segelt, läuft ein (onVoyageEnd).
//  * Schutzzone um jede Einfahrt: drinnen wird nicht geschossen, nicht
//    getroffen und nicht zusammengestoßen.
//  * Kämpfe entstehen dort, wo sich Schiffe treffen. Wer besiegt wird,
//    verliert seine Ladung, ein Teil schwimmt als Kiste zum Einsammeln.
//  * Der Autopilot (autopilot.mjs) segelt auf Wunsch eine Fahrt für den Spieler.
//  * Stürme und Flauten (src/world/weather.js) ziehen über die Karte.
//  * Wracks und Schätze (discoveries.mjs) liegen zwischen den Inseln.
//  * Truppen an Bord entern Schiffe (boarding.mjs) und landen an Piratennestern (nests.mjs).
//  * Interessengebiete: snapshotFor() schickt jedem nur, was in seiner
//    Nähe ist. Nahe Schiffe vollständig, ferne nur als Position.
//  * Die Wirtschaft (src/world/economy.js) läuft jede Sekunde weiter.
// =====================================================================

import * as Sim from '../src/sim/index.js';
import { MAP, DOCK_RADIUS, islandById, isBlocked, safeZoneAt } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { createWeather, updateWeather, spawnCell, stormDamage, prudentSail, WEATHER_TYPES, JURY_RIG } from '../src/world/weather.js';
import { createNpcs, traderRealm, NPC_RULES } from './npc.mjs';
import { createEmpire } from './empire.mjs';
import { createCaptains } from './captains.mjs';
import { createLanes } from './lanes.mjs';
import { createFleet } from './fleet.mjs';
import { createConvoys } from './convoys.mjs';
import { createDiscoveries } from './discoveries.mjs';
import { createNests } from './nests.mjs';
import { createBoarding } from './boarding.mjs';
import { SALVAGE } from '../src/config/pve.js';
import { NESTS, FORT } from '../src/config/truppen.js';
import { SHIP_RUM } from '../src/config/wirtschaft.js';
import { setCourse, steer } from './autopilot.mjs';
import { giveWay } from '../src/world/nav.js';

/** Simulationsschritt in Sekunden (wie im Browser) */
export const TICK = 1 / 60;
/** Alle wie viele Takte ein Snapshot fällig ist (10 pro Sekunde, auf ruhiger See 5) */
export const SNAPSHOT_EVERY = 6;

export const WORLD_RULES = {
  near: 1600,              // bis hier: Schiffe vollständig, 10 Snapshots pro Sekunde
  far: 5800,               // bis hier: nur Position und Kurs, darüber nichts
  combatMemory: 20,        // so lange nach einem eigenen Schuss gilt keine Schutzzone
  logoutGrace: 30,         // wer im Kampf geht, bleibt so lange als Schiff in der Welt
  defeatReport: 6,         // Sekunden nach der Niederlage geht der Kapitän in den Hafen
  removeDead: 25,          // Wracks verschwinden nach dieser Zeit
  crateLife: 150, crateRadius: 70,
  lootShare: { struck: 0.6, sunk: 0.3 },     // Ladung von Händlern und Spielern (Piraten: SALVAGE in src/config/pve.js)
  bounty: { pirate: 80 },  // falls am Schiff keins steht (Piraten: npc.mjs, PIRATE_TYPES)
  killCredit: 60,          // Sekunden: so lange zählt ein Treffer als Sieg
};
const W = WORLD_RULES;

/** Gegenstand -> Munitionsart der Simulation */
const AMMO_OF = Object.fromEntries(Object.entries(Sim.CONFIG.ammo).map(([a, def]) => [def.item, a]));
const FIRE = new Set(['port', 'starboard', 'auto']);
const REPAIR = new Set(['hull', 'rig']);
const ABILITY = new Set(Object.keys(Sim.CONFIG.abilities));
const SAIL = new Set([0, 0.5, 1]);

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const total = items => Object.values(items).reduce((a, n) => a + n, 0);

/**
 * Eingabe eines Clients prüfen. Alles, was nicht exakt ins Kommandoformat
 * passt, wird verworfen: Der Server vertraut dem Browser nicht.
 */
export function sanitizeCommand(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { w, h } = MAP;
  const cmd = { rudder: num(raw.rudder, -1, 1) ?? 0 };
  if (SAIL.has(raw.sailSet)) cmd.sailSet = raw.sailSet;
  if (raw.row === true && cmd.sailSet === 0) cmd.row = true;
  if (FIRE.has(raw.fire)) cmd.fire = raw.fire;
  if (REPAIR.has(raw.repair)) cmd.repair = raw.repair;
  if (ABILITY.has(raw.ability)) cmd.ability = raw.ability;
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

/** Zustand eines Schiffs für die Datenbank (Munition wieder mit Datenbank-Namen) */
export function conditionForDb(ship) {
  const c = Sim.shipCondition(ship);
  const ammo = {};
  if (c.ammo) for (const [a, def] of Object.entries(Sim.CONFIG.ammo)) ammo[def.item] = c.ammo[a] ?? 0;
  return { hull: c.hull, rig: c.rig, crew: c.crew, ammo };
}

const emptyInput = () => ({ rudder: 0, aim: null, sailSet: null, row: false, fire: null, ammo: null, repair: null, ability: null });

/**
 * Optionen:
 *   random        Zufallsquelle (Tests)
 *   economy       gespeicherter Wirtschaftszustand oder null (frisch)
 *   economySpeed  Zeitraffer für die Wirtschaft (1 = Echtzeit)
 *   npcs          { traders, pirates } oder false (keine NPCs, für Tests)
 *   discoveries   Wracks auf See (Standard an, false: keine, für Tests)
 *   weather       true (Standard), false (immer schön) oder eine Wetterart (WEATHER_TYPES), die sofort vor Port Royal liegt
 *   captains      Freie Kapitäne: Optionen für createCaptains (captains.mjs) oder false (Standard)
 *   fleet         Schiffe der angestellten Kapitäne: Optionen für createFleet (fleet.mjs) oder false (Standard)
 *   nests         Piratennester und Piratenfestung (Standard an, false: keine, für Tests)
 *   clock()       Uhrzeit in ms für die Pausen verborgener Orte (Standard: Weltzeit)
 *   onPlace(Kapitän, Ort, eintrag)  verborgener Ort entdeckt oder besucht (discoveries.mjs)
 *   onFort(besetzt) Piratenfestung erobert (false) oder wieder besetzt (true)
 *   army          Anschluss an die Armee der Spieler: createTroops (troops.mjs). Truppen an Bord stehen in voyage.troops
 *   empire        true: Die Reiche bauen verlorene Händler neu und haben Kriegsschiffe (empire.mjs), false (Standard): nichts davon
 *   onEmpire(text, port) Neues von den Baustellen der Reiche, für den Beobachter
 *   onConvoy      Geleitschutz vorbei, siehe onEnd in convoys.mjs
 *   onVoyageEnd({ playerId, voyage, ship, port, outcome, cargo })
 *       Eine Fahrt ist vorbei: 'angelegt' (in einen Hafen gesegelt),
 *       'niederlage' (besiegt, das Schiff ist verloren) oder
 *       'flucht' (Spieler ist gegangen). cargo: Ladung, die ankommt.
 *       voyage enthält, was launch() bekommen hat, plus wins und gold.
 *   onEvents(list) alle Ereignisse der Welt, etwa zehnmal pro Sekunde
 *       (für den Beobachter-Modus, server/observer.mjs)
 */
export function createWorld({ random = Math.random, economy = null, economySpeed = 1, npcs = {}, captains: freeCaptains = false, fleet = false, weather = true, discoveries = true, nests: withNests = true, clock = undefined, onPlace = undefined, onFort = () => {}, army = undefined, empire = false, onEmpire = () => {}, onVoyageEnd = null, onEvents = null, onConvoy = () => {} } = {}) {
  const map = MAP;
  const state = Sim.createState((random() * 2 ** 31) | 0);
  Object.assign(state, { ships: [], map: map.id, openWorld: true, crates: [], nextCrateId: 1 });
  if (weather) state.weather = createWeather(0, random);
  if (Object.hasOwn(WEATHER_TYPES, weather)) {
    const out = islandById('port_royal').spawns[1];
    spawnCell(state, map, weather, random, { at: { x: out.x, y: out.y + 500 }, now: true });
  }
  const eco = Eco.restoreEconomy(economy, map);
  const captains = new Map();          // Spieler-ID -> { label, shipId, input, voyage, pending }
  const holds = new Map();             // Schiffs-ID -> { items, cap } (Laderaum, nur auf dem Server)
  const dangerZones = [];
  const evading = new Map();           // Schiffs-ID -> Ruder, solange es einem anderen ausweicht
  let tickCount = 0, events = [], serial = 0;

  // ------------------------------------------------------------ Schiffe

  /** role: wer das Schiff führt, realm: zu welchem Reich es gehört. Beides nur für die Anzeige (src/client/parties.js), Kampfregeln hängen an team und kind */
  function spawnShip({ id, team, kind, role = null, realm = null, name, x, y, heading, crew = null, guns = null, cap = 100, loadout = null, speedMul = 1, hull = 'fregatte' }) {
    const s = Sim.createShip(id, team, name, x, y, heading, hull);
    s.kind = kind; s.speedMul = speedMul;
    if (role) s.role = role;
    if (realm) s.realm = realm;
    s.speed = 4; s.sail = s.sailTarget = 1;
    if (crew != null) s.crew = s.crewMax = crew;
    if (guns != null) { for (const side of ['port', 'starboard']) s.guns[side] = s.guns[side].map((_, i) => i < guns); s.gunsFitted = guns; }
    if (loadout) Sim.applyLoadout(s, loadout);
    if (s.ammoStock) s.ammoFull = { ...s.ammoStock };       // mehr Kugeln als beim Auslaufen nimmt er unterwegs nicht auf
    state.ships.push(s);
    holds.set(id, { items: {}, cap });
    return s;
  }

  function removeShip(id) {
    state.ships = state.ships.filter(s => s.id !== id);
    holds.delete(id);
  }

  function addCrate(x, y, items, life = W.crateLife) {
    const clean = Object.fromEntries(Object.entries(items).filter(([, n]) => n > 0));
    if (!total(clean)) return null;
    const c = { id: state.nextCrateId++, x, y, items: clean, until: state.time + life };
    state.crates.push(c);
    return c;
  }

  const npcCtx = {
    state, map, eco, random, spawnShip, removeShip, addCrate, dangerZones, updateLoad,
    hold: id => holds.get(id), lanes: createLanes({ state, map, eco, dangerZones }),
  };
  const empireCtl = empire && npcs !== false ? createEmpire(npcCtx, {
    traders: (npcs.traders ?? NPC_RULES.traders).map((_, slot) => traderRealm(slot)), onEvent: onEmpire, onBuilt: (slot, port) => npcCtl.built(slot, port),
  }) : null;
  const npcCtl = npcs === false ? null : createNpcs({ ...npcCtx, empire: empireCtl }, npcs);
  if (empireCtl) npcCtl.markLost(empireCtl.missing);
  const captainCtl = freeCaptains ? createCaptains(npcCtx, freeCaptains) : null;
  const sites = createDiscoveries(npcCtx, { clock, onPlace });
  /** Wem gehört eine Schatzkarte? Mit Konto dem Kapitän, sonst der Verbindung */
  const ownerKey = (playerId, voyage) => voyage?.captain ?? playerId;
  const convoyCtl = createConvoys(npcCtx, { shipOf: id => captains.get(id)?.shipId ?? null, joined: id => captains.has(id), onEnd: e => onConvoy(e) });
  const fleetCtl = fleet ? createFleet(npcCtx, { shipOf: id => captains.get(id)?.shipId ?? null, ...fleet }) : null;

  const nests = withNests ? createNests(npcCtx, {
    busy: () => army?.islets() ?? new Set(),
    onFort(held) { for (const [, c] of captains) c.pending.push({ type: 'fort', held, minutes: held ? 0 : FORT.calmMinutes }); onFort(held); },
  }) : null;
  const boarding = createBoarding(npcCtx, {
    nests, army,
    crewOf(playerId) { const c = captains.get(playerId), ship = c?.shipId && Sim.getShip(state, c.shipId); return ship ? { ship, voyage: c.voyage } : null; },
    voyageOf(shipId) { for (const c of captains.values()) if (c.shipId === shipId) return c.voyage; return Sim.getShip(state, shipId)?.abandon?.voyage ?? null; },
    isFriend: (shipId, playerId) => !!fleetCtl?.isOwn(shipId, playerId),
  });

  // ------------------------------------------------------------ Spieler

  /** Neuer Spieler (noch ohne Schiff, liegt im Hafen) */
  function join(playerId, label = null) {
    captains.set(playerId, { label, shipId: null, input: emptyInput(), voyage: null, auto: null, pending: [], focus: null });
  }

  function setLabel(playerId, label) {
    const c = captains.get(playerId);
    if (c) c.label = label ? String(label).slice(0, 24) : null;
  }

  /** Freieste Ausfahrt eines Hafens (möglichst weit weg von anderen Schiffen) */
  function freeSpawn(isl) {
    let best = isl.spawns[0], bs = -1;
    for (const sp of isl.spawns) {
      const near = Math.min(Infinity, ...state.ships.map(s => dist(s, sp)));
      const score = near + random() * 50;
      if (score > bs) { bs = score; best = sp; }
    }
    return best;
  }

  /**
   * Auslaufen: Schiff vor dem Hafen portId erscheinen lassen.
   * voyage: { loadout, cargo: { ware: Menge }, cargoCap, shipName, hull, speed, ... } (wird bei onVoyageEnd zurückgegeben)
   * Rückgabe: Schiffs-ID oder null.
   */
  function launch(playerId, portId, voyage = {}) {
    const c = captains.get(playerId), isl = islandById(portId);
    if (!c || c.shipId || !isl) return null;
    const sp = freeSpawn(isl);
    const name = voyage.shipName || 'Fregatte';
    const s = spawnShip({ id: `p${playerId}-${++serial}`, team: `p${playerId}`, kind: 'player',
      name: c.label ? `${name} (${c.label})` : name, x: sp.x, y: sp.y, heading: sp.heading,
      cap: voyage.cargoCap ?? 100, loadout: voyage.loadout ?? null, hull: voyage.hull ?? 'fregatte', speedMul: voyage.speed ?? 1 });
    holds.get(s.id).items = { ...(voyage.cargo ?? {}) };
    if (voyage.prize) s.prize = voyage.prize;
    c.shipId = s.id; c.input = emptyInput();
    c.voyage = { ...voyage, places: voyage.places ?? {}, origin: portId, since: state.time, wins: 0, gold: 0 };
    updateLoad(s);
    return s.id;
  }

  /** Fahrt beenden und Schiff aus der Welt nehmen */
  function finishVoyage(playerId, c, s, port, outcome) {
    const cargo = outcome === 'niederlage' ? {} : { ...(holds.get(s.id)?.items ?? {}) };
    const voyage = c.voyage;
    c.auto = null;
    c.shipId = null; c.voyage = null; c.input = emptyInput();
    if (outcome !== 'niederlage') removeShip(s.id);
    else sites.forget(ownerKey(playerId, voyage));
    onVoyageEnd?.({ playerId, voyage, ship: s, port, outcome, cargo });
  }

  /**
   * Spieler geht oder meldet sich ab. Mitten im Kampf bleibt sein Schiff
   * noch eine Weile in der Welt, sonst wäre Ausloggen eine Fluchtmöglichkeit.
   */
  function leave(playerId) {
    const c = captains.get(playerId);
    if (!c) return;
    const s = c.shipId && Sim.getShip(state, c.shipId);
    stopAuto(c, null);
    if (s?.alive) {
      const fighting = state.time - s.lastHitAt < W.combatMemory || state.time - s.lastFiredAt < W.combatMemory;
      if (fighting) {
        s.abandon = { at: state.time, playerId, voyage: c.voyage };
        s.name = s.name.replace(/ \(.*\)$/, '') + ' (verlassen)';
      } else finishVoyage(playerId, c, s, c.voyage.origin, 'flucht');
    }
    captains.delete(playerId);
  }

  /** Eingabe merken: Ruder und Visier gelten bis zur nächsten, Einmal-Aktionen bis zum nächsten Takt */
  function input(playerId, raw) {
    const c = captains.get(playerId);
    const cmd = sanitizeCommand(raw);
    if (!c?.shipId || !cmd) return;
    // Wer selbst steuert, Segel setzt oder kämpft, übernimmt vom Autopiloten
    if (c.auto && (cmd.rudder || cmd.sailSet != null || cmd.fire || cmd.ability)) stopAuto(c, 'hand');
    const inp = c.input;
    inp.rudder = cmd.rudder;
    if (cmd.aim) inp.aim = cmd.aim;
    for (const k of ['sailSet', 'fire', 'ammo', 'repair', 'ability']) if (cmd[k] != null) inp[k] = cmd[k];
    if (cmd.sailSet != null) inp.row = !!cmd.row;
  }

  /**
   * Autopilot einschalten: points wie bei checkCourse (src/world/course.js),
   * null schaltet ihn aus. mate: angestellter Steuermann oder null. Rückgabe: { error } oder {}.
   */
  function autopilot(playerId, points, mate = null) {
    const c = captains.get(playerId), s = c?.shipId && Sim.getShip(state, c.shipId);
    if (!s?.alive) return { error: 'Den Autopiloten gibt es nur auf See.' };
    if (!points) { stopAuto(c, 'hand'); return {}; }
    const pilot = setCourse(map, s, points, mate);
    if (pilot.error) return pilot;
    stopAuto(c, null);
    c.auto = pilot;
    c.input.rudder = 0;
    setSpeed(c, s);
    return {};
  }

  /** Autopilot aus. reason: 'hand', 'ziel' oder 'nebel' (wird dem Spieler gemeldet) oder null (still) */
  function stopAuto(c, reason) {
    if (!c.auto) return;
    c.auto = null;
    const s = Sim.getShip(state, c.shipId);
    if (s) setSpeed(c, s);
    if (reason) c.pending.push({ type: 'autopilot', ship: c.shipId, reason });
  }

  /** Tempo eines Spielerschiffs: Bauart, Autopilot (die Segel stehen nicht ganz so gut) und Rum für die Mannschaft */
  function setSpeed(c, s) {
    s.speedMul = (c.voyage?.speed ?? 1) * (c.auto?.trim ?? 1) * (s.rumUntil > state.time ? 1 + SHIP_RUM.speed : 1);
  }

  /** Die Mannschaft trinkt laufend Rum aus dem Laderaum, solange welcher da ist */
  function pourRum() {
    for (const [, c] of captains) {
      const s = c.shipId && Sim.getShip(state, c.shipId), h = s?.alive && holds.get(s.id);
      if (!h || s.rumUntil > state.time) continue;
      if (h.items.rum > 0) {
        h.items.rum--;
        if (!h.items.rum) delete h.items.rum;
        s.rumUntil = state.time + SHIP_RUM.minutes[s.hull] * 60;
        updateLoad(s);
      } else if (s.rumUntil == null) continue;
      else s.rumUntil = null;
      setSpeed(c, s);
    }
  }

  // ------------------------------------------------------------ Takt

  function updateLoad(s) {
    const h = holds.get(s.id);
    s.cargoLoad = h && h.cap ? Math.min(1, total(h.items) / h.cap) : 0;
  }

  /** Wer steuert dieses Schiff? Spieler-ID oder null */
  const playerOf = shipId => { for (const [id, c] of captains) if (c.shipId === shipId) return id; return null; };

  /** Treibgut eines Piraten: seine Ladung und dazu Planken, Segeltuch und Kugeln, in zwei Kisten um das Wrack */
  function spillPirate(s, h, how) {
    const share = SALVAGE.share[how], part = items => Object.fromEntries(Object.entries(items ?? {}).map(([i, n]) => [i, Math.floor(n * share)]));
    const [near, far] = SALVAGE.scatter;
    let a = random() * Math.PI * 2;
    for (const items of [part(h.items), part(s.gear)]) {
      const r = near + random() * (far - near);
      let x = s.x + Math.sin(a) * r, y = s.y - Math.cos(a) * r;
      if (isBlocked(map, x, y, 40)) { x = s.x; y = s.y; }
      addCrate(x, y, items, SALVAGE.crateLife);
      a += Math.PI * (0.7 + 0.6 * random());
    }
  }

  /** Kisten einsammeln: wer drüber segelt, nimmt, was in den Laderaum passt */
  function collectCrates() {
    const keep = [];
    for (const c of state.crates) {
      if (c.until < state.time) continue;
      for (const s of state.ships) {
        if (!s.alive || dist(s, c) > W.crateRadius) continue;
        const h = holds.get(s.id);
        if (!h) continue;
        let room = h.cap - total(h.items);
        const got = {};
        // Das Wertvollste zuerst, falls der Platz knapp wird
        for (const [item, n] of Object.entries(c.items).sort((a, b) => Eco.GOODS[b[0]].base - Eco.GOODS[a[0]].base)) {
          let k;
          if (Eco.isCargo(item)) {
            k = Math.min(n, room);
            if (k <= 0) continue;
            h.items[item] = (h.items[item] || 0) + k; room -= k;
          } else {
            // Kugeln ersetzen nur, was seit dem Auslaufen verschossen wurde
            const a = AMMO_OF[item];
            k = s.ammoStock && a ? Math.min(n, Math.max(0, (s.ammoFull?.[a] ?? 0) - s.ammoStock[a])) : 0;
            if (k <= 0) continue;
            s.ammoStock[a] += k;
          }
          c.items[item] -= k; got[item] = k;
          if (!c.items[item]) delete c.items[item];
        }
        if (total(got)) {
          const player = s.kind === 'player' ? playerOf(s.id) : null;
          events.push({ type: 'loot', ship: s.id, x: c.x, y: c.y, items: got, ...(player != null ? { player } : {}) }); updateLoad(s);
          // Was niemand braucht, soll nicht als leere Kiste locken
          if (!Object.keys(c.items).some(Eco.isCargo)) c.items = {};
        }
        if (!total(c.items)) break;
      }
      if (total(c.items)) keep.push(c);
    }
    state.crates = keep;
  }

  /** Besiegte Schiffe: Beute, Sieg für den Schützen, Kopfgeld, Rückmeldung */
  function handleDefeats(list) {
    for (const e of list) {
      if (e.type !== 'struck' && e.type !== 'sunk' && e.type !== 'captured') continue;
      const s = Sim.getShip(state, e.ship);
      if (!s || s.defeatedAt != null) continue;
      s.defeatedAt = state.time;
      // Ladung: geentert geht sie ganz auf die Prise über, sonst schwimmt ein Teil als Kiste, der Rest ist verloren
      const h = holds.get(s.id), taken = e.type === 'captured' ? h.items : null;
      if (h && !taken) {
        if (s.kind === 'pirate') spillPirate(s, h, e.type);
        else {
          const share = W.lootShare[e.type], drop = {};
          for (const [item, n] of Object.entries(h.items)) drop[item] = Math.floor(n * share);
          addCrate(s.x, s.y, drop);
        }
        h.items = {};
        updateLoad(s);
      }
      // Sieg zählt für den letzten Treffer
      if (s.lastHitBy && state.time - s.lastHitAt < W.killCredit) {
        const bounty = s.kind === 'pirate' ? s.bounty ?? W.bounty.pirate : 0, helper = fleetCtl?.get(s.lastHitBy);
        for (const [playerId, c] of captains) {
          // Was die eigenen Kriegskapitäne besiegen, zählt für den Spieler, solange er auf See ist
          if (!c.voyage || (c.shipId !== s.lastHitBy && !(helper && fleetCtl.isOwn(s.lastHitBy, playerId)))) continue;
          c.voyage.wins++;
          c.voyage.gold += bounty;
          events.push({ type: 'victory', ship: c.shipId, x: s.x, y: s.y, victim: s.name, bounty, player: playerId, ...(s.kind === 'pirate' ? { tier: s.tier ?? 1 } : {}) });
        }
        if (helper) fleetCtl.won(s.lastHitBy, { name: s.name, bounty });
      }
      fleetCtl?.defeated(s.id);
      convoyCtl.defeated(s.id);
      boarding.defeated(s.id);
      if (s.kind === 'trader' || s.kind === 'pirate') { npcCtl?.defeated(s.id); captainCtl?.defeated(s.id); }
      if (s.kind === 'navy') empireCtl?.defeated(s.id);
      if (taken) { boarding.takePrize(e.by, s, taken); handOver(s); }
    }
  }

  /** Geentertes Schiff verschwindet, an seiner Stelle segelt jetzt die Prise. Sein Kapitän kehrt sofort in den Hafen zurück. */
  function handOver(s) {
    const playerId = playerOf(s.id), c = captains.get(playerId);
    if (c) finishVoyage(playerId, c, s, c.voyage.origin, 'niederlage');
    else if (s.abandon) abandonedLost(s);
    removeShip(s.id);
  }
  function abandonedLost(s) {
    const { playerId, voyage } = s.abandon;
    s.abandon.reported = true;
    sites.forget(ownerKey(playerId, voyage));
    onVoyageEnd?.({ playerId, voyage, ship: s, port: voyage.origin, outcome: 'niederlage', cargo: {} });
  }

  /** Schutzzonen, Einlaufen, verlassene und gesunkene Schiffe */
  function housekeeping() {
    for (const s of [...state.ships]) {
      if (s.alive) {
        const zone = safeZoneAt(map, s.x, s.y);
        s.protected = !!zone && s.kind !== 'pirate' && (s.kind === 'trader' || state.time - s.lastFiredAt > W.combatMemory);
      } else s.protected = false;

      // Verlassene Schiffe (Spieler im Kampf gegangen): nach der Frist zurück in den Hafen
      if (s.abandon && s.alive && state.time - s.abandon.at > W.logoutGrace) {
        const voyage = s.abandon.voyage, cargo = { ...(holds.get(s.id)?.items ?? {}) };
        removeShip(s.id);
        onVoyageEnd?.({ playerId: s.abandon.playerId, voyage, ship: s, port: voyage.origin, outcome: 'flucht', cargo });
        continue;
      }
      if (s.abandon && !s.alive && !s.abandon.reported && s.defeatedAt != null) {
        abandonedLost(s);
      }
      if (!s.alive && s.defeatedAt != null && state.time - s.defeatedAt > W.removeDead) removeShip(s.id);
    }
    for (const [playerId, c] of captains) {
      if (!c.shipId) continue;
      const s = Sim.getShip(state, c.shipId);
      if (!s) { c.shipId = null; continue; }
      if (s.alive) {
        // In eine Hafeneinfahrt gesegelt: einlaufen
        for (const isl of map.islands) {
          if (c.auto && c.auto.port !== isl.id) continue;        // der Autopilot fährt an fremden Häfen vorbei
          if (dist(s, isl.port) < DOCK_RADIUS) { finishVoyage(playerId, c, s, isl.id, 'angelegt'); break; }
        }
      } else if (s.defeatedAt != null && state.time - s.defeatedAt > W.defeatReport) {
        finishVoyage(playerId, c, s, c.voyage.origin, 'niederlage');
      }
    }
    for (let i = dangerZones.length - 1; i >= 0; i--) if (dangerZones[i].until < state.time) dangerZones.splice(i, 1);
  }

  /** Notmast: Beginnt die Takelage-Reparatur bei gebrochenem Mast, kommen die Planken aus dem Laderaum */
  function takePlanks(list) {
    for (const e of list) {
      const s = e.type === 'repairStart' && e.kind === 'rig' ? Sim.getShip(state, e.ship) : null;
      if (!s || s.masts.every(m => m.up)) continue;
      const h = holds.get(s.id);
      if ((h?.items.planken ?? 0) < JURY_RIG.planks) { list.push({ type: 'noPlanks', ship: s.id, x: s.x, y: s.y }); continue; }
      h.items.planken -= JURY_RIG.planks;
      s.juryRig = true;
      updateLoad(s);
    }
  }

  /** Wetter zieht weiter und setzt den Schiffen zu */
  function runWeather(list) {
    if (!state.weather) return;
    for (const c of updateWeather(state, map, random)) list.push({ type: 'weather', kind: c.type, id: c.id });
    if (!state.weather.cells.length) return;
    for (const s of state.ships) {
      if (!s.alive) continue;
      stormDamage(state, s, map, TICK, random, list);
      Sim.checkDefeat(s, list);
      if (!s.alive) s.cause = 'Im Sturm gesunken';
    }
  }

  /** Ein Simulationstakt. Rückgabe: true, wenn ein Snapshot fällig ist */
  function tick() {
    const extra = [];
    const commands = { ...npcCtl?.think(TICK, extra), ...empireCtl?.think(TICK), ...captainCtl?.think(TICK, extra), ...fleetCtl?.think(TICK, extra), ...convoyCtl.think(TICK, extra) };
    for (const [, c] of captains) {
      if (!c.shipId) continue;
      const inp = c.input;
      commands[c.shipId] = { ...inp };
      const s = c.auto && Sim.getShip(state, c.shipId);
      if (s && !s.alive) stopAuto(c, null);
      else if (s) {
        const { cmd, done, dodge } = steer(c.auto, map, state, s, TICK);
        if (dodge) c.pending.push({ type: 'autopilot', ship: s.id, reason: 'ausweichen', port: dodge });
        Object.assign(commands[c.shipId], cmd);
        if (done) stopAuto(c, done);
      }
      inp.sailSet = inp.fire = inp.ammo = inp.repair = inp.ability = null;
    }
    // Wer nicht von Hand gesteuert wird, passt die Segel dem Wetter an
    const byHand = new Set([...captains.values()].filter(c => !c.auto).map(c => c.shipId));
    if (state.weather?.cells.length) for (const s of state.ships) {
      const cmd = commands[s.id];
      if (cmd && !byHand.has(s.id)) cmd.sailSet = prudentSail(state, s, map, cmd.sailSet);
    }
    // Und fährt niemandem in die Seite. Zehnmal in der Sekunde schauen genügt
    if (tickCount % 6 === 0) {
      evading.clear();
      const others = state.ships.filter(s => !byHand.has(s.id));      // vor Spielern weicht niemand aus, sonst käme keiner längsseits
      for (const s of state.ships) {
        const rudder = s.alive && commands[s.id] && !byHand.has(s.id) ? giveWay(map, s, others) : null;
        if (rudder) evading.set(s.id, rudder);
      }
    }
    for (const [id, rudder] of evading) if (commands[id]) commands[id].rudder = rudder;
    boarding.think(TICK, commands, extra);
    const all = extra.concat(Sim.step(state, commands, TICK));
    takePlanks(all);
    if (discoveries) {
      const crews = [];
      for (const [playerId, c] of captains) { const s = c.shipId && Sim.getShip(state, c.shipId); if (s) crews.push({ key: ownerKey(playerId, c.voyage), ship: s, places: c.voyage.places }); }
      sites.update(TICK, crews, all);
    }
    runWeather(all);
    handleDefeats(all);
    events.push(...all);
    tickCount++;
    if (tickCount % 10 === 0) collectCrates();
    if (tickCount % 6 === 0) housekeeping();
    if (tickCount % 60 === 0) pourRum();
    if (tickCount % 60 === 0) { Eco.stepEconomy(eco, economySpeed / 60, captains.size); empireCtl?.update(); }
    if (tickCount % SNAPSHOT_EVERY === 0) { distributeEvents(); return true; }
    return false;
  }

  // ------------------------------------------------------------ Interessengebiete

  /** Mittelpunkt der Sicht: eigenes Schiff oder der Hafen, in dem man liegt */
  function focusOf(c) {
    const s = c.shipId && Sim.getShip(state, c.shipId);
    if (s) return { x: s.x, y: s.y };
    if (c.focus) return c.focus;
    return islandById('port_royal').port;
  }

  /** Ereignisse seit dem letzten Snapshot an die Kapitäne verteilen, die sie sehen */
  function distributeEvents() {
    if (!events.length) return;
    onEvents?.(events);
    const pos = new Map(state.ships.map(s => [s.id, s]));
    for (const [, c] of captains) {
      const f = focusOf(c), r = W.near + 400;
      for (const e of events) {
        const mine = c.shipId && (e.ship === c.shipId || e.by === c.shipId);
        const p = e.x != null ? e : pos.get(e.ship);
        if (mine || (p && Math.abs(p.x - f.x) < r && Math.abs(p.y - f.y) < r && dist(p, f) < r)) c.pending.push(e);
      }
      if (c.pending.length > 400) c.pending.splice(0, c.pending.length - 400);
    }
    events = [];
  }

  /** Schiff für den Snapshot: ohne KI-Gedächtnis und interne Felder */
  const fullShip = s => ({ ...s, ai: null, abandon: undefined, prize: undefined });
  const lightShip = s => ({
    id: s.id, team: s.team, kind: s.kind, role: s.role, realm: s.realm, name: s.name, x: Math.round(s.x), y: Math.round(s.y),
    heading: +s.heading.toFixed(3), speed: +s.speed.toFixed(2), sail: s.sail, alive: s.alive, struck: s.struck,
    sinkT: s.sinkT, hull: s.hull, size: s.size, tier: s.tier, bounty: s.bounty, captain: s.captain, far: true,
  });

  /** Dieselbe Ansicht für alle, die das Schiff in diesem Takt sehen: So packt sie der Server nur einmal (src/net/snapshot.js) */
  let views = { tick: -1 };
  function viewOf(s, near) {
    if (views.tick !== tickCount) views = { tick: tickCount, near: new Map(), far: new Map() };
    const list = near ? views.near : views.far;
    let v = list.get(s.id);
    if (!v) list.set(s.id, v = near ? fullShip(s) : lightShip(s));
    return v;
  }

  /** Braucht dieser Kapitän gerade den schnellen Takt (anderes Schiff in der Nähe)? */
  function busy(playerId) {
    const c = captains.get(playerId);
    if (!c) return false;
    const f = focusOf(c);
    return state.ships.some(s => s.id !== c.shipId && dist(s, f) < W.near);
  }

  /**
   * Snapshot für einen Spieler (Interessengebiet). Leert seine Ereignisse.
   * { you, focus, hold, auto: { port, path, alarm } | null, state: { time, wind, ..., ships, balls, crates }, events }
   */
  function snapshotFor(playerId) {
    const c = captains.get(playerId);
    if (!c) return null;
    const f = focusOf(c);
    const ships = [];
    for (const s of state.ships) {
      const d = dist(s, f);
      if (d >= W.far && s.id !== c.shipId) continue;
      let seen = viewOf(s, s.id === c.shipId || d < W.near);
      if (fleetCtl?.isOwn(s.id, playerId) || convoyCtl.isOwn(s.id, playerId) || boarding.isOwn(s.id, playerId)) seen = { ...seen, mine: true };      // gehört zur eigenen Flotte
      ships.push(seen);
    }
    const near = o => Math.abs(o.x - f.x) < W.near && Math.abs(o.y - f.y) < W.near;
    const snap = {
      tick: tickCount,
      you: c.shipId,
      focus: { x: Math.round(f.x), y: Math.round(f.y) },
      hold: c.shipId ? holds.get(c.shipId) : null,
      auto: c.auto && { port: c.auto.port, path: c.auto.path, alarm: c.auto.alarm, mate: c.auto.mate },
      troops: boarding.view(playerId),
      state: {
        version: state.version, time: state.time, rng: state.rng, wind: state.wind, weather: state.weather,
        map: state.map, openWorld: true, nextBallId: state.nextBallId,
        result: null, winner: null, resultTime: 0,
        ships, balls: state.balls.filter(near),
        crates: state.crates.filter(o => dist(o, f) < W.far).map(o => ({ id: o.id, x: Math.round(o.x), y: Math.round(o.y), n: total(o.items) })),
        sites: sites.seenFrom(f, ownerKey(playerId, c.voyage), c.voyage?.places),
        fort: nests?.fortView() ?? null,
        nests: nests?.seenBy(c.voyage && army ? army.raidOf(c.voyage.captain) : null) ?? [],
      },
      events: c.pending,
    };
    c.pending = [];
    return snap;
  }

  /**
   * Alles auf einen Blick für den Beobachter-Modus: alle Schiffe vollständig,
   * alle Kugeln und Kisten, jeder Laderaum und wer welches Schiff steuert.
   */
  function overview() {
    return {
      tick: tickCount,
      state: {
        version: state.version, time: state.time, rng: state.rng, wind: state.wind, weather: state.weather,
        map: state.map, openWorld: true, nextBallId: state.nextBallId,
        result: null, winner: null, resultTime: 0,
        ships: state.ships.map(fullShip), balls: state.balls,
        crates: state.crates.map(o => ({ id: o.id, x: Math.round(o.x), y: Math.round(o.y), n: total(o.items), items: { ...o.items } })),
        sites: sites.all(), nests: nests?.all() ?? [], fort: nests?.fortView() ?? null,
      },
      holds: Object.fromEntries([...holds].map(([id, h]) => [id, { items: { ...h.items }, cap: h.cap }])),
      captains: [...captains].filter(([, c]) => c.shipId).map(([playerId, c]) => ({
        playerId, shipId: c.shipId, label: c.label, name: c.voyage?.name ?? null, origin: c.voyage?.origin ?? null,
        wins: c.voyage?.wins ?? 0, gold: c.voyage?.gold ?? 0,
      })),
    };
  }

  /** Spieler liegt in diesem Hafen (für den Bildausschnitt hinter dem Hafenfenster) */
  function setFocusPort(playerId, portId) {
    const c = captains.get(playerId), isl = islandById(portId);
    if (c && isl) c.focus = { x: isl.port.x, y: isl.port.y };
  }

  return {
    join, leave, input, autopilot, tick, launch, setLabel, snapshotFor, busy, setFocusPort, overview,
    holdOf: playerId => { const c = captains.get(playerId); return c?.shipId ? holds.get(c.shipId) : null; },
    shipOf: playerId => captains.get(playerId)?.shipId ?? null,
    atSea: playerId => !!captains.get(playerId)?.shipId,
    /** Fahrt sofort beenden (z. B. Gast meldet sich an): Schiff verschwindet ohne Folgen */
    dropShip(playerId) {
      const c = captains.get(playerId);
      if (c?.shipId) removeShip(c.shipId);
      if (c) { c.auto = null; c.shipId = null; c.voyage = null; }
    },
    npcs: npcCtl,
    empire: empireCtl,
    captains: captainCtl,
    fleet: fleetCtl,
    convoys: convoyCtl,
    discoveries: sites,
    nests, boarding,
    /** Truppen: Entern, Landen oder Abholen, was gerade möglich ist. Rückgabe: Hat es geklappt? */
    troops(playerId) {
      const c = captains.get(playerId);
      if (c?.auto && boarding.actionOf(playerId)?.ready) stopAuto(c, 'hand');
      return boarding.order(playerId, events);
    },
    /** Liegt ein Schiff dieses Kapitäns (eigenes oder aus der Flotte) nah genug, um eine Landung zu sichern? */
    guarding(captain, p, r = NESTS.guard.radius) {
      const near = id => { const s = id && Sim.getShip(state, id); return !!s?.alive && dist(s, p) < r; };
      return [...captains.values()].some(c => c.voyage?.captain === captain && near(c.shipId)) || [...(fleetCtl?.units.values() ?? [])].some(u => u.owner === captain && near(u.shipId));
    },
    /** Fahrt des Spielers: { origin, auto, seconds } oder null */
    voyageOf(playerId) { const c = captains.get(playerId); return c?.voyage ? { origin: c.voyage.origin, auto: !!c.auto, seconds: state.time - c.voyage.since } : null; },
    holds, dangerZones, lanes: npcCtx.lanes,
    get state() { return state; },
    get economy() { return eco; },
    get players() { return captains.size; },
  };
}
