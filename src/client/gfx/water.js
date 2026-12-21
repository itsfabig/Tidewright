// =====================================================================
// MEER UND HIMMEL. Das Wasser ist ein Gitter, das der Kamera folgt: große
// Wellen heben es wirklich an, kleine stecken in einer Wellentextur.
// Dazu kommen Lagune und Brandung (Küstentextur), Schaumkronen,
// Wolkenschatten, Schiffsschatten und auf "hoch" echte Spiegelungen.
// =====================================================================

import * as THREE from 'three';
import { SUN, noiseTexture, waveTexture } from './common.js';
import { FAR } from './coast.js';

// Große Wellen: [Länge, Höhe, Winkel zum Wind]. Shader und Schiffe benutzen dieselben.
const SWELL = [[118, 0.5, 0.1], [74, 0.32, -0.45], [49, 0.2, 0.55], [34, 0.12, -0.15]];
const n1 = x => x.toFixed(5);
/** GLSL: Höhe (x) und Neigung (yz) der großen Wellen am Punkt p */
export const SWELL_GLSL = /* glsl */`
  uniform float uTime, uAmp;
  uniform vec2 uWind;
  vec3 swell(vec2 p) {
    vec3 r = vec3(0.0); vec2 d; float a;
    ${SWELL.map(([len, amp, ang], i) => {
      const k = 2 * Math.PI / len;
      return `d = mat2(${n1(Math.cos(ang))}, ${n1(Math.sin(ang))}, ${n1(-Math.sin(ang))}, ${n1(Math.cos(ang))}) * uWind;
    a = dot(d, p) * ${n1(k)} - ${n1(Math.sqrt(9.8 * k))} * uTime + ${n1(i * 2.3)};
    r += vec3(sin(a), d * (${n1(k)} * cos(a))) * ${n1(amp)};`;
    }).join('\n    ')}
    return r * uAmp;
  }`;
/** Dieselben Wellen in JavaScript: { h, sx, sz } für das Schaukeln der Schiffe */
export function swellAt(x, z, wind, time, amp) {
  let h = 0, sx = 0, sz = 0;
  SWELL.forEach(([len, a, ang], i) => {
    const k = 2 * Math.PI / len, c = Math.cos(ang), s = Math.sin(ang);
    const dx = c * wind.x - s * wind.y, dz = s * wind.x + c * wind.y;
    const ph = (dx * x + dz * z) * k - Math.sqrt(9.8 * k) * time + i * 2.3;
    h += Math.sin(ph) * a; sx += dx * k * Math.cos(ph) * a; sz += dz * k * Math.cos(ph) * a;
  });
  return { h: h * amp, sx: sx * amp, sz: sz * amp };
}

/** Ziehende Wolkenschatten, auch für das Gelände */
export const CLOUD_GLSL = /* glsl */`
  float cloudShade(vec2 p, vec2 wind, float t) {
    float n = texture2D(uNoise, p / 3100.0 - wind * t * 0.0035).r * 0.75 + texture2D(uNoise, p / 900.0 - wind * t * 0.009).r * 0.25;
    return 1.0 - 0.3 * smoothstep(0.52, 0.72, n);
  }`;

const VERT = /* glsl */`
  #include <common>
  ${SWELL_GLSL}
  uniform vec2 uCenter, uSpan, uMap;
  uniform sampler2D uCoast;
  varying vec3 vWorld;
  varying vec3 vSwell;
  varying vec4 vRefl;
  uniform mat4 uReflMat;
  #include <fog_pars_vertex>
  #include <shadowmap_pars_vertex>
  void main() {
    // In der Mitte gleichmäßig fein, nach außen immer gröber
    vec2 q = position.xy;
    vec2 p = uCenter + q * uSpan.x + q * pow(abs(q), vec2(6.0)) * uSpan.y;
    float c = texture2D(uCoast, p / uMap).r;
    vec2 off = abs(p - uCenter);
    vSwell = swell(p) * smoothstep(-5.0, 90.0, c) * (1.0 - smoothstep(0.6, 1.0, max(off.x, off.y) / uSpan.x));
    vWorld = vec3(p.x, vSwell.x, p.y);
    vec4 worldPosition = vec4(vWorld, 1.0);
    vRefl = uReflMat * vec4(p.x, 0.0, p.y, 1.0);
    vec3 transformedNormal = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));
    vec4 mvPosition = viewMatrix * worldPosition;
    gl_Position = projectionMatrix * mvPosition;
    #include <shadowmap_vertex>
    #include <fog_vertex>
  }`;

