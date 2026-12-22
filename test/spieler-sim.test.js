// Tests der Spieler-Simulation: KI-Spieler in der echten Spielwelt, vorgespult.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate, castStyles, parseArgs } from '../scripts/spieler-sim.mjs';
import { nextUpgrade, prebuilt, bestSite, bestRecipe, limits } from '../scripts/ki/werkstatt.mjs';
import { createGuild, blockadeMoves, marketMoves, GOALS } from '../scripts/ki/gilde.mjs';
import { summarize, compareGroups, printReport } from '../scripts/ki/auswertung.mjs';
import { startServer } from '../server/index.mjs';
import { createShop, levelsUsed, openPerks } from '../src/craft/workshop.js';
import { ISLANDS } from '../src/config/wirtschaft.js';
import * as Eco from '../src/world/economy.js';

const board = () => Object.fromEntries(Object.entries(Eco.priceBoard(Eco.createEconomy())).map(([p, prices]) => [p, { prices }]));

test('Mischung: Spieler verteilen sich im Verhältnis auf die Stile', () => {
  const list = castStyles(20, { haendler: 1, pirat: 3 });
  assert.equal(list.length, 20);
  assert.equal(list.filter(s => s === 'pirat').length, 15);
  assert.deepEqual(castStyles(3, { haendler: 0 }), []);
});

test('Kommandozeile: Optionen werden gelesen, Unsinn abgelehnt', () => {
  assert.deepEqual(parseArgs(['12', '--mix', 'haendler=2,cozy=3', '--startwert', '7']), { hours: 12, mix: { haendler: 2, cozy: 3 }, seed: 7, players: 5 });
  assert.ok(parseArgs(['--mix', 'admiral=2']).error);
  assert.ok(parseArgs(['--spieler', 'viele']).error);
  assert.ok(parseArgs(['--ausbau', 'vielleicht']).error);
  assert.ok(parseArgs(['--quatsch']).error);
  assert.deepEqual(parseArgs(['--gilde', '6', '--gildenziel', 'markt', '--gildengold', '900']), { guild: 6, goal: 'markt', guildGold: 900 });
  assert.ok(parseArgs(['--gildenziel', 'weltfrieden']).error);
  assert.deepEqual(parseArgs(['--flotte', '1', '--dienststufe', '5', '--ohne-mannschaft']), { fleet: 1, crewLevel: 5, noCrew: true });
  assert.ok(parseArgs(['--flotte', '3']).error);
  assert.ok(parseArgs(['--dienststufe', '9']).error);
  assert.ok(parseArgs(['--mix', 'gilde=2']).error, 'die Gilde ist kein Spielstil für die Mischung');
});

test('Werkstatt-Planung: Standort, Preisgrenzen und Ausbau', () => {
  const b = board(), site = bestSite(b);
  assert.ok(Object.hasOwn(ISLANDS, site.port));
  const shop = createShop(1, site.port, site.type), e = bestRecipe(shop, b);
  const lim = limits({ ...e, value: e.value * 2 });
  for (const [i, p] of Object.entries(lim.buy)) assert.ok(p > e.costs[i], 'Einkaufsgrenze über den Kosten');
  assert.equal(limits({ ...e, value: 0.01 }), null, 'Ein Verlustgeschäft bekommt keine Preisgrenzen');
  assert.equal(nextUpgrade(shop, b, { mode: 'nie' }), null);
  assert.equal(nextUpgrade(shop, b, { mode: 'alles' }), 'tempo');
  for (const name of ['breit', 'tief']) {
    const full = prebuilt(shop, name, b);
    assert.equal(levelsUsed(full), 18);
    assert.deepEqual(openPerks(full), [], 'alle Wege gewählt');
    assert.equal(nextUpgrade(full, b, { mode: 'alles' }), null);
    assert.ok(bestRecipe(full, b).perHour > e.perHour);
  }
});

test('Server ohne eigene Uhr: Zeit läuft nur über advance(), auch für Werkstätten', async () => {
  const s = await startServer({ manual: true, log: () => {}, world: { npcs: false } });
  s.advance(90);
  assert.ok(Math.abs(s.world.state.time - 90) < 0.01);
  assert.ok(s.world.economy.time > 1.4);
  const v = await s.workshops.view({ workshopGet: async () => null }, 'x');
  assert.equal(v.now, 90000);
});

test('KI-Spieler segeln, handeln und bauen Werkstätten, und derselbe Startwert ergibt denselben Lauf', async () => {
  const opts = { hours: 0.6, mix: { haendler: 1, handwerker: 1, pirat: 1, cozy: 1 }, players: 4, seed: 3, alwaysOn: true };
  const [a, b] = [await simulate(opts), await simulate(opts)];
  assert.ok(a.players.reduce((n, p) => n + p.trips, 0) >= 6, 'es wird gesegelt');
  assert.ok(a.players.some(p => p.flow.verkauf > 0), 'es wird verkauft');
  for (const p of a.players) assert.ok(p.gold >= 0 && Number.isInteger(p.gold));
  const last = r => ({ gold: r.samples.at(-1).gold, players: r.players.map(p => [p.gold, p.trips, p.flow]) });
  assert.deepEqual(last(a), last(b));
  // Kontrolle der Buchführung: Startgold plus alle Flüsse ergibt das Gold am Ende
  for (const p of a.players) assert.equal(500 + Object.values(p.flow).reduce((x, y) => x + y, 0), p.gold);
  const z = summarize(a);
  assert.equal(z.gold.start, 2000);
  const log = console.log;
  try { console.log = () => {}; printReport(a); } finally { console.log = log; }
});

