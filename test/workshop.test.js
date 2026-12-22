// Tests für Warenliste, Produktionsketten und die eigene Werkstatt.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { GOODS, RECIPES, ISLANDS, WORKSHOP, WORKSHOP_TYPES } from '../src/config/wirtschaft.js';
import * as WS from '../src/craft/workshop.js';
import * as Eco from '../src/world/economy.js';
import { PORT_RULES } from '../src/port/rules.js';
import { startServer, sanitizePortRequest } from '../server/index.mjs';
import { createWorld } from '../server/world.mjs';
import { createMemoryAccounts } from '../server/accounts.mjs';
import { createWorkshops } from '../server/workshops.mjs';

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
    assert.ok(Number.isInteger(r.wage) && r.wage >= 1, `${item}: Lohn`);
  }
  // Kette Eisen: Holz -> Holzkohle -> Eisen -> Kanone bzw. Rumpfteile (drei Stufen)
  const depth = item => RECIPES[item] ? 1 + Math.max(...Object.keys(RECIPES[item].in).map(depth)) : 0;
  assert.equal(depth('kanone'), 3);
  assert.equal(depth('rumpfteile'), 3);
  assert.equal(depth('kleidung'), 2);
  // Inseln stellen nach demselben Rezept her
  assert.deepEqual(Eco.ISLAND_ECONOMY.eisenfels.produce.find(r => r.item === 'eisen').needs, { eisenerz: 1, holzkohle: 1 });
});

/** Markt mit festen Preisen und unbegrenztem Lager, zählt mit */
function fakeMarket(prices, stock = {}) {
  const log = { bought: {}, sold: {} };
  return {
    log,
    quoteBuy: (i, n) => ((stock[i] ?? Infinity) >= n ? prices[i] * n : null),
    buy: (i, n) => { log.bought[i] = (log.bought[i] || 0) + n; if (i in stock) stock[i] -= n; },
    quoteSell: (i, n) => prices[i] * n,
    sell: (i, n) => { log.sold[i] = (log.sold[i] || 0) + n; },
  };
}
const batchTime = (shop, item) => WS.batchOf(shop, item).seconds;

test('Werkstatttypen: jedes Rezept höchstens bei einem Typ, jeder Typ kann sofort etwas', () => {
  const all = Object.keys(WORKSHOP_TYPES).flatMap(WS.recipesOf);
  assert.equal(new Set(all).size, all.length);
  for (const item of all) assert.ok(RECIPES[item], item);
  assert.deepEqual(Object.keys(RECIPES).filter(r => !all.includes(r)), ['proviant'], 'nur Proviant bleibt den Inseln');
  for (const [type, t] of Object.entries(WORKSHOP_TYPES)) {
    assert.ok(t.start.length, type);
    for (const item of WS.recipesOf(type)) assert.ok(WS.craftOf(type, item), `${item} gehört zu einer Fachlinie`);
    for (const [craft] of Object.values(t.needs)) assert.ok(t.crafts[craft], `${type}: ${craft}`);
  }
  const smith = WS.createShop(1, 'eisenfels', 'schmiede');
  assert.ok(WS.canMake(smith, 'eisen'));
  assert.ok(!WS.canMake(smith, 'planken'), 'Planken gibt es nur im Sägewerk');
  assert.ok(!WS.canMake(smith, 'kanone'), 'erst mit Erfahrung im Verhütten');
  smith.xp.verhuettung = WS.craftWork(2);
  assert.ok(WS.canMake(smith, 'kanone'));
});

test('Dauerproduktion läuft in Schleife, bis Rohstoffe, Ziel, Lager oder Kasse sie stoppen', () => {
  const market = fakeMarket({ holz: 6, planken: 12 });
  const s = WS.createShop(1, 'eichenholm', 'saegewerk');
  WS.advance(s, 1000, market);
  assert.equal(s.halt, 'rezept');
  s.recipe = 'planken'; s.cash = 1000; s.input = { holz: 20 };
  const t = batchTime(s, 'planken');
  assert.equal(t, RECIPES.planken.seconds / WORKSHOP.autoSpeed);
  WS.advance(s, t * 5 + 1, market);
  assert.equal(s.store.planken, 5);
  assert.equal(s.cash, 1000 - 6 * RECIPES.planken.wage, 'Lohn zum Beginn jedes Durchgangs');
  WS.advance(s, t * 100, market);
  assert.equal(s.store.planken, 20);
  assert.equal(s.halt, 'rohstoffe');

  s.target = 22; s.input = { holz: 20 };
  WS.advance(s, t * 100, market);
  assert.equal(s.store.planken, 22);
  assert.equal(s.halt, 'ziel');

  s.target = null; s.input = { holz: 100 };
  WS.advance(s, t * 1000, market);
  assert.equal(s.store.planken, WORKSHOP.capacity);
  assert.equal(s.halt, 'voll');

  s.store = {}; s.cash = 2 * RECIPES.planken.wage; s.input = { holz: 100 };
  WS.advance(s, t * 1000, market);
  assert.equal(s.store.planken, 2);
  assert.equal(s.halt, 'budget');
  assert.equal(s.cash, 0);
  assert.deepEqual(market.log, { bought: {}, sold: {} }, 'ohne Regeln handelt der Verwalter nicht');
});

