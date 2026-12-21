// Tests für Warenliste, Produktionsketten und die eigene Werkstatt.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { GOODS, RECIPES, ISLANDS, WORKSHOP } from '../src/config/wirtschaft.js';
import * as WS from '../src/craft/workshop.js';
import * as Eco from '../src/world/economy.js';
import { startServer, sanitizePortRequest } from '../server/index.mjs';
import { createWorld } from '../server/world.mjs';
import { createMemoryAccounts } from '../server/accounts.mjs';

test('Warenliste: 20 bis 25 Waren, jeder Rohstoff auf mindestens zwei Inseln', () => {
  const n = Object.keys(GOODS).length;
  assert.ok(n >= 20 && n <= 25, `${n} Waren`);
  const raw = Object.keys(GOODS).filter(g => !RECIPES[g] && ['nahrung', 'rohstoff', 'handelsware'].includes(GOODS[g].category));
  assert.ok(raw.length >= 6);
  for (const g of raw) {
    const where = Object.keys(ISLANDS).filter(id => ISLANDS[id].produce[g]);
    assert.ok(where.length >= 2, `${g} gibt es nur in ${where.join(', ') || 'keinem Hafen'}`);
  }
  for (const [id, def] of Object.entries(ISLANDS)) {
    for (const item of Object.keys(def.produce)) assert.ok(GOODS[item], `${id} stellt unbekannte Ware ${item} her`);
  }
});

test('Rezepte: Eingänge gibt es, Weiterverarbeitung lohnt sich zum Grundpreis, Ketten sind mehrstufig', () => {
  for (const [item, r] of Object.entries(RECIPES)) {
    assert.ok(GOODS[item], item);
    for (const i of Object.keys(r.in)) assert.ok(GOODS[i], `${item} braucht unbekanntes ${i}`);
    const m = WS.recipeMargin(item);
    assert.ok(m.value > m.cost, `${item}: Wert ${m.value} nicht über ${m.cost}`);
    assert.ok(r.tier >= 1 && r.tier <= WORKSHOP.branches.handwerk.levels.at(-1).tier);
  }
  // Kette Eisen: Holz -> Holzkohle -> Eisen -> Kanone bzw. Rumpfteile (drei Stufen)
  const depth = item => RECIPES[item] ? 1 + Math.max(...Object.keys(RECIPES[item].in).map(depth)) : 0;
  assert.equal(depth('kanone'), 3);
  assert.equal(depth('rumpfteile'), 3);
  assert.equal(depth('kleidung'), 2);
  // Inseln stellen nach demselben Rezept her
  assert.deepEqual(Eco.ISLAND_ECONOMY.eisenfels.produce.find(r => r.item === 'eisen').needs, { eisenerz: 1, holzkohle: 1 });
});

test('Werkstatt: Stufen, Platz, Werkbänke und Zutaten begrenzen Aufträge, Timer füllen das Lager', () => {
  const ws = WS.createWorkshop('eichenholm');
  const plenty = () => 1000;
  assert.deepEqual(WS.effects(ws), { slots: 1, speed: 1, capacity: 100, tier: 1 });
  assert.match(WS.planCraft(ws, 'eisen', 1, 0, plenty).error, /Stufe 2/);
  assert.match(WS.planCraft(ws, 'planken', 1, 0, () => 0).error, /fehlen 1 Holz/);
  assert.match(WS.planCraft(ws, 'planken', 101, 0, plenty).error, /Durchgänge/);
  assert.match(WS.planCraft(ws, 'proviant', 30, 0, plenty).error, /nur noch Platz für 100/);

  const p = WS.planCraft(ws, 'planken', 10, 1000, plenty);
  assert.deepEqual(p.take, { holz: 10 });
  assert.equal(p.job.until, 1000 + 10 * RECIPES.planken.seconds * 1000);
  WS.startJob(ws, p.job);
  assert.match(WS.planCraft(ws, 'tauwerk', 1, 1000, plenty).error, /belegt/);
  assert.equal(WS.storeUsed(ws), 10, 'Platz ist reserviert');

  WS.settle(ws, p.job.until - 1);
  assert.equal(ws.jobs.length, 1);
  const done = WS.settle(ws, p.job.until);
  assert.equal(done.jobs.length, 1);
  assert.deepEqual(ws.store, { planken: 10 });

  // Zeitraffer: zehnmal so schnell
  const fast = WS.planCraft(ws, 'tauwerk', 2, 0, plenty, 10);
  assert.equal(fast.job.until, 2 * RECIPES.tauwerk.seconds * 100);
});

