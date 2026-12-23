// Tests für kleine Inseln, Riffe, Wracks und Schätze.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Sim from '../src/sim/index.js';
import { createWorld } from '../server/world.mjs';
import { lootOf } from '../server/discoveries.mjs';
import { MAP, SAFE_RADIUS, isLand, isBlocked, reefAt, dangerAt, islandById, coveById } from '../src/world/map.js';
import { sailTo, seaRoute } from '../src/world/nav.js';
import { checkCourse } from '../src/world/course.js';
import { GOODS, isCargo } from '../src/world/economy.js';
import { restoreWorkshops } from '../src/craft/workshop.js';
import { startServer } from '../server/index.mjs';
import { REEF, SALVAGE_WORK as WORK, WRECK, TREASURE, PLACES } from '../src/config/entdeckungen.js';
import { createIslandShape } from '../src/client/gfx/coast.js';
import { siteHint, siteName, waitText, reefAhead } from '../src/client/discovery.js';

const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const REEF0 = MAP.reefs[0];
/** Welt ohne NPCs mit einem Spieler auf See */
function sea({ seed = 5, hull = 'brigg', ...voyage } = {}) {
  const ends = [];
  const w = createWorld({ random: seeded(seed), npcs: false, weather: false, onVoyageEnd: e => ends.push(e) });
  w.join(1);
  w.launch(1, 'port_royal', { hull, ...voyage });
  const s = Sim.getShip(w.state, w.shipOf(1));
  return { w, s, ends };
}
/** Schiff mit gestrichenen Segeln an einen Ort legen */
const park = (s, p) => Object.assign(s, { x: p.x, y: p.y, speed: 0, sail: 0, sailTarget: 0 });
const seconds = (w, n) => { const events = []; for (let i = 0; i < n * 60; i++) if (w.tick()) events.push(...w.snapshotFor(1).events); return events; };
/** Zustand mit einem einzelnen Schiff, ohne Server */
function single(hull, x, y, heading = 0) {
  const state = Object.assign(Sim.createState(3), { ships: [], map: MAP.id, openWorld: true, crates: [] });
  const s = Object.assign(Sim.createShip('a', 'a', '', x, y, heading, hull), { sail: 1, sailTarget: 1, speed: 10 });
  state.ships.push(s);
  return { state, s };
}

test('Karte: kleine Inseln und Riffe lassen Häfen, Schutzzonen und Kartenrand frei', () => {
  const all = [...MAP.islets, ...MAP.reefs];
  assert.equal(new Set([...all, ...MAP.islands].map(o => o.id)).size, all.length + MAP.islands.length);
  for (const o of all) {
    for (const isl of MAP.islands) assert.ok(Math.hypot(o.x - isl.port.x, o.y - isl.port.y) - o.reach > SAFE_RADIUS, `${o.name} liegt in der Schutzzone von ${isl.name}`);
    assert.ok(Math.min(o.x, o.y, MAP.w - o.x, MAP.h - o.y) - o.reach > MAP.margin + 150, `${o.name} liegt zu nah am Rand`);
    for (const b of all) if (b !== o) assert.ok(Math.hypot(o.x - b.x, o.y - b.y) > o.reach + b.reach + 200, `${o.name} und ${b.name}`);
  }
  for (const i of MAP.islets) assert.deepEqual(checkCourse(MAP, [i.landing]).error, undefined, `${i.name}: Landeplatz erreichbar`);
});

test('Kleine Inseln: sichtbares Land bleibt innerhalb der Karte und ist nirgends verschwunden', () => {
  for (const s of MAP.islets.map(l => createIslandShape(l, []))) {
    let land = 0;
    for (let y = s.box.y0 - 60; y < s.box.y1 + 60; y += 9) for (let x = s.box.x0 - 60; x < s.box.x1 + 60; x += 9) {
      if (s.coast(x, y) >= 0) continue;
      land++;
      assert.ok(isLand(MAP, x, y, 9), `${s.land.id}: Land im Fahrwasser`);
      assert.ok(Number.isFinite(s.height(x, y)));
    }
    assert.ok(land * 81 > 12000, `${s.land.id}: zu wenig Land`);
  }
});

