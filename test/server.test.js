// Tests des Mehrspieler-Servers: Welt ohne Netzwerk und ein echter
// Durchlauf mit zwei WebSocket-Clients.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { createWorld, sanitizeCommand, ROUND_RESTART, TICK } from '../server/world.mjs';
import { startServer } from '../server/index.mjs';

const runTicks = (world, n) => { for (let i = 0; i < n; i++) world.tick(); };

test('Erste zwei Spieler bekommen ein Schiff, der dritte schaut zu', () => {
  const w = createWorld();
  assert.equal(w.join(1), 'a');
  assert.equal(w.join(2), 'b');
  assert.equal(w.join(3), null);
  w.leave(1);
  assert.equal(w.shipOf(3), 'a', 'Zuschauer rückt auf den freien Platz');
});

test('Freies Schiff segelt die KI, mit Namenszusatz', () => {
  const w = createWorld();
  w.join(1);
  assert.match(Sim.getShip(w.state, 'b').name, /\(KI\)/);
  assert.doesNotMatch(Sim.getShip(w.state, 'a').name, /\(KI\)/);
  runTicks(w, 600);
  const b = Sim.getShip(w.state, 'b');
  assert.ok(Math.abs(b.speed) > 1, 'KI-Schiff nimmt Fahrt auf');
});

test('Eingaben steuern das eigene Schiff, Einmal-Aktionen wirken einmal', () => {
  const w = createWorld();
  w.join(1); w.join(2);
  w.input(1, { rudder: 1, fire: 'port' });
  w.tick();
  const a = Sim.getShip(w.state, 'a');
  assert.ok(a.reload.port > 0, 'Breitseite gefeuert');
  assert.equal(a.rudderInput, 1);
  const salvos = a.salvoCount;
  runTicks(w, 10);
  assert.equal(a.salvoCount, salvos, 'kein zweiter Schuss ohne neue Eingabe');
  assert.equal(a.rudderInput, 1, 'Ruder bleibt gelegt');
  assert.equal(Sim.getShip(w.state, 'b').rudderInput, 0, 'anderes Schiff unberührt');
});

test('Unsinnige Eingaben werden verworfen', () => {
  assert.equal(sanitizeCommand(null), null);
  assert.deepEqual(sanitizeCommand({ rudder: 'x', repair: '__proto__', ammo: 'toString', fire: 'up', sailSet: 0.3 }), { rudder: 0 });
  assert.equal(sanitizeCommand({ rudder: 9 }).rudder, 1);
  assert.equal(sanitizeCommand({ aim: { x: NaN, y: 1 } }).aim, undefined);
  const w = createWorld();
  w.join(1);
  w.input(1, { repair: '__proto__' });
  w.tick();
  assert.equal(({}).t, undefined);
});

test('Nach Gefechtsende beginnt eine neue Runde', () => {
  const w = createWorld();
  w.join(1); w.join(2);
  Sim.getShip(w.state, 'b').structure = 0;
  w.tick();
  assert.equal(w.state.winner, 'a');
  const snap = w.snapshot();
  assert.ok(snap.events.some(e => e.type === 'result' && e.winner === 'a'));
  runTicks(w, Math.ceil(ROUND_RESTART / TICK) + 2);
  assert.equal(w.state.result, null);
  assert.ok(w.state.time < 1);
});

test('Zwei Browser über WebSocket: Willkommen, Snapshots, Steuerung', async () => {
  const server = await startServer({ port: 0, log: () => {} });
  const url = `ws://127.0.0.1:${server.port}/ws`;
  const open = () => new Promise((ok, fail) => {
    const ws = new WebSocket(url), inbox = [];
    ws.on('message', d => inbox.push(JSON.parse(d)));
    ws.once('open', () => ok({ ws, inbox }));
    ws.once('error', fail);
  });
  const waitFor = async (inbox, pred, ms = 2000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const m = inbox.findLast(pred);
      if (m) return m;
      await new Promise(r => setTimeout(r, 20));
    }
    throw new Error('Nachricht kam nicht an');
  };
  try {
    const p1 = await open(), p2 = await open();
    assert.equal((await waitFor(p1.inbox, m => m.type === 'welcome')).you, 'a');
    assert.equal((await waitFor(p2.inbox, m => m.type === 'welcome')).you, 'b');
    const snap = await waitFor(p2.inbox, m => m.type === 'snapshot');
    assert.equal(snap.you, 'b');
    assert.equal(snap.state.ships.length, 2);
    assert.ok(snap.slots.every(s => s.human));

    p1.ws.send(JSON.stringify({ type: 'input', cmd: { rudder: -1 } }));
    const steered = await waitFor(p2.inbox, m => m.type === 'snapshot' && m.state.ships[0].rudderInput === -1);
    assert.equal(steered.state.ships[1].rudderInput, 0);

    p1.ws.send('kein JSON');                     // darf den Server nicht stören
    p2.ws.close();
    await waitFor(p1.inbox, m => m.type === 'snapshot' && m.slots[1].human === false);
    p1.ws.close();
  } finally {
    await server.close();
  }
});

test('Browser-Sicht: eigenes Schiff heißt player, Gegner enemy', async () => {
  const { toView } = await import('../src/client/net.js');
  const w = createWorld();
  w.join(1); w.join(2);
  Sim.getShip(w.state, 'a').structure = 0;
  w.tick();
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  const rename = toView(snap.state, 'b');
  const events = rename(snap.events);
  assert.deepEqual(snap.state.ships.map(s => [s.id, s.team]), [['enemy', 'enemy'], ['player', 'player']]);
  assert.equal(snap.state.result, 'win');
  assert.ok(events.some(e => e.type === 'result' && e.result === 'win'));
  assert.ok(events.some(e => e.type === 'sunk' && e.ship === 'enemy'));
});
