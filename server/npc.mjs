// =====================================================================
// NPC-SCHIFFE der offenen Welt: Händler und Piraten.
//
// Händler handeln wirklich: Sie kaufen im Hafen Ware aus dem echten
// Lager, segeln sie zu dem Hafen mit dem besten Gewinn und verkaufen sie
// dort. Ohne sie (oder Spieler) kommt nichts von A nach B.
//
// Im Kampf (siehe docs/konzept.md):
//  1. Ausweichen: Piraten und Angreifer früh erkennen und abdrehen.
//     Wo kürzlich überfallen wurde, meiden sie die Route eine Weile.
//  2. Flucht: alle Segel, Richtung nächste Schutzzone. Geschossen wird
//     nur zur Abwehr, kleine Händler mit Kettenkugeln auf die Segel.
//     In Not wird Ladung über Bord geworfen (schwimmt als Kiste).
//  3. Aufgeben: Ab einem gewissen Schaden streichen sie die Flagge.
//     Ein Teil der Ladung bleibt als Beute zurück.
//  4. Unterschiede: kleine Schoner fliehen sofort, große
//     Ostindienfahrer wehren sich, wenn der Gegner nah ist.
//
// Piraten gibt es in vier Stufen (PIRATE_TYPES), von der Schaluppe bis zur
// schweren Fregatte. Die kleinen kreuzen in der Kartenmitte, die starken nur
// am Kartenrand hinter den Inseln. Sie jagen alles außerhalb der Schutzzonen und sammeln danach die
// Beute ein. Je höher die Stufe, desto mehr Kopfgeld und Ware an Bord.
//
// Das Modul rechnet nur Kommandos aus (gleiches Format wie Spieler) und
// meldet Ereignisse. Schiffe anlegen, entfernen und Kisten verwaltet die
// Welt (world.mjs) über das übergebene `ctx`.
// =====================================================================

import * as Sim from '../src/sim/index.js';
import { islandById, isLand, safeZoneAt, nearestPort, DOCK_RADIUS, SAFE_RADIUS } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { sellTotal } from '../src/port/rules.js';
import { sailTo, courseTo, helm, fleeCourse, rayClear, bearingTo } from '../src/world/nav.js';

/** Händlertypen: Mannschaft, Kanonen je Seite, Laderaum, wann die Flagge gestrichen wird */
export const TRADER_TYPES = {
  klein: { label: 'Schoner', crew: 90, guns: 3, cap: 80, speed: 0.95, strikeHull: 0.5, strikeCrew: 0.5, fights: false },
  gross: { label: 'Ostindienfahrer', crew: 180, guns: 8, cap: 140, speed: 0.88, strikeHull: 0.25, strikeCrew: 0.3, fights: true },
};

/**
 * Piratenstufen. hull: Rumpf aus CONFIG.hulls. speed: Tempo gegenüber der Fregatte.
 * skill: Geschick im Gefecht (0..1, siehe sim/ai.js). bounty: Kopfgeld. loot: Warenwert
 * an Bord zum Grundpreis (als Kiste bleibt davon nur ein Teil, siehe lootShare in world.mjs).
 * rand: kreuzt am Kartenrand statt in der Mitte und verfolgt niemanden nach innen. respawn: Sekunden bis zum nächsten.
 */
export const PIRATE_TYPES = {
  schaluppe: { tier: 1, label: 'Piratenschaluppe', hull: 'schaluppe', cap: 60, speed: 1.25, skill: 0.35, bounty: 50, loot: 120, rand: false, sight: 1500, respawn: 90 },
  brigg: { tier: 2, label: 'Piratenbrigg', hull: 'brigg', cap: 90, speed: 1.25, skill: 0.45, bounty: 110, loot: 300, rand: false, sight: 1500, respawn: 120 },
  fregatte: { tier: 3, label: 'Piratenfregatte', hull: 'fregatte', cap: 120, speed: 1.2, skill: 0.55, bounty: 220, loot: 600, rand: true, sight: 1500, respawn: 180 },
  schwer: { tier: 4, label: 'Schwere Piratenfregatte', hull: 'schwer', cap: 160, speed: 1, skill: 0.7, bounty: 500, loot: 1200, rand: true, sight: 1000, respawn: 300 },
};
/** Ware, die Piraten an Bord haben */
const PIRATE_GOODS = ['rum', 'zigarren', 'tabak', 'zucker', 'tuch', 'kleidung'];

