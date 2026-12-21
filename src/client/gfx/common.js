// =====================================================================
// GRAFIK-GRUNDLAGEN: Zufall, Rauschen, Sonnenstand, gemalte Texturen und
// ein kleiner Baukasten für Geometrie. Alles wird beim Start berechnet,
// es gibt keine Bild- oder Modelldateien.
// =====================================================================

import * as THREE from 'three';
import { smooth, seeded, noise, fbm } from './noise.js';
export * from './noise.js';

/** Richtung zur Sonne (Nachmittag, von links vorn), gilt für alles in der Szene */
export const SUN = new THREE.Vector3(-0.62, 0.82, 0.42).normalize();

// ---- Texturen -----------------------------------------------------------
function dataTexture(data, size) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

let noiseTex = null;
/** Kachelbares Rauschen: R grob, G fein, B Schaumzellen (hell = Zellrand), A sehr fein */
export function noiseTexture() {
  if (noiseTex) return noiseTex;
  const S = 256, d = new Uint8Array(S * S * 4), r = seeded(99), G = 16, cell = S / G;
  const px = Array.from({ length: G * G }, () => [r(), r()]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    // Zellen: Abstand zum nächsten und zweitnächsten Punkt
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    let f1 = 9, f2 = 9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const p = px[((cy + oy + G) % G) * G + ((cx + ox + G) % G)];
      const e = Math.hypot(cx + ox + p[0] - x / cell, cy + oy + p[1] - y / cell);
      if (e < f1) { f2 = f1; f1 = e; } else if (e < f2) f2 = e;
    }
    d[i] = 255 * smooth(0.2, 0.8, fbm(x / S * 4, y / S * 4, 5, 4));
    d[i + 1] = 255 * smooth(0.15, 0.85, fbm(x / S * 16 + 5, y / S * 16 + 9, 4, 16));
    d[i + 2] = 255 * (1 - smooth(0, 0.42, f2 - f1));
    d[i + 3] = 255 * noise(x / S * 64, y / S * 64, 64);
  }
  return (noiseTex = dataTexture(d, S));
}

let waveTex = null;
/** Kachelbare kleine Wellen: RG = Neigung, A = Höhe */
export function waveTexture() {
  if (waveTex) return waveTex;
  const S = 256, r = seeded(5), H = new Float32Array(S * S);
  for (let n = 0; n < 46; n++) {
    const kmag = 2 + r() ** 1.7 * 26, a = r() * 6.283;
    const kx = Math.round(Math.cos(a) * kmag), ky = Math.round(Math.sin(a) * kmag), k = Math.hypot(kx, ky);
    if (!k) continue;
    const amp = k ** -1.15, ph = r() * 6.283;
    for (let y = 0; y < S; y++) {
      const py = ky * y / S * 6.283185 + ph;
      for (let x = 0; x < S; x++) {
        // spitze Kämme, runde Täler
        const s = Math.sin(kx * x / S * 6.283185 + py);
        H[y * S + x] += amp * (1 - 2 * Math.abs(s) ** 1.25);
      }
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const h of H) { if (h < lo) lo = h; if (h > hi) hi = h; }
  const d = new Uint8Array(S * S * 4), at = (x, y) => (H[((y + S) % S) * S + ((x + S) % S)] - lo) / (hi - lo);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    d[i] = 127.5 + 127 * Math.max(-1, Math.min(1, (at(x + 1, y) - at(x - 1, y)) * 7));
    d[i + 1] = 127.5 + 127 * Math.max(-1, Math.min(1, (at(x, y + 1) - at(x, y - 1)) * 7));
    d[i + 2] = 255; d[i + 3] = 255 * at(x, y);
  }
  return (waveTex = dataTexture(d, S));
}

