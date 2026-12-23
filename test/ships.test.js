// Tests für Schiffsverlust, Versicherung und die Werft (neue Schiffe).
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { createMemoryAccounts, playerError } from '../server/accounts.mjs';
import { startServer, sanitizePortRequest } from '../server/index.mjs';
import { sanitizeCommand } from '../server/world.mjs';
import { SHIP_TYPES, SHIP_RULES, insuranceCost, insurancePays, resaleValue, insurable, freeCover, START } from '../src/config/schiffe.js';
import { buildQuote } from '../src/port/shipyard.js';
import { marketRow } from '../src/world/economy.js';
import { islandById } from '../src/world/map.js';

const player = async (gold = 20000) => {
  const acc = createMemoryAccounts();
  await acc.ensurePlayer('u', 'Test');
  acc.players.get('u').gold = gold;
  return { acc, me: () => acc.players.get('u') };
};
const denied = (p, re) => assert.rejects(p, err => re.test(err.player));

test('Schiffstypen passen zu Kampfwerten und Datenbank-Migration', () => {
  const sql = ['20261224000000_schiffsverlust', '20270102000000_schiffstypen'].map(f => readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8')).join('\n');
  for (const [id, t] of Object.entries(SHIP_TYPES)) {
    assert.equal(t.crewMax, Sim.CONFIG.hulls[id].crew);
    assert.ok(insurancePays(id) > insuranceCost(id) && insurancePays(id) + insuranceCost(id) < t.price, 'Versicherungsbetrug lohnt sich nicht');
    if (id === 'fregatte') continue;                 // steht in den älteren Migrationen
    const row = sql.match(new RegExp(`\\('${id}',[^)]*\\)`))[0].match(/\d+/g).map(Number).slice(-4);
    assert.deepEqual(row, [t.crewMax, t.ammoCapacity, t.provisionsCapacity, t.cargoCapacity], id);
  }
});

test('Verlust: Schiff und alles an Bord sind weg, Versicherung zahlt, Schaluppe als Ersatz', async () => {
  const { acc, me } = await player(1000);
  const ship = me().activeShip;
  assert.equal(await acc.loseShip('u', ship), null, 'im Hafen geht nichts verloren');
  await acc.shipAction('u', 'insure', { ship, gold: 75 });
  await denied(acc.shipAction('u', 'insure', { ship, gold: 75 }), /schon versichert/);
  await acc.startSortie('u');
  const r = await acc.loseShip('u', ship, { wins: 1, gold: 50, insurance: 300 });
  assert.deepEqual([r.payout, r.replaced, r.profile.gold, r.profile.losses, r.profile.wins], [300, true, 1000 - 75 + 50 + 300, 1, 1]);
  assert.equal(r.profile.ships.length, 1);
  const s = r.profile.ships[0];
  assert.deepEqual([s.type, s.starter, s.port, s.id === r.profile.activeShip], ['schaluppe', true, 'port_royal', true]);
  assert.ok(!r.profile.items.some(i => i.ship === ship));
  assert.equal(insurable(s), false);
  assert.equal(await acc.loseShip('u', ship), null, 'nicht doppelt');
  assert.ok((await acc.startSortie('u')).ship, 'die Schaluppe ist sofort seetüchtig');
});

test('Werft: kaufen, wechseln und verkaufen', async () => {
  const { acc, me } = await player(2000);
  const first = me().activeShip;
  await denied(acc.shipAction('u', 'buy', { type: 'schwer', name: 'X', gold: 9000 }), /du hast nur 2000/);
  await denied(acc.shipAction('u', 'sell', { ship: first, gold: 1 }), /geschenktes/);
  const r = await acc.shipAction('u', 'buy', { type: 'brigg', name: 'Aurora', gold: 1500 });
  const brigg = r.profile.activeShip;
  assert.equal(r.profile.gold, 500); assert.notEqual(brigg, first);
  assert.equal(r.profile.items.filter(i => i.ship === brigg && i.category === 'munition').reduce((a, i) => a + i.quantity, 0), 168, 'Munition gehört dazu');
  await denied(acc.shipAction('u', 'sell', { ship: first, gold: 1 }), /Übernimm zuerst/);
  await acc.trade('u', { port: 'port_royal', item: 'holz', qty: 5, gold: 10, place: 'hold' });
  await denied(acc.shipAction('u', 'sell', { ship: brigg, gold: 600 }), /Laderaum/);
  await acc.trade('u', { port: 'port_royal', item: 'holz', qty: -5, gold: 10, place: 'hold' });
  assert.equal((await acc.shipAction('u', 'switch', { ship: first })).profile.activeShip, first);
  await denied(acc.shipAction('u', 'switch', { ship: 'fremd' }), /nicht im Hafen/);
  await acc.shipAction('u', 'switch', { ship: brigg });
  const sold = await acc.shipAction('u', 'sell', { ship: brigg, gold: resaleValue({ type: 'brigg', hull: 100, rig: 100 }) });
  assert.deepEqual([sold.profile.gold, sold.profile.ships.length, sold.profile.activeShip], [1100, 1, first]);
  me().gold = 1e6;
  for (let i = 1; i < SHIP_RULES.maxShips; i++) await acc.shipAction('u', 'buy', { type: 'schaluppe', name: 'S', gold: 500 });
  await denied(acc.shipAction('u', 'buy', { type: 'schaluppe', name: 'S', gold: 500 }), /Mehr als 5/);
});

test('Werft-Anfragen werden geprüft', () => {
  assert.deepEqual(sanitizePortRequest({ action: 'ship_buy', shipType: 'brigg', gold: 1 }), { action: 'ship_buy', args: { type: 'brigg' } });
  for (const shipType of ['__proto__', 'galeone', 3, undefined]) assert.equal(sanitizePortRequest({ action: 'ship_buy', shipType }), null);
  assert.equal(sanitizePortRequest({ action: 'ship_switch', ship: 'x'.repeat(65) }), null);
  assert.deepEqual(sanitizePortRequest({ action: 'ship_sell', gold: 99999 }).args, {}, 'den Preis macht der Server');
});

// ------------------------------------------------------------ über das Netzwerk

async function withGuest(fn) {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`), inbox = [];
  ws.on('message', d => { const m = JSON.parse(d); if (m.type !== 'snapshot') inbox.push(m); });
  const next = async type => {
    for (const end = Date.now() + 12000; Date.now() < end; await new Promise(r => setTimeout(r, 10))) {
      const i = inbox.findIndex(m => m.type === type);
      if (i >= 0) return inbox.splice(i, 1)[0];
    }
    throw new Error(`keine Antwort vom Typ ${type}`);
  };
  const ask = msg => { ws.send(JSON.stringify({ type: 'port', ...msg })); return next('port'); };
  const sail = () => { ws.send(JSON.stringify({ type: 'sail' })); return next('sailed'); };
  try {
    const { id } = await next('welcome');
    const ship = () => Sim.getShip(server.world.state, server.world.shipOf(id));
    const sink = () => { const s = ship(); s.structure = 0; s.alive = false; s.cause = 'Rumpf zerbrochen'; s.defeatedAt = server.world.state.time - 10; };
    const enter = port => { const s = ship(), p = islandById(port).port; s.x = p.x; s.y = p.y; };
    const purse = gold => { server.guests.players.get(`gast-${id}`).gold = gold; };
    await fn({ server, ask, sail, next, ship, sink, enter, purse });
  } finally { ws.close(); await server.close(); }
}

test('Im Netzwerk: neues Schiff segelt mit eigenem Rumpf, nach dem Untergang bleibt die alte Schaluppe', async () => {
  await withGuest(async ({ server, ask, sail, next, ship, sink, purse }) => {
    purse(5000);
    // 5 Segeltuch liegen vom Start an im Hafenlager
    const rest = 5000 - buildQuote('brigg', item => (item === 'segeltuch' ? 5 : 0), item => marketRow(server.world.economy, 'port_royal', item)).gold;
    let r = await ask({ action: 'ship_buy', shipType: 'brigg' });
    assert.equal(r.profile.gold, rest);
    r = await ask({ action: 'ship_insure' });
    assert.equal(r.profile.gold, rest - insuranceCost('brigg'));
    const gold = r.profile.gold;
    assert.equal((await sail()).error, undefined);
    assert.deepEqual([ship().hull, ship().crewMax, ship().gunsFitted, ship().speedMul], ['brigg', 140, 6, SHIP_TYPES.brigg.speed]);
    sink();
    const d = await next('docked');
    assert.equal(d.outcome, 'niederlage');
    assert.equal(d.lost.payout, insurancePays('brigg')); assert.equal(d.lost.replaced, false);
    assert.equal(d.profile.gold, gold + d.lost.payout);
    assert.deepEqual(d.profile.ships.map(s => s.type), ['schaluppe']);
    assert.equal((await sail()).error, undefined, 'und es geht sofort weiter');
  });
});

test('Im Netzwerk: Die erste Schaluppe versichert niemand, dafür gibt es immer umsonst eine neue', async () => {
  await withGuest(async ({ ask, sail, next, sink }) => {
    const first = (await ask({ action: 'view' })).profile;
    assert.deepEqual([first.ships[0].type, freeCover(first.ships[0])], ['schaluppe', false]);
    assert.match((await ask({ action: 'ship_insure' })).error, /geschenkte Schaluppe/);
    for (let i = 0; i < 2; i++) {
      assert.equal((await sail()).error, undefined); sink();
      const d = await next('docked');
      assert.deepEqual([d.lost.payout, d.lost.replaced, d.profile.gold], [0, true, first.gold]);
      assert.equal(d.profile.ships[0].type, 'schaluppe');
    }
  });
});

test('Neue Kapitäne: Schaluppe mit passender Ausrüstung, in der Datenbank genauso', async () => {
  const profile = await createMemoryAccounts().ensurePlayer('u', 'Test'), t = SHIP_TYPES[START.type];
  assert.deepEqual([profile.ships.length, profile.ships[0].type, profile.ships[0].crew, profile.gold], [1, 'schaluppe', 80, 500]);
  const { proviant, ...ammo } = START.aboard;
  assert.ok(proviant <= t.provisionsCapacity && Object.values(ammo).reduce((a, n) => a + n, 0) <= t.ammoCapacity, 'passt an Bord');
  const sql = readFileSync(new URL('../supabase/migrations/20270101000000_zwei_reiche.sql', import.meta.url), 'utf8');
  const fn = sql.slice(sql.indexOf('function public.ensure_player'));
  assert.match(fn, new RegExp(`where id = '${START.type}'`));
  assert.match(fn, new RegExp(`v_name, ${START.gold}, '${START.port}'`));
  for (const [item, n] of Object.entries(START.aboard)) assert.match(fn, new RegExp(`'${item}', +p_id, ${n}, +v_ship`));
  for (const [item, n] of Object.entries(START.store)) assert.match(fn, new RegExp(`'${item}', +p_id, ${n}, +'${START.port}'`));
});

test('Im Netzwerk: große Schiffe gibt es nicht überall, Wechsel führt in den anderen Hafen, Post zahlt nicht ohne Fahrt', async () => {
  await withGuest(async ({ ask, sail, next, enter, purse }) => {
    purse(30000);
    await sail(); enter('fischerhuk'); await next('docked');
    assert.match((await ask({ action: 'ship_buy', shipType: 'schwer' })).error, /baut keine/);
    const old = (await ask({ action: 'view' })).profile.activeShip;
    await ask({ action: 'ship_buy', shipType: 'schaluppe' });
    await sail(); enter('port_royal'); await next('docked');
    assert.ok((await ask({ action: 'mail', to: 'fischerhuk' })).mail.current);
    const r = await ask({ action: 'ship_switch', ship: old });
    assert.equal(r.port.id, 'fischerhuk');
    await sail(); enter('fischerhuk');
    assert.equal((await next('docked')).mail, 0);
  });
});

test('Fehlt Migration 6, wird das Schiff wie früher abgeschleppt', async () => {
  const token = 'geheimes-token-mit-genug-zeichen';
  const accounts = createMemoryAccounts({ [token]: { id: 'u', name: 'Anne' } });
  accounts.loseShip = async () => { throw Object.assign(playerError('fehlt'), { missing: true }); };
  const server = await startServer({ port: 0, log: () => {}, accounts, world: { npcs: false } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`), got = {};
  const wait = async type => { for (let i = 0; i < 1000 && !got[type]; i++) await new Promise(r => setTimeout(r, 10)); return got[type]; };
  ws.on('message', d => { const m = JSON.parse(d); got[m.type] = m; });
  try {
    const { id } = await wait('welcome');
    ws.send(JSON.stringify({ type: 'auth', token })); await wait('profile');
    ws.send(JSON.stringify({ type: 'sail' })); await wait('sailed');
    const s = Sim.getShip(server.world.state, server.world.shipOf(id));
    s.structure = 0; s.alive = false; s.defeatedAt = server.world.state.time - 10;
    const d = await wait('docked');
    assert.equal(d.outcome, 'niederlage'); assert.equal(d.lost, undefined);
    assert.equal(d.profile.ships[0].type, 'schaluppe'); assert.equal(d.profile.losses, 1);
  } finally { ws.close(); await server.close(); }
});

