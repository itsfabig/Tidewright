// =====================================================================
// FREIE KAPITÄNE in der Welt: Sie besitzen ein eigenes Schiff, liegen in
// den Häfen und warten in der Taverne auf Aufträge.
//
//  * Vor jeder Fahrt kaufen sie Proviant (notfalls Getreide und Fisch) und fehlende Kugeln aus dem echten
//    Lager des Hafens. Ohne Proviant laufen sie nicht aus.
//  * Auf See segeln sie wie die Händler (merchant.mjs), nur je nach
//    Segelkunst besser oder schlechter. Piraten können sie überfallen.
//  * Schäden bleiben. Im Hafen flicken sie nach und nach mit Planken und
//    Segeltuch vom Markt.
//  * Ohne Auftrag ziehen sie irgendwann in einen anderen Hafen weiter.
//
// Wer sie wofür bezahlt, weiß dieses Modul nicht: Das steht in charters.mjs.
// Zahlen und Preisformel: src/config/kapitaene.js.
// =====================================================================

import * as Sim from '../src/sim/index.js';
import { MAP, islandById, nearestPort, DOCK_RADIUS } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { courseSeconds } from '../src/world/course.js';
import { portRoute, seaMiles, sailTrim } from '../src/world/nav.js';
import { SHIP_TYPES } from '../src/config/schiffe.js';
import { repairMaterial } from '../src/port/rules.js';
import { CAPTAIN_RULES, CAPTAIN_NAMES, CAPTAIN_SHIPS, skillShare, wageFor, provisionsFor } from '../src/config/kapitaene.js';
import { createMerchantHelm, pathDist } from './merchant.mjs';
import { NPC_RULES } from './npc.mjs';

const R = CAPTAIN_RULES;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Fahrtzeit in Sekunden zwischen zwei Häfen, geschätzt für ein volles Schiff. skill: Segelkunst 0..1, speed: Tempo des Schiffs, hull: sein Rumpf, lane: Seeweg (Standard: der kürzeste) */
export function travelSeconds(wind, from, to, skill, speed, hull, lane = portRoute(MAP, from, to)) {
  const { path, length } = lane;
  return Math.max(60, courseSeconds(islandById(from).port, path, wind, speed, 1, skill, hull) * (1 - 400 / length) + 15);
}

/** Proviant und Kugeln vom Markt: { items, gold, missing } (missing: Ware, ohne die ein Kapitän nicht ausläuft) */
export function shoppingList(eco, port, { food, ammo }) {
  const items = {}, stock = eco.ports[port].stock;
  let gold = 0;
  const take = (item, need) => {
    const n = Math.max(0, Math.min(need, Math.floor(stock[item])));
    if (n > 0) { items[item] = n; gold += Eco.quoteBuy(eco, port, item, n); }
    return Math.max(0, need - n);
  };
  // Ist der Proviant knapp, tun es auch Getreide und Fisch
  let hungry = food;
  for (const item of ['proviant', 'getreide', 'fisch']) hungry = take(item, hungry);
  for (const [item, n] of Object.entries(ammo)) take(item, n);
  return { items, gold, missing: hungry > 0 ? 'proviant' : null };
}

/** Verhalten eines Handelsschiffs auf See (merchant.mjs) aus Kampfkraft 1 bis 5 und Segelkunst 0..1 */
export const traitsOf = (fight, seamanship) => ({
  fights: fight >= 3, strikeHull: 0.6 - 0.08 * fight, strikeCrew: 0.6 - 0.08 * fight, combat: Math.min(1, 0.15 + 0.12 * fight),
  seamanship, sight: 0.75 + 0.5 * seamanship,
});

/** Kanonen je Seite: Wer wenig vom Kämpfen hält, hat auch weniger davon */
const gunsOf = p => Math.max(2, Math.round(SHIP_TYPES[p.hull].guns * (0.4 + 0.12 * p.fight)));

/**
 * ctx: wie bei createNpcs, dazu updateLoad(ship).
 * onArrive({ captain, job, port, cargo }), onLost({ captain, job }), onShelter({ captain, job, port }):
 * nur für Fahrten mit Auftrag.
 */
