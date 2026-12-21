// =====================================================================
// SPIELSCHLEIFE im Browser: verbindet Eingabe, Simulation, Renderer,
// HUD und Sound. Die Logik läuft in festen Zeitschritten (STEP), das
// Rendern einmal pro Bildschirm-Frame.
//
// Welcher Renderer (3D oder 2D) läuft, entscheidet renderer.js.
// =====================================================================

import * as Sim from '../sim/index.js';
import { createInput } from './input.js';
import { createSound } from './sound.js';
import { createRenderer } from './renderer.js';
import { setupQualityButton } from './quality.js';
import { createHUD } from './hud.js';
import { createFeedback } from './feedback.js';
import { createTouch } from './touch.js';
import { createOptions } from './options.js';

const STEP = 1 / 60;                 // feste Simulationsschrittweite in Sekunden
const ENEMY_SKILL = 0.5;            // Geschick des Gegners (0 = Anfänger, 1 = Meister)
const $ = id => document.getElementById(id);

const canvas = $('view');

const Input = createInput(canvas);
const Sound = createSound();
const HUD = createHUD();
const Feedback = createFeedback($('stage'), Sound);
const renderer = await createRenderer(canvas, { banner: $('banner'), vignette: $('vignette') });
setupQualityButton($('gfxBtn'), renderer);
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
const Touch = createTouch({ input: Input, renderer, stage: $('stage'), canvas, canPause: true });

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
let muted = false;
const toggleMute = () => {
  Sound.init();
  const m = muted = Sound.toggle();
  muteBtn.textContent = m ? 'Ton aus' : 'Ton an';
  muteBtn.setAttribute('aria-pressed', String(m));
  Options.refresh();
};
let resumeAfter = false;                               // lief das Gefecht, als die Optionen aufgingen?
const Options = createOptions($('stage'), {
  renderer, isMuted: () => muted, toggleMute, note: 'Das Gefecht wartet so lange.',
  onOpen: () => { resumeAfter = running; running = false; },
  onClose: () => { if (resumeAfter) resume(); },
});
muteBtn.addEventListener('click', toggleMute);
Input.on('mute', toggleMute);
Input.on('menu', Options.toggle);
Input.on('pause', () => { if (!Options.isOpen) running ? pause() : resume(); });
Input.on('restart', () => { if (!Options.isOpen) { newGame(); resume(); } });

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (running) {
    // Zeitlupe, während das besiegte Schiff sinkt
    const slow = state.result && state.time - state.resultTime < 1.8 ? 0.35 : 1;
    acc += dt * slow;
    let cmd = Input.command(Sim.getShip(state, 'player'), renderer.screenToWorld);
    while (acc >= STEP) {
      const commands = { player: cmd, enemy: Sim.think(state, 'enemy', 'player', STEP, { skill: ENEMY_SKILL }) };
      const events = Sim.step(state, commands, STEP);
      renderer.onEvents(events, state);
      Sound.play(events, state);
      Feedback.onEvents(events, state);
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
  Feedback.update(state);
  Touch.update(state);
  requestAnimationFrame(frame);
}

newGame();
requestAnimationFrame(t => { last = t; frame(t); });
