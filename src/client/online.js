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
let shownResult = false, curtain = true;

const net = connect(new URLSearchParams(location.search).get('server') || defaultUrl(), {
  onStatus: s => { netStatus = s; updateStatus(); },
  onMessage: msg => {
    if (msg.type === 'snapshot') applySnapshot(msg);
  },
});

function applySnapshot(msg) {
  const renameEvents = toView(msg.state, msg.you);
  state = msg.state; me = msg.you; slots = msg.slots;
  acc = 0;
  if (state.time < snapTime) newRound();       // Server hat eine neue Runde begonnen
  snapTime = state.time;
  const events = renameEvents(msg.events);
  renderer.onEvents(events, state);
  Sound.play(events, state);
  updateStatus();
}

function newRound() {
  if (shownResult) ov.box.hidden = true;
  shownResult = false;
}

function checkResult() {
  if (curtain || !state.result || shownResult || state.time - state.resultTime < 2.2) return;
  shownResult = true;
  const p = Sim.getShip(state, 'player'), e = Sim.getShip(state, 'enemy');
  const watching = !me;
  showOverlay(state.result === 'win' && !watching ? 'Sieg!' : watching ? 'Gefecht vorbei' : 'Versenkt',
    (state.result === 'win' ? `${e.name}: ${e.cause}.` : `${p.name}: ${p.cause}.`) + ' Die nächste Runde beginnt gleich.',
    null);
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
  if (netStatus !== 'open') text = netStatus === 'closed' ? 'Verbindung verloren, verbinde neu …' : 'Verbinde mit dem Server …';
  else if (!state) text = 'Verbunden, warte auf die Welt …';
  else if (!me) text = 'Zuschauer: beide Schiffe sind besetzt';
  else text = `Du segelst die ${mine?.name ?? 'Fregatte'} · Gegner: ${other?.human ? 'Mitspieler' : 'KI (warte auf zweiten Spieler)'}`;
  if (statusEl.textContent !== text) statusEl.textContent = text;
}

ov.btn.addEventListener('click', () => {
  Sound.init(); curtain = false; ov.box.hidden = true; Input.flush(); canvas.focus?.();
});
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
    if (me && !curtain) {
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
