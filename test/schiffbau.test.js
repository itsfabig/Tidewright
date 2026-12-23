// Tests für den Schiffbau: Neubau und Reparatur verbrauchen echtes Material.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startServer, sanitizePortRequest } from '../server/index.mjs';
import { createAccounts } from '../server/accounts.mjs';
import { buildQuote, canBuild } from '../src/port/shipyard.js';
import { PORT_RULES, buyTotal, repairMaterial } from '../src/port/rules.js';
import { SHIP_TYPES, SHIP_RULES, insuranceCost, insurancePays, resaleValue, builtIn } from '../src/config/schiffe.js';
import { GOODS, createEconomy, isCargo, marketRow } from '../src/world/economy.js';

const settled = () => new Promise(r => setTimeout(r, 0));

/** Ein Gast im Hafen von Port Royal, ohne Netzwerk und ohne eigene Uhr */
async function guest(gold = 20000) {
  const server = await startServer({ manual: true, log: () => {}, world: { npcs: false, captains: false } });
  const inbox = [], on = {};
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, on: (type, fn) => { on[type] = fn; }, send: d => inbox.push(JSON.parse(d)), close() {} };
  const id = server.connect(ws), player = () => server.guests.players.get(`gast-${id}`);
  const ask = async msg => {
    const before = inbox.length;
    on.message(JSON.stringify({ type: 'port', ...msg }));
    for (let i = 0; i < 100 && !inbox.slice(before).some(m => m.type === 'port'); i++) await settled();
    return inbox.slice(before).find(m => m.type === 'port');
  };
  player().gold = gold;
  const stock = server.world.economy.ports.port_royal.stock;
  /** Eigene Ware hinlegen: ins Hafenlager oder (ship) an Bord */
  const give = (type, quantity, ship = null) => player().items.push({ type, name: GOODS[type].name, category: GOODS[type].category, quantity, port: ship ? null : 'port_royal', ship });
  const count = type => player().items.filter(i => i.type === type).reduce((a, i) => a + i.quantity, 0);
  return { server, player, ask, stock, give, count };
}

test('Jedes Schiff braucht Rumpfteile, Segeltuch, Tauwerk und Kanonen, große mehr als kleine', () => {
  let last = null;
  for (const t of Object.values(SHIP_TYPES)) {
    assert.deepEqual(Object.keys(t.material).sort(), ['kanone', 'rumpfteile', 'segeltuch', 'tauwerk']);
    for (const [item, n] of Object.entries(t.material)) {
      assert.ok(isCargo(item) && Number.isInteger(n) && n > 0);
      if (last) assert.ok(n >= last.material[item]);
    }
    if (last) assert.ok(t.material.rumpfteile > last.material.rumpfteile && t.price > last.price);
    if (last) assert.ok(t.repair >= last.repair && t.labour > last.labour);
    last = t;
  }
});

test('Weder Versicherung noch Verkauf bringen mehr, als das billigste Material kostet', () => {
  for (const [type, t] of Object.entries(SHIP_TYPES)) {
    const least = Object.entries(t.material).reduce((a, [i, n]) => a + GOODS[i].base * PORT_RULES.minFactor * PORT_RULES.buyMarkup * n, 0) + t.labour;
    assert.ok(least + insuranceCost(type) > insurancePays(type), `${type}: Versenken lohnt sich nicht`);
    assert.ok(least > resaleValue({ type, hull: 100, rig: 100 }), `${type}: Bauen und verkaufen lohnt sich nicht`);
  }
});

test('In einer frischen Welt baut jede Werft ihre Schiffe, etwa zum bisherigen Preis', () => {
  const eco = createEconomy();
  for (const port in eco.ports) for (const [type, t] of Object.entries(SHIP_TYPES)) {
    if (!builtIn(type, port)) continue;
    const q = buildQuote(type, () => 0, item => marketRow(eco, port, item));
    assert.ok(canBuild(q), `${type} in ${port}`);
    assert.ok(q.gold > t.price * 0.9 && q.gold < t.price * 1.25, `${type} in ${port}: ${q.gold}`);
  }
});