test('Ausbau: kostet Gold und Material, dauert lange, immer nur ein Zweig', () => {
  const ws = WS.createWorkshop('port_royal');
  const lv2 = WORKSHOP.branches.handwerk.levels[1];
  assert.match(WS.planUpgrade(ws, 'handwerk', 0, () => 1000, 10).error, /Gold/);
  assert.match(WS.planUpgrade(ws, 'handwerk', 0, () => 0, 99999).error, /fehlen/);
  const up = WS.planUpgrade(ws, 'handwerk', 0, () => 1000, 99999);
  assert.equal(up.gold, lv2.gold);
  assert.equal(up.upgrade.until, lv2.minutes * 60000);
  ws.upgrade = up.upgrade;
  assert.match(WS.planUpgrade(ws, 'lager', 0, () => 1000, 99999).error, /schon gebaut/);
  WS.settle(ws, up.upgrade.until);
  assert.equal(ws.levels.handwerk, 2);
  assert.equal(WS.effects(ws).tier, 2);
  assert.ok(!WS.planCraft(ws, 'eisen', 1, 0, () => 1000).error, 'Eisen geht jetzt');
  // Lange Timer: höchste Stufen dauern Stunden
  assert.ok(WORKSHOP.branches.werkbank.levels.at(-1).minutes >= 600);
});

test('Gespeicherte Werkstatt: Unsinn wird verworfen', () => {
  assert.equal(WS.restoreWorkshop(null), null);
  const ws = WS.restoreWorkshop({
    port: 'eisenfels', levels: { werkbank: 99, lager: -3, handwerk: 2 },
    jobs: [{ id: 1, item: 'gold', qty: 5, until: 1 }, { id: 2, item: 'planken', qty: 3, batches: 3, until: 5 }],
    store: { planken: 4, gold: 9, rum: -2 },
  });
  assert.deepEqual(ws.levels, { werkbank: WORKSHOP.branches.werkbank.levels.length, lager: 1, handwerk: 2 });
  assert.equal(ws.jobs.length, 1);
  assert.deepEqual(ws.store, { planken: 4 });
  assert.equal(ws.nextJob, 3);
});

test('Werkstatt-Anfragen werden streng geprüft', () => {
  assert.deepEqual(sanitizePortRequest({ action: 'ws_build' }), { action: 'ws_build', args: {} });
  assert.deepEqual(sanitizePortRequest({ action: 'ws_craft', item: 'planken', batches: 3 }), { action: 'ws_craft', args: { item: 'planken', batches: 3 } });
  assert.equal(sanitizePortRequest({ action: 'ws_craft', item: 'holz', batches: 3 }), null, 'Holz hat kein Rezept');
  assert.equal(sanitizePortRequest({ action: 'ws_craft', item: 'planken', batches: 0 }), null);
  assert.equal(sanitizePortRequest({ action: 'ws_craft', item: '__proto__', batches: 1 }), null);
  assert.equal(sanitizePortRequest({ action: 'ws_upgrade', branch: 'turm' }), null);
  assert.deepEqual(sanitizePortRequest({ action: 'ws_collect', item: 'planken', place: 'x' }).args, { item: 'planken', qty: 0, place: 'store' });
  assert.equal(sanitizePortRequest({ action: 'ws_explode' }), null);
});