test('Viele kleine Takte ergeben dasselbe wie ein großer', () => {
  const make = () => Object.assign(WS.createShop(1, 'eisenfels', 'schmiede'), { levels: { tempo: 3, ausbeute: 4, sparsamkeit: 2, qualitaet: 5, verwalter: 3 }, perks: { tempo3: 'a', qualitaet5: 'a' }, xp: { verhuettung: 1700 }, recipe: 'eisen', cash: 500, input: { eisenerz: 50, holzkohle: 50 } });
  const a = make(), b = make(), m = fakeMarket({});
  WS.advance(a, 3600, m);
  for (let i = 0; i < 3600; i++) WS.advance(b, 1, m);
  assert.deepEqual(a.store, b.store);
  assert.equal(a.cash, b.cash);
  assert.ok(a.store.eisen > 40 && a.report.masters.n > 5);
  assert.deepEqual([a.input, a.report.masters], [b.input, b.report.masters]);
});

test('Verwalter: kauft bis zur Preisgrenze, verkauft ab der Preisgrenze, nur aus der Kasse', () => {
  const s = Object.assign(WS.createShop(1, 'eisenfels', 'schmiede'), { recipe: 'eisen', cash: 500, buy: { eisenerz: 5, holzkohle: 9 }, sell: { eisen: 18 } });
  const t = batchTime(s, 'eisen');
  const cheap = fakeMarket({ eisenerz: 5, holzkohle: 9, eisen: 20 });
  WS.advance(s, t * 10 + 1, cheap);
  assert.equal(cheap.log.sold.eisen, 10);
  assert.equal(s.report.made.eisen, 10);
  assert.equal(s.report.sold.eisen.gold, 200);
  const spent = cheap.log.bought.eisenerz * 5 + cheap.log.bought.holzkohle * 9;
  assert.equal(s.cash, 500 + 200 - spent - s.report.wages);

  // Zu teuer: steht, sobald der Vorrat weg ist
  WS.advance(s, t * 100, fakeMarket({ eisenerz: 5.5, holzkohle: 9, eisen: 17 }));
  assert.equal(s.halt, 'preis');
  assert.ok(s.store.eisen > 0, 'unter der Grenze wird nicht verkauft');

  // Eine Regel fehlt: es wird auch vom anderen Rohstoff nichts gekauft
  const half = Object.assign(WS.createShop(2, 'eisenfels', 'schmiede'), { recipe: 'eisen', cash: 500, buy: { eisenerz: 9 } });
  WS.advance(half, t, cheap);
  assert.equal(half.halt, 'rohstoffe');
  assert.equal(half.cash, 500);

  // Kleines Budget reicht für wenige ganze Sätze, nie für nur einen Rohstoff
  const poor = Object.assign(WS.createShop(3, 'eisenfels', 'schmiede'), { recipe: 'eisen', cash: 20, buy: { eisenerz: 9, holzkohle: 9 } });
  WS.advance(poor, t * 50, fakeMarket({ eisenerz: 5, holzkohle: 9 }));
  assert.equal(poor.store.eisen, 1);
  assert.equal(poor.halt, 'budget');
  assert.ok(poor.cash >= 0);

  // Der Lohn für den gekauften Vorrat bleibt immer in der Kasse
  const tight = Object.assign(WS.createShop(5, 'eichenholm', 'saegewerk'), { recipe: 'planken', cash: 80, buy: { holz: 9 } });
  WS.advance(tight, 1e5, fakeMarket({ holz: 7, planken: 1 }));
  assert.equal(tight.store.planken, 8);
  assert.deepEqual(tight.input, {});

  const empty = Object.assign(WS.createShop(4, 'eisenfels', 'schmiede'), { recipe: 'eisen', cash: 500, buy: { eisenerz: 9, holzkohle: 9 } });
  WS.advance(empty, t, fakeMarket({ eisenerz: 5, holzkohle: 9 }, { eisenerz: 0 }));
  assert.equal(empty.halt, 'markt');
});

test('Balance: Kaufen und Verkaufen zum Grundpreis bringt der Automatik fast nichts', () => {
  for (const type of Object.keys(WORKSHOP_TYPES)) for (const item of WS.recipesOf(type)) {
    const r = RECIPES[item], m = WS.recipeMargin(item);
    const profit = m.value * 0.9 - m.cost * 1.1 - r.wage;
    assert.ok(profit <= m.value * 0.15, `${item}: ${profit.toFixed(1)} Gold je Durchgang`);
    assert.ok(m.value - m.cost - r.wage > 0, `${item}: mit gutem Standort muss es sich lohnen`);
  }
});

