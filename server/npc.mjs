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
// schweren Fregatte. Die kleinen kreuzen an den Handelswegen (map.pirateWaters), die starken nur in den
// gefährlichen Gewässern (map.dangerWaters). Sie jagen alles außerhalb der Schutzzonen und sammeln danach die
// Beute ein. Je höher die Stufe, desto mehr Kopfgeld und Ware an Bord.
//
// Zwei Schiffe gehören zur Piratenfestung (FORT.raiders) und lauern nur im Nadelöhr. Ist sie erobert
// (nests.mjs), laufen sie nicht mehr aus, und auch die starken Piraten verlassen das Gewässer davor.
//
// Das Modul rechnet nur Kommandos aus (gleiches Format wie Spieler) und
// meldet Ereignisse. Schiffe anlegen, entfernen und Kisten verwaltet die
// Welt (world.mjs) über das übergebene `ctx`.
// =====================================================================

import * as Sim from '../src/sim/index.js';
import { islandById, isBlocked, safeZoneAt, nearestPort, DOCK_RADIUS, REALMS, dangerAt } from '../src/world/map.js';
import * as Eco from '../src/world/economy.js';
import { sellTotal } from '../src/port/rules.js';
import { sailTo, helm, fleeCourse, seaRoom, bearingTo, portRoute } from '../src/world/nav.js';
import { createMerchantHelm, pathDist } from './merchant.mjs';
import { calmLeft } from './nests.mjs';
import { FORT } from '../src/config/truppen.js';

/** Händlertypen: hull = Rumpf (ohne Angabe Fregatte), Mannschaft, Kanonen je Seite, Laderaum, wann die Flagge gestrichen wird. prize: Schiffstyp, den ein Spieler nach dem Entern bekommt */
export const TRADER_TYPES = {
  klein: { label: 'Schoner', hull: 'schoner', crew: 75, guns: 3, cap: 80, speed: 0.95, strikeHull: 0.5, strikeCrew: 0.5, fights: false, prize: 'schoner' },
  gross: { label: 'Ostindienfahrer', crew: 180, guns: 8, cap: 140, speed: 0.88, strikeHull: 0.25, strikeCrew: 0.3, fights: true, prize: 'brigg' },
};

/**
 * Piratenstufen. hull: Rumpf aus CONFIG.hulls. speed: Tempo gegenüber der Fregatte.
 * skill: Geschick im Gefecht (0..1), cunning: kämpft wie ein erfahrener Kapitän (beides siehe sim/ai.js).
 * reload: Ladetempo, unter 1 langsamer. Damit lässt sich die Stärke fein einstellen. bounty: Kopfgeld. loot: Warenwert
 * an Bord zum Grundpreis. gear: Planken, Segeltuch und Kugeln, die nach einem Sieg dazu treiben.
 * Von loot und gear schwimmt nur ein Teil (SALVAGE in src/config/pve.js). Kopfgeld und Treibgut
 * zusammen sollen Reparatur, Munition und Mannschaft nach dem Gefecht gut decken.
 * rand: kreuzt nur in den gefährlichen Gewässern und verfolgt niemanden hinaus. respawn: Sekunden bis zum nächsten.
 */
export const PIRATE_TYPES = {
  schaluppe: { tier: 1, label: 'Piratenschaluppe', hull: 'schaluppe', cap: 60, speed: 1.25, skill: 0.35, bounty: 110, loot: 350, gear: { planken: 8, segeltuch: 4, rundkugel: 60, kettenkugel: 10 }, rand: false, sight: 1500, respawn: 90 },
  brigg: { tier: 2, label: 'Piratenbrigg', hull: 'brigg', cap: 90, speed: 1.25, skill: 0.45, bounty: 200, loot: 650, gear: { planken: 12, segeltuch: 6, rundkugel: 90, kettenkugel: 15 }, rand: false, sight: 1500, respawn: 120 },
  fregatte: { tier: 3, label: 'Piratenfregatte', hull: 'fregatte', cap: 120, speed: 1.2, skill: 0.55, cunning: true, reload: 0.7, bounty: 380, loot: 1200, gear: { planken: 16, segeltuch: 8, rundkugel: 120, kettenkugel: 20 }, rand: true, sight: 1500, respawn: 180 },
  schwer: { tier: 4, label: 'Schwere Piratenfregatte', hull: 'schwer', cap: 160, speed: 1, skill: 0.7, cunning: true, reload: 0.85, bounty: 820, loot: 2450, gear: { planken: 24, segeltuch: 12, rundkugel: 170, kettenkugel: 30 }, rand: true, sight: 1000, respawn: 300 },
};
/** Geraubte Ware, von der jeder Pirat zwei Sorten an Bord hat. Nur Wertvolles, damit es in den Laderaum passt */
const PIRATE_GOODS = ['rum', 'zigarren', 'tuch', 'kleidung', 'werkzeug'];

