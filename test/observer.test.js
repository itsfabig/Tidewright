// Tests des Beobachter-Modus (God Mode): Zugang, Weltübersicht, Verlauf,
// Ereignis-Liste und ein echter Durchlauf über WebSocket.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { MAP } from '../src/world/map.js';
import { createWorld } from '../server/world.mjs';
import { createObserver, adminAccess, OBSERVER_RULES } from '../server/observer.mjs';
import { startServer } from '../server/index.mjs';

const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const runTicks = (world, n) => { for (let i = 0; i < n; i++) world.tick(); };

test('Zugang: mit Schlüssel nur mit dem richtigen, ohne Schlüssel nur lokal', () => {
  const key = adminAccess('geheim', '0.0.0.0');
  assert.equal(key.mode, 'key');
  assert.ok(key.check('geheim'));
  assert.ok(key.check(' geheim '));
  assert.ok(!key.check('falsch'));
  assert.ok(!key.check(''));
  assert.ok(!key.check(undefined));
  assert.equal(adminAccess('', '127.0.0.1').mode, 'open');
  assert.equal(adminAccess('', 'localhost').mode, 'open');
  const off = adminAccess('', '0.0.0.0');
  assert.equal(off.mode, 'off');
  assert.ok(!off.check('irgendwas'));
});

test('Übersicht: alle Schiffe, jeder Laderaum, Rollen der NPCs und Spieler', () => {
  let ev = [];
  const world = createWorld({ random: seeded(3), onEvents: list => ev.push(...list) });
  world.join(1, 'Fabi');
  world.launch(1, 'port_royal', { name: 'Fabi', cargo: { tuch: 12 }, cargoCap: 100 });
  runTicks(world, 60 * 40);                  // 40 Sekunden: Händler und Piraten laufen aus
  const obs = createObserver({ world });
  const god = obs.godView(c => ({ role: 'spieler', captain: c.name }));
  assert.equal(god.type, 'god');
  assert.equal(god.state.ships.length, world.state.ships.length, 'alle Schiffe, egal wie weit weg');
  for (const s of god.state.ships) {
    assert.ok(god.holds[s.id], `Laderaum von ${s.name}`);
    assert.ok(god.info[s.id]?.role, `Rolle von ${s.name}`);
    assert.equal(s.ai, null, 'kein KI-Gedächtnis im Bild');
  }
  const mine = god.state.ships.find(s => s.kind === 'player');
  assert.deepEqual(god.holds[mine.id].items, { tuch: 12 });
  assert.equal(god.info[mine.id].role, 'spieler');
  const trader = god.state.ships.find(s => s.kind === 'trader');
  assert.equal(god.info[trader.id].role, 'haendler');
  assert.ok(god.info[trader.id].dest, 'Händler haben ein Ziel');
  assert.ok(ev.some(e => e.type === 'npcBought'), 'Händler melden ihren Einkauf');
  // Ereignisse werden lesbar in die Liste übernommen
  obs.worldEvents(ev);
  assert.ok(obs.log.some(e => e.kind === 'handel' && /Ziel/.test(e.text)));
  // Effekte gehen genau einmal raus
  assert.ok(obs.godView().events.length > 0);
  assert.equal(obs.godView().events.length, 0);
});

test('Verlauf: Messpunkte im festen Abstand, begrenzte Länge', () => {
  let now = 1_000_000;
  const world = createWorld({ npcs: false, random: seeded() });
  const obs = createObserver({ world, now: () => now });
  const first = obs.ecoMessage();
  assert.ok(first.sample, 'erster Messpunkt sofort');
  assert.equal(Object.keys(first.ports).length, MAP.islands.length);
  assert.ok(first.ports.port_royal.goods.rum.stock > 0);
  now += 5000;
  assert.equal(obs.ecoMessage().sample, null, 'zu früh für den nächsten');
  now += OBSERVER_RULES.sampleEvery * 1000;
  const s = obs.ecoMessage().sample;
  assert.ok(s);
  assert.equal(s.ports.port_royal.stock.length, s.ports.port_royal.price.length);
  for (let i = 0; i < OBSERVER_RULES.historyLength + 20; i++) obs.sample();
  assert.equal(obs.history.length, OBSERVER_RULES.historyLength);
  // Neue Einträge der Ereignis-Liste kommen nur einmal mit
  obs.note('hafen', 'Test');
  assert.equal(obs.ecoMessage().log.length, 1);
  assert.equal(obs.ecoMessage().log.length, 0);
});