test('Speicher-Konto: Werkstatt bauen und benutzen wie die SQL-Funktion', async () => {
  const acc = createMemoryAccounts();
  await acc.ensurePlayer('u1', 'Fabi');
  const base = { port: 'port_royal', data: WS.createWorkshop('port_royal'), gold: 250 };
  let r = await acc.workshopApply('u1', { version: 0, ...base, message: 'gebaut' });
  assert.equal(r.workshop.version, 1);
  assert.equal(r.profile.gold, 250);
  await assert.rejects(acc.workshopApply('u1', { version: 0, ...base }), e => /schon eine Werkstatt/.test(e.player));
  await assert.rejects(acc.workshopApply('u1', { version: 1, ...base, port: 'eisenfels' }), e => /anderen Hafen/.test(e.player));
  // Planken aus dem Hafenlager nehmen (Startausstattung: 10), Fehlschlag ändert nichts
  await assert.rejects(acc.workshopApply('u1', { version: 1, ...base, gold: 0, take: { store: { planken: 11 } } }));
  assert.equal((await acc.workshopGet('u1')).version, 1);
  r = await acc.workshopApply('u1', { version: 1, ...base, gold: 0, take: { store: { planken: 4 } }, give: { hold: { tauwerk: 3 } } });
  assert.equal(r.profile.items.find(i => i.type === 'planken' && i.port).quantity, 6);
  assert.equal(r.profile.items.find(i => i.type === 'tauwerk' && i.ship).quantity, 3);
  await assert.rejects(acc.workshopApply('u1', { version: 2, ...base, gold: 0, give: { hold: { rundkugel: 3 } } }), e => /Laderaum/.test(e.player));
});

test('Server: Gast baut eine Werkstatt, stellt Planken her und lädt sie ein', async () => {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false, economySpeed: 100 } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`), inbox = [];
  ws.on('message', d => inbox.push(JSON.parse(d)));
  await new Promise(ok => ws.once('open', ok));
  const waitFor = async (pred, ms = 3000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = inbox.findIndex(pred);
      if (i >= 0) return inbox.splice(i, 1)[0];
      await new Promise(r => setTimeout(r, 15));
    }
    throw new Error('Nachricht kam nicht an');
  };
  const port = async msg => { ws.send(JSON.stringify({ type: 'port', ...msg })); return waitFor(m => m.type === 'port'); };
  try {
    let v = await port({ action: 'view' });
    assert.equal(v.workshop.exists, false);
    assert.equal(v.workshop.buildGold, WORKSHOP.buildGold);
    v = await port({ action: 'ws_craft', item: 'planken', batches: 1 });
    assert.match(v.error, /keine Werkstatt/);

    v = await port({ action: 'ws_build' });
    assert.equal(v.error, undefined);
    assert.equal(v.workshop.exists, true);
    assert.equal(v.workshop.portName, 'Port Royal');
    assert.equal(v.profile.gold, 500 - WORKSHOP.buildGold);

    v = await port({ action: 'trade', item: 'holz', qty: 5, place: 'hold' });
    assert.equal(v.error, undefined);
    v = await port({ action: 'ws_craft', item: 'planken', batches: 5 });
    assert.equal(v.error, undefined, v.error);
    assert.equal(v.workshop.data.jobs.length, 1);
    assert.equal(v.profile.items.filter(i => i.type === 'holz').length, 0, 'Holz ist verbraucht');
    // 5 x 30 s bei hundertfachem Zeitraffer = 1,5 s
    await new Promise(r => setTimeout(r, 1700));
    v = await port({ action: 'view' });
    assert.deepEqual(v.workshop.data.store, { planken: 5 });
    v = await port({ action: 'ws_collect', item: 'planken', qty: 5, place: 'hold' });
    assert.equal(v.error, undefined, v.error);
    assert.deepEqual(v.workshop.data.store, {});
    assert.equal(v.profile.items.find(i => i.type === 'planken' && i.ship).quantity, 5);
  } finally {
    ws.close();
    await server.close();
  }
});

test('NPC-Händler laden auch Teilmengen, statt leer zu fahren', () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const trips = [];
  const world = createWorld({ random, onEvents: list => { for (const e of list) if (e.type === 'npcBought') trips.push(e); } });
  for (let i = 0; i < 20 * 60 * 60; i++) world.tick();
  const loaded = trips.filter(t => Object.keys(t.items).length);
  assert.ok(trips.length >= 10, `${trips.length} Abfahrten`);
  assert.ok(loaded.length >= trips.length * 0.6, `nur ${loaded.length} von ${trips.length} Abfahrten mit Ladung`);
});

test('Fehlt die Datenbank-Migration, zeigt der Hafen trotzdem alles andere', async () => {
  const { workshopView } = await import('../server/workshops.mjs');
  const broken = { workshopGet: async () => { const e = new Error('x'); e.player = 'Migration fehlt'; throw e; } };
  const v = await workshopView(broken, 'u1');
  assert.equal(v.exists, false);
  assert.equal(v.unavailable, 'Migration fehlt');
});
