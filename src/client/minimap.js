// =====================================================================
// SEEKARTE (Minikarte) als HUD-Karte: Inseln, Häfen, Schutzzonen,
// das eigene Schiff und alle Schiffe, die der Server gerade meldet.
// Reines Canvas 2D, liest nur Karte und Sim-State.
// =====================================================================

import { SAFE_RADIUS, MAP, dangerAt } from '../world/map.js';
import { siteName } from './discovery.js';
import { colorOf, REALMS } from './parties.js';
import { cellPos, cellPower, STORM_RINGS, WEATHER_TYPES } from '../world/weather.js';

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
  // In den rot umrandeten Gewässern lauern die starken Piraten, in den hellen nur kleine
  const ring = p => { g.beginPath(); g.arc(p.x * k, p.y * k, p.r * k, 0, Math.PI * 2); };
  g.fillStyle = 'rgba(255,120,95,.08)';
  for (const p of map.pirateWaters) { ring(p); g.fill(); }
  g.lineWidth = font > 9 ? 2 : 1; g.strokeStyle = 'rgba(255,100,85,.85)'; g.setLineDash([7, 5]);
  g.fillStyle = 'rgba(48,12,22,.5)';
  for (const p of map.dangerWaters) { ring(p); g.fill(); g.stroke(); }
  g.setLineDash([]);
  // Riffe: helles Flachwasser mit kleinen Kreuzen
  for (const r of map.reefs) {
    g.fillStyle = 'rgba(120,214,200,.45)';
    for (const p of r.patches) { g.beginPath(); g.arc(p.x * k, p.y * k, p.r * k, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = '#eafff6'; g.lineWidth = 1; g.beginPath();
    for (const p of r.patches) for (const [dx, dy] of [[-1, -1], [1, -1]]) { const e = 0.35 * p.r * k; g.moveTo(p.x * k - dx * e, p.y * k - dy * e); g.lineTo(p.x * k + dx * e, p.y * k + dy * e); }
    g.stroke();
  }
  for (const l of map.land) {
    g.fillStyle = l.color;
    for (const b of l.blobs) { g.beginPath(); g.arc(b.x * k, b.y * k, b.r * k, 0, Math.PI * 2); g.fill(); }
  }
  // Häfen: Schutzzone und Punkt in der Farbe des Reichs
  const dot = font > 9 ? 4 : 2.2;
  for (const { port, realm } of map.islands) {
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1;
    g.beginPath(); g.arc(port.x * k, port.y * k, SAFE_RADIUS * k, 0, Math.PI * 2); g.stroke();
    g.fillStyle = REALMS[realm]?.color ?? '#7fd0e8'; g.strokeStyle = '#062a33'; g.lineWidth = dot / 3;
    g.beginPath(); g.arc(port.x * k, port.y * k, dot, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  if (size <= 220) return base;                                       // auf der kleinen Karte wären Namen unlesbar
  // Belegte Rechtecke [x0, y0, x1, y1]: Häfen und Namen dürfen einander nicht verdecken
  const taken = map.islands.map(({ port: p }) => [p.x * k - dot, p.y * k - dot, p.x * k + dot, p.y * k + dot]);
  /** Ersten freien Platz aus der Liste [[x, y]] nehmen (Mitte, Grundlinie). must: notfalls auch überlappend */
  function label(name, px, spots, must) {
    const half = g.measureText(name).width / 2 + 3;
    const boxes = spots.map(([x, y]) => { const cx = Math.max(half, Math.min(size - half, x)), cy = Math.max(px, Math.min(size - 4, y)); return [cx - half, cy - px * 0.8, cx + half, cy + px * 0.25, cx, cy]; });
    const free = boxes.find(b => !taken.some(t => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) ?? (must ? boxes[0] : null);
    if (!free) return;
    taken.push(free);
    if (must) g.strokeText(name, free[4], free[5]);
    g.fillText(name, free[4], free[5]);
  }
  g.textAlign = 'center'; g.lineJoin = 'round';
  // Häfen am liebsten landeinwärts, damit der Name weder die Einfahrt noch Schiffe davor verdeckt
  g.font = `700 ${font}px Barlow, sans-serif`; g.fillStyle = '#fff3c4'; g.strokeStyle = 'rgba(6,30,38,.85)'; g.lineWidth = font / 4;
  for (const { name, port } of map.islands) {
    const half = g.measureText(name).width / 2 + 4, dx = -Math.sin(port.heading), dy = Math.cos(port.heading), x = port.x * k, y = port.y * k + font * 0.35;
    const side = half + dot + 2, tall = font * 0.6 + dot + 3;
    label(name, font, [[x + dx * side, y + dy * tall], [x, y + Math.sign(dy) * tall * 1.2], [x - side, y], [x + side, y], [x, y - Math.sign(dy) * tall * 1.2]], true);
  }
  // Inseln ohne Hafen und Riffe nur, wo Platz ist: darunter, darüber oder daneben
  const small = Math.round(font * 0.8);
  if (size > 300) {
    g.font = `600 ${small}px Barlow, sans-serif`; g.fillStyle = '#d9ece6';
    for (const o of [...map.land.filter(l => !l.ports.length), ...map.reefs]) {
      const list = o.blobs ?? o.patches, half = g.measureText(o.name).width / 2 + 4, x = o.x * k, y = o.y * k + small * 0.35;
      const edge = (axis, sign) => sign * Math.max(...list.map(c => sign * c[axis] + c.r)) * k;
      label(o.name, small, [[x, edge('y', 1) + small], [x, edge('y', -1) - 4], [edge('x', 1) + half, y], [edge('x', -1) - half, y]], false);
    }
  }
  base.taken = taken;                                                 // Namen, die später dazukommen, weichen diesen aus
  return base;
}

/** Zeichen für entdeckte Orte, um den Nullpunkt, r: halbe Größe */
const PLACE_SIGNS = {
  bucht(c, r) { c.arc(0, 0, r, 0.35 * Math.PI, 1.65 * Math.PI); c.moveTo(r * 0.45, 0); c.arc(0, 0, r * 0.45, 0, Math.PI * 2); },
  leuchtturm(c, r) { c.moveTo(-r * 0.55, r); c.lineTo(-r * 0.3, -r * 0.6); c.lineTo(r * 0.3, -r * 0.6); c.lineTo(r * 0.55, r); c.closePath(); for (const s of [-1, 1]) { c.moveTo(s * r * 0.6, -r * 0.9); c.lineTo(s * r * 1.4, -r * 1.3); } },
  geist(c, r) { c.moveTo(-r, r * 0.3); c.lineTo(-r * 0.6, r); c.lineTo(r * 0.6, r); c.lineTo(r, r * 0.3); c.closePath(); c.moveTo(0, r * 0.3); c.lineTo(0, -r); c.lineTo(r * 0.75, -r * 0.1); c.lineTo(0, -r * 0.1); },
};

/** Wracks (kleines Schiff mit gebrochenem Mast), der eigene Schatz (rotes Kreuz) und entdeckte Orte. taken: belegte Rechtecke der Karte, dann stehen auch die Namen der Orte da */
export function drawSites(ctx, k, state, scale = 1, taken = null) {
  ctx.save();
  ctx.lineCap = 'round';
  const boxes = [...(taken ?? [])];
  for (const s of state.sites ?? []) {
    const x = s.x * k, y = s.y * k, r = 4 * scale;
    const cross = () => { ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke(); };
    if (s.kind === 'schatz') { ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 4.5; cross(); ctx.strokeStyle = '#e0261a'; ctx.lineWidth = 2.5; cross(); continue; }
    if (PLACE_SIGNS[s.kind]) {
      ctx.save(); ctx.translate(x, y);
      ctx.globalAlpha = s.away || s.wait ? 0.6 : 1;                    // gerade nichts zu holen
      const sign = () => { ctx.beginPath(); PLACE_SIGNS[s.kind](ctx, r * 1.1); ctx.stroke(); };
      ctx.lineJoin = 'round'; ctx.strokeStyle = '#1b2a3a'; ctx.lineWidth = 2.6 * scale; sign(); ctx.strokeStyle = '#d8c2ff'; ctx.lineWidth = 1.2 * scale; sign();
      ctx.globalAlpha = 1;
      ctx.restore();
      if (taken) {
        // Unter, über oder neben dem Zeichen, wo kein anderer Name steht
        const name = siteName(s), max = MAP.w * k;
        ctx.font = '700 12px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        const half = ctx.measureText(name).width / 2 + 3, side = r * 1.6 + half;
        const spots = [[0, r * 1.2 + 14], [0, -r * 1.6 - 4], [side, 4], [-side, 4], [0, r * 1.2 + 28], [0, -r * 1.6 - 18]].map(([dx, dy]) => {
          const cx = Math.max(half, Math.min(max - half, x + dx)), cy = Math.max(12, Math.min(max - 4, y + dy));
          return [cx - half, cy - 10, cx + half, cy + 3, cx, cy];
        });
        const spot = spots.find(b => !boxes.some(t => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) ?? spots[0];
        boxes.push(spot);
        ctx.strokeStyle = 'rgba(6,30,38,.85)'; ctx.lineWidth = 3; ctx.fillStyle = '#e6d8ff';
        ctx.strokeText(name, spot[4], spot[5]); ctx.fillText(name, spot[4], spot[5]);
      }
      continue;
    }
    ctx.fillStyle = '#ffd873'; ctx.strokeStyle = '#3a2008'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y + 1, r, 0, Math.PI); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#ffd873'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + r * 0.6, y - r * 1.2); ctx.stroke();
  }
  ctx.restore();
}

/** Eroberte Piratenfestung: Das Gewässer davor ist grün statt rot, am Landeplatz weht keine schwarze Flagge */
export function drawFort(ctx, k, state, scale = 1) {
  if (!state.fort) return;
  const { landing } = MAP.fort, w = dangerAt(MAP, landing), x = landing.x * k, y = landing.y * k, r = 3.4 * scale, color = state.fort.calm ? '#7ce0a3' : '#ffb35c';
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color;
  if (state.fort.calm) { ctx.globalAlpha = 0.16; ctx.beginPath(); ctx.arc(w.x * k, w.y * k, w.r * k, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = 1.4 * scale; ctx.stroke(); }
  ctx.strokeStyle = '#1b2a3a'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x - r, y + r);
  for (const [a, b] of [[-1, -1], [-0.4, -1], [-0.4, -0.4], [0.4, -0.4], [0.4, -1], [1, -1], [1, 1]]) ctx.lineTo(x + a * r, y + b * r);
  ctx.closePath(); ctx.fill(); ctx.stroke();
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
    ctx.fillStyle = s.struck ? '#93a3ab' : colorOf(mine ? 'player' : s.team);
    ctx.beginPath(); ctx.arc(s.x * k, s.y * k, scale * (mine || s.kind === 'navy' ? 3.2 : s.tier ? 1.5 + s.tier * 0.6 : 2.2), 0, Math.PI * 2); ctx.fill();
  }
  const me = state.ships.find(s => s.id === 'player');
  if (me && !me.ghost) {
    ctx.save(); ctx.translate(me.x * k, me.y * k); ctx.rotate(me.heading); ctx.scale(scale, scale);
    ctx.fillStyle = colorOf('player'); ctx.strokeStyle = '#062a33'; ctx.lineWidth = 1;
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
    drawFort(ctx, k, state);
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
