// =====================================================================
// SPIELSCHLEIFE der offenen Welt (online.html).
//
// Der Server rechnet die Welt mit Inseln, Häfen, Händlern und Piraten.
// Der Browser
//   1. liegt im Hafen (Hafenfenster: Markt, Preise, Werft, Ausrüstung)
//      oder ist auf See und schickt seine Kommandos,
//   2. übernimmt jeden Snapshot (nur die eigene Umgebung) als State,
//   3. rechnet zwischen zwei Snapshots selbst weiter (nur Bewegung),
//      damit die Darstellung flüssig bleibt.
// Wer in den gelben Ring vor einer Hafenstadt segelt, läuft dort ein.
// Gäste und angemeldete Kapitäne spielen gleich, nur bei Gästen wird
// nichts gespeichert.
// =====================================================================

import { SHIP_RUM } from '../config/wirtschaft.js';
import * as Sim from '../sim/index.js';
import { MAP, nearestPort, safeZoneAt, islandById } from '../world/map.js';
import { GOODS } from '../world/economy.js';
import { CONVOY } from '../config/pve.js';
import { weatherAt, WEATHER_TYPES, CALM_RULES, JURY_RIG } from '../world/weather.js';
import { createInput } from './input.js';
import { createSound } from './sound.js';
import { createRenderer } from './renderer.js';
import { setupQualityButton } from './quality.js';
import { createHUD } from './hud.js';
import { createFeedback } from './feedback.js';
import { createTouch } from './touch.js';
import { connect, defaultUrl, toWorldView, createClock, predict } from './net.js';
import { createAccount } from './account.js';
import { createPort } from './port.js';
import { createMinimap } from './minimap.js';
import { createChart } from './chart.js';
import { createGuide } from './guide.js';
import { createDiscovery, waitText } from './discovery.js';
import { createTroopBar, troopBanner } from './troopbar.js';
import { createOptions } from './options.js';
import { createReconnect, reconnectText, createTicket } from './reconnect.js';

const SEND_INTERVAL = 0.05;          // Ruder und Visier höchstens 20-mal pro Sekunde senden
const $ = id => document.getElementById(id);
const fmt = n => Number(n).toLocaleString('de-DE');

const canvas = $('view'), stage = $('stage');
const Input = createInput(canvas);
const Sound = createSound();
const HUD = createHUD();
const Feedback = createFeedback($('stage'), Sound);
const renderer = await createRenderer(canvas, { banner: $('banner'), vignette: $('vignette') });
setupQualityButton($('gfxBtn'), renderer);
renderer.setMap?.(MAP);
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
const Touch = createTouch({ input: Input, renderer, stage, canvas, canPause: false });
const minimap = createMinimap($('mapCard'), MAP, { onOpen: () => Chart.open() });
const Chart = createChart(stage, MAP, {
  onCourse: points => net?.send({ type: 'autopilot', points }),
  onStop: () => net?.send({ type: 'autopilot', points: null }),
  onAlarm: text => { Sound.cue('alarm'); banner('Feind in Sicht!', text, true); },
});
const Guide = createGuide(stage);

const ov = { box: $('overlay'), title: $('ovTitle'), text: $('ovText'), btn: $('ovBtn') };
const statusEl = $('netStatus'), seaEl = $('seaStatus');
let state = null, me = null, hold = null, auto = null, netStatus = 'connecting';
const clock = createClock();
let last = performance.now(), sinceSend = 0, lastRudder = 0;
let net = null, account = null, kickedReason = '';
const ticket = createTicket();       // Kennwort, um nach Abbruch oder Neuladen dieselbe Fahrt fortzusetzen
let fresh = null;                    // welcome einer neuen Verbindung, solange der Server die alte Fahrt noch sucht
let dockedAt = 'port_royal';        // Hafen, in dem wir liegen (null = auf See)
let lastPort = null;                // Hafen, aus dem wir ausgelaufen sind
let mail = null;                    // angenommene Postfahrt { from, to, reward }
let daily = null;                   // Tagesaufträge { list }
let gold = null;                    // Gold laut letztem Profil
const cache = new Map();            // Schiffe aus dem letzten Snapshot (für ferne Schiffe)

