// Tests für Anmeldung und gespeicherte Spielerdaten, ohne echtes Supabase:
// createMemoryAccounts() verhält sich wie die Datenbank-Funktionen.
// Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { startServer } from '../server/index.mjs';
import { islandById } from '../src/world/map.js';
import { createMemoryAccounts, supabaseConfigFromEnv } from '../server/accounts.mjs';

const TOKENS = {
  'token-fabi-xxxxxxxxxxxxxxxx': { id: 'u1', name: 'Fabi' },
  'token-gast-yyyyyyyyyyyyyyyy': { id: 'u2', name: 'Lotte' },
};

async function withServer(opts, fn) {
  const server = await startServer({ port: 0, log: () => {}, world: { npcs: false }, ...opts });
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
    p.send({ type: 'sail' });
    await waitFor(p.inbox, m => m.type === 'sailed' && m.profile);
    const snap = await waitFor(p.inbox, m => m.type === 'snapshot' && m.you);
    assert.equal(snap.state.ships.find(s => s.id === snap.you).name, 'Möwe (Fabi)');

    // Abmelden: die Fahrt des Kontos endet, man ist wieder Gast im Hafen
    p.send({ type: 'logout' });
    assert.equal((await waitFor(p.inbox, m => m.type === 'profile' && !m.profile && m.port)).port, 'port_royal');
    for (let i = 0; i < 50 && accounts.players.get('u1').ships[0].status !== 'im_hafen'; i++) await new Promise(ok => setTimeout(ok, 20));
    assert.equal(accounts.players.get('u1').ships[0].status, 'im_hafen');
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

test('Sieg auf See: Kopfgeld für einen Piraten landet beim Anlegen auf dem Konto', async () => {
  const accounts = createMemoryAccounts(TOKENS);
  await withServer({ accounts }, async ({ server, open }) => {
    const a = await open();
    a.send({ type: 'auth', token: 'token-fabi-xxxxxxxxxxxxxxxx' });
    await waitFor(a.inbox, m => m.type === 'profile' && m.profile);
    a.send({ type: 'sail' });
    await waitFor(a.inbox, m => m.type === 'sailed' && m.profile);
    const w = server.world, me = Sim.getShip(w.state, w.shipOf(1));
    // Ein Pirat taucht auf und streicht nach unserem Treffer die Flagge
    const pirate = Sim.createShip('pirat-test', 'piraten', 'Pirat Test', me.x + 300, me.y, 0);
    pirate.kind = 'pirate';
    w.state.ships.push(pirate);
    w.holds.set(pirate.id, { items: { rum: 10 }, cap: 50 });
    pirate.lastHitBy = me.id; pirate.lastHitAt = w.state.time; pirate.crew = 0;
    const win = await waitFor(a.inbox, m => m.type === 'snapshot' && m.events.some(e => e.type === 'victory'));
    assert.equal(win.events.find(e => e.type === 'victory').bounty, 80);
    const pr = islandById('port_royal').port;
    me.x = pr.x; me.y = pr.y;
    const docked = await waitFor(a.inbox, m => m.type === 'docked');
    assert.equal(docked.wins, 1);
    assert.equal(docked.profile.wins, 1);
    assert.equal(docked.profile.gold, 500 + 80);
    a.ws.close();
  });
});
