// Tests für das Handelsbuch: Der Spieler kennt nur Preise, die er erfahren
// hat, und der Server verrät ihm keine anderen. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Book from '../src/trade/book.js';
import * as Eco from '../src/world/economy.js';
import * as WS from '../src/craft/workshop.js';
import * as C from '../src/crew/crew.js';
import * as Sim from '../src/sim/index.js';
import { MAP, islandById } from '../src/world/map.js';
import { buyTotal } from '../src/port/rules.js';
import { createNotice, sanitizeBookRequest } from '../server/tradebook.mjs';
import { startServer } from '../server/index.mjs';

const MIN = 60000, KRONE = MAP.islands.filter(i => i.realm === 'krone').map(i => i.id);
const settled = async () => { for (let i = 0; i < 4; i++) await new Promise(ok => setImmediate(ok)); };

/** Gast in Port Royal, die Zeit läuft nur über advance() */
async function game(world = {}) {
  const server = await startServer({ manual: true, log: () => {}, world: { npcs: false, captains: false, weather: false, ...world } });
  const inbox = [], on = {};
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, on: (type, fn) => { on[type] = fn; }, send: d => inbox.push(JSON.parse(d)), close() {} };
  const id = server.connect(ws), captain = `gast-${id}`;
  const say = async msg => { on.message(JSON.stringify(msg)); await settled(); };
  const ask = async msg => { await say({ type: 'port', action: 'view', ...msg }); return inbox.filter(m => m.type === 'port').at(-1); };
  const ok = async msg => { const v = await ask(msg); assert.equal(v.error, undefined, v.error); return v; };
  const eco = server.world.economy, set = (port, item, n) => { eco.ports[port].stock[item] = n; };
  const sailTo = async port => {
    await say({ type: 'sail', ration: true });
    const s = Sim.getShip(server.world.state, server.world.shipOf(id)), to = islandById(port).port;
    s.x = to.x; s.y = to.y;
    server.advance(1);
    await settled();
    return ok();
  };
  return { server, id, captain, say, ask, ok, eco, set, sailTo, all: () => server.workshops.entries.get(captain).all, player: () => server.guests.players.get(captain) };
}

test('Handelsbuch: Neueres ersetzt Älteres, nie umgekehrt, und Unsinn wird verworfen', () => {
  const eco = Eco.createEconomy(), book = Book.emptyBook();
  assert.ok(Book.learn(book, 'eisenfels', Book.sheetOf(eco, 'eisenfels'), 1000, 'besuch'));
  eco.ports.eisenfels.stock.eisen = 1;
  assert.equal(Book.learn(book, 'eisenfels', Book.sheetOf(eco, 'eisenfels'), 500, 'windrose'), false);
  assert.notEqual(Book.knownRow(book, 'eisenfels', 'eisen').stock, 1);
  assert.ok(Book.learn(book, 'eisenfels', Book.sheetOf(eco, 'eisenfels'), 2000, 'geruecht'));
  assert.equal(Book.knownRow(book, 'eisenfels', 'eisen').stock, 1);
  assert.equal(Book.knownRow(book, 'rabennest', 'eisen'), null);
  assert.deepEqual(Book.boardOf(book).eisenfels.prices, JSON.parse(JSON.stringify(Eco.priceBoard(eco).eisenfels)));

  assert.deepEqual(Book.restoreBook(JSON.parse(JSON.stringify(book))), book);
  assert.deepEqual(Book.restoreBook(null), Book.emptyBook());
  const bad = Book.restoreBook({ started: 'ja', ports: { atlantis: { at: 1, goods: { eisen: [1, 2] } }, eisenfels: { at: 5, by: '__proto__', goods: { eisen: [-1, 2], holz: [3, 0], rum: [4.7, 9], gold: [1, 1] } }, windrose: { at: 'x' } } });
  assert.deepEqual(bad, { started: false, ports: { eisenfels: { at: 5, by: 'besuch', goods: { rum: [4, 9] } } } });
});

test('Handelsbuch: Alter in Worten und Verblassen', () => {
  assert.deepEqual([0, 25 * MIN, 125 * MIN, 50 * 60 * MIN].map(Book.ageText), ['gerade eben', 'vor 25 min', 'vor 2 h', 'vor 2 Tagen']);
  assert.deepEqual([0, 14, 15, 59, 60, 5000].map(m => Book.fadeOf(m * MIN)), [0, 0, 1, 1, 2, 2]);
});