export const NPC_RULES = {
  traders: ['klein', 'klein', 'klein', 'klein', 'klein', 'gross', 'gross', 'gross'],
  pirates: ['schaluppe', 'brigg', 'schaluppe', 'fregatte', 'schwer'],
  dockTime: [20, 40],          // Sekunden im Hafen zwischen zwei Fahrten
  threatRange: 700,            // so weit sehen Händler Piraten
  playerThreat: 450,           // Spieler gelten erst nah und auf Kollisionskurs als Gefahr
  calmAfter: 15,               // Sekunden ohne Gefahr bis zur Weiterfahrt
  dangerMemory: 600,           // Sekunden, die eine Überfallstelle gemieden wird
  dangerRadius: 900,
  jettisonEvery: 25, jettisonShare: 0.3,
  pirateGiveUp: 2200,
  chaseTime: 180,              // Sekunden: so lange jagt ein Pirat, ohne auf 450 heranzukommen
  traderRespawn: 90,
  avgSpeed: 9,                 // grobe Reisegeschwindigkeit für die Routenplanung
  traderSkill: 0.4,            // Geschick im Gefecht (0..1), siehe sim/ai.js
};
const R = NPC_RULES;

const TRADER_NAMES = ['Gute Hoffnung', 'Maria Elena', 'Seestern', 'Fortuna', 'Kaufmann von Lübeck', 'Goldene Gans', 'Santa Clara', 'Nordlicht', 'Wohlstand', 'Delfin'];
const PIRATE_NAMES = ['Schwarze Witwe', 'Blutiger Hai', 'Rache der Anne', 'Totenkopf', 'Seeteufel', 'Kraken'];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const holdTotal = items => Object.values(items).reduce((a, n) => a + n, 0);

/** Abstand eines Punktes zur Strecke a-b */
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/**
 * ctx: Schnittstelle zur Welt
 *   state, map, eco, random()
 *   spawnShip({ id, team, kind, name, x, y, heading, crew, guns }) -> ship
 *   removeShip(id)
 *   hold(shipId) -> { items, cap } (Laderaum)
 *   addCrate(x, y, items)
 *   dangerZones: [{ x, y, until }]
 */