const FRAG = /* glsl */`
  #include <common>
  #include <packing>
  uniform float uTime;
  uniform vec2 uWind, uMap;
  uniform vec3 uSun, uHorizon, uZenith;
  uniform sampler2D uCoast, uNoise, uWaves, uReflTex;
  uniform float uReflect;
  varying vec3 vWorld;
  varying vec3 vSwell;
  varying vec4 vRefl;
  #include <bsdfs>
  #include <fog_pars_fragment>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  ${CLOUD_GLSL}
  const vec3 DEEP = vec3(0.004, 0.055, 0.105);
  const vec3 MID = vec3(0.008, 0.155, 0.205);
  const vec3 LAGOON = vec3(0.045, 0.46, 0.44);
  const vec3 SAND = vec3(0.50, 0.60, 0.40);
  void main() {
    vec2 p = vWorld.xz;
    vec3 toCam = cameraPosition - vWorld;
    float dist = length(toCam);
    vec3 V = toCam / dist;
    vec2 side = vec2(-uWind.y, uWind.x);
    vec2 w = vec2(dot(p, uWind), dot(p, side));         // Wellen laufen mit dem Wind
    vec4 a = texture2D(uWaves, vec2(w.x / 150.0 - uTime * 0.042, w.y / 205.0));
    vec4 b = texture2D(uWaves, vec2(w.x / 61.0 - uTime * 0.075, w.y / 74.0 + 0.3 + uTime * 0.008).yx);
    vec2 g = (a.xy - 0.5) * 0.36 + (b.yx - 0.5) * 0.26;
    float lift = a.a * 0.6 + b.a * 0.4;
  #ifdef FINE
    vec4 f = texture2D(uWaves, w / 23.0 + vec2(-uTime * 0.13, uTime * 0.02));
    vec4 l = texture2D(uWaves, vec2(w.x / 620.0 - uTime * 0.014, w.y / 790.0));
    g += (f.xy - 0.5) * 0.17 + (l.xy - 0.5) * 0.22;
    lift = lift * 0.75 + l.a * 0.25;
  #else
    lift -= 0.035;
  #endif
    vec2 grad = uWind * g.x + side * g.y + vSwell.yz;
    vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));

    float patches = texture2D(uNoise, p / 1700.0).r;
    float n2 = texture2D(uNoise, p / 210.0).r;
    float coast = texture2D(uCoast, p / uMap).r;
    float c = coast + (n2 - 0.5) * 34.0 * smoothstep(4.0, 60.0, coast);

    // Farbe nach Tiefe: Sand, türkise Lagune, blaugrün, tiefblau
    vec3 col = mix(DEEP, MID, clamp(0.22 + patches * 0.5 + (lift - 0.5) * 0.9 + vSwell.x * 0.22, 0.0, 1.0));
    float shelf = 1.0 - smoothstep(30.0, ${FAR.toFixed(1)}, c);
    col = mix(col, MID * 1.35, shelf);
    float lag = 1.0 - smoothstep(8.0, 105.0, c);
    float reef = smoothstep(0.55, 0.75, texture2D(uNoise, p / 95.0 + 0.37).g) * smoothstep(8.0, 40.0, c);
    vec3 bed = LAGOON * (1.0 - 0.5 * reef);
  #ifdef FINE
    float ca = texture2D(uNoise, p / 58.0 + g * 0.25 + uTime * 0.011).b, cb = texture2D(uNoise, p / 47.0 - uTime * 0.013 + 0.5).b;
    bed *= 0.9 + 0.75 * ca * cb;                       // Lichtnetz auf dem Grund
  #endif
    col = mix(col, bed, lag * 0.92);
    col = mix(col, SAND, (1.0 - smoothstep(-2.0, 24.0, c)) * 0.75);

    float shade = getShadowMask();
    float cloud = cloudShade(p, uWind, uTime);
    float diff = max(dot(N, uSun), 0.0);
    col *= (0.42 + 0.85 * diff * mix(0.35, 1.0, shade)) * cloud;

    // Spiegelung von Himmel und (auf hoch) Schiffen und Inseln
    float nv = max(dot(N, V), 0.0);
    // Für den Blickwinkel zählt eine ruhigere Fläche, sonst wird die Ferne streifig
    float calmNv = max(dot(normalize(mix(N, vec3(0.0, 1.0, 0.0), 0.55)), V), 0.0);
    float fres = 0.025 + 0.85 * pow(1.0 - calmNv, 5.0);
    vec3 R = reflect(-V, N);
    vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.5)) * mix(0.8, 1.0, cloud);
  #ifdef REFLECT
    vec2 ruv = vRefl.xy / vRefl.w + vSwell.yz * 0.10 + (uWind * (a.x - 0.5) + side * (a.y - 0.5)) * 0.022;
    vec4 rt = texture2D(uReflTex, clamp(ruv, 0.002, 0.998));
    float k = rt.a * uReflect;
    sky = mix(sky, rt.rgb, k);
    fres = mix(fres, max(fres, 0.13), k);
  #endif
    col = mix(col, sky, min(fres, 0.75));

    // Sonnenglitzern
    float rs = max(dot(R, uSun), 0.0);
    col += vec3(1.0, 0.9, 0.7) * (pow(rs, 420.0) * 1.0 + pow(rs, 48.0) * 0.045) * shade * cloud;

    // Schaum: Kronen auf hohen Wellen, Brandung am Strand
    float cell = texture2D(uNoise, p / 31.0 + g * 0.2).b;
    float fine = texture2D(uNoise, p / 13.0 - uWind * uTime * 0.02).g;
    float cap = smoothstep(0.80, 0.97, lift + patches * 0.10 + vSwell.x * 0.09) * smoothstep(0.25, 0.8, cell * 0.6 + fine * 0.6) * (1.0 - lag) * (1.0 - smoothstep(900.0, 3200.0, dist));
    float ph = coast / 26.0 + uTime * 0.16 + n2 * 1.6;
    float roll = pow(1.0 - fract(ph), 3.0) * smoothstep(0.0, 0.08, fract(ph));
    float surf = roll * (1.0 - smoothstep(14.0, 58.0, coast)) * (0.35 + 0.9 * fine);
    float edge = 1.0 - smoothstep(1.0, 9.0 + 3.0 * sin(uTime * 0.9 + n2 * 9.0), coast);
    float foam = clamp(cap * 0.65 + surf * 0.9 * (0.4 + cell) + edge * (0.35 + 0.6 * fine), 0.0, 0.9);
    col = mix(col, vec3(0.80, 0.88, 0.88) * (0.5 + 0.5 * mix(0.4, 1.0, shade)) * cloud, foam);

    gl_FragColor = vec4(col, smoothstep(-3.0, 13.0, coast) * 0.55 + 0.45);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

export const SKY_COLORS = { horizon: new THREE.Color('#c3dfe6'), zenith: new THREE.Color('#2f78b8') };

const SKY_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }`;
const SKY_FRAG = /* glsl */`
  uniform vec3 uHorizon, uZenith, uSun;
  uniform vec2 uWind;
  uniform float uTime;
  uniform sampler2D uNoise;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 col = mix(uHorizon, uZenith, pow(h, 0.5));
    float s = max(dot(d, uSun), 0.0);
    // Schönwetterwolken: Rauschen auf einer gedachten Ebene hoch über dem Meer
    vec2 q = d.xz / (h + 0.09) * 0.16 - uWind * uTime * 0.0012;
    float n = texture2D(uNoise, q).r * 0.62 + texture2D(uNoise, q * 2.7 + 0.3).r * 0.26 + texture2D(uNoise, q * 7.0).g * 0.12;
    float n2 = texture2D(uNoise, q + uSun.xz * 0.02).r * 0.62 + texture2D(uNoise, q * 2.7 + 0.3 + uSun.xz * 0.04).r * 0.26 + 0.06;
    float cl = smoothstep(0.5, 0.74, n) * smoothstep(0.0, 0.09, h);
    vec3 cc = mix(vec3(0.62, 0.70, 0.78), vec3(1.25, 1.2, 1.12), clamp(0.55 + (n - n2) * 5.0 + s * 0.3, 0.0, 1.0));
    col = mix(col, cc, cl * 0.9);
    col += vec3(1.0, 0.85, 0.6) * (pow(s, 900.0) * 6.0 + pow(s, 20.0) * 0.22) * (1.0 - cl * 0.6);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function createSky() {
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uHorizon: { value: SKY_COLORS.horizon }, uZenith: { value: SKY_COLORS.zenith }, uSun: { value: SUN },
      uNoise: { value: noiseTexture() }, uWind: { value: new THREE.Vector2(1, 0) }, uTime: { value: 0 } },
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  mesh.renderOrder = -10; mesh.frustumCulled = false;
  return mesh;
}

/** Himmel als Umgebungslicht (Holz und Segel bekommen davon ihre Farbtiefe) */
export function skyEnvironment(gl) {
  const s = new THREE.Scene(), dome = createSky();
  dome.scale.setScalar(50); s.add(dome);
  const sea = new THREE.Mesh(new THREE.CircleGeometry(49, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#1c5a6c' }));
  sea.position.y = -2; s.add(sea);
  const pm = new THREE.PMREMGenerator(gl), rt = pm.fromScene(s, 0.03, 0.1, 100);
  pm.dispose(); dome.geometry.dispose(); dome.material.dispose(); sea.geometry.dispose(); sea.material.dispose();
  return rt.texture;
}

/** Küstenabstand der ganzen Karte als Textur für das Wasser (Lagune, Brandung) */
export function coastTexture(map, shapes) {
  const N = map ? 1024 : 1, half = THREE.DataUtils.toHalfFloat, data = new Uint16Array(N * N).fill(half(FAR));
  if (map) for (const s of shapes) {
    const kx = map.w / N, ky = map.h / N, pad = FAR + 10;
    const x0 = Math.max(0, Math.floor((s.box.x0 - pad) / kx)), x1 = Math.min(N - 1, Math.ceil((s.box.x1 + pad) / kx));
    const y0 = Math.max(0, Math.floor((s.box.y0 - pad) / ky)), y1 = Math.min(N - 1, Math.ceil((s.box.y1 + pad) / ky));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const c = s.coast((i + 0.5) * kx, (j + 0.5) * ky);
      if (c < FAR) data[j * N + i] = half(Math.max(-60, c));
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

export function createWater() {
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, fog: true, lights: true, transparent: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, THREE.UniformsLib.lights]),
  });
  Object.assign(mat.uniforms, {
    uTime: { value: 0 }, uAmp: { value: 1 }, uWind: { value: new THREE.Vector2(1, 0) }, uSun: { value: SUN },
    uHorizon: { value: SKY_COLORS.horizon }, uZenith: { value: SKY_COLORS.zenith },
    uNoise: { value: noiseTexture() }, uWaves: { value: waveTexture() }, uCoast: { value: null }, uMap: { value: new THREE.Vector2(1, 1) },
    uCenter: { value: new THREE.Vector2() }, uSpan: { value: new THREE.Vector2(700, 20000) },
    uReflTex: { value: null }, uReflMat: { value: new THREE.Matrix4() }, uReflect: { value: 1 },
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 1, 1), mat);
  mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.renderOrder = 0;
  let grid = 0;
  return {
    mesh, mat,
    setGrid(n) {
      if (n === grid) return;
      grid = n; mesh.geometry.dispose();
      const g = new THREE.PlaneGeometry(2, 2, n, n), ix = g.index.array;
      for (let i = 0; i < ix.length; i += 3) { const t = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = t; }   // Vorderseite nach oben
      mesh.geometry = g;
    },
  };
}

/** Echte Spiegelung: Szene ein zweites Mal, an der Wasserfläche gespiegelt und in halber Auflösung */
export function createReflection(water) {
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  const cam = new THREE.PerspectiveCamera();
  const plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();
  const flip = new THREE.Matrix4().makeScale(1, -1, 1), clear = new THREE.Color();
  water.mat.uniforms.uReflTex.value = rt.texture;
  return {
    resize(w, h) { rt.setSize(Math.max(4, Math.round(w)), Math.max(4, Math.round(h))); },
    render(gl, scene, camera, hide) {
      // Kamera unter die Wasserfläche spiegeln
      cam.matrixAutoUpdate = false; cam.matrixWorldAutoUpdate = false;
      cam.matrixWorld.multiplyMatrices(flip, camera.matrixWorld).multiply(flip);
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      cam.projectionMatrix.copy(camera.projectionMatrix);
      // Bild steht dadurch richtig herum im Raum, y ist im Bild gespiegelt: beim Nachschlagen zurückdrehen
      const m = water.mat.uniforms.uReflMat.value;
      m.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
      m.multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
      // Schräge Nahebene genau auf Wasserhöhe: nichts unter Wasser spiegelt sich
      plane.set(new THREE.Vector3(0, 1, 0), 0.2).applyMatrix4(cam.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const e = cam.projectionMatrix.elements;
      q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
      clip.multiplyScalar(2 / clip.dot(q));
      e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

      const seen = hide.map(o => o.visible); hide.forEach(o => { o.visible = false; });
      const bg = scene.background, tm = gl.toneMapping, su = gl.shadowMap.autoUpdate, al = gl.getClearAlpha();
      gl.getClearColor(clear);
      scene.background = null; gl.toneMapping = THREE.NoToneMapping; gl.shadowMap.autoUpdate = false;
      gl.setClearColor(0x000000, 0); gl.setRenderTarget(rt); gl.clear();
      gl.render(scene, cam);
      gl.setRenderTarget(null); gl.setClearColor(clear, al);
      scene.background = bg; gl.toneMapping = tm; gl.shadowMap.autoUpdate = su;
      hide.forEach((o, i) => { o.visible = seen[i]; });
    },
    dispose() { rt.dispose(); },
  };
}
