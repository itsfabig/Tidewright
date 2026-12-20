// Tests für Hafen, Markt und Ausfahrten, ohne echtes Supabase:
// createMemoryAccounts() rechnet mit denselben Regeln wie die SQL-Funktionen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { PORT_RULES, unitPrice, buyTotal, sellTotal, regenStock, seaworthiness } from '../src/port/rules.js';
import { startServer, sanitizePortRequest, REWARDS } from '../server/index.mjs';
import { createWorld, loadoutFromDb, conditionForDb } from '../server/world.mjs';
import { createMemoryAccounts } from '../server/accounts.mjs';

const TOKENS = {
  'token-fabi-xxxxxxxxxxxxxxxx': { id: 'u1', name: 'Fabi' },
  'token-lotte-yyyyyyyyyyyyyyy': { id: 'u2', name: 'Lotte' },
};

async function withServer(opts, fn) {
  const server = await startServer({ port: 0, log: () => {}, ...opts });
  const url = `ws://127.0.0.1:${server.port}/ws`;
  const open = () => new Promise((ok, fail) => {
    const ws = new WebSocket(url), inbox = [];
    ws.on('message', d => inbox.push(JSON.parse(d)));
    ws.once('open', () => ok({ ws, inbox, send: m => ws.send(JSON.stringify(m)) }));
    ws.once('error', fail);
  });
  try { await fn({ server, open }); } finally { await server.close(); }
}

const waitFor = async (inbox, pred, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const i = inbox.findIndex(pred);
    if (i >= 0) return inbox.splice(i, 1)[0];
    await new Promise(r => setTimeout(r, 15));
  }
  throw new Error('Nachricht kam nicht an');
};

/** Anmelden und auf das Profil warten */
async function login(p, token) {
  p.send({ type: 'auth', token });
  return (await waitFor(p.inbox, m => m.type === 'profile' && m.profile)).profile;
}
const port = async (p, msg) => { p.send({ type: 'port', ...msg }); return waitFor(p.inbox, m => m.type === 'port'); };
const onBoard = (profile, type) => profile.items.filter(i => i.type === type && i.ship).reduce((a, i) => a + i.quantity, 0);

test('Preise: knappe Ware ist teurer, Kaufen und sofort Verkaufen lohnt nie', () => {
  const m = { base: 20, stock: 100, target: 100, factor: 1 };
  assert.equal(unitPrice(20, 100, 100), 20);
  assert.ok(unitPrice(20, 20, 100) > 20, 'knapp = teurer');
  assert.ok(unitPrice(20, 400, 100) < 20, 'Überangebot = billiger');
  assert.equal(unitPrice(20, 0, 100), 20 * PORT_RULES.maxFactor, 'nach oben begrenzt');
  for (const q of [1, 10, 50, 99]) {
    const cost = buyTotal(m, q);
    const back = sellTotal({ ...m, stock: m.stock - q }, q);
    assert.ok(back < cost, `${q} Stück: ${cost} bezahlt, ${back} zurück`);
  }
  assert.equal(regenStock(0, 100, 0), 0);
  assert.equal(regenStock(0, 100, PORT_RULES.regenHours), 63, 'nach einer Zeitkonstante 63 % erholt');
  assert.equal(regenStock(300, 100, 1000), 100);
});

test('Seetüchtigkeit: Rumpf, Takelage, Mindestbesatzung und Proviant', () => {
  const ship = { hull: 100, rig: 100, crew: 220, crewMax: 220, status: 'im_hafen' };
  assert.deepEqual(seaworthiness(ship, 5), []);
  assert.equal(seaworthiness(ship, 4).length, 1, '220 Mann brauchen 5 Proviant');
  assert.equal(seaworthiness({ ...ship, hull: 5, crew: 10 }, 5).length, 2);
});

