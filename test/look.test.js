// Tests der Stil-Auswahl (ohne Browser). Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS, DEFAULT_LOOK, savedLook, saveLook } from '../src/client/look.js';

/** Browser-Speicher nachstellen, danach den alten Zustand zurückholen */
function withStorage(storage, fn) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  try { fn(); } finally {
    if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage;
  }
}
const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('Ohne Wahl gilt der klassische Stil', () => withStorage(memory(), () => {
  assert.equal(DEFAULT_LOOK, 'klassisch');
  assert.equal(savedLook(''), 'klassisch');
}));

test('Die Wahl wird gemerkt, die Adresse geht vor', () => withStorage(memory(), () => {
  saveLook('comic');
  assert.equal(savedLook(''), 'comic');
  assert.equal(savedLook('?stil=klassisch'), 'klassisch');
}));

test('Unbekannte Werte zählen nicht', () => withStorage(memory(), () => {
  for (const v of ['bunt', 'toString', '']) {
    assert.equal(savedLook(`?stil=${v}`), 'klassisch');
    saveLook(v);
    assert.ok(savedLook('') in LOOKS);
    assert.equal(savedLook(''), 'klassisch');
  }
}));

test('Gesperrter Speicher (privater Modus) stört nicht', () => {
  const locked = { getItem() { throw new Error('gesperrt'); }, setItem() { throw new Error('gesperrt'); } };
  withStorage(locked, () => { saveLook('comic'); assert.equal(savedLook(''), 'klassisch'); });
});
