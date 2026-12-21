// Tests für das Auktionshaus: Angebote, Gesuche, NPC-Käufer und Umladen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createMemoryAccounts, playerError } from '../server/accounts.mjs';
import { createBuyers, sanitizeAuctionRequest, auctionView } from '../server/auction.mjs';
import { startServer } from '../server/index.mjs';
import { AUCTION, GOODS } from '../src/config/wirtschaft.js';
import { listingFee, salesTax, npcLimit } from '../src/port/auction.js';
import { buyTotal, sellTotal } from '../src/port/rules.js';
import * as Eco from '../src/world/economy.js';

const denied = (p, re) => assert.rejects(p, err => re.test(err.player));
const has = (p, item, where) => p.items.filter(i => i.type === item && (where === 'hold' ? i.ship : i.port)).reduce((a, i) => a + i.quantity, 0);
const terms = { port: 'port_royal', hours: 48, max: 10, fee: 2 };

async function two() {
  const acc = createMemoryAccounts();
  for (const id of ['anne', 'bert']) { await acc.ensurePlayer(id, id); acc.players.get(id).gold = 1000; }
  await acc.trade('anne', { port: 'port_royal', item: 'rum', qty: 50, gold: 100, place: 'hold' });
  return { acc, anne: () => acc.players.get('anne'), bert: () => acc.players.get('bert') };
}

test('Angebot: Ware ist hinterlegt, der Käufer zahlt, der Verkäufer bekommt den Erlös ohne Abgabe', async () => {
  const { acc, anne, bert } = await two();
  await denied(acc.auctionPlace('anne', { ...terms, kind: 'sell', item: 'rum', qty: 51, price: 10 }), /nicht genug/);
  assert.equal(anne().gold, 900, 'gescheitert heißt: nichts bezahlt');
  await acc.auctionPlace('anne', { ...terms, kind: 'sell', item: 'rum', qty: 40, price: 20 });
  assert.deepEqual([has(anne(), 'rum', 'hold'), anne().gold], [10, 898]);
  const { orders } = await acc.auctionView('bert'), order = orders[0].id;
  assert.deepEqual([orders[0].owner, orders[0].left, orders[0].mine], ['anne', 40, false]);
  await denied(acc.auctionTake('anne', { order, qty: 1, tax: 3 }), /eigener/);
  await denied(acc.auctionTake('bert', { order, qty: 41, tax: 3 }), /nur noch 40/);
  const r = await acc.auctionTake('bert', { order, qty: 30, tax: 3 });
  assert.deepEqual([bert().gold, has(bert(), 'rum', 'hold'), r.deal.net, anne().gold], [400, 30, 582, 898 + 582]);
  await denied(acc.auctionTake('bert', { order, qty: 0 + 10, tax: 3 }).then(() => acc.auctionTake('bert', { order, qty: 1, tax: 3 })), /nicht mehr/);
  const mine = (await acc.auctionView('anne')).mine[0];
  assert.deepEqual([mine.status, mine.left, mine.earned], ['fertig', 0, 582 + 194]);
});

test('Voller Laderaum: gekaufte Ware kommt ins Hafenlager und lässt sich umladen', async () => {
  const { acc, bert } = await two();
  await acc.auctionPlace('anne', { ...terms, kind: 'sell', item: 'rum', qty: 40, price: 1 });
  await acc.trade('bert', { port: 'port_royal', item: 'holz', qty: 80, gold: 10, place: 'hold' });
  await acc.auctionTake('bert', { order: (await acc.auctionView('bert')).orders[0].id, qty: 40, tax: 3 });
  assert.deepEqual([has(bert(), 'rum', 'hold'), has(bert(), 'rum', 'store')], [0, 40]);
  await denied(acc.moveCargo('bert', { item: 'rum', qty: 21 }), /Platz für 20/);
  await acc.moveCargo('bert', { item: 'rum', qty: 20 });
  await acc.moveCargo('bert', { item: 'holz', qty: -80 });
  assert.deepEqual([has(bert(), 'rum', 'hold'), has(bert(), 'rum', 'store'), has(bert(), 'holz', 'store')], [20, 20, 80]);
  await denied(acc.moveCargo('bert', { item: 'rundkugel', qty: 1 }), /nur Handelswaren/);
});

