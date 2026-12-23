// =====================================================================
// WETTER in der 3D-Ansicht: Wolkentürme mit Regenwand über jedem Sturm
// (von weitem am Horizont zu sehen) und die Stimmung am eigenen Ort:
// grauer Himmel, wenig Sonne, kurze Sicht, hoher Seegang.
// Liest nur state.weather, alle Regeln stehen in src/world/weather.js.
// =====================================================================

import * as THREE from 'three';
import { noiseTexture, seeded } from './common.js';
import { SKY_COLORS } from './water.js';
import { MOODS, dress } from './comic.js';
import { weatherAt, cellPos, cellPower, isStorm, WEATHER_TYPES } from '../../world/weather.js';

const mix = (a, b, t) => a + (b - a) * t;
const clamp01 = v => Math.min(1, Math.max(0, v));

// ---- Wolken: Ballen, die sich immer zur Kamera drehen (ein Zeichenaufruf je Sturm) ----
const PUFF_VERT = /* glsl */`
  attribute vec3 aCenter; attribute vec2 aInfo;          // aInfo: Größe, Zufall
  varying vec2 vUv; varying float vSeed; varying float vNear;
  void main() {
    vUv = position.xy; vSeed = aInfo.y;
    vec4 c = modelViewMatrix * vec4(aCenter, 1.0);
    vNear = smoothstep(350.0, 1100.0, length(c.xyz));    // dicht vor der Kamera durchsichtig
    c.xy += position.xy * aInfo.x * vec2(1.25, 0.8);
    gl_Position = projectionMatrix * c;
  }`;
