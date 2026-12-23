// Tests der Stadtaufträge, Postfahrten und der Einführung.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createOrders, mailOffers, mailReward } from '../server/orders.mjs';
import { startServer, sanitizePortRequest } from '../server/index.mjs';
import { ORDERS } from '../src/config/wirtschaft.js';
import * as Eco from '../src/world/economy.js';
import { MAP, islandById } from '../src/world/map.js';
import * as Sim from '../src/sim/index.js';
import { STEPS, advance, bestFreight } from '../src/client/guide.js';

/** Hafen und Ware, die dort nicht hergestellt wird, aber gehandelt */
function shortage(eco, port) {
  const m = Eco.marketView(eco, port).find(g => Eco.isCargo(g.item) && !g.produced && !ORDERS.never.includes(g.item));
  for (const other of Eco.marketView(eco, port)) eco.ports[port].stock[other.item] = other.target * 2;
  eco.ports[port].stock[m.item] = m.target * 0.1;
  return m.item;
}

test('Stadtauftrag: entsteht bei Mangel, zahlt nur für die gesuchte Menge und läuft ab', () => {
  const eco = Eco.createEconomy();
  for (const id of Object.keys(eco.ports)) for (const m of Eco.marketView(eco, id)) eco.ports[id].stock[m.item] = m.target * 2;
  let t = 0;
  const orders = createOrders({ eco: () => eco, now: () => t });
  orders.update();
  assert.equal(orders.view().length, 0, 'ohne Mangel kein Auftrag');

  const item = shortage(eco, 'port_royal');
  t += ORDERS.every;
  orders.update();
  const [o] = orders.view();
  assert.equal(o.port, 'port_royal'); assert.equal(o.item, item);
  assert.ok(o.bonus * o.qty <= ORDERS.maxTotal);

  const part = orders.deliver('port_royal', item, 5);
  assert.deepEqual([part.n, part.gold], [5, 5 * o.bonus]);
  part.undo();
  assert.equal(orders.find('port_royal', item).left, o.qty, 'gescheiterter Verkauf zählt nicht');

  const rest = orders.deliver('port_royal', item, o.qty + 50);
  assert.equal(rest.n, o.qty, 'nur die gesuchte Menge bekommt den Bonus');
  assert.equal(orders.find('port_royal', item), null, 'erfüllt');
  rest.undo();
  assert.equal(orders.find('port_royal', item).left, o.qty);

  t += ORDERS.minutes * 60;
  assert.equal(orders.find('port_royal', item), null, 'abgelaufen');
  orders.update();
  assert.equal(orders.view().length, 0, 'dieselbe Ware wird nicht sofort wieder gesucht');
});

test('Postfahrt: Lohn nach Entfernung, höchstens eine pro Kapitän', () => {
  const offers = mailOffers('port_royal');
  assert.equal(offers.length, MAP.islands.length - 1);
  assert.ok(offers.every(o => o.reward >= ORDERS.mailBase && o.reward < 130));
  const orders = createOrders({ eco: () => null, now: () => 0 });
  assert.equal(orders.acceptMail('a', 'port_royal', 'port_royal'), null);
  assert.equal(orders.acceptMail('a', 'port_royal', 'eichenholm').reward, mailReward('port_royal', 'eichenholm'));
  assert.equal(orders.acceptMail('a', 'port_royal', 'fischerhuk'), null, 'nur eine gleichzeitig');
  assert.ok(orders.acceptMail('b', 'port_royal', 'fischerhuk'));
  assert.equal(orders.dropMail('a'), true);
  assert.equal(orders.mailOf('a'), null);
});

test('Hafen-Anfragen für Post werden geprüft', () => {
  assert.deepEqual(sanitizePortRequest({ action: 'mail', to: 'eichenholm' }), { action: 'mail', args: { to: 'eichenholm' } });
  for (const to of ['__proto__', 'atlantis', 5, null, undefined]) assert.equal(sanitizePortRequest({ action: 'mail', to }), null);
});

test('Einführung: spätere Schritte haken frühere mit ab, nie zurück', () => {
  assert.equal(advance(0, 'job'), 1);
  assert.equal(advance(0, 'dock'), 4);
  assert.equal(advance(4, 'job'), 4);
  assert.equal(advance(2, 'unbekannt'), 2);
  assert.equal(advance(0, STEPS.at(-1).id), STEPS.length);
});

/** Server ohne NPCs und ein Gast, der auf Antworten eines Typs warten kann */
async function withGuest(fn) {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
  const inbox = [];
  ws.on('message', d => { const m = JSON.parse(d); if (m.type !== 'snapshot') inbox.push(m); });
  const next = async (type, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = inbox.findIndex(m => m.type === type);
      if (i >= 0) return inbox.splice(i, 1)[0];
      await new Promise(r => setTimeout(r, 10));
    }
    throw new Error(`keine Antwort vom Typ ${type}`);
  };
  const ask = async msg => { ws.send(JSON.stringify({ type: 'port', ...msg })); return next('port'); };
  const sail = async () => { ws.send(JSON.stringify({ type: 'sail' })); return next('sailed'); };
  try { const hi = await next('welcome'); await fn({ server, ask, sail, next, id: hi.id }); }
  finally { ws.close(); await server.close(); }
}
const shipOf = (server, id) => Sim.getShip(server.world.state, server.world.shipOf(id));
/** Schiff direkt in die Hafeneinfahrt setzen */
function putInto(server, id, port) {
  const s = shipOf(server, id), p = islandById(port).port;
  s.x = p.x; s.y = p.y; s.speed = 0;
}