test('Nach einer schweren Fregatte kann dieselbe Werft in einer frischen Welt noch jedes kleinere Schiff bauen', () => {
  for (const port of SHIP_TYPES.schwer.ports) {
    const eco = createEconomy(), quote = type => buildQuote(type, () => 0, item => marketRow(eco, port, item));
    for (const [item, n] of Object.entries(quote('schwer').buy)) eco.ports[port].stock[item] -= n;
    for (const type of Object.keys(SHIP_TYPES).filter(t => t !== 'schwer')) assert.ok(canBuild(quote(type)), `${type} in ${port}`);
  }
});

test('Preis: Eigenes Material spart Gold, über die Werft kostet es mehr als am Markt', () => {
  const eco = createEconomy(), row = item => marketRow(eco, 'port_royal', item), need = SHIP_TYPES.brigg.material;
  const all = buildQuote('brigg', () => 0, row), half = buildQuote('brigg', item => (item === 'kanone' ? 1 : 0), row), none = buildQuote('brigg', () => 1000, row);
  assert.deepEqual([all.own, all.buy, all.missing], [{}, need, {}]);
  assert.ok(all.market > Object.entries(need).reduce((a, [i, n]) => a + buyTotal(row(i), n), 0));
  assert.ok(half.gold < all.gold); assert.deepEqual([half.own, half.buy.kanone], [{ kanone: 1 }, need.kanone - 1]);
  assert.deepEqual([none.gold, none.own, none.buy], [SHIP_TYPES.brigg.labour, need, {}]);
  eco.ports.port_royal.stock.kanone = 0.9;
  const q = buildQuote('brigg', () => 0, row);
  assert.deepEqual([canBuild(q), q.missing], [false, { kanone: need.kanone }]);
});

test('Neubau nimmt das Material wirklich vom Markt', async () => {
  const g = await guest(), before = { ...g.stock }, gold = g.player().gold;
  g.player().items = g.player().items.filter(i => i.type !== 'segeltuch');       // Startgeschenk im Hafenlager
  const q = buildQuote('brigg', () => 0, item => marketRow(g.server.world.economy, 'port_royal', item));
  const r = await g.ask({ action: 'ship_buy', shipType: 'brigg', max: q.gold });
  assert.equal(r.error, undefined);
  assert.equal(r.profile.gold, gold - q.gold);
  for (const [item, n] of Object.entries(SHIP_TYPES.brigg.material)) assert.ok(Math.abs(before[item] - n - g.stock[item]) < 1e-9, item);
});

test('Eigenes Material: erst Hafenlager, dann Laderaum, der Rest vom Markt', async () => {
  const g = await guest(), first = g.player().activeShip, need = SHIP_TYPES.brigg.material;
  g.give('rumpfteile', need.rumpfteile - 2); g.give('rumpfteile', 5, first); g.give('kanone', 1, first);
  const before = { ...g.stock };
  const r = await g.ask({ action: 'ship_buy', shipType: 'brigg' });
  assert.equal(r.error, undefined);
  assert.equal(g.count('rumpfteile'), 3); assert.equal(g.count('kanone'), 0);
  assert.equal(g.player().items.find(i => i.type === 'rumpfteile').ship, first, 'das Hafenlager ist zuerst dran');
  assert.equal(g.stock.rumpfteile, before.rumpfteile);
  assert.ok(Math.abs(before.kanone - g.stock.kanone - (need.kanone - 1)) < 1e-9);
});

test('Fehlt Material oder Gold oder ist der Preis gestiegen, passiert nichts', async () => {
  const g = await guest(400), items = structuredClone(g.player().items);
  g.give('kanone', 1); items.push(structuredClone(g.player().items.at(-1)));
  const before = { ...g.stock };
  assert.match((await g.ask({ action: 'ship_buy', shipType: 'brigg' })).error, /du hast nur 400/);
  g.player().gold = 9999;
  assert.match((await g.ask({ action: 'ship_buy', shipType: 'brigg', max: 500 })).error, /teurer geworden/);
  assert.deepEqual(g.stock, before);
  g.stock.rumpfteile = 2;
  assert.match((await g.ask({ action: 'ship_buy', shipType: 'brigg' })).error, /fehlt hier Material: 2 Rumpfteile/);
  assert.equal(g.stock.rumpfteile, 2);
  assert.deepEqual([g.player().items, g.player().ships.length, g.player().gold], [items, 1, 9999]);
});