const PUFF_FRAG = /* glsl */`
  uniform sampler2D uNoise; uniform vec3 uDark, uLight, uHaze; uniform float uOpacity, uTime, uHazeK;
  varying vec2 vUv; varying float vSeed; varying float vNear;
  void main() {
    float n = texture2D(uNoise, vUv * 0.22 + vSeed + uTime * 0.0015).r * 0.65 + texture2D(uNoise, vUv * 0.6 - vSeed).g * 0.35;
    float a = smoothstep(0.0, 0.55, 1.0 - length(vUv) + (n - 0.5) * 0.9) * smoothstep(1.0, 0.75, length(vUv));
    float lit = clamp(0.35 + vUv.y * 0.45 + (n - 0.5) * 1.1, 0.0, 1.0);
  #ifdef COMIC
    a = smoothstep(0.22, 0.32, a);                       // Ballen mit klarem Rand in drei Tönen
    lit = 0.1 + 0.4 * smoothstep(0.33, 0.37, lit) + 0.5 * smoothstep(0.58, 0.62, lit);
  #endif
    vec3 col = mix(mix(uDark, uLight, lit), uHaze, uHazeK);
    gl_FragColor = vec4(col, a * uOpacity * vNear * 0.9);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
// ---- Regenwand: Zylinder von den Wolken bis aufs Wasser ----
const WALL_VERT = /* glsl */`
  varying vec2 vUv; varying float vNear, vEdge;
  void main() {
    vUv = uv; vec4 p = modelViewMatrix * vec4(position, 1.0);
    vEdge = dot(normalize(normalMatrix * normal), normalize(p.xyz));
    vNear = smoothstep(150.0, 900.0, length(p.xyz));
    gl_Position = projectionMatrix * p;
  }`;
const WALL_FRAG = /* glsl */`
  uniform sampler2D uNoise; uniform vec3 uDark, uHaze; uniform float uOpacity, uTime, uHazeK;
  varying vec2 vUv; varying float vNear, vEdge;
  void main() {
    float n = texture2D(uNoise, vec2(vUv.x * 7.0 + vUv.y * 0.12, vUv.y * 0.25 + uTime * 0.05)).r;
    float a = mix(0.45, 0.95, vUv.y) * (0.35 + 0.9 * n) * smoothstep(1.0, 0.9, vUv.y) * smoothstep(0.02, 0.5, abs(vEdge));     // am Rand weich
    gl_FragColor = vec4(mix(uDark, uHaze, uHazeK), clamp(a, 0.0, 1.0) * uOpacity * vNear);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function puffGeometry(r, seed, count) {
  const rnd = seeded(seed), g = new THREE.BufferGeometry();
  const pos = [], center = [], info = [], idx = [];
  for (let i = 0; i < count; i++) {
    const a = i / count * Math.PI * 2 * 3 + rnd(), d = r * (i % 3 === 0 ? 0.45 * rnd() : 0.7 + 0.3 * rnd());
    const size = r * (0.24 + 0.16 * rnd()), h = 430 + 330 * rnd() + (1 - d / r) * 260, s = rnd();
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(x, y, 0); center.push(Math.cos(a) * d, h, Math.sin(a) * d); info.push(size, s); }
    const o = i * 4; idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCenter', new THREE.Float32BufferAttribute(center, 3));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 2));
  g.setIndex(idx);
  return g;
}

/** observer: Kamera hoch über der Karte, Wolken bleiben von oben sichtbar */
export function createWeather3D(scene, { sun, hemi, sky, observer = false }) {
  const storms = new Map();
  const FAIR = { horizon: new THREE.Color(), zenith: new THREE.Color(), sun: 1, hemi: 1 };
  const STORM = { horizon: new THREE.Color(), zenith: new THREE.Color() };
  const CALM = { horizon: new THREE.Color() };
  /** Farben und Licht des Grafik-Stils (MOODS in comic.js) */
  function setLook(m) {
    FAIR.horizon.set(m.fair.horizon); FAIR.zenith.set(m.fair.zenith); FAIR.sun = m.sunPower; FAIR.hemi = m.hemi;
    STORM.horizon.set(m.storm.horizon); STORM.zenith.set(m.storm.zenith); CALM.horizon.set(m.calm);
    sun.color.set(m.sun); hemi.color.set(m.sky); hemi.groundColor.set(m.ground);
  }
  setLook(MOODS.klassisch);
  let storm = 0, calm = 0, first = true;

  function build(c) {
    const uniforms = {
      uNoise: { value: noiseTexture() }, uTime: { value: 0 }, uOpacity: { value: 0 }, uHazeK: { value: 0 }, uHaze: { value: SKY_COLORS.horizon },
      uDark: { value: new THREE.Color(['', '#5d6a72', '#39444d', '#20282f'][WEATHER_TYPES[c.type].level]) }, uLight: { value: new THREE.Color(['', '#b3bec4', '#87939b', '#5c6871'][WEATHER_TYPES[c.type].level]) },
    };
    const mat = (vertexShader, fragmentShader) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const group = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(c.r * 0.92, c.r * 0.84, 620, 48, 1, true).translate(0, 310, 0), mat(WALL_VERT, WALL_FRAG));
    const lid = new THREE.Mesh(puffGeometry(c.r, c.id * 77 + 5, 42), mat(PUFF_VERT, PUFF_FRAG));
    wall.renderOrder = 6; lid.renderOrder = 7; lid.frustumCulled = false;
    group.add(wall, lid);
    scene.add(group); dress(group);
    return { group, uniforms, wall, lid };
  }
  function drop(id) {
    const s = storms.get(id);
    scene.remove(s.group);
    for (const m of [s.wall, s.lid]) { m.geometry.dispose(); m.material.dispose(); }
    storms.delete(id);
  }

  return {
    setLook,
    get objects() { return [...storms.values()].map(s => s.group); },
    /** Wetter am Blickpunkt übernehmen. Rückgabe: { sea: Wellenhöhe, storm: 0..1, calm } */
    sample(state, x, y, map, dt) {
      const w = weatherAt(state, x, y, map), k = first ? 1 : 1 - Math.exp(-dt * 0.7);
      first = false;
      storm += (Math.min(1, w.storm / 3.6) - storm) * k;
      calm += (w.calm - calm) * k;
      return { sea: (1 + storm * 3) * (1 - 0.8 * calm), storm, calm };
    },
    /** Himmel, Licht und Sicht setzen. shown: 0..1, aus großer Höhe bleibt es hell */
    mood(shown, uniforms) {
      const s = storm * shown, c = calm * shown * (1 - storm);
      SKY_COLORS.horizon.copy(FAIR.horizon).lerp(CALM.horizon, c * 0.5).lerp(STORM.horizon, Math.min(1, s * 1.25));
      SKY_COLORS.zenith.copy(FAIR.zenith).lerp(STORM.zenith, Math.min(1, s * 1.25));
      sky.copy(SKY_COLORS.horizon);
      sun.intensity = FAIR.sun * (1 - 0.72 * s);
      hemi.intensity = FAIR.hemi * (1 - 0.3 * s);
      for (const u of uniforms) u.uStorm.value = s;
      scene.fog.near *= 1 - 0.6 * s; scene.fog.far *= 1 - 0.5 * s;
    },
    /** Wolkentürme an ihren Platz */
    update(state, camera, time) {
      const cells = (state.weather?.cells ?? []).filter(isStorm);
      for (const id of storms.keys()) if (!cells.some(c => c.id === id)) drop(id);
      for (const c of cells) {
        let s = storms.get(c.id);
        if (!s) storms.set(c.id, s = build(c));
        const p = cellPos(c, state.time);
        s.group.position.set(p.x, 0, p.y);
        // Schon vor dem Sturm ballen sich Wolken zusammen
        const gather = 0.55 * clamp01(1 - (c.from - state.time) / WEATHER_TYPES[c.type].warn), power = Math.max(gather * clamp01((c.until - state.time) / 45), cellPower(c, state.time));
        const above = clamp01((camera.position.y - 450) / 600);     // von oben würden Wolken die Schiffe verdecken
        const d = Math.hypot(camera.position.x - p.x, camera.position.z - p.y);
        s.uniforms.uTime.value = time;
        s.uniforms.uOpacity.value = power * mix(1, observer ? 0.55 : 0, above);
        s.uniforms.uHazeK.value = clamp01(d / 9000) * 0.6;
        s.group.visible = s.uniforms.uOpacity.value > 0.01;
        s.wall.visible = above < 1 && c.from < state.time;
      }
    },
  };
}
