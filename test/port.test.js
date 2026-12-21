// Tests für Hafen, Markt und Ausfahrten, ohne echtes Supabase:
// createMemoryAccounts() rechnet mit denselben Regeln wie die SQL-Funktionen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { PORT_RULES, unitPrice, buyTotal, sellTotal, regenStock, seaworthiness } from '../src/port/rules.js';
import { startServer, sanitizePortRequest } from '../server/index.mjs';
import { loadoutFromDb, conditionForDb } from '../server/world.mjs';
import { createMemoryAccounts } from '../server/accounts.mjs';
import { islandById } from '../src/world/map.js';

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

test('Preise: volles Lager leer kaufen und in kleinen Mengen zurückverkaufen lohnt nie', () => {
  for (const base of [1, 5, 28, 120]) for (const stock of [30, 100, 300]) for (const share of [0.5, 1]) {
    const m = { base, stock, target: 100, factor: 1 }, n = Math.floor(stock * share), cost = buyTotal(m, n);
    let back = 0;
    for (let s = stock - n; s < stock; s += 5) back += sellTotal({ ...m, stock: s }, Math.min(5, stock - s));
    assert.ok(back < cost, `Grundpreis ${base}, Lager ${stock}, ${n} Stück: ${cost} bezahlt, ${back} zurück`);
  }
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
  assert.deepEqual(sanitizePortRequest({ action: 'trade', item: 'rum', qty: 5 }), { action: 'trade', args: { item: 'rum', qty: 5, buy: false, place: 'hold' } });
  assert.equal(sanitizePortRequest({ action: 'trade', item: 'rum', qty: 5, place: 'store' }).args.place, 'store');
  assert.equal(sanitizePortRequest({ action: 'trade', item: 'gold', qty: 5 }), null, 'nur Waren, die es gibt');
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

test('Laderaum und Fahrten im Speicher-Konto (wie die SQL-Funktionen)', async () => {
  const acc = createMemoryAccounts();
  await acc.ensurePlayer('u1', 'Fabi');
  await assert.rejects(acc.trade('u1', { port: 'port_royal', item: 'rum', qty: 10, gold: 9999, place: 'hold' }), e => /nur 500/.test(e.player));
  await assert.rejects(acc.trade('u1', { port: 'eisenfels', item: 'rum', qty: 1, gold: 1, place: 'hold' }), e => /anderen Hafen/.test(e.player));
  await assert.rejects(acc.trade('u1', { port: 'port_royal', item: 'rundkugel', qty: 1, gold: 1, place: 'hold' }), e => /nur Handelswaren/.test(e.player));
  let r = await acc.trade('u1', { port: 'port_royal', item: 'rum', qty: 90, gold: 300, place: 'hold' });
  assert.equal(r.profile.gold, 200);
  assert.equal(onBoard(r.profile, 'rum'), 90);
  await assert.rejects(acc.trade('u1', { port: 'port_royal', item: 'zucker', qty: 20, gold: 10, place: 'hold' }), e => /nur noch Platz für 10/.test(e.player));

  // Fahrt nach Fischerhuk: unterwegs 30 Zucker erbeutet, Rumpf beschädigt, ein Sieg mit Kopfgeld
  const lo = await acc.startSortie('u1');
  const p = await acc.endVoyage('u1', lo.ship, { port: 'fischerhuk', cond: { hull: 70, rig: 100, crew: 200, ammo: {} }, hold: { rum: 90, zucker: 30 }, wins: 1, gold: 80 });
  assert.equal(p.ships[0].port, 'fischerhuk');
  assert.equal(p.ships[0].hull, 70);
  assert.equal(onBoard(p, 'rum') + onBoard(p, 'zucker'), 100, 'nie mehr als der Laderaum fasst');
  assert.equal(p.wins, 1);
  assert.equal(p.gold, 280);
  assert.equal(await acc.endVoyage('u1', lo.ship, { port: 'fischerhuk', cond: { hull: 100, rig: 100, crew: 220 }, gold: 999 }), null, 'zweimal beenden geht nicht');

  // Besiegt: Ladung weg, Niederlage gezählt, zurück im Heimathafen
  const lo2 = await acc.startSortie('u1');
  const q = await acc.endVoyage('u1', lo2.ship, { port: 'port_royal', cond: { hull: 0, rig: 10, crew: 30, ammo: {} }, hold: {}, lost: true });
  assert.equal(onBoard(q, 'rum'), 0);
  assert.equal(q.losses, 1);
  assert.equal(q.ships[0].port, 'port_royal');
});

test('Zustand aus der Datenbank wird zum Schiff und zurück', () => {
  const lo = loadoutFromDb({ hull: 50, rig: 80, crew: 100, ammo: { rundkugel: 16, kettenkugel: 0, kartaetsche: 0 } });
  const ship = Sim.applyLoadout(Sim.createState(1).ships[0], lo);
  assert.deepEqual(Sim.shipCondition(ship), { hull: 50, rig: 80, crew: 100, ammo: { round: 16, chain: 0, grape: 0 } });
  assert.deepEqual(conditionForDb(ship).ammo, { rundkugel: 16, kettenkugel: 0, kartaetsche: 0 });
});

test('Server mit Konto: kaufen, auslaufen, Schaden und Munition werden beim Anlegen gespeichert', async () => {
  const accounts = createMemoryAccounts(TOKENS);
  await withServer({ accounts, world: { npcs: false } }, async ({ server, open }) => {
    const a = await open();
    await login(a, 'token-fabi-xxxxxxxxxxxxxxxx');
    let r = await port(a, { action: 'view' });
    assert.equal(r.port.name, 'Port Royal');
    assert.ok(r.market.length >= 14);
    r = await port(a, { action: 'trade', item: 'zucker', qty: 5 });
    assert.match(r.message ?? r.error, /5 × Zucker/);
    r = await port(a, { action: 'trade', item: 'zucker', qty: 99999 });
    assert.match(r.error, /Ungültig/);

    a.send({ type: 'sail' });
    const sailed = await waitFor(a.inbox, m => m.type === 'sailed');
    assert.ok(sailed.profile, sailed.error);
    assert.equal(onBoard(sailed.profile, 'proviant'), 15, '220 Mann essen 5 Proviant');
    assert.equal(accounts.players.get('u1').ships[0].status, 'auf_see');

    const me = Sim.getShip(server.world.state, server.world.shipOf(1));
    assert.match(me.name, /Fabi/);
    me.ammoStock.round -= 20;
    me.structure = me.structureMax * 0.5;
    const dest = islandById('eichenholm').port;
    me.x = dest.x; me.y = dest.y;
    const done = await waitFor(a.inbox, m => m.type === 'docked');
    assert.equal(done.port, 'eichenholm');
    const ship = done.profile.ships[0];
    assert.equal(ship.status, 'im_hafen');
    assert.equal(ship.port, 'eichenholm');
    assert.equal(ship.hull, 75, 'Struktur 50 %, Panzerung voll');
    assert.equal(onBoard(done.profile, 'rundkugel'), 180);
    assert.equal(onBoard(done.profile, 'zucker'), 5, 'Ladung kommt mit');
    r = await port(a, { action: 'repair', kind: 'hull', pct: 25 });
    assert.equal(r.profile.ships[0].hull, 100, r.error);
    a.ws.close();
  });
});

test('Server: wer ohne Gefecht geht, beendet die Fahrt ohne Niederlage', async () => {
  const accounts = createMemoryAccounts(TOKENS);
  await withServer({ accounts, world: { npcs: false } }, async ({ server, open }) => {
    const a = await open();
    await login(a, 'token-fabi-xxxxxxxxxxxxxxxx');
    a.send({ type: 'sail' });
    await waitFor(a.inbox, m => m.type === 'sailed' && m.profile);
    Sim.getShip(server.world.state, server.world.shipOf(1)).crew = 120;
    a.ws.close();
    for (let i = 0; i < 50 && accounts.players.get('u1').ships[0].status !== 'im_hafen'; i++) await new Promise(ok => setTimeout(ok, 20));
    const s = accounts.players.get('u1').ships[0];
    assert.equal(s.status, 'im_hafen');
    assert.equal(s.crew, 120);
    assert.equal(accounts.players.get('u1').losses, 0, 'Flucht zählt nicht als Niederlage');
  });
});

test('Gastmodus: Gäste handeln und segeln wie Kontoinhaber, nur ohne Speichern', async () => {
  await withServer({ world: { npcs: false } }, async ({ server, open }) => {
    const p = await open();
    await waitFor(p.inbox, m => m.type === 'welcome');
    const r = await port(p, { action: 'view' });
    assert.equal(r.profile.gold, 500);
    p.send({ type: 'input', cmd: { rudder: 1 } });          // im Hafen: kein Schiff, nichts passiert
    p.send({ type: 'sail' });
    await waitFor(p.inbox, m => m.type === 'sailed' && m.profile);
    p.send({ type: 'input', cmd: { rudder: 1 } });
    await new Promise(ok => setTimeout(ok, 60));
    assert.equal(Sim.getShip(server.world.state, server.world.shipOf(1)).rudderInput, 1);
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
