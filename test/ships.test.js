// Tests für Schiffsverlust, Versicherung und die Werft (neue Schiffe).
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { createMemoryAccounts, playerError } from '../server/accounts.mjs';
import { startServer, sanitizePortRequest } from '../server/index.mjs';
import { SHIP_TYPES, SHIP_RULES, insuranceCost, insurancePays, resaleValue, insurable, freeCover } from '../src/config/schiffe.js';
import { buildQuote } from '../src/port/shipyard.js';
import { marketRow } from '../src/world/economy.js';
import { islandById } from '../src/world/map.js';

const player = async (gold = 20000) => {
  const acc = createMemoryAccounts();
  await acc.ensurePlayer('u', 'Test');
  acc.players.get('u').gold = gold;
  return { acc, me: () => acc.players.get('u') };
};
const denied = (p, re) => assert.rejects(p, err => re.test(err.player));

test('Schiffstypen passen zu Kampfwerten und Datenbank-Migration', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261224000000_schiffsverlust.sql', import.meta.url), 'utf8');
  for (const [id, t] of Object.entries(SHIP_TYPES)) {
    assert.equal(t.crewMax, Sim.CONFIG.hulls[id].crew);
    assert.ok(insurancePays(id) > insuranceCost(id) && insurancePays(id) + insuranceCost(id) < t.price, 'Versicherungsbetrug lohnt sich nicht');
    if (id === 'fregatte') continue;                 // steht in den älteren Migrationen
    const row = sql.match(new RegExp(`\\('${id}',[^)]*\\)`))[0].match(/\d+/g).map(Number).slice(-4);
    assert.deepEqual(row, [t.crewMax, t.ammoCapacity, t.provisionsCapacity, t.cargoCapacity], id);
  }
});

test('Verlust: Schiff und alles an Bord sind weg, Versicherung zahlt, Schaluppe als Ersatz', async () => {
  const { acc, me } = await player(1000);
  const ship = me().activeShip;
  assert.equal(await acc.loseShip('u', ship), null, 'im Hafen geht nichts verloren');
  await acc.shipAction('u', 'insure', { ship, gold: 525 });
  await denied(acc.shipAction('u', 'insure', { ship, gold: 525 }), /schon versichert/);
  await acc.startSortie('u');
  const r = await acc.loseShip('u', ship, { wins: 1, gold: 50, insurance: 2100 });
  assert.deepEqual([r.payout, r.replaced, r.profile.gold, r.profile.losses, r.profile.wins], [2100, true, 1000 - 525 + 50 + 2100, 1, 1]);
  assert.equal(r.profile.ships.length, 1);
  const s = r.profile.ships[0];
  assert.deepEqual([s.type, s.starter, s.port, s.id === r.profile.activeShip], ['schaluppe', true, 'port_royal', true]);
  assert.ok(!r.profile.items.some(i => i.ship === ship));
  assert.equal(insurable(s), false);
  assert.equal(await acc.loseShip('u', ship), null, 'nicht doppelt');
  assert.ok((await acc.startSortie('u')).ship, 'die Schaluppe ist sofort seetüchtig');
});