test('Start: nur die Preise des eigenen Reichs, ältere bleiben stehen, bis man wieder etwas erfährt', async () => {
  const g = await game();
  let v = await g.ok();
  assert.deepEqual(Object.keys(v.board).sort(), [...KRONE].sort());
  const before = v.board.eisenfels.prices.eisen;
  g.set('eisenfels', 'eisen', 3); g.set('port_royal', 'eisen', 7);
  g.server.advance(120);
  v = await g.ok();
  assert.deepEqual(v.board.eisenfels.prices.eisen, before, 'fremde Änderungen sieht er nicht');
  assert.ok(v.workshop.now - v.board.eisenfels.at >= 120000);
  assert.equal(v.board.port_royal.live, true);
  assert.equal(v.board.port_royal.prices.eisen.stock, v.market.find(m => m.item === 'eisen').stock);
});

test('Besuch: Beim Anlegen kommt der Hafen ins Buch, beim Ablegen bleibt der letzte Stand', async () => {
  const g = await game();
  await g.ok();
  let v = await g.sailTo('fischerhuk');
  assert.ok(v.board.fischerhuk.live);
  assert.equal(v.board.rabennest, undefined);
  g.set('fischerhuk', 'tuch', 5);                            // ändert sich noch, während er dort liegt
  v = await g.sailTo('port_royal');
  assert.ok(v.board.fischerhuk.prices.tuch.stock <= 6 && !v.board.fischerhuk.live);
  assert.equal(v.board.fischerhuk.by, 'besuch');
  g.set('fischerhuk', 'tuch', 500);
  assert.ok((await g.ok()).board.fischerhuk.prices.tuch.stock <= 6);
});

test('Eigene Leute: Werkstatt, Kaserne und Schiff im Hafen halten die Preise frisch, danach altern sie', async () => {
  const g = await game();
  await g.ok();
  g.all().shops.push(WS.createShop(g.all().nextId++, 'goldblatt', 'saegewerk'));
  g.all().troops.home = 'fischerhuk';
  C.addMember(g.all().crew, 'haendler');
  const e = g.all().crew.list[0];
  e.ship = { id: 'x', name: 'Test', type: 'schaluppe', at: 'port', port: 'rabennest', cond: { hull: 100, rig: 100, crew: 20 }, ammo: {}, cargo: {}, food: 0, timer: 1e6, care: 1e6 };
  let v = await g.ok();
  for (const p of ['goldblatt', 'fischerhuk', 'rabennest']) assert.ok(v.board[p].live, p);
  assert.equal(v.board.goldblatt.by, 'leute');
  e.ship.at = 'sea';
  g.set('rabennest', 'rum', 4); g.set('goldblatt', 'rum', 4);
  v = await g.ok();
  assert.ok(!v.board.rabennest.live && v.board.rabennest.prices.rum.stock > 4);
  assert.equal(v.board.goldblatt.prices.rum.stock, 4);
});

test('Kapitän legt an: Er schreibt die Preise auf, auch wenn gerade gebucht wird', async () => {
  const g = await game();
  await g.ok();
  const en = g.server.workshops.entries.get(g.captain);
  en.busy++;
  g.set('zuckerbucht', 'zucker', 11);
  g.server.workshops.learn(g.captain, 'zuckerbucht', 'kapitaen');
  g.set('zuckerbucht', 'zucker', 400);
  assert.equal((await g.ok()).board.zuckerbucht, undefined, 'solange gebucht wird, bleibt der Stand unverändert');
  en.busy--;
  const b = (await g.ok()).board.zuckerbucht;
  assert.deepEqual([b.prices.zucker.stock, b.by], [11, 'kapitaen']);
});

test('Gerücht: kostet Gold, bringt die Preise von jetzt und geht nur für fremde Häfen', async () => {
  const g = await game();
  await g.ok();
  g.set('rabennest', 'rum', 9);
  const gold = g.player().gold, v = await g.ok({ action: 'book_rumor', port: 'rabennest' });
  assert.equal(v.profile.gold, gold - Book.BOOK_RULES.rumorGold);
  assert.deepEqual([v.board.rabennest.prices.rum.stock, v.board.rabennest.by, !!v.board.rabennest.live], [9, 'geruecht', false]);
  assert.match(v.message, /Rabennest/);
  assert.match((await g.ask({ action: 'book_rumor', port: 'port_royal' })).error, /erster Hand/);
  g.player().gold = 3;
  assert.match((await g.ask({ action: 'book_rumor', port: 'goldblatt' })).error, /nur 3/);
  assert.equal(g.player().gold, 3);
  assert.equal(sanitizeBookRequest({ action: 'book_rumor', port: 'atlantis' }), null);
  assert.equal(sanitizeBookRequest({ action: 'book_rumor', port: ['rabennest'] }), null);
  await g.say({ type: 'sail', ration: true });
  assert.match((await g.ask({ action: 'book_rumor', port: 'goldblatt' })).error, /auf See/);
});