// Hafen: Markt, Preise, Werft, Ausrüstung, von dort aus auslaufen
const portRoot = document.createElement('div');
stage.append(portRoot);
const port = createPort(portRoot, {
  send: msg => net?.send(msg),
  onSail: (ration = false) => net?.send({ type: 'sail', ration }),
  onClose: () => showDock(),
  tip: () => Guide.portTip(),
});

const banner = (text, sub, bad = false) => {
  const b = $('banner');
  b.textContent = text;
  if (sub) { const sm = document.createElement('small'); sm.textContent = sub; b.append(sm); }
  b.className = ''; void b.offsetWidth; b.className = 'show' + (bad ? ' bad' : '');
};
const Discovery = createDiscovery(stage, MAP, { banner: (...a) => banner(...a), cue: name => Sound.cue(name) });
const Troops = createTroopBar(stage, { onOrder: () => net?.send({ type: 'troops' }) });
let troops = null;                   // Truppen an Bord und was sie tun können (snapshot.troops)
const goodsText = items => Object.entries(items ?? {}).filter(([, n]) => n > 0)
  .map(([k, n]) => `${n} ${GOODS[k]?.name ?? k}`).join(', ');

// Nach einem Verbindungsabbruch liegt das Schiff im Hafen: Fenster und Knöpfe zurückholen
const back = createReconnect((before, profile) => {
  $('account').hidden = false;                   // auf See war das Konto-Feld ausgeblendet
  if (before.sea || before.portOpen) {
    ov.box.hidden = true;
    Chart.close();
    port.open(reconnectText(before, profile, islandById(dockedAt)?.name ?? 'Hafen'));
  } else if (dockedAt !== before.port) showDock();       // Startfenster ist offen, nennt aber den alten Hafen
});

// Konto: Anmeldung über Supabase, falls der Server eine Datenbank hat. Sonst Gast.
account = await createAccount($('account'), {
  onToken: token => net?.send(token ? { type: 'auth', token } : { type: 'logout' }),
  onChange: ({ profile }) => {
    if (profile) gold = profile.gold;
    updateStatus();
  },
});

net = connect(new URLSearchParams(location.search).get('server') || defaultUrl(), {
  onStatus: s => {
    netStatus = s;
    if (s === 'closed') {
      fresh = null;
      back.lost({ sea: !!me, portOpen: port.isOpen, port: dockedAt, account: !!account.token });
      port.offline();
    }
    if (s === 'kicked') {
      showOverlay('Abgemeldet', kickedReason || 'Dieses Konto spielt jetzt in einem anderen Fenster.', null);
      $('account').hidden = true;
    }
    updateStatus();
  },
  onMessage: msg => {
    if (msg.type === 'snapshot') { if (!fresh) applySnapshot(msg); }
    else if (msg.type === 'welcome') {
      if (ticket.get()) { fresh = msg; net.send({ type: 'resume', token: ticket.get() }); }
      else begin(msg);
    } else if (msg.type === 'resumed') {
      const hello = fresh;
      fresh = null;
      if (msg.ok) resumed(msg);
      else if (hello) begin(hello);
    }
    else if (msg.type === 'profile') {
      account.setProfile(msg.profile, msg.error);
      if (msg.port) dockedAt = msg.port;
      if (msg.profile) gold = msg.profile.gold;
      // Konto gewechselt: Hafenfenster neu laden (anderes Schiff, anderer Hafen)
      if (!back.profile(msg.profile) && port.isOpen) port.open();
    } else if (msg.type === 'port') {
      if (msg.profile) setCaptain(msg.profile);
      if (msg.mail) setMail(msg.mail.current);
      if (msg.workshop) daily = msg.workshop.daily ?? null;
      if (msg.tavern) setHired(msg.tavern.mine);
      if (msg.home) dockedAt = msg.home;             // Schiff gewechselt: anderer Hafen
      if (!msg.port?.remote) Guide.onPort(msg);      // eine Stadt aus der Ferne ist kein eigener Hafen
      port.handle(msg);
    } else if (msg.type === 'sailed') {
      if (msg.error) port.sailFailed(msg.error);
      else castOff(msg);
    } else if (msg.type === 'docked') docked(msg);
    else if (msg.type === 'autopilot') banner('Kurs nicht möglich', msg.error, true);
    else if (msg.type === 'charter') charterNews(msg);
    else if (msg.type === 'crew') crewMessage(msg);
    else if (msg.type === 'troops') troopMessage(msg);
    else if (msg.type === 'daily') dailyNews(msg);
    else if (msg.type === 'kicked') kickedReason = msg.reason;
  },
});