test('Spiellogik: Munitionsvorrat begrenzt Breitseiten, Zustand lässt sich speichern', () => {
  const state = Sim.createState(7);
  const me = Sim.getShip(state, 'player');
  Sim.applyLoadout(me, { hull: 60, rig: 40, crew: 150, ammo: { round: 5, chain: 0, grape: 0 } });
  assert.deepEqual(Sim.shipCondition(me), { hull: 60, rig: 40, crew: 150, ammo: { round: 5, chain: 0, grape: 0 } });
  let shots = 0, noAmmo = 0;
  for (let i = 0; i < 60 * 20; i++) {
    const ev = Sim.step(state, { player: { fire: 'port' } }, 1 / 60);
    shots += ev.filter(e => e.type === 'shot' && e.ship === 'player').length;
    noAmmo += ev.filter(e => e.type === 'noAmmo').length;
  }
  assert.equal(shots, 5, 'nur 5 Kugeln an Bord');
  assert.equal(me.ammoStock.round, 0);
  assert.ok(noAmmo > 0, 'leere Rohre werden gemeldet');
  // Ist eine Sorte alle, wird auf die nächste mit Vorrat umgeladen
  me.ammoStock.chain = 3;
  const ev = Sim.step(state, { player: { fire: 'starboard' } }, 1 / 60);
  assert.equal(ev.find(e => e.type === 'noAmmo').next, 'chain');
  assert.equal(me.loaded.starboard, 'chain');
  // Ohne Vorrat (Einzelspieler, KI) bleibt alles wie bisher
  assert.equal(Sim.getShip(state, 'enemy').ammoStock, null);
  // Nie besser als vorher: ein frisches Schiff mit dem gespeicherten Zustand
  const again = Sim.applyLoadout(Sim.createState(1).ships[0], Sim.shipCondition(me));
  assert.ok(Sim.shipCondition(again).hull <= 60 && Sim.shipCondition(again).rig <= 40);
});

test('Hafen-Anfragen werden streng geprüft', () => {
  assert.deepEqual(sanitizePortRequest({ action: 'trade', item: 'rum', qty: 5 }), { action: 'trade', args: { item: 'rum', qty: 5, buy: false } });
  assert.equal(sanitizePortRequest({ action: 'trade', item: 'rum', qty: 5.5 }), null);
  assert.equal(sanitizePortRequest({ action: 'trade', item: "rum'; drop", qty: 5 }), null);
  assert.equal(sanitizePortRequest({ action: 'trade', item: 'rum', qty: 0 }), null);
  assert.equal(sanitizePortRequest({ action: 'repair', kind: 'hull', pct: 101 }), null);
  assert.equal(sanitizePortRequest({ action: 'gold', amount: 1e9 }), null);
  assert.deepEqual(sanitizePortRequest({ action: 'aid', gold: 5 }), { action: 'aid', args: {} });
});

test('Markt und Werft: kaufen, verkaufen, reparieren mit Planken aus dem Lager, ausrüsten', async () => {
  const acc = createMemoryAccounts();
  await acc.ensurePlayer('u1', 'Fabi');
  let r = await acc.portAction('u1', 'trade', { item: 'rum', qty: 10 });
  assert.equal(r.profile.gold, 500 - 316);
  assert.match(r.message, /10 × Rum für 316 Gold gekauft/);
  assert.equal(r.market.find(m => m.item === 'rum').stock, 110);
  r = await acc.portAction('u1', 'trade', { item: 'rum', qty: -10 });
  assert.equal(r.profile.gold, 500 - 316 + 258);
  await assert.rejects(acc.portAction('u1', 'trade', { item: 'rum', qty: -1 }), e => /nicht genug/.test(e.player));
  await assert.rejects(acc.portAction('u1', 'trade', { item: 'rum', qty: 900 }), e => /nur noch/.test(e.player));
  const gold = (await acc.portState('u1')).profile.gold;

  // Schaden aus einem Gefecht, dann reparieren: 25 % brauchen 3 Planken, 10 liegen im Lager
  const lo = await acc.startSortie('u1');
  await acc.finishSortie('u1', lo.ship, { hull: 75, rig: 100, crew: 200, ammo: { rundkugel: 10 } }, 'niederlage', 0);
  r = await acc.portAction('u1', 'repair', { kind: 'hull', pct: 100 });
  assert.equal(r.profile.ships[0].hull, 100);
  assert.equal(r.profile.gold, gold - 25, 'nur Arbeitslohn, Planken aus dem Lager');
  assert.equal(r.profile.items.find(i => i.type === 'planken').quantity, 7);
  assert.equal(onBoard(r.profile, 'rundkugel'), 10, 'verschossene Munition ist weg');

  // Auffüllen: Platz an Bord ist begrenzt, Fehlendes wird gekauft
  r = await acc.portAction('u1', 'load', { item: 'rundkugel', qty: 1000, buy: true });
  assert.equal(['rundkugel', 'kettenkugel', 'kartaetsche'].reduce((a, t) => a + onBoard(r.profile, t), 0), 400);
  await assert.rejects(acc.portAction('u1', 'load', { item: 'rundkugel', qty: 1, buy: true }), e => /kein Platz/.test(e.player));
  await assert.rejects(acc.portAction('u1', 'load', { item: 'rum', qty: 1 }), e => /nur Munition und Proviant/.test(e.player));
  r = await acc.portAction('u1', 'hire', { count: 50 });
  assert.equal(r.profile.ships[0].crew, 220);
});

