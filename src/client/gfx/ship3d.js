// =====================================================================
// SCHIFFSMODELL: Rumpf mit geschwungener Bordwand und Heckspiegel, Deck
// mit Aufbauten, Masten mit Wanten, Rahsegel, Klüver und Besan. Die Segel
// bauschen, killen und reißen im Shader, die CPU setzt nur ein paar Zahlen.
//
// Alles hängt an den Maßen aus shipform.js (Länge, Breite, Höhen, Masten),
// jede Schiffsklasse braucht also nur andere Zahlen. Je Schiff etwa 15 Aufrufe.
// =====================================================================

import * as THREE from 'three';
import { Builder, paint, grain, seeded, smooth, lerp, noiseTexture } from './common.js';
import { modelDims } from './shipform.js';

/** Bemalung je Partei */
export const LIVERY = {
  player: { hull: '#6a4527', band: '#24608f', trim: '#e2b659', sail: '#f7efdc' },
  enemy: { hull: '#53301f', band: '#a92f26', trim: '#d9a94c', sail: '#eadfc8' },
  haendler: { hull: '#7a5632', band: '#c39a3f', trim: '#efe0b4', sail: '#f3e8cd' },
  spieler: { hull: '#4d3224', band: '#7a4bb0', trim: '#d9c08a', sail: '#eee6d4' },
  krone: { hull: '#4a3020', band: '#23834a', trim: '#f0c95a', sail: '#fbf6ea' },
  freie: { hull: '#3a3029', band: '#efe9da', trim: '#1c1c22', sail: '#efe6d0' },
  piraten: { hull: '#2b221d', band: '#17130f', trim: '#7a2a22', sail: '#8d8172' },
  bot: { hull: '#463653', band: '#8a63c9', trim: '#d9c8f0', sail: '#eee8f3' },
};

// ---- Rumpfform. s: 0 = Bug, 1 = Heck -----------------------------------------------
const halfBeam = (d, s) => d.B / 2 * (s < d.entry ? Math.sin(Math.PI / 2 * Math.min(1, (s + 0.004) / d.entry)) ** d.full : 1 - d.taper * smooth(0.55, 1, s) ** 1.2);
/** Oberkante der Bordwand: vorn und achtern hochgezogen, Stufe zum Achterdeck */
const railY = (d, s) => d.top + 1.15 + 1.5 * (1 - smooth(0, 0.34, s)) + Math.max(0, d.aft - 0.3) * smooth(0.62, 0.66, s) + d.aft / 2 * smooth(0.6, 1, s);
const deckY = (d, s) => (s < 0.2 ? d.top + d.fore : s > 0.645 ? d.top + d.aft + d.aft * 0.27 * smooth(0.65, 1, s) : d.top - 0.35);
const KEEL = -3.2, VTOP = 13;                               // Bereich, den die Rumpftextur abdeckt