test('Grundlinien: Stufe für Stufe, Kosten, lange Timer, immer nur ein Ausbau, nicht alles passt hinein', () => {
  const s = WS.createShop(1, 'port_royal', 'brennerei'), plenty = () => 1000;
  assert.match(WS.planUpgrade(s, 'turm', 0, plenty, 99999).error, /gibt es nicht/);
  assert.match(WS.planUpgrade(s, 'ausbeute', 0, plenty, 10).error, /Gold/);
  assert.match(WS.planUpgrade(s, 'ausbeute', 0, () => 0, 99999).error, /fehlen/);
  const up = WS.planUpgrade(s, 'ausbeute', 0, plenty, 99999, 2);
  assert.equal(up.gold, WORKSHOP.lines.ausbeute.gold[0]);
  assert.equal(up.upgrade.until, WORKSHOP.levelMinutes[0] * 30000, 'Zeitraffer');
  s.upgrade = up.upgrade;
  assert.equal(WS.levelsUsed(s), 1, 'der laufende Ausbau belegt schon Platz');
  assert.match(WS.planUpgrade(s, 'lager', 0, plenty, 99999).error, /schon gebaut/);
  assert.equal(WS.settleUpgrade(s, up.upgrade.until - 1), null);
  WS.settleUpgrade(s, up.upgrade.until);
  assert.deepEqual(s.levels, { ausbeute: 1 });
  assert.equal(WS.nextLevel(s, 'ausbeute').level, 2);

  // 3 % Ausbeute: nach 34 Durchgängen ein Rum extra
  Object.assign(s, { recipe: 'rum', cash: 1000, input: { zucker: 34 } });
  WS.advance(s, 34 * batchTime(s, 'rum') + 1, fakeMarket({}));
  assert.equal(s.store.rum, 35);

  const full = Object.assign(WS.createShop(2, 'port_royal', 'brennerei'), { levels: { tempo: 5 } });
  assert.match(WS.planUpgrade(full, 'tempo', 0, plenty, 99999).error, /voll ausgebaut/);
  Object.assign(full.levels, { ausbeute: 5, lager: 5, qualitaet: 3 });
  assert.equal(WS.levelsUsed(full), WORKSHOP.maxLevels);
  assert.match(WS.planUpgrade(full, 'verwalter', 0, plenty, 99999).error, /nur Platz für 18/);
});

test('Wege: ab Stufe 3 und 5, einmalig, wirken erst nach der Wahl', () => {
  const s = Object.assign(WS.createShop(1, 'eichenholm', 'saegewerk'), { levels: { tempo: 2 } });
  assert.match(WS.planPerk(s, 'tempo', 3, 'a').error, /zuerst Tempo Stufe 3/);
  assert.match(WS.planPerk(s, 'tempo', 4, 'a').error, /gibt es nicht/);
  s.levels.tempo = 5; s.levels.qualitaet = 2;
  assert.deepEqual(WS.openPerks(s), [{ line: 'tempo', level: 3 }, { line: 'tempo', level: 5 }]);
  const before = WS.batchOf(s, 'planken');
  s.perks[WS.planPerk(s, 'tempo', 5, 'a').key] = 'a';
  assert.match(WS.planPerk(s, 'tempo', 5, 'b').error, /schon gewählt/);
  const after = WS.batchOf(s, 'planken');
  assert.ok(after.speed > before.speed && before.quality > 0 && after.quality === 0, 'Massenware: schneller, aber keine Meisterstücke');
  // Jede Wirkung in der Konfiguration muss es geben
  for (const line of Object.values(WORKSHOP.lines)) for (const e of [line.each, ...Object.values(line.perks).flatMap(Object.values)]) {
    for (const k of Object.keys(e)) assert.ok(k === 'name' || k in WS.effects(s), `unbekannte Wirkung ${k}`);
  }
});

test('Sparsamkeit, Lohn und Meisterstücke: Bruchteile werden angespart, nichts geht verloren', () => {
  const s = Object.assign(WS.createShop(1, 'eichenholm', 'saegewerk'), { levels: { sparsamkeit: 5, verwalter: 4, qualitaet: 5 }, recipe: 'planken', cash: 1000, input: { holz: 100 } });
  WS.advance(s, 100 * batchTime(s, 'planken') + 1, fakeMarket({}));
  assert.equal(s.store.planken, 100);
  assert.ok(Math.abs(100 - s.input.holz - 86) <= 1, `15 % gespart, verbraucht: ${100 - s.input.holz}`);
  assert.ok(Math.abs(s.report.wages - 100 * 3 * 0.8) < 1);
  assert.equal(s.report.masters.n, 15);
  assert.equal(s.cash, 1000 - s.report.wages + 15 * GOODS.planken.base * WORKSHOP.masterValue);
});

test('Auftragsbuch: Steht der erste Auftrag, läuft der zweite, der erste hat Vorrang', () => {
  const s = Object.assign(WS.createShop(1, 'eichenholm', 'saegewerk'), {
    levels: { tempo: 3 }, perks: { tempo3: 'b' }, recipe: 'planken', target: 3, second: { recipe: 'holzkohle', target: 5 }, cash: 1000, input: { holz: 50 },
  });
  WS.advance(s, 1e5, fakeMarket({}));
  assert.deepEqual(s.store, { planken: 3, holzkohle: 5 });
  assert.equal(s.halt, 'ziel');
  WS.takeOut(s, 'planken', 1, 'store'); WS.takeOut(s, 'holzkohle', 5, 'store');
  WS.advance(s, 1, fakeMarket({}));
  assert.equal(s.batch.item, 'planken');
  const saved = WS.restoreWorkshops(JSON.parse(JSON.stringify({ v: 3, nextId: 2, shops: [s] })));
  assert.deepEqual(saved.shops[0], s);
});

