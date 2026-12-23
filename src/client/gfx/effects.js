// =====================================================================
// EFFEKTE: Pulverdampf, Feuer, Splitter, Wasserfontänen und Schaum.
// Alle Partikel zusammen sind ein Zeichenaufruf, alle Schaumflecken auf
// dem Wasser ein zweiter. Dazu das Kielwasser hinter den Schiffen.
// =====================================================================

import * as THREE from 'three';
import { paint, seeded, fbm, clamp01, noiseTexture } from './common.js';
import { SWELL_GLSL } from './sea.js';
import { comicSheet, dressMaterial } from './comic.js';

const MAX = 1400, MAX_RINGS = 160, MAX_WAKE = 110;

/** 2 x 2 Bilder: Rauchballen, weicher Punkt, Splitter, Fontäne */
function sheet() {
  return paint(256, 256, g => {
    const S = 128, im = g.createImageData(S, S), put = (ox, oy, f) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const [l, a] = f(x / S * 2 - 1, y / S * 2 - 1, x, y), i = (y * S + x) * 4; im.data[i] = im.data[i + 1] = im.data[i + 2] = l * 255; im.data[i + 3] = clamp01(a) * 255; } g.putImageData(im, ox, oy); };
    put(0, 0, (x, y, i, j) => { const n = fbm(i / 26, j / 26, 4), m = fbm((i + 7) / 26, (j + 9) / 26, 4), r = Math.hypot(x, y); return [clamp01(0.82 - y * 0.2 - x * 0.12 + (n - m) * 1.1), clamp01((0.86 - r + (n - 0.5) * 0.75) * 1.35) ** 1.2 * clamp01((1 - r) * 4)]; });
    put(S, 0, (x, y) => [1, (1 - Math.hypot(x, y)) ** 1.6]);
    put(0, S, (x, y) => [0.8 + x * 0.2, Math.abs(y) < 0.16 * (1 - Math.abs(x)) + 0.04 && Math.abs(x) < 0.95 ? 1 : 0]);
    put(S, S, (x, y, i, j) => { const h = (1 - y) / 2, w = 0.16 + 0.5 * h * h + 0.12 * (1 - h), n = fbm(i / 13, j / 34, 3); return [0.85 + n * 0.15, (1 - Math.abs(x) / w) * 1.3 * clamp01(n * 1.9 - 0.15 - h * 0.45) * clamp01((1 - h) * 6)]; });
  });
}
const UVS = { puff: [0, 0.5], dot: [0.5, 0.5], chip: [0, 0], plume: [0.5, 0] };

/** tex, Farbe, Leuchten (1 = additiv), Deckkraft, wie sich die Größe über die Lebenszeit ändert */
const STYLE = {
  smoke: { tex: 'puff', color: '#f1ede4', glow: 0, op: k => 0.8 * Math.min(1, k * 14) * (1 - k) ** 1.4, size: p => p.r * 3 },
  dark: { tex: 'puff', color: '#3a342f', glow: 0, op: k => 0.62 * Math.min(1, k * 8) * (1 - k), size: p => p.r * 2.5 },
  chimney: { tex: 'puff', color: '#8f8a84', glow: 0, op: k => 0.42 * Math.min(1, k * 6) * (1 - k), size: p => p.r * 2.4 },
  spray: { tex: 'puff', color: '#eef7f7', glow: 0, op: k => 0.6 * (1 - k), size: p => p.r * 2 },
  flash: { tex: 'dot', color: '#ffb84d', glow: 1, op: k => 1.5 * (1 - k), size: (p, k) => p.r * 3.4 * (1 - k * 0.4) },
  fire: { tex: 'puff', color: '#ff7a22', glow: 0.85, op: k => 1.15 * (1 - k), size: (p, k) => p.r * 2.4 * (1 - k * 0.55) },
  ember: { tex: 'dot', color: '#ffb35a', glow: 1, op: k => 1 - k, size: () => 0.9 },
  drop: { tex: 'dot', color: '#eafafa', glow: 0, op: k => 0.95 * (1 - k * k), size: () => 1.5 },
  plume: { tex: 'plume', color: '#f2fbfb', glow: 0, op: k => 0.95 * (1 - k) ** 0.8, size: (p, k) => p.r * (0.35 + 1.1 * Math.sin(Math.PI * Math.min(1, k * 0.75 + 0.12))) },
  cloth: { tex: 'chip', color: '#efe6d0', glow: 0, op: k => 1 - k * k, size: () => 3, spin: 5 },
  splinter: { tex: 'chip', color: '#9a6a3a', glow: 0, op: k => 1 - k ** 3, size: p => p.r ?? 2.6, spin: 9 },
};

