// =====================================================================
// SPIELSCHLEIFE im Mehrspieler-Modus (online.html).
//
// Der Server rechnet die Welt. Der Browser
//   1. schickt seine Kommandos (gleiches Format wie im Einzelspieler),
//   2. übernimmt jeden Snapshot des Servers als neuen State,
//   3. rechnet zwischen zwei Snapshots selbst weiter (nur Bewegung, keine
//      Schüsse), damit die Darstellung mit 60 Bildern pro Sekunde flüssig
//      bleibt. Der nächste Snapshot korrigiert eventuelle Abweichungen.
// Grafik- und Soundeffekte kommen nur aus den Ereignissen des Servers.
// =====================================================================

import * as Sim from '../sim/index.js';
import { createInput } from './input.js';
import { createSound } from './sound.js';
import { createRenderer } from './renderer.js';
import { createHUD } from './hud.js';
import { createTouch } from './touch.js';
import { connect, defaultUrl, toView } from './net.js';
import { createAccount } from './account.js';
import { createPort } from './port.js';

const STEP = 1 / 60;
const SEND_INTERVAL = 0.05;          // Ruder und Visier höchstens 20-mal pro Sekunde senden
const $ = id => document.getElementById(id);

const canvas = $('view');
const Input = createInput(canvas);
const Sound = createSound();
const HUD = createHUD();
const renderer = await createRenderer(canvas, { banner: $('banner'), vignette: $('vignette') });
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
const Touch = createTouch({ input: Input, renderer, stage: $('stage'), canvas, canPause: false });

const ov = { box: $('overlay'), title: $('ovTitle'), text: $('ovText'), btn: $('ovBtn') };
const statusEl = $('netStatus');
let state = null, me = null, slots = [], netStatus = 'connecting', snapTime = 0;
let acc = 0, last = performance.now(), sinceSend = 0, lastRudder = 0;
let shownResult = false, curtain = true, lastReward = null, kickedReason = '';
let net = null, account = null;
let atSea = false;                   // angemeldet und gerade auf Ausfahrt
let sortieRound = false;             // dieses Gefecht wird gespeichert

// Hafen (nur mit Konto): Markt, Werft, Ausrüstung, von dort aus auslaufen
const portRoot = document.createElement('div');
$('stage').append(portRoot);
const port = createPort(portRoot, {
  send: msg => net?.send(msg),
  onSail: () => net?.send({ type: 'sail' }),
  onClose: () => showDock(),
});
const captain = () => !!account?.profile;     // angemeldet mit geladenem Profil

// Konto: Anmeldung über Supabase, falls der Server eine Datenbank hat. Sonst Gast.
account = await createAccount($('account'), {
  onToken: token => net?.send(token ? { type: 'auth', token } : { type: 'logout' }),
  onChange: ({ loggedIn, available, profile }) => {
    if (curtain && !port.isOpen) ov.btn.textContent = profile ? 'Zum Hafen' : available && !loggedIn ? 'Als Gast lossegeln' : 'Lossegeln';
    if (!profile && atSea) atSea = false;
    updateStatus();
  },
});

net = connect(new URLSearchParams(location.search).get('server') || defaultUrl(), {
  onStatus: s => {
    netStatus = s;
    // Nach jedem (Neu-)Verbinden wieder anmelden: der Server kennt uns dann nicht mehr
    if (s === 'open' && account.token) net.send({ type: 'auth', token: account.token });
    if (s === 'kicked') {
      showOverlay('Abgemeldet', kickedReason || 'Dieses Konto spielt jetzt in einem anderen Fenster.', null);
      $('account').hidden = true;
    }
    updateStatus();
  },
  onMessage: msg => {
    if (msg.type === 'snapshot') applySnapshot(msg);
    else if (msg.type === 'profile') {
      if (msg.reward) lastReward = msg.reward;
      account.setProfile(msg.profile, msg.error);
      port.setProfile(msg.profile);
      if (!msg.profile) leaveToGuest();
    } else if (msg.type === 'port') {
      if (msg.profile) account.setProfile(msg.profile);
      port.handle(msg);
    } else if (msg.type === 'sailed') {
      if (msg.error) port.sailFailed(msg.error);
      else castOff(msg.profile);
    } else if (msg.type === 'kicked') kickedReason = msg.reason;
  },
});