test('Werft: kaufen, wechseln und verkaufen', async () => {
  const { acc, me } = await player(2000);
  const first = me().activeShip;
  await denied(acc.shipAction('u', 'buy', { type: 'schwer', name: 'X', gold: 9000 }), /du hast nur 2000/);
  await denied(acc.shipAction('u', 'sell', { ship: first, gold: 1 }), /geschenktes/);
  const r = await acc.shipAction('u', 'buy', { type: 'brigg', name: 'Aurora', gold: 1500 });
  const brigg = r.profile.activeShip;
  assert.equal(r.profile.gold, 500); assert.notEqual(brigg, first);
  assert.equal(r.profile.items.filter(i => i.ship === brigg && i.category === 'munition').reduce((a, i) => a + i.quantity, 0), 168, 'Munition gehört dazu');
  await denied(acc.shipAction('u', 'sell', { ship: first, gold: 1 }), /Übernimm zuerst/);
  await acc.trade('u', { port: 'port_royal', item: 'holz', qty: 5, gold: 10, place: 'hold' });
  await denied(acc.shipAction('u', 'sell', { ship: brigg, gold: 600 }), /Laderaum/);
  await acc.trade('u', { port: 'port_royal', item: 'holz', qty: -5, gold: 10, place: 'hold' });
  assert.equal((await acc.shipAction('u', 'switch', { ship: first })).profile.activeShip, first);
  await denied(acc.shipAction('u', 'switch', { ship: 'fremd' }), /nicht im Hafen/);
  await acc.shipAction('u', 'switch', { ship: brigg });
  const sold = await acc.shipAction('u', 'sell', { ship: brigg, gold: resaleValue({ type: 'brigg', hull: 100, rig: 100 }) });
  assert.deepEqual([sold.profile.gold, sold.profile.ships.length, sold.profile.activeShip], [1100, 1, first]);
  me().gold = 1e6;
  for (let i = 1; i < SHIP_RULES.maxShips; i++) await acc.shipAction('u', 'buy', { type: 'schaluppe', name: 'S', gold: 500 });
  await denied(acc.shipAction('u', 'buy', { type: 'schaluppe', name: 'S', gold: 500 }), /Mehr als 5/);
});

test('Werft-Anfragen werden geprüft', () => {
  assert.deepEqual(sanitizePortRequest({ action: 'ship_buy', shipType: 'brigg', gold: 1 }), { action: 'ship_buy', args: { type: 'brigg' } });
  for (const shipType of ['__proto__', 'galeone', 3, undefined]) assert.equal(sanitizePortRequest({ action: 'ship_buy', shipType }), null);
  assert.equal(sanitizePortRequest({ action: 'ship_switch', ship: 'x'.repeat(65) }), null);
  assert.deepEqual(sanitizePortRequest({ action: 'ship_sell', gold: 99999 }).args, {}, 'den Preis macht der Server');
});

// ------------------------------------------------------------ über das Netzwerk

