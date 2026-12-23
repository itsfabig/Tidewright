// =====================================================================
// SEEKARTE (Minikarte) als HUD-Karte: Inseln, Häfen, Schutzzonen,
// das eigene Schiff und alle Schiffe, die der Server gerade meldet.
// Reines Canvas 2D, liest nur Karte und Sim-State.
// =====================================================================

import { SAFE_RADIUS } from '../world/map.js';
import { cellPos, cellPower, STORM_RINGS, WEATHER_TYPES } from '../world/weather.js';

const COLORS = { haendler: '#f0c75e', reich: '#e8edf2', piraten: '#ff5a4e', enemy: '#ff9a8f', player: '#8fd3ff' };

/** Stürme (dunkle Ringe, innen am stärksten) und Flauten (hell) mit Zugrichtung. Gestrichelt: erst angekündigt */
export function drawWeather(ctx, k, state) {
  for (const c of state.weather?.cells ?? []) {
    const { level } = WEATHER_TYPES[c.type], p = cellPos(c, state.time), on = cellPower(c, state.time) > 0;
    const x = p.x * k, y = p.y * k, r = c.r * k;
    ctx.save();
    ctx.globalAlpha = on ? 1 : 0.75;
    ctx.fillStyle = level ? `rgba(16,20,34,${on ? 0.34 : 0.14})` : `rgba(235,240,225,${on ? 0.3 : 0.12})`;
    for (let i = 1; i <= Math.max(1, level); i++) { ctx.beginPath(); ctx.arc(x, y, r * (level ? STORM_RINGS[i] : 1), 0, Math.PI * 2); ctx.fill(); }
    const color = level ? '#d5deee' : '#f6f3dc';
    ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = 1.2;
    if (!on) ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    if (level) {                                      // Pfeil: Weg der nächsten zwei Minuten
      const a = Math.atan2(c.vy, c.vx), l = Math.hypot(c.vx, c.vy) * 120 * k, ex = x + Math.cos(a) * (r + l), ey = y + Math.sin(a) * (r + l);
      ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ex + Math.cos(a) * 5, ey + Math.sin(a) * 5); ctx.lineTo(ex + Math.cos(a + 2.3) * 4, ey + Math.sin(a + 2.3) * 4); ctx.lineTo(ex + Math.cos(a - 2.3) * 4, ey + Math.sin(a - 2.3) * 4); ctx.fill();
    }
    ctx.font = '700 11px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(level ? ['', 'I', 'II', 'III'][level] : 'Flaute', x, y);
    ctx.restore();
  }
}