test('Riff: Schaluppen gleiten darüber, größere Schiffe werden langsam und leck, sinken aber nicht', () => {
  const cross = hull => {
    const { state, s } = single(hull, REEF0.x, REEF0.y + 100), events = [];
    for (let i = 0; i < 60 * 20; i++) events.push(...Sim.step(state, { a: { rudder: 0 } }, 1 / 60));
    return { s, hits: events.filter(e => e.type === 'reef').length, way: REEF0.y + 100 - s.y };
  };
  const small = cross('schaluppe'), big = cross('fregatte');
  assert.equal(small.hits, 0); assert.equal(small.s.structure, small.s.structureMax);
  assert.equal(big.hits, 1, 'eine Meldung, nicht in jedem Takt');
  assert.ok(big.s.structure < big.s.structureMax * 0.97);
  assert.ok(big.way < small.way * 0.75, `${big.way} gegen ${small.way}`);
  const { state, s } = single('schwer', REEF0.x, REEF0.y);
  for (let i = 0; i < 60 * 600; i++) { s.x = REEF0.x; s.y = REEF0.y; Sim.step(state, { a: { rudder: 0 } }, 1 / 60); }
  assert.ok(s.alive);
  assert.ok(s.structure >= s.structureMax * REEF.floor - 1e-6);
});

test('Kugeln fliegen über ein Riff, aber nicht durch eine kleine Insel', () => {
  assert.ok(!isLand(MAP, REEF0.x, REEF0.y));
  assert.ok(isLand(MAP, MAP.islets[0].x, MAP.islets[0].y));
});

test('Seeweg: führt zwischen allen Häfen um Riffe und kleine Inseln herum', () => {
  for (const a of MAP.islands) for (const b of MAP.islands) {
    if (a === b) continue;
    let at = a.port;
    for (const p of seaRoute(MAP, a.port, b.port)) {
      const n = Math.ceil(Math.hypot(p.x - at.x, p.y - at.y) / 20);
      for (let i = 0; i <= n; i++) assert.ok(!isBlocked(MAP, at.x + (p.x - at.x) * i / n, at.y + (p.y - at.y) * i / n), `${a.name} -> ${b.name}`);
      at = p;
    }
  }
});

test('KI-Schiffe umfahren jedes Riff und jede kleine Insel und kommen aus einem Riff wieder heraus', () => {
  for (const o of [...MAP.reefs, ...MAP.islets]) for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const r = o.reach + 420, from = { x: o.x + Math.sin(a) * r, y: o.y - Math.cos(a) * r }, to = { x: o.x - Math.sin(a) * r, y: o.y + Math.cos(a) * r };
    if ([from, to].some(p => p.x < 300 || p.y < 300 || p.x > MAP.w - 300 || p.y > MAP.h - 300 || isBlocked(MAP, p.x, p.y, 80))) continue;
    const { state, s } = single('brigg', from.x, from.y, a + Math.PI), mem = {};
    let hits = 0;
    while (Math.hypot(s.x - to.x, s.y - to.y) > 120 && state.time < 500) hits += Sim.step(state, { a: sailTo(MAP, s, to, state.wind, mem) }, 1 / 60).filter(e => e.type === 'reef').length;
    assert.ok(state.time < 500, `${o.name}: bleibt hängen`);
    assert.equal(hits, 0, `${o.name}: läuft auf`);
  }
  const { state, s } = single('brigg', REEF0.x, REEF0.y), goal = islandById('eisenfels').port, mem = {};
  for (let i = 0; i < 60 * 90; i++) Sim.step(state, { a: sailTo(MAP, s, goal, state.wind, mem) }, 1 / 60);
  assert.equal(reefAt(MAP, s.x, s.y), null);
});

test('Wracks: liegen frei im Wasser, die wertvollen bei den starken Piraten', () => {
  for (const seed of [2, 9, 40]) {
    const { w } = sea({ seed });
    seconds(w, 65);
    const list = w.discoveries.all().filter(o => o.kind === 'wrack');
    assert.equal(list.length, WRECK.slots.length);
    for (const o of list) assert.ok(!isBlocked(MAP, o.x, o.y, 75));
    assert.equal(list.filter(o => dangerAt(MAP, o)).length, WRECK.slots.filter(Boolean).length);
  }
});

