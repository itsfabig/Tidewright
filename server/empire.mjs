// =====================================================================
// DIE REICHE: Bauherren der Handelsschiffe (npc.mjs) und ihrer Kriegsflotten.
//
//  * Werften: Für jedes verlorene Schiff legt sein Reich in einem eigenen Hafen ein
//    neues auf Kiel. Das Material kommt aus dem echten Lager der Insel. Was
//    dort fehlt, bringen Händler, oder Spieler liefern es direkt an die
//    Baustelle und bekommen dafür mehr als am Markt.
//  * Kriegsschiffe fahren zwischen den Häfen ihres Reichs und jagen Piraten. Auf Spieler
//    schießen sie nur zurück. Die Gewässer der starken Piraten meiden
//    sie. Beschädigt laufen sie ein und werden mit
//    Planken und Segeltuch vom Markt geflickt.
//
// Der Stand (Baustellen, Warteliste, vorhandene Kriegsschiffe) liegt in
// eco.empire und wird mit der Inselwirtschaft gespeichert. Welche Händler
// gerade fehlen, ergibt sich aus Baustellen und Warteliste.
// Die Zahlen stehen in src/config/reich.js.
// =====================================================================

import * as Sim from '../src/sim/index.js';
import { islandById, isBlocked, nearestPort, dangerAt, REALMS, DOCK_RADIUS, SAFE_RADIUS } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { courseTo, helm, rayClear, sailTo, nearestHaven } from '../src/world/nav.js';
import { repairMaterial, yardBonus } from '../src/port/rules.js';
import { SHIP_TYPES } from '../src/config/schiffe.js';
import { EMPIRE as R, EMPIRE_SHIPS } from '../src/config/reich.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const count = v => (Number.isInteger(v) && v >= 0 ? v : null);

/** Gespeicherten Stand prüfen. Unbrauchbares fällt weg. slots: { trader, navy } = Anzahl der Schiffe */
export function restoreEmpire(saved, slots) {
  const used = new Set();
  const valid = o => {
    const key = `${o?.kind}:${o?.slot}`;
    if (!o || !Object.hasOwn(slots, o.kind) || count(o.slot) == null || o.slot >= slots[o.kind] || !Object.hasOwn(EMPIRE_SHIPS, o.type) || used.has(key)) return false;
    used.add(key);
    return true;
  };
  const sites = [], ports = new Set();
  for (const s of Array.isArray(saved?.sites) ? saved.sites : []) {
    if (!islandById(s?.port) || ports.has(s.port) || !valid(s)) continue;
    ports.add(s.port);
    // Der Bedarf richtet sich nach der heutigen Konfiguration
    const total = { ...EMPIRE_SHIPS[s.type].material }, left = {};
    for (const [item, n] of Object.entries(total)) left[item] = Math.min(n, count(s.left?.[item]) ?? n);
    sites.push({ kind: s.kind, slot: s.slot, type: s.type, name: String(s.name), port: s.port, total, left, fetch: { ...s.fetch }, since: Number(s.since) || 0, done: Number.isFinite(s.done) ? s.done : null });
  }
  const queue = (Array.isArray(saved?.queue) ? saved.queue : []).filter(valid).map(({ kind, slot, type, name }) => ({ kind, slot, type, name: String(name) }));
  return { sites, queue };
}

/**
 * ctx: wie bei createNpcs (npc.mjs). traders: Reich jedes NPC-Händlers, nach Nummer
 * onBuilt(slot, port): Ein Handelsschiff ist fertig und liegt in diesem Hafen
 * onEvent(text, port): für den Beobachter
 */
