// =====================================================================
// KI-KAPITÄNE als Mitspieler: startet mehrere Bots, die sich wie echte
// Browser über WebSocket mit dem Server verbinden. Sie bekommen nur das,
// was ein Spieler auch bekommt (Snapshots der Umgebung, Hafenfenster,
// Preistafel), und schicken nur Eingaben und Hafen-Aktionen. So lässt
// sich die Welt mit vielen Schiffen testen, auch wenn man allein ist.
//
//   npm run server                     (in einem ersten Terminal)
//   npm run bots                       3 Händler-Bots
//   npm run bots -- 6                  6 Bots
//   npm run bots -- 6 --kaper 2        davon 2 Kaperfahrer (greifen Händler und Piraten an)
//   npm run bots -- 4 --server ws://192.168.178.20:8080/ws
//
// Händler-Bots kaufen dort, wo eine Ware billig ist, und segeln sie zum
// Hafen mit dem besten Preis laut Preistafel. Werden sie angegriffen,
// fliehen sie in die nächste Schutzzone und wehren sich, wenn es eng wird.
// Kaperfahrer jagen NPC-Händler und Piraten, sammeln die Beute ein und
// verkaufen sie im nächsten Hafen.
// Beenden mit Strg+C.
// =====================================================================

import WebSocket from 'ws';
import * as Sim from '../src/sim/index.js';
import { MAP, islandById, nearestPort, safeZoneAt, isLand } from '../src/world/map.js';
import { GOODS, isCargo } from '../src/world/economy.js';
import { sailTo, helm, fleeCourse } from '../src/world/nav.js';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const COUNT = Math.max(1, Math.min(50, Number(args.find(a => /^\d+$/.test(a))) || 3));
const KAPER = Math.max(0, Math.min(COUNT, Number(opt('--kaper', 0)) || 0));
// 127.0.0.1 statt localhost: Unter Windows meint localhost oft die IPv6-Adresse ::1,
// der Server lauscht aber auf 127.0.0.1. Dann käme nie eine Verbindung zustande.
const URL = opt('--server', `ws://127.0.0.1:${process.env.PORT || 8080}/ws`);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const total = items => Object.values(items ?? {}).reduce((a, n) => a + n, 0);
const NAMES = ['Anna', 'Bruno', 'Clara', 'Dirk', 'Erik', 'Frida', 'Greta', 'Hanno', 'Ida', 'Jonas', 'Kai', 'Lena'];