// ---------------------------------------------------------------- Fahrverhalten

const DEG = Math.PI / 180, STEP = 1 / 60;
/** Ein Schiff allein bei gleichmäßigem Wind, deg: Kurs zum Wind */
function trial(hull, deg, { load = 0, storm = false } = {}) {
  const st = Sim.createState(1), s = Sim.createShip('a', 'a', '', 2000, 2000, st.wind.from + deg * DEG, hull);
  Object.assign(st.wind, { nextShift: 1e9, target: st.wind.from });
  Object.assign(s, { speedMul: SHIP_TYPES[hull].speed, cargoLoad: load, sail: 0, sailTarget: 0 });
  st.ships = [s];
  if (storm) st.weather = { cells: [{ type: 'sturm', x: 2000, y: 2000, vx: 0, vy: 0, r: 1500, from: -1e3, until: 1e6 }] };
  /** Fährt `sec` Sekunden auf der Stelle weiter. Rückgabe: mittlere Fahrt der letzten 20 Sekunden */
  const run = (sec, cmd) => {
    let sum = 0, n = 0;
    for (let i = 0; i < sec / STEP; i++) { s.x = s.y = 2000; Sim.step(st, { a: cmd }, STEP); if (i * STEP > sec - 20) { sum += s.speed; n++; } }
    return sum / n;
  };
  return { st, s, run };
}
const pace = (hull, deg, o) => trial(hull, deg, o).run(45, { sailSet: 1 });