/** Der Server kennt uns nicht (mehr): als Gast anfangen und, falls möglich, anmelden */
function begin(msg) {
  ticket.set(msg.resume);
  seenCells = new Set(); dockedAt = msg.port; me = null; gold = null;
  setMail(null); setHired([]);
  if (account.token) net.send({ type: 'auth', token: account.token });
  back.welcome(!!account.token);
  updateStatus();
}

/** Der Server hat auf uns gewartet: Schiff, Ladung und Gold sind noch da */
function resumed(msg) {
  const before = back.resumed();
  if (msg.profile && msg.account === !!account.token) setCaptain(msg.profile);
  else if (msg.profile) gold = msg.profile.gold;
  setMail(msg.mail); setHired(msg.charters); daily = msg.daily ?? null;
  Chart.setMate(msg.mate);
  $('account').hidden = msg.sea;
  if (msg.sea) {
    lastPort = msg.origin; dockedAt = null;
    port.close(true); ov.box.hidden = true; Input.flush();
    banner('Wieder an Bord', 'Die Verbindung war weg, deine Fahrt geht weiter');
  } else {
    me = null; dockedAt = msg.port;
    if (before?.sea || before?.portOpen) { ov.box.hidden = true; Chart.close(); port.open('Die Verbindung war kurz weg, jetzt ist alles wieder da.'); }
    else showDock();
  }
  // Nur auf einer Seite angemeldet: den Server auf den Stand des Browsers bringen
  if (msg.account !== !!account.token) net.send(account.token ? { type: 'auth', token: account.token } : { type: 'logout' });
  updateStatus();
}

/** Neues Profil vom Server: Gold merken, beim Konto auch im Anmeldefeld zeigen (Gäste haben keins) */
function setCaptain(profile) {
  gold = profile.gold;
  if (account.token) account.setProfile(profile);
}

/** Postfahrt merken und das Ziel auf der Karte zeigen */
function setMail(m) {
  mail = m ?? null;
  minimap.setTarget(mail?.to);
  Chart.setMail(mail?.to);
}

/** Schiffe der angeheuerten Kapitäne auf der Karte hervorheben */
const setHired = mine => minimap.setHired((mine ?? []).map(c => c.captainId));

/** Neues von einem angeheuerten Kapitän: angekommen, geflohen oder verloren */
function charterNews(msg) {
  if (msg.profile) setCaptain(msg.profile);
  setHired(msg.mine);
  if (port.isOpen) port.refresh();                // dort steht die Nachricht oben im Fenster
  else banner('Nachricht vom Kapitän', msg.text, msg.bad);
}

/** Neues aus der eigenen Mannschaft: aufgestiegen, geflohen, Schiff verloren */
function crewMessage(msg) {
  if (msg.profile) setCaptain(msg.profile);
  if (port.isOpen) port.refresh();
  else banner('Nachricht aus der Mannschaft', msg.text, msg.bad);
}

/** Neues von den Truppen: Nest erobert, Prise im Hafen oder verloren. Auf See erst nach der Meldung vom Kampf */
function troopMessage(msg) {
  if (msg.profile) setCaptain(msg.profile);
  if (port.isOpen) port.refresh();
  else setTimeout(() => banner(msg.title ?? 'Nachricht von deinen Truppen', msg.text, msg.bad), 1200);
}

/** Truppen an Bord und die laufende Landung für die Statusleiste */
function troopParts() {
  const camp = (state.nests ?? []).find(n => n.kind === 'lager'), parts = [];
  if (camp) parts.push(['Landung', camp.state === 'kampf' ? (camp.left < 60 ? '< 1 min' : `${Math.ceil(camp.left / 60)} min`) : 'Abholen', camp.state === 'niederlage' ? 'bad' : '']);
  if (troops?.n) parts.push(['Truppen', String(troops.n), 'truppen']);
  return parts;
}

/** Fortschritt bei einem Tagesauftrag. Auf See erst nach der Meldung vom Sieg, sonst überdeckt er sie. */
function dailyNews(msg) {
  daily = msg.daily ?? daily;
  if (port.isOpen) port.refresh();
  else if (msg.done || msg.bad) setTimeout(() => { if (me) banner(msg.bad ? 'Geleit gescheitert' : 'Tagesauftrag', msg.text, msg.bad); }, 2600);
}

