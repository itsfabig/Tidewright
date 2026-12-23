// Tests der Tagesaufträge, des Geleitschutzes und des Treibguts.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as Sim from '../src/sim/index.js';
import { rollDaily, progress, restoreDaily, dayOf, nextReset, titleOf } from '../src/pve/daily.js';
import { DAILY, CONVOY } from '../src/config/pve.js';
import { GOODS } from '../src/config/wirtschaft.js';
import { PIRATE_TYPES } from '../server/npc.mjs';
import { createWorld } from '../server/world.mjs';
import { startServer, sanitizePortRequest } from '../server/index.mjs';
import { createMemoryAccounts } from '../server/accounts.mjs';
import { MAP, islandById } from '../src/world/map.js';

const DAY = 86400000;
const seeded = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const goodsValue = goods => Object.entries(goods).reduce((a, [i, n]) => a + GOODS[i].base * n, 0);

test('Tagesaufträge: drei pro Tag, passend zum Schiff, mehr Ware als Gold', () => {
  for (const hull of ['schaluppe', 'brigg', 'fregatte', 'schwer']) for (let seed = 1; seed < 30; seed++) {
    const all = {};
    assert.equal(rollDaily(all, { now: 5 * DAY, port: 'port_royal', hull, random: seeded(seed) }), true);
    const { list } = all.daily;
    assert.equal(list.length, 3);
    assert.deepEqual(list.slice(0, 2).map(j => j.type), ['jagd', 'geleit']);
    assert.notEqual(list[1].to, list[1].from);
    if (hull === 'schaluppe') assert.equal(list[2].type, 'bergung');
    for (const j of list) assert.ok(goodsValue(j.goods) > j.gold, `${titleOf(j)}: ${j.gold} G, Ware ${goodsValue(j.goods)}`);
    assert.equal(new Set(list.map(j => Object.keys(j.goods)[0])).size, 3, 'jede Belohnung eine andere Ware');
  }
});

test('Tagesaufträge: am nächsten Tag neue, nicht abgeholte Belohnungen bleiben', () => {
  const all = {}, o = { port: 'port_royal', hull: 'fregatte', random: seeded() }, t = 5 * DAY + 12 * 3600000;
  rollDaily(all, { ...o, now: t });
  assert.equal(rollDaily(all, { ...o, now: t + 3600000 }), false, 'derselbe Tag');
  assert.equal(dayOf(nextReset(t)), dayOf(t) + 1);
  assert.equal(dayOf(nextReset(t) - 1), dayOf(t));
  const [a, b] = all.daily.list;
  a.done = true; b.done = b.paid = true;
  rollDaily(all, { ...o, now: nextReset(t) });
  assert.equal(all.daily.list.length, 4);
  assert.equal(all.daily.list[0].id, a.id);
  assert.equal(new Set(all.daily.list.map(j => j.id)).size, 4);
  assert.equal(rollDaily(all, { ...o, now: t }), false, 'eine zurückgestellte Uhr bringt nichts');
});

test('Tagesaufträge: Fortschritt zählt richtig und Gespeichertes wird geprüft', () => {
  const d = { day: 1, nextId: 5, list: [
    { id: 1, type: 'jagd', goal: 2, n: 0 }, { id: 2, type: 'stark', goal: 1, n: 0, tier: 3 },
    { id: 3, type: 'bergung', goal: 10, n: 0 }, { id: 4, type: 'geleit', goal: 1, n: 0, from: 'port_royal', to: 'eichenholm' }] };
  assert.deepEqual(progress(d, { win: 1 }).map(j => j.id), [1]);
  assert.deepEqual(progress(d, { win: 4 }).map(j => [j.id, j.done]), [[1, true], [2, true]]);
  assert.deepEqual(progress(d, { win: 4 }), [], 'erledigt ist erledigt');
  assert.equal(progress(d, { loot: 25 })[0].n, 10);
  assert.deepEqual(progress(d, { convoy: 9 }), []);
  assert.equal(progress(d, { convoy: 4 })[0].done, true);

  const back = restoreDaily(JSON.parse(JSON.stringify(d)));
  assert.deepEqual(back.list.map(j => [j.id, j.type, j.n, j.done]), [[1, 'jagd', 2, true], [2, 'stark', 1, true], [3, 'bergung', 10, true], [4, 'geleit', 1, true]]);
  assert.equal(restoreDaily(null), null);
  assert.equal(restoreDaily({ day: 1, list: [{ id: 1, type: 'quatsch', goal: 1 }, { id: 2, type: 'geleit', goal: 1, from: 'x', to: 'y' }] }).list.length, 0);
});

