// =====================================================================
// COMIC-STIL: alles, was die Szene wie gemalt aussehen lässt.
//
// So funktioniert der Umschalter: Jedes Material bekommt mit dress() das
// Shader-Kennwort COMIC oder verliert es wieder. Die Lichtberechnung von
// Three.js wird hier einmal erweitert und rechnet mit COMIC in klaren
// Licht- und Schattenstufen. Neue Modelle brauchen dafür nichts Eigenes.
// Wasser, Himmel, Boden und Effekte haben eigene Zweige (#ifdef COMIC).
// =====================================================================

import * as THREE from 'three';
import { paint, seeded } from './common.js';

/** Licht und Himmel je Stil. Wetter (weather3d.js) mischt davon ausgehend */
export const MOODS = {
  klassisch: {
    toneMapping: THREE.ACESFilmicToneMapping, exposure: 1.12, environment: 0.45,
    sun: '#ffe6bf', sunPower: 3.3, sky: '#d8ecff', ground: '#4a5a48', hemi: 1.15,
    fair: { horizon: '#c3dfe6', zenith: '#2f78b8' }, storm: { horizon: '#6f7d84', zenith: '#2f3a43' }, calm: '#dde3dc',
  },
  comic: {
    toneMapping: THREE.NeutralToneMapping, exposure: 1, environment: 0.15,
    sun: '#fff0cc', sunPower: 3.1, sky: '#b9d3ff', ground: '#8f7fc4', hemi: 1.5,
    fair: { horizon: '#b4e6f4', zenith: '#1f78d1' }, storm: { horizon: '#75849c', zenith: '#333d63' }, calm: '#f0e6cf',
  },
};

// ---- Licht in Stufen ------------------------------------------------------
const RAMP = /* glsl */`
#ifdef COMIC
  // Schatten, Halbton, Licht: mit schmalem Übergang, damit die Kanten nicht flimmern
  float comicRamp(float l) { return smoothstep(0.03, 0.13, l) * 0.6 + smoothstep(0.46, 0.58, l) * 0.4; }
  vec3 comicColor(vec3 c) { return max(vec3(0.0), mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.18)); }
#endif
`;
const DOT = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );';
const LIT = `${DOT}
#ifdef COMIC
  dotNL = comicRamp(dotNL);
#endif`;
const VIVID = `#ifdef COMIC
  material.diffuseColor = comicColor(material.diffuseColor);
#endif`;
const C = THREE.ShaderChunk;
C.lights_lambert_pars_fragment = RAMP + C.lights_lambert_pars_fragment.replace(DOT, LIT);
C.lights_physical_pars_fragment = RAMP + C.lights_physical_pars_fragment.replace(`${DOT}\n\tvec3 irradiance`, `${LIT}\n\tvec3 irradiance`)
  .replace('reflectedLight.directSpecular += irradiance * specularBRDF', '#ifdef COMIC\n  specularBRDF = vec3(0.0);\n#endif\n  reflectedLight.directSpecular += irradiance * specularBRDF');
C.lights_lambert_fragment += `\n${VIVID}\n`;
C.lights_physical_fragment = C.lights_physical_fragment.replace('material.diffuseColor = diffuseColor.rgb;', `
#ifdef COMIC
  diffuseColor.rgb = comicColor(diffuseColor.rgb);
#endif
  material.diffuseColor = diffuseColor.rgb;`);

let comic = false;
/** Gilt ab jetzt für alles, was dress() anfasst */
export const setComic = on => { comic = on; };
export const isComic = () => comic;

export function dressMaterial(m) {
  if (!m || comic === (m.defines?.COMIC !== undefined)) return;
  m.defines = { ...m.defines };
  if (comic) m.defines.COMIC = ''; else delete m.defines.COMIC;
  m.needsUpdate = true;
}
/** Alle Materialien unter root auf den gewählten Stil bringen */
export function dress(root) {
  root.traverse(o => { if (o.material) for (const m of [].concat(o.material)) dressMaterial(m); });
}

// ---- Gezeichnete Ballen: Wolken und Pulverdampf ------------------------------
/**
 * Ballen aus Kreisen [x, y, r] mit drei Farbtönen: Schatten unten, Licht oben links.
 * base: Unterkante, darunter wird flach abgeschnitten
 */