/** Leinwand bemalen und als Textur zurückgeben */
export function paint(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
/** Körnung und Flecken über eine Fläche legen */
export function grain(g, x, y, w, h, rnd, n, alpha, colors = ['0,0,0', '255,255,255']) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(${colors[Math.floor(rnd() * colors.length)]},${rnd() * alpha})`;
    const s = 1 + rnd() * 3;
    g.fillRect(x + rnd() * w, y + rnd() * h, s, s);
  }
}

// ---- Geometrie-Baukasten -------------------------------------------------
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vN = new THREE.Vector3(), col = new THREE.Color();
/**
 * Sammelt Flächen, Kisten, Zylinder usw. in EINER Geometrie. So wird eine
 * ganze Stadt oder ein ganzer Schiffsrumpf mit einem Zeichenaufruf fertig.
 * cells: Name -> [u0, v0, u1, v1] im Texturatlas (v von unten).
 */
export class Builder {
  constructor(cells = {}) { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; this.cells = cells; this.m = new THREE.Matrix4(); }
  /** Lage der nächsten Teile: Position und Drehung um die Hochachse */
  at(x = 0, y = 0, z = 0, rot = 0, s = 1) { this.m.makeRotationY(rot).scale(vA.set(s, s, s)).setPosition(x, y, z); return this; }
  tri3(pts, uvs, color, normals) {
    const base = this.p.length / 3;
    const w = pts.map(p => new THREE.Vector3(...p).applyMatrix4(this.m));
    vN.copy(vA.copy(w[1]).sub(w[0]).cross(vB.copy(w[2]).sub(w[0]))).normalize();
    if (!(vN.lengthSq() > 0.5)) vN.set(0, 1, 0);
    col.set(color);
    w.forEach((p, k) => {
      this.p.push(p.x, p.y, p.z);
      if (normals) { vA.set(...normals[k]).transformDirection(this.m); this.n.push(vA.x, vA.y, vA.z); } else this.n.push(vN.x, vN.y, vN.z);
      this.u.push(uvs[k][0], uvs[k][1]); this.c.push(col.r, col.g, col.b);
    });
    for (let k = 2; k < w.length; k++) this.i.push(base, base + k - 1, base + k);
    return this;
  }
  /** Viereck gegen den Uhrzeigersinn: unten links, unten rechts, oben rechts, oben links */
  quad(a, b, c, d, cell, color = '#fff', normals) {
    const [u0, v0, u1, v1] = this.cells[cell] ?? [0, 0, 1, 1];
    return this.tri3([a, b, c, d], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], color, normals);
  }
  tri(a, b, c, cell, color = '#fff') {
    const [u0, v0, u1, v1] = this.cells[cell] ?? [0, 0, 1, 1];
    return this.tri3([a, b, c], [[u0, v0], [u1, v0], [(u0 + u1) / 2, v1]], color);
  }
  /** Kiste, y = Unterkante. top: eigene Zelle für die Oberseite */
  box(x, y, z, w, h, d, cell, color = '#fff', top = cell, topColor = color) {
    const a = x - w / 2, b = x + w / 2, e = z - d / 2, f = z + d / 2, t = y + h;
    this.quad([a, y, f], [b, y, f], [b, t, f], [a, t, f], cell, color);
    this.quad([b, y, e], [a, y, e], [a, t, e], [b, t, e], cell, color);
    this.quad([b, y, f], [b, y, e], [b, t, e], [b, t, f], cell, color);
    this.quad([a, y, e], [a, y, f], [a, t, f], [a, t, e], cell, color);
    return this.quad([a, t, f], [b, t, f], [b, t, e], [a, t, e], top, topColor);
  }
  /** Rundes Rohr von a nach b mit Radius r0 (Anfang) und r1 (Ende), optional mit Deckel */
  tube(a, b, r0, r1, seg, cell, color = '#fff', cap = false) {
    const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A).normalize();
    const X = new THREE.Vector3(Math.abs(D.y) > 0.9 ? 1 : 0, Math.abs(D.y) > 0.9 ? 0 : 1, 0).cross(D).normalize(), Y = D.clone().cross(X);
    const dir = k => { const w = k / seg * Math.PI * 2, c = Math.cos(w), s = Math.sin(w); return [X.x * c + Y.x * s, X.y * c + Y.y * s, X.z * c + Y.z * s]; };
    const pt = (o, n, r) => [o[0] + n[0] * r, o[1] + n[1] * r, o[2] + n[2] * r];
    const ring = [];
    for (let k = 0; k < seg; k++) {
      const n0 = dir(k), n1 = dir(k + 1);
      this.quad(pt(a, n0, r0), pt(a, n1, r0), pt(b, n1, r1), pt(b, n0, r1), cell, color, [n0, n1, n1, n0]);
      ring.push(pt(b, n0, r1));
    }
    if (cap) { const [u0, v0, u1, v1] = this.cells[cell] ?? [0, 0, 1, 1], m = [(u0 + u1) / 2, (v0 + v1) / 2]; this.tri3(ring, ring.map(() => m), color); }
    return this;
  }
  /** Fertige Geometrie. Danach ist der Baukasten leer. */
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    this.p = []; this.n = []; this.u = []; this.c = []; this.i = [];
    return g;
  }
}