test('Hafen-Anfragen für Tagesaufträge werden geprüft', () => {
  assert.deepEqual(sanitizePortRequest({ action: 'daily_claim', id: 3 }), { action: 'daily_claim', args: { id: 3 } });
  assert.deepEqual(sanitizePortRequest({ action: 'daily_convoy', id: 3, on: true }), { action: 'daily_convoy', args: { id: 3, on: true } });
  for (const bad of [{ action: 'daily_claim' }, { action: 'daily_claim', id: '3' }, { action: 'daily_convoy', id: 1 }, { action: 'daily_x', id: 1 }]) assert.equal(sanitizePortRequest(bad), null);
});

test('Kopfgeld und Treibgut steigen mit der Stufe', () => {
  const list = Object.values(PIRATE_TYPES);
  for (let i = 1; i < list.length; i++) for (const k of ['bounty', 'loot']) assert.ok(list[i][k] > list[i - 1][k], `${list[i].label}: ${k}`);
});

test('Treibgut: Kugeln ersetzen nur Verschossenes, Wertvolles kommt zuerst in den Laderaum', () => {
  const w = createWorld({ random: seeded(), npcs: false, weather: false });
  w.join(1);
  const s = Sim.getShip(w.state, w.launch(1, 'port_royal', { cargoCap: 10, loadout: { hull: 100, rig: 100, crew: 200, ammo: { round: 100, chain: 20, grape: 20 } } }));
  s.ammoStock.round = 70;
  w.state.crates.push({ id: 99, x: s.x, y: s.y, items: { planken: 8, zigarren: 6, rundkugel: 60 }, until: 1e9 });
  for (let i = 0; i < 12; i++) w.tick();
  assert.equal(s.ammoStock.round, 100);
  assert.deepEqual(w.holdOf(1).items, { zigarren: 6, planken: 4 });
});

/** Welt mit einem Spieler, der sofort mit Geleit ausläuft */
function convoyWorld() {
  const ends = [];
  const w = createWorld({ random: seeded(), npcs: false, weather: false, onConvoy: e => ends.push(e) });
  w.join(1);
  const me = Sim.getShip(w.state, w.launch(1, 'port_royal'));
  const c = Sim.getShip(w.state, w.convoys.launch(1, { job: 7, from: 'port_royal', to: 'eichenholm' }));
  const run = seconds => { for (let i = 0; i < seconds * 60 && !ends.length; i++) { stay?.(); w.tick(); } };
  let stay = null;
  return { w, me, c, ends, run, hold: fn => { stay = fn; } };
}

test('Geleit: Der Händler segelt zum Ziel, und es zählt nur, wer bei ihm bleibt', () => {
  for (const near of [true, false]) {
    const { w, me, c, ends, run, hold } = convoyWorld();
    assert.equal(c.team, me.team);
    assert.equal(w.convoys.launch(1, { job: 7, from: 'port_royal', to: 'eichenholm' }), null, 'nur einer gleichzeitig');
    assert.equal(w.snapshotFor(1).state.ships.find(s => s.id === c.id).mine, true);
    // Das eigene Schiff wird einfach mitgeführt (weit genug vom Hafen, damit es nicht einläuft)
    hold(() => { me.x = near ? c.x + (c.x < MAP.center.x ? 400 : -400) : MAP.center.x; me.y = near ? c.y + 300 : MAP.center.y; me.speed = 0; });
    if (!near) CONVOY.guard = 300;
    try { run(900); } finally { CONVOY.guard = 1200; }
    assert.deepEqual(ends, [near ? { playerId: 1, job: 7, ok: true, reason: null } : { playerId: 1, job: 7, ok: false, reason: 'allein' }]);
    assert.ok(!Sim.getShip(w.state, c.id), 'er ist eingelaufen');
  }
});

test('Geleit: Sinkt der Händler, ist der Versuch vorbei. Geht der Spieler, verschwindet er', () => {
  const a = convoyWorld();
  a.c.crew = 0; a.run(5);
  assert.deepEqual(a.ends, [{ playerId: 1, job: 7, ok: false, reason: 'verloren' }]);
  const b = convoyWorld();
  b.w.leave(1); b.run(1);
  assert.equal(b.ends.length, 0);
  assert.ok(!Sim.getShip(b.w.state, b.c.id));
});