export function createCaptains(ctx, { pool = R.pool, onArrive = () => {}, onLost = () => {}, onShelter = () => {} } = {}) {
  const { map, eco, random, lanes } = ctx;
  const merchant = createMerchantHelm(ctx, NPC_RULES);
  const pick = arr => arr[Math.floor(random() * arr.length)];
  const between = ([a, b]) => a + random() * (b - a);
  const list = [];
  let serial = 0;

  /** Ein freier Name, damit nie zwei gleich heißen */
  const freeName = (names, key) => {
    const free = names.filter(n => !list.some(c => c[key] === n));
    return pick(free.length ? free : names);
  };

  /** Neue Person mit neuem Schiff auf einen Platz der Liste setzen */
  function recruit(c, port) {
    const t = SHIP_TYPES[c.hull];
    return Object.assign(c, {
      name: null, shipName: null, look: Math.floor(random() * 1e6), port, trips: 0,
      guns: gunsOf(c), cap: t.cargoCapacity, crewMax: t.crewMax,
      cond: { hull: 100, rig: 100, crew: t.crewMax }, ammo: { rundkugel: 0, kettenkugel: 0 },
      state: 'port', job: null, dest: null, shipId: null, timer: between(R.idle), care: R.repairEvery,
    }, { name: freeName(CAPTAIN_NAMES, 'name'), shipName: freeName(CAPTAIN_SHIPS, 'shipName') },
    { ammo: { rundkugel: gunsOf(c) * R.roundPerGun, kettenkugel: gunsOf(c) * R.chainPerGun } });
  }
  // Reihum auf die Häfen verteilen, damit überall jemand sitzt
  const start = Math.floor(random() * map.islands.length);
  pool.forEach((p, i) => {
    const c = { id: `f${i + 1}`, ...p };
    recruit(c, map.islands[(start + i * 2) % map.islands.length].id);
    list.push(c);
  });

  const get = id => list.find(c => c.id === id) ?? null;
  const hireable = c => c.state === 'port' && !c.job;
  const fit = c => c.cond.hull >= R.minCondition && c.cond.rig >= R.minCondition;

  // ------------------------------------------------------------ Strecke und Ausrüstung

  /** Überfälle auf der Strecke in letzter Zeit, die er trotz Umweg nicht meiden kann */
  const dangerOn = (c, from, to) => {
    const a = islandById(from).port, { path } = lanes.route(from, to, c.guns);
    return ctx.dangerZones.filter(z => z.until > ctx.state.time && pathDist(z, a, path) < NPC_RULES.dangerRadius).length;
  };

  const travelTime = (c, from, to) => travelSeconds(ctx.state.wind, from, to, skillShare(c.sail), SHIP_TYPES[c.hull].speed, c.hull, lanes.route(from, to, c.guns));

  /** Einkaufsliste vor der Fahrt. legs: Fahrtzeit je Strecke, der Proviant wird für alle zusammen gekauft */
  const outfit = (c, ...legs) => shoppingList(eco, c.port, {
    food: legs.reduce((sum, seconds) => sum + provisionsFor(c.crewMax, seconds), 0),
    ammo: { rundkugel: c.guns * R.roundPerGun - c.ammo.rundkugel, kettenkugel: c.guns * R.chainPerGun - c.ammo.kettenkugel },
  });

  /** Angebot für eine Fahrt: Zeit, Ausrüstung, Gefahr und Preis. round: hin und zurück */
  function quote(c, to, round = false) {
    const legs = round ? [travelTime(c, c.port, to), travelTime(c, to, c.port)] : [travelTime(c, c.port, to)];
    const seconds = legs.reduce((a, s) => a + s, 0), kit = outfit(c, ...legs), danger = dangerOn(c, c.port, to);
    const km = seaMiles(ctx.map, c.port, to) / 1000;
    const wage = Math.round(wageFor(c, km, danger) * (round ? 1 + R.backWage : 1)), price = wage + kit.gold;
    const advance = Math.max(kit.gold, Math.ceil(price * R.advance));
    return { seconds: Math.round(seconds), danger, wage, kit, price, advance, rest: price - advance };
  }

  /** Ausrüstung aus dem Lager des Hafens nehmen. Rückgabe: Funktion, die alles zurücklegt */
  function buyKit(c, kit) {
    const stock = eco.ports[c.port].stock;
    for (const [item, n] of Object.entries(kit.items)) { stock[item] -= n; if (item in c.ammo) c.ammo[item] += n; }
    return () => { for (const [item, n] of Object.entries(kit.items)) { stock[item] += n; if (item in c.ammo) c.ammo[item] -= n; } };
  }

  // ------------------------------------------------------------ Fahrt

  /** Schiff in die Welt setzen. Proviant und Kugeln müssen schon an Bord sein (buyKit). */
  function launch(c, to, cargo = {}, job = null) {
    const sp = pick(islandById(c.port).spawns), s = skillShare(c.sail), t = SHIP_TYPES[c.hull];
    const ship = ctx.spawnShip({
      id: `f${++serial}-${c.id}`, team: 'haendler', kind: 'trader', role: 'frei', name: `${t.name} ${c.shipName} (${c.name})`,
      x: sp.x, y: sp.y, heading: sp.heading, hull: c.hull, guns: c.guns, cap: c.cap, speedMul: t.speed * sailTrim(s),
      loadout: { ...c.cond, ammo: { round: c.ammo.rundkugel, chain: c.ammo.kettenkugel, grape: 0 } },
    });
    ship.captain = c.id;
    ctx.hold(ship.id).items = { ...cargo };
    ctx.updateLoad(ship);
    c.traits = traitsOf(c.fight, s);
    c.avoid = () => lanes.hazards(c.guns);
    c.shipId = ship.id; c.dest = to; c.job = job;
    merchant.start(c, ship);
    return ship;
  }

  function dock(c, ship, port, events) {
    const cargo = { ...ctx.hold(ship.id).items }, cond = Sim.shipCondition(ship);
    c.cond = { hull: cond.hull, rig: cond.rig, crew: cond.crew };
    c.ammo = { rundkugel: cond.ammo?.round ?? 0, kettenkugel: cond.ammo?.chain ?? 0 };
    ctx.removeShip(ship.id);
    const job = c.job, there = port === c.dest;
    c.shipId = null; c.port = port; c.state = 'port'; c.care = R.repairEvery;
    if (job && !there) {                                   // vor Gefahr in einen fremden Hafen geflohen
      c.wait = { to: c.dest, cargo, job };
      c.timer = R.shelter;
      onShelter({ captain: c, job, port });
      return;
    }
    // Aufgefischte Ware, die niemandem gehört, verkauft der Kapitän selbst
    const own = {};
    for (const [item, n] of Object.entries(cargo)) {
      const extra = n - (job?.cargo[item] ?? 0);
      if (extra > 0) { own[item] = extra; cargo[item] = n - extra; if (Eco.GOODS[item]) Eco.sell(eco, port, item, extra); }
    }
    events.push({ type: 'captainDocked', ship: ship.id, name: ship.name, port, x: ship.x, y: ship.y, items: cargo });
    c.job = null; c.dest = null; c.timer = between(R.idle);
    if (!job) return;
    if (!job.back) c.trips++;                              // hin und zurück ist ein Auftrag
    onArrive({ captain: c, job, port, cargo: Object.fromEntries(Object.entries(cargo).filter(([, n]) => n > 0)) });
  }

  /** Schiff besiegt: Der Kapitän ist weg, nach einer Weile kommt jemand Neues */
  function defeated(shipId) {
    const c = list.find(o => o.shipId === shipId);
    if (!c) return;
    const job = c.job;
    if (job) onLost({ captain: { ...c }, job });
    c.state = 'gone'; c.shipId = null; c.job = null; c.timer = R.respawn;
  }

  // ------------------------------------------------------------ Im Hafen

  /** Mit Material vom Markt flicken und die Mannschaft auffüllen */
  function care(c) {
    const stock = eco.ports[c.port].stock;
    for (const [part, item] of [['hull', 'planken'], ['rig', 'segeltuch']]) {
      const pct = Math.min(10, 100 - c.cond[part]), need = repairMaterial(pct, SHIP_TYPES[c.hull].repair);
      if (pct <= 0 || stock[item] < need) continue;
      stock[item] -= need;
      c.cond[part] += pct;
    }
    c.cond.crew = Math.min(c.crewMax, c.cond.crew + Math.ceil(c.crewMax * 0.2));
  }

  /** Ohne Auftrag weiterziehen: dorthin, wo die wenigsten Kapitäne sitzen */
  function moveOn(c) {
    const crowd = id => list.filter(o => o !== c && (o.dest ?? o.port) === id && o.state !== 'gone').length + random() * 0.5;
    const to = map.islands.filter(i => i.id !== c.port).map(i => ({ id: i.id, n: crowd(i.id) })).sort((a, b) => a.n - b.n)[0].id;
    const kit = outfit(c, travelTime(c, c.port, to));
    if (kit.missing || !fit(c)) { c.timer = 60; return; }
    if (merchant.mustWait(c, c.port, c.guns)) { c.timer = NPC_RULES.portWait; return; }
    buyKit(c, kit);
    launch(c, to);
  }

  /** Am Ziel der Hinfahrt: fehlende Kugeln auf eigene Kosten ergänzen. Proviant für die Rückfahrt ist schon an Bord. */
  const restock = c => { buyKit(c, outfit(c)); };

  /** Nach dem Umladen mit neuer Ladung weiter nach `to` */
  function sendOn(c, to, cargo, job) {
    Object.assign(c, { state: 'port', dest: to, job, timer: R.turnaround, wait: { to, cargo: { ...cargo }, job } });
  }

  function inPort(c, dt) {
    if ((c.care -= dt) <= 0) { c.care = R.repairEvery; care(c); }
    if ((c.timer -= dt) > 0 || c.state === 'reserved') return;
    if (!c.wait) { if (!c.job) moveOn(c); return; }
    if (!fit(c)) { c.timer = 15; return; }                 // erst flicken, dann mit der Ladung weiter
    if (merchant.mustWait(c, c.port, c.guns)) { c.timer = NPC_RULES.portWait; return; }
    const { to, cargo, job } = c.wait;
    c.wait = null;
    launch(c, to, cargo, job);
  }

  /** Kommandos aller Kapitäne auf See für diesen Takt */
  function think(dt, events) {
    const commands = {};
    for (const c of list) {
      if (c.state === 'gone') {
        if ((c.timer -= dt) <= 0) recruit(c, pick(map.islands).id);
        continue;
      }
      if (!c.shipId) { inPort(c, dt); continue; }
      const s = Sim.getShip(ctx.state, c.shipId);
      if (!s?.alive) continue;
      const harbour = c.state === 'fleeing' ? nearestPort(map, s.x, s.y).island : islandById(c.dest);
      if (dist(s, harbour.port) < DOCK_RADIUS) { dock(c, s, harbour.id, events); continue; }
      const cmd = merchant.think(c, s, dt, events);
      if (cmd) commands[s.id] = cmd;
    }
    return commands;
  }

  return {
    list, get, hireable, fit, quote, buyKit, restock, launch, sendOn, think, defeated,
    /** Für einen Auftrag vormerken, solange die Datenbank bucht. free() gibt ihn wieder frei. */
    reserve(c) { c.state = 'reserved'; return () => { if (c.state === 'reserved') c.state = 'port'; }; },
    /** Restliche Fahrtzeit in Sekunden, null wenn er gerade nicht segelt */
    remaining(c) {
      const s = c.shipId && Sim.getShip(ctx.state, c.shipId), to = islandById(c.dest ?? c.port);
      if (!s) return null;
      const all = dist(islandById(c.port).port, to.port);
      return all ? Math.round(travelTime(c, c.port, to.id) * Math.min(1.5, dist(s, to.port) / all)) : null;
    },
    /** Was nach einem Neustart nötig ist, um dieselbe Fahrt fortzusetzen */
    snapshot: c => structuredClone({
      id: c.id, hull: c.hull, sail: c.sail, fight: c.fight, name: c.name, shipName: c.shipName, look: c.look, port: c.port,
      trips: c.trips, guns: c.guns, cap: c.cap, crewMax: c.crewMax, cond: c.cond, ammo: c.ammo,
    }),
    /** Fahrt nach einem Neustart fortsetzen: Der Kapitän läuft mit derselben Ladung noch einmal aus */
    resume(snap, to, cargo, job) {
      if (!SHIP_TYPES[snap?.hull] || !islandById(snap.port) || !islandById(to)) return null;
      let c = get(snap.id);
      if (!c || !hireable(c)) { c = { id: `f${list.length + 1}` }; list.push(c); }
      Object.assign(c, structuredClone(snap), { id: c.id, state: 'port', shipId: null, dest: to, job, care: R.repairEvery, timer: R.restart, wait: { to, cargo: { ...cargo }, job } });
      return c;
    },
    describe: () => list.map(c => ({ name: `${c.name} (freier Kapitän)`, role: 'trader', state: c.state, port: c.port, dest: c.dest, ship: c.shipId, threat: c.threat ?? null, target: null })),
  };
}