function applySnapshot(msg) {
  const renameEvents = toView(msg.state, msg.you);
  state = msg.state; me = msg.you; slots = msg.slots;
  acc = 0;
  if (state.time < snapTime) newRound();       // Server hat eine neue Runde begonnen
  snapTime = state.time;
  const events = renameEvents(msg.events);
  const empty = events.find(e => e.type === 'noAmmo' && e.ship === 'player');
  if (empty) ammoWarning(empty);
  renderer.onEvents(events, state);
  Sound.play(events, state);
  updateStatus();
}

/** Munition alle: groß einblenden, damit klar ist, warum die Kanonen schweigen */
let lastAmmoWarning = 0;
function ammoWarning(e) {
  if (performance.now() - lastAmmoWarning < 2500) return;
  lastAmmoWarning = performance.now();
  const name = Sim.CONFIG.ammo[e.ammo]?.label ?? 'Kugeln';
  const b = $('banner');
  b.textContent = e.next ? `Keine ${name}n mehr` : 'Keine Kugeln mehr';
  const sm = document.createElement('small');
  sm.textContent = e.next ? `Lade ${Sim.CONFIG.ammo[e.next].label} nach` : 'Im Hafen neue Munition kaufen';
  b.append(sm);
  b.className = ''; void b.offsetWidth; b.className = 'show bad';
}

function newRound() {
  if (shownResult && !captain()) ov.box.hidden = true;
  shownResult = false;
  lastReward = null;
}

function checkResult() {
  if (curtain || !state.result || shownResult || state.time - state.resultTime < 2.2) return;
  shownResult = true;
  const p = Sim.getShip(state, 'player'), e = Sim.getShip(state, 'enemy');
  const watching = !me;
  const reward = lastReward && !watching ? ` Du bekommst ${lastReward.gold} Gold.` : '';
  const title = state.result === 'win' && !watching ? 'Sieg!' : watching ? 'Gefecht vorbei' : 'Versenkt';
  const what = state.result === 'win' ? `${e.name}: ${e.cause}.` : `${p.name}: ${p.cause}.`;
  if (sortieRound) {
    // Ausfahrt vorbei: zurück in den Hafen, Schaden und Munition sind gespeichert
    atSea = false; sortieRound = false; curtain = true;
    const towed = state.result !== 'win' ? ' Dein Schiff wurde in den Hafen geschleppt.' : '';
    showOverlay(title, what + reward + towed + ' Schäden und verschossene Munition bleiben, bis du sie im Hafen ersetzt.', 'Zurück in den Hafen');
    return;
  }
  showOverlay(title, what + reward + ' Die nächste Runde beginnt gleich.', null);
}

function showOverlay(title, text, btn) {
  ov.title.textContent = title; ov.text.textContent = text;
  ov.btn.hidden = !btn; if (btn) ov.btn.textContent = btn;
  ov.box.hidden = false;
}

function updateStatus() {
  const mine = slots.find(s => s.id === me);
  const other = slots.find(s => s.id !== me);
  let text;
  const who = account?.profile ? ` · Kapitän ${account.profile.name}, ${account.profile.gold.toLocaleString('de-DE')} Gold` : '';
  if (netStatus === 'kicked') text = 'Getrennt: Dieses Konto spielt in einem anderen Fenster.';
  else if (netStatus !== 'open') text = netStatus === 'closed' ? 'Verbindung verloren, verbinde neu …' : 'Verbinde mit dem Server …';
  else if (!state) text = 'Verbunden, warte auf die Welt …';
  else if (!me) text = 'Zuschauer: beide Schiffe sind besetzt';
  else if (captain() && !atSea) text = 'Dein Schiff liegt im Hafen';
  else text = `Du segelst die ${mine?.name ?? 'Fregatte'} · Gegner: ${other?.human ? 'Mitspieler' : 'KI (warte auf zweiten Spieler)'}`;
  text += who;
  if (statusEl.textContent !== text) statusEl.textContent = text;
}