export function createNpcs(ctx, { traders = R.traders, pirates = R.pirates } = {}) {
  const { map, random } = ctx;
  const list = [];
  let serial = 0;

  const pick = arr => arr[Math.floor(random() * arr.length)];

  for (const [i, type] of traders.entries()) {
    const port = map.islands[i % map.islands.length].id;
    list.push({ role: 'trader', type, name: `${TRADER_TYPES[type].label} ${TRADER_NAMES[i % TRADER_NAMES.length]}`,
      state: 'docked', port, dest: null, timer: 2 + i * 4, shipId: null, mem: {} });
  }
  // pirates: Liste der Typen oder nur eine Anzahl (dann die ersten der Standardliste)
  const crew = Array.isArray(pirates) ? pirates : R.pirates.slice(0, pirates);
  for (const [i, type] of crew.entries()) {
    list.push({ role: 'pirate', type, name: `${PIRATE_TYPES[type].label} ${PIRATE_NAMES[i % PIRATE_NAMES.length]}`, state: 'dead', timer: 1 + i * 3, shipId: null, mem: {} });
  }

  const ship = npc => (npc.shipId ? Sim.getShip(ctx.state, npc.shipId) : null);

  // ------------------------------------------------------------ Händler im Hafen

  /** Ganze Ladung im Hafen verkaufen (die Ware kommt im Lager an). Rückgabe: { items, gold } */
  function sellAll(npc, portId) {
    const h = ctx.hold(npc.shipId), items = {};
    let gold = 0;
    if (!h) return { items, gold };
    for (const [item, n] of Object.entries(h.items)) if (n > 0) { gold += Eco.sell(ctx.eco, portId, item, n); items[item] = n; }
    h.items = {};
    return { items, gold: Math.round(gold) };
  }

  /** Ware, die andere Händler gerade zu einem Hafen bringen (damit nicht alle dieselbe Route fahren) */
  function incoming(portId, item) {
    let n = 0;
    for (const o of list) if (o.role === 'trader' && o.shipId && o.dest === portId) n += ctx.hold(o.shipId)?.items[item] ?? 0;
    return n;
  }

  /** Anteile der größtmöglichen Menge, die planRoute durchprobiert */
  const QTY_STEPS = [0.1, 0.2, 0.35, 0.5, 0.75, 1];

  /** Beste Route ab portId: Ziel und Einkaufsliste */
  function planRoute(npc, portId) {
    const eco = ctx.eco, cap = TRADER_TYPES[npc.type].cap;
    const here = islandById(portId).port;
    let best = null;
    for (const isl of map.islands) {
      if (isl.id === portId) continue;
      const travel = dist(here, isl.port) / R.avgSpeed + 30;
      // Kürzlich überfallene Routen meiden
      const danger = ctx.dangerZones.some(z => z.until > ctx.state.time && segDist(z, here, isl.port) < R.dangerRadius);
      // Für jede Ware die Menge mit dem meisten Gewinn suchen. Große Mengen
      // drücken beim Kauf und Verkauf den Preis, oft lohnt sich nur ein Teil.
      const offers = [];
      for (const item in Eco.GOODS) {
        const m = Eco.marketRow(eco, portId, item);
        const spare = Math.floor(m.stock - m.target * 0.5);       // die Insel behält ihren halben Normalbestand
        if (spare < 5) continue;
        const there = Eco.marketRow(eco, isl.id, item);
        there.stock += incoming(isl.id, item);
        const most = Math.min(spare, cap);
        let bestOffer = null;
        for (const f of QTY_STEPS) {
          const qty = Math.max(5, Math.round(most * f));
          if (qty > most) continue;
          const buy = Eco.quoteBuy(eco, portId, item, qty), sell = sellTotal(there, qty);
          if (buy == null || sell - buy <= qty * 0.5) continue;
          if (!bestOffer || sell - buy > bestOffer.profit) bestOffer = { item, qty, profit: sell - buy, per: (sell - buy) / qty };
        }
        if (bestOffer) offers.push(bestOffer);
      }
      offers.sort((a, b) => b.profit - a.profit);
      let room = cap, profit = 0;
      const cargo = [];
      for (const o of offers) {
        if (room <= 0) break;
        const qty = Math.min(o.qty, room);
        cargo.push({ item: o.item, qty });
        profit += o.per * qty; room -= qty;
      }
      const score = profit / travel * (danger ? 0.35 : 1) * (0.8 + 0.4 * random());
      if (!best || score > best.score) best = { dest: isl.id, cargo, score };
    }
    // Lohnt sich nichts, fährt der Händler leer zum nächsten Hafen
    if (!best || best.score <= 0) best = { dest: pick(map.islands.filter(i => i.id !== portId)).id, cargo: [], score: 0 };
    return best;
  }

  function launchTrader(npc, events) {
    const isl = islandById(npc.port), t = TRADER_TYPES[npc.type];
    const route = planRoute(npc, npc.port);
    const sp = pick(isl.spawns);
    const s = ctx.spawnShip({ id: `h${++serial}`, team: 'haendler', kind: 'trader', name: npc.name,
      x: sp.x, y: sp.y, heading: sp.heading, crew: t.crew, guns: t.guns, cap: t.cap, speedMul: t.speed });
    npc.shipId = s.id;
    const h = ctx.hold(s.id);
    const items = {};
    let gold = 0;
    for (const c of route.cargo) {
      gold += Eco.buy(ctx.eco, npc.port, c.item, c.qty);
      h.items[c.item] = (h.items[c.item] || 0) + c.qty;
      items[c.item] = (items[c.item] || 0) + c.qty;
    }
    events?.push({ type: 'npcBought', ship: s.id, port: npc.port, dest: route.dest, items, gold: Math.round(gold), x: s.x, y: s.y });
    npc.dest = route.dest; npc.state = 'sailing'; npc.mem = {}; npc.threat = null;
    npc.lastJettison = -1e9; npc.lastHitSeen = s.lastHitAt;
  }

  // ------------------------------------------------------------ Händler auf See

  /** Wer bedroht dieses Schiff? Rückgabe: Schiff oder null */
  function findThreat(npc, s) {
    let best = null, bd = Infinity;
    for (const o of ctx.state.ships) {
      if (!o.alive || o.id === s.id || o.team === s.team) continue;
      const d = dist(o, s);
      if (d > R.threatRange * 1.3) continue;
      // Wie schnell kommt das andere Schiff näher?
      const vx = Math.sin(o.heading) * o.speed - Math.sin(s.heading) * s.speed;
      const vy = -Math.cos(o.heading) * o.speed + Math.cos(s.heading) * s.speed;
      const closing = ((s.x - o.x) * vx + (s.y - o.y) * vy) / (d || 1);
      let hostile = false;
      if (s.lastHitBy === o.id && ctx.state.time - s.lastHitAt < 60) hostile = true;
      else if (o.protected) hostile = false;
      else if (o.kind === 'pirate' && o.gunsFitted < s.gunsFitted) hostile = false;      // kleine Piraten wagen sich nicht heran
      else if (o.kind === 'pirate') hostile = d < 450 || (d < R.threatRange && o.hunting === s.id && closing > 0);
      else if (d < R.playerThreat) hostile = closing > 1.5;
      if (hostile && d < bd) { bd = d; best = o; }
    }
    return best;
  }

  function strike(s, events) {
    s.alive = false; s.struck = true; s.sinkT = 0; s.cause = 'Flagge gestrichen'; s.salvo = null;
    events.push({ type: 'struck', ship: s.id, x: s.x, y: s.y, cause: s.cause });
  }

  function jettison(npc, s, events) {
    const h = ctx.hold(s.id), total = holdTotal(h.items);
    if (!total) return;
    const drop = {};
    for (const [item, n] of Object.entries(h.items)) {
      const k = Math.ceil(n * R.jettisonShare);
      if (k > 0) { drop[item] = k; h.items[item] = n - k; }
    }
    const bx = s.x - Math.sin(s.heading) * 45, by = s.y + Math.cos(s.heading) * 45;
    ctx.addCrate(bx, by, drop);
    npc.lastJettison = ctx.state.time;
    events.push({ type: 'jettison', ship: s.id, x: bx, y: by, n: holdTotal(drop) });
  }

  function traderThink(npc, s, dt, events) {
    const t = TRADER_TYPES[npc.type], now = ctx.state.time;
    // Getroffen worden: Stelle für die Routenplanung merken
    if (s.lastHitAt !== npc.lastHitSeen) {
      npc.lastHitSeen = s.lastHitAt;
      ctx.dangerZones.push({ x: s.x, y: s.y, until: now + R.dangerMemory });
    }
    // Aufgeben, bevor das Schiff sinkt
    if (s.structure < s.structureMax * t.strikeHull || s.crew < s.crewMax * t.strikeCrew) { strike(s, events); return null; }

    if ((npc.scanT = (npc.scanT || 0) - dt) <= 0) {
      npc.scanT = 0.5;
      const threat = findThreat(npc, s);
      if (threat) { npc.threat = threat.id; npc.state = 'fleeing'; npc.calm = 0; }
      else if (npc.state === 'fleeing' && (npc.calm += 0.5) >= R.calmAfter) { npc.state = 'sailing'; npc.threat = null; npc.mem = {}; }
    }

    const dest = islandById(npc.dest);
    if (npc.state === 'sailing') {
      if ((npc.mem.courseT = (npc.mem.courseT || 0) - dt) <= 0) {
        npc.mem.courseT = 0.25;
        npc.mem.course = courseTo(map, s, dest.port, ctx.state.wind, npc.mem);
      }
      return { rudder: helm(s, npc.mem.course), sailSet: 1 };
    }

    // Flucht
    const threat = Sim.getShip(ctx.state, npc.threat);
    if (!threat || !threat.alive) { npc.state = 'sailing'; npc.threat = null; return { rudder: 0, sailSet: 1 }; }
    const d = dist(threat, s);
    const refuge = nearestPort(map, s.x, s.y).island.port;
    const toRefuge = bearingTo(s, refuge), toThreat = bearingTo(s, threat);
    const safeWay = Math.abs(Sim.wrap(toRefuge - toThreat)) > 70 * Math.PI / 180 || dist(s, refuge) < d;
    let cmd;
    if (t.fights && d < 230) {
      cmd = Sim.think(ctx.state, s.id, threat.id, dt, { skill: R.traderSkill }) || {};        // in die Enge getrieben: kämpfen
    } else {
      if ((npc.mem.fleeT = (npc.mem.fleeT || 0) - dt) <= 0) {
        npc.mem.fleeT = 0.25;
        npc.mem.flee = safeWay ? courseTo(map, s, refuge, ctx.state.wind, npc.mem) : fleeCourse(map, s, threat, ctx.state.wind, refuge);
      }
      cmd = { rudder: helm(s, npc.mem.flee), sailSet: 1 };
      // Abwehrfeuer, wenn der Gegner gerade querab liegt
      if (d < 380) {
        const fight = Sim.think(ctx.state, s.id, threat.id, dt, { skill: R.traderSkill });
        if (fight?.fire) { cmd.fire = fight.fire; cmd.aimRange = fight.aimRange; }
        if (!t.fights && s.ammo !== 'chain') cmd.ammo = 'chain';
      }
    }
    // Ladung über Bord: schneller werden, wenn der Jäger aufholt oder es schon kracht
    if (d < 420 && now - npc.lastJettison > R.jettisonEvery && (s.structure < s.structureMax * 0.8 || (d < 300 && threat.speed > s.speed))) {
      jettison(npc, s, events);
    }
    return cmd;
  }

  // ------------------------------------------------------------ Piraten

  /** Zufälliger Punkt im Revier: Mitte oder Kartenrand. near: am Rand nur ein Stück weiter um die Inseln herum */
  function roamPoint(t, near = null) {
    if (!t.rand) {
      const pw = map.pirateWaters, a = random() * Math.PI * 2, r = random() * pw.r;
      return { x: pw.x + Math.sin(a) * r, y: pw.y - Math.cos(a) * r };
    }
    const ow = map.outerWaters, m = map.margin + 150;
    const a = near ? bearingTo(ow, near) + (random() - 0.5) * 1.6 : random() * Math.PI * 2;
    const r = ow.r + 150 + random() * 1600;
    return { x: Math.max(m, Math.min(map.w - m, ow.x + Math.sin(a) * r)), y: Math.max(m, Math.min(map.h - m, ow.y - Math.cos(a) * r)) };
  }
  /** Gehört dieser Ort zum Revier? Starke Piraten bleiben draußen */
  const inTerritory = (t, o) => !t.rand || dist(o, map.outerWaters) > map.outerWaters.r;

  function spawnPirate(npc) {
    const t = PIRATE_TYPES[npc.type];
    let x, y;
    for (let i = 0; i < 40; i++) {
      ({ x, y } = roamPoint(t));
      const nearPlayer = ctx.state.ships.some(o => o.kind === 'player' && Math.hypot(o.x - x, o.y - y) < 900);
      if (!isLand(map, x, y, 200) && !nearPlayer && inTerritory(t, { x, y })) break;
    }
    const s = ctx.spawnShip({ id: `k${++serial}`, team: 'piraten', kind: 'pirate', name: npc.name,
      x, y, heading: random() * Math.PI * 2, hull: t.hull, cap: t.cap, speedMul: t.speed });
    s.tier = t.tier; s.bounty = t.bounty;
    const item = pick(PIRATE_GOODS);
    ctx.hold(s.id).items = { [item]: Math.round(t.loot / Eco.GOODS[item].base) };
    npc.shipId = s.id; npc.state = 'patrol'; npc.target = null; npc.mem = {}; npc.idle = 0;
  }

  /** Ein Ziel ist jagbar, wenn es lebt und außerhalb jeder Schutzzone segelt */
  const huntable = o => o && o.alive && o.kind !== 'pirate' && !o.protected && !safeZoneAt(map, o.x, o.y);

  /** Kleine Piraten legen sich nicht mit Händlern an, die mehr Kanonen haben */
  const tooStrong = (s, o) => o.kind === 'trader' && o.gunsFitted > s.gunsFitted && s.lastHitBy !== o.id;

  function pirateThink(npc, s, dt) {
    const now = ctx.state.time, type = PIRATE_TYPES[npc.type];
    if ((npc.scanT = (npc.scanT || 0) - dt) <= 0) {
      npc.scanT = 0.5;
      const cur = Sim.getShip(ctx.state, npc.target);
      // Jagd abbrechen: Ziel weg, in Sicherheit, zu weit oder seit langem nicht eingeholt
      if (npc.state === 'hunt') {
        if (cur && dist(cur, s) < 450) npc.closeAt = now;
        if (!huntable(cur) || !inTerritory(type, cur) || dist(cur, s) > R.pirateGiveUp || now - npc.closeAt > R.chaseTime) {
          if (cur) npc.ignore = { id: cur.id, until: now + 120 };
          npc.state = 'patrol'; npc.target = null;
        }
      }
      if (npc.state === 'retreat' && now > npc.until) npc.state = 'patrol';
      if (npc.state === 'patrol' || npc.state === 'loot') {
        // Händler sind die liebste Beute
        let best = null, bs = Infinity;
        for (const o of ctx.state.ships) {
          if (!huntable(o) || !inTerritory(type, o) || tooStrong(s, o) || (npc.ignore?.id === o.id && npc.ignore.until > now)) continue;
          const sc = dist(o, s) * (o.kind === 'trader' ? 0.7 : 1);
          if (dist(o, s) < type.sight && sc < bs) { bs = sc; best = o; }
        }
        if (best) { npc.state = 'hunt'; npc.target = best.id; npc.closeAt = now; }
        else {
          const crate = ctx.state.crates.filter(c => dist(c, s) < 1500 && !safeZoneAt(map, c.x, c.y) && inTerritory(type, c))
            .sort((a, b) => dist(a, s) - dist(b, s))[0];
          npc.state = crate ? 'loot' : 'patrol';
          npc.crate = crate?.id ?? null;
        }
      }
      if (npc.state === 'hunt' && s.structure < s.structureMax * 0.3) { npc.state = 'retreat'; npc.until = now + 40; }
    }

    // Das Ziel kann zwischen zwei Umschauen verschwinden (eingelaufen, Verbindung getrennt)
    if (npc.state === 'hunt' && !Sim.getShip(ctx.state, npc.target)) { npc.state = 'patrol'; npc.target = null; }
    s.hunting = npc.state === 'hunt' ? npc.target : null;
    if (npc.state === 'hunt') {
      const target = Sim.getShip(ctx.state, npc.target);
      npc.idle = 0;
      const d = dist(target, s);
      let cmd;
      // Erst aufholen, dann (mit etwas Spielraum, damit es nicht hin und her springt) kämpfen
      npc.engaged = d < 380 || (npc.engaged && d < 650);
      if (!npc.engaged) {
        // Aufholen: mit vollen Segeln auf einen Punkt vor dem Ziel zuhalten
        const lead = Math.min(40, d / 12);
        const aim = { x: target.x + Math.sin(target.heading) * target.speed * lead, y: target.y - Math.cos(target.heading) * target.speed * lead };
        cmd = sailTo(map, s, aim, ctx.state.wind, npc.mem);
      } else {
        cmd = Sim.think(ctx.state, s.id, target.id, dt, { skill: type.skill }) || { rudder: 0 };
        // Liegt das Ziel gerade querab, sofort die Breitseite (Piraten zögern nicht)
        const rel = Sim.wrap(bearingTo(s, target) - s.heading);
        for (const side of ['port', 'starboard']) {
          const sg = side === 'starboard' ? 1 : -1;
          const reach = Sim.CONFIG.ship.maxRange * Sim.CONFIG.ammo[s.loaded[side]].range * 0.9;
          if (!cmd.fire && s.reload[side] === 0 && d < reach && Math.abs(Sim.wrap(rel - sg * Math.PI / 2)) < 0.22) {
            cmd.fire = side; cmd.aimRange = d;
          }
        }
      }
      // Nicht auf Inseln auflaufen und nicht in Schutzzonen hineinjagen
      const ahead = { x: s.x + Math.sin(s.heading) * 250, y: s.y - Math.cos(s.heading) * 250 };
      if (!rayClear(map, s.x, s.y, s.heading, 260) || nearestPort(map, ahead.x, ahead.y).dist < SAFE_RADIUS + 60) {
        cmd.rudder = helm(s, courseTo(map, s, map.center, ctx.state.wind, npc.mem));
      }
      return cmd;
    }
    npc.idle += dt;
    // Außerhalb des Kampfes flickt die Mannschaft langsam
    if (npc.idle > 30 && now - s.lastHitAt > 60) heal(s, dt);
    if (npc.state === 'retreat') {
      const t = Sim.getShip(ctx.state, npc.target);
      return { rudder: helm(s, t ? fleeCourse(map, s, t, ctx.state.wind) : s.heading), sailSet: 1, repair: 'hull' };
    }
    if (npc.state === 'loot') {
      const c = ctx.state.crates.find(x => x.id === npc.crate);
      if (c) return sailTo(map, s, c, ctx.state.wind, npc.mem, { arrive: 200 });
      npc.state = 'patrol';
    }
    // Patrouille: zufällige Punkte im eigenen Revier abfahren
    if (!npc.wp || dist(npc.wp, s) < 220) {
      for (let i = 0; i < 20; i++) {
        npc.wp = roamPoint(type, s);
        if (!isLand(map, npc.wp.x, npc.wp.y, 250) && inTerritory(type, npc.wp)) break;
      }
    }
    const cmd = sailTo(map, s, npc.wp, ctx.state.wind, npc.mem);
    cmd.sailSet = 0.5;
    return cmd;
  }

  function heal(s, dt) {
    const k = 0.004 * dt;
    s.structure = Math.min(s.structureMax, s.structure + s.structureMax * k);
    for (const z in s.armor) s.armor[z].hp = Math.min(s.armor[z].max, s.armor[z].hp + s.armor[z].max * k);
    for (const m of s.masts) if (m.up) { m.sail = Math.min(m.sailMax, m.sail + m.sailMax * k); m.hp = Math.min(m.max, m.hp + m.max * k); }
    s.crew = Math.min(s.crewMax, s.crew + 0.3 * dt);
    s.leaks = 0;
    Sim.updateAggregates(s);
  }

  // ------------------------------------------------------------ Takt

  /** Kommandos aller NPC-Schiffe für diesen Takt. Neue Ereignisse landen in `events`. */
  function think(dt, events) {
    const commands = {};
    for (const npc of list) {
      if (npc.state === 'docked' || npc.state === 'dead') {
        if ((npc.timer -= dt) > 0) continue;
        if (npc.role === 'trader') launchTrader(npc, events); else spawnPirate(npc);
        continue;
      }
      const s = ship(npc);
      if (!s || !s.alive) continue;
      if (npc.role === 'trader') {
        // Angekommen: einlaufen, Ware verkaufen, eine Weile liegen
        // Auf der Flucht reicht jeder Hafen
        const harbour = npc.state === 'fleeing' ? nearestPort(map, s.x, s.y).island : islandById(npc.dest);
        if (dist(s, harbour.port) < DOCK_RADIUS) {
          const sold = sellAll(npc, harbour.id);
          events.push({ type: 'npcDocked', ship: s.id, port: harbour.id, x: s.x, y: s.y, items: sold.items, gold: sold.gold });
          ctx.removeShip(s.id);
          npc.shipId = null; npc.port = harbour.id; npc.state = 'docked';
          npc.timer = R.dockTime[0] + random() * (R.dockTime[1] - R.dockTime[0]);
          continue;
        }
        const cmd = traderThink(npc, s, dt, events);
        if (cmd) commands[s.id] = cmd;
      } else {
        commands[s.id] = pirateThink(npc, s, dt);
      }
    }
    return commands;
  }

  /** Schiff eines NPCs wurde besiegt: nach einer Weile kommt ein neues */
  function defeated(shipId) {
    const npc = list.find(n => n.shipId === shipId);
    if (!npc) return;
    npc.shipId = null;
    if (npc.role === 'trader') {
      npc.state = 'docked'; npc.port = pick(map.islands).id; npc.timer = R.traderRespawn;
    } else {
      npc.state = 'dead'; npc.timer = PIRATE_TYPES[npc.type].respawn;
    }
  }

  return {
    list, think, defeated,
    /** Kurzer Überblick für Tests und Logs */
    describe: () => list.map(n => ({ name: n.name, role: n.role, type: n.type ?? null, state: n.state, port: n.port, dest: n.dest, ship: n.shipId, threat: n.threat ?? null, target: n.target ?? null })),
  };
}
