// Tests der Notration: nur im Notfall, nur das Nötigste, teurer, kein Handel.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PORT_RULES, rationFor, buyTotal } from '../src/port/rules.js';
import { startServer } from '../server/index.mjs';
import { createMemoryAccounts } from '../server/accounts.mjs';
import { GOODS } from '../src/world/economy.js';

test('Notration: nur wenn Schiff, Lager und Markt zusammen nicht reichen', () => {
  const need = { crew: 220, gold: 500, aboard: 0, store: 0, market: 0 };        // 220 Mann brauchen 5
  assert.deepEqual(rationFor(need), { own: 0, missing: 5, gold: 60 });
  assert.equal(rationFor({ ...need, market: 5 }), null, 'der Markt reicht');
  assert.equal(rationFor({ ...need, store: 3, market: 2.9 }), null, 'Lager und Markt reichen zusammen');
  assert.equal(rationFor({ ...need, aboard: 5 }), null);
  assert.deepEqual(rationFor({ ...need, aboard: 1, store: 2, market: 1 }), { own: 2, missing: 2, gold: 24 }, 'Eigenes zuerst');
  assert.equal(rationFor({ ...need, gold: 7 }).gold, 7, 'wer zu wenig hat, zahlt, was er hat');
});

test('Notration ist teurer als der höchste Marktpreis', () => {
  assert.ok(PORT_RULES.rationPrice * 5 > buyTotal({ base: GOODS.proviant.base, factor: 1, stock: 5, target: 1000 }, 5));
});

/** Server ohne Uhr und Netzwerk mit einem angemeldeten Kapitän in Port Royal */
async function withCaptain(fn) {
  const accounts = createMemoryAccounts({ t: { id: 'u1', name: 'Fabi' } });
  const server = await startServer({ manual: true, accounts, log: () => {}, world: { npcs: false } });
  const inbox = [], ws = Object.assign(new EventEmitter(), {
    OPEN: 1, readyState: 1, bufferedAmount: 0, send: text => inbox.push(JSON.parse(text)), close() { this.readyState = 3; }, terminate() { this.close(); },
  });
  const ask = async (msg, type) => {
    ws.emit('message', JSON.stringify(msg));
    for (let i = 0; i < 200; i++) {
      const k = inbox.findIndex(m => m.type === type);
      if (k >= 0) return inbox.splice(k, 1)[0];
      await new Promise(setImmediate);
    }
    throw new Error(`keine Antwort vom Typ ${type}`);
  };
  server.connect(ws);
  await ask({ type: 'auth', token: 't' }, 'profile');
  const captain = () => accounts.players.get('u1');
  const food = () => captain().items.filter(i => i.type === 'proviant').reduce((a, i) => a + i.quantity, 0);
  captain().items = captain().items.filter(i => i.type !== 'proviant');
  try { await fn({ captain, food, stock: server.world.economy.ports.port_royal.stock, sail: ration => ask({ type: 'sail', ration }, 'sailed') }); } finally { ws.emit('close'); }
}

test('Auslaufen mit Notration: bezahlt, sofort verbraucht, nichts bleibt übrig', async () => {
  await withCaptain(async ({ captain, food, stock, sail }) => {
    stock.proviant = 1;                             // 80 Mann brauchen 2
    assert.match((await sail(false)).error, /Proviant/, 'ohne Nachfrage gibt es keine');
    assert.equal(captain().gold, 500);
    const r = await sail(true);
    assert.equal(r.error, undefined);
    assert.equal(captain().gold, 476);
    assert.equal(food(), 0);
    assert.equal(stock.proviant, 1, 'der Markt bleibt unberührt');
  });
});

test('Keine Notration, solange der Markt genug hat oder das Schiff nicht seetüchtig ist', async () => {
  await withCaptain(async ({ captain, food, stock, sail }) => {
    stock.proviant = 50;
    assert.match((await sail(true)).error, /Proviant/);
    stock.proviant = 0;
    captain().ships[0].hull = 5;
    assert.match((await sail(true)).error, /Rumpf/);
    assert.equal(captain().gold, 500);
    assert.equal(food(), 0);
  });
});