// ------------------------------------------------------------ über das Netzwerk

async function withServer(opts, fn) {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false }, ...opts });
  const open = () => new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`), inbox = [];
    ws.on('message', d => inbox.push(JSON.parse(d)));
    ws.once('open', () => ok({ ws, inbox, send: m => ws.send(JSON.stringify(m)) }));
    ws.once('error', fail);
  });
  try { await fn({ server, open }); } finally { await server.close(); }
}

const waitFor = async (inbox, pred, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const i = inbox.findIndex(pred);
    if (i >= 0) return inbox.splice(i, 1)[0];
    await new Promise(r => setTimeout(r, 15));
  }
  throw new Error('Nachricht kam nicht an');
};

test('Netzwerk: falscher Schlüssel bleibt draußen, richtiger sieht Bots und Handel', async () => {
  await withServer({ adminKey: 'geheim' }, async ({ server, open }) => {
    const admin = await open();
    admin.send({ type: 'admin', key: 'falsch' });
    const no = await waitFor(admin.inbox, m => m.type === 'admin');
    assert.equal(no.ok, false);
    await new Promise(r => setTimeout(r, 120));
    assert.ok(!admin.inbox.some(m => m.type === 'god'), 'ohne Schlüssel keine Weltdaten');

    // Ein Bot stellt sich vor, kauft Rum und läuft aus
    const bot = await open();
    await waitFor(bot.inbox, m => m.type === 'welcome');
    bot.send({ type: 'hello', bot: true, name: 'Bot 1 Anna <b>' });
    bot.send({ type: 'port', action: 'trade', item: 'rum', qty: 10 });
    await waitFor(bot.inbox, m => m.type === 'port' && !m.error);
    bot.send({ type: 'sail' });
    await waitFor(bot.inbox, m => m.type === 'sailed' && m.profile);

    admin.send({ type: 'admin', key: 'geheim' });
    const yes = await waitFor(admin.inbox, m => m.type === 'admin');
    assert.equal(yes.ok, true);
    assert.equal(yes.islands.length, MAP.islands.length);
    assert.ok(yes.goods.some(g => g.id === 'rum'));
    assert.ok(yes.log.some(e => /Bot 1 Anna b kauft in Port Royal: 10 Rum/.test(e.text)), 'Handel steht in der Ereignis-Liste');
    const god = await waitFor(admin.inbox, m => m.type === 'god');
    const ship = god.state.ships.find(s => god.info[s.id].role === 'bot');
    assert.ok(ship, 'Bot-Schiff wird als Bot erkannt');
    assert.match(ship.name, /Bot 1 Anna b/);
    assert.deepEqual(god.holds[ship.id].items, { rum: 10 });
    await waitFor(admin.inbox, m => m.type === 'godEco', 2500);

    // Der Beobachter spielt nicht mit: Hafen und Auslaufen gehen nicht
    admin.send({ type: 'sail' });
    await new Promise(r => setTimeout(r, 120));
    assert.ok(!admin.inbox.some(m => m.type === 'sailed'));
    assert.equal(server.world.state.ships.filter(s => s.kind === 'player').length, 1);
    admin.ws.close(); bot.ws.close();
  });
});

test('Netzwerk: ohne Schlüssel im Heimnetz ist der Beobachter aus', async () => {
  await withServer({ host: '0.0.0.0' }, async ({ open }) => {
    const admin = await open();
    admin.send({ type: 'admin', key: '' });
    const r = await waitFor(admin.inbox, m => m.type === 'admin');
    assert.equal(r.ok, false);
    assert.match(r.error, /ADMIN_SCHLUESSEL/);
    admin.ws.close();
  });
});
