// =====================================================================
// SOUND: synthetische Geräusche per Web Audio (keine Audiodateien).
// Reagiert wie der Renderer nur auf Simulations-Ereignisse.
// =====================================================================

import * as Sim from '../sim/index.js';

export function createSound() {
  let ac = null, master = null, noise = null, muted = false, lastBoom = 0;

  /** Muss aus einem Klick/Tastendruck heraus aufgerufen werden (Browser-Regel) */
  function init() {
    try {
      if (!ac) {
        ac = new (window.AudioContext || window.webkitAudioContext)();
        master = ac.createGain(); master.gain.value = muted ? 0 : 0.6;
        const comp = ac.createDynamicsCompressor();          // verhindert Übersteuern bei Salven
        master.connect(comp); comp.connect(ac.destination);
        noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ac.state === 'suspended') ac.resume();
    } catch (e) { ac = null; }
  }

  function out(pan, when) {
    const p = ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain();
    if (p.pan) p.pan.setValueAtTime(pan, when);
    p.connect(master);
    return p;
  }
  function burst({ dur, f0, f1 = f0, type = 'lowpass', q = 0.7, vol, pan = 0, delay = 0 }) {
    const t = ac.currentTime + delay;
    const src = ac.createBufferSource(); src.buffer = noise;
    const f = ac.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(out(pan, t));
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
  }
  function thump({ dur, f0, f1, vol, pan = 0, type = 'sine', delay = 0 }) {
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out(pan, t));
    o.start(t); o.stop(t + dur + 0.05);
  }

  /** Ereignisse hörbar machen; Lautstärke und Stereo je nach Entfernung zum Spieler */
  function play(events, state) {
    if (!ac || muted || ac.state !== 'running') return;
    const me = Sim.getShip(state, 'player');
    for (const e of events) {
      if (e.x === undefined) {
        if (e.type === 'result') e.result === 'win'
          ? [392, 494, 587, 784].forEach((f, i) => thump({ dur: 0.5, f0: f, f1: f, vol: 0.12, type: 'triangle', delay: i * 0.13 }))
          : [294, 262, 220, 147].forEach((f, i) => thump({ dur: 0.6, f0: f, f1: f * 0.97, vol: 0.12, type: 'triangle', delay: i * 0.18 }));
        continue;
      }
      const dist = Math.hypot(e.x - me.x, e.y - me.y);
      const near = Sim.clamp(1 - dist / 1100, 0.06, 1);
      const pan = Sim.clamp((e.x - me.x) / 450, -0.9, 0.9);
      if (e.type === 'shot') {
        if (ac.currentTime - lastBoom < 0.03) continue;
        lastBoom = ac.currentTime;
        burst({ dur: 1.1, f0: 1400, f1: 90, vol: 0.55 * near, pan });
        thump({ dur: 0.45, f0: 95, f1: 32, vol: 0.7 * near, pan });
      } else if (e.type === 'splash') {
        burst({ dur: 0.45, f0: 1800, f1: 500, type: 'bandpass', q: 1.2, vol: 0.16 * near, pan });
      } else if (e.type === 'hit') {
        burst({ dur: 0.16, f0: 3500, f1: 900, type: 'highpass', vol: 0.4 * near, pan });
        thump({ dur: 0.12, f0: 220, f1: 90, vol: 0.35 * near, pan, type: 'square' });
        if (e.rig) burst({ dur: 0.3, f0: 5000, f1: 2500, type: 'bandpass', q: 3, vol: 0.12 * near, pan, delay: 0.03 });
      } else if (e.type === 'bounce') {
        thump({ dur: 0.18, f0: 160, f1: 70, vol: 0.35 * near, pan });
        burst({ dur: 0.08, f0: 2500, f1: 1200, type: 'bandpass', q: 2, vol: 0.15 * near, pan });
      } else if (e.type === 'rig') {
        burst({ dur: 0.22, f0: 6000, f1: 2000, type: 'bandpass', q: 2.5, vol: 0.13 * near, pan });
      } else if (e.type === 'mastFall' || e.type === 'sailTorn') {
        burst({ dur: 0.25, f0: 4000, f1: 600, type: 'highpass', vol: 0.5 * near, pan });
        burst({ dur: 1.6, f0: 900, f1: 80, vol: 0.5 * near, pan, delay: 0.5 });
        thump({ dur: 0.8, f0: 80, f1: 30, vol: 0.6 * near, pan, delay: 0.55 });
      } else if (e.type === 'mastCrack') {
        for (let i = 0; i < 5; i++) burst({ dur: 0.35, f0: 260 + i * 40, f1: 480 + i * 60, type: 'bandpass', q: 14, vol: 1.1 * near, pan, delay: i * 0.45 });
        for (let i = 0; i < 3; i++) burst({ dur: 0.05, f0: 3000, f1: 1500, type: 'highpass', vol: 0.3 * near, pan, delay: 0.6 + i * 0.7 });
      } else if (e.type === 'ability') {
        if (e.kind === 'double') thump({ dur: 0.18, f0: 300, f1: 120, vol: 0.2 * near, pan, type: 'square' });
        else burst({ dur: e.kind === 'sprint' ? 0.9 : 0.5, f0: 500, f1: e.kind === 'sprint' ? 2200 : 900, type: 'bandpass', q: 1.5, vol: 0.3 * near, pan });
      } else if (e.type === 'repairStart') {
        for (let i = 0; i < 4; i++) thump({ dur: 0.07, f0: 900, f1: 600, vol: 0.08 * near, pan, type: 'square', delay: i * 0.22 });
      } else if (e.type === 'sunk' || e.type === 'struck') {
        if (e.type === 'struck') continue;
        burst({ dur: 3.5, f0: 600, f1: 50, vol: 0.6 * near, pan });
        thump({ dur: 2.5, f0: 60, f1: 25, vol: 0.6 * near, pan });
      }
    }
  }

  /** Kurze Signale nur für den Spieler: Breitseite geladen, Fähigkeit wieder bereit, eigener Treffer, Alarm (Schiffsglocke) */
  function cue(name) {
    if (!ac || muted || ac.state !== 'running') return;
    if (name === 'loaded') { thump({ dur: 0.07, f0: 420, f1: 260, vol: 0.12, type: 'square' }); thump({ dur: 0.09, f0: 620, f1: 420, vol: 0.1, type: 'square', delay: 0.08 }); }
    else if (name === 'ability') [880, 1320].forEach((f, i) => thump({ dur: 0.25, f0: f, f1: f, vol: 0.06, type: 'triangle', delay: i * 0.07 }));
    else if (name === 'alarm') [0, 0.22, 0.6, 0.82].forEach((delay, i) => thump({ dur: 0.5, f0: i % 2 ? 1180 : 1480, f1: i % 2 ? 1160 : 1450, vol: 0.2, type: 'triangle', delay }));
    else if (name === 'hit') thump({ dur: 0.09, f0: 1250, f1: 1100, vol: 0.09, type: 'triangle' });
  }

  /** Dauerndes Heulen des Windes. storm: Sturmstufe fließend (0..4) */
  let gale = null;
  function wind(storm) {
    if (!ac || ac.state !== 'running') return;
    if (!gale) {
      if (storm <= 0) return;
      const src = ac.createBufferSource(); src.buffer = noise; src.loop = true;
      const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.4;
      const g = ac.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(master); src.start();
      gale = { f, g };
    }
    const t = ac.currentTime, gust = 1 + 0.35 * Math.sin(t * 0.7) * Math.sin(t * 0.31);
    gale.g.gain.setTargetAtTime(Math.min(0.2, storm * 0.05) * gust, t, 0.8);
    gale.f.frequency.setTargetAtTime((280 + storm * 110) * gust, t, 0.8);
  }

  function toggle() {
    muted = !muted;
    if (master) master.gain.value = muted ? 0 : 0.6;
    return muted;
  }
  return { init, play, cue, wind, toggle };
}