/** Offene Tagesaufträge für die Statusleiste, solange etwas angefangen ist: [[Name, Stand, Klasse], ...] */
function dailyParts() {
  const convoy = state.ships.find(s => s.mine && / \(Geleit\)$/.test(s.name));
  const parts = (daily?.list ?? []).filter(j => !j.done && j.type !== 'geleit' && j.n > 0).map(j => [j.type === 'bergung' ? 'Treibgut' : 'Piraten', `${j.n} von ${j.goal}`]);
  if (convoy) {
    const p = Sim.getShip(state, 'player'), d = Math.round(Math.hypot(convoy.x - p.x, convoy.y - p.y));
    parts.unshift(['Geleit', `${d} m${d > CONVOY.guard ? ', näher ran!' : ''}`, d > CONVOY.guard ? 'bad' : '']);
  }
  return parts;
}

function applySnapshot(msg) {
  const rename = toWorldView(msg, cache, Sim.createShip);
  state = msg.state; me = msg.you; hold = msg.hold; auto = msg.auto ?? null; troops = msg.troops ?? null;
  minimap.setRoute(auto?.path);
  clock.sync(state.time, performance.now() / 1000);
  const events = rename(msg.events);
  const empty = events.find(e => e.type === 'noAmmo' && e.ship === 'player');
  if (empty) ammoWarning(empty);
  worldBanners(events);
  renderer.onEvents(events, state);
  Sound.play(events, state);
  Feedback.onEvents(events, state);
  Guide.onEvents(events);
  Discovery.onEvents(events);
}

/** Ereignisse der offenen Welt, die nur der Browser ankündigt */
function worldBanners(events) {
  for (const e of events) {
    if (e.ship === 'player') mastBanners(e);
    const army = troopBanner(e, goodsText);
    if (army) { Sound.cue(army[2] ? 'alarm' : 'ability'); banner(...army); }
    if (e.type === 'fort' && me) {
      Sound.cue(e.held ? 'alarm' : 'ability');
      banner(e.held ? 'Die Piratenfestung ist wieder besetzt' : 'Die Piratenfestung ist gefallen!', e.held ? 'Im Nadelöhr lauern wieder Piraten' : `Etwa ${waitText(e.minutes)} lang ist das Nadelöhr ruhiger`, e.held);
    }
    if (e.type === 'autopilot' && e.reason === 'ausweichen') { Sound.cue('alarm'); banner('Der Steuermann weicht aus', `Feind voraus, er hält auf ${islandById(e.port)?.name} zu`, true); }
    else if (e.type === 'autopilot') autopilotOff(e.reason);
    else if (e.type === 'loot' && e.ship === 'player') banner('Beute!', goodsText(e.items));
    else if (e.type === 'victory' && e.ship === 'player') banner('Sieg!', `${e.victim} ist besiegt${e.bounty ? `, ${e.bounty} Gold Kopfgeld. Segle über die Kisten!` : ''}`);
    else if (e.type === 'jettison' && state.enemyId === e.ship) banner('Ladung über Bord!', 'Der Händler wirft Ware ab, sie treibt als Kiste im Wasser');
    else if (e.type === 'struck' && e.ship !== 'player' && state.enemyId === e.ship) banner('Flagge gestrichen!', 'Segle über die Kisten, um das Treibgut zu bergen');
  }
}