test('Fachlinien steigen durch Herstellen, wirken nur auf ihre Waren und schalten Rezepte frei', () => {
  const s = Object.assign(WS.createShop(1, 'eisenfels', 'schmiede'), { recipe: 'eisen', cash: 1e5, input: { eisenerz: 100, holzkohle: 100 } });
  const hour = Math.round(3600 / batchTime(s, 'eisen'));
  WS.advance(s, (hour - 1) * batchTime(s, 'eisen') + 1, fakeMarket({}));
  assert.equal(WS.craftLevel(s, 'verhuettung'), 0);
  assert.ok(!WS.canMake(s, 'werkzeug'));
  WS.advance(s, batchTime(s, 'eisen'), fakeMarket({}));
  assert.equal(WS.craftLevel(s, 'verhuettung'), 1, 'nach einer Stunde Herstellung');
  assert.ok(WS.canMake(s, 'werkzeug') && !WS.canMake(s, 'kanone'));
  assert.ok(WS.batchOf(s, 'eisen').speed > WORKSHOP.autoSpeed);
  assert.equal(WS.batchOf(s, 'werkzeug').speed, WORKSHOP.autoSpeed);
});

test('Kein Gold aus dem Nichts: Mit allen Rabatten bleibt Kaufen teurer als Verkaufen', () => {
  const all = { ...WORKSHOP.lines };
  const most = k => Object.values(all).reduce((a, l) => a + (l.each[k] ?? 0) * 5 + Object.values(l.perks).reduce((b, p) => b + Math.max(p.a[k] ?? 0, p.b[k] ?? 0), 0), 0);
  assert.ok(PORT_RULES.buyMarkup * (1 - most('buy')) > PORT_RULES.sellMarkdown * (1 + most('sell')), `Einkauf -${most('buy')}, Verkauf +${most('sell')}`);
});

test('Alte Werkstatt wird übernommen: Ausbauten, Ware und laufende Aufträge bleiben, Handwerk ist frei wählbar', () => {
  assert.deepEqual(WS.restoreWorkshops(null).shops, []);
  const all = WS.restoreWorkshops({
    port: 'eisenfels', levels: { werkbank: 3, lager: 2, handwerk: 2 }, upgrade: { branch: 'lager', to: 3, until: 5000 },
    jobs: [{ id: 1, item: 'gold', qty: 5, until: 1 }, { id: 2, item: 'planken', qty: 3, batches: 3, until: 5 }],
    store: { planken: 4, gold: 9, rum: -2 }, nextJob: 3,
  });
  assert.equal(all.shops.length, 1);
  const s = all.shops[0];
  assert.equal(s.type, null);
  assert.deepEqual(s.levels, { tempo: 2, ausbeute: 1, lager: 1 });
  assert.deepEqual({ line: s.upgrade.line, to: s.upgrade.to, until: s.upgrade.until }, { line: 'lager', to: 2, until: 5000 });
  assert.deepEqual(s.store, { planken: 7 });
  WS.settleUpgrade(s, 5000);
  WS.chooseType(s, 'schmiede');
  assert.ok(WS.canMake(s, 'werkzeug'), 'Handwerke Stufe 2 schaltet weiter Werkzeug frei');
  const again = WS.restoreWorkshops(JSON.parse(JSON.stringify(all)));
  assert.deepEqual(again.shops[0].levels, { tempo: 2, ausbeute: 1, lager: 2 });
  assert.equal(again.nextId, 2);
});

test('Umstieg vom Forschungsbaum: kein Ausbau, kein Rezept und keine Ware geht verloren, die Wege sind frei wählbar', () => {
  const old = (type, nodes, extra = {}) => WS.restoreWorkshops(JSON.parse(JSON.stringify({ v: 2, nextId: 4, shops: [{ id: 3, port: 'eisenfels', type, nodes, upgrade: null, recipe: null, cash: 70, input: { eisen: 9 }, store: { eisen: 700 }, buy: {}, sell: {}, extra: 0, halt: null, ...extra }] }))).shops[0];
  const full = old('schmiede', ['t1', 't2', 't3', 't4', 'h1', 'h2', 'h3', 'l1', 'l2', 'l3', 'l4'], { recipe: 'kanone' });
  assert.deepEqual(full.levels, { tempo: 5, ausbeute: 5, lager: 5 });
  assert.equal(full.recipe, 'kanone', 'läuft einfach weiter');
  assert.deepEqual([full.cash, full.input, full.store], [70, { eisen: 9 }, { eisen: 700 }]);
  assert.equal(WS.openPerks(full).length, 6);
  // Ein Ausbau, der beim Umstieg noch läuft, bringt sein Rezept auch noch
  const mid = old('schmiede', ['t1', 'h1'], { upgrade: { node: 'h2', started: 1, until: 100 } });
  assert.ok(WS.canMake(mid, 'werkzeug') && !WS.canMake(mid, 'kanone'));
  WS.settleUpgrade(WS.restoreWorkshops(JSON.parse(JSON.stringify({ shops: [mid] }))).shops[0], 100);
  WS.settleUpgrade(mid, 100);
  assert.ok(WS.canMake(mid, 'kanone'));
  assert.ok(WS.canMake(old('saegewerk', ['h1']), 'rumpfteile'));
});