async function withGuest(fn) {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`), inbox = [];
  ws.on('message', d => { const m = JSON.parse(d); if (m.type !== 'snapshot') inbox.push(m); });
  const next = async type => {
    for (const end = Date.now() + 12000; Date.now() < end; await new Promise(r => setTimeout(r, 10))) {
      const i = inbox.findIndex(m => m.type === type);
      if (i >= 0) return inbox.splice(i, 1)[0];
    }
    throw new Error(`keine Antwort vom Typ ${type}`);
  };
  const ask = msg => { ws.send(JSON.stringify({ type: 'port', ...msg })); return next('port'); };
  const sail = () => { ws.send(JSON.stringify({ type: 'sail' })); return next('sailed'); };
  try {
    const { id } = await next('welcome');
    const ship = () => Sim.getShip(server.world.state, server.world.shipOf(id));
    const sink = () => { const s = ship(); s.structure = 0; s.alive = false; s.cause = 'Rumpf zerbrochen'; s.defeatedAt = server.world.state.time - 10; };
    const enter = port => { const s = ship(), p = islandById(port).port; s.x = p.x; s.y = p.y; };
    const purse = gold => { server.guests.players.get(`gast-${id}`).gold = gold; };
    await fn({ server, ask, sail, next, ship, sink, enter, purse });
  } finally { ws.close(); await server.close(); }
}

test('Im Netzwerk: neues Schiff segelt mit eigenem Rumpf, nach dem Untergang bleibt die alte Fregatte', async () => {
  await withGuest(async ({ server, ask, sail, next, ship, sink, purse }) => {
    purse(5000);
    // 5 Segeltuch liegen vom Start an im Hafenlager
    const rest = 5000 - buildQuote('brigg', item => (item === 'segeltuch' ? 5 : 0), item => marketRow(server.world.economy, 'port_royal', item)).gold;
    let r = await ask({ action: 'ship_buy', shipType: 'brigg' });
    assert.equal(r.profile.gold, rest);
    r = await ask({ action: 'ship_insure' });
    assert.equal(r.profile.gold, rest - insuranceCost('brigg'));
    const gold = r.profile.gold;
    assert.equal((await sail()).error, undefined);
    assert.deepEqual([ship().hull, ship().crewMax, ship().gunsFitted, ship().speedMul], ['brigg', 140, 6, 1.05]);
    sink();
    const d = await next('docked');
    assert.equal(d.outcome, 'niederlage');
    assert.equal(d.lost.payout, insurancePays('brigg')); assert.equal(d.lost.replaced, false);
    assert.equal(d.profile.gold, gold + d.lost.payout);
    assert.deepEqual(d.profile.ships.map(s => s.type), ['fregatte']);
    assert.equal((await sail()).error, undefined, 'und es geht sofort weiter');
  });
});

test('Im Netzwerk: Das erste Schiff ist kostenlos versichert, die Ersatz-Schaluppe nicht', async () => {
  await withGuest(async ({ ask, sail, next, sink }) => {
    const first = (await ask({ action: 'view' })).profile;
    assert.equal(freeCover(first.ships[0]), true);
    assert.match((await ask({ action: 'ship_insure' })).error, /schon versichert/);
    await sail(); sink();
    let d = await next('docked');
    assert.deepEqual([d.lost.payout, d.lost.replaced], [insurancePays('fregatte'), true]);
    assert.equal(d.profile.gold, first.gold + insurancePays('fregatte'));
    assert.equal(freeCover(d.profile.ships[0]), false);
    await sail(); sink();
    d = await next('docked');
    assert.equal(d.lost.payout, 0, 'den Schutz gibt es nur einmal');
    assert.equal(d.profile.gold, first.gold + insurancePays('fregatte'));
  });
});

test('Im Netzwerk: große Schiffe gibt es nicht überall, Wechsel führt in den anderen Hafen, Post zahlt nicht ohne Fahrt', async () => {
  await withGuest(async ({ ask, sail, next, enter, purse }) => {
    purse(30000);
    await sail(); enter('fischerhuk'); await next('docked');
    assert.match((await ask({ action: 'ship_buy', shipType: 'schwer' })).error, /baut keine/);
    const old = (await ask({ action: 'view' })).profile.activeShip;
    await ask({ action: 'ship_buy', shipType: 'schaluppe' });
    await sail(); enter('port_royal'); await next('docked');
    assert.ok((await ask({ action: 'mail', to: 'fischerhuk' })).mail.current);
    const r = await ask({ action: 'ship_switch', ship: old });
    assert.equal(r.port.id, 'fischerhuk');
    await sail(); enter('fischerhuk');
    assert.equal((await next('docked')).mail, 0);
  });
});

test('Fehlt Migration 6, wird das Schiff wie früher abgeschleppt', async () => {
  const token = 'geheimes-token-mit-genug-zeichen';
  const accounts = createMemoryAccounts({ [token]: { id: 'u', name: 'Anne' } });
  accounts.loseShip = async () => { throw Object.assign(playerError('fehlt'), { missing: true }); };
  const server = await startServer({ port: 0, log: () => {}, accounts, world: { npcs: false } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`), got = {};
  const wait = async type => { for (let i = 0; i < 1000 && !got[type]; i++) await new Promise(r => setTimeout(r, 10)); return got[type]; };
  ws.on('message', d => { const m = JSON.parse(d); got[m.type] = m; });
  try {
    const { id } = await wait('welcome');
    ws.send(JSON.stringify({ type: 'auth', token })); await wait('profile');
    ws.send(JSON.stringify({ type: 'sail' })); await wait('sailed');
    const s = Sim.getShip(server.world.state, server.world.shipOf(id));
    s.structure = 0; s.alive = false; s.defeatedAt = server.world.state.time - 10;
    const d = await wait('docked');
    assert.equal(d.outcome, 'niederlage'); assert.equal(d.lost, undefined);
    assert.equal(d.profile.ships[0].type, 'fregatte'); assert.equal(d.profile.losses, 1);
  } finally { ws.close(); await server.close(); }
});