test('Aushang in Windrose: 15 bis 30 Minuten alt, übersteht einen Neustart, nach langer Pause neu', () => {
  const clock = { t: 1e12 };
  let eco = Eco.createEconomy();
  const make = () => createNotice({ eco: () => eco, now: () => clock.t });
  let n = make();
  n.update();
  assert.equal(clock.t - n.view().at, 0, 'eine frische Welt hängt gleich etwas aus');
  for (let m = 1; m <= 95; m++) {
    clock.t += MIN; n.update();
    const age = (clock.t - n.view().at) / MIN;
    assert.ok(m < 15 ? age === m : age >= 15 && age <= 30, `nach ${m} Minuten ${age} Minuten alt`);
  }
  const { at } = n.view();
  eco = Eco.restoreEconomy(JSON.parse(JSON.stringify(eco)));
  n = make(); n.update();
  assert.equal(n.view().at, at);
  clock.t += 600 * MIN; n.update();
  assert.equal(n.view().at, clock.t);
  eco.notice = { next: { at: 'x' } }; n.update();
  assert.ok(n.view().ports.windrose);
});

test('Windrose: Wer dort anlegt, kennt alle Häfen, Frischeres bleibt stehen', async () => {
  const g = await game();
  await g.ok();
  g.server.advance(31 * 60);                                 // der Aushang ist jetzt gut 15 Minuten alt
  g.set('rabennest', 'rum', 9);
  await g.ok({ action: 'book_rumor', port: 'rabennest' });
  const v = await g.sailTo('windrose');
  assert.equal(Object.keys(v.board).length, MAP.islands.length);
  assert.equal(v.board.goldblatt.by, 'windrose');
  assert.ok(v.workshop.now - v.board.goldblatt.at >= 15 * MIN);
  assert.deepEqual([v.board.rabennest.by, v.board.rabennest.prices.rum.stock], ['geruecht', 9]);
  assert.ok(v.board.windrose.live);
});

test('Rückfahrt eines freien Kapitäns: Das Einkaufsgeld verrät den echten Preis am Ziel nicht', async () => {
  const g = await game({ captains: true });
  g.player().gold = 9000;
  g.set('eisenfels', 'eisen', 40);
  await g.ok();
  const c = g.server.world.captains.list[0], cargo = { hold: {}, store: {}, market: {} };
  c.port = 'port_royal';
  const hire = (to, item, n, max = 9000) => g.ask({ action: 'cap_hire', captain: c.id, to, cargo, sell: true, back: { cargo: { store: {}, market: { [item]: n } }, sell: true }, max });
  assert.match((await hire('rabennest', 'rum', 5)).error, /kennst du nicht/);
  const known = g.all().book.ports.eisenfels.goods.eisen[0];
  g.set('eisenfels', 'eisen', 2);                            // davon weiß der Spieler nichts
  assert.match((await hire('eisenfels', 'eisen', known + 1)).error, new RegExp(`nur ${known} Eisen`));
  const v = await hire('eisenfels', 'eisen', 5);
  assert.equal(v.error, undefined, v.error);
  const row = Book.knownRow(g.all().book, 'eisenfels', 'eisen');
  assert.equal(v.tavern.mine[0].purse, Math.ceil(1.2 * buyTotal(row, 5)));
});

test('Handelskapitän: schlägt nur Routen zwischen bekannten Häfen vor', () => {
  const eco = Eco.createEconomy(), row = (p, i) => Eco.marketRow(eco, p, i), items = Object.keys(Eco.GOODS).filter(Eco.isCargo);
  const r = C.bestRoute(row, items, 60, 0, [], KRONE);
  assert.ok(KRONE.includes(r.a) && KRONE.includes(r.b));
  assert.equal(C.bestRoute(row, items, 60, 0, [], ['eisenfels']), null);
});