/** Handelsflotte eines Reichs. Beide Reiche haben die gleiche */
const REALM_TRADERS = ['klein', 'klein', 'gross', 'klein', 'klein', 'gross', 'gross', 'klein', 'klein', 'gross', 'gross', 'klein', 'klein', 'gross', 'klein'];

export const NPC_RULES = {
  traders: REALM_TRADERS.flatMap(t => [t, t]),       // abwechselnd Krone und Freie Häfen, siehe traderRealm
  pirates: ['schaluppe', 'brigg', 'fregatte', 'schaluppe', 'brigg', 'schwer', 'schaluppe', 'brigg', 'fregatte', 'schwer'],
  slots: { munition: 0.05, proviant: 0.25 },   // Plätze je Stück im Laderaum der Händler, alles andere braucht einen ganzen
  dockTime: [20, 40],          // Sekunden im Hafen zwischen zwei Fahrten
  threatRange: 700,            // so weit sehen Händler Piraten
  playerThreat: 450,           // Spieler gelten erst nah und auf Kollisionskurs als Gefahr
  calmAfter: 15,               // Sekunden ohne Gefahr bis zur Weiterfahrt
  dangerMemory: 600,           // Sekunden, die eine Überfallstelle gemieden wird
  dangerRadius: 900,
  fearTime: 240, fearRadius: 900, fearWeight: 3,     // nach einer Flucht: so lange und so weit meidet ein Händler die Stelle, an der er den Feind zuletzt sah
  sprintRange: 450, repairRange: 300,      // auf der Flucht: ab hier Vollzeug, so nah wird nur noch das Nötigste geflickt
  jettisonEvery: 25, jettisonShare: 0.3,
  pirateGiveUp: 2200,
  playerSight: 900,            // so nah muss ein Spieler einem Piraten kommen, damit der ihn jagt. Händler sieht er weiter (sight in PIRATE_TYPES)
  leaveSight: 1800,            // Festung erobert: So weit muss jeder Spieler weg sein, damit ein Pirat abzieht
  chaseTime: 180,              // Sekunden: so lange jagt ein Pirat, ohne auf 450 heranzukommen
  patchRange: 200,             // näher am Gegner setzt sich kein starker Pirat zum Flicken ab, er böte nur sein Heck
  traderRespawn: 90,
  portWait: 20,                // Sekunden, nach denen ein Händler im Hafen wieder nach Sturm und Piraten schaut
  portWatch: 1000, portWaits: 9,           // so nah vor der Ausfahrt lauert ein Pirat, und so oft wartet der Händler höchstens auf seinen Abzug
  avgSpeed: 9,                 // grobe Reisegeschwindigkeit für die Routenplanung
  traderSkill: 0.4,            // Geschick im Gefecht (0..1), siehe sim/ai.js
};
const R = NPC_RULES;

const TRADER_NAMES = ['Gute Hoffnung', 'Maria Elena', 'Seestern', 'Fortuna', 'Kaufmann von Lübeck', 'Goldene Gans', 'Santa Clara', 'Nordlicht', 'Wohlstand', 'Delfin', 'Albatros', 'Abendstern',
  'Morgenröte', 'Hansestern', 'Silberlachs', 'Treue Seele', 'Seerose', 'Salzperle', 'Anna Katharina', 'Glückauf', 'Sturmschwalbe', 'Brandung', 'Goldregen', 'Sankt Nikolaus',
  'Eintracht', 'Südwind', 'Libelle', 'Heimkehr', 'Meerjungfrau', 'Zuversicht'];
const PIRATE_NAMES = ['Schwarze Witwe', 'Blutiger Hai', 'Rache der Anne', 'Totenkopf', 'Seeteufel', 'Kraken', 'Knochenbrecher', 'Rote Klinge', 'Schwarzer Peter', 'Henkersbraut'];