test('Notversorgung nur für arme Kapitäne, danach wieder seetüchtig', async () => {
  const acc = createMemoryAccounts();
  await acc.ensurePlayer('u1', 'Fabi');
  await assert.rejects(acc.portAction('u1', 'aid'), e => /weniger als 50 Gold/.test(e.player));
  const lo = await acc.startSortie('u1');
  await acc.finishSortie('u1', lo.ship, { hull: 0, rig: 3, crew: 20, ammo: {} }, 'niederlage', 0);
  const p = acc.players.get('u1');
  p.gold = 10;
  p.items = p.items.filter(i => i.type !== 'proviant');
  await assert.rejects(acc.startSortie('u1'), e => /Rumpf nur 0 %/.test(e.player));
  const r = await acc.portAction('u1', 'aid');
  assert.deepEqual([r.profile.ships[0].hull, r.profile.ships[0].rig, r.profile.ships[0].crew], [25, 25, 66]);
  assert.equal(r.profile.gold, 10, 'kostenlos');
  assert.ok(await acc.startSortie('u1'));
});

test('Welt: Ausfahrt übernimmt den gespeicherten Zustand und meldet ihn am Ende', () => {
  const results = [];
  const w = createWorld({ onResult: r => results.push(r) });
  w.join(1);
  const sortie = { userId: 'u1', shipId: 's1' };
  w.equip(1, loadoutFromDb({ hull: 50, rig: 80, crew: 100, ammo: { rundkugel: 16, kettenkugel: 0, kartaetsche: 0 } }), sortie);
  const ship = Sim.getShip(w.state, 'a');
  assert.deepEqual(Sim.shipCondition(ship), { hull: 50, rig: 80, crew: 100, ammo: { round: 16, chain: 0, grape: 0 } });
  assert.equal(w.snapshot().slots[0].sortie, true);
  Sim.getShip(w.state, 'b').structure = 0;
  for (let i = 0; i < 5; i++) w.tick();
  assert.equal(results.length, 1);
  assert.equal(results[0].ships[0].sortie, sortie);
  assert.deepEqual(conditionForDb(results[0].ships[0].ship).ammo, { rundkugel: 16, kettenkugel: 0, kartaetsche: 0 });
  assert.equal(w.sortieOf(1), null, 'Ausfahrt endet mit dem Gefecht');
});

