// Tests der sparsamen Snapshots: Der Browser muss immer denselben Stand haben
// wie bei vollständigen Snapshots, nur mit viel weniger Daten. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../server/world.mjs';
import { createEncoder, createDecoder, round } from '../src/net/snapshot.js';

const plain = snap => JSON.parse(JSON.stringify(snap, round));

test('Browser hat nach jedem Snapshot den vollständigen Stand, trotz Vorhersage dazwischen', () => {
  let seed = 3;
  const w = createWorld({ random: () => ((seed = (seed * 16807) % 2147483647) / 2147483647) });
  w.join(1); w.join(2);
  w.launch(1, 'port_royal'); w.launch(2, 'port_royal');
  w.input(1, { rudder: 0.2, sailSet: 1 });
  const encode = createEncoder(), decode = createDecoder();
  let sent = 0, whole = 0, changes = 0, far = null;
  for (let i = 0; i < 60 * 90; i++) {
    if (i === 60 * 60) w.leave(2);                     // Schiff verschwindet
    if (!w.tick()) continue;
    const snap = { type: 'snapshot', ...w.snapshotFor(1) }, text = encode(snap);
    const got = decode(JSON.parse(text));
    assert.deepEqual(got, plain(snap));
    sent += text.length; whole += JSON.stringify(snap).length;
    const now = got.state.ships.filter(s => s.far).map(s => s.id).join();
    if (far != null && far !== now) changes++;
    far = now;
    for (const s of got.state.ships) { s.x += 5; if (s.reload) s.reload.port = 99; }     // der Browser rechnet darauf weiter
  }
  assert.ok(changes > 0, 'Schiffe wechseln zwischen nah und fern');
  assert.ok(sent < whole / 3, `${sent} statt ${whole} Zeichen`);
});

test('Fällt ein Feld weg, bleibt es nicht stehen', () => {
  const encode = createEncoder(), decode = createDecoder();
  const via = ship => decode(JSON.parse(encode({ type: 'snapshot', state: { time: 1, ships: [ship] }, events: [] }))).state.ships[0];
  assert.deepEqual(via({ id: 'a', x: 1, mine: true, far: true }), { id: 'a', x: 1, mine: true, far: true });
  assert.deepEqual(via({ id: 'a', x: 2 }), { id: 'a', x: 2 });
});

test('Vollständige Snapshots (Server ohne delta) bleiben unverändert', () => {
  const msg = { type: 'snapshot', state: { ships: [{ id: 'a' }] } };
  assert.deepEqual(createDecoder()(structuredClone(msg)), msg);
});