// ---- Wetter: Was ist los, und was hilft?
const isTouch = () => document.body.classList.contains('touch');
const reefKey = () => (isTouch() ? '▼' : 'S');
const WEATHER_HINTS = {
  1: () => ['Raue See', 'Du bist schneller, aber die Kanonen treffen schlechter'],
  2: () => ['Sturm!', `Volle Segel sind schnell, aber der Mast kann brechen. ${reefKey()} refft.`],
  3: () => ['Orkan!', `Streich alle Segel mit ${reefKey()}, sonst bricht der Mast`],
  calm: () => ['Flaute', `Streich die Segel mit ${reefKey()}, dann rudert die Mannschaft`],
};
let wxKey = 0, wxShownAt = 0, seenCells = new Set();
function watchWeather(player) {
  const wx = me && !player.ghost ? weatherAt(state, player.x, player.y, MAP) : null;
  Sound.wind(wx?.storm ?? 0);
  if (!wx) { wxKey = 0; return; }
  const key = wx.level || (wx.calm > CALM_RULES.rowFrom ? 'calm' : 0), now = performance.now();
  const worse = key === 'calm' ? wxKey !== 'calm' : key > (wxKey === 'calm' ? 0 : wxKey);
  // An der Grenze zweier Stufen nicht dauernd dasselbe melden
  if (key !== wxKey && (key !== 0 || now - wxShownAt > 8000)) {
    if (worse && WEATHER_HINTS[key]) {
      const [title, hint] = WEATHER_HINTS[key]();
      banner(title, auto && key !== 1 ? 'Der Steuermann passt die Segel an' : hint, key >= 2);
      wxShownAt = now;
    }
    wxKey = key;
  }
  for (const c of state.weather?.cells ?? []) {
    if (seenCells.has(c.id)) continue;
    seenCells.add(c.id);
    if (WEATHER_TYPES[c.type].level >= 2 && c.from > state.time) banner(`${WEATHER_TYPES[c.type].label} zieht auf`, 'Die Seekarte zeigt, wo und wohin', true);
  }
}

/** Ereignisse rund um den Mast */
function mastBanners(e) {
  if (e.type === 'mastCrack') banner('Der Mast knarzt!', `Sofort Segel streichen (${reefKey()}), sonst bricht er`, true);
  else if (e.type === 'mastSafe') banner('Der Mast hält', 'Das war knapp');
  else if (e.type === 'sailTorn') banner('Das Segel ist gerissen!', `Der Mast steht noch. ${isTouch() ? 'Takelage reparieren' : 'G'} setzt neues Tuch`, true);
  else if (e.type === 'juryRig') banner('Notmast steht', 'Er trägt halb so viel Segel, ganz repariert wird im Hafen');
  else if (e.type === 'noPlanks') banner('Zu wenig Planken', `Ein Notmast braucht ${JURY_RIG.planks} Planken im Laderaum`, true);
  else if (e.type === 'mastFall') setTimeout(() => {      // erst die Meldung vom Bruch, dann der Rat
    if (!me) return;
    const ok = (hold?.items.planken ?? 0) >= JURY_RIG.planks;
    banner(ok ? 'Notmast möglich' : 'Kein Notmast', ok ? `${isTouch() ? 'Takelage reparieren' : 'G'} baut einen aus ${JURY_RIG.planks} Planken` : `Mit ${JURY_RIG.planks} Planken an Bord ginge es. Rette dich in einen Hafen.`, !ok);
  }, 2200);
}

/** Der Autopilot hat abgegeben. Wer selbst übernimmt, weiß es schon und sieht nur eine kurze Bestätigung. */
function autopilotOff(reason) {
  if (reason === 'ziel') { Sound.cue('ability'); banner('Ziel erreicht', 'Die Segel sind geborgen. Du hast das Ruder.'); }
  else if (reason === 'nebel') { Sound.cue('alarm'); banner('Nebel!', 'Hier fehlt die Orientierung. Du musst selbst steuern.', true); }
  else banner('Du hast das Ruder', '');
}

/** Munition alle: groß einblenden, damit klar ist, warum die Kanonen schweigen */
let lastAmmoWarning = 0;
function ammoWarning(e) {
  if (performance.now() - lastAmmoWarning < 2500) return;
  lastAmmoWarning = performance.now();
  const name = Sim.CONFIG.ammo[e.ammo]?.label ?? 'Kugeln';
  banner(e.next ? `Keine ${name}n mehr` : 'Keine Kugeln mehr', e.next ? `Lade ${Sim.CONFIG.ammo[e.next].label} nach` : 'Im Hafen neue Munition kaufen', true);
}

/** Feuern in der Schutzzone: Der Server lässt es nicht zu, also sagen warum */
let lastZoneHint = -1e9;
function safeZoneHint() {
  if (performance.now() - lastZoneHint < 6000) return;
  lastZoneHint = performance.now();
  banner('Schutzzone', 'Hier schweigen die Kanonen. Schießen geht erst außerhalb des weißen Kreises.');
}

function showOverlay(title, text, btn) {
  ov.title.textContent = title; ov.text.textContent = text;
  ov.btn.hidden = !btn; if (btn) ov.btn.textContent = btn;
  ov.box.hidden = false;
}