const RAIDER_NAMES = ['Galgenvogel', 'Letzter Strick'];

/** Zu welchem Reich der Händler mit dieser Nummer gehört */
export const traderRealm = slot => Object.keys(REALMS)[slot % 2];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * ctx: Schnittstelle zur Welt
 *   state, map, eco, random()
 *   spawnShip({ id, team, kind, name, x, y, heading, crew, guns }) -> ship
 *   removeShip(id)
 *   hold(shipId) -> { items, cap } (Laderaum)
 *   addCrate(x, y, items)
 *   dangerZones: [{ x, y, until }]
 *   empire: Das Reich (empire.mjs) baut verlorene Händler neu, oder null: Sie kommen von selbst wieder
 * raiders: Schiffe der Piratenfestung. Mit eigener Piratenliste (Tests) gibt es keine
 */
export function createNpcs(ctx, { traders = R.traders, pirates = R.pirates, raiders = pirates === R.pirates ? FORT.raiders : [] } = {}) {
  const { map, random } = ctx;
  const list = [];
  let serial = 0;

  const pick = arr => arr[Math.floor(random() * arr.length)];

  for (const [i, type] of traders.entries()) {
    const realm = traderRealm(i), ports = map.islands.filter(p => p.realm === realm), port = ports[(i >> 1) % ports.length].id;
    list.push({ role: 'trader', type, realm, name: `${TRADER_TYPES[type].label} ${TRADER_NAMES[i % TRADER_NAMES.length]}`,
      state: 'docked', port, dest: null, timer: 2 + i * 4, shipId: null, mem: {} });
  }
  // pirates: Liste der Typen oder nur eine Anzahl (dann die ersten der Standardliste)
  const crew = Array.isArray(pirates) ? pirates : R.pirates.slice(0, pirates);
  for (const [i, type] of crew.entries()) {
    list.push({ role: 'pirate', type, name: `${PIRATE_TYPES[type].label} ${PIRATE_NAMES[i % PIRATE_NAMES.length]}`, state: 'dead', timer: 1 + i * 3, shipId: null, mem: {} });
  }
  for (const [i, type] of raiders.entries()) {
    list.push({ role: 'pirate', type, fort: true, name: `${PIRATE_TYPES[type].label} ${RAIDER_NAMES[i % RAIDER_NAMES.length]}`, state: 'dead', timer: 5 + i * 60, shipId: null, mem: {} });
  }

  const merchant = createMerchantHelm(ctx, R);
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

  /** Platz im Laderaum: Kugeln und Proviant kommen in Kisten und Fässer, viele passen auf einen Platz */
  const slot = item => R.slots[Eco.GOODS[item].category] ?? 1;

  /** Anteile der größtmöglichen Menge, die planRoute durchprobiert */
  const QTY_STEPS = [0.1, 0.2, 0.35, 0.5, 0.75, 1];

  /** Beste Route ab portId: Ziel und Einkaufsliste */
  function planRoute(npc, portId) {
    const eco = ctx.eco, cap = TRADER_TYPES[npc.type].cap;
    const here = islandById(portId).port;
    const zones = ctx.dangerZones.filter(z => z.until > ctx.state.time);
    let best = null;
    for (const isl of map.islands) {
      if (isl.id === portId) continue;
      const { path, length } = portRoute(map, portId, isl.id), travel = length / R.avgSpeed + 30;
      // Kürzlich überfallene Routen meiden
      const danger = zones.some(z => pathDist(z, here, path) < R.dangerRadius);
      // Für jede Ware die Menge mit dem meisten Gewinn suchen. Große Mengen
      // drücken beim Kauf und Verkauf den Preis, oft lohnt sich nur ein Teil.
      const offers = [];
      for (const item in Eco.GOODS) {
        const m = Eco.marketRow(eco, portId, item);
        const spare = Math.floor(m.stock - m.target * 0.5);       // die Insel behält ihren halben Normalbestand
        if (spare < 5) continue;
        const there = Eco.marketRow(eco, isl.id, item);
        there.stock += incoming(isl.id, item);
        const most = Math.min(spare, Math.floor(cap / slot(item)));
        let bestOffer = null;
        for (const f of QTY_STEPS) {
          const qty = Math.max(5, Math.round(most * f));
          if (qty > most) continue;
          const buy = Eco.quoteBuy(eco, portId, item, qty), sell = sellTotal(there, qty);
          if (buy == null || sell - buy <= qty * slot(item) * 0.5) continue;
          if (!bestOffer || sell - buy > bestOffer.profit) bestOffer = { item, qty, profit: sell - buy, per: (sell - buy) / qty };
        }
        if (bestOffer) offers.push(bestOffer);
      }
      offers.sort((a, b) => b.profit / b.qty / slot(b.item) - a.profit / a.qty / slot(a.item));
      let room = cap, profit = 0;
      const cargo = [];
      for (const o of offers) {
        if (room <= 0) break;
        const qty = Math.min(o.qty, Math.floor(room / slot(o.item)));
        if (qty < 1) continue;
        cargo.push({ item: o.item, qty });
        profit += o.per * qty; room -= qty * slot(o.item);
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
    const s = ctx.spawnShip({ id: `h${++serial}`, team: 'haendler', kind: 'trader', realm: npc.realm, name: npc.name,
      x: sp.x, y: sp.y, heading: sp.heading, hull: t.hull, crew: t.crew, guns: t.guns, cap: t.cap, speedMul: t.speed });
    npc.shipId = s.id;
    s.prize = { type: t.prize };
    const h = ctx.hold(s.id);
    const items = {};
    let gold = 0;
    for (const c of route.cargo) {
      gold += Eco.buy(ctx.eco, npc.port, c.item, c.qty);
      h.items[c.item] = (h.items[c.item] || 0) + c.qty;
      items[c.item] = (items[c.item] || 0) + c.qty;
    }
    events?.push({ type: 'npcBought', ship: s.id, port: npc.port, dest: route.dest, items, gold: Math.round(gold), x: s.x, y: s.y });
    npc.dest = route.dest; npc.traits = { ...t, combat: R.traderSkill };
    merchant.start(npc, s);
  }

  // ------------------------------------------------------------ Piraten

  /** Das Gewässer vor der Festung, solange sie erobert ist, sonst null */
  const calmWaters = () => (calmLeft(ctx.eco) ? dangerAt(map, map.fort.landing) : null);

  /** Neues Revier: eines, in dem gerade am wenigsten Piraten dieser Art kreuzen */
  function pickWaters(npc) {
    if (npc.fort) return map.narrows;
    const { rand } = PIRATE_TYPES[npc.type], crowd = w => list.filter(o => o !== npc && o.waters === w && o.shipId).length;
    return (rand ? map.dangerWaters.filter(w => w !== calmWaters()) : map.pirateWaters).map(w => ({ w, n: crowd(w) + random() })).sort((a, b) => a.n - b.n)[0].w;
  }

  /** Zufälliger Punkt in diesen Gewässern */
  function roamPoint({ x, y, r }) {
    const a = random() * Math.PI * 2, d = Math.sqrt(random()) * r, m = map.margin + 150;
    return { x: Math.max(m, Math.min(map.w - m, x + Math.sin(a) * d)), y: Math.max(m, Math.min(map.h - m, y - Math.cos(a) * d)) };
  }
  /** Gehört dieser Ort zum Revier? Starke Piraten bleiben in den gefährlichen Gewässern */
  const inTerritory = (npc, o) => (npc.fort ? dist(o, map.narrows) < map.narrows.r : !PIRATE_TYPES[npc.type].rand || !!dangerAt(map, o));

  /** Festung erobert: Wer dort sein Revier hat, zieht ab, sobald ihm kein Spieler dabei zusieht. Rückgabe: true, wenn er weg ist */
  function withdraw(npc, s) {
    if (!calmLeft(ctx.eco) || (npc.waters !== map.narrows && npc.waters !== calmWaters())) return false;
    if (ctx.state.ships.some(o => o.kind === 'player' && dist(o, s) < R.leaveSight)) return false;
    ctx.removeShip(s.id);
    Object.assign(npc, { shipId: null, state: 'dead', timer: 10 });
    return true;
  }

  function spawnPirate(npc) {
    const t = PIRATE_TYPES[npc.type];
    npc.waters = pickWaters(npc);
    let x, y;
    for (let i = 0; i < 40; i++) {
      ({ x, y } = roamPoint(npc.waters));
      const nearPlayer = ctx.state.ships.some(o => o.kind === 'player' && Math.hypot(o.x - x, o.y - y) < 900);
      if (!isBlocked(map, x, y, 200) && !nearPlayer && inTerritory(npc, { x, y })) break;
    }
    const s = ctx.spawnShip({ id: `k${++serial}`, team: 'piraten', kind: 'pirate', name: npc.name,
      x, y, heading: random() * Math.PI * 2, hull: t.hull, cap: t.cap, speedMul: t.speed });
    s.reloadMul = t.reload ?? 1;
    s.tier = t.tier; s.bounty = t.bounty; s.gear = t.gear;
    const first = pick(PIRATE_GOODS), second = pick(PIRATE_GOODS.filter(i => i !== first));
    ctx.hold(s.id).items = Object.fromEntries([first, second].map(i => [i, Math.round(t.loot / 2 / Eco.GOODS[i].base)]));
    npc.shipId = s.id; npc.state = 'patrol'; npc.target = null; npc.patched = null; npc.mem = {}; npc.idle = 0;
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
        if (!huntable(cur) || !inTerritory(npc, cur) || dist(cur, s) > R.pirateGiveUp || now - npc.closeAt > R.chaseTime) {
          if (cur) npc.ignore = { id: cur.id, until: now + 120 };
          npc.state = 'patrol'; npc.target = null;
        }
      }
      if (npc.state === 'retreat' && now > npc.until) npc.state = 'patrol';
      if (npc.state === 'patrol' || npc.state === 'loot') {
        // Händler sind die liebste Beute
        let best = null, bs = Infinity;
        for (const o of ctx.state.ships) {
          if (!huntable(o) || !inTerritory(npc, o) || tooStrong(s, o) || (npc.ignore?.id === o.id && npc.ignore.until > now)) continue;
          const sc = dist(o, s) * (o.kind === 'trader' ? 0.7 : 1);
          if (dist(o, s) < (o.kind === 'player' ? Math.min(R.playerSight, type.sight) : type.sight) && sc < bs) { bs = sc; best = o; }
        }
        if (best) { npc.state = 'hunt'; npc.target = best.id; npc.closeAt = now; }
        else {
          const crate = ctx.state.crates.filter(c => dist(c, s) < 1500 && !safeZoneAt(map, c.x, c.y) && inTerritory(npc, c))
            .sort((a, b) => dist(a, s) - dist(b, s))[0];
          npc.state = crate ? 'loot' : 'patrol';
          npc.crate = crate?.id ?? null;
        }
      }
      if (npc.state === 'hunt' && !type.cunning && s.structure < s.structureMax * 0.3) { npc.state = 'retreat'; npc.until = now + 40; }
      // Die starken setzen sich nur zum Flicken ab, einmal je Gefecht und nur mit Abstand. Danach kämpfen sie bis zum Ende
      if (npc.state === 'hunt' && type.cunning && npc.patched !== npc.target && s.structure < s.structureMax * 0.5
        && s.repair.hull.charges > 0 && s.repair.hull.cd === 0 && cur && dist(cur, s) > R.patchRange) {
        npc.state = 'retreat'; npc.until = now + Sim.CONFIG.ship.repair.hull.time + 3; npc.patched = npc.target;
      }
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
        cmd = sailTo(map, s, aim, ctx.state.wind, npc.mem, { dt });
      } else {
        cmd = Sim.think(ctx.state, s.id, target.id, dt, { skill: type.skill, cunning: type.cunning }) || { rudder: 0 };
        // Liegt das Ziel gerade querab, sofort die Breitseite (Piraten zögern nicht)
        const rel = Sim.wrap(bearingTo(s, target) - s.heading);
        if (!type.cunning) for (const side of ['port', 'starboard']) {
          const sg = side === 'starboard' ? 1 : -1;
          const reach = Sim.CONFIG.ship.maxRange * Sim.CONFIG.ammo[s.loaded[side]].range * 0.9;
          if (!cmd.fire && s.reload[side] === 0 && d < reach && Math.abs(Sim.wrap(rel - sg * Math.PI / 2)) < 0.22) {
            cmd.fire = side; cmd.aimRange = d;
          }
        }
      }
      // Nicht auf Inseln auflaufen und nicht in Schutzzonen hineinjagen
      cmd.rudder = seaRoom(map, s, cmd.course ?? bearingTo(s, target), ctx.state.wind, npc.mem, dt) ?? cmd.rudder;
      return cmd;
    }
    npc.idle += dt;
    // Außerhalb des Kampfes flickt die Mannschaft langsam
    if (npc.idle > 30 && now - s.lastHitAt > 60) heal(s, dt);
    if (npc.state === 'retreat') {
      const t = Sim.getShip(ctx.state, npc.target);
      const away = t ? fleeCourse(map, s, t, ctx.state.wind) : s.heading;
      // In einer Schutzzone könnte ihm niemand mehr folgen, also bleibt er draußen
      return { rudder: seaRoom(map, s, away, ctx.state.wind, npc.mem, dt) ?? helm(s, away), sailSet: 1, repair: 'hull', ability: type.cunning ? 'sprint' : null };
    }
    if (npc.state === 'loot') {
      const c = ctx.state.crates.find(x => x.id === npc.crate);
      if (c) return sailTo(map, s, c, ctx.state.wind, npc.mem, { arrive: 200, dt });
      npc.state = 'patrol';
    }
    // Patrouille: zufällige Punkte im eigenen Revier abfahren
    if (!npc.wp || dist(npc.wp, s) < 220) {
      for (let i = 0; i < 20; i++) {
        npc.wp = roamPoint(npc.waters);
        if (!isBlocked(map, npc.wp.x, npc.wp.y, 250) && inTerritory(npc, npc.wp)) break;
      }
    }
    // Gemächlich, außer hart am Wind: Mit halben Segeln käme das Schiff dort kaum von der Stelle
    const cmd = sailTo(map, s, npc.wp, ctx.state.wind, npc.mem, { dt });
    if (Math.abs(Sim.wrap(s.heading - ctx.state.wind.from)) > 75 * Math.PI / 180 && s.speed > 4) cmd.sailSet = 0.5;
    return cmd;
  }

  function heal(s, dt) {
    const k = 0.004 * dt;
    s.structure = Math.min(s.structureMax, s.structure + s.structureMax * k);
    for (const z in s.armor) s.armor[z].hp = Math.min(s.armor[z].max, s.armor[z].hp + s.armor[z].max * k);
    for (const m of s.masts) if (m.up && !m.jury) { m.sail = Math.min(m.sailMax, m.sail + m.sailMax * k); m.hp = Math.min(m.max, m.hp + m.max * k); }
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
        if (npc.role === 'trader') {
          // Sturm oder Piraten vor dem Hafen: Der Händler bleibt liegen. Die Ware fehlt dann anderswo.
          if (merchant.mustWait(npc, npc.port, TRADER_TYPES[npc.type].guns)) { npc.timer = R.portWait; continue; }
          launchTrader(npc, events);
        } else if (npc.fort && calmLeft(ctx.eco)) npc.timer = 10;
        else spawnPirate(npc);
        continue;
      }
      if (npc.state === 'lost') continue;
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
        const cmd = merchant.think(npc, s, dt, events);
        if (cmd) commands[s.id] = cmd;
      } else if (!withdraw(npc, s)) {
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
      const slot = list.indexOf(npc);
      if (ctx.empire?.traderLost(slot, npc.type, TRADER_NAMES[slot % TRADER_NAMES.length])) { npc.state = 'lost'; return; }
      npc.state = 'docked'; npc.port = pick(map.islands.filter(i => i.realm === npc.realm)).id; npc.timer = R.traderRespawn;
    } else {
      npc.state = 'dead'; npc.timer = PIRATE_TYPES[npc.type].respawn;
    }
  }

  return {
    list, think, defeated,
    /** Schiffe, die ein Reich beim Speichern gerade baute, fehlen auch nach dem Neustart */
    markLost(missing) { list.forEach((n, slot) => { if (n.role === 'trader' && missing('trader', slot)) n.state = 'lost'; }); },
    /** Das Reich hat einen Händler neu gebaut, er liegt in diesem Hafen */
    built(slot, port) { Object.assign(list[slot], { state: 'docked', port, timer: 10 }); },
    /** Kurzer Überblick für Tests und Logs */
    describe: () => list.map(n => ({ name: n.name, role: n.role, type: n.type ?? null, state: n.state, port: n.port, dest: n.dest, ship: n.shipId, threat: n.threat ?? null, target: n.target ?? null })),
  };
}
