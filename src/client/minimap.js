// =====================================================================
// SEEKARTE (Minikarte) als HUD-Karte: Inseln, Häfen, Schutzzonen,
// das eigene Schiff und alle Schiffe, die der Server gerade meldet.
// Reines Canvas 2D, liest nur Karte und Sim-State.
// =====================================================================

import { SAFE_RADIUS } from '../world/map.js';
import { cellPos, cellPower, STORM_RINGS, WEATHER_TYPES } from '../world/weather.js';

const COLORS = { haendler: '#f0c75e', piraten: '#ff5a4e', enemy: '#ff9a8f', player: '#8fd3ff' };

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

export function createMinimap(card, map) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Seekarte');
  canvas.setAttribute('role', 'img');
  card.append(canvas);
  const legend = document.createElement('div');
  legend.className = 'lbl';
  legend.innerHTML = '<span style="color:#f0c75e">●</span> Händler <span style="color:#ff5a4e">●</span> Piraten <span style="color:#ff9a8f">●</span> Spieler';
  card.append(legend);
  const wxLegend = document.createElement('div');
  wxLegend.className = 'lbl';
  wxLegend.textContent = 'Sturm I bis III, Flaute';
  wxLegend.hidden = true;
  card.append(wxLegend);
  const hiredLegend = document.createElement('div');
  hiredLegend.className = 'lbl';
  hiredLegend.innerHTML = '<span style="color:#7ce0a3">●</span> Deine Kapitäne';
  hiredLegend.hidden = true;
  card.append(hiredLegend);
  const ctx = canvas.getContext('2d');
  let size = 0, k = 1, base = null, lastDraw = 0, target = null, hired = new Set();

  /** Inseln einmal vorzeichnen, das ändert sich nie */
  function drawBase() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    size = canvas.clientWidth || 130;
    canvas.width = canvas.height = Math.round(size * dpr);
    k = size / map.w;
    base = document.createElement('canvas');
    base.width = base.height = canvas.width;
    const g = base.getContext('2d');
    g.scale(dpr, dpr);
    g.fillStyle = '#0d4a58'; g.fillRect(0, 0, size, size);
    // Gefährlicher Rand kräftig rot, die Mitte mit den kleinen Piraten nur leicht
    const ow = map.outerWaters;
    g.fillStyle = 'rgba(255,90,78,.3)';
    g.beginPath(); g.rect(0, 0, size, size); g.arc(ow.x * k, ow.y * k, ow.r * k, 0, Math.PI * 2, true); g.fill();
    g.fillStyle = 'rgba(255,90,78,.1)';
    g.beginPath(); g.arc(map.pirateWaters.x * k, map.pirateWaters.y * k, map.pirateWaters.r * k, 0, Math.PI * 2); g.fill();
    for (const isl of map.islands) {
      g.fillStyle = isl.color;
      for (const b of isl.blobs) { g.beginPath(); g.arc(b.x * k, b.y * k, b.r * k, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1;
      g.beginPath(); g.arc(isl.port.x * k, isl.port.y * k, SAFE_RADIUS * k, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#fff3c4'; g.font = '700 9px Barlow, sans-serif'; g.textAlign = 'center';
      g.fillText(isl.name, isl.x * k, (isl.y - isl.blobs[0].r - 60) * k);
    }
  }

  function update(state) {
    const now = performance.now();
    if (now - lastDraw < 150) return;                 // 6-7 Bilder pro Sekunde reichen
    lastDraw = now;
    wxLegend.hidden = !state.weather?.cells.length;
    if (!base || canvas.clientWidth !== size) drawBase();
    const dpr = canvas.width / size;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawWeather(ctx, k, state);
    if (target) {                                     // Ziel der Postfahrt: pulsierender grüner Kreis
      ctx.strokeStyle = '#7ce0a3'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(target.x * k, target.y * k, 7 + 1.5 * Math.sin(now / 250), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = '#c98a4a';
    for (const c of state.crates ?? []) ctx.fillRect(c.x * k - 1.5, c.y * k - 1.5, 3, 3);
    for (const s of state.ships) {
      if (s.ghost || (!s.alive && !s.struck)) continue;
      if (s.id === 'player') continue;
      const mine = s.captain && hired.has(s.captain);
      ctx.fillStyle = s.struck ? '#ddd' : mine ? '#7ce0a3' : COLORS[s.team] ?? '#fff';
      ctx.beginPath(); ctx.arc(s.x * k, s.y * k, mine ? 3.2 : s.tier ? 1.5 + s.tier * 0.6 : 2.2, 0, Math.PI * 2); ctx.fill();
    }
    const me = state.ships.find(s => s.id === 'player');
    if (me && !me.ghost) {
      ctx.save(); ctx.translate(me.x * k, me.y * k); ctx.rotate(me.heading);
      ctx.fillStyle = COLORS.player; ctx.strokeStyle = '#062a33'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  return {
    update,
    /** Angeheuerte Kapitäne (IDs) hervorheben */
    setHired(ids) { hired = new Set(ids); hiredLegend.hidden = !hired.size; },
    /** Hafen markieren (Insel-ID) oder null */
    setTarget(id) { target = map.islands.find(i => i.id === id)?.port ?? null; },
  };
}