test('Server: im Hafen handeln, auslaufen, Schaden und Munition werden gespeichert', async () => {
  const accounts = createMemoryAccounts(TOKENS);
  await withServer({ accounts }, async ({ server, open }) => {
    const a = await open();
    await login(a, 'token-fabi-xxxxxxxxxxxxxxxx');
    let r = await port(a, { action: 'view' });
    assert.equal(r.port.name, 'Port Royal');
    assert.ok(r.market.length >= 10);
    r = await port(a, { action: 'trade', item: 'zucker', qty: 5 });
    assert.match(r.message, /5 × Zucker/);
    r = await port(a, { action: 'trade', item: 'zucker', qty: 99999 });
    assert.match(r.error, /Ungültig/);

    // Im Hafen steuert man nicht
    const x0 = Sim.getShip(server.world.state, 'a').rudderInput;
    a.send({ type: 'input', cmd: { rudder: 1 } });
    await new Promise(ok => setTimeout(ok, 60));
    assert.equal(Sim.getShip(server.world.state, 'a').rudderInput, x0);

    a.send({ type: 'sail' });
    const sailed = await waitFor(a.inbox, m => m.type === 'sailed');
    assert.ok(sailed.profile, sailed.error);
    assert.equal(onBoard(sailed.profile, 'proviant'), 15, '220 Mann essen 5 Proviant');
    r = await port(a, { action: 'view' });
    assert.match(r.error, /auf See/);

    // Gefecht: 20 Kugeln verschossen, Rumpf beschädigt, Gegner sinkt
    const me = Sim.getShip(server.world.state, 'a');
    me.ammoStock.round -= 20;
    me.structure = me.structureMax * 0.5;
    Sim.getShip(server.world.state, 'b').structure = 0;
    const done = await waitFor(a.inbox, m => m.type === 'profile' && m.reward);
    assert.deepEqual(done.reward, { won: true, gold: REWARDS.winVsAI });
    const ship = done.profile.ships[0];
    assert.equal(ship.status, 'im_hafen');
    assert.equal(ship.hull, 75, 'Struktur 50 %, Panzerung voll');
    assert.equal(onBoard(done.profile, 'rundkugel'), 180);
    r = await port(a, { action: 'repair', kind: 'hull', pct: 25 });
    assert.equal(r.profile.ships[0].hull, 100);
    a.ws.close();
  });
});

test('Server: wer während der Ausfahrt geht, behält den Schaden', async () => {
  const accounts = createMemoryAccounts(TOKENS);
  await withServer({ accounts }, async ({ server, open }) => {
    const a = await open(), b = await open();
    await login(a, 'token-fabi-xxxxxxxxxxxxxxxx');
    a.send({ type: 'sail' });
    await waitFor(a.inbox, m => m.type === 'sailed' && m.profile);
    Sim.getShip(server.world.state, server.world.shipOf(1) ?? 'a').crew = 120;
    a.ws.close();
    for (let i = 0; i < 50 && accounts.players.get('u1').ships[0].status !== 'im_hafen'; i++) await new Promise(ok => setTimeout(ok, 20));
    const s = accounts.players.get('u1').ships[0];
    assert.equal(s.status, 'im_hafen');
    assert.equal(s.crew, 120);
    assert.equal(accounts.players.get('u1').losses, 0, 'Flucht zählt nicht als Niederlage');
    b.ws.close();
  });
});

test('Gastmodus: kein Hafen, Gäste steuern und schießen wie bisher', async () => {
  await withServer({}, async ({ server, open }) => {
    const p = await open();
    await waitFor(p.inbox, m => m.type === 'welcome');
    assert.match((await port(p, { action: 'view' })).error, /nur mit Konto/);
    p.send({ type: 'input', cmd: { rudder: 1 } });
    await new Promise(ok => setTimeout(ok, 60));
    const ship = Sim.getShip(server.world.state, 'a');
    assert.equal(ship.rudderInput, 1);
    assert.equal(ship.ammoStock, null, 'Gäste haben unbegrenzt Munition');
    p.ws.close();
  });
});

test('Server lauscht auf dem gewünschten Port', async () => {
  const probe = await startServer({ port: 0, log: () => {} });
  const free = probe.port;
  await probe.close();
  const server = await startServer({ port: free, log: () => {} });
  assert.equal(server.port, free);
  await server.close();
});
