// Tests der Weltkarte: zwei Reiche, ausgeglichene Wege, freie Häfen und Landeplätze.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAP, REALMS, SAFE_RADIUS, isBlocked, isLand, landById, dangerAt, nearestPort } from '../src/world/map.js';
import { seaMiles, seaRoute, portRoute, wayTo, nearestHaven } from '../src/world/nav.js';
import { ISLANDS, RECIPES } from '../src/config/wirtschaft.js';
import { NESTS } from '../src/config/truppen.js';

const portsOf = realm => MAP.islands.filter(i => i.realm === realm).map(i => i.id);
const avg = list => list.reduce((a, n) => a + n, 0) / list.length;
const others = (from, list) => list.filter(p => p !== from).map(p => seaMiles(MAP, from, p));

test('Zwei Reiche mit je fünf Häfen und einer Hauptstadt, dazu ein neutraler Hafen', () => {
  for (const realm of Object.keys(REALMS)) {
    assert.equal(portsOf(realm).length, 5, realm);
    assert.equal(MAP.islands.filter(i => i.realm === realm && i.capital).length, 1, realm);
  }
  assert.deepEqual(portsOf(null), ['windrose']);
  assert.deepEqual(Object.keys(ISLANDS).sort(), MAP.islands.map(i => i.id).sort(), 'jeder Hafen hat eine Wirtschaft');
  for (const isl of MAP.islands) assert.ok(landById(isl.land).ports.includes(isl.id));
  assert.ok(MAP.land.some(l => l.ports.length >= 2), 'große Inseln haben mehrere Häfen');
});

test('Ausgleich: Die Seewege beider Reiche sind im Mittel höchstens 8 % verschieden', () => {
  const [a, b] = Object.keys(REALMS).map(realm => {
    const own = portsOf(realm), foe = portsOf(Object.keys(REALMS).find(r => r !== realm));
    return {
      'zwischen eigenen Häfen': avg(own.flatMap(p => others(p, own))),
      'zum nächsten eigenen Hafen': avg(own.map(p => Math.min(...others(p, own)))),
      'zum neutralen Hafen': avg(own.map(p => seaMiles(MAP, p, 'windrose'))),
      'zum anderen Reich': avg(own.flatMap(p => others(p, foe))),
    };
  });
  for (const key in a) assert.ok(Math.abs(a[key] / b[key] - 1) < 0.08, `${key}: ${Math.round(a[key])} gegen ${Math.round(b[key])}`);
});

test('Rohstoffe: Grundversorgung in jedem Reich, kein Monopol auf einen einzelnen Hafen', () => {
  const makes = (ids, item) => ids.filter(id => ISLANDS[id].produce[item]);
  for (const realm of Object.keys(REALMS)) for (const item of ['holz', 'fisch', 'getreide', 'proviant']) assert.ok(makes(portsOf(realm), item).length, `${item} in ${realm}`);
  const raw = new Set(Object.values(RECIPES).flatMap(r => Object.keys(r.in)).filter(i => !RECIPES[i]));
  for (const item of raw) assert.ok(makes(Object.keys(ISLANDS), item).length >= 2, item);
});

test('Häfen: Ausfahrten und Umgebung sind frei, die Schutzzonen überschneiden sich nicht', () => {
  for (const isl of MAP.islands) {
    assert.ok(!isBlocked(MAP, isl.port.x, isl.port.y, 40), isl.name);
    for (const s of isl.spawns) {
      assert.ok(!isBlocked(MAP, s.x, s.y, 60), `${isl.name}: Ausfahrt`);
      for (let d = 0; d < 300; d += 20) assert.ok(!isLand(MAP, s.x + Math.sin(s.heading) * d, s.y - Math.cos(s.heading) * d, 20), `${isl.name}: Land vor dem Bug`);
    }
    for (const o of MAP.islands) if (o !== isl) assert.ok(Math.hypot(o.port.x - isl.port.x, o.port.y - isl.port.y) > 2 * SAFE_RADIUS, `${isl.name} und ${o.name}`);
    assert.equal(dangerAt(MAP, isl.port), null, `${isl.name} liegt nicht bei den starken Piraten`);
  }
});

test('Landeplätze: frei, abseits der Häfen und genug für alle Piratennester', () => {
  assert.ok(MAP.coves.length >= NESTS.slots.length + 4, 'Nester wechseln den Ort');
  assert.equal(new Set(MAP.coves.map(c => c.id)).size, MAP.coves.length);
  for (const c of MAP.coves) {
    assert.ok(!isBlocked(MAP, c.landing.x, c.landing.y, 40), c.name);
    assert.ok(nearestPort(MAP, c.landing.x, c.landing.y).dist > SAFE_RADIUS + 200, c.name);
    assert.ok(seaRoute(MAP, MAP.islands[0].port, c.landing).length, c.name);
  }
});

test('Seeweg im Gedächtnis: führt um die Insel, bleibt stabil und wird nach einem Abweg neu gesucht', () => {
  const from = MAP.islands.find(i => i.id === 'port_royal').port, to = MAP.islands.find(i => i.id === 'eichenholm').port, mem = {};
  const { path } = portRoute(MAP, 'port_royal', 'eichenholm');
  assert.ok(path.length > 1, 'Kronland liegt dazwischen');
  const ship = { x: from.x, y: from.y }, first = wayTo(MAP, ship, to, mem), way = mem.way;
  assert.deepEqual([first.x, first.y], [path[0].x, path[0].y]);
  wayTo(MAP, { x: ship.x + 20, y: ship.y }, to, mem);
  assert.equal(mem.way, way, 'nicht in jedem Takt neu');
  wayTo(MAP, MAP.islands.find(i => i.id === 'fischerhuk').port, to, mem);
  assert.notEqual(mem.way, way);
  assert.equal(wayTo(MAP, { x: to.x, y: to.y + 300 }, to, {}), to, 'kurz vor dem Ziel geradeaus');
  assert.equal(nearestHaven(MAP, MAP.islands[3].spawns[1]).id, MAP.islands[3].id);
});

test('Datenbank: Die Migration kennt dieselben Häfen an denselben Stellen', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20270101000000_zwei_reiche.sql', import.meta.url), 'utf8');
  const rows = [...sql.matchAll(/\('(\w+)',\s+'([^']+)',\s+(\d+), (\d+), true\)/g)].map(m => [m[1], m[2], Number(m[3]), Number(m[4])]);
  assert.deepEqual(rows, MAP.islands.map(i => [i.id, i.name, i.port.x, i.port.y]));
});