function puffs(g, circles, [shade, mid, light], base = null) {
  const dot = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); };
  g.save();
  if (base != null) { g.beginPath(); g.rect(-1e4, -1e4, 2e4, 1e4 + base); g.clip(); }
  g.fillStyle = shade; for (const [x, y, r] of circles) dot(x, y, r);
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = mid; for (const [x, y, r] of circles) dot(x - r * 0.12, y - r * 0.24, r * 0.9);
  g.fillStyle = light; for (const [x, y, r] of circles) dot(x - r * 0.2, y - r * 0.42, r * 0.7);
  g.restore();
}

let clouds = null;
/** Wolkenband rund um den Horizont. Kachelt waagerecht, unten = Horizont */
export function cloudTexture() {
  if (clouds) return clouds;
  const W = 2048, H = 512, r = seeded(44), tmp = document.createElement('canvas');
  tmp.width = 720; tmp.height = 300;
  const t = tmp.getContext('2d');
  clouds = paint(W, H, g => {
    // Ferne kleine Wolken zuerst, dann die großen davor
    const list = Array.from({ length: 22 }, (_, i) => {
      const big = i >= 13;
      return { x: (big ? (i - 13) / 9 : i / 13) * W + r() * 110, base: H - (big ? 95 + r() * 290 : 18 + r() * 45), w: big ? 95 + r() * 125 : 40 + r() * 60, big };
    });
    for (const c of list) {
      t.clearRect(0, 0, 720, 300);
      const n = Math.round(6 + c.w / 22), circles = [];
      for (let k = 0; k < n; k++) {
        const u = (k + 0.5) / n * 2 - 1, hump = Math.sqrt(1 - u * u * 0.92);
        const q = c.w * (0.13 + 0.17 * hump) * (0.8 + r() * 0.45);
        circles.push([360 + u * c.w * 0.88, 250 - q * 0.45 - hump * c.w * 0.2 * r(), q]);
      }
      puffs(t, circles, c.big ? ['#a3bfe3', '#dbe9f8', '#ffffff'] : ['#b3d3ea', '#d6ebf6', '#f3fbff'], 250);
      for (const wrap of [-W, 0, W]) g.drawImage(tmp, c.x - 360 + wrap, c.base - 250);
    }
  });
  clouds.wrapS = THREE.RepeatWrapping;
  clouds.generateMipmaps = false; clouds.minFilter = THREE.LinearFilter;      // sonst entsteht eine Naht, wo die Kachel umbricht
  return clouds;
}

let strokes = null;
/**
 * Gezeichnete Wellen, kachelbar. x = Laufrichtung, y = längs der Kämme.
 * Rot: lange Striche, Grün: weiße Schaumbögen
 */
export function strokeTexture() {
  if (strokes) return strokes;
  const S = 1024, r = seeded(63);
  strokes = paint(S, S, g => {
    g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.globalCompositeOperation = 'lighter';
    // Sichel: in der Mitte dick, an den Enden spitz, nach vorn gewölbt
    const arc = (x, y, len, bow, thick, color) => {
      g.fillStyle = color;
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        const cx = x + ox, cy = y + oy;
        if (cx < -90 || cx > S + 90 || cy < -160 || cy > S + 160) continue;
        g.beginPath(); g.moveTo(cx, cy - len / 2);
        g.quadraticCurveTo(cx + bow * 2 + thick, cy, cx, cy + len / 2);
        g.quadraticCurveTo(cx + bow * 2 - thick, cy, cx, cy - len / 2);
        g.fill();
      }
    };
    // Auf einem verwackelten Raster, damit die Striche gleichmäßig verteilt sind
    const N = 9;
    for (let i = 0; i < N * N; i++) {
      const x = (i % N + 0.15 + r() * 0.7) * S / N, y = (Math.floor(i / N) + 0.15 + r() * 0.7) * S / N, len = 70 + r() * 110;
      arc(x, y, len, 6 + r() * 12, 7 + r() * 5, '#ff0000');
      if (r() < 0.6) arc(x - 16 - r() * 8, y + (r() - 0.5) * len * 0.7, len * 0.45, 5, 6, '#ff0000');
      if (i % 3 === 0) { arc(x + 5, y, len * 0.75, 6 + r() * 8, 15 + r() * 9, '#00ff00'); arc(x - 15, y + len * 0.2, len * 0.3, 4, 9, '#00ff00'); }
    }
  });
  strokes.colorSpace = THREE.NoColorSpace; strokes.wrapS = strokes.wrapT = THREE.RepeatWrapping; strokes.anisotropy = 8;
  return strokes;
}