test('Gespeicherter Stand überlebt Speichern und Laden, Unsinn wird verworfen', () => {
  const s = Object.assign(WS.createShop(7, 'eisenfels', 'schmiede', 100), { recipe: 'eisen', target: 50, cash: 500, input: { eisenerz: 9, holzkohle: 9 }, buy: { eisenerz: 5.5 }, sell: { eisen: 18 } });
  WS.advance(s, 200, fakeMarket({ eisen: 1 }));
  const all = { ...WS.emptyWorkshops(), nextId: 8, shops: [s] };
  assert.deepEqual(WS.restoreWorkshops(JSON.parse(JSON.stringify(all))), all);
  const bad = WS.restoreWorkshops({ shops: [{ id: 1, port: 'eisenfels', type: '__proto__', levels: { tempo: 9, lager: 2, x: 1 }, perks: { lager3: 'a', x3: 'a' }, xp: { x: 1 }, recipe: 'planken', cash: -5, target: 1e9, buy: { gold: 3, eisen: -1 }, batch: { item: 'gold' } }, { id: 'x' }, null] });
  assert.equal(bad.shops.length, 1);
  const { type, levels, perks, recipe, cash, target, buy, batch } = bad.shops[0];
  assert.deepEqual({ type, levels, perks, recipe, cash, target, buy, batch }, { type: null, levels: { lager: 2 }, perks: {}, recipe: null, cash: 0, target: null, buy: {}, batch: null });
});

test('Standortanzeige: billige Rohstoffe und gefragte Ware werden erkannt', () => {
  const eco = Eco.createEconomy();
  const row = port => i => Eco.marketRow(eco, port, i);
  const t = i => Eco.targetStock(eco, 'eisenfels', i);
  Object.assign(eco.ports.eisenfels.stock, { eisenerz: t('eisenerz') * 2, holzkohle: t('holzkohle') * 0.4, eisen: t('eisen') * 0.4 });
  const good = WS.siteReport('eisen', row('eisenfels'));
  assert.deepEqual(good.inputs, [{ item: 'eisenerz', level: 'billig' }, { item: 'holzkohle', level: 'teuer' }]);
  assert.equal(good.output, 'gefragt');
  eco.ports.eisenfels.stock.eisenerz = 0;
  const none = WS.siteReport('eisen', row('eisenfels'));
  assert.equal(none.inputs[0].level, 'ausverkauft');
  assert.equal(none.profit, null);
});

test('Werkstatt-Anfragen werden streng geprüft', () => {
  const ok = msg => sanitizePortRequest(msg)?.args ?? null;
  assert.deepEqual(ok({ action: 'ws_build', kind: 'schmiede' }), { kind: 'schmiede' });
  assert.equal(ok({ action: 'ws_build', kind: '__proto__' }), null);
  assert.equal(ok({ action: 'ws_build' }), null);
  assert.deepEqual(ok({ action: 'ws_set', shop: 1, recipe: 'planken', target: 50 }), { shop: 1, recipe: 'planken', target: 50 });
  assert.deepEqual(ok({ action: 'ws_set', shop: 1, recipe: null }), { shop: 1, recipe: null, target: null });
  assert.equal(ok({ action: 'ws_set', shop: 1, recipe: 'holz' }), null, 'Holz hat kein Rezept');
  assert.equal(ok({ action: 'ws_set', shop: 1, recipe: 'planken', target: 0 }), null);
  assert.deepEqual(ok({ action: 'ws_rule', shop: 1, side: 'buy', item: 'holz', price: 6.55 }), { shop: 1, side: 'buy', item: 'holz', price: 6.6 });
  assert.equal(ok({ action: 'ws_rule', shop: 1, side: 'cash', item: 'holz', price: 6 }), null);
  assert.equal(ok({ action: 'ws_rule', shop: 1, side: 'buy', item: 'holz', price: -6 }), null);
  assert.equal(ok({ action: 'ws_cash', shop: 1, gold: 1.5 }), null);
  assert.equal(ok({ action: 'ws_cash', shop: 1, gold: 0 }), null);
  assert.equal(ok({ action: 'ws_put', shop: 1, item: 'holz', qty: -1 }), null);
  assert.equal(ok({ action: 'ws_put', shop: 1, item: 'holz', qty: 3, place: 'x' }).place, null);
  assert.equal(ok({ action: 'ws_load', shop: 1, item: 'holz', qty: 3, to: 'x' }), null);
  assert.equal(ok({ action: 'ws_load', shop: 1, item: 'holz', qty: 0, to: 'hold' }), null);
  assert.deepEqual(ok({ action: 'ws_collect', shop: 1, item: 'planken', place: 'x', from: 'y' }), { shop: 1, item: 'planken', qty: 0, from: 'store', place: 'store' });
  assert.equal(ok({ action: 'ws_upgrade', shop: 1, line: 'turm' }), null);
  assert.deepEqual(ok({ action: 'ws_upgrade', shop: 1, line: 'tempo' }), { shop: 1, line: 'tempo' });
  assert.deepEqual(ok({ action: 'ws_perk', shop: 1, line: 'tempo', level: 3, pick: 'b' }), { shop: 1, line: 'tempo', level: 3, pick: 'b' });
  assert.equal(ok({ action: 'ws_perk', shop: 1, line: 'tempo', level: 4, pick: 'b' }), null);
  assert.equal(ok({ action: 'ws_perk', shop: 1, line: 'tempo', level: 3, pick: '__proto__' }), null);
  assert.equal(ok({ action: 'ws_second', shop: 1, recipe: 'holz' }), null);
  assert.equal(ok({ action: 'ws_close' }), null);
  assert.equal(ok({ action: 'ws_explode', shop: 1 }), null);
});