// Comic-Stil: gezeichnete Ballen, die am Ende schrumpfen statt zu verblassen
const COMIC_UVS = { puff: [0, 0.5], dot: [0.25, 0.5], chip: [0.5, 0.5], plume: [0.75, 0.5], star: [0, 0], flame: [0.25, 0] };
const hold = (k, from) => (k < from ? 1 : 1 - (k - from) / (1 - from));
const COMIC_STYLE = {
  ...STYLE,
  smoke: { tex: 'puff', color: '#fff8ea', glow: 0, op: k => Math.min(1, k * 25) * hold(k, 0.7), size: (p, k) => p.r * 3.5 * (0.45 + 0.55 * hold(k, 0.5)) },
  dark: { tex: 'puff', color: '#5c5663', glow: 0, op: k => 0.95 * Math.min(1, k * 12) * hold(k, 0.65), size: (p, k) => p.r * 2.5 * (0.4 + 0.6 * hold(k, 0.45)) },
  chimney: { tex: 'puff', color: '#d5d2df', glow: 0, op: k => 0.85 * Math.min(1, k * 8) * hold(k, 0.6), size: (p, k) => p.r * 1.9 * (0.35 + 0.65 * hold(k, 0.4)) },
  spray: { tex: 'puff', color: '#ffffff', glow: 0, op: k => 0.9 * hold(k, 0.5), size: p => p.r * 2 },
  flash: { tex: 'star', color: '#ffffff', glow: 0, op: k => hold(k, 0.6), size: (p, k) => p.r * 3.6 * (0.7 + 0.5 * k) },
  fire: { tex: 'flame', color: '#ffffff', glow: 0, op: k => hold(k, 0.7), size: (p, k) => p.r * 2.6 * (1 - k * 0.5), upright: true },
  ember: { tex: 'dot', color: '#ffc93a', glow: 0, op: () => 1, size: (p, k) => 1.3 * (1 - k) },
  drop: { tex: 'dot', color: '#ffffff', glow: 0, op: () => 1, size: (p, k) => 1.7 * (1 - k * 0.5) },
  plume: { ...STYLE.plume, color: '#ffffff', op: k => hold(k, 0.65) },
  splinter: { ...STYLE.splinter, color: '#c98a45' },
};
const colorsOf = styles => Object.fromEntries(Object.entries(styles).map(([k, s]) => [k, new THREE.Color(s.color)]));