test('Der Höchstpreis in der Anfrage wird geprüft', () => {
  assert.deepEqual(sanitizePortRequest({ action: 'ship_buy', shipType: 'brigg', max: 1700 }).args, { type: 'brigg', max: 1700 });
  for (const max of [0, -1, 1.5, '9', 1e9]) assert.deepEqual(sanitizePortRequest({ action: 'ship_buy', shipType: 'brigg', max }).args, { type: 'brigg' });
});

test('Reparatur: große Schiffe brauchen mehr Material', async () => {
  assert.deepEqual([repairMaterial(25), repairMaterial(25, 2), repairMaterial(10, 3), repairMaterial(0, 3)], [3, 5, 3, 0]);
  const g = await guest(), ship = g.player().ships[0], per = SHIP_TYPES.brigg.repair;
  Object.assign(ship, { type: 'brigg', hull: 40 });
  const own = g.count('planken'), before = g.stock.planken;
  const r = await g.ask({ action: 'repair', kind: 'hull', pct: 60 });
  assert.equal(r.error, undefined);
  assert.equal(r.profile.ships[0].hull, 100);
  assert.equal(g.count('planken'), 0);
  assert.ok(Math.abs(before - g.stock.planken - (6 * per - own)) < 1e-9, 'der Rest kommt aus dem Lager der Insel');
});

test('Supabase: ship_build und ship_repair mit Material, ohne Migration 12 geht beides weiter', async () => {
  const calls = [];
  let old = false, poor = false;
  const http = createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      const fn = req.url.split('/').at(-1), args = JSON.parse(body);
      calls.push([fn, args]);
      const missing = old && (fn === 'ship_build' || 'p_need' in args);
      if (poor && fn === 'ship_buy') { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ code: 'P0001', message: 'kein Gold' })); }
      res.writeHead(missing ? 404 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(missing ? { code: 'PGRST202', message: `Could not find the function public.${fn}` } : { message: 'ok' }));
    });
  });
  await new Promise(ok => http.listen(0, '127.0.0.1', ok));
  try {
    const store = await createAccounts({ url: `http://127.0.0.1:${http.address().port}`, secret: 'x' });
    const buy = { type: 'brigg', name: 'Aurora', gold: 900, port: 'port_royal' }, take = { store: { kanone: 2 }, hold: {} };
    await store.shipAction('a', 'buy', { ...buy, take });
    assert.deepEqual(calls.pop(), ['ship_build', { p_id: 'a', p_type: 'brigg', p_name: 'Aurora', p_gold: 900, p_max: SHIP_RULES.maxShips, p_take: take }]);
    await store.portAction('a', 'repair', { kind: 'hull', pct: 20, need: 4 });
    assert.deepEqual(calls.pop(), ['ship_repair', { p_id: 'a', p_kind: 'hull', p_pct: 20, p_need: 4 }]);
    old = true;
    calls.length = 0;
    await store.shipAction('a', 'buy', { ...buy, take });
    assert.deepEqual(calls.map(c => c[0]), ['ship_build', 'world_trade', 'ship_buy'], 'Material einzeln abbuchen, dann kaufen');
    assert.deepEqual([calls[1][1].p_item, calls[1][1].p_qty, calls[1][1].p_gold], ['kanone', -2, 0]);
    poor = true; calls.length = 0;
    await assert.rejects(store.shipAction('a', 'buy', { ...buy, take }), err => /kein Gold/.test(err.player));
    assert.deepEqual([calls.at(-1)[0], calls.at(-1)[1].p_qty], ['world_trade', 2], 'das Material kommt zurück');
    poor = false;
    await store.shipAction('a', 'buy', { ...buy, take: { store: {}, hold: {} } });
    assert.equal(calls.pop()[0], 'ship_buy', 'ohne eigenes Material reicht die alte Funktion');
    await store.portAction('a', 'repair', { kind: 'hull', pct: 20, need: 4 });
    assert.deepEqual(calls.pop(), ['ship_repair', { p_id: 'a', p_kind: 'hull', p_pct: 20 }]);
  } finally { await new Promise(ok => { http.closeAllConnections(); http.close(ok); }); }
});