/** Werkstätten auf einem Speicher-Konto mit eigener Uhr */
async function bench() {
  const acc = createMemoryAccounts();
  await acc.ensurePlayer('u1', 'Fabi');
  acc.players.get('u1').gold = 10000;
  const eco = Eco.createEconomy(), clock = { t: 1000 }, notes = [], blocked = new Set();
  const make = () => createWorkshops({ eco: () => eco, now: () => clock.t, note: t => notes.push(t), blocked: (p, i) => blocked.has(`${p}:${i}`) });
  const run = (w, seconds) => { for (let i = 0; i < seconds; i++) { clock.t += 1000; w.tick(); } };
  const act = (w, action, args = {}, port = 'port_royal') => w.action(acc, 'u1', { action, args }, { port, name: 'Fabi' });
  return { acc, eco, clock, notes, blocked, make, run, act };
}

test('Werkstätten: höchstens drei, steigender Preis, nur vor Ort bedienbar, Kasse getrennt vom Gold', async () => {
  const { acc, make, act } = await bench(), w = make();
  const cost = WORKSHOP.buildGold;
  for (const [i, kind] of ['saegewerk', 'brennerei', 'schmiede'].entries()) {
    const before = acc.players.get('u1').gold;
    await act(w, 'ws_build', { kind });
    assert.equal(before - acc.players.get('u1').gold, cost[i]);
  }
  await assert.rejects(act(w, 'ws_build', { kind: 'weberei' }), e => /Mehr als 3/.test(e.player));
  await assert.rejects(act(w, 'ws_set', { shop: 1, recipe: 'rum', target: null }), e => /nicht herstellen/.test(e.player));
  await assert.rejects(act(w, 'ws_set', { shop: 9, recipe: 'rum', target: null }), e => /gibt es nicht/.test(e.player));
  await assert.rejects(act(w, 'ws_type', { shop: 1, kind: 'schmiede' }), e => /steht schon fest/.test(e.player));
  acc.players.get('u1').ships[0].port = 'eisenfels';
  await assert.rejects(act(w, 'ws_set', { shop: 1, recipe: 'planken', target: null }, 'eisenfels'), e => /liegt in Port Royal/.test(e.player));
  acc.players.get('u1').ships[0].port = 'port_royal';

  const gold = acc.players.get('u1').gold;
  await act(w, 'ws_cash', { shop: 1, gold: 300 });
  assert.equal(acc.players.get('u1').gold, gold - 300);
  await assert.rejects(act(w, 'ws_cash', { shop: 1, gold: 99999 }), e => /nur/.test(e.player));
  await act(w, 'ws_cash', { shop: 1, gold: -1e9 });
  assert.equal(acc.players.get('u1').gold, gold, 'höchstens der Inhalt der Kasse');
  await act(w, 'ws_cash', { shop: 1, gold: 120 });
  await act(w, 'ws_put', { shop: 1, item: 'planken', qty: 4 });          // Startausstattung: 10 Planken
  const r = await act(w, 'ws_close', { shop: 1 });
  assert.equal(r.profile.gold, gold);
  assert.equal(r.profile.items.find(i => i.type === 'planken' && i.port).quantity, 10);
  assert.equal((await w.view(acc, 'u1')).buildGold, cost[2]);
});

test('Lager: Menge und Ort wählbar, Umladen zwischen Schiff und Hafenlager', async () => {
  const { acc, make, act } = await bench(), w = make();
  const me = () => acc.players.get('u1'), ship = me().ships[0].id;      // jede Buchung ersetzt das Konto, deshalb immer neu holen
  await act(w, 'ws_build', { kind: 'saegewerk' });
  const at = (type, where) => me().items.filter(i => i.type === type && (where === 'hold' ? i.ship === ship : i.port === 'port_royal')).reduce((a, i) => a + i.quantity, 0);
  const total = () => me().items.reduce((a, i) => a + (i.type === 'holz' ? i.quantity : 0), 0);
  me().items.push({ type: 'holz', name: 'Holz', category: 'rohstoff', quantity: 30, port: null, ship }, { type: 'holz', name: 'Holz', category: 'rohstoff', quantity: 20, port: 'port_royal', ship: null },
    { type: 'holz', name: 'Holz', category: 'rohstoff', quantity: 99, port: 'eisenfels', ship: null });

  await act(w, 'ws_put', { shop: 1, item: 'holz', qty: 12, place: 'hold' });
  assert.deepEqual([at('holz', 'hold'), at('holz', 'store')], [18, 20], 'nur aus dem Laderaum');
  await act(w, 'ws_put', { shop: 1, item: 'holz', qty: 500, place: 'store' });
  assert.deepEqual([at('holz', 'hold'), at('holz', 'store')], [18, 0], 'höchstens, was dort liegt');
  await assert.rejects(act(w, 'ws_put', { shop: 1, item: 'holz', qty: 1, place: 'store' }), e => /Du hast hier kein Holz/.test(e.player));

  await act(w, 'ws_load', { shop: 1, item: 'holz', qty: 8, to: 'store' });
  assert.deepEqual([at('holz', 'hold'), at('holz', 'store')], [10, 8]);
  await act(w, 'ws_load', { shop: 1, item: 'holz', qty: 3, to: 'hold' });
  assert.deepEqual([at('holz', 'hold'), at('holz', 'store')], [13, 5]);
  assert.equal(total() + 32, 149, 'beim Umladen geht nichts verloren und nichts kommt dazu');
  await assert.rejects(act(w, 'ws_load', { shop: 1, item: 'proviant', qty: 1, to: 'store' }), e => /Davon liegt nichts|Ausrüstung/.test(e.player));

  // Voller Laderaum: nur der Rest passt, danach die Meldung
  const room = me().ships[0].cargoCapacity - me().items.filter(i => i.ship === ship && ['nahrung', 'rohstoff', 'bauteil', 'handelsware'].includes(i.category)).reduce((a, i) => a + i.quantity, 0);
  me().items.push({ type: 'hanf', name: 'Hanf', category: 'rohstoff', quantity: room - 2, port: null, ship });
  await act(w, 'ws_load', { shop: 1, item: 'holz', qty: 5, to: 'hold' });
  assert.deepEqual([at('holz', 'hold'), at('holz', 'store')], [15, 3]);
  await assert.rejects(act(w, 'ws_load', { shop: 1, item: 'holz', qty: 3, to: 'hold' }), e => /Laderaum ist voll/.test(e.player));
});