function updateStatus() {
  let text;
  const who = account?.token && account.profile ? `Kapitän ${account.profile.name}` : 'Gast (nichts wird gespeichert)';
  const purse = gold != null ? ` · ${fmt(gold)} Gold` : '';
  if (netStatus === 'kicked') text = 'Getrennt: Dieses Konto spielt in einem anderen Fenster.';
  else if (netStatus !== 'open') text = netStatus === 'closed' ? 'Verbindung verloren, verbinde neu …' : 'Verbinde mit dem Server …';
  else if (me) text = `${who}${purse} · auf See`;
  else text = `${who}${purse} · im Hafen von ${islandById(dockedAt)?.name ?? '…'}`;
  if (statusEl.textContent !== text) statusEl.textContent = text;
  stage.classList.toggle('docked', !me);
}

const km = d => (d < 950 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`);
/** Statusleiste auf See: Hafen und Schutzzone, laufende Aufträge, Laderaum, Gold */
let seaShown = '';
function updateSea(player) {
  const parts = [];
  if (netStatus !== 'open') parts.push(['', 'Verbindung verloren, verbinde neu …', 'bad']);
  if (me && player && !player.ghost) {
    const { island, dist } = nearestPort(MAP, player.x, player.y);
    const zone = safeZoneAt(MAP, player.x, player.y);
    parts.push([zone ? (player.protected ? 'Schutzzone' : 'Schutz kurz aufgehoben') : 'Nächster Hafen', `${island.name}, ${km(dist)}`, player.protected ? 'safe' : zone ? 'bad' : '']);
    const goal = mail && islandById(mail.to);
    if (goal) parts.push(['Post', `${goal.name}, ${km(Math.hypot(goal.port.x - player.x, goal.port.y - player.y))}`]);
    parts.push(...dailyParts(), ...troopParts());
    if (hold) parts.push(['Laderaum', `${Object.values(hold.items).reduce((a, n) => a + n, 0)} / ${hold.cap}`, 'laden']);
    if (player.rumUntil > state.time) parts.push(['Rum', `+${SHIP_RUM.speed * 100} % Tempo`, 'rum']);
    if (gold != null) parts.push(['Gold', fmt(gold), 'gold']);
  } else parts.length = 0;
  const key = JSON.stringify(parts);
  if (key === seaShown) return;
  seaShown = key;
  seaEl.replaceChildren(...parts.map(([name, value, cls = '']) => {
    const box = document.createElement('span'), small = document.createElement('small'), b = document.createElement('b');
    box.className = cls; small.textContent = name; b.textContent = value;
    box.append(small, b);
    return box;
  }));
}

ov.btn.addEventListener('click', () => {
  Sound.init();
  ov.box.hidden = true;
  if (!me) port.open();                          // erst in den Hafen, von dort läuft man aus
  else { Input.flush(); canvas.focus?.(); }
});

/** Startfenster im Hafen (nach dem Schließen des Hafenfensters) */
function showDock() {
  if (me) return;
  showOverlay(`Im Hafen von ${islandById(dockedAt)?.name ?? '…'}`,
    'Dein Schiff liegt vor Anker. Im Hafen handelst du, reparierst und rüstest aus. Von dort läufst du auch aus.', 'Zum Hafen');
}

/** Server hat das Auslaufen bestätigt: Hafen zu, ab auf See */
function castOff(msg) {
  if (msg.profile) setCaptain(msg.profile);
  setMail(msg.mail);
  setHired(msg.charters);
  if (msg.daily) daily = msg.daily;
  Chart.setMate(msg.mate);
  Guide.onSailed();
  lastPort = dockedAt; dockedAt = null;
  port.close(true);
  ov.box.hidden = true; Input.flush(); canvas.focus?.();
  $('account').hidden = true;                    // Konto-Feld nur im Hafen
  banner('Leinen los!', 'Im weißen Kreis bist du sicher. Draußen lauern Piraten.');
}

/** Fahrt vorbei: eingelaufen oder besiegt und abgeschleppt */
function docked(msg) {
  dockedAt = msg.port; me = null;
  if (msg.profile) setCaptain(msg.profile);
  if (msg.mail || msg.mailLost) setMail(null);
  Guide.onDocked(msg, lastPort);
  const name = islandById(msg.port)?.name ?? 'Hafen';
  const extra = [msg.mail ? `Post zugestellt: ${msg.mail} Gold` : '', msg.wins ? `${msg.wins} Sieg${msg.wins > 1 ? 'e' : ''}` : '', msg.gold ? `${msg.gold} Gold Kopfgeld` : ''].filter(Boolean).join(', ');
  $('account').hidden = false;
  if (msg.outcome === 'niederlage') {
    const l = msg.lost, ship = (msg.profile?.ships ?? []).find(x => x.id === msg.profile.activeShip);
    const fate = !l ? `Dein Schiff wurde nach ${name} geschleppt, Schäden bleiben bis zur Reparatur.`
      : [`Deine ${l.ship} ist verloren, mit allem an Bord.`,
        l.payout ? `Die Versicherung zahlt ${fmt(l.payout)} Gold.` : 'Sie war nicht versichert.',
        l.replaced ? `In ${name} wartet kostenlos eine Schaluppe auf dich.` : `Du übernimmst deine ${ship?.typeName ?? ''} ${ship?.name ?? ''} in ${name}.`].join(' ');
    showOverlay(msg.cause === 'Flagge gestrichen' || msg.cause === 'Geentert' ? msg.cause : 'Versenkt',
      `${l ? '' : 'Deine Ladung ist verloren. '}${fate}${msg.mailLost ? ' Auch die Post ist weg.' : ''}${extra ? ` Unterwegs: ${extra}.` : ''}`, 'Zum Hafen');
    return;
  }
  banner(`Willkommen in ${name}`, [goodsText(msg.cargo) ? `An Bord: ${goodsText(msg.cargo)}` : '', extra].filter(Boolean).join(' · '));
  ov.box.hidden = true;
  port.open();
}

addEventListener('pointerdown', () => Sound.init());
addEventListener('keydown', () => Sound.init());
const muteBtn = $('muteBtn');
let muted = false;
const toggleMute = () => {
  Sound.init();
  const m = muted = Sound.toggle();
  muteBtn.textContent = m ? 'Ton aus' : 'Ton an';
  muteBtn.setAttribute('aria-pressed', String(m));
  Options.refresh();
};
const Options = createOptions(stage, { renderer, isMuted: () => muted, toggleMute, note: 'Die Welt läuft weiter, solange dieses Fenster offen ist.' });
muteBtn.addEventListener('click', toggleMute);
Input.on('mute', toggleMute);
Input.on('menu', () => (Chart.isOpen ? Chart.close() : Options.toggle()));
Input.on('chart', Chart.toggle);
Input.on('troops', () => { if (!Chart.isOpen) Troops.order(); });
// Pause und Neustart gibt es online nicht: die Welt läuft für alle weiter

/** Eigenes Kommando an den Server schicken (Einmal-Aktionen sofort) */
function sendInput(cmd, dt) {
  sinceSend += dt;
  const oneShot = cmd.fire || cmd.ammo || cmd.repair || cmd.ability || cmd.sailSet != null;
  if (!oneShot && cmd.rudder === lastRudder && sinceSend < SEND_INTERVAL) return;
  net.send({ type: 'input', cmd });
  sinceSend = 0; lastRudder = cmd.rudder;
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (state) {
    const player = Sim.getShip(state, 'player');
    if (me && player && ov.box.hidden && !port.isOpen) {
      const cmd = Input.command(player, renderer.screenToWorld);
      if (cmd.fire && player.protected) safeZoneHint();
      sendInput(cmd, dt);
      if (!auto || cmd.rudder) player.rudderInput = cmd.rudder;       // sonst lenkt der Autopilot
      if (cmd.sailSet != null) { player.sailTarget = cmd.sailSet; player.rowing = !!cmd.row; }
    } else Input.flush();

    // Vorhersage bis zum nächsten Snapshot: Ruder wie zuletzt, keine Schüsse
    predict(state, clock.time(now / 1000), Sim.step);
    renderer.render(state, dt, true);
    if (me) { HUD.update(state); Feedback.update(state); }
    Touch.update(state);
    minimap.update(state);
    watchWeather(player);
    Chart.update(state, me ? auto : null);
    Guide.update(state, !!me && !auto && ov.box.hidden);
    Discovery.update(state, me ? player : null, !!auto);
    Troops.update(me && player?.alive && ov.box.hidden ? troops : null, { enemyId: state.enemyId, auto: !!auto });
    updateSea(player);
  }
  updateStatus();
  requestAnimationFrame(frame);
}

updateStatus();
requestAnimationFrame(t => { last = t; frame(t); });
