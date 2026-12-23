// =====================================================================
// HAFENSTÄDTE: Häuser, Kirche, Festung, Lagerhäuser, Stege, Kräne, Boote.
// Eine Stadt ist EINE Geometrie mit einem Texturatlas, also ein einziger
// Zeichenaufruf. Jeder Hafen bekommt Bauten, die zu seinem Handwerk passen (BUILDINGS).
// Örtliche Koordinaten: x entlang der Küste, z zum Wasser hin (Land = -z).
// =====================================================================

import * as THREE from 'three';
import { Builder, paint, grain, seeded, hash } from './common.js';
import { QUAY } from './coast.js';

// ---- Texturatlas: 4 x 4 Felder zu je 128 Pixeln --------------------------------
const NAMES = ['plaster', 'tiles', 'stone', 'planks', 'window', 'door', 'thatch', 'shingle', 'arch', 'crate', 'plain', 'cobble', 'rosette', 'logs', 'net', 'barrel'];
const cells = Object.fromEntries(NAMES.map((n, i) => {
  const x = i % 4, y = Math.floor(i / 4), e = 0.008;
  return [n, [x / 4 + e, 1 - (y + 1) / 4 + e, (x + 1) / 4 - e, 1 - y / 4 - e]];
}));
let atlas = null;
function townAtlas() {
  if (atlas) return atlas;
  atlas = paint(512, 512, g => {
    const r = seeded(8), S = 128;
    const cell = (name, fn) => {
      const i = NAMES.indexOf(name);
      g.save(); g.beginPath(); g.rect(i % 4 * S, Math.floor(i / 4) * S, S, S); g.clip(); g.translate(i % 4 * S, Math.floor(i / 4) * S); fn(); g.restore();
    };
    const fill = c => { g.fillStyle = c; g.fillRect(0, 0, S, S); };
    const v = (base, spread) => { const l = base + (r() - 0.5) * spread; return `rgb(${l | 0},${l * 0.98 | 0},${l * 0.95 | 0})`; };
    cell('plaster', () => {
      fill('#f3eee4'); grain(g, 0, 0, S, S, r, 700, 0.08);
      const gr = g.createLinearGradient(0, 60, 0, S); gr.addColorStop(0, 'rgba(90,70,40,0)'); gr.addColorStop(1, 'rgba(90,70,40,.38)');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
    });
    const rows = (h, w, base, spread, round) => {
      fill('#5a5550');
      for (let y = 0, j = 0; y < S; y += h, j++) for (let x = -(j % 2) * w / 2; x < S; x += w) {
        g.fillStyle = v(base, spread);
        if (round) { g.beginPath(); g.roundRect(x + 0.6, y - h * 0.3, w - 1.2, h * 1.22, [0, 0, w / 2, w / 2]); g.fill(); } else g.fillRect(x + 0.8, y + 0.8, w - 1.6, h - 1.6);
        g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(x, y + h - 2.5, w, 2);
      }
      grain(g, 0, 0, S, S, r, 400, 0.12);
    };
    cell('tiles', () => rows(10.67, 8, 214, 75, true));
    cell('stone', () => rows(16, 26, 205, 60));
    cell('shingle', () => rows(9.14, 11, 200, 80));
    cell('cobble', () => rows(12, 14, 200, 60));
    cell('planks', () => {
      for (let i = 0; i < 8; i++) { g.fillStyle = v(205, 60); g.fillRect(i * 16, 0, 15, S); g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(i * 16 + 15, 0, 1, S); }
      for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(40,20,0,${r() * 0.2})`; g.fillRect(r() * S, r() * S, 1, 10 + r() * 40); }
    });
    cell('logs', () => {
      fill('#3a2a1a');
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        const x = i * 32 + 16, y = j * 32 + 16;
        g.fillStyle = '#e2c596'; g.beginPath(); g.arc(x, y, 15, 0, 7); g.fill();
        g.strokeStyle = '#8d6a3c'; g.lineWidth = 2; for (const q of [5, 10, 14.5]) { g.beginPath(); g.arc(x, y, q, 0, 7); g.stroke(); }
      }
    });
    cell('thatch', () => { fill('#d8c79a'); for (let i = 0; i < 900; i++) { g.fillStyle = v(150 + r() * 80, 30); g.fillRect(r() * S, r() * S, 1.5, 14); } for (let y = 20; y < S; y += 26) { g.fillStyle = 'rgba(60,40,10,.35)'; g.fillRect(0, y, S, 3); } });
    const shutters = arch => {
      fill('#f3eee4'); g.fillStyle = '#c9bda6'; g.fillRect(28, 8, 72, 112);
      g.fillStyle = '#20303a'; g.beginPath(); if (arch) g.roundRect(36, 14, 56, 100, [28, 28, 0, 0]); else g.rect(36, 16, 56, 96); g.fill();
      g.strokeStyle = '#efe7d6'; g.lineWidth = 5; g.beginPath(); g.moveTo(64, 16); g.lineTo(64, 112); g.moveTo(36, 64); g.lineTo(92, 64); g.stroke();
      g.fillStyle = 'rgba(180,220,235,.35)'; g.fillRect(40, 20, 20, 40);
      if (!arch) for (const x of [2, 98]) { g.fillStyle = '#4f7d74'; g.fillRect(x, 12, 28, 104); g.fillStyle = 'rgba(0,0,0,.3)'; for (let y = 16; y < 112; y += 7) g.fillRect(x + 3, y, 22, 2); }
    };
    cell('window', () => shutters(false));
    cell('arch', () => shutters(true));
    cell('door', () => { fill('#cbbfa6'); g.fillStyle = '#5b3c22'; g.beginPath(); g.roundRect(18, 8, 92, 120, [40, 40, 0, 0]); g.fill(); g.fillStyle = 'rgba(0,0,0,.45)'; for (const x of [40, 63, 86]) g.fillRect(x, 10, 3, 118); g.fillStyle = '#d8b45a'; g.fillRect(70, 70, 6, 6); });
    cell('crate', () => { fill('#c79a5e'); g.fillStyle = 'rgba(50,25,0,.4)'; for (let y = 25; y < S; y += 25) g.fillRect(0, y, S, 2); g.strokeStyle = '#8a6233'; g.lineWidth = 14; g.strokeRect(7, 7, 114, 114); g.beginPath(); g.moveTo(10, 10); g.lineTo(118, 118); g.stroke(); });
    cell('barrel', () => { fill('#a9743c'); g.fillStyle = 'rgba(40,20,0,.4)'; for (let x = 0; x < S; x += 16) g.fillRect(x, 0, 2, S); g.fillStyle = '#3d3a36'; for (const y of [12, 46, 74, 108]) g.fillRect(0, y, S, 8); });
    cell('plain', () => { fill('#ffffff'); grain(g, 0, 0, S, S, r, 300, 0.06); });
    cell('rosette', () => { fill('#f3eee4'); g.fillStyle = '#c9bda6'; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.fill(); g.fillStyle = '#28414c'; for (let i = 0; i < 8; i++) { g.beginPath(); g.ellipse(64 + Math.cos(i * 0.785) * 28, 64 + Math.sin(i * 0.785) * 28, 17, 9, i * 0.785, 0, 7); g.fill(); } });
    cell('net', () => { fill('#6f6650'); g.strokeStyle = '#cbbf9b'; g.lineWidth = 2; for (let i = -S; i < S * 2; i += 9) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + S, S); g.moveTo(i, S); g.lineTo(i + S, 0); g.stroke(); } });
  });
  return atlas;
}
let mat = null;
export const townMaterial = () => (mat ??= new THREE.MeshLambertMaterial({ map: townAtlas(), vertexColors: true }));

const WALLS = ['#f4e6c8', '#efd3a4', '#f6efe0', '#e3b98a', '#dfa98c', '#c9d3c4', '#f1dfae'];
const ROOFS = ['#a5644a', '#96573f', '#b27556', '#87503d', '#a87a5c', '#8f6a55'];
const WOOD = '#8a6440', DARKWOOD = '#5a3f28';

/** Haus mit Satteldach. w = Breite (x), d = Tiefe (z), h = Wandhöhe. y0 = Boden */
function house(b, rnd, { w, d, h, floors = 1, wall, roof, roofCell = 'tiles', wallCell = 'plaster', chimney = true, windows = 'window', y0 = 0, pitch = 0.62, front = true }) {
  const x = w / 2, z = d / 2, top = y0 + h, ridge = top + z * pitch * 1.25, o = 1.1;
  b.box(0, y0 - 5, 0, w + 0.6, 5.7, d + 0.6, 'stone', '#b5aa96');                                      // Sockel, reicht in den Boden
  b.quad([-x, y0, z], [x, y0, z], [x, top, z], [-x, top, z], wallCell, wall).quad([x, y0, -z], [-x, y0, -z], [-x, top, -z], [x, top, -z], wallCell, wall);
  b.quad([x, y0, z], [x, y0, -z], [x, top, -z], [x, top, z], wallCell, wall).quad([-x, y0, -z], [-x, y0, z], [-x, top, z], [-x, top, -z], wallCell, wall);
  b.tri([x, top, z], [x, top, -z], [x, ridge, 0], wallCell, wall).tri([-x, top, -z], [-x, top, z], [-x, ridge, 0], wallCell, wall);
  // Dach mit Überstand und Dicke
  const ey = top - o * (ridge - top) / z, X = x + o, Z = z + o, th = 0.5;
  b.quad([-X, ey + th, Z], [X, ey + th, Z], [X, ridge + th, 0], [-X, ridge + th, 0], roofCell, roof).quad([X, ey + th, -Z], [-X, ey + th, -Z], [-X, ridge + th, 0], [X, ridge + th, 0], roofCell, roof);
  b.quad([-X, ey, Z], [X, ey, Z], [X, ey + th, Z], [-X, ey + th, Z], 'plain', DARKWOOD).quad([X, ey, -Z], [-X, ey, -Z], [-X, ey + th, -Z], [X, ey + th, -Z], 'plain', DARKWOOD);
  for (const s of [1, -1]) {
    const q = [[s * X, ey, s * Z], [s * X, ridge, 0], [s * X, ridge + th, 0], [s * X, ey + th, s * Z]], q2 = [[s * X, ridge, 0], [s * X, ey, -s * Z], [s * X, ey + th, -s * Z], [s * X, ridge + th, 0]];
    b.quad(q[0], q[1], q[2], q[3], 'plain', DARKWOOD).quad(q2[0], q2[1], q2[2], q2[3], 'plain', DARKWOOD);
  }
  b.box(0, ridge + th - 0.2, 0, X * 2, 0.6, 0.9, 'plain', '#6e4433');
  // Fenster und Tür, leicht vor der Wand
  const fh = h / floors, wh = Math.min(3.4, fh * 0.55), ww = wh * 0.8, e = 0.09;
  const face = (len, put, door) => {
    const n = Math.max(1, Math.floor(len / 4.4));
    for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) {
      const c = (i + 0.5) / n * len - len / 2, y = y0 + f * fh + fh * 0.32;
      if (door && f === 0 && i === n >> 1) put(c, y0, 2.6, Math.min(4.4, fh * 0.78), 'door'); else if (rnd() < 0.93) put(c, y, ww, wh, windows);
    }
  };
  if (windows) {
    face(w - 1, (c, y, a, t, n) => b.quad([c - a / 2, y, z + e], [c + a / 2, y, z + e], [c + a / 2, y + t, z + e], [c - a / 2, y + t, z + e], n), front);
    face(w - 1, (c, y, a, t, n) => b.quad([c + a / 2, y, -z - e], [c - a / 2, y, -z - e], [c - a / 2, y + t, -z - e], [c + a / 2, y + t, -z - e], n), false);
    face(d - 1, (c, y, a, t, n) => b.quad([x + e, y, c + a / 2], [x + e, y, c - a / 2], [x + e, y + t, c - a / 2], [x + e, y + t, c + a / 2], n), false);
    face(d - 1, (c, y, a, t, n) => b.quad([-x - e, y, c - a / 2], [-x - e, y, c + a / 2], [-x - e, y + t, c + a / 2], [-x - e, y + t, c - a / 2], n), false);
  }
  if (chimney) { b.box(w * 0.28, ridge - 2.6, -d * 0.12, 1.7, 4.6, 1.7, 'stone', '#c79a80'); b.box(w * 0.28, ridge + 2, -d * 0.12, 2.1, 0.5, 2.1, 'plain', '#6a5a4c'); }
  return ridge;
}

const barrel = (b, x, y, z) => b.tube([x, y, z], [x, y + 2.2, z], 0.85, 0.85, 7, 'barrel', '#ffffff', true);
function goods(b, rnd, x, z, y, n) {
  for (let i = 0; i < n; i++) {
    const gx = x + (rnd() - 0.5) * 9, gz = z + (rnd() - 0.5) * 6;
    if (rnd() < 0.5) barrel(b, gx, y, gz);
    else { const s = 1.6 + rnd() * 1.2; b.box(gx, y, gz, s, s, s, 'crate'); if (rnd() < 0.4) b.box(gx + 0.2, y + s, gz, s * 0.7, s * 0.7, s * 0.7, 'crate', '#e8d8bb'); }
  }
}
/** Steg auf Pfählen vom Kai (z0) hinaus bis z1 */
function pier(b, rnd, x, z0, z1, w) {
  const y = 3.1;
  for (let z = z0; z < z1; z += 9) {
    const l = Math.min(9, z1 - z);
    b.quad([x - w / 2, y, z + l], [x + w / 2, y, z + l], [x + w / 2, y, z], [x - w / 2, y, z], 'planks', rnd() < 0.5 ? '#b08a5e' : '#a37e54');
    for (const s of [-1, 1]) b.tube([x + s * w * 0.46, -6, z + l * 0.5], [x + s * w * 0.46, y + 1.3, z + l * 0.5], 0.5, 0.45, 6, 'plain', DARKWOOD, true);
  }
  const m = (z0 + z1) / 2, l = z1 - z0;
  b.box(x - w / 2, y - 1, m, 0.5, 1, l, 'plain', DARKWOOD); b.box(x + w / 2, y - 1, m, 0.5, 1, l, 'plain', DARKWOOD); b.box(x, y - 1, z1, w, 1, 0.5, 'plain', DARKWOOD);
}
/** Ladekran mit Ausleger übers Wasser */
function crane(b, x, z, y) {
  b.box(x, y, z, 3.4, 1, 3.4, 'planks', WOOD);
  b.tube([x, y, z], [x, y + 13, z], 0.55, 0.4, 6, 'plain', DARKWOOD, true);
  b.tube([x, y + 5, z], [x, y + 15, z + 9], 0.4, 0.3, 6, 'plain', WOOD, true);
  b.tube([x, y + 12.5, z], [x, y + 14.6, z + 8.6], 0.09, 0.09, 4, 'plain', '#2b2016');
  b.tube([x, y + 14.8, z + 8.8], [x, y + 6, z + 8.8], 0.09, 0.09, 4, 'plain', '#2b2016');
  b.box(x, y + 3.6, z + 8.8, 2.4, 2.4, 2.4, 'crate');
}
function rowboat(b, x, z, rot, base, rotBase) {
  const c = Math.cos(rotBase), s = Math.sin(rotBase);
  b.at(base.x + x * c + z * s, 0.4, base.y - x * s + z * c, rotBase + rot);
  const w = 1.9, l = 5.4, col = '#8d5f38', pts = [[-w * 0.8, -l], [-w, 0], [-w * 0.7, l * 0.6], [0, l], [w * 0.7, l * 0.6], [w, 0], [w * 0.8, -l]];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    b.quad([p[0] * 0.75, -0.8, p[1] * 0.9], [q[0] * 0.75, -0.8, q[1] * 0.9], [q[0], 1.3, q[1]], [p[0], 1.3, p[1]], 'planks', col);
    b.quad([q[0] * 0.75, -0.1, q[1] * 0.9], [p[0] * 0.75, -0.1, p[1] * 0.9], [p[0], 1.3, p[1]], [q[0], 1.3, q[1]], 'planks', '#6b4628');
  });
  b.tri3(pts.map(p => [p[0] * 0.8, 0.15, p[1] * 0.92]).reverse(), pts.map(() => [0.9, 0.3]), '#6b4628');
  for (const k of [-2.6, 0.6]) b.box(0, 0.7, k, w * 1.7, 0.25, 0.9, 'planks', '#a37e54');
}

/** Festung: Mauern mit Zinnen, runde Ecktürme, Kanonen, Bergfried */
function fort(b, x, z, R, y) {
  const c = '#cdbf9f', H = 11, pts = [[-R, R * 0.8], [R, R * 0.8], [R, -R * 0.8], [-R, -R * 0.8]].map(([a, d]) => [x + a, z + d]);
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % 4], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz), n = [-dz / l, dx / l].map(v => -v);
    const i0 = p, i1 = q, k = 3.4, out = [n[0], n[1]];
    const seg = Math.ceil(l / 12);
    for (let s = 0; s < seg; s++) {
      const a = [i0[0] + dx * s / seg, i0[1] + dz * s / seg], e = [i0[0] + dx * (s + 1) / seg, i0[1] + dz * (s + 1) / seg];
      b.quad([a[0] + out[0], y - 6, a[1] + out[1]], [e[0] + out[0], y - 6, e[1] + out[1]], [e[0], y + H, e[1]], [a[0], y + H, a[1]], 'stone', c);
      b.quad([a[0], y + H, a[1]], [e[0], y + H, e[1]], [e[0] - n[0] * k, y + H, e[1] - n[1] * k], [a[0] - n[0] * k, y + H, a[1] - n[1] * k], 'cobble', '#b9ab8c');
      b.quad([e[0] - n[0] * k, y - 2, e[1] - n[1] * k], [a[0] - n[0] * k, y - 2, a[1] - n[1] * k], [a[0] - n[0] * k, y + H, a[1] - n[1] * k], [e[0] - n[0] * k, y + H, e[1] - n[1] * k], 'stone', '#a89a7d');
    }
    for (let s = 2; s < l - 1; s += 4.2) b.box(i0[0] + dx * s / l - n[0] * 0.6, y + H, i0[1] + dz * s / l - n[1] * 0.6, 2.2, 1.8, 2.2, 'stone', c);
    if (i === 0) for (let s = 7; s < l - 5; s += 8.4) {                          // Geschütze zur See
      const gx = i0[0] + dx * s / l, gz = i0[1] + dz * s / l;
      b.tube([gx, y + H + 1.1, gz - 2.6], [gx, y + H + 1.5, gz + 2.4], 0.6, 0.42, 7, 'plain', '#23211f', true); b.box(gx, y + H, gz - 1.6, 1.5, 0.9, 2.4, 'planks', DARKWOOD);
    }
    b.tube([p[0], y - 6, p[1]], [p[0], y + H + 3, p[1]], 5.6, 4.8, 12, 'stone', c, true);
    for (let a = 0; a < 6; a++) b.box(p[0] + Math.cos(a * 1.047) * 4.2, y + H + 3, p[1] + Math.sin(a * 1.047) * 4.2, 1.6, 1.6, 1.6, 'stone', c);
  });
  b.quad([x - R, y + 0.4, z + R * 0.8], [x + R, y + 0.4, z + R * 0.8], [x + R, y + 0.4, z - R * 0.8], [x - R, y + 0.4, z - R * 0.8], 'cobble', '#c2b38f');
  b.box(x - R * 0.3, y, z - R * 0.3, 11, 17, 10, 'stone', '#d8caa8', 'cobble', '#b9ab8c');
  for (const s of [-3, 3]) b.quad([x - R * 0.3 + s - 1.2, y + 10, z - R * 0.3 + 5.1], [x - R * 0.3 + s + 1.2, y + 10, z - R * 0.3 + 5.1], [x - R * 0.3 + s + 1.2, y + 13.5, z - R * 0.3 + 5.1], [x - R * 0.3 + s - 1.2, y + 13.5, z - R * 0.3 + 5.1], 'arch', '#e9ddc0');
}

/** Kirche mit Glockenturm */
function church(b, rnd, y) {
  const wall = '#fbf4e4';
  house(b, rnd, { w: 13, d: 26, h: 10, wall, roof: '#96573f', chimney: false, windows: null, y0: y, pitch: 0.001 });
  // Langhaus mit First in Längsrichtung
  const X = 7.4, Z = 14, e = y + 10, t = y + 17;
  b.quad([X, e - 0.6, Z], [X, e - 0.6, -Z], [0, t, -Z], [0, t, Z], 'tiles', '#a5644a').quad([-X, e - 0.6, -Z], [-X, e - 0.6, Z], [0, t, Z], [0, t, -Z], 'tiles', '#a5644a');
  b.tri([-6.5, e, 13], [6.5, e, 13], [0, t - 0.6, 13], 'plaster', wall).tri([6.5, e, -13], [-6.5, e, -13], [0, t - 0.6, -13], 'plaster', wall);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
    const c = -8 + i * 5.4, q = [[s * 6.6, y + 3, c + s * 1.3], [s * 6.6, y + 3, c - s * 1.3], [s * 6.6, y + 8, c - s * 1.3], [s * 6.6, y + 8, c + s * 1.3]];
    b.quad(...q, 'arch', wall);
  }
  b.box(0, y - 4, 15, 7.4, 28, 7.4, 'plaster', wall);
  b.box(0, y + 15, 15, 8.2, 0.8, 8.2, 'plain', '#d9cba9'); b.box(0, y + 24, 15, 8.4, 1, 8.4, 'plain', '#d9cba9');
  b.quad([-2, y, 18.8], [2, y, 18.8], [2, y + 6, 18.8], [-2, y + 6, 18.8], 'door').quad([-2.2, y + 9, 18.8], [2.2, y + 9, 18.8], [2.2, y + 13.4, 18.8], [-2.2, y + 13.4, 18.8], 'rosette', wall);
  for (const [n, a] of [[[0, 1], 0], [[1, 0], 1], [[-1, 0], 1]]) {
    const o = 3.8, q = a ? [[n[0] * o, 1.4], [n[0] * o, -1.4]] : [[-1.4, o], [1.4, o]];
    if (n[0] < 0) q.reverse();
    b.quad([q[0][0], y + 17, 15 + q[0][1]], [q[1][0], y + 17, 15 + q[1][1]], [q[1][0], y + 22.6, 15 + q[1][1]], [q[0][0], y + 22.6, 15 + q[0][1]], 'arch', wall);
  }
  const p = [[-4.2, 19.2], [4.2, 19.2], [4.2, 10.8], [-4.2, 10.8]];
  p.forEach((a, i) => { const c = p[(i + 1) % 4]; b.tri([a[0], y + 25, a[1]], [c[0], y + 25, c[1]], [0, y + 36, 15], 'tiles', '#a5644a'); });
  b.box(0, y + 35.5, 15, 0.35, 4, 0.35, 'plain', '#3a3027'); b.box(0, y + 37.8, 15, 2, 0.35, 0.35, 'plain', '#3a3027');
}

/** Große Bauten je Hafen, passend zu seinem Handwerk */
const BUILDINGS = {
  port_royal: ['festung', 'palast'], rabennest: ['festung', 'palast'], windrose: ['palast', 'speicher'], ankerwacht: ['festung', 'holzplatz'],
  eichenholm: ['holzplatz', 'saegewerk', 'helling', 'muehle'], schmugglerbucht: ['saegewerk', 'helling', 'netze'], eisenfels: ['huetten'],
  kornfelde: ['speicher', 'muehle'], zuckerbucht: ['herrenhaus', 'muehle'], goldblatt: ['herrenhaus', 'speicher'], fischerhuk: ['netze'],
};

/**
 * Stadt eines Hafens bauen. Rückgabe: { mesh, spin, smoke, lamps, flags, moor }
 * spin = Windmühlenflügel, smoke = Schornsteine (Weltpunkte), moor = Liegeplätze
 */
export function buildTown(shape, town, q) {
  const { isl } = town, rnd = seeded(hash(isl.id) + 3), b = new Builder(cells), rot = town.rot;
  const smoke = [], lamps = [], flags = [], moor = [], taken = [];
  const G = v => 4 + 0.012 * Math.max(0, v);
  const put = (u, v, turn = 0) => { const p = town.toWorld(u, v); b.at(p.x, 0, p.y, rot + turn); return p; };
  const world = (u, v, h) => { const p = town.toWorld(u, v); return new THREE.Vector3(p.x, h, p.y); };
  const block = (u, v, w, d) => taken.push([u, v, w, d]);
  const free = (u, v, r) => !taken.some(t => Math.abs(u - t[0]) < t[2] + r && Math.abs(v - t[1]) < t[3] + r);
  /** Wie weit landeinwärts muss man bei u gehen, bis der Boden mindestens t vom Ufer weg ist? */
  const inland = (u, t) => { for (let v = 0; v < 160; v += 4) { const p = town.toWorld(u, v); if (shape.coast(p.x, p.y) < -t) return v; } return 160; };
  const o = town.toWorld(0, 0), big = isl.capital || isl.id === 'windrose', build = BUILDINGS[isl.id] ?? [];

  // Kai mit Pollern, Stege, Kräne, Waren
  b.at(o.x, 0, o.y, rot);
  for (let x = -QUAY; x < QUAY; x += 23) { b.box(x + 11.5, -6, -4, 23, 10.4, 11, 'stone', '#c4b696', 'cobble', '#d3c4a0'); }
  for (let x = -QUAY + 6; x < QUAY; x += 14) b.tube([x, 4.4, 0.4], [x, 5.8, 0.4], 0.5, 0.65, 6, 'plain', '#2c2723', true);
  pier(b, rnd, 0, 0, 66, 10); pier(b, rnd, -58, 0, 44, 7); pier(b, rnd, 58, 0, 44, 7);
  crane(b, -22, -1, 4.4); crane(b, 34, -1, 4.4);
  goods(b, rnd, -14, -5, 4.4, 9); goods(b, rnd, 26, -5, 4.4, 8); goods(b, rnd, 0, 50, 3.2, 5); goods(b, rnd, -72, -4, 4.4, 6); goods(b, rnd, 76, -5, 4.4, 5);
  for (const [x, z] of [[-4, 64], [4, 64], [-58, 43], [58, 43]]) {               // Laternen
    b.tube([x, 3, z], [x, 8, z], 0.2, 0.16, 5, 'plain', '#2c2723'); b.box(x, 8, z, 0.9, 1.2, 0.9, 'plain', '#ffe9a6');
  }
  moor.push({ u: -58 - 11, v: -26, turn: 0 }, { u: 58 + 11, v: -24, turn: Math.PI });
  for (const [x, z, r] of [[8, 22, 0.1], [-9, 34, 3.0], [9, 44, 0.3], [-48, 18, 0.2], [48, 30, 3.3], [22, 12, 1.4]]) rowboat(b, x, z, r, o, rot);

  // Marktplatz mit Kirche, Brunnen und Ständen
  block(0, 78, 26, 52);
  put(0, 112); church(b, rnd, G(112));
  put(0, 66); b.tube([0, 3, 0], [0, 6.4, 0], 3, 3, 10, 'stone', '#d8caa8', true); b.box(0, 6.4, 0, 1, 4, 1, 'stone', '#d8caa8');
  for (let i = 0; i < 6; i++) {
    const u = (i % 3 - 1) * 14 + (rnd() - 0.5) * 3, v = 40 + Math.floor(i / 3) * 12, c = ['#c24a3a', '#e8dcc0', '#3f7a86', '#d9a63c'][Math.floor(rnd() * 4)];
    put(u, v, (rnd() - 0.5) * 0.4);
    for (const [x, z] of [[-2.6, -1.8], [2.6, -1.8], [-2.6, 1.8], [2.6, 1.8]]) b.box(x, 3.5, z, 0.3, 4.4, 0.3, 'plain', WOOD);
    b.quad([-3.2, 7.2, 2.6], [3.2, 7.2, 2.6], [3.2, 8.8, 0], [-3.2, 8.8, 0], 'plain', c).quad([3.2, 7.2, -2.6], [-3.2, 7.2, -2.6], [-3.2, 8.8, 0], [3.2, 8.8, 0], 'plain', c);
    b.box(0, 4, 0, 4.6, 1.6, 2, 'crate', '#ead9b8');
  }

  const special = {
    festung() {
      const v = inland(148, 8) + 24;
      block(148, v, 44, 40); put(148, v); fort(b, 0, 0, 27, 6); flags.push(world(148, v, 34));
    },
    palast() {
      block(62, 150, 26, 20); put(62, 150);                                      // Gouverneurspalast
      house(b, rnd, { w: 34, d: 15, h: 12, floors: 2, wall: '#fbf3df', roof: '#7f8f93', roofCell: 'shingle', y0: G(150) + 1 });
      for (let x = -14; x <= 14; x += 4) b.tube([x, 6, 10.4], [x, 14, 10.4], 0.55, 0.48, 7, 'plain', '#fffaf0');
      b.box(0, 13.6, 9, 31, 1, 4.2, 'plain', '#efe4cb'); flags.push(world(62, 150, 26));
    },
    saegewerk() {
      for (const [u, v] of [[-120, 40], [-120, 78]]) { block(u, v, 24, 16); put(u, v); house(b, rnd, { w: 40, d: 18, h: 9, wall: '#b8906a', wallCell: 'planks', roof: '#8a7a68', roofCell: 'shingle', chimney: false, y0: 4 }); }
    },
    holzplatz() {
      block(128, 50, 36, 30);
      for (let i = 0; i < 7; i++) {                                                // Holzlager
        put(104 + (i % 4) * 17, 34 + Math.floor(i / 4) * 24);
        for (const [x, y] of [[-3, 0], [0, 0], [3, 0], [-1.5, 2.6], [1.5, 2.6], [0, 5.2]]) b.tube([x, 5 + y, -8], [x, 5 + y, 8], 1.45, 1.3, 8, 'planks', '#9a7148', true).tube([x, 5 + y, 8], [x, 5 + y, 8.05], 1.3, 1.25, 8, 'plain', '#e2c596', true);
      }
    },
    helling() {                                                                    // Rumpfgerippe
      put(-84 - 34, 12);
      b.box(0, 4.2, 0, 30, 1.2, 1.4, 'plain', WOOD);
      for (let i = 0; i < 9; i++) { const x = -13 + i * 3.2, w = 4.4 * Math.sin(Math.PI * (0.18 + i / 12)); for (const s of [-1, 1]) b.tube([x, 5, 0], [x, 7, s * w], 0.35, 0.35, 5, 'plain', '#c79a5e').tube([x, 7, s * w], [x, 11, s * w * 1.05], 0.35, 0.3, 5, 'plain', '#c79a5e'); }
    },
    huetten() {
      for (const [u, v] of [[-122, 46], [120, 46], [120, 92]]) {                   // Schmelzhütten
        block(u, v, 24, 20); put(u, v); const s = u < 0 ? -1 : 1;
        house(b, rnd, { w: 36, d: 20, h: 11, wall: '#b09a86', wallCell: 'stone', roof: '#5f5a55', roofCell: 'shingle', chimney: false, windows: 'arch', y0: 4 });
        b.tube([12 * s, 2, -5], [12 * s, 36, -5], 3.4, 2.2, 9, 'stone', '#9c6a52', true);
        const c = Math.cos(rot), n = Math.sin(rot), w = town.toWorld(u, v); smoke.push(new THREE.Vector3(w.x + 12 * s * c - 5 * n, 37, w.y - 12 * s * n - 5 * c));
      }
      put(-150, 18); for (let i = 0; i < 26; i++) { const s = 1.6 + rnd() * 2; b.box((rnd() - 0.5) * 22, 3.4 + rnd(), (rnd() - 0.5) * 12, s, s, s, 'plain', rnd() < 0.5 ? '#6d4a3a' : '#37322e'); }
    },
    herrenhaus() {
      block(-128, 60, 26, 24); put(-128, 60);
      house(b, rnd, { w: 36, d: 16, h: 13, floors: 2, wall: '#fbf6ea', roof: '#8f5a3c', y0: 4 });       // Herrenhaus mit Säulengang
      for (let x = -16; x <= 16; x += 5.3) b.tube([x, 4, 11.5], [x, 13, 11.5], 0.5, 0.5, 6, 'plain', '#ffffff'); b.box(0, 13, 9.8, 36, 0.8, 5, 'plain', '#e9dfc9');
    },
    speicher() {                                                                   // lange Kornspeicher und Scheunen
      for (const [u, v] of [[126, 34], [126, 62], [126, 90]]) { block(u, v, 24, 12); put(u, v); house(b, rnd, { w: 40, d: 15, h: 10, wall: '#a98058', wallCell: 'planks', roof: '#b9a070', roofCell: 'thatch', chimney: false, y0: 4 }); }
    },
    netze() {
      block(-125, 26, 34, 14); block(125, 26, 34, 14);
      for (let i = 0; i < 6; i++) {                                                // Netze zum Trocknen
        const u = (i < 3 ? -1 : 1) * (104 + i % 3 * 20); put(u, 24, 0.2 * (rnd() - 0.5));
        for (const x of [-7, 7]) b.tube([x, 2, 0], [x, 9, 0], 0.3, 0.25, 5, 'plain', WOOD);
        b.quad([-7, 4.2, 0.6], [7, 4.2, 0.6], [7, 8.7, 0], [-7, 8.7, 0], 'net').quad([7, 4.2, 0.55], [-7, 4.2, 0.55], [-7, 8.7, -0.05], [7, 8.7, -0.05], 'net');
      }
    },
  };
  for (const name of build) special[name]?.();

  // Leuchtturm am Rand der Bucht
  {
    const u = -192, v = inland(u, 14); block(u, v, 14, 14); put(u, v);
    b.tube([0, -3, 0], [0, 6, 0], 9, 7.5, 12, 'stone', '#b5aa96', true);
    for (let i = 0; i < 5; i++) b.tube([0, 6 + i * 6.6, 0], [0, 12.6 + i * 6.6, 0], 4.8 - i * 0.38, 4.42 - i * 0.38, 12, 'plaster', i % 2 ? '#c8543f' : '#fbf6ea');
    b.tube([0, 38.6, 0], [0, 39.8, 0], 4.6, 4.6, 12, 'plain', '#3a3430', true); b.tube([0, 39.8, 0], [0, 44, 0], 2.2, 2.2, 8, 'plain', '#ffeeb4'); b.tube([0, 44, 0], [0, 48, 0], 3.3, 0.2, 10, 'plain', '#6e4433');
    lamps.push(world(u, v, 42));
  }

  // Wohnhäuser in Reihen: vorn hohe Kaufmannshäuser und Lager, hinten kleine Häuser
  const rows = [22, 50, 76, 102, 128, 154, 180], hut = ['fischerhuk', 'zuckerbucht', 'goldblatt', 'kornfelde'].includes(isl.id);
  rows.forEach((v, ri) => {
    const half = ri === 0 ? QUAY - 4 : 172 - ri * 9;
    for (let u = -half + 8; u < half - 6;) {
      const front = ri === 0, store = front && rnd() < 0.35, w = store ? 21 : 11 + rnd() * (front ? 6 : 5), d = 11 + rnd() * 3;
      const cu = u + w / 2, cv = v + (rnd() - 0.5) * (front ? 1 : 6);
      u += w + (rnd() < 0.25 ? 9 : 3.2) + (ri > 3 ? rnd() * 10 : 0);
      if (rnd() > (q.houses ?? 1) || (ri > 1 && rnd() < 0.1 + ri * 0.05) || (!big && ri > 5) || !free(cu, cv, w * 0.55)) continue;
      const wp = put(cu, cv, (rnd() - 0.5) * (front ? 0.04 : 0.24) + (ri > 1 && rnd() < 0.22 ? Math.PI / 2 : 0));
      const thatch = hut && !front && rnd() < 0.6, floors = store ? 1 : front ? (rnd() < 0.6 ? 3 : 2) : rnd() < (big ? 0.55 : 0.25) ? 2 : 1;
      const wall = WALLS[Math.floor(rnd() * WALLS.length)];
      const ridge = house(b, rnd, { w, d, h: store ? 9 : 5 * floors, floors, wall: store ? '#c9a27a' : wall, wallCell: store ? 'planks' : 'plaster', roof: thatch ? '#d9c08a' : ROOFS[Math.floor(rnd() * ROOFS.length)], roofCell: thatch ? 'thatch' : 'tiles', chimney: !store && !thatch && rnd() < 0.6, y0: G(cv) });
      if (!store && !thatch && rnd() < 0.05 && smoke.length < 5) smoke.push(new THREE.Vector3(wp.x, ridge + 3, wp.y));
      if (!front && rnd() < 0.3) b.box(w / 2 + 2, G(cv), -1, 1.4, 1.4, 1.4, 'crate');
    }
  });

  // Windmühle mit drehenden Flügeln
  let spin = null;
  if (build.includes('muehle')) {
    const [u, v] = build.includes('herrenhaus') ? [142, 80] : [60, 178], y = Math.max(4, shape.height(town.toWorld(u, v).x, town.toWorld(u, v).y));
    put(u, v); b.tube([0, y - 5, 0], [0, y + 22, 0], 7.4, 5, 12, 'plaster', '#f7efdc'); b.tube([0, y + 22, 0], [0, y + 30, 0], 5.8, 0.3, 12, 'shingle', '#8a6a4c');
    b.quad([-1.4, y, 7.5], [1.4, y, 7.5], [1.4, y + 4.4, 7.1], [-1.4, y + 4.4, 7.1], 'door');
    const s = new Builder(cells);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2, c = Math.cos(a), n = Math.sin(a), P = (x, yy, z) => [x * c - yy * n, x * n + yy * c, z];
      s.tube(P(0, 0, 0), P(0, 17, 0), 0.4, 0.25, 5, 'plain', DARKWOOD);
      s.quad(P(0.3, 4, 0.2), P(4, 4, 0.7), P(4, 16.5, 0.7), P(0.3, 16.5, 0.2), 'planks', '#f3ead6').quad(P(4, 4, 0.6), P(0.3, 4, 0.1), P(0.3, 16.5, 0.1), P(4, 16.5, 0.6), 'planks', '#d9ccb0');
    }
    const g = new THREE.Group(), w = town.toWorld(u, v); spin = new THREE.Mesh(s.build(), townMaterial()); spin.position.z = 7.6;
    g.position.set(w.x, y + 23, w.y); g.rotation.y = rot + 0.35; g.add(spin); spin.userData.group = g; spin.castShadow = true;
  }
  const mesh = new THREE.Mesh(b.build(), townMaterial());
  mesh.castShadow = mesh.receiveShadow = true;
  return { mesh, spin, smoke, lamps, flags, moor: moor.map(m => ({ ...town.toWorld(m.u, m.v), rot: rot + m.turn })) };
}