test('Bergen: nur mit gestrichenen Segeln, nicht unter Beschuss, danach liegt die Ware im Laderaum', () => {
  const { w, s } = sea();
  seconds(w, 65);
  const slot = w.discoveries.slots[0], at = { ...slot.wreck };
  park(s, { x: at.x + 40, y: at.y });
  assert.ok(w.snapshotFor(1).state.sites.some(o => o.id === at.id));
  seconds(w, 5);
  const p = slot.wreck.progress;
  assert.ok(p > 0.2 && p < 0.3);
  s.lastHitAt = w.state.time;
  seconds(w, 5);
  assert.ok(slot.wreck.progress - p < 0.02, 'unter Beschuss ruht die Arbeit');
  Object.assign(s, { speed: 12, sail: 1, sailTarget: 1 });
  seconds(w, 2);
  assert.ok(slot.wreck.progress - p < 0.02, 'in Fahrt geht nichts');
  park(s, { x: at.x + 40, y: at.y });
  const events = seconds(w, WRECK.seconds + WORK.underFire);
  assert.equal(events.filter(e => e.type === 'salvaged').length, 1);
  assert.ok(events.some(e => e.type === 'loot' && e.ship === s.id));
  assert.ok(Object.values(w.holdOf(1).items).reduce((a, n) => a + n, 0) > 0);
  assert.equal(slot.wreck, null);
  assert.ok(slot.at > w.state.time + 300, 'das nächste kommt erst später');
});

test('Schatz: nur der Besitzer der Karte sieht und hebt ihn, mit dem Schiff geht sie verloren', () => {
  const { w, s } = sea({ captain: 'anna' });
  w.join(2); w.launch(2, 'fischerhuk', { captain: 'bert' });
  const t = w.discoveries.giveMap('anna', 'alte_warte'), l = coveById('alte_warte').landing;
  assert.deepEqual([t.x, t.y], [l.x, l.y]);
  const chest = id => w.snapshotFor(id).state.sites.find(o => o.kind === 'schatz');
  assert.equal(chest(1).islet, 'alte_warte');
  assert.equal(chest(2), undefined);
  const b = Sim.getShip(w.state, w.shipOf(2));
  park(b, l);
  seconds(w, TREASURE.seconds + 3);
  assert.ok(w.discoveries.treasures.has('anna'), 'ein anderer kann ihn nicht heben');
  park(b, { x: l.x + 900, y: l.y }); park(s, l);
  assert.equal(seconds(w, TREASURE.seconds + 3).filter(e => e.type === 'salvaged' && e.kind === 'schatz').length, 1);
  assert.ok(!w.discoveries.treasures.has('anna'));
  w.discoveries.giveMap('anna');
  Object.assign(s, { structure: 0 });
  seconds(w, 10);
  assert.equal(w.shipOf(1), null);
  assert.ok(!w.discoveries.treasures.has('anna'));
});

test('Beute: nur Ware für den Laderaum, im Wert wie eingestellt', () => {
  for (const [goods, value] of [[WRECK.goods, WRECK.value], [WRECK.goods, WRECK.outerValue], [TREASURE.goods, TREASURE.value]]) {
    assert.ok(goods.every(i => isCargo(i)));
    const random = seeded(value);
    let sum = 0;
    for (let i = 0; i < 300; i++) { const items = lootOf(goods, value, random); assert.equal(Object.keys(items).length, 2); for (const [k, n] of Object.entries(items)) sum += n * GOODS[k].base; }
    assert.ok(Math.abs(sum / 300 / value - 1) < 0.15, `${Math.round(sum / 300)} statt ${value}`);
  }
});

test('Hinweise: Die Leiste sagt, was fehlt, und vor Riffen wird nur gewarnt, wem sie schaden', () => {
  const state = { time: 100, sites: [{ id: 'w1', kind: 'wrack', x: 0, y: 0, p: 0.4 }] };
  const me = { x: 50, y: 0, speed: 0, sailTarget: 0, lastHitAt: -1e9 };
  assert.match(siteHint(state, me).text, /birgt/);
  assert.equal(siteHint(state, me).progress, 0.4);
  assert.match(siteHint(state, { ...me, speed: 9, sailTarget: 1 }).text, /Streich/);
  assert.match(siteHint(state, { ...me, x: 200 }).text, /gelben Ring/);
  assert.match(siteHint(state, { ...me, lastHitAt: 97 }).text, /Beschuss/);
  assert.equal(siteHint(state, { ...me, x: 900 }), null);
  const ship = { x: REEF0.x, y: REEF0.y + REEF0.reach + 60, heading: 0, speed: 10, hull: 'brigg' };
  assert.equal(reefAhead(MAP, ship), REEF0);
  assert.equal(reefAhead(MAP, { ...ship, hull: 'schaluppe' }), null);
  assert.equal(reefAhead(MAP, { ...ship, heading: Math.PI }), null);
});