/** 4 x 2 Bilder für die Effekte: Ballen, Punkt, Splitter, Fontäne, Stern, Flamme */
export function comicSheet() {
  return paint(1024, 512, g => {
    const S = 256, r = seeded(17), cell = (i, j, fn) => {
      const c = document.createElement('canvas'); c.width = c.height = S;
      const q = c.getContext('2d'); q.translate(S / 2, S / 2); fn(q); g.drawImage(c, i * S, j * S);
    };
    cell(0, 0, q => {
      const l = [[0, 0, 66]];
      for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283 + r() * 0.4, d = 50 + r() * 16; l.push([Math.cos(a) * d, Math.sin(a) * d, 36 + r() * 18]); }
      puffs(q, l, ['#a9a6c6', '#dedceb', '#ffffff']);
    });
    cell(1, 0, q => { q.fillStyle = '#fff'; q.beginPath(); q.arc(0, 0, 70, 0, 6.3); q.fill(); });
    cell(2, 0, q => { q.fillStyle = '#fff'; q.beginPath(); q.moveTo(-118, 0); q.lineTo(-60, -20); q.lineTo(116, -9); q.lineTo(70, 20); q.closePath(); q.fill(); q.fillStyle = '#a9a0a8'; q.beginPath(); q.moveTo(-118, 0); q.lineTo(116, -9); q.lineTo(70, 20); q.closePath(); q.fill(); });
    cell(3, 0, q => {
      // Fontäne: Strahlen, die sich oben zu Tropfen auflösen
      const jet = (x, top, w) => { q.beginPath(); q.moveTo(x * 0.25 - w, 124); q.quadraticCurveTo(x * 0.45 - w, 20, x - w * 0.5, top); q.arc(x, top, w * 0.55, Math.PI, 0); q.quadraticCurveTo(x * 0.45 + w, 20, x * 0.25 + w, 124); q.fill(); };
      q.fillStyle = '#9fd4ea'; for (const [x, t, w] of [[-62, -20, 17], [62, -8, 17], [-30, -66, 20], [32, -58, 20]]) jet(x, t, w);
      q.fillStyle = '#ffffff'; for (const [x, t, w] of [[-46, -34, 9], [48, -26, 9], [0, -92, 19], [-18, -58, 10]]) jet(x, t, w);
      for (const [x, y, s] of [[-84, -54, 8], [86, -40, 7], [-44, -98, 8], [46, -92, 9], [10, -118, 6]]) { q.beginPath(); q.arc(x, y, s, 0, 6.3); q.fill(); }
    });
    cell(0, 1, q => {
      // Mündungsfeuer als gezackter Stern
      const star = (R, k, c) => { q.fillStyle = c; q.beginPath(); for (let i = 0; i < 20; i++) { const a = i / 20 * 6.283, d = i % 2 ? R * k : R * (i % 4 ? 0.78 : 1); q.lineTo(Math.cos(a) * d, Math.sin(a) * d); } q.closePath(); q.fill(); };
      star(124, 0.5, '#ff9a2e'); star(96, 0.5, '#ffd84a'); star(58, 0.6, '#fffbe0');
    });
    cell(1, 1, q => {
      const flame = (s, c) => { q.fillStyle = c; q.beginPath(); q.moveTo(0, 112); q.bezierCurveTo(-96 * s, 104, -84 * s, 10, -34 * s, 112 - 160 * s); q.quadraticCurveTo(-22 * s, 112 - 110 * s, 2, 112 - 226 * s); q.bezierCurveTo(20 * s, 112 - 130 * s, 100 * s, 60, 0, 112); q.fill(); };
      flame(1, '#ff6a1c'); flame(0.72, '#ffb52e'); flame(0.42, '#fff0a0');
    });
  });
}