/** Angemeldeter Spieler ohne Netzwerk. ask(msg): Hafen-Aktion, Antwort abwarten */
async function player() {
  const accounts = createMemoryAccounts({ t: { id: 'a', name: 'Anna' } });
  const server = await startServer({ manual: true, accounts, log: () => {}, world: { npcs: { traders: [], pirates: ['schaluppe'] }, weather: false, random: seeded() } });
  const inbox = [], ws = Object.assign(new EventEmitter(), { OPEN: 1, readyState: 1, bufferedAmount: 0, send: t => inbox.push(JSON.parse(t)), close() {} });
  const id = server.connect(ws);
  const next = async type => {
    for (let i = 0; i < 200; i++) {
      const k = inbox.findIndex(m => m.type === type);
      if (k >= 0) return inbox.splice(k, 1)[0];
      await new Promise(setImmediate);
    }
    throw new Error(`keine Antwort vom Typ ${type}`);
  };
  const tell = msg => ws.emit('message', JSON.stringify(msg));
  tell({ type: 'auth', token: 't' });
  await next('profile');
  return { server, accounts, id, next, tell, ask: msg => { tell({ type: 'port', ...msg }); return next('port'); } };
}

test('Auf dem Server: Sieg zählt, die Belohnung kommt genau einmal und wird gespeichert', async () => {
  const { server, accounts, id, next, tell, ask } = await player();
  const first = await ask({ action: 'view' }), job = first.workshop.daily.list[0];
  assert.equal(job.type, 'jagd');
  assert.match((await ask({ action: 'daily_claim', id: job.id })).error, /noch nicht erfüllt/);
  tell({ type: 'sail' });
  assert.equal((await next('sailed')).daily.list.length, 3);
  const me = server.world.shipOf(id);
  for (let k = 0; k < job.goal; k++) {
    let p;
    for (let i = 0; i < 200 && !p; i++) { server.advance(1); p = server.world.state.ships.find(s => s.kind === 'pirate' && s.alive); }
    p.lastHitBy = me; p.lastHitAt = server.world.state.time; p.crew = 0;
    server.advance(0.5);
  }
  assert.equal(server.daily.of('a').list[0].done, true);
  assert.match((await next('daily')).text, job.goal === 1 ? /geschafft/ : /1 von/);
  const s = Sim.getShip(server.world.state, me), port = islandById('port_royal').port;
  s.x = port.x; s.y = port.y;
  server.advance(0.5);
  const home = await next('docked');
  assert.equal(home.gold, PIRATE_TYPES.schaluppe.bounty * job.goal);
  const got = await ask({ action: 'daily_claim', id: job.id });
  assert.equal(got.profile.gold, home.profile.gold + job.gold);
  const [item, n] = Object.entries(job.goods)[0], store = p => p.items.filter(i => i.type === item && i.port === 'port_royal').reduce((a, i) => a + i.quantity, 0);
  assert.equal(store(got.profile), store(home.profile) + n);
  assert.match((await ask({ action: 'daily_claim', id: job.id })).error, /schon abgeholt/);
  assert.equal(accounts.players.get('a').workshop.data.daily.list[0].paid, true);
});

test('Auf dem Server: Der Händler läuft nur aus seinem Hafen und nur auf Wunsch mit aus', async () => {
  const { server, id, next, tell, ask } = await player();
  const job = (await ask({ action: 'view' })).workshop.daily.list.find(j => j.type === 'geleit');
  assert.equal(job.from, 'port_royal');
  assert.equal(server.daily.convoyFrom('a', 'port_royal'), null);
  assert.match((await ask({ action: 'daily_convoy', id: job.id, on: true })).message, /bereit/);
  assert.equal(server.daily.convoyFrom('a', job.to), null);
  tell({ type: 'sail' });
  await next('sailed');
  const u = server.world.convoys.of(id);
  assert.equal(u.dest, job.to);
  Sim.getShip(server.world.state, u.shipId).crew = 0;
  server.advance(0.5);
  assert.equal((await next('daily')).bad, true);
  const after = server.daily.of('a').list.find(j => j.id === job.id);
  assert.deepEqual([after.done, after.on], [false, false], 'neuer Versuch möglich');
});