test('Fahrverhalten: Höchsttempo nah beieinander, aber kein Schiff ist auf jedem Kurs das schnellste', () => {
  const types = Object.keys(SHIP_TYPES), top = types.map(t => Math.max(...[80, 95, 120, 140].map(d => pace(t, d))));
  assert.ok(Math.max(...top) / Math.min(...top) < 1.15, `Höchsttempo ${top.map(v => v.toFixed(1))}`);
  // Jedes schnelle Schiff hat einen Kurs, auf dem ein stärkeres es einholt
  for (const [fast, strong] of [['schaluppe', 'brigg'], ['schoner', 'brigg'], ['korvette', 'fregatte'], ['korvette', 'schwer'], ['schoner', 'schwer']]) {
    assert.ok(pace(fast, 60) > pace(strong, 60) * 1.1, `${fast} gewinnt am Wind gegen ${strong}`);
    assert.ok(pace(fast, 180) < pace(strong, 180), `${strong} holt ${fast} vor dem Wind ein`);
  }
});

test('Fahrverhalten: große Schiffe kommen langsamer in Fahrt, laufen länger nach und drehen weiter', () => {
  const measure = hull => {
    const { st, s } = trial(hull, 95), top = pace(hull, 95), go = (cmd, until) => { let t = 0; while (!until() && t < 60) { Sim.step(st, { a: cmd }, STEP); t += STEP; } return t; };
    s.sail = s.sailTarget = 1;
    const start = go({ sailSet: 1 }, () => s.speed > top * 0.85), from = s.heading;
    const turn = go({ sailSet: 1, rudder: 1 }, () => Math.abs(Sim.wrap(s.heading - from)) > 170 * DEG), v = s.speed;
    return { start, turn, stop: go({ sailSet: 0 }, () => s.speed < v * 0.25) };
  };
  const [small, mid, big, fat] = ['schaluppe', 'fregatte', 'schwer', 'fleute'].map(measure);
  for (const k of ['start', 'turn', 'stop']) {
    assert.ok(mid[k] > small[k] * 1.2 && big[k] > mid[k] * 1.2 && fat[k] > mid[k] * 1.2, `${k}: ${[small, mid, big, fat].map(m => m[k].toFixed(1))}`);
  }
});

