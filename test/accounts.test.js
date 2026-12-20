// Tests für Anmeldung und gespeicherte Spielerdaten, ohne echtes Supabase:
// createMemoryAccounts() verhält sich wie die Datenbank-Funktionen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { startServer, REWARDS } from '../server/index.mjs';
import { createWorld } from '../server/world.mjs';
import { createMemoryAccounts, supabaseConfigFromEnv } from '../server/accounts.mjs';

const TOKENS = {
  'token-fabi-xxxxxxxxxxxxxxxx': { id: 'u1', name: 'Fabi' },
  'token-gast-yyyyyyyyyyyyyyyy': { id: 'u2', name: 'Lotte' },
};

async function withServer(opts, fn) {
  const server = await startServer({ port: 0, log: () => {}, ...opts });
  const url = `ws://127.0.0.1:${server.port}/ws`;
  const open = () => new Promise((ok, fail) => {
    const ws = new WebSocket(url), inbox = [];
    ws.on('message', d => inbox.push(JSON.parse(d)));
    ws.once('open', () => ok({ ws, inbox, send: m => ws.send(JSON.stringify(m)) }));
    ws.once('error', fail);
  });
  try { await fn({ server, open }); } finally { await server.close(); }
}

const waitFor = async (inbox, pred, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = inbox.findLast(pred);
    if (m) return m;
    await new Promise(r => setTimeout(r, 15));
  }
  throw new Error('Nachricht kam nicht an');
};