function hullTexture(d, col) {
  return paint(1024, 256, (g, w, h) => {
    const r = seeded(3), Y = y => h - (y - KEEL) / (VTOP - KEEL) * h, X = s => s * w;
    g.fillStyle = col.hull; g.fillRect(0, 0, w, h);
    // Planken
    for (let y = 0; y < h; y += 7) {
      for (let x = -r() * 90; x < w; x += 90 + r() * 60) { g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,220,170'},${r() * 0.16})`; g.fillRect(x, y, 130, 6); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x, y, 1.5, 6); }
      g.fillStyle = 'rgba(0,0,0,.42)'; g.fillRect(0, y + 6, w, 1.2);
    }
    grain(g, 0, 0, w, h, r, 5000, 0.12, ['0,0,0', '255,225,180']);
    // Farbband auf Höhe der Stückpforten, folgt dem Sprung des Decks
    const band = (off, th, c, a = 1) => { g.strokeStyle = c; g.globalAlpha = a; g.lineWidth = th / (VTOP - KEEL) * h; g.beginPath(); for (let i = 0; i <= 60; i++) { const s = i / 60, y = Y(d.gunH + off + 0.9 * (1 - smooth(0, 0.34, s)) + 0.9 * smooth(0.6, 1, s)); if (i) g.lineTo(X(s), y); else g.moveTo(X(s), y); } g.stroke(); g.globalAlpha = 1; };
    band(0, 1.9, col.band, 0.94); band(1.05, 0.24, col.trim); band(-1.05, 0.24, col.trim); band(-1.6, 0.6, '#1d130c', 0.8);
    if (d.top > 5) { band(2.5, 0.9, col.band, 0.8); band(3.05, 0.2, col.trim); }        // hoher Rumpf: zweites Band über den Pforten
    for (let i = 0; i < 40; i++) { const x = r() * w; g.fillStyle = `rgba(20,10,0,${r() * 0.18})`; g.fillRect(x, Y(d.gunH + 1), 2 + r() * 5, 60 + r() * 60); }     // Ablaufspuren
    // Unterwasserschiff, nasser Streifen und Algen
    g.fillStyle = '#33291f'; g.fillRect(0, Y(0.35), w, h); g.fillStyle = 'rgba(60,86,60,.5)'; g.fillRect(0, Y(0.55), w, 5);
    const gr = g.createLinearGradient(0, Y(2), 0, Y(0.3)); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.5)'); g.fillStyle = gr; g.fillRect(0, Y(2), w, Y(0.3) - Y(2));
  });
}
function hullGeometry(d) {
  const NS = 30, NY = 7, p = [], u = [], ix = [];
  const rows = NY + 1;
  for (const sg of [-1, 1]) for (let i = 0; i <= NS; i++) {
    const s = i / NS, hb = halfBeam(d, s), ry = railY(d, s);
    for (let j = 0; j <= NY; j++) {
      const t = j / NY, y = lerp(KEEL, ry, t), k = (y - KEEL) / (d.top - KEEL);
      // Spant: unten schmal, auf Höhe der Wasserlinie voll, oben leicht eingezogen
      const w = hb * (k < 0.62 ? 0.5 + 0.5 * Math.sin(Math.PI / 2 * k / 0.62) : 1 - 0.09 * (k - 0.62) ** 1.2) * (k > 1.05 ? 1 - 0.05 * (k - 1.05) : 1);
      const rake = -((1 - s) ** 6) * (y - KEEL) * 0.42 + s ** 8 * (y - KEEL) * 0.16;      // Vorsteven und Heck fallen aus
      p.push(sg * w, y, (s - 0.5) * d.L * 0.96 + rake); u.push(s, (y - KEEL) / (VTOP - KEEL));
    }
  }
  const half = (NS + 1) * rows;
  for (let q = 0; q < 2; q++) for (let i = 0; i < NS; i++) for (let j = 0; j < NY; j++) {
    const a = q * half + i * rows + j, b = a + rows;
    if (q) ix.push(a, a + 1, b, a + 1, b + 1, b); else ix.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  g.setIndex(ix); g.computeVertexNormals();
  return g;
}

// ---- Atlas für Deck, Aufbauten, Wanten --------------------------------------------------
const CELL = { deck: [0.005, 0.505, 0.495, 0.995], plain: [0.55, 0.55, 0.7, 0.7], grate: [0.755, 0.755, 0.995, 0.995], glass: [0.755, 0.505, 0.995, 0.745], ratline: [0.005, 0.005, 0.495, 0.495], carve: [0.505, 0.255, 0.995, 0.495] };
let fitTex = null, sailTex = null;
const fittings = () => (fitTex ??= paint(512, 512, g => {
  const r = seeded(12);
  g.clearRect(0, 0, 512, 512);
  for (let i = 0; i < 16; i++) { const l = 205 + r() * 45; g.fillStyle = `rgb(${l},${l * 0.95 | 0},${l * 0.86 | 0})`; g.fillRect(i * 16, 0, 16, 256); g.fillStyle = 'rgba(40,20,5,.75)'; g.fillRect(i * 16, 0, 1.6, 256); for (let k = 0; k < 3; k++) g.fillRect(i * 16, r() * 256, 16, 1.4); }
  grain(g, 0, 0, 256, 256, r, 2500, 0.12, ['60,30,0', '255,240,210']);
  g.fillStyle = '#fff'; g.fillRect(256, 0, 128, 256);
  g.fillStyle = '#c9a877'; g.fillRect(384, 0, 128, 128); g.fillStyle = '#1a120b'; for (let y = 6; y < 128; y += 16) for (let x = 390; x < 512; x += 16) g.fillRect(x, y, 9, 9);
  g.fillStyle = '#d9b25c'; g.fillRect(384, 128, 128, 128); for (let y = 134; y < 250; y += 40) for (let x = 390; x < 506; x += 40) { g.fillStyle = '#ffe7a0'; g.fillRect(x, y, 34, 34); g.strokeStyle = '#6a4d22'; g.lineWidth = 3; g.strokeRect(x, y, 34, 34); g.beginPath(); g.moveTo(x + 17, y); g.lineTo(x + 17, y + 34); g.moveTo(x, y + 17); g.lineTo(x + 34, y + 17); g.stroke(); }
  g.fillStyle = '#e6bd62'; g.fillRect(256, 256, 256, 128); g.strokeStyle = 'rgba(90,50,10,.8)'; g.lineWidth = 5; for (let x = 270; x < 512; x += 32) { g.beginPath(); g.arc(x, 320, 22, 0, 6.3); g.stroke(); }
  // Wanten mit Webeleinen (durchsichtig dazwischen)
  g.strokeStyle = '#2b2118'; g.lineWidth = 5; for (let i = 0; i <= 5; i++) { g.beginPath(); g.moveTo(3 + i * 50, 512); g.lineTo(3 + i * 50, 256); g.stroke(); }
  g.lineWidth = 2.6; for (let y = 262; y < 512; y += 11) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
}));
const sailTexture = () => (sailTex ??= paint(256, 256, (g, w) => {
  const r = seeded(31); g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, w, w);
  for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(120,95,60,${0.02 + r() * 0.09})`; g.fillRect(i * 28.4, 0, 28.4, w); g.fillStyle = 'rgba(90,70,45,.42)'; g.fillRect(i * 28.4, 0, 1.6, w); }
  for (const y of [40, 72, 104]) { g.fillStyle = 'rgba(110,85,55,.28)'; g.fillRect(0, y, w, 5); g.fillStyle = 'rgba(70,50,30,.8)'; for (let x = 8; x < w; x += 18) g.fillRect(x, y + 2, 1.6, 13); }
  g.strokeStyle = 'rgba(100,80,50,.65)'; g.lineWidth = 5; g.strokeRect(1, 1, w - 2, w - 2);
  for (let i = 0; i < 26; i++) { const x = r() * w, y = r() * w, q = 12 + r() * 44, gr = g.createRadialGradient(x, y, 0, x, y, q); gr.addColorStop(0, `rgba(120,95,60,${r() * 0.17})`); gr.addColorStop(1, 'rgba(120,95,60,0)'); g.fillStyle = gr; g.fillRect(x - q, y - q, q * 2, q * 2); }
}));

/** Deck, Aufbauten, Geschütze, Reling, Heckgalerie: eine Geometrie */
function fittingsGeometry(d, col) {
  const b = new Builder(CELL), { L, B } = d, z = s => (s - 0.5) * L * 0.96, W = '#6b4a2d', D = '#c99f6b', K = '#1b1613', G = col.trim;
  const wide = (s, y) => halfBeam(d, s) * (y > d.top ? 0.955 : 0.97);
  // Decks in Streifen, passend zur Rumpfform
  const strip = (s0, s1, n) => {
    for (let i = 0; i < n; i++) {
      const a = lerp(s0, s1, i / n), c = lerp(s0, s1, (i + 1) / n), ya = deckY(d, a + 1e-4), yc = deckY(d, c - 1e-4), wa = wide(a, ya), wc = wide(c, yc);
      const ku = w => 0.25 + w / B * 0.48, v0 = 0.505 + (i % 2) * 0.24, v1 = v0 + 0.24;
      b.tri3([[-wc, yc, z(c)], [wc, yc, z(c)], [wa, ya, z(a)], [-wa, ya, z(a)]], [[ku(-wc), v0], [ku(wc), v0], [ku(wa), v1], [ku(-wa), v1]], D);
    }
  };
  strip(0.02, 0.199, 4); strip(0.2, 0.645, 7); strip(0.6451, 0.995, 6);
  const wall = (s, y0, y1, face) => { const w = wide(s, y0) * 0.99; if (face > 0) b.quad([-w, y0, z(s)], [w, y0, z(s)], [w, y1, z(s)], [-w, y1, z(s)], 'deck', '#8a5f38'); else b.quad([w, y0, z(s)], [-w, y0, z(s)], [-w, y1, z(s)], [w, y1, z(s)], 'deck', '#8a5f38'); };
  wall(0.2, d.top - 0.35, d.top + d.fore, 1); wall(0.645, d.top - 0.35, d.top + d.aft, -1);
  const AFT = d.top + d.aft;                              // Achterdeck
  if (d.aft > 2.2) b.quad([1, d.top - 0.35, z(0.645) - 0.06], [-1, d.top - 0.35, z(0.645) - 0.06], [-1, d.top + 1.9, z(0.645) - 0.06], [1, d.top + 1.9, z(0.645) - 0.06], 'plain', '#2d1c10');
  // Handlauf auf der Bordwand und Balustrade am Achterdeck
  for (const sg of [-1, 1]) for (let i = 0; i < 26; i++) {
    const s0 = i / 26, s1 = (i + 1) / 26, k = s => { const y = railY(d, s), kk = (y - KEEL) / (d.top - KEEL); const rk = -((1 - s) ** 6) * (y - KEEL) * 0.42 + s ** 8 * (y - KEEL) * 0.16; return [sg * halfBeam(d, s) * (1 - 0.09 * (kk - 0.62) ** 1.2) * 0.985, y + 0.06, z(s) + rk]; };
    b.tube(k(s0), k(s1), 0.24, 0.24, 5, 'plain', i > 16 ? G : W);
  }
  b.tube([-wide(0.65, 9), AFT + 1.1, z(0.65)], [wide(0.65, 9), AFT + 1.1, z(0.65)], 0.16, 0.16, 5, 'plain', G);
  for (let i = -4; i <= 4; i++) b.tube([i * B * 0.095, AFT, z(0.65)], [i * B * 0.095, AFT + 1.1, z(0.65)], 0.09, 0.09, 4, 'plain', W);
  // Heckspiegel mit Fenstern, Schnitzwerk und Laternen
  const zs = y => z(1) + (y - KEEL) * 0.16 + 0.04, hb = halfBeam(d, 1), T = railY(d, 1);
  const tr = (x0, x1, y0, y1, cell, c, e = 0) => b.quad([x0, y0, zs(y0) + e], [x1, y0, zs(y0) + e], [x1, y1, zs(y1) + e], [x0, y1, zs(y1) + e], cell, c);
  tr(-hb * 0.62, hb * 0.62, KEEL, 0.2, 'plain', '#33291f'); tr(-hb * 0.95, hb * 0.95, 0.2, T, 'deck', col.hull);
  // Fensterreihen: eine beim niedrigen Heck, zwei bei der Fregatte, drei bei der schweren
  tr(-hb * 0.86, hb * 0.86, d.top - 0.6, Math.min(d.top + 1.5, T - 0.9), 'glass', '#fff', 0.07);
  if (d.aft > 2) { tr(-hb * 0.8, hb * 0.8, AFT - 0.1, AFT + 1.5, 'glass', '#fff', 0.07); tr(-hb * 0.97, hb * 0.97, d.top + 1.6, d.top + 2.3, 'carve', '#fff', 0.1); }
  if (d.top > 5) tr(-hb * 0.84, hb * 0.84, d.top - 3.2, d.top - 1.6, 'glass', '#fff', 0.07);
  tr(-hb * 0.97, hb * 0.97, T - 0.7, T + 0.25, 'carve', '#fff', 0.1); tr(-hb * 0.95, hb * 0.95, d.top - 1.4, d.top - 0.75, 'carve', '#fff', 0.1);
  for (const x of [-hb * 0.75, 0, hb * 0.75]) { b.tube([x, T, zs(T)], [x, T + 1.1, zs(T) + 0.5], 0.1, 0.1, 4, 'plain', K); b.box(x, T + 1, zs(T) + 0.5, 0.75, 1.05, 0.75, 'plain', '#ffdf8f'); b.box(x, T + 2.05, zs(T) + 0.5, 0.9, 0.25, 0.9, 'plain', G); }
  b.box(0, KEEL, z(1) + 0.6, 0.4, 4.4, 1.3, 'plain', '#33291f');                       // Ruderblatt
  // Bug: Galion, Bugspriet, Galionsfigur, Anker
  const by = d.top + 1.7, bz = z(0) - 2.4;
  b.tube([0, by, bz + 5], [0, by + d.sprit, bz - 14], 0.55, 0.24, 7, 'plain', W);
  for (const sg of [-1, 1]) b.tube([sg * 1.5, d.top + 0.4, z(0.05)], [0, by - 0.8, bz - 3.6], 0.2, 0.14, 5, 'plain', G);
  b.tube([0, by - 2.6, bz - 0.6], [0, by - 0.5, bz - 4], 0.65, 0.34, 6, 'plain', G, true); b.box(0, by - 0.4, bz - 4.1, 0.6, 0.75, 0.6, 'plain', G);
  for (const sg of [-1, 1]) { const x = sg * (halfBeam(d, 0.12) + 0.25); b.tube([x, d.top + 1.2, z(0.11)], [x, d.top - 2, z(0.11)], 0.14, 0.14, 5, 'plain', K); b.box(x, d.top - 2.3, z(0.11), 0.3, 0.4, 2.1, 'plain', K); }
  // Stückpforten mit offenen Deckeln, Rohre
  for (let i = 0; i < d.guns; i++) {
    const gz = (i / Math.max(1, d.guns - 1) - 0.5) * L * 0.62, s = gz / (L * 0.96) + 0.5, y = d.gunH + 0.9 * (1 - smooth(0, 0.34, s)) + 0.9 * smooth(0.6, 1, s);
    for (const sg of [-1, 1]) {
      const x = sg * halfBeam(d, s) * 0.985;
      b.box(x, y - 0.6, gz, 0.34, 1.2, 1.35, 'plain', '#0d0907'); b.tube([x, y, gz], [x + sg * 1.75, y + 0.05, gz], 0.34, 0.26, 7, 'plain', K, true);
      const a = [x + sg * 0.15, y + 0.62], c = [x + sg * 0.95, y + 1.05], q = [[a[0], a[1], gz - 0.65], [a[0], a[1], gz + 0.65], [c[0], c[1], gz + 0.65], [c[0], c[1], gz - 0.65]];
      b.quad(q[0], q[1], q[2], q[3], 'plain', col.band).quad(q[1], q[0], q[3], q[2], 'plain', '#7a2219');
    }
  }
  // Auf dem Hauptdeck: Gräting, Beiboot, Ankerspill, Niedergang, Fässer, Steuerrad
  const dy = d.top - 0.3;
  for (const s of [0.27, 0.4]) { b.box(0, dy, z(s), 3.6, 0.45, 3, 'plain', W); b.quad([-1.6, dy + 0.48, z(s) + 1.3], [1.6, dy + 0.48, z(s) + 1.3], [1.6, dy + 0.48, z(s) - 1.3], [-1.6, dy + 0.48, z(s) - 1.3], 'grate'); }
  { const s = 0.575, n = 7, l = 3.6; for (let i = 0; i < n; i++) { const f = k => { const q = k / n * 2 - 1; return [1.35 * (1 - q * q * 0.85), z(s) + q * l]; }, [w0, z0] = f(i), [w1, z1] = f(i + 1); for (const sg of [-1, 1]) { const q = [[sg * w0 * 0.5, dy + 0.4, z0], [sg * w1 * 0.5, dy + 0.4, z1], [sg * w1, dy + 1.5, z1], [sg * w0, dy + 1.5, z0]]; b.quad(...q, 'plain', '#e9e0ca').quad(q[1], q[0], q[3], q[2], 'plain', '#7d5b38'); } b.quad([-w0 * 0.6, dy + 0.75, z0], [-w1 * 0.6, dy + 0.75, z1], [w1 * 0.6, dy + 0.75, z1], [w0 * 0.6, dy + 0.75, z0], 'plain', '#8a673f'); } }
  b.tube([0, dy + 1.2, z(0.13)], [0, dy + 2.7, z(0.13)], 0.75, 0.6, 8, 'plain', W, true);
  b.tube([-0.12, AFT + 1.4, z(0.73)], [0.12, AFT + 1.4, z(0.73)], 0.95, 0.95, 10, 'plain', G, true); b.box(0, AFT, z(0.735), 0.5, 1.2, 0.4, 'plain', W);
  b.box(0, AFT + 0.25, z(0.87), 3, 1.1, 2.4, 'plain', W); b.quad([-1.3, AFT + 1.38, z(0.87) + 1], [1.3, AFT + 1.38, z(0.87) + 1], [1.3, AFT + 1.38, z(0.87) - 1], [-1.3, AFT + 1.38, z(0.87) - 1], 'glass');
  const r = seeded(6);
  for (let i = 0; i < 7; i++) { const sg = i % 2 ? 1 : -1, s = 0.3 + r() * 0.3; b.tube([sg * B * 0.33, dy, z(s)], [sg * B * 0.33, dy + 1.1, z(s)], 0.45, 0.45, 6, 'plain', '#7a5230', true); }
  // Mannschaft
  const shirts = ['#d9d2c0', '#a8483a', '#3d617d', '#c2a15a', '#e6e0d2'];
  for (let i = 0; i < d.people; i++) {
    const s = i < d.people * 0.69 ? 0.23 + r() * 0.4 : i < d.people * 0.86 ? 0.68 + r() * 0.22 : 0.08 + r() * 0.1, x = (r() - 0.5) * B * 0.62, y = deckY(d, s);
    b.tube([x, y, z(s)], [x, y + 0.7, z(s)], 0.2, 0.26, 5, 'plain', '#4a3b2c'); b.tube([x, y + 0.7, z(s)], [x, y + 1.35, z(s)], 0.3, 0.24, 5, 'plain', shirts[i % 5], true); b.tube([x, y + 1.35, z(s)], [x, y + 1.72, z(s)], 0.17, 0.15, 5, 'plain', '#b98560', true);
  }
  return b.build();
}

// ---- Segel -------------------------------------------------------------------------------
const SAIL_GLSL = /* glsl */`
  attribute vec4 aSail;                       // Oberkante, Höhe, Breite oben, Breite unten (Rahsegel)
  attribute vec3 aFree;                       // Schratsegel: Bauch-Stärke, Schrumpf-Ziel y und z
  uniform float uReef, uBelly, uLuff, uTimeS;
  vec3 sailPos(vec2 q) {
    float u = q.x - 0.5, v = 1.0 - q.y;
    float lift = 1.0 - 4.0 * u * u;
    float b = lift * (0.3 + 0.7 * sin(3.1416 * min(1.0, v * 0.92 + 0.06)));
    float flap = sin(uTimeS * 13.0 + u * 11.0 + v * 6.0) * uLuff * (0.25 + v) * 0.55;
    float h = aSail.y * uReef;
    // Unterkante leicht hochgezogen, gerefft als dicke Rolle an der Rah
    return vec3(u * mix(aSail.z, aSail.w, v), aSail.x - 0.35 - v * h + v * v * lift * h * 0.12, -(uBelly * b * aSail.y * 0.115 * sqrt(uReef) + flap) + (1.0 - uReef) * 0.45 * sin(3.1416 * v));
  }`;
function patchSail(m, u, lit) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SAIL_GLSL}\nvarying vec2 vSail;`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = position; vSail = uv + aSail.xy * 0.37;
        if (aSail.y > 0.0) transformed = sailPos(uv);
        else { transformed.x -= uBelly2 * aFree.x + sin(uTimeS * 12.0 + position.y) * uLuff * aFree.x * 0.25; transformed.yz = mix(aFree.yz, transformed.yz, uReef); }`)
      .replace('uniform float uReef', 'uniform float uBelly2, uReef');
    if (lit) {
      s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', `vec3 objectNormal = normal;
        if (aSail.y > 0.0) { vec3 c0 = sailPos(uv); objectNormal = normalize(cross(sailPos(uv + vec2(0.04, 0.0)) - c0, sailPos(uv + vec2(0.0, 0.04)) - c0)); }
        else objectNormal = normalize(normal + vec3(0.0, 0.0, uBelly2 * 0.25));`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vSail; uniform float uHoles; uniform sampler2D uNoise;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float hn = texture2D(uNoise, vSail * 0.55).r * 0.7 + texture2D(uNoise, vSail * 2.3).g * 0.3;
          if (hn < uHoles) discard;
          diffuseColor.rgb *= mix(0.35, 1.0, smoothstep(uHoles, uHoles + 0.035, hn));`)
        // Sonne scheint durch das Tuch
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        #ifdef COMIC
          totalEmissiveRadiance += diffuseColor.rgb * vec3(0.40, 0.35, 0.26);
        #else
          totalEmissiveRadiance += diffuseColor.rgb * vec3(0.20, 0.17, 0.12);
        #endif`);
    }
  };
  return m;
}
function sailSheet(list) {
  const p = [], n = [], u = [], a = [], f = [], ix = [];
  const push = (pos, nn, uv, sail, free) => { p.push(...pos); n.push(...nn); u.push(...uv); a.push(...sail); f.push(...free); };
  for (const s of list) {
    const b = p.length / 3;
    if (s.tri) {                                                 // Klüver, Stagsegel, Besan: Fläche zwischen drei oder vier Ecken
      const [A, B2, C, D = C] = s.tri, N = 6;
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const x = i / N, y = j / N, q = k => lerp(lerp(A[k], B2[k], x), lerp(D[k], C[k], x), y);
        push([0, q(1), q(2)], [1, 0, 0], [x, y], [0, 0, 0, 0], [Math.sin(Math.PI * x) ** 0.8 * Math.sin(Math.PI * Math.min(1, 0.15 + y * 0.85)) * s.bag, lerp(A[1], D[1], y), lerp(A[2], D[2], y)]);
      }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const c = b + j * (N + 1) + i; ix.push(c, c + 1, c + N + 2, c, c + N + 2, c + N + 1); }
    } else {
      const NX = 8, NY = 6;
      for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) push([(i / NX - 0.5) * s.w1, s.top - s.h * (1 - j / NY), 0], [0, 0, 1], [i / NX, j / NY], [s.top, s.h, s.w0, s.w1], [0, 0, 0]);
      for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const c = b + j * (NX + 1) + i; ix.push(c, c + 1, c + NX + 2, c, c + NX + 2, c + NX + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [k, arr, sz] of [['position', p, 3], ['normal', n, 3], ['uv', u, 2], ['aSail', a, 4], ['aFree', f, 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(arr, sz));
  g.setIndex(ix); g.computeBoundingSphere(); g.boundingSphere.radius += 4;
  return g;
}

/** Schaum am Rumpf: Bugwelle und Streifen an der Bordwand */
const FOAM_FRAG = /* glsl */`
  uniform sampler2D uNoise; uniform float uTime, uSpeed; varying vec2 vUv; varying vec2 vP;
  void main() {
    float n = texture2D(uNoise, vP / 17.0 + vec2(0.0, -uTime * 0.05 * uSpeed)).b * 0.6 + texture2D(uNoise, vP / 9.0 + vec2(0.0, -uTime * 0.11 * uSpeed)).g * 0.7;
  #ifdef COMIC
    n = texture2D(uNoise, vP / 48.0 + vec2(0.0, -uTime * 0.05 * uSpeed)).b * 0.5 + texture2D(uNoise, vP / 60.0 + vec2(0.0, -uTime * 0.04 * uSpeed)).g * 0.8;
  #endif
    float bow = 1.0 - smoothstep(0.05, 0.5, vUv.y);
    float a = (1.0 - smoothstep(0.1, 1.0, vUv.x)) * smoothstep(0.42 - 0.3 * bow * uSpeed, 0.95, n + 0.35 * (1.0 - vUv.x)) * (0.18 + 0.82 * uSpeed);
  #ifdef COMIC
    gl_FragColor = vec4(vec3(0.93, 0.98, 1.0), smoothstep(0.24, 0.32, a) * 0.95);
  #else
    gl_FragColor = vec4(vec3(0.86, 0.93, 0.93), clamp(a, 0.0, 0.92));
  #endif
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
function foamGeometry(d) {
  const p = [], u = [], ix = [], N = 24;
  for (const sg of [-1, 1]) {
    const b = p.length / 3;
    for (let i = 0; i <= N; i++) {
      const s = i / N, hb = halfBeam(d, s) * 0.94, z = (s - 0.5) * d.L * 0.96, out = 1.6 + 4.4 * smooth(0, 0.4, s) * (1 - 0.35 * s);
      p.push(sg * hb, 0, z - (i ? 0 : 1.2), sg * (hb + out), 0, z + 1.5); u.push(0, s, 1, s);
    }
    for (let i = 0; i < N; i++) { const a = b + i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setIndex(ix);
  return g;
}

/** Umriss auf dem Wasser (Schatten ohne Schattenkarte) */
function outlineGeometry(d, k = 1.1) {
  const p = [], ix = [], N = 16;
  for (let i = 0; i <= N; i++) { const s = i / N, w = halfBeam(d, s) * k * 1.15, z = (s - 0.5) * d.L * k; p.push(-w, 0, z, w, 0, z); }
  for (let i = 0; i < N; i++) { const a = i * 2; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); return g;
}

/**
 * Schiffswerft für alle Klassen. build(team, hull, guns) liefert das Modell mit allen
 * beweglichen Teilen. Geometrien und Texturen entstehen beim ersten Schiff einer Klasse
 * und werden danach geteilt. guns: Kanonen je Seite (ohne Angabe wie die Klasse).
 */
export function createShipyard(flagTexture) {
  const lines = {};
  return { build: (team, hull = 'fregatte', guns = null) => (lines[hull] ??= classYard(modelDims(hull), flagTexture)).build(team, guns) };
}

function classYard(d, flagTexture) {
  const { L, B, top: TOP } = d, z = s => (s - 0.5) * L * 0.96;
  const mastX = d.masts.map(m => ({ z: m.pos * L, H: d.rig * m.h, W: B * m.w, gaff: m.gaff ?? null, pole: !!m.pole }));
  const hullGeo = hullGeometry(d), foamGeo = foamGeometry(d), shadowGeo = outlineGeometry(d), livery = {}, fits = {};
  const W = '#8a6238', K = '#241a12';

  const mastGeo = mastX.map(m => {
    const b = new Builder(CELL), H = m.H, base = deckY(d, m.z / (L * 0.96) + 0.5) - TOP;
    const s = m.z / (L * 0.96) + 0.5, x = halfBeam(d, Math.min(0.98, s + 0.05)) + 0.1, ry = railY(d, s + 0.04) - TOP - 0.4;
    if (m.pole) {
      // Pfahlmast aus einem Stück, dünne Stenge darüber, Wanten bis unter die Gaffel
      b.tube([0, base - 0.5, 0], [0, H * 0.74, 0], 0.66, 0.42, 8, 'plain', W, true); b.tube([0, H * 0.7, -0.5], [0, H * 1.06, -0.5], 0.28, 0.1, 6, 'plain', W, true);
      for (const y of [0.13, 0.6, 0.7, 0.735]) b.tube([0, H * y, 0], [0, H * y + 0.4, 0], 0.76, 0.76, 8, 'plain', K, true);
      for (const sg of [-1, 1]) for (const back of [0, 1]) {
        const r = [[sg * x, ry, 0.2], [sg * x, ry, 4.4], [sg * 0.4, H * 0.7, 0.3], [sg * 0.4, H * 0.7, -0.3]];
        if ((sg > 0) === !!back) b.quad(r[0], r[1], r[2], r[3], 'ratline'); else b.quad(r[1], r[0], r[3], r[2], 'ratline');
      }
      return b.build();
    }
    b.tube([0, base - 0.5, 0], [0, H * 0.5, 0], 0.62, 0.5, 8, 'plain', W); b.tube([0, H * 0.46, -0.5], [0, H * 0.82, -0.5], 0.4, 0.3, 7, 'plain', W); b.tube([0, H * 0.8, -0.3], [0, H * 1.06, -0.3], 0.24, 0.1, 6, 'plain', W, true);
    b.tube([0, H * 0.47, -0.2], [0, H * 0.49, -0.2], 0.9, 1.75, 10, 'plain', K); b.tube([0, H * 0.49, -0.2], [0, H * 0.5, -0.2], 1.75, 1.75, 10, 'plain', W, true);
    b.tube([0, H * 0.79, -0.3], [0, H * 0.8, -0.3], 0.8, 0.8, 7, 'plain', K, true);
    for (const y of [0.12, 0.2, 0.3, 0.4]) b.tube([0, H * y, 0], [0, H * y + 0.35, 0], 0.68, 0.68, 8, 'plain', K);
    // Wanten von der Bordwand zur Marsplattform und weiter zur Saling
    for (const sg of [-1, 1]) for (const back of [0, 1]) {
      const q = [[sg * x, ry, 0.4], [sg * x, ry, 5.2], [sg * 1.0, H * 0.485, 0.7], [sg * 1.0, H * 0.485, -0.3]], t = [[sg * 1.6, H * 0.5, -0.6], [sg * 1.6, H * 0.5, 1.2], [sg * 0.2, H * 0.79, 0], [sg * 0.2, H * 0.79, -0.4]];
      for (const r of [q, t]) if ((sg > 0) === !!back) b.quad(r[0], r[1], r[2], r[3], 'ratline'); else b.quad(r[1], r[0], r[3], r[2], 'ratline');
    }
    return b.build();
  });
  const rigDefs = mastX.map(m => {
    const H = m.H, w = m.W, r = [];
    // Untersegel, Marssegel, Bramsegel. Masten mit Gaffelsegel tragen unten nur das
    if (m.pole) return [{ top: H * 0.98, h: H * 0.2, w0: w * 0.62, w1: w * 0.95 }];
    if (!m.gaff) r.push({ top: H * 0.44, h: H * 0.27, w0: w * 0.98, w1: w * 1.04 });
    r.push({ top: H * 0.76, h: H * 0.29, w0: w * 0.74, w1: w * 0.95 }, { top: H * 0.98, h: H * 0.19, w0: w * 0.52, w1: w * 0.71 });
    return r;
  });
  const yardGeo = rigDefs.map((defs, i) => {
    const b = new Builder(CELL);
    for (const s of defs) for (const sg of [-1, 1]) b.tube([0, s.top, -0.75], [sg * s.w0 * 0.55, s.top, -0.75], 0.32, 0.14, 6, 'plain', K, true);
    if (mastX[i].gaff && !mastX[i].pole) for (const sg of [-1, 1]) b.tube([0, mastX[i].H * 0.45, -0.75], [sg * mastX[i].W * 0.4, mastX[i].H * 0.45, -0.75], 0.28, 0.14, 6, 'plain', K, true);
    return b.build();
  });
  const sailGeo = rigDefs.map(defs => sailSheet(defs));
  // Schratsegel in Schiffskoordinaten: Klüver am vordersten Mast, Gaffelsegel am letzten (beim Schoner an beiden)
  const m0 = mastX[0], mz = mastX[mastX.length - 1], sp = y => TOP + 1.7 + y * d.sprit / 6.2, tip = [0, sp(5.6), z(0) - 15.4];
  const jibs = [
    { tri: [[0, sp(5.5), tip[2] + 1], [0, sp(2.9), m0.z - 5.5], [0, TOP + m0.H * 0.72, m0.z - 1.4]], bag: 1.5 },
    { tri: [[0, sp(3.3), tip[2] + 7.5], [0, sp(1.9), m0.z - 1.8], [0, TOP + m0.H * 0.46, m0.z - 0.9]], bag: 1.2 },
  ];
  const gaffs = mastX.map(m => {
    const G = m.gaff;
    if (!G) return null;
    const gaff = [0, TOP + m.H * G.top, m.z + G.peak], boom = [0, TOP + m.H * G.foot, m.z + G.boom], throat = TOP + m.H * G.throat;
    return { gaff, boom, throat, sail: { tri: [[0, boom[1], m.z + 0.8], boom, gaff, [0, throat, m.z + 0.8]], bag: G.boom / 9 } };
  });
  const { gaff } = gaffs[gaffs.length - 1];                   // dort weht die Flagge
  // Je Mast eine Fläche. Steht nur einer, trägt er beides
  const looseGeo = mastX.map((m, i) => { const l = [...(m === m0 ? jibs : []), ...(gaffs[i] ? [gaffs[i].sail] : [])]; return l.length ? sailSheet(l) : null; });
  const sparGeo = gaffs.map((g, i) => { if (!g) return null; const b = new Builder(CELL), { boom, gaff, throat } = g, at = mastX[i].z; b.tube([0, boom[1] - 0.2, at], [0, boom[1] - 0.2, boom[2] + 0.8], 0.28, 0.2, 6, 'plain', W, true); b.tube([0, throat, at], [0, gaff[1] + 0.3, gaff[2] + 0.6], 0.24, 0.16, 6, 'plain', W, true); return b.build(); });
  // Stage und Schoten als Linien, je Mast für sich: Fällt er, sind sie weg
  const lines = mastX.map((m, i) => {
    const p = [], ln = (a, b) => p.push(...a, ...b);
    const f = i ? [0, TOP + mastX[i - 1].H * 0.48, mastX[i - 1].z] : tip;
    ln([0, TOP + m.H * 0.8, m.z], f); ln([0, TOP + m.H * 0.48, m.z], i ? [0, TOP + 1, mastX[i - 1].z + 1] : [0, sp(2.7), z(0) - 8]); ln([0, TOP + m.H * 1.03, m.z], i ? [0, TOP + mastX[i - 1].H * 0.8, mastX[i - 1].z] : tip);
    for (const sg of [-1, 1]) { ln([0, TOP + m.H * 0.98, m.z], [sg * B * 0.46, TOP + 1.5, m.z + 6.8]); ln([0, TOP + m.H * 0.79, m.z], [sg * B * 0.47, TOP + 1.5, m.z + 6]); }
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  });
  const fallenGeo = mastX.map((m, mi) => {
    const b = new Builder(CELL), sg = mi % 2 ? 1 : -1, zz = m.z;
    b.tube([0, TOP - 1, zz], [0, TOP + 5, zz], 0.62, 0.5, 7, 'plain', W, true);
    b.tube([sg * 1, TOP + 3.4, zz + 1], [sg * B * 2.2, 0.4, zz + L * 0.2], 0.55, 0.25, 7, 'plain', W);
    b.tube([sg * B * 1.1, 1.6, zz - 3], [sg * B * 1.35, 1.5, zz + L * 0.27], 0.3, 0.2, 6, 'plain', K); b.tube([sg * B * 1.7, 0.9, zz + 1], [sg * B * 1.8, 0.8, zz + L * 0.32], 0.24, 0.16, 6, 'plain', K);
    const c = [[sg * B * 0.75, 1.9, zz - 1], [sg * B * 0.95, 1.7, zz + 10], [sg * B * 1.75, 0.75, zz + 13], [sg * B * 1.7, 0.85, zz + 2]];
    b.quad(c[0], c[1], c[2], c[3], 'plain', '#d9cfb8').quad(c[1], c[0], c[3], c[2], 'plain', '#d9cfb8');
    return b.build();
  });
  const lineMat = new THREE.LineBasicMaterial({ color: '#2a2016', transparent: true, opacity: 0.6 });
  const noiseT = noiseTexture();

  function materials(team, guns) {
    const { col, hullMap } = (livery[team] ??= (c => ({ col: c, hullMap: hullTexture(d, c) }))(LIVERY[team] ?? LIVERY.enemy));
    return { col, hullMap, fit: (fits[`${team}:${guns}`] ??= fittingsGeometry({ ...d, guns }, col)) };
  }
  return {
    build(team, guns) {
      const { col, hullMap, fit } = materials(team, guns ?? d.guns);
      const mat = {
        hull: new THREE.MeshStandardMaterial({ map: hullMap, roughness: 0.62, side: THREE.DoubleSide }),
        fit: new THREE.MeshStandardMaterial({ map: fittings(), vertexColors: true, roughness: 0.75, alphaTest: 0.4 }),
        flag: new THREE.MeshLambertMaterial({ map: flagTexture(team), side: THREE.DoubleSide }),
      };
      const u = { uReef: { value: 1 }, uBelly: { value: 1 }, uBelly2: { value: 0 }, uLuff: { value: 0 }, uTimeS: { value: 0 }, uHoles: { value: 0 }, uNoise: { value: noiseT } };
      mat.sail = patchSail(new THREE.MeshLambertMaterial({ map: sailTexture(), color: col.sail, side: THREE.DoubleSide }), u, true);
      const depth = patchSail(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), u, false);
      const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
      const add = (g, m, to = body, shadow = true) => { const o = new THREE.Mesh(g, m); o.castShadow = shadow; o.receiveShadow = true; to.add(o); return o; };
      const cloth = (g, to) => { const o = add(g, mat.sail, to); o.customDepthMaterial = depth; return o; };
      add(hullGeo, mat.hull); add(fit, mat.fit);
      const masts = mastX.map((m, i) => {
        const group = new THREE.Group(); group.position.set(0, TOP, m.z); body.add(group);
        add(mastGeo[i], mat.fit, group);
        const rig = new THREE.Group(); group.add(rig);
        add(yardGeo[i], mat.fit, rig); const sails = cloth(sailGeo[i], rig);
        const extra = looseGeo[i] ? cloth(looseGeo[i], body) : null;
        const fallen = add(fallenGeo[i], mat.fit); fallen.visible = false;
        return { group, rig, sails, extra, fallen, spars: sparGeo[i] ? add(sparGeo[i], mat.fit) : null, flag: m === mz };
      });
      const detail = new THREE.Group(); body.add(detail);
      for (const g of lines) detail.add(new THREE.LineSegments(g, lineMat));
      // Flagge an der Gaffel. Ist der Mast weg, weht sie an der Heckreling
      const flagAt = [new THREE.Vector3(0, gaff[1] - 1.6, gaff[2] + 0.4), new THREE.Vector3(0, railY(d, 1) + 2.4, z(1) + 1.6)];
      const flagPivot = new THREE.Group(); flagPivot.position.copy(flagAt[0]); body.add(flagPivot);
      const flagGeo = new THREE.PlaneGeometry(6.6, 4.2, 10, 1); flagGeo.translate(3.4, 0, 0);
      const flag = add(flagGeo, mat.flag, flagPivot, false); flag.userData.base = Float32Array.from(flagGeo.attributes.position.array);
      const foamMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uNoise: { value: noiseT }, uTime: { value: 0 }, uSpeed: { value: 0 } },
        vertexShader: 'varying vec2 vUv; varying vec2 vP; void main(){ vUv = uv; vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: FOAM_FRAG });
      const foam = new THREE.Mesh(foamGeo, foamMat); foam.position.y = 0.55; foam.renderOrder = 3; root.add(foam);
      return { root, body, shadowGeo, mat, masts, flagPivot, flagAt, flag, detail, foam, u, phase: Math.random() * 10, baseSail: new THREE.Color(col.sail) };
    },
  };
}