test('Fahrverhalten: volle Ladung bremst die Fleute kaum, die Korvette deutlich', () => {
  const loss = hull => 1 - pace(hull, 120, { load: 1 }) / pace(hull, 120);
  assert.ok(loss('fleute') < 0.07 && loss('korvette') > 0.17, `${loss('fleute')}, ${loss('korvette')}`);
});

test('Rudern: auf Befehl in jede Richtung, langsamer als Kreuzen, im Sturm kaum noch, und liegen bleiben geht weiter', () => {
  const row = { sailSet: 0, row: true };
  for (const hull of Object.keys(SHIP_TYPES)) {
    const head = trial(hull, 0).run(40, row), stern = trial(hull, 180).run(40, row);
    assert.ok(head > 0.8 && stern > head * 1.5, `${hull}: ${head}, ${stern}`);
    assert.ok(head < pace(hull, 60) * Math.cos(60 * DEG) * 0.6, `${hull}: Kreuzen bringt mehr`);
    assert.ok(trial(hull, 0, { storm: true }).run(40, row) < head * 0.5, `${hull}: im Sturm`);
  }
  assert.ok(trial('schaluppe', 0).run(40, row) > trial('schwer', 0).run(40, row) * 1.7, 'kleine rudern besser');
  const { s, run } = trial('brigg', 90);
  assert.ok(run(30, row) > 1 && s.rowing);
  assert.ok(Math.abs(run(40, { sailSet: 0 })) < 0.1 && !s.rowing, 'Segel gestrichen ohne Befehl: das Schiff liegt');
  run(5, row); run(5, { sailSet: 0.5 });
  assert.equal(s.rowing, false, 'Segel setzen beendet das Rudern');
});

test('Rudern: der Server nimmt den Befehl nur mit gestrichenen Segeln an', () => {
  assert.deepEqual(sanitizeCommand({ sailSet: 0, row: true }), { rudder: 0, sailSet: 0, row: true });
  for (const raw of [{ row: true }, { sailSet: 1, row: true }, { sailSet: 0, row: 1 }]) assert.equal(sanitizeCommand(raw).row, undefined);
});