test('Zugangsdaten aus .env: vollständig, leer, unvollständig, vertauscht', () => {
  assert.deepEqual(supabaseConfigFromEnv({}), { config: null, missing: [] });
  assert.deepEqual(supabaseConfigFromEnv({ SUPABASE_URL: 'https://x.supabase.co' }).missing, ['SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY']);
  const ok = supabaseConfigFromEnv({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_a', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_b' });
  assert.equal(ok.config.secret, 'sb_secret_a');
  const slash = supabaseConfigFromEnv({ SUPABASE_URL: 'https://x.supabase.co/rest/v1/', SUPABASE_SECRET_KEY: 'sb_secret_a', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_b' });
  assert.equal(slash.config.url, 'https://x.supabase.co', 'mitkopierter API-Pfad wird entfernt');
  const swapped = supabaseConfigFromEnv({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SECRET_KEY: 'sb_publishable_b', SUPABASE_PUBLISHABLE_KEY: 'sb_secret_a' });
  assert.equal(swapped.config, null);
});

test('config.json verrät nur den öffentlichen Schlüssel, .env wird nie ausgeliefert', async () => {
  await withServer({ accounts: createMemoryAccounts(), publicAuth: { url: 'https://x.supabase.co', key: 'sb_publishable_b', secret: 'sb_secret_a' } }, async ({ server }) => {
    const cfg = await (await fetch(`http://127.0.0.1:${server.port}/config.json`)).json();
    assert.deepEqual(cfg, { auth: { url: 'https://x.supabase.co', key: 'sb_publishable_b' } });
    assert.equal((await fetch(`http://127.0.0.1:${server.port}/.env`)).status, 403);
    assert.equal((await fetch(`http://127.0.0.1:${server.port}/server/accounts.mjs`)).status, 403);
  });
  await withServer({}, async ({ server }) => {
    const cfg = await (await fetch(`http://127.0.0.1:${server.port}/config.json`)).json();
    assert.deepEqual(cfg, { auth: null }, 'ohne Supabase: Gastmodus');
  });
});

test('Gastmodus: auth ohne Datenbank wird freundlich abgelehnt, Spiel läuft weiter', async () => {
  await withServer({}, async ({ open }) => {
    const p = await open();
    assert.equal((await waitFor(p.inbox, m => m.type === 'welcome')).accounts, false);
    p.send({ type: 'auth', token: 'token-fabi-xxxxxxxxxxxxxxxx' });
    const prof = await waitFor(p.inbox, m => m.type === 'profile');
    assert.equal(prof.profile, null);
    assert.match(prof.error, /Gast/);
    await waitFor(p.inbox, m => m.type === 'snapshot');
    p.ws.close();
  });
});

test('Anmelden: Profil kommt zurück, Schiff trägt den Kapitänsnamen, falsches Token scheitert', async () => {
  const accounts = createMemoryAccounts(TOKENS);
  await withServer({ accounts }, async ({ open }) => {
    const p = await open();
    p.send({ type: 'auth', token: 'falsch' });
    assert.equal((await waitFor(p.inbox, m => m.type === 'profile')).profile, null);
    p.inbox.length = 0;
    p.send({ type: 'auth', token: 'token-fabi-xxxxxxxxxxxxxxxx' });
    const prof = await waitFor(p.inbox, m => m.type === 'profile' && m.profile);
    assert.equal(prof.profile.name, 'Fabi');
    assert.equal(prof.profile.gold, 500);
    assert.equal(prof.profile.ships[0].name, 'Möwe');
    const snap = await waitFor(p.inbox, m => m.type === 'snapshot' && /Fabi/.test(m.state.ships[0].name));
    assert.equal(snap.state.ships[0].name, 'Fregatte Möwe (Fabi)');

    p.send({ type: 'logout' });
    await waitFor(p.inbox, m => m.type === 'snapshot' && m.state.ships[0].name === 'Fregatte Möwe');
    p.ws.close();
  });
});

test('Dasselbe Konto in zweitem Fenster wirft das erste hinaus', async () => {
  const accounts = createMemoryAccounts(TOKENS);
  await withServer({ accounts }, async ({ open }) => {
    const a = await open(), b = await open();
    const closed = new Promise(ok => a.ws.once('close', code => ok(code)));
    a.send({ type: 'auth', token: 'token-fabi-xxxxxxxxxxxxxxxx' });
    await waitFor(a.inbox, m => m.type === 'profile' && m.profile);
    b.send({ type: 'auth', token: 'token-fabi-xxxxxxxxxxxxxxxx' });
    await waitFor(b.inbox, m => m.type === 'profile' && m.profile);
    assert.ok(a.inbox.some(m => m.type === 'kicked'));
    assert.equal(await closed, 4001);
    b.ws.close();
  });
});

test('Gefecht vorbei: Sieger und Verlierer bekommen Gold und Statistik', async () => {
  const accounts = createMemoryAccounts(TOKENS);
  await withServer({ accounts }, async ({ server, open }) => {
    const a = await open(), b = await open();
    a.send({ type: 'auth', token: 'token-fabi-xxxxxxxxxxxxxxxx' });
    b.send({ type: 'auth', token: 'token-gast-yyyyyyyyyyyyyyyy' });
    await waitFor(a.inbox, m => m.type === 'profile' && m.profile);
    await waitFor(b.inbox, m => m.type === 'profile' && m.profile);
    a.send({ type: 'sail' }); b.send({ type: 'sail' });
    await waitFor(a.inbox, m => m.type === 'sailed' && m.profile);
    await waitFor(b.inbox, m => m.type === 'sailed' && m.profile);
    Sim.getShip(server.world.state, 'b').structure = 0;           // Schiff b sinkt
    const win = await waitFor(a.inbox, m => m.type === 'profile' && m.reward);
    const loss = await waitFor(b.inbox, m => m.type === 'profile' && m.reward);
    assert.deepEqual(win.reward, { won: true, gold: REWARDS.winVsHuman });
    assert.equal(win.profile.gold, 500 + REWARDS.winVsHuman);
    assert.equal(win.profile.wins, 1);
    assert.deepEqual(loss.reward, { won: false, gold: REWARDS.loss });
    assert.equal(loss.profile.losses, 1);
    a.ws.close(); b.ws.close();
  });
});

test('Welt meldet jedes Gefechtsende genau einmal', () => {
  const results = [];
  const w = createWorld({ onResult: r => results.push(r) });
  w.join(1);
  Sim.getShip(w.state, 'b').structure = 0;
  for (let i = 0; i < 30; i++) w.tick();
  assert.equal(results.length, 1);
  assert.equal(results[0].winner, 'a');
  const mine = results[0].ships.find(s => s.player === 1);
  assert.equal(mine.opponentHuman, false, 'Gegner war die KI');
});
