// Tests für den Zugriff aus der Ferne: In einer Stadt mit eigenem Verwalter
// handelt der Spieler, ohne dort zu liegen. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import * as WS from '../src/craft/workshop.js';
import * as C from '../src/crew/crew.js';
import { startServer } from '../server/index.mjs';
import { createAccounts } from '../server/accounts.mjs';

const settled = async () => { for (let i = 0; i < 4; i++) await new Promise(ok => setImmediate(ok)); };
const FAR = 'eisenfels', HOME = 'port_royal';

/** Gast in Port Royal mit einem Sägewerk in Eisenfels, das ein Verwalter führt */
async function game(world = {}) {
  const server = await startServer({ manual: true, log: () => {}, world: { npcs: false, captains: false, weather: false, ...world } });
  const inbox = [], on = {};
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, on: (type, fn) => { on[type] = fn; }, send: d => inbox.push(JSON.parse(d)), close() {} };
  const id = server.connect(ws), captain = `gast-${id}`;
  const say = async msg => { on.message(JSON.stringify(msg)); await settled(); };
  const ask = async msg => { await say({ type: 'port', ...msg }); return inbox.filter(m => m.type === 'port').at(-1); };
  const ok = async msg => { const v = await ask(msg); assert.equal(v.error, undefined, v.error); return v; };
  await ok({ action: 'view' });
  const all = () => server.workshops.entries.get(captain).all, player = () => server.guests.players.get(captain);
  all().shops.push(WS.createShop(all().nextId++, FAR, 'saegewerk'));
  C.addMember(all().crew, 'verwalter');
  const manager = () => all().crew.list[0];
  manager().shop = all().shops[0].id;
  player().gold = 20000;
  const stock = (port, item) => player().items.filter(i => i.port === port && i.type === item).reduce((a, i) => a + i.quantity, 0);
  const aboard = item => player().items.filter(i => i.ship && i.type === item).reduce((a, i) => a + i.quantity, 0);
  return { server, id, captain, say, ask, ok, all, player, manager, stock, aboard, far: msg => ask({ ...msg, town: FAR }), farOk: msg => ok({ ...msg, town: FAR }) };
}

test('Ferne Stadt: zeigt den Markt dort, das Schiff bleibt im eigenen Hafen', async () => {
  const g = await game();
  const home = await g.ok({ action: 'view' }), away = await g.farOk({ action: 'view' });
  assert.deepEqual(home.towns.map(t => t.port), [FAR]);
  assert.equal(home.port.remote, false);
  assert.equal(away.port.id, FAR);
  assert.equal(away.port.remote, true);
  assert.equal(away.home, HOME);
  assert.notDeepEqual(away.market, home.market);
  assert.deepEqual(away.mail.offers, []);
  assert.equal((await g.ok({ action: 'view' })).port.id, HOME, 'ohne town wieder der eigene Hafen');
});

test('Ferne Stadt: Kaufen und Verkaufen läuft nur über das Hafenlager dort', async () => {
  const g = await game(), market = g.server.world.economy.ports[FAR].stock;
  const before = market.eisen, gold = g.player().gold;
  await g.farOk({ action: 'trade', item: 'eisen', qty: 5, place: 'hold' });
  assert.equal(g.stock(FAR, 'eisen'), 5);
  assert.equal(g.aboard('eisen'), 0, 'nichts springt an Bord');
  assert.equal(g.stock(HOME, 'eisen'), 0);
  assert.equal(Math.round(before - market.eisen), 5);
  assert.ok(g.player().gold < gold);
  const mid = g.player().gold;
  await g.farOk({ action: 'trade', item: 'eisen', qty: -5, place: 'hold' });
  assert.equal(g.stock(FAR, 'eisen'), 0);
  assert.ok(g.player().gold > mid);
  // Ware an Bord liegt nicht dort
  await g.ok({ action: 'trade', item: 'rum', qty: 3, place: 'hold' });
  assert.ok((await g.far({ action: 'trade', item: 'rum', qty: -3, place: 'hold' })).error);
  assert.equal(g.aboard('rum'), 3);
});

test('Ferne Stadt: freie Kapitäne anheuern, mit Marktware und Hafenlager, nie aus dem Laderaum', async () => {
  const g = await game({ captains: true });
  const c = g.server.world.captains.list[0];
  c.port = FAR;
  await g.farOk({ action: 'trade', item: 'eisen', qty: 3, place: 'store' });
  await g.ok({ action: 'trade', item: 'rum', qty: 3, place: 'hold' });
  const hire = cargo => ({ action: 'cap_hire', captain: c.id, to: 'fischerhuk', cargo, sell: false, max: 5000 });
  assert.match((await g.far(hire({ hold: { rum: 3 } }))).error, /Dein Schiff liegt nicht hier/);
  assert.equal(g.aboard('rum'), 3);
  assert.ok((await g.ask(hire({ store: { eisen: 3 } }))).error, 'vom eigenen Hafen aus ist er nicht zu haben');
  const v = await g.farOk(hire({ store: { eisen: 3 }, market: { eisen: 2 } }));
  assert.equal(v.tavern.mine[0].captainId, c.id);
  assert.equal(g.stock(FAR, 'eisen'), 0);
});