function startBot(n, role) {
  const name = `Bot ${n} ${NAMES[(n - 1) % NAMES.length]} (${role === 'kaper' ? 'Kaperfahrer' : 'Händler'})`;
  const log = text => console.log(`[${new Date().toLocaleTimeString('de-DE')}] ${name}: ${text}`);
  let ws, port = null, me = null, plan = null, view = null, waiting = null, ai = { side: 'starboard', aimT: 0, ammoT: 0 };
  const mem = {};
  let startGold = null;
  let lastSnap = 0;

  const send = msg => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };

  /** Hafen-Aktion schicken und auf die Antwort warten */
  function act(msg) {
    return new Promise(resolve => { waiting = resolve; send({ type: 'port', ...msg }); });
  }

  const holdItems = profile => {
    const ship = profile.ships.find(s => s.id === profile.activeShip);
    const out = {};
    for (const i of profile.items) if (i.ship === ship.id && isCargo(i.type)) out[i.type] = (out[i.type] || 0) + i.quantity;
    return { ship, items: out };
  };

  /** Ein Hafenbesuch: verkaufen, reparieren, ausrüsten, neue Ware kaufen, auslaufen */
  async function portCycle() {
    await sleep(1500 + Math.random() * 3000);
    view = await act({ action: 'view' });
    if (view.error) { log(`Hafen: ${view.error}`); return retry(); }
    if (startGold == null) startGold = view.profile.gold;

    // 1) Ladung verkaufen
    let { ship, items } = holdItems(view.profile);
    for (const [item, qty] of Object.entries(items)) {
      const r = await act({ action: 'trade', item, qty: -qty, place: 'hold' });
      if (!r.error) { view = r; log(`verkauft in ${view.port.name}: ${r.message}`); }
    }

    // 2) Werft und Ausrüstung
    ship = holdItems(view.profile).ship;
    for (const kind of ['hull', 'rig']) {
      if (ship[kind] < 80) { const r = await act({ action: 'repair', kind, pct: 100 - ship[kind] }); if (!r.error) view = r; }
    }
    ship = holdItems(view.profile).ship;
    if (ship.crew < ship.crewMax) { const r = await act({ action: 'hire', count: ship.crewMax - ship.crew }); if (!r.error) view = r; }
    for (const [item, qty] of [['proviant', 20], ['rundkugel', 120], ['kettenkugel', 40]]) {
      const r = await act({ action: 'load', item, qty, buy: true });
      if (!r.error) view = r;
    }
    if (view.profile.gold < 50) { const r = await act({ action: 'aid' }); if (!r.error) view = r; }

    // 3) Neue Ware: beste Spanne laut Preistafel
    plan = role === 'kaper' ? { dest: null } : chooseRoute(view);
    if (plan.item) {
      let bought = 0;
      for (let k = 0; k < 20 && bought < plan.qty; k++) {
        const lot = Math.min(10, plan.qty - bought);
        const row = view.market.find(m => m.item === plan.item);
        // Weiter kaufen, solange der Preis noch deutlich unter dem Zielpreis liegt
        if (!row || row.stock < lot) break;
        const r = await act({ action: 'trade', item: plan.item, qty: lot, place: 'hold' });
        if (r.error) break;
        view = r; bought += lot;
        const unit = view.board[view.port.id].prices[plan.item].buy;
        if (!unit || unit > plan.sell * 0.85) break;
      }
      log(`kauft ${bought} ${GOODS[plan.item].name} in ${view.port.name}, Ziel ${islandById(plan.dest).name} (dort ${Math.round(plan.sell)} G/Stück)`);
    } else if (plan.dest) log(`findet nichts Lohnendes in ${view.port.name}, segelt leer nach ${islandById(plan.dest).name}`);
    else log(`läuft aus ${view.port.name} aus, auf Kaperfahrt`);
    send({ type: 'sail' });
  }

  function retry() { setTimeout(() => portCycle().catch(err => log(err.message)), 5000); }

  /** Route wählen: Ware mit dem größten Gewinn pro Strecke */
  function chooseRoute(v) {
    const here = v.port.id, from = islandById(here).port;
    const { ship, items } = holdItems(v.profile);
    const room = (ship.cargoCapacity ?? 100) - total(items);
    let best = null;
    for (const [dest, info] of Object.entries(v.board)) {
      if (dest === here) continue;
      const km = dist(from, islandById(dest).port) / 1000;
      for (const m of v.market) {
        if (!isCargo(m.item)) continue;
        const buy = v.board[here].prices[m.item].buy, sell = info.prices[m.item].sell;
        if (!buy || sell <= buy * 1.15) continue;
        const qty = Math.min(room, Math.floor(v.profile.gold * 0.8 / buy), Math.max(0, m.stock - 10), 60);
        if (qty < 5) continue;
        const score = (sell - buy) * qty / (km + 0.5) * (0.8 + Math.random() * 0.4);
        if (!best || score > best.score) best = { dest, item: m.item, qty, sell, score };
      }
    }
    if (best) return best;
    const others = MAP.islands.filter(i => i.id !== here);
    return { dest: others[Math.floor(Math.random() * others.length)].id };
  }

  // ------------------------------------------------------------ auf See

  function seaControl(msg) {
    const st = msg.state, s = st.ships.find(x => x.id === msg.you);
    if (!s || !s.alive) return;
    const dt = Math.min(0.5, (performance.now() - lastSnap) / 1000 || 0.1);
    lastSnap = performance.now();
    s.ai = ai;
    const others = st.ships.filter(o => o.id !== s.id && o.alive && !o.far);
    const hold = msg.hold;
    let cmd;

    // Wer hat uns zuletzt getroffen, wer jagt uns?
    const attacker = others.find(o => o.id === s.lastHitBy && st.time - s.lastHitAt < 40);
    const pirate = others.filter(o => o.kind === 'pirate' && !o.protected).sort((a, b) => dist(a, s) - dist(b, s))[0];

    if (role === 'kaper') {
      const full = hold && total(hold.items) > hold.cap * 0.6;
      const weak = s.structure < s.structureMax * 0.4 || total(s.ammoStock ?? {}) < 30;
      if (full || weak) {
        // Heimkehr: nächsten Hafen anlaufen
        const harbour = nearestPort(MAP, s.x, s.y).island;
        cmd = sailTo(MAP, s, harbour.port, st.wind, mem);
        if (!mem.home) { mem.home = true; log(`${full ? 'Laderaum voll' : 'angeschlagen'}, läuft ${harbour.name} an`); }
      } else {
        mem.home = false;
        const prey = attacker ?? others.filter(o => (o.kind === 'trader' || o.kind === 'pirate') && !o.protected && !safeZoneAt(MAP, o.x, o.y))
          .sort((a, b) => dist(a, s) - dist(b, s))[0];
        const crate = (st.crates ?? []).filter(c => dist(c, s) < 900 && !safeZoneAt(MAP, c.x, c.y)).sort((a, b) => dist(a, s) - dist(b, s))[0];
        if (crate && (!prey || dist(crate, s) < dist(prey, s))) cmd = sailTo(MAP, s, crate, st.wind, mem, { arrive: 150 });
        else if (prey && dist(prey, s) < 2500) {
          if (mem.prey !== prey.id) { mem.prey = prey.id; log(`jagt ${prey.name}`); }
          cmd = dist(prey, s) < 450 ? Sim.think(st, s.id, prey.id, dt) ?? { rudder: 0 } : sailTo(MAP, s, prey, st.wind, mem);
        } else {
          // Patrouille in den Piratengewässern
          if (!mem.wp || dist(mem.wp, s) < 250) {
            const a = Math.random() * 6.28, r = Math.random() * MAP.pirateWaters.r;
            mem.wp = { x: MAP.pirateWaters.x + Math.sin(a) * r, y: MAP.pirateWaters.y - Math.cos(a) * r };
            if (isLand(MAP, mem.wp.x, mem.wp.y, 200)) mem.wp = null;
          }
          cmd = mem.wp ? sailTo(MAP, s, mem.wp, st.wind, mem) : { rudder: 0, sailSet: 1 };
        }
      }
    } else {
      const threat = attacker ?? (pirate && dist(pirate, s) < 700 ? pirate : null);
      const dest = islandById(plan?.dest ?? nearestPort(MAP, s.x, s.y).island.id);
      if (threat && dist(threat, s) < 300) cmd = Sim.think(st, s.id, threat.id, dt) ?? { rudder: 0 };       // in der Enge: wehren
      else if (threat) {
        const refuge = nearestPort(MAP, s.x, s.y).island;
        if (mem.fleeing !== threat.id) { mem.fleeing = threat.id; log(`flieht vor ${threat.name} Richtung ${refuge.name}`); plan = { ...plan, dest: refuge.id }; }
        cmd = { rudder: helm(s, fleeCourse(MAP, s, threat, st.wind, refuge.port)), sailSet: 1 };
      } else {
        mem.fleeing = null;
        cmd = sailTo(MAP, s, dest.port, st.wind, mem);
      }
    }
    // Die Simulation kennt aimRange, der Server nimmt einen Zielpunkt
    if (cmd.aimRange) {
      cmd.aim = { x: s.x + Math.sin(s.heading) * cmd.aimRange, y: s.y - Math.cos(s.heading) * cmd.aimRange };
      delete cmd.aimRange;
    }
    send({ type: 'input', cmd });
  }

  // ------------------------------------------------------------ Verbindung

  let fails = 0;
  function connect() {
    ws = new WebSocket(URL);
    ws.on('open', () => log('verbunden'));
    ws.on('message', data => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg.type === 'welcome') { port = msg.port; portCycle().catch(err => log(err.message)); }
      else if (msg.type === 'port' && waiting) { const w = waiting; waiting = null; w(msg); }
      else if (msg.type === 'sailed') {
        if (msg.error) { log(`kann nicht auslaufen: ${msg.error}`); retry(); }
        else { me = true; for (const k in mem) delete mem[k]; }
      } else if (msg.type === 'snapshot') {
        if (msg.you) seaControl(msg);
        for (const e of msg.events) {
          if (e.type === 'loot' && e.ship === msg.you) log(`sammelt Beute ein: ${Object.entries(e.items).map(([k, v]) => `${v} ${GOODS[k]?.name ?? k}`).join(', ')}`);
          if (e.type === 'victory' && e.ship === msg.you) log(`besiegt ${e.victim}${e.bounty ? ` (+${e.bounty} Gold Kopfgeld)` : ''}`);
        }
      } else if (msg.type === 'docked') {
        me = null; port = msg.port;
        const what = msg.outcome === 'niederlage' ? `wurde besiegt (${msg.cause}), abgeschleppt nach ${islandById(port).name}` : `läuft in ${islandById(port).name} ein`;
        log(`${what}, Gold ${msg.profile?.gold ?? '?'} (Start ${startGold ?? '?'})`);
        portCycle().catch(err => log(err.message));
      }
    });
    let opened = false, why = '';
    ws.on('open', () => { opened = true; fails = 0; });
    ws.on('error', err => { why = err.code || err.message; });
    ws.on('close', () => {
      me = null;
      if (opened) log('Verbindung weg, neuer Versuch in 3 s');
      else {
        fails++;
        // Nur der erste Bot erklärt, was los ist, und das nicht bei jedem Versuch
        if (n === 1 && (fails === 1 || fails % 10 === 0)) {
          console.log(`Keine Verbindung zu ${URL} (${why || 'abgelehnt'}).`);
          if (why === 'ECONNREFUSED') console.log('Läuft der Server? Erst in einem Terminal "npm run server" starten, dann in einem zweiten Terminal "npm run bots -- 5".');
        }
      }
      setTimeout(connect, 3000);
    });
  }
  connect();
}

console.log(`Starte ${COUNT} KI-Kapitän(e) (${KAPER} Kaperfahrer) gegen ${URL}. Beenden mit Strg+C.`);
for (let i = 1; i <= COUNT; i++) {
  startBot(i, i > COUNT - KAPER ? 'kaper' : 'haendler');
  await sleep(400);
}
