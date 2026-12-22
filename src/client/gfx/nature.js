// =====================================================================
// GELÄNDE UND PFLANZEN: Boden-Material (Sand, Gras, Fels, Felder, Pflaster),
// Laubbäume, Palmen und Büsche als Instanzen mit gemalten Blättern.
// =====================================================================

import * as THREE from 'three';
import { paint, seeded, noiseTexture } from './common.js';
import { CLOUD_GLSL } from './water.js';

/** Boden im Comic-Stil: Farbflächen mit klaren Rändern statt feiner Körnung */
const COMIC_GROUND = /* glsl */`
        vec2 p = vW.xz;
        vec4 na = texture2D(uNoise, p / 260.0), nb = texture2D(uNoise, p / 70.0);
        float t = vG.x + (na.g - 0.5) * 16.0 + (nb.g - 0.5) * 7.0;
        #define CUT(e, x, k) smoothstep((e) - (k), (e) + (k), x)
        vec3 sand = mix(vec3(0.72, 0.52, 0.27), vec3(0.93, 0.76, 0.45), CUT(5.0, vG.x + nb.r * 4.0, 0.6));
        sand = mix(sand, vec3(1.0, 0.86, 0.58), CUT(0.60, nb.g, 0.02) * step(6.0, vG.x));
        vec3 fresh = mix(uGrass, vec3(0.23, 0.50, 0.08), 0.45) * 1.15;
        vec3 grass = mix(fresh * vec3(0.74, 0.80, 0.80), fresh, CUT(0.42, nb.r * 0.6 + na.r * 0.4, 0.015));
        grass = mix(grass, fresh * vec3(1.45, 1.22, 1.0), CUT(0.70, nb.r * 0.7 + na.r * 0.3, 0.015));
        grass = mix(vec3(0.46, 0.55, 0.12), grass, CUT(30.0, t, 1.0));
        grass = mix(grass, fresh * vec3(0.42, 0.56, 0.55), CUT(0.45, vG.w, 0.12));
        vec3 col = mix(sand, grass, CUT(20.0, t, 0.8));
        // Felder: breite Reihen, jede Parzelle in einem Ton
        vec2 cellId = floor(p / 64.0);
        float turn = step(0.5, fract(sin(dot(cellId, vec2(12.9, 78.2))) * 437.5)), tone = fract(sin(dot(cellId, vec2(39.3, 11.1))) * 273.1);
        vec2 inCell = abs(fract(p / 64.0) - 0.5);
        float row = CUT(0.0, sin(mix(p.x, p.y, turn) * 0.9), 0.25);
        vec3 crop = tone < 0.35 ? vec3(0.34, 0.52, 0.08) : tone < 0.65 ? vec3(0.86, 0.62, 0.14) : vec3(0.18, 0.42, 0.10);
        vec3 field = mix(crop * vec3(0.62, 0.58, 0.60), crop, row);
        field = mix(field, vec3(0.40, 0.50, 0.14), CUT(0.465, max(inCell.x, inCell.y), 0.008));
        col = mix(col, field, CUT(0.5, vG.z, 0.04));
        // Fels: breite Schichten
        float slope = 1.0 - normalize(vWN).y + (nb.g - 0.5) * 0.18;
        float strata = sin(vW.y * 0.34 + nb.r * 5.0);
        vec3 rock = mix(vec3(0.40, 0.31, 0.29), vec3(0.60, 0.48, 0.38), CUT(-0.1, strata, 0.10));
        rock = mix(rock, vec3(0.78, 0.66, 0.50), CUT(0.72, strata, 0.08));
        col = mix(col, rock, CUT(0.31, slope, 0.015) * step(1.0, vG.x));
        // Stadt: heller Weg mit Grasinseln
        float town = CUT(0.5, vG.y + (nb.g - 0.5) * 0.4, 0.03);
        vec3 pave = mix(vec3(0.56, 0.41, 0.26), vec3(0.70, 0.54, 0.35), CUT(0.5, nb.g, 0.02));
        float green = CUT(0.56, texture2D(uNoise, p / 120.0 + 0.6).g, 0.02) * smoothstep(30.0, 40.0, vG.x);
        col = mix(col, mix(pave, fresh * 0.95, green), town);
        col = mix(col, vec3(0.62, 0.80, 0.56), smoothstep(0.0, -10.0, vG.x));
        diffuseColor.rgb = col * cloudShade(p, uTime);`;

/** Uniforms, die alle Pflanzen und der Boden teilen (Zeit und Wind) */
export const shared = { uTime: { value: 0 }, uWind: { value: new THREE.Vector2(1, 0) }, uNoise: { value: noiseTexture() } };