export function createEffects(scene) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry(); geo.index = quad.index; geo.attributes.position = quad.attributes.position; geo.attributes.uv = quad.attributes.uv;
  const mk = (n, s) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * s), s); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const aPos = mk(MAX, 4), aCol = mk(MAX, 4), aTex = mk(MAX, 4);
  geo.setAttribute('aPos', aPos); geo.setAttribute('aCol', aCol); geo.setAttribute('aTex', aTex); geo.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { uMap: { value: null }, uCell: { value: new THREE.Vector2(0.5, 0.5) } },
    vertexShader: /* glsl */`
      uniform vec2 uCell; attribute vec4 aPos, aCol, aTex; varying vec2 vUv; varying vec4 vC; varying float vGlow;
      void main() {
        float c = cos(aTex.z), s = sin(aTex.z);
        vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
        mv.xy += mat2(c, s, -s, c) * position.xy * aPos.w;
        vUv = aTex.xy + (uv * 0.98 + 0.01) * uCell; vC = aCol; vGlow = aTex.w;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; varying vec2 vUv; varying vec4 vC; varying float vGlow;
      void main() {
        vec4 t = texture2D(uMap, vUv); float a = t.a * vC.a;
        if (a < 0.004) discard;
        // Leuchtende Partikel addieren Licht, die anderen decken ab
        gl_FragColor = vec4(vC.rgb * mix(t.rgb, vec3(1.0 + a), vGlow), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor = vec4(gl_FragColor.rgb * min(a, 1.0), min(a, 1.0) * (1.0 - vGlow));
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 10; scene.add(mesh);

  // Schaumringe und -flecken auf dem Wasser
  const rgeo = new THREE.InstancedBufferGeometry(); rgeo.index = quad.index; rgeo.attributes.position = quad.attributes.position; rgeo.attributes.uv = quad.attributes.uv;
  const rA = mk(MAX_RINGS, 4), rB = mk(MAX_RINGS, 2); rgeo.setAttribute('aRing', rA); rgeo.setAttribute('aKind', rB); rgeo.instanceCount = 0;
  const water = { uTime: { value: 0 }, uAmp: { value: 1 }, uNoise: { value: noiseTexture() } };
  const rmat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: water,
    vertexShader: /* glsl */`
      ${SWELL_GLSL} attribute vec4 aRing; attribute vec2 aKind; varying vec2 vQ; varying vec2 vW; varying vec2 vK;
      void main() { vQ = position.xy * 2.0; vW = aRing.xy + vQ * aRing.z; vK = vec2(aRing.w, aKind.x);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW.x, swell(aRing.xy).x + 0.45, vW.y, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uNoise; varying vec2 vQ; varying vec2 vW; varying vec2 vK;
      void main() {
        float r = length(vQ), n = texture2D(uNoise, vW / 12.0).b * 0.5 + texture2D(uNoise, vW / 7.0).g * 0.6;
        float ring = smoothstep(0.62, 0.86, r) * (1.0 - smoothstep(0.88, 1.0, r)), blot = (1.0 - smoothstep(0.2, 1.0, r));
        float a = mix(ring * (0.35 + n), blot * smoothstep(0.35, 0.8, n + blot * 0.35), vK.y) * vK.x;
      #ifdef COMIC
        a = smoothstep(0.28, 0.36, a) * 0.95;
        gl_FragColor = vec4(vec3(0.93, 0.98, 1.0), a);
      #else
        gl_FragColor = vec4(vec3(0.86, 0.93, 0.93), clamp(a, 0.0, 0.9));
      #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const rings = new THREE.Mesh(rgeo, rmat); rings.frustumCulled = false; rings.renderOrder = 3; scene.add(rings);

  const list = [], col = new THREE.Color(), rnd = seeded(1);
  let styles = STYLE, uvs = UVS, palette = colorsOf(STYLE), comic = false;
  const sheets = {};

  // ---- Kielwasser: Band je Schiff, Schaum im Shader ---------------------------------
  const wakes = {}, wakeMeshes = {}, spare = [];
  const wmat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: water,
    vertexShader: /* glsl */`
      ${SWELL_GLSL} attribute vec4 aW; varying vec4 vWk; varying vec2 vP;
      void main() { vWk = aW; vP = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4(position.x, swell(position.xz).x + 0.3, position.z, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uNoise; varying vec4 vWk; varying vec2 vP;      // quer (-1..1), Alter 0..1, Stärke, halbe Breite
      void main() {
        float x = abs(vWk.x), age = vWk.y;
        float n = texture2D(uNoise, vP / 23.0).b * 0.55 + texture2D(uNoise, vP / 11.0).g * 0.65;
        // Quirl in der Mitte, dazu die beiden Kämme der Bugwelle außen
        float core = (1.0 - smoothstep(0.0, 0.42 * (1.0 - age * 0.35), x)) * pow(1.0 - age, 1.4);
        float arm = smoothstep(0.62, 0.86, x) * (1.0 - smoothstep(0.88, 1.0, x)) * pow(1.0 - age, 1.8) * 0.75;
        float a = smoothstep(0.30 + age * 0.3, 0.85 + age * 0.15, n * (0.55 + core)) * core * 1.15 + arm * smoothstep(0.3, 0.9, n);
        // geglättetes Wasser im Fahrwasser schimmert heller
        vec3 c = mix(vec3(0.16, 0.42, 0.46), vec3(0.86, 0.93, 0.93), clamp(a * 2.0, 0.0, 1.0));
        a = max(a, 0.16 * (1.0 - smoothstep(0.2, 0.75, x)) * (1.0 - age));
      #ifdef COMIC
        n = texture2D(uNoise, vP / 52.0).b * 0.45 + texture2D(uNoise, vP / 85.0).g * 0.75;      // größere, ruhige Flocken
        // helles Fahrwasser mit weißen Schaumflocken, beides mit klarem Rand
        float white = smoothstep(0.34, 0.42, (core * (0.45 + n) + arm * (0.3 + n)) * vWk.z);
        float trail = (1.0 - smoothstep(0.50, 0.54, x + (n - 0.5) * 0.25)) * smoothstep(1.0, 0.6, age) * vWk.z * 0.4;
        gl_FragColor = vec4(mix(vec3(0.12, 0.52, 0.72), vec3(0.93, 0.98, 1.0), white), max(white * 0.95, trail));
      #else
        gl_FragColor = vec4(c, clamp(a * vWk.z, 0.0, 0.9));
      #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  function wakeMesh(id) {
    if (wakeMeshes[id]) return wakeMeshes[id];
    const m = spare.pop() ?? (() => {
      const g = new THREE.BufferGeometry(), ix = [];
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_WAKE * 6), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aW', new THREE.BufferAttribute(new Float32Array(MAX_WAKE * 8), 4).setUsage(THREE.DynamicDrawUsage));
      for (let i = 0; i < MAX_WAKE - 1; i++) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      g.setIndex(ix); const o = new THREE.Mesh(g, wmat); o.frustumCulled = false; o.renderOrder = 2; scene.add(o); return o;
    })();
    m.visible = true; return (wakeMeshes[id] = m);
  }
  let lastWake = -1;
  const LIFE = 11;

  return {
    meshes: [mesh, rings],
    /** Stil wechseln: andere Bilder und Farben, laufende Partikel ziehen mit um */
    setComic(on) {
      comic = on; styles = on ? COMIC_STYLE : STYLE; uvs = on ? COMIC_UVS : UVS; palette = colorsOf(styles);
      mat.uniforms.uMap.value = sheets[on] ??= on ? comicSheet() : sheet();
      mat.uniforms.uCell.value.set(on ? 0.25 : 0.5, 0.5);
      for (const m of [mat, rmat, wmat]) dressMaterial(m);
    },
    get count() { return list.length; },
    /** Partikel hinzufügen. x/y = Sim-Ebene, h = Höhe */
    spawn(p, density = 1) {
      if (p.k !== 'ring' && p.k !== 'foam' && p.k !== 'flash' && density < 1 && Math.random() > density) return;
      if (list.length >= MAX) return;
      p.age ??= 0; p.h ??= 0; p.vh ??= 0; p.rot = p.rot ?? (p.k === 'plume' ? 0 : rnd() * 6.28); p.w = (rnd() - 0.5) * (STYLE[p.k]?.spin ?? 0.5);
      list.push(p);
    },
    update(dt) {
      let n = 0;
      for (const p of list) {
        p.age += dt;
        if (p.vx !== undefined && p.age > 0) { p.x += p.vx * dt; p.y += p.vy * dt; const f = Math.exp(-dt * (p.drag ?? 1.2)); p.vx = p.vx * f + (p.wx ?? 0) * (1 - f); p.vy = p.vy * f + (p.wy ?? 0) * (1 - f); }
        if (p.age > 0) { p.h += p.vh * dt; if (p.grav) p.vh -= p.grav * dt; if (p.grow) { p.r += p.grow * dt; p.grow *= Math.exp(-dt * 0.8); } p.rot += p.w * dt; }
        if (p.grav && p.h < 0) p.age = p.life;
        if (p.age < p.life) list[n++] = p;
      }
      list.length = n;
    },
    draw() {
      let n = 0, r = 0;
      for (const p of list) {
        if (p.age < 0) continue;
        const k = p.age / p.life;
        if (p.k === 'ring' || p.k === 'foam') {
          if (r >= MAX_RINGS) continue;
          rA.setXYZW(r, p.x, p.y, p.r, 0.9 * (1 - k)); rB.setXY(r, p.k === 'foam' ? 1 : 0, 0); r++; continue;
        }
        const s = styles[p.k], [u, v] = uvs[s.tex]; let size = s.size(p, k);
        col.copy(palette[p.k]); if (p.k === 'fire' && !comic) col.g *= 1 - k * 0.6;
        aPos.setXYZW(n, p.x, Math.max(p.h + (p.k === 'plume' ? size * 0.42 : 0), comic && s.tex === 'puff' ? size * 0.36 : 0), p.y, size); aCol.setXYZW(n, col.r, col.g, col.b, s.op(k)); // Gezeichnete Ballen haben ihr Licht oben: nur leicht kippen
        aTex.setXYZW(n, u, v, comic && (s.tex === 'puff' || s.upright) ? Math.sin(p.rot) * 0.4 : p.rot, s.glow); n++;
      }
      geo.instanceCount = n; aPos.needsUpdate = aCol.needsUpdate = aTex.needsUpdate = true;
      rgeo.instanceCount = r; rA.needsUpdate = rB.needsUpdate = true;
      mesh.visible = n > 0; rings.visible = r > 0;
    },
    /** Kielwasser fortschreiben. lengthOf(schiff) = Schiffslänge, wait = Abstand der Stützpunkte in Sekunden, time = Zeit der Wellen */
    wake(state, lengthOf, wait, time, amp) {
      water.uTime.value = time; water.uAmp.value = amp;
      if (!(state.time - lastWake < wait && lastWake <= state.time)) {
        lastWake = state.time;
        for (const s of state.ships) {
          const l = wakes[s.id] ??= [], end = l[l.length - 1];
          const L = lengthOf(s), q = { x: s.x - Math.sin(s.heading) * L * 0.42, y: s.y + Math.cos(s.heading) * L * 0.42, t: state.time, v: Math.abs(s.speed) };
          // Sprung (neues Auslaufen, Schiff kam aus der Ferne zurück): Spur neu beginnen
          if (end && Math.hypot(end.x - q.x, end.y - q.y) > 60) l.length = 0;
          if (s.alive && !s.ghost && q.v > 0.8) l.push(q);
          while (l.length > MAX_WAKE - 1) l.shift();
        }
        for (const id in wakes) { const l = wakes[id]; while (l.length && (state.time - l[0].t > LIFE || l[0].t > state.time)) l.shift(); if (!l.length) { delete wakes[id]; if (wakeMeshes[id]) { wakeMeshes[id].visible = false; spare.push(wakeMeshes[id]); delete wakeMeshes[id]; } } }
      }
      for (const id in wakes) {
        const l = wakes[id]; if (l.length < 2) continue;
        const m = wakeMesh(id), pos = m.geometry.attributes.position, w = m.geometry.attributes.aW, s = state.ships.find(q => q.id === id);
        // letzter Punkt klebt am Heck, damit keine Lücke entsteht
        const tail = s && s.alive ? { x: s.x - Math.sin(s.heading) * lengthOf(s) * 0.4, y: s.y + Math.cos(s.heading) * lengthOf(s) * 0.4, t: state.time, v: Math.abs(s.speed) } : null;
        const pts = tail ? [...l, tail] : l;
        pts.forEach((p, i) => {
          const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; let dx = b.x - a.x, dy = b.y - a.y; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
          const age = state.time - p.t, hw = 5 + age * (1 + p.v * 0.17), str = Math.min(1, p.v / 9), k = age / LIFE;
          pos.setXYZ(i * 2, p.x - dy * hw, 0, p.y + dx * hw); pos.setXYZ(i * 2 + 1, p.x + dy * hw, 0, p.y - dx * hw);
          w.setXYZW(i * 2, -1, k, str, hw); w.setXYZW(i * 2 + 1, 1, k, str, hw);
        });
        pos.needsUpdate = w.needsUpdate = true; m.geometry.setDrawRange(0, (pts.length - 1) * 6);
      }
    },
  };
}