test('Produktion läuft ohne den Besitzer weiter und übersteht einen Neustart', async () => {
  const { acc, eco, make, run, act, blocked } = await bench(), w = make();
  await act(w, 'ws_build', { kind: 'saegewerk' });
  w.entries.get('u1').all.crew.trips = 3;
  await act(w, 'crew_hire', { role: 'verwalter' });
  await act(w, 'crew_shop', { id: 1, shop: 1 });
  await act(w, 'ws_set', { shop: 1, recipe: 'planken', target: null });
  await act(w, 'ws_cash', { shop: 1, gold: 500 });
  await act(w, 'ws_rule', { shop: 1, side: 'buy', item: 'holz', price: 50 });
  w.startReport('u1');
  const wood = eco.ports.port_royal.stock.holz;
  run(w, 600);
  const v = await w.view(acc, 'u1', { withReport: true });
  assert.equal(v.shops[0].store.planken, 10);
  assert.equal(v.news[0].made.planken, 10);
  assert.ok(v.news[0].bought.holz.gold > 0);
  assert.equal(wood - eco.ports.port_royal.stock.holz, v.news[0].bought.holz.n, 'die Rohstoffe fehlen wirklich auf dem Markt');
  await act(w, 'ws_seen');
  assert.deepEqual((await w.view(acc, 'u1', { withReport: true })).news, []);

  await w.save();
  const cash = (await w.view(acc, 'u1')).shops[0].cash;
  const w2 = make();
  await w2.loadAll(acc);
  run(w2, 0);
  assert.equal((await w2.view(acc, 'u1')).shops[0].cash, cash);
  run(w2, 600);
  assert.ok((await w2.view(acc, 'u1')).shops[0].store.planken >= 20);

  // Sucht die Stadt das Holz selbst, bekommt der Verwalter keins
  blocked.add('port_royal:holz');
  run(w2, 3600);
  assert.equal((await w2.view(acc, 'u1')).shops[0].halt, 'markt');
});

test('Ausbau über den Server: Stufe bauen, Weg wählen, zweiten Auftrag geben', async () => {
  const { acc, make, clock, run, act } = await bench(), w = make();
  await act(w, 'ws_build', { kind: 'saegewerk' });
  const shop = async () => (await w.view(acc, 'u1')).shops[0];
  await assert.rejects(act(w, 'ws_second', { shop: 1, recipe: 'holzkohle', target: null }), e => /Auftragsbuch/.test(e.player));
  w.entries.get('u1').all.shops[0].levels.tempo = 2;
  acc.players.get('u1').items.push(...Object.keys(WORKSHOP.lines.tempo.items[2]).map(type => ({ type, name: type, category: 'bauteil', quantity: 100, port: 'port_royal', ship: null })));
  const gold = acc.players.get('u1').gold;
  await act(w, 'ws_upgrade', { shop: 1, line: 'tempo' });
  assert.equal(gold - acc.players.get('u1').gold, WORKSHOP.lines.tempo.gold[2]);
  await assert.rejects(act(w, 'ws_perk', { shop: 1, line: 'tempo', level: 3, pick: 'b' }), e => /zuerst Tempo Stufe 3/.test(e.player));
  clock.t += WORKSHOP.levelMinutes[2] * 60000;
  run(w, 1);
  assert.equal((await shop()).levels.tempo, 3);
  await act(w, 'ws_perk', { shop: 1, line: 'tempo', level: 3, pick: 'b' });
  await assert.rejects(act(w, 'ws_perk', { shop: 1, line: 'tempo', level: 3, pick: 'a' }), e => /schon gewählt/.test(e.player));
  await act(w, 'ws_second', { shop: 1, recipe: 'holzkohle', target: 20 });
  assert.deepEqual((await shop()).second, { recipe: 'holzkohle', target: 20 });
});

test('Scheitert die Datenbank, geht nichts verloren und nichts wird doppelt gebucht', async () => {
  const { acc, make, run, act } = await bench(), w = make();
  await act(w, 'ws_build', { kind: 'saegewerk' });
  const apply = acc.workshopApply, gold = acc.players.get('u1').gold;
  acc.workshopApply = async (...a) => { await apply(...a); throw new Error('Verbindung weg'); };       // gebucht, aber ohne Antwort
  await assert.rejects(act(w, 'ws_cash', { shop: 1, gold: 100 }));
  acc.workshopApply = apply;
  run(w, 5);
  assert.equal((await w.view(acc, 'u1')).shops[0].cash, 100, 'Stand kommt neu aus der Datenbank');
  assert.equal(acc.players.get('u1').gold, gold - 100);
  await act(w, 'ws_cash', { shop: 1, gold: -100 });
  assert.equal(acc.players.get('u1').gold, gold);

  // Mehrere Aktionen und Sicherungen gleichzeitig laufen nacheinander
  await Promise.all([act(w, 'ws_cash', { shop: 1, gold: 10 }), w.save(), act(w, 'ws_cash', { shop: 1, gold: 20 }), w.save(), act(w, 'ws_cash', { shop: 1, gold: 30 })]);
  assert.equal((await w.view(acc, 'u1')).shops[0].cash, 60);
  assert.equal(acc.players.get('u1').gold, gold - 60);
});