test('Gesuch: Gold ist hinterlegt, Lieferung kommt ins Hafenlager, der Rest zurück', async () => {
  const { acc, anne, bert } = await two();
  await denied(acc.auctionPlace('bert', { ...terms, kind: 'buy', item: 'rum', qty: 100, price: 10 }), /du hast nur 1000/);
  await acc.auctionPlace('bert', { ...terms, kind: 'buy', item: 'rum', qty: 60, price: 10 });
  assert.equal(bert().gold, 398);
  const order = (await acc.auctionView('anne')).orders[0].id;
  await acc.auctionTake('anne', { order, qty: 50, tax: 3 });
  assert.deepEqual([anne().gold, has(anne(), 'rum', 'hold'), has(bert(), 'rum', 'store')], [900 + 485, 0, 50]);
  await denied(acc.auctionCancel('anne', { order }), /nicht mehr/);
  await acc.auctionCancel('bert', { order });
  assert.equal(bert().gold, 498);
  await denied(acc.auctionCancel('bert', { order }), /nicht mehr/);
});

test('Aufträge gelten nur in ihrem Hafen, laufen ab und sind begrenzt', async () => {
  const { acc, anne, bert } = await two();
  await acc.auctionPlace('anne', { ...terms, kind: 'sell', item: 'rum', qty: 30, price: 5 });
  const order = (await acc.auctionView('bert')).orders[0].id;
  bert().ships[0].port = 'eisenfels';
  await denied(acc.auctionTake('bert', { order, qty: 1, tax: 3 }), /anderen Hafen/);
  acc.auctions.get(order).until = Date.now() - 1;
  assert.equal((await acc.auctionView('bert')).orders.length, 0);
  assert.equal(await acc.auctionExpire(), 1); assert.equal(await acc.auctionExpire(), 0);
  assert.deepEqual([has(anne(), 'rum', 'store'), (await acc.auctionView('anne')).mine[0].status], [30, 'abgelaufen']);
  for (let i = 0; i < 2; i++) await acc.auctionPlace('anne', { ...terms, max: 2, kind: 'sell', item: 'rum', qty: 1, price: 5 });
  await denied(acc.auctionPlace('anne', { ...terms, max: 2, kind: 'sell', item: 'rum', qty: 1, price: 5 }), /Mehr als 2/);
  // Verlässt ein Gast das Spiel, verschwinden seine Aufträge
  acc.players.delete('anne');
  assert.equal((await acc.auctionOffers()).length, 0);
});

test('NPC-Käufer: nehmen das günstigste passende Angebot, die Ware kommt auf die Insel, Wucher bleibt liegen', async () => {
  const { acc, anne } = await two();
  const eco = Eco.createEconomy(), sales = [];
  const buyers = createBuyers({ store: acc, eco: () => eco, onSale: s => sales.push(s) });
  const limit = npcLimit(Eco.marketRow(eco, 'port_royal', 'rum'), 1), stock = eco.ports.port_royal.stock.rum;
  await acc.auctionPlace('anne', { ...terms, kind: 'sell', item: 'rum', qty: 10, price: Math.ceil(limit) + 1 });
  for (let i = 0; i < 50; i++) await buyers.round();
  assert.equal(sales.length, 0, 'zu teuer');
  await acc.auctionPlace('anne', { ...terms, kind: 'sell', item: 'rum', qty: 20, price: Math.floor(limit * 0.8) });
  const gold = anne().gold;
  for (let i = 0; i < 100; i++) await buyers.round();
  const n = sales.reduce((a, s) => a + s.qty, 0);
  assert.equal(n, 20); assert.equal(sales.at(-1).left, 0);
  assert.equal(eco.ports.port_royal.stock.rum, stock + 20);
  assert.equal(anne().gold, gold + sales.reduce((a, s) => a + s.gold - salesTax(s.gold), 0));
});