/**
 * Boden. Attribut aGround = (Abstand zum Ufer, Stadt, Feld, Wald).
 * Die Mischung passiert je Bildpunkt, so bleiben die Ränder scharf und natürlich.
 */
export function groundMaterial(grass, comic = false) {
  const m = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, shared, { uGrass: { value: new THREE.Color(grass) } });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aGround; varying vec4 vG; varying vec3 vW; varying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = aGround; vW = position; vWN = normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vG; varying vec3 vW; varying vec3 vWN;
        uniform sampler2D uNoise; uniform vec3 uGrass; uniform float uTime;
        ${CLOUD_GLSL}`)
      .replace('#include <color_fragment>', comic ? COMIC_GROUND : `
        vec2 p = vW.xz;
        vec4 na = texture2D(uNoise, p / 260.0), nb = texture2D(uNoise, p / 47.0), nc = texture2D(uNoise, p / 15.0);
        float rough = nb.g * 0.6 + nc.g * 0.4;
        float t = vG.x + (na.g - 0.5) * 16.0 + (nb.g - 0.5) * 9.0;
        vec3 sand = mix(vec3(0.60, 0.46, 0.26), vec3(0.80, 0.68, 0.45), rough) * mix(0.62, 1.0, smoothstep(-1.0, 7.0, vG.x + nb.r * 4.0));
        vec3 grassA = uGrass * mix(0.62, 1.25, rough);
        vec3 dry = vec3(0.34, 0.31, 0.10) * mix(0.75, 1.2, rough);
        vec3 grass = mix(grassA, dry, smoothstep(0.55, 0.9, na.r) * 0.55 + (1.0 - smoothstep(20.0, 60.0, t)) * 0.4);
        grass = mix(grass, uGrass * vec3(0.32, 0.42, 0.34) * mix(0.7, 1.2, nc.g), vG.w * 0.85);
        vec3 col = mix(sand, grass, smoothstep(17.0, 25.0, t));
        // Felder: Reihen mit dunkler Erde dazwischen, Parzellen in verschiedenen Tönen
        vec2 cellId = floor(p / 64.0);
        float turn = step(0.5, fract(sin(dot(cellId, vec2(12.9, 78.2))) * 437.5));
        float tone = fract(sin(dot(cellId, vec2(39.3, 11.1))) * 273.1);
        vec2 inCell = abs(fract(p / 64.0) - 0.5);
        float row = smoothstep(0.15, 0.55, 0.5 + 0.5 * sin(mix(p.x, p.y, turn) * 1.35));
        vec3 crop = mix(vec3(0.20, 0.33, 0.07), mix(vec3(0.42, 0.34, 0.11), vec3(0.11, 0.25, 0.05), step(0.55, tone)), step(0.3, tone));
        vec3 field = mix(vec3(0.17, 0.11, 0.05), crop, row * mix(0.75, 1.0, rough));
        field = mix(field, vec3(0.26, 0.27, 0.10), smoothstep(0.455, 0.475, max(inCell.x, inCell.y)));
        col = mix(col, field, smoothstep(0.45, 0.55, vG.z));
        // Fels an steilen Hängen
        float slope = 1.0 - normalize(vWN).y + (nb.g - 0.5) * 0.16;
        float strata = 0.5 + 0.5 * sin(vW.y * 0.55 + nb.r * 7.0);
        vec3 rock = mix(vec3(0.20, 0.17, 0.13), vec3(0.42, 0.37, 0.29), rough * 0.65 + strata * 0.35);
        col = mix(col, rock, smoothstep(0.24, 0.36, slope) * step(1.0, vG.x));
        // Stadt: festgetretener Boden und Pflaster
        float town = smoothstep(0.35, 0.65, vG.y + (nb.g - 0.5) * 0.45);
        vec3 pave = mix(vec3(0.25, 0.18, 0.11), vec3(0.42, 0.33, 0.22), rough) * (0.82 + 0.25 * texture2D(uNoise, p / 40.0).b);
        // Gärten und Grasflecken zwischen den Häusern
        float green = smoothstep(0.50, 0.62, texture2D(uNoise, p / 120.0 + 0.6).g) * smoothstep(30.0, 60.0, vG.x);
        col = mix(col, mix(pave, mix(grassA, dry, 0.35) * 0.85, green * 0.85), town * 0.94);
        // Unter Wasser: Farbe wie das flache Wasser
        col = mix(col, vec3(0.40, 0.52, 0.36), smoothstep(0.0, -10.0, vG.x));
        diffuseColor.rgb = col * cloudShade(p, uTime);`)
      .replace('#include <normal_fragment_maps>', comic ? '' : `
        vec2 bump = (texture2D(uNoise, vW.xz / 60.0 + 0.004).rg - texture2D(uNoise, vW.xz / 60.0 - 0.004).rg) + (texture2D(uNoise, vW.xz / 21.0 + 0.006).gg - texture2D(uNoise, vW.xz / 21.0 - 0.006).gr) * 0.4;
        normal = normalize(normal + (viewMatrix * vec4(bump.x, 0.0, bump.y, 0.0)).xyz * 0.9 * (1.0 - vG.y));`);
  };
  m.customProgramCacheKey = () => 'boden' + comic;
  return m;
}

// ---- Blätter-Atlas: links Laubbüschel, rechts unten Palmwedel, rechts oben volle Fläche --------
const LEAF = [0.004, 0.004, 0.496, 0.996], FROND = [0.504, 0.01, 0.996, 0.49], SOLID = [0.7, 0.7, 0.8, 0.8];
const atlases = {};
/** comic: wenige große Blätter in drei Tönen statt vieler kleiner */
function leafAtlas(comic) {
  return (atlases[comic] ??= paint(512, 256, (g, w, h) => {
    const r = seeded(21);
    g.fillStyle = '#fff'; g.fillRect(256, 0, 256, 124);
    // Laubbüschel: viele kleine Blätter, innen dunkel, außen hell
    if (comic) for (let i = 0; i < 90; i++) {
      const k = i / 90, a = r() * 6.283, d = Math.sqrt(1 - k * 0.92) * 98 * Math.sqrt(0.15 + 0.85 * r()), L = k < 0.4 ? 150 : k < 0.75 ? 200 : 245;
      g.fillStyle = `rgb(${L * 0.94 | 0},${L},${L * 0.78 | 0})`;
      g.beginPath(); g.ellipse(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 27, 19, a, 0, 6.283); g.fill();
    } else for (let i = 0; i < 620; i++) {
      const a = r() * 6.283, d = Math.sqrt(1 - i / 620 * 0.9) * 112 * Math.sqrt(0.2 + 0.8 * r());
      const x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d, L = 105 + 130 * (i / 620) * (0.6 + 0.4 * r());
      g.fillStyle = `rgb(${L * (0.86 + r() * 0.14) | 0},${L | 0},${L * 0.72 | 0})`;
      g.beginPath(); g.ellipse(x, y, 11, 5, r() * 6.283, 0, 6.283); g.fill();
    }
    // Palmwedel: Mittelrippe mit schrägen Fiedern
    g.save(); g.translate(258, 192);
    for (let i = 0; i < 60; i++) {
      const x = i / 60 * 246, len = 54 * Math.sin(Math.PI * Math.min(1, 0.14 + 0.86 * (i / 60)) ** 0.8) + 4;
      for (const s of [-1, 1]) {
        const L = 150 + r() * 95;
        g.strokeStyle = `rgb(${L * 0.9 | 0},${L | 0},${L * 0.66 | 0})`; g.lineWidth = 4.4;
        g.beginPath(); g.moveTo(x, 0); g.quadraticCurveTo(x + len * 0.35, s * len * 0.55, x + len * 0.55, s * len); g.stroke();
      }
    }
    g.strokeStyle = '#d8d59a'; g.lineWidth = 5; g.beginPath(); g.moveTo(0, 0); g.lineTo(246, 0); g.stroke();
    g.restore();
  }));
}

/** Sammelt Flächen mit frei gewählten Normalen (weiche, runde Beleuchtung) */
function cards() {
  const p = [], n = [], u = [], c = [], ix = [];
  return {
    quad(pts, nrm, [u0, v0, u1, v1], cols) {
      const b = p.length / 3;
      pts.forEach((q, i) => { p.push(...q); n.push(...nrm[i]); c.push(...cols[i]); });
      u.push(u0, v0, u1, v0, u1, v1, u0, v1); ix.push(b, b + 1, b + 2, b, b + 2, b + 3);
    },
    geo() {
      const g = new THREE.BufferGeometry();
      for (const [k, a, s] of [['position', p, 3], ['normal', n, 3], ['uv', u, 2], ['color', c, 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, s));
      g.setIndex(ix); return g;
    },
  };
}
const nrm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
const BARK = [0.16, 0.10, 0.055];
function trunk(k, path, seg) {
  for (let i = 0; i < path.length - 1; i++) for (let s = 0; s < seg; s++) {
    const pt = (q, w) => [q[0] + Math.cos(w) * q[3], q[1], q[2] + Math.sin(w) * q[3]], w0 = s / seg * 6.283, w1 = (s + 1) / seg * 6.283;
    const a = [Math.cos(w0), 0.2, Math.sin(w0)], b = [Math.cos(w1), 0.2, Math.sin(w1)];
    k.quad([pt(path[i], w1), pt(path[i], w0), pt(path[i + 1], w0), pt(path[i + 1], w1)], [b, a, a, b], SOLID, Array(4).fill(BARK));
  }
}

/** Laubbaum: n Blattbüschel auf einer Krone, Normalen zeigen von der Kronenmitte weg */
export function treeGeometry(seed, n, { h = 15, r = 7.5, flat = 0.75, bush = false } = {}) {
  const k = cards(), R = seeded(seed), cy = bush ? r * 0.35 : h - r * flat * 0.8;
  if (!bush) trunk(k, [[0, -2, 0, 1.1], [0.3, cy, 0.2, 0.7]], 5);
  for (let i = 0; i < n; i++) {
    // gleichmäßig über die Halbkugel verteilt (goldener Winkel)
    const y = 1 - (i + 0.5) / n * 1.35, a = i * 2.39996 + R() * 0.7, s = Math.sqrt(Math.max(0, 1 - y * y));
    const rad = r * (0.62 + 0.16 * R()), o = [Math.cos(a) * s * rad, cy + y * rad * flat, Math.sin(a) * s * rad];
    const dir = nrm([Math.cos(a) * s, y + 0.25, Math.sin(a) * s]);
    const X = nrm([-dir[2] + (R() - 0.5) * 0.6, (R() - 0.5) * 0.5, dir[0] + (R() - 0.5) * 0.6]);
    const Y = nrm([dir[1] * X[2] - dir[2] * X[1], dir[2] * X[0] - dir[0] * X[2], dir[0] * X[1] - dir[1] * X[0]]).map(v => -v);
    const e = r * (n < 12 ? 0.8 : 0.62) * (0.85 + 0.35 * R());
    const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => o.map((v, j) => v + X[j] * sx * e + Y[j] * sy * e));
    const ns = pts.map(q => nrm([q[0] / r, (q[1] - cy) / (r * flat) + 0.35, q[2] / r]));
    k.quad(pts, ns, LEAF, pts.map(q => { const l = 0.42 + 0.68 * Math.min(1, Math.max(0, (q[1] - cy + r * flat) / (2 * r * flat))); return [l, l, l]; }));
  }
  return k.geo();
}

/** Palme: gebogener Stamm und hängende Wedel */
export function palmGeometry(seed, fronds) {
  const k = cards(), R = seeded(seed), H = 16 + R() * 4, lean = 3 + R() * 3;
  const at = t => [lean * t * t, H * t - 1, 0, 0.75 - 0.35 * t];
  trunk(k, [0, 0.35, 0.7, 1].map(at), 5);
  const top = at(1);
  for (let i = 0; i < fronds; i++) {
    const a = i / fronds * 6.283 + R() * 0.5, L = 9 + R() * 2.5, up = 0.5 + R() * 0.5, W = 2.5, ca = Math.cos(a), sa = Math.sin(a), S = 3;
    const pt = (t, s) => { const d = L * t, y = top[1] + up * L * 0.55 * t - L * 0.75 * t * t - Math.abs(s) * 0.7; return [top[0] + ca * d - sa * s * W, y, sa * d + ca * s * W]; };
    for (let j = 0; j < S; j++) {
      const t0 = j / S, t1 = (j + 1) / S, [u0, v0, u1, v1] = FROND;
      const n0 = nrm([ca * t0, 1.1, sa * t0]), n1 = nrm([ca * t1, 0.8, sa * t1]), l0 = 0.6 + t0 * 0.4, l1 = 0.6 + t1 * 0.4;
      k.quad([pt(t0, -1), pt(t1, -1), pt(t1, 1), pt(t0, 1)], [n0, n1, n1, n0], [u0 + (u1 - u0) * t0, v0, u0 + (u1 - u0) * t1, v1], [[l0, l0, l0], [l1, l1, l1], [l1, l1, l1], [l0, l0, l0]]);
    }
  }
  return k.geo();
}

/** Ein Material für alle Pflanzen: gemalte Blätter, wiegt sich im Wind */
export function plantMaterial(sway, comic = false) {
  const m = new THREE.MeshLambertMaterial({ map: leafAtlas(comic), vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec2 uWind; varying vec2 vPos;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = instanceMatrix[3].xyz; vPos = ip.xz;
        ${sway ? 'transformed.xz += uWind * max(0.0, position.y - 3.0) * 0.022 * (1.0 + sin(uTime * 1.7 + ip.x * 0.05 + ip.z * 0.03) + 0.4 * sin(uTime * 4.1 + position.x + ip.z));' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D uNoise; uniform float uTime; varying vec2 vPos;\n${CLOUD_GLSL}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= cloudShade(vPos, uTime);')
      // Blätter sind von beiden Seiten gleich hell
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  m.customProgramCacheKey = () => 'pflanze' + sway;
  return m;
}