// ------------------------------------------------------------ Verborgene Orte

const hidden = id => MAP.hidden.find(h => h.id === id).landing;
const site = (w, kind, id = 1) => w.snapshotFor(id).state.sites.find(o => o.kind === kind);
const sum = items => Object.values(items).reduce((a, n) => a + n, 0);

test('Verborgene Orte: liegen frei vor der Küste, weit weg von Häfen und Piratennestern', () => {
  for (const h of MAP.hidden) {
    assert.ok(!isBlocked(MAP, h.landing.x, h.landing.y, 60), h.name);
    assert.equal(checkCourse(MAP, [h.landing]).error, undefined, `${h.name}: erreichbar`);
    for (const isl of MAP.islands) assert.ok(Math.hypot(isl.port.x - h.landing.x, isl.port.y - h.landing.y) > SAFE_RADIUS + WORK.radius, `${h.name} und ${isl.name}`);
    for (const c of [...MAP.coves, MAP.fort]) if (h.id !== 'geist') assert.ok(Math.hypot(c.landing.x - h.landing.x, c.landing.y - h.landing.y) > 340, `${h.name} und ${c.name}`);
  }
});

test('Geheime Bucht: erst nach dem Entdecken auf der Karte, nur für den Entdecker, mit Pause zwischen zwei Besuchen', () => {
  const places = {}, { w, s } = sea({ captain: 'anna', places });
  w.join(2); w.launch(2, 'fischerhuk', { captain: 'bert' });
  seconds(w, 1);
  assert.equal(site(w, 'bucht'), undefined, 'vorher verrät der Server nichts');
  const at = hidden('bucht');
  park(s, { x: at.x + PLACES.bucht.find - 20, y: at.y });
  assert.deepEqual(seconds(w, 1).filter(e => e.type === 'found').map(e => e.place), ['bucht']);
  assert.ok(site(w, 'bucht') && !site(w, 'bucht', 2));
  assert.equal(seconds(w, 3).filter(e => e.type === 'found').length, 0, 'nur einmal');
  park(s, at);
  assert.ok(seconds(w, PLACES.bucht.seconds + 2).some(e => e.type === 'salvaged' && e.kind === 'bucht'));
  assert.ok(sum(w.holdOf(1).items) > 3);
  assert.ok(site(w, 'bucht').wait > PLACES.bucht.again * 60 - 5);
  assert.equal(seconds(w, PLACES.bucht.seconds + 5).filter(e => e.type === 'salvaged').length, 0, 'gerade gibt es nichts');
  assert.ok(places.bucht.next > 0, 'steht im Stand des Kapitäns');
  places.bucht.next = 1;
  assert.ok(seconds(w, PLACES.bucht.seconds + 2).some(e => e.type === 'salvaged'), 'nach der Pause wieder');
});

test('Leuchtturm: das Feuer zeigt eine Zeit lang alle Wracks, beim ersten Mal liegt eine Schatzkarte oben', () => {
  const { w, s } = sea({ captain: 'anna' }), wrecks = () => w.snapshotFor(1).state.sites.filter(o => o.kind === 'wrack').length;
  park(s, hidden('leuchtturm'));
  const lamp = seconds(w, PLACES.leuchtturm.seconds + 2).find(e => e.type === 'lamp');
  assert.ok(coveById(lamp.islet) && w.discoveries.treasures.has('anna'));
  park(s, { x: MAP.pirateWaters[0].x, y: MAP.pirateWaters[0].y });
  seconds(w, 60);
  assert.equal(wrecks(), w.discoveries.slots.filter(o => o.wreck).length);
  w.state.time += PLACES.leuchtturm.lampMinutes * 60;
  assert.ok(wrecks() < WRECK.slots.length, 'danach nur noch, was in Sicht ist');
});

