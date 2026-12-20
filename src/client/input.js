// =====================================================================
// EINGABE: übersetzt Tastatur und Maus in Kommandos für die Simulation.
// Das Kommando hat dasselbe Format wie das der KI (siehe sim/sim.js),
// später wird es unverändert per WebSocket an den Server geschickt.
// =====================================================================

import * as Sim from '../sim/index.js';

export function createInput(canvas) {
  const held = new Set();
  let sailStep = 0, fire = null, ammo = null, repair = null;
  const mouse = { x: 0, y: 0, seen: false };
  const handlers = {};

  addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('button') && (e.code === 'Space' || e.code === 'Enter')) return;
    const k = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
    held.add(k);
    if (e.repeat) return;
    if (k === 'KeyW' || k === 'ArrowUp') sailStep = 1;
    if (k === 'KeyS' || k === 'ArrowDown') sailStep = -1;
    if (k === 'Space') fire = 'auto';
    if (k === 'KeyQ') fire = 'port';
    if (k === 'KeyE') fire = 'starboard';
    if (k === 'KeyP' || k === 'Escape') handlers.pause?.();
    if (k === 'KeyR') handlers.restart?.();
    if (k === 'KeyM') handlers.mute?.();
    if (k === 'Digit1' || k === 'Numpad1') ammo = 'round';
    if (k === 'Digit2' || k === 'Numpad2') ammo = 'chain';
    if (k === 'Digit3' || k === 'Numpad3') ammo = 'grape';
    if (k === 'KeyF') repair = 'hull';
    if (k === 'KeyG') repair = 'rig';
  });
  addEventListener('keyup', e => held.delete(e.code));
  addEventListener('blur', () => held.clear());
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointermove', e => {
    const r = canvas.getBoundingClientRect();
    mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.seen = true;
  });
  canvas.addEventListener('pointerdown', e => {
    if (e.button === 0) fire = 'port';
    if (e.button === 2) fire = 'starboard';
  });

  /**
   * Liefert das Kommando für diesen Frame (Einmal-Aktionen werden verbraucht).
   * toWorld rechnet Bildschirm- in Weltkoordinaten um (kommt vom Renderer).
   */
  function command(ship, toWorld) {
    const right = held.has('KeyD') || held.has('ArrowRight');
    const left = held.has('KeyA') || held.has('ArrowLeft');
    const cmd = { rudder: (right ? 1 : 0) - (left ? 1 : 0), sailSet: null, fire, ammo, repair, aim: null };
    if (sailStep && ship) cmd.sailSet = Sim.clamp(ship.sailTarget + sailStep * 0.5, 0, 1);
    if (mouse.seen && toWorld) cmd.aim = toWorld(mouse.x, mouse.y);
    sailStep = 0; fire = null; ammo = null; repair = null;
    return cmd;
  }
  const flush = () => { sailStep = 0; fire = null; ammo = null; repair = null; };
  return { command, flush, on: (n, f) => (handlers[n] = f) };
}