ov.btn.addEventListener('click', () => {
  Sound.init();
  if (captain()) { ov.box.hidden = true; port.open(); return; }   // mit Konto: erst in den Hafen
  curtain = false; ov.box.hidden = true; Input.flush(); canvas.focus?.();
  $('account').hidden = true;               // Konto-Feld nur vor dem ersten Ablegen
});

/** Startfenster für angemeldete Kapitäne im Hafen (nach dem Schließen des Hafens) */
function showDock() {
  if (atSea) return;
  ov.title.textContent = 'Im Hafen';
  ov.text.textContent = 'Dein Schiff liegt vor Anker. Im Hafen kaufst und verkaufst du Waren, reparierst und rüstest aus. Von dort läufst du auch aus.';
  ov.btn.hidden = false; ov.btn.textContent = 'Zum Hafen';
  ov.box.hidden = false;
}

/** Server hat das Auslaufen bestätigt: Hafen zu, Gefecht mit dem gespeicherten Schiff */
function castOff(profile) {
  if (profile) account.setProfile(profile);
  atSea = true; sortieRound = true; shownResult = false; lastReward = null;
  port.close();
  curtain = false; ov.box.hidden = true; Input.flush(); canvas.focus?.();
  $('account').hidden = true;
}

/** Abgemeldet: wieder Gast, der Hafen schließt */
function leaveToGuest() {
  atSea = false; sortieRound = false;
  if (port.isOpen) { portRoot.hidden = true; }
}
addEventListener('pointerdown', () => Sound.init());
addEventListener('keydown', () => Sound.init());
const muteBtn = $('muteBtn');
const toggleMute = () => {
  Sound.init();
  const m = Sound.toggle();
  muteBtn.textContent = m ? 'Ton aus' : 'Ton an';
  muteBtn.setAttribute('aria-pressed', String(m));
};
muteBtn.addEventListener('click', toggleMute);
Input.on('mute', toggleMute);
// Pause und Neustart gibt es online nicht: die Welt läuft für alle weiter

/** Eigenes Kommando an den Server schicken (Einmal-Aktionen sofort) */
function sendInput(cmd, dt) {
  sinceSend += dt;
  const oneShot = cmd.fire || cmd.ammo || cmd.repair || cmd.sailSet != null;
  if (!oneShot && cmd.rudder === lastRudder && sinceSend < SEND_INTERVAL) return;
  net.send({ type: 'input', cmd });
  sinceSend = 0; lastRudder = cmd.rudder;
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (state) {
    const player = Sim.getShip(state, 'player'), enemy = Sim.getShip(state, 'enemy');
    if (me && !curtain && (!captain() || atSea)) {
      const cmd = Input.command(player, renderer.screenToWorld);
      sendInput(cmd, dt);
      player.rudderInput = cmd.rudder;
      if (cmd.sailSet != null) player.sailTarget = cmd.sailSet;
    } else Input.flush();

    // Vorhersage bis zum nächsten Snapshot: Ruder wie zuletzt, keine Schüsse
    acc = Math.min(acc + dt, 0.25);
    while (acc >= STEP) {
      Sim.step(state, {
        player: { rudder: player.rudderInput },
        enemy: enemy && { rudder: enemy.rudderInput },
      }, STEP);
      acc -= STEP;
    }
    checkResult();
    renderer.render(state, dt, true);
    HUD.update(state);
    Touch.update(state);
  }
  requestAnimationFrame(frame);
}

updateStatus();
requestAnimationFrame(t => { last = t; frame(t); });