test('Im Netzwerk: gesuchte Ware ist gesperrt, wer sie liefert, bekommt den Bonus', async () => {
  await withGuest(async ({ server, ask }) => {
    const eco = server.world.economy;
    const start = await ask({ action: 'view' });
    // eine billige Ware kaufen, bevor die Stadt sie sucht
    const m = start.market.filter(g => Eco.isCargo(g.item) && !g.produced && !ORDERS.never.includes(g.item) && g.stock >= 10).sort((a, b) => a.price - b.price)[0];
    const bought = await ask({ action: 'trade', item: m.item, qty: 5, place: 'hold' });
    assert.equal(bought.error, undefined);
    for (const id of Object.keys(eco.ports)) for (const g of Eco.marketView(eco, id)) eco.ports[id].stock[g.item] = g.target * 2;
    eco.ports.port_royal.stock[m.item] = m.target * 0.1;
    const until = Date.now() + 4000;
    // Zeit bis zum nächsten möglichen Auftrag überspringen
    server.world.state.time += ORDERS.every + 1;
    while (!server.orders.find('port_royal', m.item) && Date.now() < until) await new Promise(r => setTimeout(r, 20));
    const o = { ...server.orders.find('port_royal', m.item) };
    assert.ok(o.bonus > 0, 'Auftrag ist da');

    const refused = await ask({ action: 'trade', item: m.item, qty: 1, place: 'hold' });
    assert.match(refused.error, /dringend gesucht/);

    const before = bought.profile.gold, plain = Eco.quoteSell(eco, 'port_royal', m.item, 5);
    const sold = await ask({ action: 'trade', item: m.item, qty: -5, place: 'hold' });
    assert.match(sold.message, /Bonus für den Stadtauftrag/);
    assert.ok(Math.abs(sold.profile.gold - before - plain - 5 * o.bonus) <= 1, 'Marktpreis plus Bonus');
    assert.equal(sold.orders.find(x => x.port === 'port_royal' && x.item === m.item).left, o.left - 5);

    const again = await ask({ action: 'trade', item: m.item, qty: -5, place: 'hold' });
    assert.ok(again.error, 'ohne Ware kein Verkauf');
    assert.equal(server.orders.find('port_royal', m.item).left, o.left - 5, 'und der Auftrag bleibt offen');
  });
});

test('Im Netzwerk: Post wird nur im Zielhafen bezahlt und geht bei einer Niederlage verloren', async () => {
  await withGuest(async ({ server, ask, sail, next, id }) => {
    const got = await ask({ action: 'mail', to: 'eichenholm' });
    assert.equal(got.mail.current.to, 'eichenholm');
    assert.match((await ask({ action: 'mail', to: 'fischerhuk' })).error, /schon Post/);

    assert.equal((await sail()).mail.to, 'eichenholm');
    putInto(server, id, 'fischerhuk');
    const wrong = await next('docked');
    assert.equal(wrong.port, 'fischerhuk'); assert.equal(wrong.mail, 0); assert.equal(wrong.mailLost, false);

    const gold = wrong.profile.gold;
    await sail();
    putInto(server, id, 'eichenholm');
    const right = await next('docked');
    assert.equal(right.mail, mailReward('port_royal', 'eichenholm'));
    assert.equal(right.profile.gold, gold + right.mail);

    assert.ok((await ask({ action: 'mail', to: 'port_royal' })).mail.current);
    assert.equal((await sail()).error, undefined);
    const s = shipOf(server, id);
    s.hull = 0; s.alive = false; s.cause = 'Versenkt'; s.defeatedAt = server.world.state.time;
    const lost = await next('docked', 20000);
    assert.equal(lost.outcome, 'niederlage'); assert.equal(lost.mail, 0); assert.equal(lost.mailLost, true);
    assert.equal((await ask({ action: 'view' })).mail.current, null);
  });
});

test('Frische Welt: Aus jedem Hafen lohnt eine Fuhre, und die Einführung nennt sie', async () => {
  const eco = Eco.createEconomy(), prices = Eco.priceBoard(eco);
  const board = Object.fromEntries(Object.keys(prices).map(p => [p, { name: p, prices: prices[p] }]));
  const profile = { gold: 500, activeShip: 's', items: [], ships: [{ id: 's', cargoCapacity: 100 }] };
  for (const id in board) {
    const f = bestFreight({ profile, port: { id }, board });
    assert.ok(f, `${id}: keine lohnende Fuhre`);
    assert.equal(f.cost, Eco.quoteBuy(eco, id, f.item, f.qty));
    assert.equal(f.income, Eco.quoteSell(eco, f.to, f.item, f.qty));
    assert.ok(f.cost <= 450 && f.income - f.cost >= 20);
  }
  const start = bestFreight({ profile, port: { id: 'port_royal' }, board });
  assert.ok(start.income - start.cost >= 80, 'die erste Fahrt bringt mehr als eine Postfahrt');
  assert.equal(bestFreight({ profile: { ...profile, gold: 40 }, port: { id: 'port_royal' }, board }), null);
  const orders = [{ port: 'port_royal', item: start.item, left: 9, bonus: 9 }];
  assert.notEqual(bestFreight({ profile, port: { id: 'port_royal' }, board, orders })?.item, start.item, 'gesuchte Ware verkauft die Stadt nicht');
});