/** Meer, Gefahrenzonen, Inseln und Schutzzonen einmal vorzeichnen, das ändert sich nie. Rückgabe: Canvas */
export function drawSea(map, size, dpr, { font = 9 } = {}) {
  const base = document.createElement('canvas');
  base.width = base.height = Math.round(size * dpr);
  const g = base.getContext('2d'), k = size / map.w;
  g.scale(dpr, dpr);
  g.fillStyle = '#10586a'; g.fillRect(0, 0, size, size);
  // Hinter der roten Linie lauern die starken Piraten, in der Mitte (hell umrandet) nur kleine
  const ow = map.outerWaters, pw = map.pirateWaters, ring = p => { g.beginPath(); g.arc(p.x * k, p.y * k, p.r * k, 0, Math.PI * 2); };
  g.fillStyle = 'rgba(38,14,22,.5)';
  g.beginPath(); g.rect(0, 0, size, size); g.arc(ow.x * k, ow.y * k, ow.r * k, 0, Math.PI * 2, true); g.fill();
  g.lineWidth = font > 9 ? 2 : 1;
  g.strokeStyle = 'rgba(255,100,85,.85)'; g.setLineDash([7, 5]); ring(ow); g.stroke();
  g.fillStyle = 'rgba(255,120,95,.09)'; ring(pw); g.fill();
  g.setLineDash([]);
  // Riffe: helles Flachwasser mit kleinen Kreuzen
  for (const r of map.reefs) {
    g.fillStyle = 'rgba(120,214,200,.45)';
    for (const p of r.patches) { g.beginPath(); g.arc(p.x * k, p.y * k, p.r * k, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = '#eafff6'; g.lineWidth = 1; g.beginPath();
    for (const p of r.patches) for (const [dx, dy] of [[-1, -1], [1, -1]]) { const e = 0.35 * p.r * k; g.moveTo(p.x * k - dx * e, p.y * k - dy * e); g.lineTo(p.x * k + dx * e, p.y * k + dy * e); }
    g.stroke();
  }
  for (const isl of map.islets) {
    g.fillStyle = isl.color;
    for (const b of isl.blobs) { g.beginPath(); g.arc(b.x * k, b.y * k, b.r * k, 0, Math.PI * 2); g.fill(); }
  }
  // Ihre Namen haben nur auf der großen Karte Platz
  if (size > 260) {
    g.fillStyle = '#d9ece6'; g.font = `600 ${Math.round(font * 0.8)}px Barlow, sans-serif`; g.textAlign = 'center';
    for (const o of [...map.islets, ...map.reefs]) {
      const half = g.measureText(o.name).width / 2 + 3;
      g.fillText(o.name, Math.max(half, Math.min(size - half, o.x * k)), (o.y + o.reach + 40) * k + font * 0.8);
    }
  }
  for (const isl of map.islands) {
    g.fillStyle = isl.color;
    for (const b of isl.blobs) { g.beginPath(); g.arc(b.x * k, b.y * k, b.r * k, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1;
    g.beginPath(); g.arc(isl.port.x * k, isl.port.y * k, SAFE_RADIUS * k, 0, Math.PI * 2); g.stroke();
  }
  // Namen zuletzt und auf der Seite ohne Hafen, damit sie weder Hafen noch Schiffe davor verdecken
  g.font = `700 ${font}px Barlow, sans-serif`; g.textAlign = 'center'; g.lineJoin = 'round';
  if (size > 110) for (const isl of map.islands) {         // auf der kleinen Handy-Karte wären sie unlesbar
    const below = isl.port.y < isl.y - 100, half = g.measureText(isl.name).width / 2 + 4;
    const y = below ? Math.max(...isl.blobs.map(b => b.y + b.r)) * k + font + 1 : Math.min(...isl.blobs.map(b => b.y - b.r)) * k - 4;
    const x = Math.max(half, Math.min(size - half, isl.x * k)), ty = Math.max(font, Math.min(size - 4, y));
    g.strokeStyle = 'rgba(6,30,38,.85)'; g.lineWidth = font / 4; g.strokeText(isl.name, x, ty);
    g.fillStyle = '#fff3c4'; g.fillText(isl.name, x, ty);
  }
  return base;
}

/** Wracks (kleines Schiff mit gebrochenem Mast) und der eigene Schatz (rotes Kreuz) */
export function drawSites(ctx, k, state, scale = 1) {
  ctx.save();
  ctx.lineCap = 'round';
  for (const s of state.sites ?? []) {
    const x = s.x * k, y = s.y * k, r = 4 * scale;
    const cross = () => { ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke(); };
    if (s.kind === 'schatz') { ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 4.5; cross(); ctx.strokeStyle = '#e0261a'; ctx.lineWidth = 2.5; cross(); continue; }
    ctx.fillStyle = '#ffd873'; ctx.strokeStyle = '#3a2008'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y + 1, r, 0, Math.PI); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#ffd873'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + r * 0.6, y - r * 1.2); ctx.stroke();
  }
  ctx.restore();
}

/** Piratennester (schwarze Flagge) und das eigene Lager an Land (grüne Flagge), je am Landeplatz */
export function drawNests(ctx, k, state, scale = 1) {
  ctx.save();
  for (const n of state.nests ?? []) {
    const x = n.land.x * k, y = n.land.y * k, r = (3.2 + n.level * 0.6) * scale, own = n.kind === 'lager';
    ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 1.2 * scale;
    ctx.beginPath(); ctx.moveTo(x, y + r); ctx.lineTo(x, y - r * 1.6); ctx.stroke();
    ctx.fillStyle = own ? '#7ce0a3' : '#16110d'; ctx.strokeStyle = own ? '#0c3a22' : '#ff8a70'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.rect(x, y - r * 1.6, r * 2, r * 1.4); ctx.fill(); ctx.stroke();
    if (own) continue;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + r, y - r * 0.95, r * 0.38, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/** Ziel der Postfahrt: pulsierender grüner Kreis */
export function drawTarget(ctx, k, p, r = 7) {
  ctx.strokeStyle = '#7ce0a3'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(p.x * k, p.y * k, r + 1.5 * Math.sin(performance.now() / 250), 0, Math.PI * 2); ctx.stroke();
}

/** Kurs des Autopiloten ab `from`. dots: Radius der gewählten Punkte (0 = nur die Linie) */
export function drawRoute(ctx, k, from, path, { dots = 0 } = {}) {
  ctx.save();
  ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = dots ? 2.5 : 1.5; ctx.setLineDash(dots ? [8, 6] : [4, 3]);
  ctx.beginPath(); ctx.moveTo(from.x * k, from.y * k);
  for (const p of path) ctx.lineTo(p.x * k, p.y * k);
  ctx.stroke();
  ctx.setLineDash([]); ctx.fillStyle = '#fff3c4'; ctx.strokeStyle = '#3a2008'; ctx.lineWidth = 1.5;
  if (dots) for (const p of path) if (!p.via) { ctx.beginPath(); ctx.arc(p.x * k, p.y * k, dots, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}

/** Kisten, fremde Schiffe und das eigene. hired: IDs angeheuerter Kapitäne */
export function drawShips(ctx, k, state, scale = 1, hired = null) {
  ctx.fillStyle = '#c98a4a';
  for (const c of state.crates ?? []) ctx.fillRect(c.x * k - 1.5 * scale, c.y * k - 1.5 * scale, 3 * scale, 3 * scale);
  for (const s of state.ships) {
    if (s.ghost || (!s.alive && !s.struck)) continue;
    if (s.id === 'player') continue;
    const mine = s.mine || (s.captain && hired?.has(s.captain));
    ctx.fillStyle = s.struck ? '#ddd' : mine ? '#7ce0a3' : COLORS[s.team] ?? '#fff';
    ctx.beginPath(); ctx.arc(s.x * k, s.y * k, scale * (mine ? 3.2 : s.tier ? 1.5 + s.tier * 0.6 : 2.2), 0, Math.PI * 2); ctx.fill();
  }
  const me = state.ships.find(s => s.id === 'player');
  if (me && !me.ghost) {
    ctx.save(); ctx.translate(me.x * k, me.y * k); ctx.rotate(me.heading); ctx.scale(scale, scale);
    ctx.fillStyle = COLORS.player; ctx.strokeStyle = '#062a33'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
}

/** onOpen: Klick auf die Karte (große Seekarte öffnen) */
export function createMinimap(card, map, { onOpen } = {}) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Seekarte');
  canvas.setAttribute('role', 'img');
  card.append(canvas);
  if (onOpen) {
    const hint = document.createElement('div');
    hint.className = 'map-open';
    hint.textContent = document.body.classList.contains('touch') ? 'Kurs setzen' : 'Kurs setzen (N)';
    card.append(hint);
    card.title = 'Seekarte öffnen und Kurs setzen';
    card.addEventListener('click', onOpen);
  }
  const ctx = canvas.getContext('2d');
  let size = 0, k = 1, base = null, lastDraw = 0, target = null, hired = new Set(), route = null;

  function update(state) {
    const now = performance.now();
    if (now - lastDraw < 150) return;                 // 6-7 Bilder pro Sekunde reichen
    lastDraw = now;
    if (!base || canvas.clientWidth !== size) {
      const dpr = Math.min(2, devicePixelRatio || 1);
      size = canvas.clientWidth || 130;
      canvas.width = canvas.height = Math.round(size * dpr);
      k = size / map.w;
      base = drawSea(map, size, dpr);
    }
    const dpr = canvas.width / size;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawWeather(ctx, k, state);
    drawNests(ctx, k, state);
    drawSites(ctx, k, state);
    if (target) drawTarget(ctx, k, target);
    const me = state.ships.find(s => s.id === 'player');
    if (route && me && !me.ghost) drawRoute(ctx, k, me, route);
    drawShips(ctx, k, state, 1, hired);
  }

  return {
    update,
    /** Angeheuerte Kapitäne (IDs) hervorheben */
    setHired(ids) { hired = new Set(ids); },
    /** Kurs des Autopiloten (Liste von Punkten) oder null */
    setRoute(path) { route = path ?? null; },
    /** Hafen markieren (Insel-ID) oder null */
    setTarget(id) { target = map.islands.find(i => i.id === id)?.port ?? null; },
  };
}