test('Auf dem Markt kaufen und im selben Hafen wieder loswerden lohnt nie, egal in welchen Mengen', () => {
  for (const port of Object.keys(Eco.createEconomy().ports)) for (const item of Object.keys(GOODS)) for (const fill of [0.3, 1, 3]) for (const share of [0.5, 1]) {
    const row = Eco.marketRow(Eco.createEconomy(), port, item), full = Math.floor(row.target * fill), n = Math.min(1000, Math.floor(full * share));
    const cost = buyTotal({ ...row, stock: full }, n);
    let market = 0, npc = 0;
    for (let s = full - n; s < full;) {
      const q = Math.min(5, full - s), m = { ...row, stock: s }, price = Math.floor(npcLimit(m, q));
      market += sellTotal(m, q); npc += price * q - salesTax(price * q); s += q;
    }
    assert.ok(market < cost && npc < cost, `${item} in ${port}: ${cost} bezahlt, Markt ${market}, NPC ${npc}`);
  }
});

test('Anfragen werden geprüft, Gebühr und Abgabe macht der Server', () => {
  const ok = { action: 'ah_place', kind: 'sell', item: 'rum', qty: 5, price: 20 };
  assert.deepEqual(sanitizeAuctionRequest({ ...ok, fee: 0, max: 99 }), { action: 'ah_place', args: { kind: 'sell', item: 'rum', qty: 5, price: 20 } });
  for (const bad of [{ kind: 'x' }, { item: '__proto__' }, { qty: 0 }, { qty: 1.5 }, { qty: AUCTION.maxQty + 1 }, { price: 0 }, { price: '20' }]) {
    assert.equal(sanitizeAuctionRequest({ ...ok, ...bad }), null, JSON.stringify(bad));
  }
  assert.equal(sanitizeAuctionRequest({ action: 'ah_take', order: 'a-1', qty: -1 }), null);
  assert.equal(sanitizeAuctionRequest({ action: 'ah_cancel', order: { a: 1 } }), null);
  assert.equal(sanitizeAuctionRequest({ action: 'cargo', item: 'rum', qty: 0 }), null);
  assert.equal(listingFee(1, 1), 1); assert.equal(listingFee(100, 20), 40);
});

test('Fehlt Migration 7, bleibt der Hafen offen und die NPC-Käufer hören auf zu fragen', async () => {
  let asked = 0;
  const miss = async () => { asked++; throw Object.assign(playerError('Migration fehlt'), { missing: true }); };
  const store = { auctionView: miss, auctionExpire: miss };
  assert.equal((await auctionView(store, 'x')).unavailable, 'Migration fehlt');
  const buyers = createBuyers({ store, eco: () => Eco.createEconomy() });
  await buyers.round(); await buyers.round();
  assert.equal(asked, 2);
});

test('Im Netzwerk: zwei Gäste handeln, der Verkäufer bekommt sofort Bescheid', async () => {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false } });
  const join = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`), inbox = [];
    ws.on('message', d => { const m = JSON.parse(d); if (m.type !== 'snapshot') inbox.push(m); });
    const next = async type => {
      for (const end = Date.now() + 8000; Date.now() < end; await new Promise(r => setTimeout(r, 10))) {
        const i = inbox.findIndex(m => m.type === type);
        if (i >= 0) return inbox.splice(i, 1)[0];
      }
      throw new Error(`keine Antwort vom Typ ${type}`);
    };
    await next('welcome');
    return { ws, next, ask: msg => { ws.send(JSON.stringify({ type: 'port', ...msg })); return next('port'); } };
  };
  const a = await join(), b = await join();
  try {
    await a.ask({ action: 'trade', item: 'rum', qty: 5, place: 'hold' });
    let r = await a.ask({ action: 'ah_place', kind: 'sell', item: 'rum', qty: 5, price: 30 });
    assert.match(r.message, /angeboten/);
    const purse = r.profile.gold;
    r = await b.ask({ action: 'view' });
    r = await b.ask({ action: 'ah_take', order: r.auction.orders[0].id, qty: 5 });
    assert.equal(r.error, undefined); assert.equal(r.auction.orders.length, 0); assert.equal(has(r.profile, 'rum', 'hold'), 5);
    const n = await a.next('notice');
    assert.match(n.text, /5 Rum für 145 Gold/); assert.equal(n.gold, purse + 145);
  } finally { a.ws.close(); b.ws.close(); await server.close(); }
});
