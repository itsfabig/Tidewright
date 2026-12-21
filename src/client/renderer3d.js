// =====================================================================
// RENDERER 3D (Three.js): schräge Draufsicht wie bei Port Royale.
// Liest den Sim-State nur und ändert ihn nie. Erfüllt dieselbe
// Schnittstelle wie der 2D-Renderer:
//   resize()                     Größe des Ausgabeelements neu lesen
//   onEvents(events, state)      Ereignisse aus Sim.step in Effekte übersetzen
//   render(state, frameDt, live) einen Frame zeichnen
//   screenToWorld(px, py)        Bildschirm- in Weltkoordinaten (für das Visier)
//   camera.zoomBy/orbit/reset    Kamera per Touch-Geste steuern (touch.js)
//   setQuality(choice)           Grafikstufe wechseln (quality.js), quality = aktuelle Stufe
//   setSelected(id)              Beobachter-Modus: dieses Schiff hervorheben
//
// Option observer: true (beobachter.html): Kamera zoomt bis über die ganze
// Karte, rechte Maustaste dreht, alle Schiffe bekommen Namen und Markierung.
//
// Koordinaten: Die Simulation rechnet in der Ebene (x nach Osten,
// y nach Süden) plus Höhe z. In Three.js zeigt y nach oben, deshalb gilt
//   Sim (x, y, Höhe)  ->  Three (x, Höhe, y)
// Norden (Sim -y) liegt damit bei Three -z, also oben im Bild, solange
// die Kamera nicht gedreht ist.
//
// Kamera:
//   Mausrad                    Zoom (nah heran senkt sich die Kamera automatisch)
//   Umschalt + Mausrad         Neigen
//   Mittlere Maustaste ziehen  Drehen und Neigen (alternativ Umschalt + Linksklick ziehen)
//   C                          Kamera zurücksetzen
//   Touch: zwei Finger spreizen Zoom, zwei Finger ziehen Drehen und Neigen
// =====================================================================

import * as THREE from 'three';
import * as Sim from '../sim/index.js';
import { createIslands3D } from './islands3d.js';
import { settingsFor, savedChoice, createFrameGovernor } from './quality.js';