export function createEmpire(ctx, { onEvent = () => {}, onBuilt = () => {}, traders = [] } = {}) {
  const { eco, map, state, random } = ctx;
  const fresh = !eco.empire;
  const book = eco.empire = restoreEmpire(eco.empire, { trader: traders.length, navy: R.navy.length });
  let hauledAt = eco.time, serial = 0;
  /** Seit dem Serverstart: gebaute Schiffe, verbrauchtes Material, davon von Spielern, Minuten je Bau (für die Simulation) */
  const stats = { lost: {}, built: {}, used: {}, delivered: {}, minutes: [] };
  const add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

  const portName = id => islandById(id).name;
  const labelOf = o => `${EMPIRE_SHIPS[o.type].name} ${o.name}`;
  const realmOf = o => (o.kind === 'navy' ? R.navy[o.slot].realm : traders[o.slot]);
  const portsOf = realm => map.islands.filter(i => i.realm === realm);
  const missing = (kind, slot) => [...book.sites, ...book.queue].some(o => o.kind === kind && o.slot === slot);
  const navy = R.navy.map((def, slot) => ({ ...def, slot, label: labelOf(def), state: 'build', shipId: null, port: null, timer: 0, cond: null, mem: {}, scanT: 0, target: null, wp: null }));
  for (const u of navy) {
    if (missing('navy', u.slot)) continue;
    if (fresh && !u.ready) order({ kind: 'navy', slot: u.slot, type: u.type, name: u.name });
    else station(u, portsOf(u.realm)[u.slot % portsOf(u.realm).length].id);
  }

  // ------------------------------------------------------------ Werften

  function order(o) { book.queue.push(o); add(stats.lost, o.type); }

  /** So viel darf die Werft hier vom Markt nehmen, ohne ihn leer zu räumen */
  const spare = (id, item, reserve) => Math.max(0, Math.floor(eco.ports[id].stock[item] - Eco.targetStock(eco, id, item) * reserve));

  /** Eigener Hafen für den nächsten Bau: Wo liegt am meisten vom nötigen Material? */
  function yardFor(type, realm) {
    const { ports, material } = EMPIRE_SHIPS[type];
    const cover = id => Object.entries(material).reduce((a, [item, n]) => a + Math.min(1, spare(id, item, R.reserve) / n), 0);
    return portsOf(realm).map(i => i.id).filter(id => (!ports || ports.includes(id)) && !book.sites.some(s => s.port === id))
      .map(id => ({ id, score: cover(id) + random() * 0.5 })).sort((a, b) => b.score - a.score)[0]?.id ?? null;
  }

  function startSites() {
    for (const o of [...book.queue]) {
      const realm = realmOf(o);
      if (book.sites.filter(s => realmOf(s) === realm).length >= R.maxSites) continue;
      const port = yardFor(o.type, realm);
      if (!port) continue;
      book.queue.splice(book.queue.indexOf(o), 1);
      const total = { ...EMPIRE_SHIPS[o.type].material };
      book.sites.push({ ...o, port, total, left: { ...total }, fetch: {}, since: eco.time, done: null });
      onEvent(`In ${portName(port)} liegt ein neues Schiff ${REALMS[realm].of} auf Kiel: ${labelOf(o)}`, port);
    }
  }

  /** Material holen: zuerst, was Spieler für die Baustelle abgegeben haben, dann vom Markt */
  function haul(site) {
    const stock = eco.ports[site.port].stock;
    for (const [item, n] of Object.entries(site.fetch)) stock[item] = Math.max(0, stock[item] - n);
    site.fetch = {};
    const reserve = eco.time - site.since > R.patience ? R.reserveLate : R.reserve;
    for (const [item, left] of Object.entries(site.left)) {
      const n = Math.min(left, spare(site.port, item, reserve), Math.ceil(site.total[item] * R.haulShare));
      if (n <= 0) continue;
      stock[item] -= n;
      site.left[item] -= n;
      add(stats.used, item, n);
    }
  }

  function finish(site) {
    add(stats.built, site.type);
    stats.minutes.push(Math.round(eco.time - site.since));
    book.sites.splice(book.sites.indexOf(site), 1);
    onEvent(`In ${portName(site.port)} läuft ein Schiff ${REALMS[realmOf(site)].of} vom Stapel: ${labelOf(site)}`, site.port);
    if (site.kind === 'navy') station(navy[site.slot], site.port);
    else onBuilt(site.slot, site.port);
  }

  /** Jede Sekunde aufrufen */
  function update() {
    startSites();
    const due = eco.time - hauledAt >= R.haulEvery;
    if (due) hauledAt = eco.time;
    for (const site of [...book.sites]) {
      if (site.done == null) {
        if (due) haul(site);
        if (Object.values(site.left).every(n => n <= 0)) site.done = eco.time + EMPIRE_SHIPS[site.type].minutes;
      } else if (eco.time >= site.done) {
        haul(site);                                       // die letzte Lieferung liegt noch am Kai
        finish(site);
      }
    }
  }

  // ------------------------------------------------------------ Lieferungen der Spieler

  const siteFor = (port, item) => book.sites.find(s => s.port === port && s.left[item] > 0) ?? null;

  /**
   * Lieferung an die Baustelle vormerken, vor dem Verkauf aufrufen: Die Ware geht zum Marktpreis
   * durch das Lager der Insel, und die Werft holt sie dort gleich ab. Der Aufschlag ist kleiner als
   * der Abstand zwischen Kauf- und Verkaufspreis. Rückgabe: { n, gold, undo } wie bei orders.mjs.
   */
  function deliver(port, item, qty) {
    const site = siteFor(port, item);
    if (!site || qty <= 0) return { n: 0, gold: 0, undo() {} };
    const n = Math.min(qty, site.left[item]);
    site.left[item] -= n;
    add(site.fetch, item, n);
    add(stats.used, item, n); add(stats.delivered, item, n);
    return {
      n, gold: yardBonus(Eco.marketRow(eco, port, item), n, { left: n, bonus: R.bonus }),
      undo() { site.left[item] += n; site.fetch[item] -= n; site.done = null; add(stats.used, item, -n); add(stats.delivered, item, -n); },
    };
  }

  /** Alle Baustellen für das Hafenfenster */
  const view = () => ({
    bonus: R.bonus, waiting: book.queue.length,
    sites: book.sites.map(s => ({
      port: s.port, kind: s.kind, realm: realmOf(s), ship: labelOf(s), total: s.total, left: s.left,
      minutes: s.done == null ? null : Math.max(0, Math.ceil(s.done - eco.time)),
    })),
  });

  // ------------------------------------------------------------ Kriegsschiffe

  /** Kriegsschiff liegt im Hafen und läuft bald aus */
  function station(u, port, cond = null) {
    Object.assign(u, { state: 'dock', port, cond, shipId: null, target: null, wp: null, mem: {}, timer: cond ? R.dockMinutes * 60 : 20 });
  }

  /** Schäden mit Material vom Markt flicken. Rückgabe: true, wenn nichts mehr fehlt */
  function patch(u) {
    const stock = eco.ports[u.port].stock, per = SHIP_TYPES[u.type].repair;
    for (const [part, item] of [['hull', 'planken'], ['rig', 'segeltuch']]) {
      const need = repairMaterial(100 - u.cond[part], per);
      if (Math.floor(stock[item]) < need) continue;
      stock[item] -= need;
      add(stats.used, item, need);
      u.cond[part] = 100;
    }
    u.cond.crew = SHIP_TYPES[u.type].crewMax;
    return u.cond.hull === 100 && u.cond.rig === 100;
  }

  function launch(u) {
    const t = EMPIRE_SHIPS[u.type], isl = islandById(u.port), sp = isl.spawns[Math.floor(random() * isl.spawns.length)];
    // Im selben Team wie die Händler: Sie halten zusammen und treffen einander nicht
    const s = ctx.spawnShip({ id: `r${++serial}`, team: 'haendler', kind: 'navy', realm: u.realm, name: u.label, x: sp.x, y: sp.y, heading: sp.heading, hull: t.hull, cap: 0, speedMul: t.speed, loadout: u.cond });
    Object.assign(u, { state: 'see', shipId: s.id, cond: null, mem: {}, wp: null, target: null, home: false });
  }

  /** Nächstes Ziel der Streife: vor einem eigenen Hafen oder in den Gewässern der kleinen Piraten */
  function waypoint({ realm }) {
    const waters = map.pirateWaters.filter(w => !w.realm || w.realm === realm), ports = portsOf(realm);
    for (let i = 0; i < 20; i++) {
      const pw = waters[Math.floor(random() * waters.length)], a = random() * Math.PI * 2, r = Math.sqrt(random()) * pw.r;
      const isl = ports[Math.floor(random() * ports.length)], sp = isl.spawns[Math.floor(random() * isl.spawns.length)];
      const p = random() < 0.5 ? { x: pw.x + Math.sin(a) * r, y: pw.y - Math.cos(a) * r } : { x: sp.x, y: sp.y };
      if (!isBlocked(map, p.x, p.y, 150) && !dangerAt(map, p)) return p;
    }
    return ports[0].spawns[1];
  }

  /** Piraten in Sicht und jeder, der gerade auf dieses Schiff geschossen hat */
  function findTarget(u, s) {
    let best = null, bs = Infinity;
    for (const o of state.ships) {
      if (!o.alive || o.team === s.team || o.protected) continue;
      const shooter = s.lastHitBy === o.id && state.time - s.lastHitAt < 60;
      if (o.kind === 'pirate' && dangerAt(map, o)) continue;        // zu den starken Piraten folgt kein Kriegsschiff
      const d = dist(o, s);
      if (!shooter && (o.kind !== 'pirate' || d > R.sight)) continue;
      if (d > R.giveUp) continue;
      const score = d * (shooter ? 0.5 : 1) * (o.id === u.target ? 0.7 : 1);
      if (score < bs) { bs = score; best = o; }
    }
    return best;
  }

  function fight(u, s, target, dt) {
    const t = EMPIRE_SHIPS[u.type], d = dist(target, s);
    u.engaged = d < 380 || (u.engaged && d < 650);
    if (!u.engaged) {
      const lead = Math.min(40, d / 12);
      return sailTo(map, s, { x: target.x + Math.sin(target.heading) * target.speed * lead, y: target.y - Math.cos(target.heading) * target.speed * lead }, state.wind, u.mem, { dt });
    }
    const cmd = Sim.think(state, s.id, target.id, dt, { skill: t.skill, cunning: t.cunning }) || { rudder: 0 };
    const ahead = { x: s.x + Math.sin(s.heading) * 250, y: s.y - Math.cos(s.heading) * 250 };
    if (!rayClear(map, s.x, s.y, s.heading, 260) || nearestPort(map, ahead.x, ahead.y).dist < SAFE_RADIUS + 60) cmd.rudder = helm(s, courseTo(map, s, target, state.wind, u.mem));
    return cmd;
  }

  /** Kommandos der Kriegsschiffe für diesen Takt */
  function think(dt) {
    const commands = {};
    for (const u of navy) {
      if (u.state === 'dock' && (u.timer -= dt) <= 0) {
        if (!u.cond || patch(u)) launch(u);
        else u.timer = 60;                                // Material fehlt: auf Nachschub warten
      }
      const s = u.state === 'see' && Sim.getShip(state, u.shipId);
      if (!s?.alive) continue;
      if (s.structure < s.structureMax * R.retreat || s.sails < s.sailsMax * R.retreat) u.home = true;
      if (u.home) {
        const island = nearestHaven(map, s);
        if (dist(s, island.port) < DOCK_RADIUS) {
          const { hull, rig, crew } = Sim.shipCondition(s);
          ctx.removeShip(s.id);
          station(u, island.id, { hull, rig, crew });
          continue;
        }
        const cmd = commands[s.id] = { ...sailTo(map, s, island.port, state.wind, u.mem, { dt }), sailSet: 1, repair: 'hull' };
        // Auf dem Rückzug nur noch feuern, wenn ein Gegner gerade querab liegt
        const foe = findTarget(u, s), shot = foe && dist(foe, s) < 380 && Sim.think(state, s.id, foe.id, dt, { skill: EMPIRE_SHIPS[u.type].skill });
        if (shot?.fire) { cmd.fire = shot.fire; cmd.aimRange = shot.aimRange; }
        continue;
      }
      if ((u.scanT -= dt) <= 0) {
        u.scanT = 0.5;
        const next = findTarget(u, s)?.id ?? null;
        if (next !== u.target) { u.target = next; u.engaged = false; u.mem = {}; }
      }
      const target = u.target && Sim.getShip(state, u.target);
      if (target?.alive) { commands[s.id] = fight(u, s, target, dt); continue; }
      if (!u.wp || dist(u.wp, s) < 220 || state.time > u.wpUntil) { u.wp = waypoint(u); u.wpUntil = state.time + 900; u.mem = {}; }
      commands[s.id] = { ...sailTo(map, s, u.wp, state.wind, u.mem, { dt }), ...(s.structure < s.structureMax * 0.8 ? { repair: 'hull' } : {}) };
    }
    return commands;
  }

  return {
    update, think, deliver, view, navy, missing, stats,
    seeks: (port, item) => siteFor(port, item)?.left[item] ?? 0,
    /** Handelsschiff verloren. Rückgabe: false, wenn sofort Ersatz aus Übersee kommen soll (zu wenige Händler) */
    traderLost(slot, type, name) {
      const realm = traders[slot], gone = [...book.sites, ...book.queue].filter(o => o.kind === 'trader' && realmOf(o) === realm).length;
      if (traders.filter(r => r === realm).length - gone <= R.minTraders) return false;
      order({ kind: 'trader', slot, type, name });
      return true;
    },
    /** Kriegsschiff wurde besiegt */
    defeated(shipId) {
      const u = navy.find(n => n.shipId === shipId);
      if (!u) return;
      Object.assign(u, { state: 'build', shipId: null, target: null });
      order({ kind: 'navy', slot: u.slot, type: u.type, name: u.name });
    },
    describe: () => navy.map(u => ({ name: u.label, role: 'navy', state: u.state, port: u.port, dest: null, ship: u.shipId, target: u.target, threat: null })),
  };
}
