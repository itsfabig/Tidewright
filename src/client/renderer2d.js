// =====================================================================
// RENDERER 2D: zeichnet den Sim-State auf ein Canvas und liest ihn nur.
// Eigene, rein visuelle Daten (Partikel, Kielwasser, Kamerawackeln)
// bleiben hier und beeinflussen die Logik nie.
//
// Schnittstelle, die auch ein späterer Three.js-Renderer erfüllen muss:
//   resize()                    Größe des Ausgabeelements neu lesen
//   onEvents(events, state)     Ereignisse aus Sim.step in Effekte übersetzen
//   render(state, frameDt, live) einen Frame zeichnen
//   screenToWorld(px, py)       Bildschirm- in Weltkoordinaten (für das Visier)
//   camera.zoomBy/orbit/reset   Kamera per Touch-Geste steuern (touch.js)
// =====================================================================

import { modelDims } from './gfx/shipform.js';
import * as Sim from '../sim/index.js';
import { SAFE_RADIUS, DOCK_RADIUS } from '../world/map.js';
import { SALVAGE_WORK } from '../config/entdeckungen.js';
import { NESTS } from '../config/truppen.js';
import { weatherAt } from '../world/weather.js';
import { drawRain } from './rain.js';

const C = Sim.CONFIG;

export function createRenderer2D(canvas, { banner, vignette }) {
  const ctx = canvas.getContext('2d');
  const fx = [];            // Partikel: Rauch, Platscher, Splitter
  const wakes = {};         // Kielwasser-Spur je Schiff
  let W = 0, H = 0, dpr = 1, userZoom = 1, lastWakeT = -1;
  let trauma = 0;           // Stärke des Bildschirmwackelns (0..1)
  const salvos = {};        // Treffer je Salve, für das Volltreffer-Banner
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let curZoom = 1, lastCam = { x: 0, y: 0 };
  /** Bildschirm -> Welt (für das Visier) */
  const screenToWorld = (px, py) => ({ x: lastCam.x + (px - W / 2) / curZoom, y: lastCam.y + (py - H / 2) / curZoom });
  const shake = a => { if (!calm) trauma = Math.min(1, trauma + a); };

  function showBanner(text, sub, bad) {
    banner.innerHTML = '';
    banner.append(text);
    if (sub) { const sm = document.createElement('small'); sm.textContent = sub; banner.append(sm); }
    banner.className = ''; void banner.offsetWidth;       // Animation neu starten
    banner.className = 'show' + (bad ? ' bad' : '');
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    userZoom = Sim.clamp(userZoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.5, 2.2);
  }, { passive: false });
  // Für die Touch-Steuerung (touch.js): Pinch-Zoom. Drehen gibt es in 2D nicht.
  const camera2d = {
    zoomBy(f) { userZoom = Sim.clamp(userZoom * f, 0.5, 2.2); },
    orbit() {},
    reset() { userZoom = 1; },
  };

  const rnd = (a, b) => a + Math.random() * (b - a);   // nur für Optik

  /** Simulations-Ereignisse in Effekte übersetzen */
  function onEvents(events, state) {
    const wt = windVec(state);
    for (const e of events) {
      if (e.type === 'broadside') {
        salvos[e.ship + ':' + e.salvo] = { ship: e.ship, hits: 0, rig: 0, onMe: 0, t: state.time };
        if (e.ship === 'player') shake(0.25);
      } else if (e.type === 'hit') {
        const sv = salvos[e.by + ':' + e.salvo];
        if (sv && e.ship === 'player') sv.onMe++;
        if (sv) sv.hits++;
        fx.push({ k: 'text', x: e.x, y: e.y - 6, vx: rnd(-6, 6), vy: -26, age: 0, life: 1.2,
          text: '-' + Math.round(e.dmg), color: e.ship === 'player' ? '#ff6b5f' : '#fff3c4' });
        if (e.ship === 'player') {
          shake(0.12);
          vignette.style.opacity = '0.8';
          clearTimeout(vignette._t); vignette._t = setTimeout(() => (vignette.style.opacity = '0'), 160);
        }
      } else if (e.type === 'sunk') {
        shake(0.9);
      } else if (e.type === 'bounce') {
        fx.push({ k: 'flash', x: e.x, y: e.y, age: 0, life: 0.08, r: 4 });
        fx.push({ k: 'text', x: e.x, y: e.y - 6, vx: 0, vy: -20, age: 0, life: 0.9, text: 'abgeprallt', color: '#c9d6d6', small: true });
      } else if (e.type === 'rig') {
        const sv = salvos[e.by + ':' + e.salvo]; if (sv) sv.rig++;
        for (let i = 0; i < 3; i++) fx.push({ k: 'cloth', x: e.x, y: e.y, vx: rnd(-20, 20), vy: rnd(-20, 20), rot: rnd(0, 6), age: 0, life: rnd(0.6, 1.1) });
      } else if (e.type === 'mastFall') {
        shake(e.ship === 'player' ? 0.5 : 0.2);
        showBanner('Mast gebrochen!', (e.ship === 'player' ? 'Dein ' : 'Feindlicher ') + e.name, e.ship === 'player');
        fx.push({ k: 'ring', x: e.x, y: e.y, age: 0, life: 1.6, r: 8, grow: 26 });
      } else if (e.type === 'struck') {
        shake(0.4);
      } else if (e.type === 'fire') {
        if (e.ship !== 'player') showBanner('Feuer an Bord!', 'Der Gegner brennt');
        else showBanner('Feuer an Bord!', 'Taste F löscht schneller', true);
      } else if (e.type === 'gunLost' && e.ship === 'player') {
        fx.push({ k: 'text', x: Sim.getShip(state, 'player').x, y: Sim.getShip(state, 'player').y - 20, vx: 0, vy: -16, age: 0, life: 1.6, text: 'Kanone zerstört', color: '#ff6b5f', small: true });
      }
      if (e.type === 'hit' && e.rake) {
        if (e.by === 'player') showBanner('Raking!', e.zone === 'stern' ? 'Längsfeuer durchs Heck' : 'Längsfeuer durch den Bug');
        else showBanner('Du wirst geraked!', 'Dreh das Heck weg', true);
      }
      if (e.type === 'shot') {
        fx.push({ k: 'flash', x: e.x + e.dx * 4, y: e.y + e.dy * 4, age: 0, life: 0.09, r: 6 });
        for (let i = 0; i < 3; i++) fx.push({ k: 'smoke', x: e.x + e.dx * 6, y: e.y + e.dy * 6,
          vx: e.dx * rnd(10, 22) + wt.x * 6, vy: e.dy * rnd(10, 22) + wt.y * 6,
          r: rnd(4, 7), grow: rnd(7, 11), age: 0, life: rnd(1.6, 2.6) });
      } else if (e.type === 'splash') {
        fx.push({ k: 'ring', x: e.x, y: e.y, age: 0, life: 0.9, r: 2, grow: 16 });
        for (let i = 0; i < 5; i++) fx.push({ k: 'drop', x: e.x, y: e.y, vx: rnd(-14, 14), vy: rnd(-14, 14), age: 0, life: rnd(0.3, 0.6) });
      } else if (e.type === 'hit') {
        fx.push({ k: 'flash', x: e.x, y: e.y, age: 0, life: 0.12, r: 8 });
        for (let i = 0; i < 7; i++) fx.push({ k: 'splinter', x: e.x, y: e.y, vx: rnd(-40, 40), vy: rnd(-40, 40), rot: rnd(0, 6), age: 0, life: rnd(0.4, 0.8) });
        fx.push({ k: 'smoke', x: e.x, y: e.y, vx: wt.x * 5, vy: wt.y * 5, r: 3, grow: 6, age: 0, life: 1.2, dark: true });
      } else if (e.type === 'sunk') {
        for (let i = 0; i < 3; i++) fx.push({ k: 'ring', x: e.x, y: e.y, age: -i * 0.5, life: 2.5, r: 10, grow: 30 });
      }
    }
  }

  function windVec(state) {
    const to = state.wind.from + Math.PI;
    return { x: Math.sin(to), y: -Math.cos(to) };
  }

  function updateFx(dt) {
    for (const p of fx) {
      p.age += dt;
      if (p.vx !== undefined) { p.x += p.vx * dt; p.y += p.vy * dt; if (p.k !== 'smoke') { p.vx *= 0.94; p.vy *= 0.94; } }
      if (p.grow) p.r += p.grow * dt;
    }
    for (let i = fx.length - 1; i >= 0; i--) if (fx[i].age >= fx[i].life) fx.splice(i, 1);
  }

  function updateWakes(state) {
    if (state.time - lastWakeT < 0.1 && lastWakeT <= state.time) return;
    lastWakeT = state.time;
    for (const s of state.ships) {
      const list = wakes[s.id] || (wakes[s.id] = []);
      if (s.alive && Math.abs(s.speed) > 0.8) {
        const L = Sim.formOf(s).length;
        list.push({ x: s.x - Math.sin(s.heading) * L * 0.45, y: s.y + Math.cos(s.heading) * L * 0.45, t: state.time, v: Math.abs(s.speed) });
      }
      while (list.length && (state.time - list[0].t > 7 || list[0].t > state.time)) list.shift();
    }
  }

  // ---- Zeichenfunktionen --------------------------------------------
  const hash = (i, j) => { const h = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return h - Math.floor(h); };

  function drawWater(state, view) {
    const cell = 90, t = state.time, wt = windVec(state);
    const ox = wt.x * t * 7, oy = wt.y * t * 7;           // Wellen wandern mit dem Wind
    const i0 = Math.floor((view.x0 - ox) / cell) - 1, i1 = Math.ceil((view.x1 - ox) / cell) + 1;
    const j0 = Math.floor((view.y0 - oy) / cell) - 1, j1 = Math.ceil((view.y1 - oy) / cell) + 1;
    const ang = state.wind.from + Math.PI / 2;               // Wellenkämme quer zum Wind
    const cx = Math.cos(ang), cy = Math.sin(ang);
    ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const h1 = hash(i, j), h2 = hash(j, i + 7);
      const a = 0.07 + 0.09 * Math.sin(t * 1.1 + h1 * 12);
      if (a <= 0.02) continue;
      const x = i * cell + h1 * cell + ox, y = j * cell + h2 * cell + oy, len = 10 + h2 * 14;
      ctx.strokeStyle = `rgba(210,240,240,${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(x - cx * len, y - cy * len);
      ctx.quadraticCurveTo(x - wt.x * 4, y - wt.y * 4, x + cx * len, y + cy * len);
      ctx.stroke();
    }
  }

  let map = null;
  /** Seekarte der offenen Welt setzen (Inseln, Häfen, Kartenrand) */
  const setMap = m => { map = m; };

  /** Inseln als Kreise: Flachwasser, Strand, Land, dazu Schutzzone und Einfahrt */
  function drawIslands(state) {
    if (!map) return;
    for (const [fill, k] of [['rgba(79,179,176,.35)', 110], ['#d9c48f', 14]]) {
      ctx.fillStyle = fill;
      for (const isl of map.land) for (const b of isl.blobs) { ctx.beginPath(); ctx.arc(b.x, b.y, b.r + k, 0, Math.PI * 2); ctx.fill(); }
    }
    for (const r of map.reefs) {
      ctx.fillStyle = 'rgba(120,214,200,.4)';
      for (const p of r.patches) { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#6f6a5c';
      for (const p of r.patches) for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.arc(p.x + Math.cos(i * 2.4) * p.r * Math.sqrt(i / 10), p.y + Math.sin(i * 2.4) * p.r * Math.sqrt(i / 10), 4 + i % 3 * 2, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#d9ece6'; ctx.font = '700 24px Cinzel, Georgia, serif'; ctx.textAlign = 'center';
      ctx.fillText(r.name, r.x, r.y);
    }
    for (const l of map.land) {
      ctx.fillStyle = l.color;
      for (const b of l.blobs) { ctx.beginPath(); ctx.arc(b.x, b.y, b.r * 0.94, 0, Math.PI * 2); ctx.fill(); }
      if (l.ports.length) continue;
      ctx.fillStyle = '#fff3c4'; ctx.font = '700 24px Cinzel, Georgia, serif'; ctx.textAlign = 'center';
      ctx.fillText(l.name, l.x, l.y);
    }
    for (const isl of map.islands) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 4; ctx.setLineDash([24, 18]);
      ctx.beginPath(); ctx.arc(isl.port.x, isl.port.y, SAFE_RADIUS, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(240,199,94,.6)'; ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(isl.port.x, isl.port.y, DOCK_RADIUS, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff3c4'; ctx.font = '700 46px Cinzel, Georgia, serif'; ctx.textAlign = 'center';
      ctx.fillText(isl.name, isl.x, isl.y);
      ctx.restore();
    }
    ctx.fillStyle = '#8a5a2b';
    for (const c of state.crates ?? []) ctx.fillRect(c.x - 4, c.y - 4, 8, 8);
    if (map.fort) {                                                     // Mauern der Piratenfestung
      ctx.fillStyle = '#8b8171'; ctx.strokeStyle = '#4a4238'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(map.fort.x, map.fort.y, 34, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    for (const n of state.nests ?? []) {
      const own = n.kind === 'lager';
      ctx.strokeStyle = own ? 'rgba(124,224,163,.8)' : 'rgba(255,110,85,.8)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(n.land.x, n.land.y, NESTS.radius, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = own ? '#7ce0a3' : '#16110d'; ctx.fillRect(n.x, n.y - 60, 44, 28); ctx.fillRect(n.x - 4, n.y - 60, 4, 70);
    }
    for (const s of state.sites ?? []) {
      if (s.away) continue;
      ctx.save(); ctx.translate(s.x, s.y);
      ctx.strokeStyle = 'rgba(255,216,115,.7)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, SALVAGE_WORK.radius, 0, Math.PI * 2); ctx.stroke();
      ctx.rotate(s.rot ?? 0);
      if (s.kind === 'wrack' || s.kind === 'geist') { ctx.fillStyle = s.kind === 'geist' ? 'rgba(205,240,232,.7)' : '#4d3a28'; ctx.beginPath(); ctx.ellipse(0, 0, 7, 21, 0, 0, Math.PI * 2); ctx.fill(); }
      if (s.kind !== 'wrack' && s.kind !== 'schatz') { ctx.restore(); continue; }
      ctx.strokeStyle = s.kind === 'wrack' ? '#c9b48a' : '#e0382b'; ctx.lineWidth = s.kind === 'wrack' ? 2 : 6;
      ctx.beginPath(); ctx.moveTo(-12, -12); ctx.lineTo(12, 12); ctx.moveTo(12, -12); ctx.lineTo(-12, 12); ctx.stroke();
      ctx.restore();
    }
  }

  function drawEdge() {
    const { w, h, margin: m } = map ?? C.world;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.setLineDash([18, 14]); ctx.lineWidth = 3;
    ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
    ctx.fillStyle = 'rgba(2,20,26,.45)';
    ctx.fillRect(-4000, -4000, w + 8000, 4000 + m);
    ctx.fillRect(-4000, h - m, w + 8000, 4000 + m);
    ctx.fillRect(-4000, m, 4000 + m, h - 2 * m);
    ctx.fillRect(w - m, m, 4000 + m, h - 2 * m);
    ctx.restore();
  }

  function drawWakes(state) {
    ctx.lineCap = 'round';
    for (const id in wakes) {
      const list = wakes[id];
      for (let i = 1; i < list.length; i++) {
        const p = list[i - 1], q = list[i], age = state.time - q.t;
        const a = Math.max(0, 0.35 * (1 - age / 7)) * Math.min(1, q.v / 8);
        ctx.strokeStyle = `rgba(235,250,250,${a.toFixed(3)})`;
        ctx.lineWidth = 4 + age * 4;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      }
    }
  }

  /** Feuerbereich der eigenen Breitseiten (nur wenn geladen) */
  function drawArcs(state, s, enemy) {
    if (!s.alive) return;
    const c = C.ship, form = Sim.formOf(s), half = form.length * 0.31, rail = form.beam / 2;
    for (const side of ['port', 'starboard']) {
      if (s.reload[side] > 0) continue;
      const sg = side === 'starboard' ? 1 : -1;
      const reach = Math.min(Sim.predictImpact(s, side).range, c.maxRange);
      const inArc = enemy && enemy.alive &&
        Math.hypot(enemy.x - s.x, enemy.y - s.y) < reach &&
        Math.abs(Sim.wrap(Sim.bearing(s, enemy) - s.heading - sg * Math.PI / 2)) < 0.18;
      const spreadW = Math.tan(c.spread) * reach;
      ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.heading);
      ctx.beginPath();
      ctx.moveTo(sg * rail, -half); ctx.lineTo(sg * reach, -half - spreadW);
      ctx.lineTo(sg * reach, half + spreadW); ctx.lineTo(sg * rail, half); ctx.closePath();
      ctx.fillStyle = inArc ? 'rgba(126,224,161,.16)' : 'rgba(255,255,255,.05)';
      ctx.fill();
      ctx.restore();
    }
  }

  /** Visier: wo landen die geladenen Breitseiten gerade? (inkl. Krängung) */
  function drawAim(state, s) {
    if (!s.alive) return;
    for (const side of ['port', 'starboard']) {
      const imp = Sim.predictImpact(s, side);
      const sg = side === 'starboard' ? 1 : -1;
      const rail = sg * Sim.formOf(s).beam / 2;
      const ox = s.x + Math.cos(s.heading) * rail, oy = s.y + Math.sin(s.heading) * rail;
      const ready = s.reload[side] === 0;
      const col = s.loaded[side] === 'chain' ? '143,211,255' : s.loaded[side] === 'grape' ? '231,194,106' : '255,255,255';
      ctx.save();
      ctx.strokeStyle = `rgba(${col},${ready ? 0.55 : 0.18})`; ctx.lineWidth = 1.4 / curZoom * 1.2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(imp.x, imp.y); ctx.stroke();
      ctx.setLineDash([]);
      const r = Math.max(6, imp.range * Math.tan(C.ship.spread * C.ammo[s.loaded[side]].spread));
      ctx.beginPath(); ctx.arc(imp.x, imp.y, r, 0, 7); ctx.stroke();
      ctx.restore();
    }
  }

  /** bow: wie weit vorn der Rumpf schon breit ist (0.3 = Fregatte, mehr = bauchiger) */
  function hullPath(L, B, bow = 0.3) {
    ctx.beginPath();
    ctx.moveTo(0, -L / 2);
    ctx.quadraticCurveTo(B * 0.5, -L * bow, B * 0.5, -L * 0.02);
    ctx.lineTo(B * 0.44, L * 0.42);
    ctx.quadraticCurveTo(B * 0.4, L * 0.5, 0, L * 0.5);
    ctx.quadraticCurveTo(-B * 0.4, L * 0.5, -B * 0.44, L * 0.42);
    ctx.lineTo(-B * 0.5, -L * 0.02);
    ctx.quadraticCurveTo(-B * 0.5, -L * bow, 0, -L / 2);
    ctx.closePath();
  }

  function drawShip(state, s) {
    if (s.ghost) return;                       // Kamera-Platzhalter im Hafen
    const d = modelDims(s.hull, s.gunsFitted), { L, B } = d, bow = 0.3 + (0.38 - d.entry) * 0.7;
    const enemy = s.team !== 'player';
    const fade = s.alive || s.struck ? 1 : Math.max(0, 1 - s.sinkT / 6);
    if (fade <= 0) return;
    ctx.save();
    ctx.translate(s.x, s.y); ctx.rotate(s.heading); ctx.scale(s.size, s.size);
    ctx.globalAlpha = fade;
    if (!s.alive && !s.struck) { const k = 1 - Math.min(0.25, s.sinkT * 0.04); ctx.scale(k, k); ctx.rotate(s.sinkT * 0.03); }

    // Schatten
    ctx.save(); ctx.translate(4, 5); hullPath(L, B, bow); ctx.fillStyle = 'rgba(0,20,30,.35)'; ctx.fill(); ctx.restore();
    // Rumpf
    hullPath(L, B, bow);
    ctx.fillStyle = enemy ? '#4a2a1f' : '#5b3b22'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#1e130b'; ctx.stroke();
    // Farbstreifen an der Bordwand (Erkennung Freund/Feind)
    ctx.save(); hullPath(L, B, bow); ctx.clip();
    ctx.strokeStyle = enemy ? '#b8322a' : '#2f6f9a'; ctx.lineWidth = 2.2; hullPath(L * 0.96, B * 0.96, bow); ctx.stroke();
    ctx.restore();
    // Deck
    hullPath(L * 0.86, B * 0.72, bow); ctx.fillStyle = '#b48a58'; ctx.fill();
    ctx.strokeStyle = 'rgba(80,50,25,.35)'; ctx.lineWidth = 0.6;
    for (let x = -B * 0.25; x <= B * 0.25; x += B * 0.125) { ctx.beginPath(); ctx.moveTo(x, -L * 0.3); ctx.lineTo(x, L * 0.4); ctx.stroke(); }
    // Kanonen
    ctx.fillStyle = '#16110d';
    for (let i = 0; i < d.guns; i++) {
      const y = (i / Math.max(1, d.guns - 1) - 0.5) * L * 0.62;
      ctx.fillRect(B * 0.38, y - 1.2, 3.6, 2.4); ctx.fillRect(-B * 0.38 - 3.6, y - 1.2, 3.6, 2.4);
    }
    // Masten & Segel
    const wt = windVec(state);
    const relTo = Sim.wrap(state.wind.from + Math.PI - s.heading);     // Wind (wohin) im Schiffssystem
    const yard = Sim.clamp(relTo / 2, -0.75, 0.75);                    // Rahen werden zum Wind gebrasst
    d.masts.forEach(({ pos, w: width, gaff }, mi) => {
      const my = pos * L, wf = width * 1.1;
      const m = s.masts[mi], dmg = 1 - m.sail / m.sailMax;
      ctx.fillStyle = '#2a1a0e'; ctx.beginPath(); ctx.arc(0, my, 1.8, 0, 7); ctx.fill();
      if (!m.up) {
        // Gebrochener Mast liegt quer über der Bordwand im Wasser
        const side = mi % 2 ? 1 : -1;
        ctx.strokeStyle = '#3a2614'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(0, my); ctx.lineTo(side * B * 2.3, my + L * 0.18); ctx.stroke();
        ctx.strokeStyle = 'rgba(230,222,200,.75)'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(side * B * 0.9, my + L * 0.07); ctx.lineTo(side * B * 1.9, my + L * 0.15); ctx.stroke();
        return;
      }
      // Gaffelsegel: ein Streifen Tuch nach achtern, bauscht sich nach Lee
      if (gaff && s.sail > 0.05) {
        const lee = Math.sin(relTo) * gaff.boom * 0.3;
        ctx.beginPath(); ctx.moveTo(0, my); ctx.quadraticCurveTo(lee, my + gaff.boom * 0.55, lee * 0.35, my + gaff.boom); ctx.quadraticCurveTo(lee * 0.35, my + gaff.boom * 0.5, 0, my); ctx.closePath();
        ctx.fillStyle = enemy ? '#e6dccb' : '#f6f1e4'; ctx.fill(); ctx.strokeStyle = 'rgba(60,40,20,.5)'; ctx.lineWidth = 0.7; ctx.stroke();
      }
      ctx.save(); ctx.translate(0, my); ctx.rotate(yard);
      const w = B * wf * (0.45 + 0.55 * s.sail);
      const nx = Math.sin(yard), ny = -Math.cos(yard);                // Normale der Rah (nach vorn)
      const lwx = Math.sin(relTo), lwy = -Math.cos(relTo);
      const belly = (nx * lwx + ny * lwy) * (2 + 7 * s.sail) * (s.alive ? 1 : 0.3);
      if (s.sail > 0.05) {
        ctx.beginPath();
        ctx.moveTo(-w / 2, 0);
        ctx.quadraticCurveTo(0, -belly * 2 - Math.sign(belly || 1) * 2, w / 2, 0);
        ctx.quadraticCurveTo(0, -belly * 0.7, -w / 2, 0);
        ctx.closePath();
        ctx.fillStyle = enemy ? '#e6dccb' : '#f6f1e4';
        ctx.globalAlpha = fade * (0.55 + 0.45 * s.sail);
        ctx.fill();
        ctx.globalAlpha = fade;
        ctx.strokeStyle = 'rgba(60,40,20,.5)'; ctx.lineWidth = 0.7; ctx.stroke();
        // Löcher im Segeltuch je nach Segelschaden
        const holes = Math.round(dmg * 6);
        ctx.fillStyle = 'rgba(30,20,10,.7)';
        for (let h = 0; h < holes; h++) {
          const hx = (hash(mi + 3, h) - 0.5) * w * 0.8;
          ctx.beginPath(); ctx.arc(hx, -belly * (0.9 + hash(h, mi) * 0.6), 1.3, 0, 7); ctx.fill();
        }
      }
      // Rah
      ctx.strokeStyle = '#2a1a0e'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-B * wf / 2, 0); ctx.lineTo(B * wf / 2, 0); ctx.stroke();
      if (s.sail <= 0.05) { ctx.strokeStyle = '#e8e0cc'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(-B * wf * 0.4, 0); ctx.lineTo(B * wf * 0.4, 0); ctx.stroke(); }
      ctx.restore();
    });
    // Flagge am Heck, weht mit dem Wind
    ctx.save(); ctx.translate(0, L * 0.47);
    ctx.rotate(Math.atan2(wt.x, -wt.y) - s.heading + Math.PI);
    ctx.fillStyle = s.struck ? '#ffffff' : enemy ? '#d7342b' : '#ffffff';
    ctx.fillRect(-2, 0, 4, 9);
    if (!enemy && !s.struck) { ctx.fillStyle = '#2f6f9a'; ctx.fillRect(-2, 4, 4, 2); }
    ctx.restore();

    ctx.restore();
  }

  function drawBalls(state) {
    for (const b of state.balls) {
      if (b.z < 0) continue;
      const z = b.z * 0.8;                      // Höhe aus der Simulation, nach oben versetzt
      ctx.fillStyle = 'rgba(0,20,30,.3)';
      ctx.beginPath(); ctx.ellipse(b.x, b.y, 2.2, 1.6, 0, 0, 7); ctx.fill();
      ctx.fillStyle = b.ammo === 'chain' ? '#3a3a3a' : b.ammo === 'grape' ? '#555' : '#111';
      ctx.beginPath(); ctx.arc(b.x, b.y - z, b.ammo === 'grape' ? 1.5 : 2.1 + b.z * 0.02, 0, 7); ctx.fill();
      if (b.ammo === 'chain') { ctx.strokeStyle = '#222'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(b.x - 3, b.y - z); ctx.lineTo(b.x + 3, b.y - z); ctx.stroke(); }
    }
  }

  function drawFx() {
    for (const p of fx) {
      if (p.age < 0) continue;
      const k = p.age / p.life;
      if (p.k === 'smoke') {
        ctx.fillStyle = p.dark ? `rgba(40,35,30,${(0.5 * (1 - k)).toFixed(3)})` : `rgba(235,235,230,${(0.55 * (1 - k)).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
      } else if (p.k === 'flash') {
        ctx.fillStyle = `rgba(255,210,120,${(1 - k).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1 - k * 0.5), 0, 7); ctx.fill();
      } else if (p.k === 'ring') {
        ctx.strokeStyle = `rgba(240,252,252,${(0.7 * (1 - k)).toFixed(3)})`; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.stroke();
      } else if (p.k === 'drop') {
        ctx.fillStyle = `rgba(240,252,252,${(0.8 * (1 - k)).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, 1.4, 0, 7); ctx.fill();
      } else if (p.k === 'fire') {
        ctx.fillStyle = `rgba(255,${Math.round(190 - 120 * k)},60,${(0.9 * (1 - k)).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1 - k * 0.6), 0, 7); ctx.fill();
      } else if (p.k === 'cloth') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot + p.age * 5);
        ctx.fillStyle = `rgba(240,234,215,${(1 - k).toFixed(3)})`; ctx.fillRect(-1.6, -1.2, 3.2, 2.4);
        ctx.restore();
      } else if (p.k === 'text') {
        ctx.save(); ctx.globalAlpha = Math.min(1, 2 * (1 - k));
        ctx.font = `700 ${((p.small ? 12 : 15) / curZoom).toFixed(1)}px Barlow, sans-serif`; ctx.textAlign = 'center';
        ctx.lineWidth = 3 / curZoom; ctx.strokeStyle = 'rgba(6,42,51,.9)'; ctx.strokeText(p.text, p.x, p.y);
        ctx.fillStyle = p.color; ctx.fillText(p.text, p.x, p.y);
        ctx.restore();
      } else if (p.k === 'splinter') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot + p.age * 8);
        ctx.fillStyle = `rgba(120,80,40,${(1 - k).toFixed(3)})`; ctx.fillRect(-2, -0.7, 4, 1.4);
        ctx.restore();
      }
    }
  }

  /** Pfeil am Bildschirmrand, wenn der Gegner außerhalb der Sicht ist */
  function drawPointer(s, cam, zoom) {
    if (!s || !s.alive) return;
    const sx = W / 2 + (s.x - cam.x) * zoom, sy = H / 2 + (s.y - cam.y) * zoom;
    const m = 30;
    if (sx > m && sx < W - m && sy > m && sy < H - m) return;
    const ang = Math.atan2(sy - H / 2, sx - W / 2);
    const t = Math.min((W / 2 - m) / Math.abs(Math.cos(ang) || 1e-6), (H / 2 - m) / Math.abs(Math.sin(ang) || 1e-6));
    const px = W / 2 + Math.cos(ang) * t, py = H / 2 + Math.sin(ang) * t;
    ctx.save(); ctx.translate(px, py); ctx.rotate(ang);
    ctx.fillStyle = '#ff5a4e'; ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-6, -9); ctx.lineTo(-6, 9); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#ff5a4e'; ctx.font = '700 13px Barlow, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(Math.round(Math.hypot(s.x - cam.x, s.y - cam.y)) + ' m', px - Math.cos(ang) * 26, py - Math.sin(ang) * 26 + 4);
  }

  /** Nach dem Einschlag einer Salve auswerten und ggf. ein Banner zeigen */
  function checkSalvos(state) {
    for (const key in salvos) {
      const sv = salvos[key];
      if (state.time < sv.t) { delete salvos[key]; continue; }      // neues Spiel
      if (state.time - sv.t < 4) continue;
      delete salvos[key];
      if (sv.ship === 'player' && sv.hits >= 5) showBanner('Volltreffer!', `${sv.hits} Kugeln durchgeschlagen`);
      else if (sv.ship === 'player' && sv.rig >= 5) showBanner('Takelage zerfetzt!', `${sv.rig} Treffer in den Segeln`);
      else if (sv.ship !== 'player' && sv.onMe >= 5) showBanner('Schwer getroffen!', `${sv.hits} Treffer in deinem Rumpf`, true);
    }
  }

  /** Beschädigte Schiffe qualmen, schwer beschädigte und Wracks brennen */
  function spawnDamageFx(state, dt) {
    const wt = windVec(state);
    for (const s of state.ships) {
      const L = Sim.formOf(s).length;
      const dmg = 1 - s.structure / s.structureMax;
      if (s.struck) continue;
      if (s.alive && dmg < 0.45 && !s.fire) continue;
      if (!s.alive && s.sinkT > 5) continue;
      const rate = s.alive ? Math.max(0, dmg - 0.4) * 14 + (s.fire ? 18 : 0) : 22;   // Partikel pro Sekunde
      if (Math.random() > rate * dt) continue;
      const along = rnd(-0.35, 0.35) * L, side = rnd(-3, 3);
      const x = s.x + Math.sin(s.heading) * along + Math.cos(s.heading) * side;
      const y = s.y - Math.cos(s.heading) * along + Math.sin(s.heading) * side;
      fx.push({ k: 'smoke', x, y, vx: wt.x * 9, vy: wt.y * 9, r: rnd(3, 5), grow: rnd(6, 10), age: 0, life: rnd(1.8, 3), dark: true });
      if (!s.alive || s.fire || dmg > 0.7) fx.push({ k: 'fire', x, y, vx: wt.x * 4, vy: wt.y * 4, r: rnd(3, 5), age: 0, life: rnd(0.4, 0.7) });
    }
  }

  /** Ein Frame: komplette Szene aus dem State zeichnen */
  function render(state, frameDt, live) {
    if (live) { updateFx(frameDt); spawnDamageFx(state, frameDt); }
    checkSalvos(state);
    trauma = Math.max(0, trauma - frameDt * 1.4);
    updateWakes(state);
    const player = Sim.getShip(state, 'player'), enemy = Sim.getShip(state, state.enemyId ?? 'enemy');
    const zoom = Sim.clamp(Math.min(W, H) / 620, 0.55, 1.6) * userZoom;
    const look = player.alive ? 3 : 0;                                // Kamera schaut etwas voraus
    const cam = { x: player.x + Math.sin(player.heading) * player.speed * look, y: player.y - Math.cos(player.heading) * player.speed * look };
    const sh = trauma * trauma * 16;
    const shx = sh * (Math.random() * 2 - 1), shy = sh * (Math.random() * 2 - 1);
    curZoom = zoom; lastCam = cam;
    const view = { x0: cam.x - W / 2 / zoom, x1: cam.x + W / 2 / zoom, y0: cam.y - H / 2 / zoom, y1: cam.y + H / 2 / zoom };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0f4c5c'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2 + shx, H / 2 + shy); ctx.scale(zoom, zoom); ctx.translate(-cam.x, -cam.y);
    drawWater(state, view);
    drawEdge();
    drawIslands(state);
    drawWakes(state);
    if (!player.ghost) { drawArcs(state, player, enemy); drawAim(state, player); }
    for (const s of state.ships) if (!s.alive) drawShip(state, s);
    for (const s of state.ships) if (s.alive) drawShip(state, s);
    drawBalls(state);
    drawFx();
    ctx.restore();
    const { storm } = weatherAt(state, player.x, player.y, map);
    if (storm) {
      ctx.fillStyle = `rgba(18,28,38,${(0.14 * storm).toFixed(3)})`; ctx.fillRect(0, 0, W, H);
      drawRain(ctx, W, H, { storm: storm / 3.6, slant: windVec(state).x, time: state.time });
    }
    drawPointer(enemy, cam, zoom);
  }

  return { resize, onEvents, render, screenToWorld, setMap, camera: camera2d };
}