test('Geisterschiff: taucht manchmal am Nebelkap auf, wer es ausräumt, bekommt die Ladung, dann ist es weg', () => {
  const { w, s } = sea({ captain: 'anna' }), g = w.discoveries.ghost, cape = hidden('geist');
  assert.equal(g.ship, null);
  for (let i = 0; !g.ship && i < 60; i++) { g.at = 0; seconds(w, 1); }
  assert.ok(Math.hypot(g.ship.x - cape.x, g.ship.y - cape.y) < 1200 && !isBlocked(MAP, g.ship.x, g.ship.y, 90));
  assert.equal(site(w, 'geist'), undefined);
  park(s, { x: g.ship.x + 60, y: g.ship.y });
  const events = seconds(w, PLACES.geist.seconds + 2);
  assert.ok(events.some(e => e.type === 'found' && e.place === 'geist') && events.some(e => e.type === 'salvaged' && e.kind === 'geist'));
  assert.equal(g.ship, null);
  assert.ok(g.at > w.state.time + PLACES.geist.away[0] - 10);
  assert.equal(site(w, 'geist').away, true, 'die Karte merkt sich, wo es umgeht');
  // Unberührt verschwindet es von selbst, aber nicht vor den Augen eines Spielers
  park(s, { x: MAP.pirateWaters[0].x, y: MAP.pirateWaters[0].y });
  for (let i = 0; !g.ship && i < 60; i++) { g.at = 0; seconds(w, 1); }
  const at = { ...g.ship };
  park(s, { x: at.x + 500, y: at.y }); g.at = 0; seconds(w, 1);
  assert.equal(g.ship?.id, at.id);
  park(s, { x: MAP.pirateWaters[0].x, y: MAP.pirateWaters[0].y }); g.at = 0; seconds(w, 1);
  assert.equal(g.ship, null);
});

test('Entdeckte Orte: bleiben über Fahrten und Neustarts, Unsinn wird verworfen', async () => {
  const settled = async () => { for (let i = 0; i < 4; i++) await new Promise(ok => setImmediate(ok)); };
  const server = await startServer({ manual: true, log: () => {}, world: { npcs: false, captains: false, weather: false, random: seeded() } });
  const on = {}, ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, on: (type, fn) => { on[type] = fn; }, send() {}, close() {} }, id = server.connect(ws);
  const say = async msg => { on.message(JSON.stringify(msg)); await settled(); };
  const ship = () => Sim.getShip(server.world.state, server.world.shipOf(id));
  await say({ type: 'port', action: 'view' });
  await say({ type: 'sail', ration: true });
  park(ship(), hidden('bucht')); server.advance(2);
  park(ship(), islandById('windrose').port); server.advance(2); await settled();
  assert.equal(server.world.atSea(id), false);
  const all = server.workshops.entries.get(`gast-${id}`).all;
  assert.ok(all.places.bucht.at > 0);
  await say({ type: 'sail', ration: true });
  assert.ok(server.world.snapshotFor(id).state.sites.some(o => o.kind === 'bucht'), 'auch auf der nächsten Fahrt');
  assert.deepEqual(restoreWorkshops(JSON.parse(JSON.stringify(all))).places, all.places);
  assert.deepEqual(restoreWorkshops({ v: 4, shops: [], places: { atlantis: { at: 5 }, bucht: { at: 'x' }, geist: { at: 7, next: -2 } } }).places, { geist: { at: 7, next: 0 } });
  assert.deepEqual(restoreWorkshops({ v: 4, shops: [] }).places, {});
});

test('Hinweise an verborgenen Orten: Name, Wartezeit und kein Hinweis, wenn das Geisterschiff nicht da ist', () => {
  const me = { x: 50, y: 0, speed: 0, sailTarget: 0, lastHitAt: -1e9 }, hint = s => siteHint({ time: 100, sites: [{ x: 0, y: 0, p: 0, ...s }] }, me);
  assert.match(hint({ kind: 'bucht', wait: 0 }).text, /Schmuggelware/);
  assert.match(hint({ kind: 'bucht', wait: 300 }).text, /In 5 Stunden/);
  assert.match(hint({ kind: 'leuchtturm', wait: 59 }).text, /brennt/);
  assert.match(hint({ kind: 'leuchtturm', wait: 20 }).text, /In 20 Minuten/);
  assert.equal(hint({ kind: 'geist', away: true }), null);
  assert.deepEqual([siteName({ kind: 'wrack' }), siteName({ kind: 'schatz' }), siteName({ kind: 'geist' })], ['Wrack', 'Schatz', 'Geisterschiff']);
  assert.deepEqual([waitText(1), waitText(60), waitText(180)], ['1 Minute', '1 Stunde', '3 Stunden']);
});
