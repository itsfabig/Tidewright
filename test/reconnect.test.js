// Tests zum Wiederverbinden: Nach einem Abbruch muss das Hafenfenster genau
// einmal zurückkommen, bei Angemeldeten erst mit dem Profil. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReconnect, reconnectText } from '../src/client/reconnect.js';

const setup = () => { const calls = []; return { calls, back: createReconnect((...a) => calls.push(a)) }; };
const atSea = { sea: true, portOpen: false, port: null, account: false };
const profile = status => ({ activeShip: 's1', ships: [{ id: 's1', status }] });

test('Erste Verbindung: nichts wiederherzustellen', () => {
  const { calls, back } = setup();
  back.welcome(false);
  assert.equal(back.profile(profile('im_hafen')), false);
  assert.deepEqual(calls, []);
});

test('Gast: sofort zurück in den Hafen, auch nach mehreren Fehlversuchen', () => {
  const { calls, back } = setup();
  back.lost(atSea);
  back.lost({ ...atSea, sea: false });               // zweiter Versuch scheitert, der erste Stand zählt
  back.welcome(false);
  back.welcome(false);
  assert.deepEqual(calls, [[atSea, null]]);
});

test('Angemeldet: wartet auf das Profil', () => {
  const { calls, back } = setup();
  const p = profile('im_hafen');
  back.lost(atSea);
  back.welcome(true);
  assert.equal(calls.length, 0);
  assert.equal(back.profile(p), true);
  assert.equal(back.profile(p), false);              // späteres Profil öffnet nichts mehr
  assert.deepEqual(calls, [[atSea, p]]);
});

test('Abbruch während der Anmeldung: erst der nächste Versuch zählt', () => {
  const { calls, back } = setup();
  back.lost(atSea);
  back.welcome(true);
  back.lost({ ...atSea, sea: false });
  assert.equal(back.profile(null), false);
  back.welcome(true);
  back.profile(null);
  assert.deepEqual(calls, [[atSea, null]]);
});

test('Meldung passt zur Lage', () => {
  const acc = { sea: true, account: true };
  assert.match(reconnectText(atSea, null, 'Port Royal'), /Als Gast fängst du neu an.*Port Royal/);
  assert.match(reconnectText(acc, null, 'Port Royal'), /Anmeldung hat nicht geklappt/);
  assert.match(reconnectText(acc, profile('im_hafen'), 'Eisenfels'), /liegt wieder in Eisenfels/);
  assert.match(reconnectText(acc, profile('auf_see'), 'Eisenfels'), /noch auf See/);
  assert.match(reconnectText({ ...acc, sea: false }, profile('im_hafen'), 'Eisenfels'), /alles wieder da/);
});