test('Speicher-Konto: Werkstätten speichern wie die SQL-Funktionen', async () => {
  const acc = createMemoryAccounts();
  await acc.ensurePlayer('u1', 'Fabi');
  const base = { port: 'port_royal', data: { v: 2, nextId: 1, shops: [] }, gold: 250 };
  let r = await acc.workshopApply('u1', { version: 0, ...base, message: 'gebaut' });
  assert.equal(r.workshop.version, 1);
  assert.equal(r.profile.gold, 250);
  await assert.rejects(acc.workshopApply('u1', { version: 0, ...base }), e => /schon eine Werkstatt/.test(e.player));
  await assert.rejects(acc.workshopApply('u1', { version: 1, ...base, port: 'eisenfels' }), e => /anderen Hafen/.test(e.player));
  // Planken aus dem Hafenlager nehmen (Startausstattung: 10), Fehlschlag ändert nichts
  await assert.rejects(acc.workshopApply('u1', { version: 1, ...base, gold: 0, take: { store: { planken: 11 } } }));
  assert.equal((await acc.workshopGet('u1')).version, 1);
  r = await acc.workshopApply('u1', { version: 1, ...base, gold: -50, take: { store: { planken: 4 } }, give: { hold: { tauwerk: 3 } } });
  assert.equal(r.profile.gold, 300, 'negatives Gold wird ausgezahlt');
  assert.equal(r.profile.items.find(i => i.type === 'planken' && i.port).quantity, 6);
  assert.equal(r.profile.items.find(i => i.type === 'tauwerk' && i.ship).quantity, 3);
  await assert.rejects(acc.workshopApply('u1', { version: 2, ...base, gold: 0, give: { hold: { rundkugel: 3 } } }), e => /Laderaum/.test(e.player));
  assert.deepEqual(await acc.workshopsSave([{ owner: 'u1', version: 1, data: {} }, { owner: 'x', version: 1, data: {} }]), [], 'alte Version wird übersprungen');
  assert.deepEqual(await acc.workshopsSave([{ owner: 'u1', version: 2, data: { shops: [] } }]), [{ owner: 'u1', version: 3 }]);
});

test('Server: Gast baut ein Sägewerk, stellt Planken her und lädt sie ein', async () => {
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
  const ok = async msg => { const v = await port(msg); assert.equal(v.error, undefined, v.error); return v; };
  try {
    let v = await ok({ action: 'view' });
    assert.deepEqual(v.workshop.shops, []);
    assert.equal(v.workshop.buildGold, WORKSHOP.buildGold[0]);
    v = await port({ action: 'ws_set', shop: 1, recipe: 'planken' });
    assert.match(v.error, /gibt es nicht/);

    v = await ok({ action: 'ws_build', kind: 'saegewerk' });
    assert.equal(v.workshop.shops[0].portName, 'Port Royal');
    assert.equal(v.profile.gold, 500 - WORKSHOP.buildGold[0]);
    await ok({ action: 'trade', item: 'holz', qty: 5, place: 'hold' });
    await ok({ action: 'ws_cash', shop: 1, gold: 50 });
    await ok({ action: 'ws_set', shop: 1, recipe: 'planken' });
    v = await ok({ action: 'ws_put', shop: 1, item: 'holz', qty: 5 });
    assert.equal(v.profile.items.filter(i => i.type === 'holz').length, 0, 'Holz liegt in der Werkstatt');
    // 5 x 60 s bei hundertfachem Zeitraffer = 3 s
    await new Promise(r => setTimeout(r, 4300));
    v = await ok({ action: 'view' });
    assert.deepEqual(v.workshop.shops[0].store, { planken: 5 });
    assert.equal(v.workshop.shops[0].halt, 'leer', 'ohne Verwalter kauft niemand nach');
    v = await ok({ action: 'ws_collect', shop: 1, item: 'planken', qty: 5, place: 'hold' });
    assert.deepEqual(v.workshop.shops[0].store, {});
    assert.equal(v.profile.items.find(i => i.type === 'planken' && i.ship).quantity, 5);
    assert.equal(server.workshops.overview()[0].type, 'Sägewerk');
    ws.close();
    for (let i = 0; i < 100 && server.workshops.entries.size; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(server.workshops.entries.size, 0, 'ohne den Gast ist auch seine Werkstatt weg');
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
  const broken = { workshopsAll: async () => { throw Object.assign(new Error('x'), { player: 'x', missing: true }); } };
  const w = createWorkshops({ eco: () => Eco.createEconomy() });
  await w.loadAll(broken);
  const v = await w.view(broken, 'u1');
  assert.deepEqual(v.shops, []);
  assert.match(v.unavailable, /Migration 7/);
  await assert.rejects(w.action(broken, 'u1', { action: 'ws_build', args: { kind: 'schmiede' } }, { port: 'port_royal' }), e => /Migration 7/.test(e.player));
});
