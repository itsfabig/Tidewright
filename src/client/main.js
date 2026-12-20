// =====================================================================
// SPIELSCHLEIFE im Browser: verbindet Eingabe, Simulation, Renderer,
// HUD und Sound. Die Logik läuft in festen Zeitschritten (STEP), das
// Rendern einmal pro Bildschirm-Frame.
//
// Standard ist die 3D-Ansicht (Three.js, renderer3d.js). Mit ?2d in der
// Adresse oder wenn WebGL bzw. Three.js nicht laden, läuft der alte
// 2D-Renderer. Beide haben dieselben Methoden (resize, onEvents, render,
// screenToWorld), die Spielschleife merkt keinen Unterschied.
// =====================================================================

import * as Sim from '../sim/index.js';
import { createInput } from './input.js';
import { createSound } from './sound.js';
import { createRenderer2D } from './renderer2d.js';
import { createHUD } from './hud.js';

const STEP = 1 / 60;                 // feste Simulationsschrittweite in Sekunden
const $ = id => document.getElementById(id);

const canvas = $('view');

/** 3D-Renderer laden, bei Problemen auf 2D zurückfallen */
async function createRenderer(opts) {
  const want2D = new URLSearchParams(location.search).has('2d');
  if (!want2D && document.createElement('canvas').getContext('webgl2')) {
    try {
      const { createRenderer3D } = await import('./renderer3d.js');
      return createRenderer3D(canvas, opts);
    } catch (err) {
      console.warn('3D-Ansicht nicht verfügbar, nutze 2D:', err);
    }
  }
  return createRenderer2D(canvas, opts);
}
const Input = createInput(canvas);
const Sound = createSound();
const HUD = createHUD();
const renderer = await createRenderer({ banner: $('banner'), vignette: $('vignette') });
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();

const ov = { box: $('overlay'), title: $('ovTitle'), text: $('ovText'), btn: $('ovBtn') };
let state, running = false, acc = 0, last = performance.now(), shownResult = false;

function showOverlay(title, text, btn) {
  ov.title.textContent = title; ov.text.textContent = text; ov.btn.textContent = btn;
  ov.box.hidden = false; ov.btn.focus({ preventScroll: true });
}
function resume() {
  if (state.result) newGame();
  running = true; ov.box.hidden = true; last = performance.now(); acc = 0; Input.flush();
  canvas.focus?.();
}
function newGame() {
  state = Sim.createState((Math.random() * 2 ** 31) | 0);
  shownResult = false;
}
function pause() {
  if (!running || state.result) return;
  running = false;
  showOverlay('Pause', 'Das Gefecht ist angehalten.', 'Weiter');
}

// Bedienelemente außerhalb des Spielfelds
ov.btn.addEventListener('click', () => { Sound.init(); resume(); });
addEventListener('pointerdown', () => Sound.init());   // Browser erlauben Ton erst nach einer Nutzeraktion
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
Input.on('pause', () => (running ? pause() : resume()));
Input.on('restart', () => { newGame(); resume(); });

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (running) {
    // Zeitlupe, während das besiegte Schiff sinkt
    const slow = state.result && state.time - state.resultTime < 1.8 ? 0.35 : 1;
    acc += dt * slow;
    let cmd = Input.command(Sim.getShip(state, 'player'), renderer.screenToWorld);
    while (acc >= STEP) {
      const commands = { player: cmd, enemy: Sim.think(state, 'enemy', 'player', STEP) };
      const events = Sim.step(state, commands, STEP);
      renderer.onEvents(events, state);
      Sound.play(events, state);
      cmd = { rudder: cmd.rudder, aim: cmd.aim };                // Einmal-Aktionen nur im ersten Schritt
      acc -= STEP;
    }
    if (state.result && !shownResult && state.time - state.resultTime > 2.2) {
      shownResult = true; running = false;
      showOverlay(state.result === 'win' ? 'Sieg!' : 'Versenkt',
        state.result === 'win'
          ? `${Sim.getShip(state, 'enemy').cause}: Der Gegner ist besiegt. Gut gesegelt, Kapitän.`
          : `${Sim.getShip(state, 'player').cause}. Halte die Breitseite senkrecht zum Gegner und zeig ihm nie dein Heck.`,
        'Neues Gefecht');
    }
  } else Input.flush();
  renderer.render(state, dt, running);
  HUD.update(state);
  requestAnimationFrame(frame);
}

newGame();
requestAnimationFrame(t => { last = t; frame(t); });