test('Ferne Stadt: die Werkstatt lässt sich führen, nur der Laderaum bleibt außen vor', async () => {
  const g = await game(), shop = g.all().shops[0].id;
  await g.farOk({ action: 'trade', item: 'holz', qty: 10, place: 'store' });
  await g.farOk({ action: 'ws_put', shop, item: 'holz', qty: 10 });
  assert.equal(g.all().shops[0].input.holz, 10);
  assert.equal(g.stock(FAR, 'holz'), 0);
  assert.match((await g.far({ action: 'ws_collect', shop, item: 'holz', qty: 5, from: 'input', place: 'hold' })).error, /vor Ort/);
  await g.farOk({ action: 'ws_collect', shop, item: 'holz', qty: 5, from: 'input', place: 'store' });
  assert.equal(g.stock(FAR, 'holz'), 5);
  await g.farOk({ action: 'ws_cash', shop, gold: 100 });
  assert.equal(g.all().shops[0].cash, 100);
  assert.ok((await g.ask({ action: 'ws_cash', shop, gold: 100 })).error, 'aus dem eigenen Hafen heraus weiter nicht');
});

test('Ferne Stadt: Schiffssachen gehen nur vor Ort, ohne arbeitenden Verwalter und auf See geht nichts', async () => {
  const g = await game();
  for (const msg of [{ action: 'repair', kind: 'hull', pct: 10 }, { action: 'ship_buy', shipType: 'brigg' }]) assert.match((await g.far(msg)).error, /in dem dein Schiff liegt/);
  assert.match((await g.ask({ action: 'view', town: 'fischerhuk' })).error, /kein Verwalter/);
  assert.match((await g.ask({ action: 'view', town: { a: 1 } })).error, /kein Verwalter/);
  g.manager().readyAt = Number.MAX_SAFE_INTEGER;                // arbeitet sich ein und vertritt niemanden
  const v = await g.far({ action: 'trade', item: 'eisen', qty: 1, place: 'store' });
  assert.equal(v.left, true);
  g.manager().readyAt = 0;
  await g.farOk({ action: 'view' });
  await g.say({ type: 'sail' });
  assert.ok(g.server.world.shipOf(g.id), 'auf See');
  assert.ok((await g.far({ action: 'trade', item: 'eisen', qty: 1, place: 'store' })).error);
  assert.equal(g.stock(FAR, 'eisen'), 0);
});

test('Supabase: aus der Ferne wird remote_apply gerufen, ohne Migration 11 kommt ein klarer Text', async () => {
  const calls = [];
  let missing = false;
  const web = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    calls.push([req.url.split('/').at(-1), JSON.parse(body)]);
    res.writeHead(missing ? 404 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(missing ? { code: 'PGRST202', message: 'Could not find the function' } : { message: 'ok' }));
  });
  await new Promise(ok => web.listen(0, '127.0.0.1', ok));
  try {
    const store = await createAccounts({ url: `http://127.0.0.1:${web.address().port}`, secret: 'test' });
    const sale = { port: FAR, item: 'eisen', qty: -5, gold: 40, place: 'store', remote: true };
    await store.trade('a', sale);
    await store.workshopApply('a', { version: 3, port: FAR, data: { v: 4 }, take: { hold: {}, store: { holz: 2 } }, remote: true });
    await store.charterStart('a', { id: 'c1', port: FAR, gold: 90, take: { hold: {}, store: {} }, data: { to: HOME }, remote: true });
    assert.deepEqual(calls.map(c => c[0]), ['remote_apply', 'remote_apply', 'remote_apply']);
    const [sold, shop, charter] = calls.map(c => c[1]);
    assert.deepEqual([sold.p_gold, sold.p_take, sold.p_give], [-40, { eisen: 5 }, {}]);
    assert.deepEqual([shop.p_workshop, shop.p_take], [{ version: 3, data: { v: 4 } }, { holz: 2 }]);
    assert.deepEqual([charter.p_charter, charter.p_gold], [{ id: 'c1', data: { to: HOME } }, 90]);
    await assert.rejects(store.workshopApply('a', { version: 3, port: FAR, data: {}, take: { hold: { holz: 1 } }, remote: true }), err => /Hafenlager/.test(err.player));
    missing = true;
    await assert.rejects(store.trade('a', sale), err => /Migration 11/.test(err.player));
  } finally { web.close(); web.closeAllConnections(); }
});
