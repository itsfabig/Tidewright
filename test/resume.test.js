// Tests zum Weiterspielen nach einem Verbindungsabbruch: Schiff, Ladung und
// Gold müssen noch da sein. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import * as Sim from '../src/sim/index.js';
import { islandById } from '../src/world/map.js';
import { startServer } from '../server/index.mjs';
import { createMemoryAccounts } from '../server/accounts.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function withServer(opts, fn) {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false, weather: false }, ...opts });
  const open = async (query = '') => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws${query}`), inbox = [];
    ws.on('message', d => inbox.push(JSON.parse(d)));
    await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail); });
    const get = async (pred, ms = 3000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
        const i = inbox.findIndex(typeof pred === 'string' ? m => m.type === pred : pred);
        if (i >= 0) return inbox.splice(i, 1)[0];
      }
      throw new Error(`Nachricht kam nicht an: ${pred}`);
    };
    const p = { ws, inbox, get, send: m => ws.send(JSON.stringify(m)) };
    p.hello = await get('welcome');
    return p;
  };
  try { await fn({ server, open }); } finally { await server.close(); }
}

async function putToSea(p) {
  p.send({ type: 'port', action: 'trade', item: 'rum', qty: 5 });
  assert.ok(!(await p.get('port')).error);
  p.send({ type: 'sail', ration: true });
  assert.ok((await p.get('sailed')).profile);
  return (await p.get(m => m.type === 'snapshot' && m.you)).you;
}

test('Abbruch auf See: dieselbe Fahrt geht weiter, bis dahin sind die Segel eingeholt', () => withServer({}, async ({ server, open }) => {
  const a = await open();
  const ship = await putToSea(a);
  assert.equal(Sim.getShip(server.world.state, ship).name, `Möwe (Gast ${a.hello.id})`, 'Gäste sind zu unterscheiden');
  a.send({ type: 'input', cmd: { rudder: 0.5, sailSet: 1 } });
  await sleep(100);
  a.ws.terminate();
  await sleep(150);
  assert.equal(Sim.getShip(server.world.state, ship).sailTarget, 0);

  const b = await open('?delta=1');
  b.send({ type: 'resume', token: a.hello.resume });
  const r = await b.get('resumed');
  assert.equal(r.ok, true); assert.equal(r.sea, true); assert.equal(r.origin, 'port_royal');
  assert.ok(r.profile.gold < 500, 'Gold nach dem Einkauf, kein neuer Gast');
  b.inbox.length = 0;
  const snap = await b.get(m => m.type === 'snapshot');
  assert.equal(snap.you, ship);
  assert.deepEqual(snap.hold.items, { rum: 5 });
  assert.ok(snap.ships, '?delta gilt auch nach dem Fortsetzen');
  b.send({ type: 'input', cmd: { rudder: 0, sailSet: 1 } });
  await sleep(100);
  assert.equal(Sim.getShip(server.world.state, ship).sailTarget, 1);
  assert.equal(server.world.players, 1, 'keine übrig gebliebene Verbindung');
}));

test('Zu lange weg: Fahrt endet, das Kennwort gilt nicht mehr', () => withServer({ resumeWait: { sea: 0.2, port: 0.2 } }, async ({ server, open }) => {
  const a = await open();
  await putToSea(a);
  a.ws.terminate();
  await sleep(1500);
  assert.equal(server.world.players, 0);
  const b = await open();
  b.send({ type: 'resume', token: a.hello.resume });
  assert.equal((await b.get('resumed')).ok, false);
  b.send({ type: 'port', action: 'view' });
  assert.equal((await b.get('port')).profile.gold, 500, 'spielt als neuer Gast');
}));

test('Wer das Spiel ordentlich verlässt, bleibt nicht zurück', () => withServer({}, async ({ server, open }) => {
  const a = await open();
  await putToSea(a);
  a.ws.close();
  await sleep(150);
  assert.equal(server.world.players, 0);
}));

test('Zweites Fenster mit demselben Kennwort nimmt dem ersten nichts weg', () => withServer({}, async ({ open }) => {
  const a = await open(), b = await open();
  b.send({ type: 'resume', token: a.hello.resume });
  assert.equal((await b.get('resumed')).ok, false);
  assert.equal(a.ws.readyState, WebSocket.OPEN);
  b.send({ type: 'resume', token: 'geraten' });
  assert.equal((await b.get('resumed')).ok, false);
}));

test('Alte Leitung antwortet nicht mehr (Netzwechsel): Der Spieler kommt trotzdem zurück', () => withServer({}, async ({ open }) => {
  const a = await open();
  const ship = await putToSea(a);
  a.ws._socket.pause();                              // hängt, ohne dass der Server es merkt
  const b = await open();
  b.send({ type: 'resume', token: a.hello.resume });
  assert.equal((await b.get('resumed')).ok, true);
  b.inbox.length = 0;
  assert.equal((await b.get('snapshot')).you, ship);
}));

test('Während der Abwesenheit eingelaufen: Die Meldung kommt nach', () => withServer({}, async ({ server, open }) => {
  const a = await open();
  const ship = await putToSea(a);
  a.ws.terminate();
  await sleep(50);
  const dest = islandById('fischerhuk').port;
  Object.assign(Sim.getShip(server.world.state, ship), { x: dest.x, y: dest.y, speed: 0 });
  await sleep(300);
  const b = await open();
  b.send({ type: 'resume', token: a.hello.resume });
  const r = await b.get('resumed');
  assert.equal(r.sea, false); assert.equal(r.port, 'fischerhuk');
  assert.deepEqual((await b.get('docked')).cargo, { rum: 5 });
}));

test('Konto: erneute Anmeldung auf See lässt das Schiff in Ruhe, ein anderes Gerät bekommt den gespeicherten Stand', async () => {
  const accounts = { ...createMemoryAccounts(), verify: async token => ({ id: token, name: 'Anne' }) };
  await withServer({ accounts }, async ({ server, open }) => {
    const a = await open();
    a.send({ type: 'auth', token: 'anne' });
    await a.get('profile');
    const ship = await putToSea(a);
    a.send({ type: 'auth', token: 'anne' });
    assert.ok((await a.get('profile')).profile);
    assert.ok(Sim.getShip(server.world.state, ship), 'Schiff ist noch da');
    a.ws.terminate();
    await sleep(100);
    const b = await open();
    b.send({ type: 'auth', token: 'anne' });
    const { profile } = await b.get('profile');
    assert.equal(profile.ships.find(s => s.id === profile.activeShip).status, 'im_hafen');
    assert.equal(server.world.players, 1);
  });
});