test('Gilde: Markt leer kaufen, teuer oder an den Stadtauftrag zurückverkaufen', () => {
  const b = board(), port = 'eichenholm', none = { board: b, port, orders: [], store: {}, cost: {} };
  const { buys, sells } = marketMoves({ ...none, gold: 1e6 });
  assert.equal(sells.length, 0);
  for (const m of buys) assert.equal(m.n, Math.min(1000, b[port].prices[m.item].stock), 'ganz leer oder gar nicht');
  assert.deepEqual(marketMoves({ ...none, gold: 0 }).buys, []);
  // Bei Normalpreis bleibt die gehortete Ware liegen, bei leerem Markt und für einen Auftrag geht sie weg
  const full = { ...none, gold: 0, store: { zucker: 30 }, cost: { zucker: 25 } };
  assert.deepEqual(marketMoves(full).sells, []);
  const order = { port, item: 'zucker', left: 20, bonus: 20 };
  assert.deepEqual(marketMoves({ ...full, orders: [order] }).sells, [{ item: 'zucker', n: 20 }]);
  b[port].prices.zucker.stock = 0;
  assert.equal(marketMoves(full).sells[0].item, 'zucker');
  assert.deepEqual(marketMoves({ ...full, ring: true }).sells, [], 'der Auftragsring verkauft nur an Aufträge');
});

test('Gilde: Blockade gibt nicht mehr aus, als da ist', () => {
  const b = board();
  assert.ok(blockadeMoves({ board: b, port: 'eisenfels', gold: 1e6 }).some(m => m.item === 'proviant'));
  assert.deepEqual(blockadeMoves({ board: b, port: 'eisenfels', gold: 0 }), []);
});

test('Gilde: Aufgaben, gemeinsames Ziel und keine Angriffe auf Mitglieder', () => {
  for (const goal of GOALS) assert.ok(createGuild({ goal, random: () => 0.5 }).job(0).role);
  const g = createGuild({ goal: 'ueberfall', random: () => 0.5 });
  const at = (id, x, kind = 'player') => ({ id, kind, x, y: g.camp(0).y, alive: true, protected: false });
  const c = g.camp(0), me = at('p1-1', c.x), mate = at('p2-1', c.x + 10), solo = at('p3-1', c.x + 60), state = { ships: [me, mate, solo] };
  g.report('a', me.id); g.report('b', mate.id);
  assert.equal(g.prey(state, me, [mate, solo])?.id, solo.id);
  assert.equal(g.prey(state, mate, [])?.id, solo.id, 'wen einer sieht, den jagen alle');
  solo.alive = false;
  assert.equal(g.prey(state, me, [mate]), null);
  // Die Schiffe ihrer Kriegskapitäne gehören dazu
  const f = createGuild({ goal: 'ueberfall', random: () => 0.5, ownerOf: id => (id === 'e1-1' ? 'a' : null) });
  f.report('a', me.id);
  assert.ok(f.has('e1-1'));
  assert.equal(f.has('e2-1'), false);
});

test('Gilde im Lauf: Buchführung stimmt, und ihre Verluste und Opfer werden gezählt', async () => {
  const r = await simulate({ hours: 0.5, mix: { haendler: 1 }, players: 2, guild: 4, goal: 'alles', guildGold: 8000, seed: 3, alwaysOn: true });
  assert.equal(r.players.length, 6);
  for (const p of r.players) assert.equal(500 + Object.values(p.flow).reduce((x, y) => x + y, 0), p.gold);
  for (const p of r.players) assert.equal(p.flow.startgeld ?? 0, p.role ? 8000 : 0);
  assert.ok(r.players.some(p => p.seated > 0), 'jemand besetzt einen Markt');
  assert.ok(r.players.some(p => p.blocked > 0), 'jemand kauft Proviant oder Munition weg');
  const { solo, guild, share } = compareGroups(r);
  assert.equal(solo.count + guild.count, 6);
  assert.ok(share > 0 && share < 1);
  assert.equal(r.samples[0].t < 10, true);
  const log = console.log;
  try { console.log = () => {}; printReport(r); } finally { console.log = log; }
});

test('Mannschaft im Lauf: Räuber segeln mit Flotte, Händler schicken Kapitäne los, und die Buchführung stimmt', async () => {
  const r = await simulate({ hours: 0.6, mix: { haendler: 1 }, players: 1, guild: 1, goal: 'ueberfall', guildGold: 20000, crewLevel: 3, seed: 3, alwaysOn: true });
  const [trader, raider] = r.players;
  assert.deepEqual(trader.crew.map(e => [e.role, e.level]), [['haendler', 3], ['haendler', 3]]);
  assert.deepEqual(raider.crew.map(e => e.role), ['krieger', 'krieger']);
  assert.ok(raider.crew.some(e => e.hours > 0.1), 'ein Kriegskapitän war mit auf See');
  for (const p of r.players) assert.equal(500 + Object.values(p.flow).reduce((x, y) => x + y, 0), p.gold);
  const log = console.log;
  try { console.log = () => {}; printReport(r); } finally { console.log = log; }
});