const C = Sim.CONFIG;
const DEG = Math.PI / 180;
const rnd = (a, b) => a + Math.random() * (b - a);     // nur für Optik
const smooth = (a, b, x) => { const t = Sim.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const CAM_GAME = {
  tilt: 58 * DEG, minTilt: 14 * DEG, maxTilt: 88 * DEG,
  dist: 560, minDist: 110, maxDist: 2400,
  closeTilt: 22 * DEG,          // so flach schaut die Kamera bei maximalem Zoom
  fov: 38,
};
// Beobachter: von ganz nah am Schiff bis die ganze Karte (6,4 km) ins Bild passt
const CAM_OBSERVER = { ...CAM_GAME, dist: 2600, minDist: 90, maxDist: 11000 };

const COLORS = {
  player: { hull: '#5b3b22', stripe: '#2f6f9a', sail: '#f6f1e4' },
  enemy: { hull: '#4a2a1f', stripe: '#b8322a', sail: '#e6dccb' },
  haendler: { hull: '#6b4a2a', stripe: '#c9a13b', sail: '#efe6cf' },     // NPC-Händler
  piraten: { hull: '#2a211c', stripe: '#1a1a1a', sail: '#bdb3a0' },      // KI-Piraten
  bot: { hull: '#3f3148', stripe: '#8a63c9', sail: '#ece6f2' },          // KI-Kapitäne (nur im Beobachter-Modus)
  deck: '#b48a58', wood: '#2a1a0e', sky: '#a9d3dc',
};

// ---- Wasser-Shader ---------------------------------------------------
// Flache Ebene; die Wellen entstehen nur in der Beleuchtung (Normalen aus
// einer Summe von Sinuswellen, die mit dem Wind laufen). Das ist billig und
// sieht aus jeder Kamerahöhe gut aus.
const WATER_VERT = /* glsl */`
  varying vec3 vWorld;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const MAX_SHORE = 24;            // so viele Küstenkreise kennt der Wasser-Shader
const WATER_FRAG = /* glsl */`
  uniform float uTime;
  uniform vec2 uWind;
  uniform vec3 uSun, uDeep, uShallow, uSky, uZenith, uLagoon;
  uniform vec3 uShore[${MAX_SHORE}];   // x, z, Radius der Küste
  uniform int uShoreN;
  varying vec3 vWorld;
  #include <fog_pars_fragment>
  void main() {
    vec2 p = vWorld.xz;
    vec2 grad = vec2(0.0);
    float height = 0.0;
    for (int i = 0; i < WAVES; i++) {
      float fi = float(i);
      float ang = (fi - 3.5) * 0.42 + sin(fi * 12.9) * 0.6;
      vec2 dir = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * uWind;
      float k = 0.045 * pow(1.47, fi);
      float A = 0.8 / pow(1.6, fi);
      float ph = dot(dir, p) * k - sqrt(9.8 * k) * 1.4 * uTime + fi * 2.3;
      grad += dir * (A * k * cos(ph));
      height += A * sin(ph);
    }
    vec3 V = normalize(cameraPosition - vWorld);
    float dist = length(cameraPosition - vWorld);
    // Feine Wellen in der Ferne abschwächen, sonst flimmert es
    vec3 N = normalize(mix(vec3(-grad.x, 1.0, -grad.y), vec3(0.0, 1.0, 0.0), smoothstep(400.0, 4000.0, dist) * 0.7));
    float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    float diff = max(dot(N, uSun), 0.0);
    vec3 R = reflect(-V, N);
    float spec = pow(max(dot(R, uSun), 0.0), 160.0);
    // Tiefe See: dunkel, Wellenkämme etwas heller und grüner (Licht scheint durch)
    vec3 col = mix(uDeep, uShallow, clamp(0.5 + height * 0.12, 0.0, 1.0));
    col += uShallow * 0.25 * smoothstep(0.6, 1.6, height);
    float foam = 0.0;
  #ifdef SHORE
    // Flaches Wasser und Brandung an den Küsten (Abstand zum nächsten Küstenkreis)
    float coast = 1e5;
    for (int i = 0; i < ${MAX_SHORE}; i++) {
      if (i >= uShoreN) break;
      coast = min(coast, length(p - uShore[i].xy) - uShore[i].z);
    }
    float lagoon = 1.0 - smoothstep(0.0, 170.0, coast);
    col = mix(col, uLagoon, lagoon * 0.75);
    float surf = coast - 6.0 - 5.0 * sin(uTime * 1.3 + height * 1.5);
    foam = (1.0 - smoothstep(0.0, 14.0, abs(surf))) * 0.75 + (1.0 - smoothstep(0.0, 6.0, abs(coast - 30.0 - 9.0 * sin(uTime * 0.9)))) * 0.25;
    foam *= smoothstep(-6.0, 4.0, coast);
  #endif
    col *= 0.78 + 0.3 * diff;
    // Spiegelung: Himmel von Horizont (hell) bis Zenit (blau)
    vec3 skyRef = mix(uSky, uZenith, clamp(R.y, 0.0, 1.0));
    col = mix(col, skyRef, fres * 0.65);
    col += vec3(1.0, 0.95, 0.82) * spec * SPEC;
    col = mix(col, vec3(0.93, 0.97, 0.96), clamp(foam, 0.0, 0.85));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

// ---- Himmel -----------------------------------------------------------
// Große Kuppel mit Farbverlauf und weichem Sonnenschein. Nur sichtbar,
// wenn die Kamera flach schaut; von oben sieht man ohnehin nur Wasser.
const SKY_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }`;
const SKY_FRAG = /* glsl */`
  uniform vec3 uHorizon, uZenith, uSun;
  varying vec3 vDir;
  void main() {
    float h = max(vDir.y, 0.0);
    vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
    float s = max(dot(normalize(vDir), uSun), 0.0);
    col += vec3(1.0, 0.9, 0.7) * (pow(s, 600.0) * 2.0 + pow(s, 12.0) * 0.25);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Weiche runde Partikel-Textur */
function softDot() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Flaggen-Texturen: Spieler, Gegner, Händler, Piraten, gestrichen (weiß) */
function flagTex(kind) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 40;
  const g = c.getContext('2d');
  g.fillStyle = kind === 'enemy' ? '#d7342b' : kind === 'piraten' ? '#111111' : '#ffffff'; g.fillRect(0, 0, 64, 40);
  if (kind === 'player') { g.fillStyle = '#2f6f9a'; g.fillRect(0, 15, 64, 10); g.fillRect(24, 0, 10, 40); }
  if (kind === 'haendler') { g.fillStyle = '#c9a13b'; for (let i = 0; i < 4; i++) g.fillRect(0, i * 10, 64, 5); }
  if (kind === 'bot') { g.fillStyle = '#8a63c9'; g.fillRect(0, 0, 64, 20); }
  if (kind === 'piraten') {
    g.fillStyle = '#f2efe6';
    g.beginPath(); g.arc(32, 16, 8, 0, Math.PI * 2); g.fill();
    g.fillRect(27, 22, 10, 5); g.fillRect(16, 30, 32, 3);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Rumpf-Umriss wie im 2D-Renderer (Bug bei -L/2), als Three-Shape */
function hullShape(L, B) {
  // Shape-y = -Sim-y, damit nach rotateX(-90°) die Sim-Achse auf +z liegt
  const s = new THREE.Shape();
  s.moveTo(0, L / 2);
  s.quadraticCurveTo(B * 0.5, L * 0.3, B * 0.5, L * 0.02);
  s.lineTo(B * 0.44, -L * 0.42);
  s.quadraticCurveTo(B * 0.4, -L * 0.5, 0, -L * 0.5);
  s.quadraticCurveTo(-B * 0.4, -L * 0.5, -B * 0.44, -L * 0.42);
  s.lineTo(-B * 0.5, L * 0.02);
  s.quadraticCurveTo(-B * 0.5, L * 0.3, 0, L / 2);
  return s;
}
function extrudeHull(L, B, depth, y0) {
  const g = new THREE.ExtrudeGeometry(hullShape(L, B), { depth, bevelEnabled: false, curveSegments: 10 });
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
  return g;
}
function flatHull(L, B, y) {
  const g = new THREE.ShapeGeometry(hullShape(L, B), 10);
  g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
  return g;
}
/** Zylinder von a nach b (für Masten, Spieren, gebrochene Masten) */
function spar(a, b, r0, r1, mat) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, 7), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

export function createRenderer3D(canvas, { banner, vignette, observer = false }) {
  const CAM = observer ? CAM_OBSERVER : CAM_GAME;
  let selected = null;
  // Qualitätsstufe: Kantenglättung lässt sich nur beim Start festlegen, alles andere jederzeit
  let Q = settingsFor(savedChoice());
  const gl = new THREE.WebGLRenderer({ canvas, antialias: Q.antialias, powerPreference: 'high-performance' });
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.15;
  gl.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const sky = new THREE.Color(COLORS.sky);
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 2000, 6000);
  const camera = new THREE.PerspectiveCamera(CAM.fov, 1, 2, 30000);

  // Licht: Nachmittagssonne von Südwest, Himmel und Meer hellen die Schatten auf
  const sunDir = new THREE.Vector3(-0.45, 1, 0.35).normalize();
  scene.add(new THREE.HemisphereLight(0xe4f4ff, 0x24525c, 1.6));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
  sun.position.copy(sunDir);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  Object.assign(sun.shadow.camera, { left: -700, right: 700, top: 700, bottom: -700, near: 10, far: 4000 });
  scene.add(sun, sun.target);

  // Himmelskuppel (folgt der Kamera)
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uHorizon: { value: new THREE.Color('#cfe6e6') }, uZenith: { value: new THREE.Color('#4f93c4') }, uSun: { value: sunDir } },
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), skyMat);
  skyDome.renderOrder = -10; skyDome.frustumCulled = false;
  scene.add(skyDome);
  let govern = null;

  // Zweites, transparentes Canvas für Schadenszahlen und den Gegner-Pfeil
  const fx2d = document.createElement('canvas');
  fx2d.id = 'fx2d'; fx2d.setAttribute('aria-hidden', 'true');
  canvas.after(fx2d);
  const ctx = fx2d.getContext('2d');

  let W = 0, H = 0, dpr = 1, lastWakeT = -1, trauma = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shake = a => { if (!calm) trauma = Math.min(1, trauma + a); };
  const salvos = {};
  const fx = [];                 // Partikel (Rauch, Feuer, Splitter, Ringe ...)
  const texts = [];              // schwebende Zahlen und Hinweise (2D-Overlay)
  const wakes = {};

  // ---- Wasser und Spielfeldrand ----------------------------------------
  const waterMat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uWind: { value: new THREE.Vector2(1, 0) },
      uSun: { value: sunDir }, uDeep: { value: new THREE.Color('#08404f') },
      uShallow: { value: new THREE.Color('#1b6f7e') }, uSky: { value: new THREE.Color('#c4e2e6') },
      uZenith: { value: new THREE.Color('#5d9cc8') }, uLagoon: { value: new THREE.Color('#2fa3a0') },
      uShore: { value: Array.from({ length: MAX_SHORE }, () => new THREE.Vector3()) }, uShoreN: { value: 0 },
    }]),
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), waterMat);
  water.rotation.x = -Math.PI / 2; water.scale.set(40000, 40000, 1);
  scene.add(water);

  let edgeGroup = null, islands = null, map = null;
  function buildEdge({ w, h, margin: m }) {
    if (edgeGroup) scene.remove(edgeGroup);
    edgeGroup = new THREE.Group(); scene.add(edgeGroup);
    const dark = new THREE.MeshBasicMaterial({ color: '#02141a', transparent: true, opacity: 0.45, depthWrite: false });
    const big = 12000;
    for (const [x0, y0, x1, y1] of [[-big, -big, w + big, m], [-big, h - m, w + big, h + big], [-big, m, m, h - m], [w - m, m, w + big, h - m]]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), dark);
      p.rotation.x = -Math.PI / 2; p.position.set((x0 + x1) / 2, 0.15, (y0 + y1) / 2); p.renderOrder = 1;
      edgeGroup.add(p);
    }
    const pts = [[m, m], [w - m, m], [w - m, h - m], [m, h - m], [m, m]].map(([x, y]) => new THREE.Vector3(x, 0.3, y));
    const edge = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, dashSize: 18, gapSize: 14 }));
    edge.computeLineDistances(); edge.renderOrder = 2;
    edgeGroup.add(edge);
  }
  buildEdge(C.world);

  /** Seekarte der offenen Welt setzen: Inseln, Häfen, Kartenrand */
  function setMap(m) {
    map = m;
    islands?.dispose();
    islands = m ? createIslands3D(scene, m, Q) : null;
    buildEdge(m ?? C.world);
    // Küsten für Lagune und Brandung im Wasser-Shader (größte Kreise zuerst)
    const blobs = (m?.islands ?? []).flatMap(i => i.blobs).sort((a, b) => b.r - a.r).slice(0, MAX_SHORE);
    blobs.forEach((b, i) => waterMat.uniforms.uShore.value[i].set(b.x, b.y, b.r * 1.04));
    waterMat.uniforms.uShoreN.value = blobs.length;
  }

  // ---- Schiffe ----------------------------------------------------------
  const L = C.ship.length, B = C.ship.beam, TOP = C.ship.hullTop;
  const MAST_H = [0.88, 1, 0.8].map(f => f * C.ship.rigTop);
  const MAST_W = [1.75, 2.05, 1.5];
  const flagTextures = Object.fromEntries(['player', 'enemy', 'haendler', 'piraten', 'bot', 'struck'].map(k => [k, flagTex(k)]));
  const shadowMat = new THREE.MeshBasicMaterial({ color: '#00141c', transparent: true, opacity: 0.28, depthWrite: false });
  const ships = {};

  function buildShip(team) {
    const col = COLORS[team] || COLORS.enemy;
    const mat = {
      hull: new THREE.MeshStandardMaterial({ color: col.hull, roughness: 0.85 }),
      stripe: new THREE.MeshStandardMaterial({ color: col.stripe, roughness: 0.6 }),
      deck: new THREE.MeshStandardMaterial({ color: COLORS.deck, roughness: 0.9 }),
      wood: new THREE.MeshStandardMaterial({ color: COLORS.wood, roughness: 0.8 }),
      gun: new THREE.MeshStandardMaterial({ color: '#16110d', roughness: 0.5, metalness: 0.4 }),
      sail: new THREE.MeshStandardMaterial({ color: col.sail, roughness: 1, side: THREE.DoubleSide }),
      flag: new THREE.MeshBasicMaterial({ map: flagTextures[team] || flagTextures.enemy, side: THREE.DoubleSide }),
      gunport: new THREE.MeshStandardMaterial({ color: '#120c08', roughness: 0.9 }),
      window: new THREE.MeshBasicMaterial({ color: '#ffd889' }),
    };
    const root = new THREE.Group();          // Position und Kurs
    const body = new THREE.Group();          // Krängung, Schaukeln, Sinken
    root.add(body);

    body.add(new THREE.Mesh(extrudeHull(L, B, TOP + 3, -3), mat.hull));
    body.add(new THREE.Mesh(extrudeHull(L * 1.008, B * 1.04, 0.8, TOP - 1.6), mat.stripe));
    body.add(new THREE.Mesh(flatHull(L * 0.86, B * 0.72, TOP + 0.02), mat.deck));
    const qd = new THREE.Mesh(new THREE.BoxGeometry(B * 0.62, 1.3, L * 0.2), mat.deck);   // Achterdeck
    qd.position.set(0, TOP + 0.6, L * 0.33); body.add(qd);
    const bow = spar(new THREE.Vector3(0, TOP + 1, -L * 0.46), new THREE.Vector3(0, TOP + 5, -L * 0.46 - 14), 0.45, 0.2, mat.wood);
    body.add(bow);                                                                         // Bugspriet
    const gunGeo = new THREE.CylinderGeometry(0.32, 0.4, 2.2, 6); gunGeo.rotateZ(Math.PI / 2);
    for (let i = 0; i < C.ship.guns; i++) {
      const z = (i / (C.ship.guns - 1) - 0.5) * L * 0.62;
      for (const sg of [-1, 1]) {
        const g = new THREE.Mesh(gunGeo, mat.gun);
        g.position.set(sg * (B * 0.5 + 0.2), C.ship.gunHeight + 0.4, z);
        body.add(g);
      }
    }

    const masts = C.ship.masts.map((cm, mi) => {
      const z = cm.pos * L, hgt = MAST_H[mi], wf = MAST_W[mi];
      const group = new THREE.Group(); group.position.set(0, TOP, z); body.add(group);
      group.add(spar(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, hgt, 0), 0.6, 0.3, mat.wood));
      const rig = new THREE.Group(); group.add(rig);                        // dreht sich zum Wind
      const sails = [
        { top: hgt * 0.6, height: hgt * 0.3, width: B * wf },
        { top: hgt * 0.92, height: hgt * 0.28, width: B * wf * 0.78 },
      ].map(def => {
        const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, def.width * 1.08, 6), mat.wood);
        yard.rotation.z = Math.PI / 2; yard.position.y = def.top; rig.add(yard);
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 6, 4), mat.sail);
        rig.add(mesh);
        return { ...def, mesh };
      });
      // Gebrochener Mast: liegt quer über der Bordwand im Wasser (wie im 2D-Renderer)
      const side = mi % 2 ? 1 : -1;
      const fallen = new THREE.Group();
      fallen.add(spar(new THREE.Vector3(0, TOP, z), new THREE.Vector3(side * B * 2.3, 0.2, z + L * 0.18), 0.6, 0.3, mat.wood));
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(B * 1.2, 5), mat.sail);
      cloth.rotation.x = -Math.PI / 2; cloth.rotation.z = -side * 0.45;
      cloth.position.set(side * B * 1.4, 0.35, z + L * 0.11); fallen.add(cloth);
      fallen.visible = false; body.add(fallen);
      return { group, rig, sails, fallen };
    });

    // Details für die Nahansicht (ab Stufe mittel): Reling, Stückpforten,
    // Heckfenster, Wanten, Mastkorb, Hecklaterne
    const detail = new THREE.Group(); body.add(detail);
    const portGeo = new THREE.BoxGeometry(0.3, 1.3, 1.6);
    for (let i = 0; i < C.ship.guns; i++) {
      const z = (i / (C.ship.guns - 1) - 0.5) * L * 0.62;
      for (const sg of [-1, 1]) {
        const pf = new THREE.Mesh(portGeo, mat.gunport);
        pf.position.set(sg * (B * 0.5 - 0.05), C.ship.gunHeight + 0.4, z);
        detail.add(pf);
      }
    }
    for (const sg of [-1, 1]) {                                              // Reling
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.2, L * 0.72), mat.wood);
      rail.position.set(sg * B * 0.42, TOP + 0.6, -L * 0.04); detail.add(rail);
    }
    const stern = new THREE.Mesh(new THREE.BoxGeometry(B * 0.55, 1.4, 0.2), mat.window);  // Heckfenster
    stern.position.set(0, TOP - 1.2, L * 0.5 + 0.05); detail.add(stern);
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.7, 8, 6), mat.window);
    lantern.position.set(0, TOP + 3.2, L * 0.5 - 0.6); detail.add(lantern);
    const shroudMat = new THREE.LineBasicMaterial({ color: '#2a2016', transparent: true, opacity: 0.7 });
    const pts = [];
    C.ship.masts.forEach((cm, mi) => {
      const z = cm.pos * L, top = TOP + MAST_H[mi] * 0.95;
      for (const sg of [-1, 1]) for (const dz of [-3, 0, 3]) pts.push(new THREE.Vector3(0, top, z), new THREE.Vector3(sg * B * 0.5, TOP + 0.6, z + dz + 3));
      if (mi < C.ship.masts.length - 1) {                                     // Stage zum nächsten Mast
        const nz = C.ship.masts[mi + 1].pos * L;
        pts.push(new THREE.Vector3(0, top, z), new THREE.Vector3(0, TOP + MAST_H[mi + 1] * 0.6, nz));
      }
    });
    pts.push(new THREE.Vector3(0, TOP + MAST_H[0] * 0.95, C.ship.masts[0].pos * L), new THREE.Vector3(0, TOP + 5, -L * 0.46 - 14));
    detail.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), shroudMat));
    const nestMast = C.ship.masts.length > 1 ? 1 : 0;
    const nest = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.2, 1.2, 8), mat.wood);
    nest.position.set(0, TOP + MAST_H[nestMast] * 0.72, C.ship.masts[nestMast].pos * L); detail.add(nest);

    // Flagge am Heck
    const pole = spar(new THREE.Vector3(0, TOP, L * 0.46), new THREE.Vector3(0, TOP + 12, L * 0.46), 0.22, 0.15, mat.wood);
    body.add(pole);
    const flagPivot = new THREE.Group(); flagPivot.position.set(0, TOP + 11, L * 0.46); body.add(flagPivot);
    const flagGeo = new THREE.PlaneGeometry(6, 3.8, 6, 1); flagGeo.translate(3, 0, 0);
    const flag = new THREE.Mesh(flagGeo, mat.flag); flagPivot.add(flag);
    flag.userData.base = Float32Array.from(flagGeo.attributes.position.array);

    // Schatten auf dem Wasser (in Weltkoordinaten, versetzt zur Sonne)
    const shadow = new THREE.Mesh(flatHull(L * 1.05, B * 1.4, 0), shadowMat);
    shadow.renderOrder = 1;
    scene.add(shadow);

    // Feuerbereiche der Breitseiten (lokal am Schiff, flach auf dem Wasser)
    const arcs = {};
    for (const side of ['port', 'starboard']) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide }));
      m.renderOrder = 4; m.visible = false; m.frustumCulled = false;
      root.add(m); arcs[side] = m;
    }

    body.traverse(o => { if (o.isMesh && o.material !== mat.flag && o.material !== mat.window) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(root);
    return { root, body, mat, masts, flagPivot, flag, shadow, arcs, detail, phase: Math.random() * 10, baseSail: new THREE.Color(col.sail) };
  }

  const sailTmp = new THREE.Color(), rotten = new THREE.Color('#8b7f69');
  function shapeSail(sail, reef, belly) {
    const pos = sail.mesh.geometry.attributes.position, uv = sail.mesh.geometry.attributes.uv;
    const h = sail.height * reef;
    for (let i = 0; i < pos.count; i++) {
      const u = uv.getX(i) - 0.5, v = 1 - uv.getY(i);                   // v: 0 oben, 1 unten
      const bulge = (1 - 4 * u * u) * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, v * 1.15)));
      pos.setXYZ(i, u * sail.width * (1 - 0.08 * v), sail.top - 0.4 - v * h, -belly * bulge * reef);
    }
    pos.needsUpdate = true;
    sail.mesh.geometry.computeVertexNormals();
  }

  function updateShip(state, s) {
    const v = ships[s.id] || (ships[s.id] = buildShip(s.team));
    if (s.ghost) { v.root.visible = v.shadow.visible = false; return v; }   // Kamera-Platzhalter im Hafen
    const sinking = !s.alive && !s.struck;
    const sinkDepth = sinking ? Math.pow(s.sinkT, 1.4) * 1.3 : 0;
    const visible = sinkDepth < C.ship.rigTop + 8;
    v.root.visible = visible; v.shadow.visible = visible && sinkDepth < 3;
    if (!visible) return v;

    const t = state.time;
    v.root.position.set(s.x, 0, s.y);
    v.detail.visible = Q.shipDetail && camera.position.distanceToSquared(v.root.position) < 1300 * 1300;
    v.root.rotation.y = -s.heading;
    const bob = calm ? 0 : Math.sin(t * 1.3 + v.phase) * 0.25;
    v.body.position.y = bob - sinkDepth;
    v.body.rotation.x = (calm ? 0 : Math.sin(t * 0.9 + v.phase) * 0.012) + (sinking ? s.sinkT * 0.05 : 0);
    v.body.rotation.z = s.heel + (calm ? 0 : Math.sin(t * 1.1 + v.phase * 2) * 0.015) + (sinking ? s.sinkT * 0.035 : 0);

    v.shadow.position.set(s.x + 2.5, 0.06, s.y + 3.5);
    v.shadow.rotation.y = -s.heading;

    // Segel: zum Wind gebrasst, bauschen sich je nach Windeinfall
    const relTo = Sim.wrap(state.wind.from + Math.PI - s.heading);       // Wind (wohin) im Schiffssystem
    const yard = Sim.clamp(relTo / 2, -0.75, 0.75);
    const nx = Math.sin(yard), ny = -Math.cos(yard), lwx = Math.sin(relTo), lwy = -Math.cos(relTo);
    const belly = (nx * lwx + ny * lwy) * (0.8 + 2.6 * s.sail) * (s.alive ? 1 : 0.3);
    const reef = 0.07 + 0.93 * s.sail;
    s.masts.forEach((m, mi) => {
      const mv = v.masts[mi];
      mv.group.visible = m.up; mv.fallen.visible = !m.up;
      if (!m.up) return;
      mv.rig.rotation.y = -yard;
      for (const sail of mv.sails) shapeSail(sail, reef, belly);
    });
    const dmg = 1 - s.sails / s.sailsMax;
    v.mat.sail.color.copy(sailTmp.copy(v.baseSail).lerp(rotten, dmg * 0.7));

    // Flagge weht mit dem Wind
    const wt = windVec(state), ch = Math.cos(s.heading), sh = Math.sin(s.heading);
    const lx = wt.x * ch + wt.y * sh, lz = -wt.x * sh + wt.y * ch;
    v.flagPivot.rotation.y = Math.atan2(-lz, lx);
    const fpos = v.flag.geometry.attributes.position, base = v.flag.userData.base;
    for (let i = 0; i < fpos.count; i++) {
      const x = base[i * 3];
      fpos.setZ(i, Math.sin(x * 0.9 - t * 9 + v.phase) * 0.25 * x / 3);
    }
    fpos.needsUpdate = true;
    v.mat.flag.map = s.struck ? flagTextures.struck : flagTextures[s.team] || flagTextures.enemy;
    return v;
  }

  /** Feuerbereich der eigenen Breitseiten (nur wenn geladen) */
  function updateArcs(v, s, enemy) {
    const c = C.ship, half = c.length * 0.31;
    for (const side of ['port', 'starboard']) {
      const m = v.arcs[side];
      m.visible = s.alive && !s.ghost && s.reload[side] <= 0;
      if (!m.visible) continue;
      const sg = side === 'starboard' ? 1 : -1;
      const reach = Math.min(Sim.predictImpact(s, side).range, c.maxRange);
      const inArc = enemy && enemy.alive &&
        Math.hypot(enemy.x - s.x, enemy.y - s.y) < reach &&
        Math.abs(Sim.wrap(Sim.bearing(s, enemy) - s.heading - sg * Math.PI / 2)) < 0.18;
      const sw = Math.tan(c.spread) * reach, y = 0.4;
      const p = m.geometry.attributes.position;
      p.setXYZ(0, sg * c.beam / 2, y, -half); p.setXYZ(1, sg * reach, y, -half - sw);
      p.setXYZ(2, sg * reach, y, half + sw); p.setXYZ(3, sg * c.beam / 2, y, half);
      p.needsUpdate = true;
      m.material.color.set(inArc ? 0x7ee0a1 : 0xffffff);
      m.material.opacity = inArc ? 0.2 : 0.06;
    }
  }

  // ---- Visier: Linie und Kreis je Breitseite ---------------------------
  const aims = {};
  for (const side of ['port', 'starboard']) {
    const mat = new THREE.LineDashedMaterial({ color: 0xffffff, transparent: true, dashSize: 6, gapSize: 6, depthWrite: false });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), mat);
    const circlePts = [];
    for (let i = 0; i <= 40; i++) circlePts.push(new THREE.Vector3(Math.cos(i / 40 * Math.PI * 2), 0, Math.sin(i / 40 * Math.PI * 2)));
    const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(circlePts), mat);
    line.frustumCulled = false; line.renderOrder = ring.renderOrder = 5;
    scene.add(line, ring);
    aims[side] = { line, ring };
  }
  function updateAim(s) {
    for (const side of ['port', 'starboard']) {
      const a = aims[side];
      a.line.visible = a.ring.visible = s.alive && !s.ghost;
      if (!a.line.visible) continue;
      const imp = Sim.predictImpact(s, side);
      const sg = side === 'starboard' ? 1 : -1;
      const ox = s.x + Math.cos(s.heading) * sg * B / 2, oy = s.y + Math.sin(s.heading) * sg * B / 2;
      const p = a.line.geometry.attributes.position;
      p.setXYZ(0, ox, 0.5, oy); p.setXYZ(1, imp.x, 0.5, imp.y); p.needsUpdate = true;
      a.line.computeLineDistances();
      const r = Math.max(6, imp.range * Math.tan(C.ship.spread * C.ammo[s.loaded[side]].spread));
      a.ring.position.set(imp.x, 0.5, imp.y); a.ring.scale.set(r, 1, r);
      const ready = s.reload[side] === 0;
      a.line.material.color.set(s.loaded[side] === 'chain' ? '#8fd3ff' : s.loaded[side] === 'grape' ? '#e7c26a' : '#ffffff');
      a.line.material.opacity = ready ? 0.6 : 0.2;
    }
  }

  // ---- Kanonenkugeln -------------------------------------------------------
  const MAX_BALLS = 512;
  const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.3 }), MAX_BALLS);
  const ballShadows = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#00141c', transparent: true, opacity: 0.3, depthWrite: false }), MAX_BALLS);
  balls.frustumCulled = ballShadows.frustumCulled = false; ballShadows.renderOrder = 3;
  balls.count = ballShadows.count = 0;
  scene.add(balls, ballShadows);
  const ballCol = { round: new THREE.Color('#1a1a1a'), chain: new THREE.Color('#4a4a4a'), grape: new THREE.Color('#6a6a6a') };
  const mtx = new THREE.Matrix4(), q0 = new THREE.Quaternion(), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  function updateBalls(state) {
    let n = 0;
    for (const b of state.balls) {
      if (b.z < 0 || n >= MAX_BALLS) continue;
      const r = b.ammo === 'grape' ? 0.8 : b.ammo === 'chain' ? 1.1 : 1.3;
      balls.setMatrixAt(n, mtx.compose(v3.set(b.x, b.z, b.y), q0, sc.set(r, r, r)));
      balls.setColorAt(n, ballCol[b.ammo] || ballCol.round);
      ballShadows.setMatrixAt(n, mtx.compose(v3.set(b.x + b.z * 0.25, 0.12, b.y + b.z * 0.2), q0, sc.set(r, 1, r)));
      n++;
    }
    balls.count = ballShadows.count = n;
    balls.instanceMatrix.needsUpdate = ballShadows.instanceMatrix.needsUpdate = true;
    if (balls.instanceColor) balls.instanceColor.needsUpdate = true;
  }

  // ---- Kielwasser --------------------------------------------------------
  const MAX_WAKE = 90;
  const wakeMeshes = {};
  function wakeMesh(id) {
    if (wakeMeshes[id]) return wakeMeshes[id];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_WAKE * 2 * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_WAKE * 2 * 4), 4));
    const idx = [];
    for (let i = 0; i < MAX_WAKE - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    m.frustumCulled = false; m.renderOrder = 2;
    scene.add(m);
    return (wakeMeshes[id] = m);
  }
  function updateWakes(state) {
    if (!(state.time - lastWakeT < Q.wakeEvery && lastWakeT <= state.time)) {
      lastWakeT = state.time;
      for (const s of state.ships) {
        const list = wakes[s.id] || (wakes[s.id] = []);
        if (s.alive && Math.abs(s.speed) > 0.8) {
          list.push({ x: s.x - Math.sin(s.heading) * L * 0.45, y: s.y + Math.cos(s.heading) * L * 0.45, t: state.time, v: Math.abs(s.speed) });
        }
        while (list.length > MAX_WAKE) list.shift();
      }
      // Alte Spuren verblassen, auch von Schiffen, die nicht mehr da sind
      for (const id in wakes) {
        const list = wakes[id];
        while (list.length && (state.time - list[0].t > 7 || list[0].t > state.time)) list.shift();
      }
    }
    for (const id in wakes) {
      const list = wakes[id], m = wakeMesh(id);
      const pos = m.geometry.attributes.position, col = m.geometry.attributes.color;
      for (let i = 0; i < list.length; i++) {
        const p = list[i], a = list[Math.max(0, i - 1)], b = list[Math.min(list.length - 1, i + 1)];
        let dx = b.x - a.x, dy = b.y - a.y; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
        const age = state.time - p.t, w = (4 + age * 4) / 2;
        const alpha = i === list.length - 1 ? 0 : Math.max(0, 0.4 * (1 - age / 7)) * Math.min(1, p.v / 8);
        pos.setXYZ(i * 2, p.x - dy * w, 0.1, p.y + dx * w);
        pos.setXYZ(i * 2 + 1, p.x + dy * w, 0.1, p.y - dx * w);
        col.setXYZW(i * 2, 0.92, 0.98, 0.98, alpha); col.setXYZW(i * 2 + 1, 0.92, 0.98, 0.98, alpha);
      }
      pos.needsUpdate = col.needsUpdate = true;
      m.geometry.setDrawRange(0, Math.max(0, list.length - 1) * 6);
    }
  }

  // ---- Partikel (Sprites aus einem Pool) -----------------------------
  const dot = softDot();
  const spritePool = [], ringPool = [];
  const ringGeo = new THREE.RingGeometry(0.82, 1, 40).rotateX(-Math.PI / 2);
  function getSprite() {
    const s = spritePool.pop() || (() => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, transparent: true, depthWrite: false }));
      sp.renderOrder = 10; scene.add(sp); return sp;
    })();
    s.visible = true; return s;
  }
  function getRing() {
    const r = ringPool.pop() || (() => {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xf0fcfc, transparent: true, depthWrite: false }));
      m.renderOrder = 3; scene.add(m); return m;
    })();
    r.visible = true; return r;
  }
  const STYLE = {
    smoke: { color: '#ebebe6', blend: THREE.NormalBlending },
    dark: { color: '#2b2520', blend: THREE.NormalBlending },
    flash: { color: '#ffc870', blend: THREE.AdditiveBlending },
    fire: { color: '#ff9a3c', blend: THREE.AdditiveBlending },
    drop: { color: '#f0fcfc', blend: THREE.NormalBlending },
    cloth: { color: '#f0ead7', blend: THREE.NormalBlending },
    splinter: { color: '#7a5028', blend: THREE.NormalBlending },
  };
  /** Partikel hinzufügen. x/y = Sim-Ebene, h = Höhe */
  function spawn(p) {
    if (p.k !== 'ring' && Q.particles < 1 && Math.random() > Q.particles) return;   // weniger Partikel auf schwachen Geräten
    p.age = p.age || 0; p.h = p.h || 0; p.vh = p.vh || 0;
    if (p.k === 'ring') { p.obj = getRing(); p.obj.visible = p.age >= 0; }
    else {
      p.obj = getSprite();
      const st = STYLE[p.k === 'smoke' && p.dark ? 'dark' : p.k];
      p.obj.material.color.set(st.color); p.obj.material.blending = st.blend;
    }
    fx.push(p);
  }
  function release(p) {
    p.obj.visible = false;
    (p.k === 'ring' ? ringPool : spritePool).push(p.obj);
  }
  function updateFx(dt) {
    for (const p of fx) {
      p.age += dt;
      if (p.vx !== undefined) { p.x += p.vx * dt; p.y += p.vy * dt; if (p.k !== 'smoke') { p.vx *= 0.94; p.vy *= 0.94; } }
      p.h += p.vh * dt;
      if (p.grav) p.vh -= p.grav * dt;
      if (p.grow) p.r += p.grow * dt;
      if (p.grav && p.h < 0) p.age = p.life;
    }
    for (let i = fx.length - 1; i >= 0; i--) if (fx[i].age >= fx[i].life) { release(fx[i]); fx.splice(i, 1); }
    for (const t of texts) { t.age += dt; t.x += t.vx * dt; t.y += t.vy * dt; t.h += t.vh * dt; }
    for (let i = texts.length - 1; i >= 0; i--) if (texts[i].age >= texts[i].life) texts.splice(i, 1);
  }
  function drawFx() {
    for (const p of fx) {
      const o = p.obj;
      if (p.age < 0) { o.visible = false; continue; }
      o.visible = true;
      const k = p.age / p.life;
      if (p.k === 'ring') {
        o.position.set(p.x, 0.25, p.y); o.scale.set(p.r, 1, p.r);
        o.material.opacity = 0.7 * (1 - k);
        continue;
      }
      o.position.set(p.x, p.h, p.y);
      let size = 1.4, op = 1 - k;
      if (p.k === 'smoke') { size = p.r * 2; op = (p.dark ? 0.55 : 0.6) * (1 - k); }
      else if (p.k === 'flash') { size = p.r * 2.4 * (1 - k * 0.5); }
      else if (p.k === 'fire') { size = p.r * 2 * (1 - k * 0.6); op = 0.9 * (1 - k); }
      else if (p.k === 'drop') { size = 1.6; op = 0.85 * (1 - k); }
      else if (p.k === 'cloth') { size = 2.2; }
      else if (p.k === 'splinter') { size = 1.5; }
      o.scale.set(size, size, 1);
      o.material.opacity = op;
    }
  }

  // ---- Banner, Salven, Ereignisse (wie im 2D-Renderer) ----------------
  function showBanner(text, sub, bad) {
    if (observer || !banner) return;           // Beobachter: keine Kampf-Hinweise für fremde Schiffe
    banner.innerHTML = '';
    banner.append(text);
    if (sub) { const sm = document.createElement('small'); sm.textContent = sub; banner.append(sm); }
    banner.className = ''; void banner.offsetWidth;
    banner.className = 'show' + (bad ? ' bad' : '');
  }
  function windVec(state) {
    const to = state.wind.from + Math.PI;
    return { x: Math.sin(to), y: -Math.cos(to) };
  }
  const floatText = (x, y, h, text, color, small) => texts.push({ x, y, h, vx: rnd(-4, 4), vy: 0, vh: 9, age: 0, life: small ? 1.4 : 1.2, text, color, small });

  function onEvents(events, state) {
    const wt = windVec(state);
    for (const e of events) {
      if (e.type === 'broadside') {
        salvos[e.ship + ':' + e.salvo] = { ship: e.ship, hits: 0, rig: 0, onMe: 0, t: state.time };
        if (e.ship === 'player') shake(0.25);
      } else if (e.type === 'hit') {
        const sv = salvos[e.by + ':' + e.salvo]; if (sv) { sv.hits++; if (e.ship === 'player') sv.onMe++; }
        floatText(e.x, e.y, (e.z || 0) + 8, '-' + Math.round(e.dmg), e.ship === 'player' ? '#ff6b5f' : '#fff3c4');
        if (e.ship === 'player') {
          shake(0.12);
          vignette.style.opacity = '0.8';
          clearTimeout(vignette._t); vignette._t = setTimeout(() => (vignette.style.opacity = '0'), 160);
        }
        spawn({ k: 'flash', x: e.x, y: e.y, h: Math.max(1, e.z || 2), life: 0.12, r: 4 });
        for (let i = 0; i < 7; i++) spawn({ k: 'splinter', x: e.x, y: e.y, h: Math.max(1, e.z || 2), vx: rnd(-30, 30), vy: rnd(-30, 30), vh: rnd(6, 16), grav: 30, life: rnd(0.5, 0.9) });
        spawn({ k: 'smoke', x: e.x, y: e.y, h: 4, vx: wt.x * 5, vy: wt.y * 5, vh: 2, r: 2, grow: 4, life: 1.2, dark: true });
        if (e.rake) {
          if (e.by === 'player') showBanner('Raking!', e.zone === 'stern' ? 'Längsfeuer durchs Heck' : 'Längsfeuer durch den Bug');
          else if (e.ship === 'player') showBanner('Du wirst geraked!', 'Dreh das Heck weg', true);
        }
      } else if (e.type === 'sunk') {
        shake(0.9);
        for (let i = 0; i < 3; i++) spawn({ k: 'ring', x: e.x, y: e.y, age: -i * 0.5, life: 2.5, r: 10, grow: 30 });
      } else if (e.type === 'bounce') {
        spawn({ k: 'flash', x: e.x, y: e.y, h: Math.max(1, e.z || 2), life: 0.08, r: 2.5 });
        floatText(e.x, e.y, (e.z || 0) + 6, 'abgeprallt', '#c9d6d6', true);
      } else if (e.type === 'rig') {
        const sv = salvos[e.by + ':' + e.salvo]; if (sv) sv.rig++;
        for (let i = 0; i < 3; i++) spawn({ k: 'cloth', x: e.x, y: e.y, h: e.z || 15, vx: rnd(-14, 14), vy: rnd(-14, 14), vh: rnd(-2, 4), grav: 8, life: rnd(0.8, 1.4) });
      } else if (e.type === 'mastFall') {
        shake(e.ship === 'player' ? 0.5 : 0.2);
        showBanner('Mast gebrochen!', (e.ship === 'player' ? 'Dein ' : 'Feindlicher ') + e.name, e.ship === 'player');
        spawn({ k: 'ring', x: e.x, y: e.y, life: 1.6, r: 8, grow: 26 });
      } else if (e.type === 'struck') {
        shake(0.4);
      } else if (e.type === 'fire') {
        if (e.ship !== 'player') showBanner('Feuer an Bord!', 'Der Gegner brennt');
        else showBanner('Feuer an Bord!', 'Taste F löscht schneller', true);
      } else if (e.type === 'gunLost' && e.ship === 'player') {
        const p = Sim.getShip(state, 'player');
        floatText(p.x, p.y, 22, 'Kanone zerstört', '#ff6b5f', true);
      } else if (e.type === 'shot') {
        spawn({ k: 'flash', x: e.x + e.dx * 3, y: e.y + e.dy * 3, h: 3, life: 0.09, r: 3.5 });
        for (let i = 0; i < 3; i++) spawn({ k: 'smoke', x: e.x + e.dx * 5, y: e.y + e.dy * 5, h: 3,
          vx: e.dx * rnd(10, 22) + wt.x * 6, vy: e.dy * rnd(10, 22) + wt.y * 6, vh: rnd(1, 3),
          r: rnd(3, 5), grow: rnd(6, 9), life: rnd(1.6, 2.6) });
      } else if (e.type === 'splash') {
        spawn({ k: 'ring', x: e.x, y: e.y, life: 0.9, r: 1.5, grow: 14 });
        for (let i = 0; i < 6; i++) spawn({ k: 'drop', x: e.x, y: e.y, h: 0.5, vx: rnd(-6, 6), vy: rnd(-6, 6), vh: rnd(8, 18), grav: 40, life: 1.2 });
      }
    }
  }

  function checkSalvos(state) {
    for (const key in salvos) {
      const sv = salvos[key];
      if (state.time < sv.t) { delete salvos[key]; continue; }
      if (state.time - sv.t < 4) continue;
      delete salvos[key];
      if (sv.ship === 'player' && sv.hits >= 5) showBanner('Volltreffer!', `${sv.hits} Kugeln durchgeschlagen`);
      else if (sv.ship === 'player' && sv.rig >= 5) showBanner('Takelage zerfetzt!', `${sv.rig} Treffer in den Segeln`);
      else if (sv.ship !== 'player' && sv.onMe >= 5) showBanner('Schwer getroffen!', `${sv.hits} Treffer in deinem Rumpf`, true);
    }
  }

  /** Beschädigte Schiffe qualmen, schwer beschädigte und Wracks brennen */
  function spawnDamageFx(state, dt) {
    const wt = windVec(state);
    for (const s of state.ships) {
      const dmg = 1 - s.structure / s.structureMax;
      if (s.struck) continue;
      if (s.alive && dmg < 0.45 && !s.fire) continue;
      if (!s.alive && s.sinkT > 5) continue;
      const rate = s.alive ? Math.max(0, dmg - 0.4) * 14 + (s.fire ? 18 : 0) : 22;
      if (Math.random() > rate * dt) continue;
      const along = rnd(-0.35, 0.35) * L, side = rnd(-3, 3);
      const x = s.x + Math.sin(s.heading) * along + Math.cos(s.heading) * side;
      const y = s.y - Math.cos(s.heading) * along + Math.sin(s.heading) * side;
      spawn({ k: 'smoke', x, y, h: TOP + 1, vx: wt.x * 9, vy: wt.y * 9, vh: rnd(4, 7), r: rnd(2.5, 4), grow: rnd(5, 8), life: rnd(1.8, 3), dark: true });
      if (!s.alive || s.fire || dmg > 0.7) spawn({ k: 'fire', x, y, h: TOP + 1, vx: wt.x * 4, vy: wt.y * 4, vh: rnd(3, 6), r: rnd(2.5, 4), life: rnd(0.4, 0.7) });
    }
  }

  // ---- Kamera ----------------------------------------------------------
  const cam = { yaw: 0, tilt: CAM.tilt, dist: CAM.dist };
  const goal = { ...cam };
  const resetCam = () => Object.assign(goal, { yaw: 0, tilt: CAM.tilt, dist: CAM.dist });
  let drag = null;

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const d = e.deltaY || e.deltaX;
    if (e.shiftKey) goal.tilt = Sim.clamp(goal.tilt + (d > 0 ? 3 : -3) * DEG, CAM.minTilt, CAM.maxTilt);
    else goal.dist = Sim.clamp(goal.dist * (d > 0 ? 1.12 : 1 / 1.12), CAM.minDist, CAM.maxDist);
  }, { passive: false });
  // Kamera ziehen: mittlere Maustaste oder Umschalt + Linksklick. Läuft in der
  // Capture-Phase am Fenster, damit der Klick nicht zusätzlich eine Breitseite auslöst.
  addEventListener('pointerdown', e => {
    if (e.target !== canvas || !(e.button === 1 || (e.button === 0 && e.shiftKey) || (observer && e.button === 2))) return;
    e.stopPropagation(); e.preventDefault();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture?.(e.pointerId);
  }, { capture: true });
  addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    goal.yaw -= (e.clientX - drag.x) * 0.006;
    goal.tilt = Sim.clamp(goal.tilt + (e.clientY - drag.y) * 0.005, CAM.minTilt, CAM.maxTilt);
    cam.yaw = goal.yaw; cam.tilt = goal.tilt;                         // beim Ziehen direkt folgen
    drag.x = e.clientX; drag.y = e.clientY;
  });
  const endDrag = e => { if (drag && e.pointerId === drag.id) drag = null; };
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
  canvas.addEventListener('auxclick', e => e.preventDefault());
  if (observer) canvas.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('keydown', e => { if (e.code === 'KeyC' && !e.repeat) resetCam(); });

  // Für die Touch-Steuerung (touch.js): Pinch-Zoom und Drehen mit zwei Fingern
  const camera3d = {
    zoomBy(f) { goal.dist = Sim.clamp(goal.dist / f, CAM.minDist, CAM.maxDist); cam.dist = goal.dist; },
    orbit(dx, dy) {
      goal.yaw -= dx * 0.006;
      goal.tilt = Sim.clamp(goal.tilt + dy * 0.005, CAM.minTilt, CAM.maxTilt);
      cam.yaw = goal.yaw; cam.tilt = goal.tilt;
    },
    reset: resetCam,
    get yaw() { return cam.yaw; },
    get dist() { return cam.dist; },
    /** Beobachter: Zoom direkt setzen (z. B. ganze Karte zeigen) */
    setDist(d) { goal.dist = Sim.clamp(d, CAM.minDist, CAM.maxDist); },
  };

  const target = new THREE.Vector3();
  function placeCamera(player, dt) {
    const k = 1 - Math.exp(-dt * 10);
    cam.dist += (goal.dist - cam.dist) * k;
    cam.tilt += (goal.tilt - cam.tilt) * k;
    cam.yaw += (goal.yaw - cam.yaw) * k;
    // Nah am Schiff senkt sich die Kamera Richtung Horizont (Kapitänsblick)
    const close = smooth(420, CAM.minDist, cam.dist);
    const tilt = cam.tilt + (Math.min(cam.tilt, CAM.closeTilt) - cam.tilt) * close;
    const look = player.alive ? 3 : 0;
    target.set(player.x + Math.sin(player.heading) * player.speed * look, close * 8,
      player.y - Math.cos(player.heading) * player.speed * look);
    const sh = trauma * trauma * 16 * (cam.dist / CAM.dist);
    const jx = sh * (Math.random() * 2 - 1), jz = sh * (Math.random() * 2 - 1);
    const hz = Math.cos(tilt) * cam.dist;
    camera.position.set(target.x + Math.sin(cam.yaw) * hz + jx, target.y + Math.sin(tilt) * cam.dist, target.z + Math.cos(cam.yaw) * hz + jz);
    camera.lookAt(target.x + jx, target.y, target.z + jz);
    camera.near = Math.max(1, cam.dist * 0.04);
    camera.far = cam.dist * 12 + 4000;
    camera.updateProjectionMatrix();
    scene.fog.near = cam.dist * 2.2; scene.fog.far = cam.dist * 8 + 2000;
    water.position.set(target.x, 0, target.z);
    if (observer) { const ws = Math.max(40000, cam.dist * 14); water.scale.set(ws, ws, 1); }
    skyDome.position.copy(camera.position);
    skyDome.scale.setScalar(camera.far * 0.9);
    // Schattenkamera folgt dem Blickpunkt, Größe passend zum Zoom
    if (Q.shadows) {
      const r = Sim.clamp(cam.dist * 1.1, 250, 1400);
      const sc = sun.shadow.camera;
      if (Math.abs(sc.right - r) > 20) { sc.left = sc.bottom = -r; sc.right = sc.top = r; sc.updateProjectionMatrix(); }
      sun.target.position.set(target.x, 0, target.z);
      sun.position.set(target.x + sunDir.x * 1500, sunDir.y * 1500, target.z + sunDir.z * 1500);
    }
  }

  // ---- Bildschirm <-> Welt -------------------------------------------------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  /** Bildschirm -> Welt (Schnitt des Sichtstrahls mit der Wasseroberfläche) */
  function screenToWorld(px, py) {
    ndc.set((px / (W || 1)) * 2 - 1, -(py / (H || 1)) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    let t = d.y < -1e-4 ? -o.y / d.y : Infinity;
    const far = 6000;
    if (!(t < far)) {                     // Strahl geht über den Horizont: weit entfernten Punkt nehmen
      const hl = Math.hypot(d.x, d.z) || 1;
      return { x: o.x + d.x / hl * far, y: o.z + d.z / hl * far };
    }
    return { x: o.x + d.x * t, y: o.z + d.z * t };
  }
  const proj = new THREE.Vector3();
  function toScreen(x, h, y) {
    proj.set(x, h, y).project(camera);
    return { x: (proj.x + 1) / 2 * W, y: (1 - proj.y) / 2 * H, behind: proj.z > 1 };
  }

  // ---- 2D-Overlay: Schadenszahlen und Gegner-Pfeil ----------------------
  const TEAM_COLOR = { haendler: '#f0c75e', piraten: '#ff8a7a', enemy: '#ff5a4e', player: '#8fd3ff', bot: '#c9a7ff' };
  function drawOverlay(player, enemy, state) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.textAlign = 'center';
    // Inselnamen und Schiffsnamen (nur in der offenen Welt)
    if (map) {
      ctx.font = '700 15px Cinzel, Georgia, serif';
      for (const isl of map.islands) {
        const p = toScreen(isl.x, 80, isl.y);
        if (p.behind || p.x < -100 || p.x > W + 100 || p.y < -40 || p.y > H + 40) continue;
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(6,42,51,.85)'; ctx.strokeText(isl.name, p.x, p.y);
        ctx.fillStyle = '#fff3c4'; ctx.fillText(isl.name, p.x, p.y);
      }
      ctx.font = '600 12px Barlow, sans-serif';
      for (const s of state.ships) {
        if (s.id === 'player' || s.ghost || (!s.alive && !s.struck)) continue;
        const p = toScreen(s.x, 48, s.y);
        if (p.behind || p.x < 0 || p.x > W || p.y < 0 || p.y > H) continue;
        if (observer) drawMarker(s, p);
        const label = s.struck ? `${s.name} · ergeben` : s.name;
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,42,51,.85)'; ctx.strokeText(label, p.x, p.y);
        ctx.fillStyle = TEAM_COLOR[s.team] ?? '#fff'; ctx.fillText(label, p.x, p.y);
      }
    }
    for (const t of texts) {
      const p = toScreen(t.x, t.h, t.y);
      if (p.behind) continue;
      const k = t.age / t.life;
      ctx.globalAlpha = Math.min(1, 2 * (1 - k));
      ctx.font = `700 ${t.small ? 12 : 15}px Barlow, sans-serif`;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,42,51,.9)'; ctx.strokeText(t.text, p.x, p.y);
      ctx.fillStyle = t.color; ctx.fillText(t.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    if (!enemy || !enemy.alive) return;
    const p = toScreen(enemy.x, 5, enemy.y), m = 30;
    if (!p.behind && p.x > m && p.x < W - m && p.y > m && p.y < H - m) return;
    let dx = p.x - W / 2, dy = p.y - H / 2;
    if (p.behind) { dx = -dx; dy = -dy; }
    const ang = Math.atan2(dy, dx);
    const t = Math.min((W / 2 - m) / Math.abs(Math.cos(ang) || 1e-6), (H / 2 - m) / Math.abs(Math.sin(ang) || 1e-6));
    const px = W / 2 + Math.cos(ang) * t, py = H / 2 + Math.sin(ang) * t;
    ctx.save(); ctx.translate(px, py); ctx.rotate(ang);
    ctx.fillStyle = '#ff5a4e'; ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-6, -9); ctx.lineTo(-6, 9); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#ff5a4e'; ctx.font = '700 13px Barlow, sans-serif';
    ctx.fillText(Math.round(Math.hypot(enemy.x - player.x, enemy.y - player.y)) + ' m', px - Math.cos(ang) * 26, py - Math.sin(ang) * 26 + 4);
  }

  /** Beobachter: Punkt über jedem Schiff (aus der Ferne sonst kaum zu sehen), Rahmen um das gewählte */
  function drawMarker(s, p) {
    const col = TEAM_COLOR[s.team] ?? '#fff';
    const g = toScreen(s.x, 0, s.y);
    if (cam.dist > 1200) {
      ctx.beginPath(); ctx.arc(g.x, g.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(6,42,51,.9)'; ctx.stroke();
      // Kurs als kurzer Strich
      const h = toScreen(s.x + Math.sin(s.heading) * 140, 0, s.y - Math.cos(s.heading) * 140);
      ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(g.x + (h.x - g.x) * 0.5, g.y + (h.y - g.y) * 0.5);
      ctx.strokeStyle = col; ctx.stroke();
    }
    if (s.id === selected) {
      const r = Math.max(14, Math.abs(p.y - g.y) * 0.9);
      ctx.beginPath(); ctx.arc(g.x, g.y, r, 0, Math.PI * 2);
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff3c4'; ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
    }
    p.y -= cam.dist > 1200 ? 4 : 0;
  }

  // ---- Schnittstelle -----------------------------------------------------
  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, govern ? govern.dpr : Q.maxDpr);
    W = r.width; H = r.height;
    gl.setPixelRatio(dpr);
    gl.setSize(W, H, false);
    camera.aspect = W / Math.max(1, H);
    camera.updateProjectionMatrix();
    fx2d.width = Math.round(W * dpr); fx2d.height = Math.round(H * dpr);
  }

  /** Grafikstufe anwenden (beim Start und beim Wechsel über den Knopf) */
  function applyQuality() {
    const native = devicePixelRatio || 1;
    govern = Q.auto ? createFrameGovernor({ min: Math.min(native, Q.minDpr), max: Math.min(native, Q.maxDpr), start: Math.min(native, Q.maxDpr) }) : null;
    gl.shadowMap.enabled = Q.shadows;
    sun.castShadow = Q.shadows;
    skyDome.visible = Q.sky;
    waterMat.defines = { WAVES: Q.waves, SPEC: Q.level === 'niedrig' ? '0.3' : '0.5', ...(Q.shore ? { SHORE: '' } : {}) };
    scene.traverse(o => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
    if (map) setMap(map);                 // Inseln mit passender Dichte neu bauen
    if (W) resize();
  }
  function setQuality(choice) {
    Q = settingsFor(choice);
    applyQuality();
  }
  applyQuality();

  function render(state, frameDt, live) {
    if (govern && govern.sample(frameDt) != null) resize();       // auto: Auflösung an die Bildrate anpassen
    if (live) { updateFx(frameDt); spawnDamageFx(state, frameDt); }
    checkSalvos(state);
    trauma = Math.max(0, trauma - frameDt * 1.4);
    const player = Sim.getShip(state, 'player'), enemy = Sim.getShip(state, state.enemyId ?? 'enemy');

    const wt = windVec(state);
    waterMat.uniforms.uTime.value = state.time;
    waterMat.uniforms.uWind.value.set(wt.x, wt.y);

    placeCamera(player, frameDt);
    updateWakes(state);
    for (const s of state.ships) updateShip(state, s);
    for (const id in ships) if (!state.ships.some(s => s.id === id)) { ships[id].root.visible = ships[id].shadow.visible = false; }
    updateArcs(ships[player.id], player, enemy);
    updateAim(player);
    updateBalls(state);
    islands?.update(state, camera);
    drawFx();

    gl.render(scene, camera);
    drawOverlay(player, enemy, state);
  }

  return {
    resize, onEvents, render, screenToWorld, setMap, setQuality, get quality() { return Q; }, camera: camera3d,
    setSelected(id) { selected = id; },
  };
}
