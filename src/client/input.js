// =====================================================================
// EINGABE: übersetzt Tastatur und Maus in Kommandos für die Simulation.
// Das Kommando hat dasselbe Format wie das der KI (siehe sim/sim.js),
// später wird es unverändert per WebSocket an den Server geschickt.
//
// Die Touch-Steuerung (touch.js) speist über input.touch dieselben
// Kommandos ein wie Tastatur und Maus.
// =====================================================================

import * as Sim from '../sim/index.js';

export function createInput(canvas) {
  const held = new Set();
  let nudge = 0;                        // kurz angetipptes Ruder, auch wenn die Taste vor dem nächsten Bild wieder oben ist
  let sailStep = 0, fire = null, ammo = null, repair = null, ability = null;
  const mouse = { x: 0, y: 0, seen: false };
  const handlers = {};
  // Touch: Ruder -1..1, Schussweite in Metern und ein angetippter Bildschirmpunkt
  const touch = { active: false, rudder: 0, range: 250, tap: null };

  addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('button') && (e.code === 'Space' || e.code === 'Enter')) return;
    if (e.target.matches?.('input, textarea, select') && e.code !== 'Escape') return;   // wer tippt, steuert nicht
    const k = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
    held.add(k);
    if (e.repeat) return;
    if (k === 'KeyW' || k === 'ArrowUp') sailStep = 1;
    if (k === 'KeyS' || k === 'ArrowDown') sailStep = -1;
    if (k === 'KeyA' || k === 'ArrowLeft') nudge = -1;
    if (k === 'KeyD' || k === 'ArrowRight') nudge = 1;
    if (k === 'Space') fire = 'auto';
    if (k === 'KeyQ') fire = 'port';
    if (k === 'KeyE') fire = 'starboard';
    if (k === 'KeyP') handlers.pause?.();
    if (k === 'Escape') handlers.menu?.();
    if (k === 'KeyR') handlers.restart?.();
    if (k === 'KeyM') handlers.mute?.();
    if (k === 'KeyN') handlers.chart?.();
    if (k === 'KeyT') handlers.troops?.();
    if (k === 'Digit1' || k === 'Numpad1') ammo = 'round';
    if (k === 'Digit2' || k === 'Numpad2') ammo = 'chain';
    if (k === 'Digit3' || k === 'Numpad3') ammo = 'grape';
    if (k === 'KeyX') ability = 'sprint';
    if (k === 'KeyV') ability = 'turn';
    if (k === 'KeyB') ability = 'double';
    if (k === 'KeyF') repair = 'hull';
    if (k === 'KeyG') repair = 'rig';
  });
  addEventListener('keyup', e => held.delete(e.code));
  addEventListener('blur', () => held.clear());
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;                // Finger auf dem Meer regelt touch.js
    if (e.pointerType === 'mouse') touch.active = false;   // Maus übernimmt wieder das Visier
    const r = canvas.getBoundingClientRect();
    mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.seen = true;
  });
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') return;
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
    const keys = (right ? 1 : 0) - (left ? 1 : 0);
    const cmd = { rudder: keys || touch.rudder || nudge, sailSet: null, fire, ammo, repair, ability, aim: null };
    // Unter „Segel gestrichen“ kommt noch eine Stufe: rudern. Von dort führt ein Schritt hinauf wieder zum Liegenbleiben
    if (sailStep && ship) {
      cmd.sailSet = ship.rowing && ship.sailTarget === 0 && sailStep > 0 ? 0 : Sim.clamp(ship.sailTarget + sailStep * 0.5, 0, 1);
      cmd.row = sailStep < 0 && ship.sailTarget === 0;
    }
    if (touch.active && ship) {
      // Angetippter Punkt auf dem Meer: sein Abstand wird die neue Schussweite
      if (touch.tap && toWorld) {
        const w = toWorld(touch.tap.x, touch.tap.y);
        touch.range = Sim.clamp(Math.hypot(w.x - ship.x, w.y - ship.y), 20, 900);
      }
      // Die Simulation wertet nur den Abstand des Zielpunkts aus
      cmd.aim = { x: ship.x + touch.range, y: ship.y };
    } else if (mouse.seen && toWorld) cmd.aim = toWorld(mouse.x, mouse.y);
    flush();
    return cmd;
  }
  const flush = () => { sailStep = 0; nudge = 0; fire = null; ammo = null; repair = null; ability = null; touch.tap = null; };

  /** Schnittstelle für touch.js: Einmal-Aktionen wie Tastendrücke auslösen */
  const press = {
    sail: step => (sailStep = step),
    rudder: v => (nudge = v),
    fire: side => (fire = side),
    ammo: a => (ammo = a),
    repair: k => (repair = k),
    ability: k => (ability = k),
    handler: name => handlers[name]?.(),
  };
  return { command, flush, on: (n, f) => (handlers[n] = f), touch, press };
}
