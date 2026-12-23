// =====================================================================
// RENDERER 3D (Three.js): Blick von hinten aufs Schiff oder schräge Draufsicht.
// Liest den Sim-State nur und ändert ihn nie. Erfüllt dieselbe
// Schnittstelle wie der 2D-Renderer:
//   resize()                     Größe des Ausgabeelements neu lesen
//   onEvents(events, state)      Ereignisse aus Sim.step in Effekte übersetzen
//   render(state, frameDt, live) einen Frame zeichnen
//   screenToWorld(px, py)        Bildschirm- in Weltkoordinaten (für das Visier)
//   camera.zoomBy/orbit/reset    Kamera per Touch-Geste steuern (touch.js)
//   setView(view)                Ansicht wechseln: 'hinten' oder 'oben' (view.js)
//   setQuality(choice)           Grafikstufe wechseln (quality.js), quality = aktuelle Stufe
//   setLook(look)                Grafik-Stil wechseln: 'klassisch' oder 'comic' (look.js)
//   setSelected(id)              Beobachter-Modus: dieses Schiff hervorheben
//
// Hier sitzen Kamera, Ereignisse, Visier und der Ablauf eines Frames. Die
// eigentliche Optik steckt in gfx/ (Wasser und Himmel, Schiffe, Effekte,
// Gelände, Städte) und islands3d.js.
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
//   K                          Ansicht wechseln: hinter dem Schiff / von oben
//   Maus nach links/rechts     nur hinter dem Schiff: Blick zur Seite
//   Touch: zwei Finger spreizen Zoom, zwei Finger ziehen Drehen und Neigen
// =====================================================================

import * as THREE from 'three';
import * as Sim from '../sim/index.js';
import { createIslands3D } from './islands3d.js';
import { settingsFor, savedChoice, createFrameGovernor, lowerLevel } from './quality.js';
import { savedLook, LOOKS } from './look.js';
import { SUN } from './gfx/common.js';
import { MOODS, setComic, dress } from './gfx/comic.js';
import { createIslandShape } from './gfx/coast.js';
import { reefShape } from './gfx/sights.js';
import { siteName } from './discovery.js';
import { NESTS } from '../config/truppen.js';
import { colorOf } from './parties.js';
import { createWater, coastTexture, createSky, createReflection, skyEnvironment, SKY_COLORS } from './gfx/water.js';
import { swellAt } from './gfx/sea.js';
import { CHASE, VIEWS, savedView, saveView, glanceFor, chasePose } from './view.js';
import { createShipyard } from './gfx/ship3d.js';
import { createEffects } from './gfx/effects.js';
import { createWeather3D } from './gfx/weather3d.js';
import { drawRain } from './rain.js';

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
// Beobachter: von ganz nah am Schiff bis die ganze Karte (12,9 km) ins Bild passt
const CAM_OBSERVER = { ...CAM_GAME, dist: 2600, minDist: 90, maxDist: 22000 };

/** Flaggen-Texturen: eigene, Gegner, andere Spieler, Händler, die Reiche, Freihafen, Piraten, gestrichen (weiß) */
function flagTex(kind) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 40;
  const g = c.getContext('2d');
  g.fillStyle = kind === 'enemy' ? '#d7342b' : kind === 'piraten' ? '#111111' : '#ffffff'; g.fillRect(0, 0, 64, 40);
  if (kind === 'player') {                      // Blau mit weißem Schrägband und goldener Sonne
    g.fillStyle = '#1f5c8c'; g.fillRect(0, 0, 64, 40);
    g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(0, 40); g.lineTo(0, 28); g.lineTo(50, 0); g.lineTo(64, 0); g.lineTo(64, 4); g.lineTo(10, 40); g.fill();
    g.fillStyle = '#f0c04a'; g.beginPath(); g.arc(17, 12, 7, 0, Math.PI * 2); g.fill();
  }
  if (kind === 'haendler') { g.fillStyle = '#c9a13b'; for (let i = 0; i < 4; i++) g.fillRect(0, i * 10, 64, 5); }
  if (kind === 'krone') {                       // Grün mit goldener Krone
    g.fillStyle = '#23834a'; g.fillRect(0, 0, 64, 40);
    g.fillStyle = '#f3cf63'; g.beginPath(); g.moveTo(18, 30); g.lineTo(15, 12); g.lineTo(24, 20); g.lineTo(32, 8); g.lineTo(40, 20); g.lineTo(49, 12); g.lineTo(46, 30); g.fill();
  }
  if (kind === 'freie') { g.fillStyle = '#1c1c22'; g.beginPath(); g.arc(32, 20, 10, 0, Math.PI * 2); g.fill(); }      // Weiß mit schwarzer Scheibe
  if (kind === 'windrose') {                    // Hellblau mit weißem Stern
    g.fillStyle = '#6db7cf'; g.fillRect(0, 0, 64, 40);
    g.fillStyle = '#ffffff'; g.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, r = i % 2 ? 4 : 15; g.lineTo(32 + Math.sin(a) * r, 20 - Math.cos(a) * r); } g.fill();
  }
  if (kind === 'spieler') {                     // Violett mit weißer Raute
    g.fillStyle = '#7a4bb0'; g.fillRect(0, 0, 64, 40);
    g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(32, 6); g.lineTo(50, 20); g.lineTo(32, 34); g.lineTo(14, 20); g.fill();
  }
  if (kind === 'bot') { g.fillStyle = '#8a63c9'; g.fillRect(0, 0, 64, 20); }
  if (kind === 'piraten') {
    g.fillStyle = '#f2efe6';
    g.beginPath(); g.arc(32, 16, 8, 0, Math.PI * 2); g.fill();
    g.fillRect(27, 22, 10, 5); g.fillRect(16, 30, 32, 3);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createRenderer3D(canvas, { banner, vignette, observer = false }) {
  const CAM = observer ? CAM_OBSERVER : CAM_GAME;
  let selected = null;
  // Qualitätsstufe: Kantenglättung lässt sich nur beim Start festlegen, alles andere jederzeit
  let look = savedLook();
  const settings = (choice, level) => ({ ...settingsFor(choice, level), comic: look === 'comic' });
  let Q = settings(savedChoice());
  const gl = new THREE.WebGLRenderer({ canvas, antialias: Q.antialias, powerPreference: 'high-performance' });
  gl.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const sky = SKY_COLORS.horizon.clone();
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 2000, 6000);
  const camera = new THREE.PerspectiveCamera(CAM.fov, 1, 2, 30000);

  // Licht: warme Nachmittagssonne, Himmel und Meer hellen die Schatten auf. Farben und Stärke je Stil: MOODS in gfx/comic.js
  const hemi = new THREE.HemisphereLight();
  scene.add(hemi);
  const sun = new THREE.DirectionalLight();
  sun.position.copy(SUN);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.5;
  Object.assign(sun.shadow.camera, { left: -700, right: 700, top: 700, bottom: -700, near: 10, far: 4000 });
  scene.add(sun, sun.target);

  const skyDome = createSky();             // folgt der Kamera, nur bei flachem Blick zu sehen
  scene.add(skyDome);
  let govern = null;

  // Zweites, transparentes Canvas für Schadenszahlen und den Gegner-Pfeil
  const fx2d = document.createElement('canvas');
  fx2d.id = 'fx2d'; fx2d.setAttribute('aria-hidden', 'true');
  canvas.after(fx2d);
  const ctx = fx2d.getContext('2d');

  let W = 0, H = 0, dpr = 1, trauma = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shake = a => { if (!calm) trauma = Math.min(1, trauma + a); };
  const salvos = {}, doubled = {};
  const texts = [];              // schwebende Zahlen und Hinweise (2D-Overlay)

  // ---- Wasser und Spielfeldrand ----------------------------------------
  const water = createWater();
  scene.add(water.mesh);
  const weather = createWeather3D(scene, { sun, hemi, sky, observer });
  let wx = { sea: 1, storm: 0, calm: 0 };
  let reflection = null, amp = 1;          // amp: Höhe der großen Wellen (aus der Ferne flach)

  let edgeGroup = null, islands = null, map = null, shapes = [], coastTex = null;
  function buildEdge({ w, h, margin: m }) {
    if (edgeGroup) scene.remove(edgeGroup);
    edgeGroup = new THREE.Group(); scene.add(edgeGroup);
    const dark = new THREE.MeshBasicMaterial({ color: '#02141a', transparent: true, opacity: 0.45, depthWrite: false });
    const big = 12000;
    for (const [x0, y0, x1, y1] of [[-big, -big, w + big, m], [-big, h - m, w + big, h + big], [-big, m, m, h - m], [w - m, m, w + big, h - m]]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), dark);
      p.rotation.x = -Math.PI / 2; p.position.set((x0 + x1) / 2, 1.4, (y0 + y1) / 2); p.renderOrder = 1;
      edgeGroup.add(p);
    }
    const pts = [[m, m], [w - m, m], [w - m, h - m], [m, h - m], [m, m]].map(([x, y]) => new THREE.Vector3(x, 1.6, y));
    const edge = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, dashSize: 18, gapSize: 14 }));
    edge.computeLineDistances(); edge.renderOrder = 2;
    edgeGroup.add(edge);
  }
  buildEdge(C.world);

  /** Seekarte der offenen Welt setzen: Inseln, Häfen, Kartenrand */
  function setMap(m) {
    if (m !== map || !coastTex) {
      map = m;
      shapes = (m?.land ?? []).map(l => createIslandShape(l, m.islands.filter(i => i.land === l.id)));
      coastTex?.dispose(); coastTex = coastTexture(m, [...shapes, ...(m?.reefs ?? []).map(reefShape)]);
      water.mat.uniforms.uCoast.value = coastTex;
      water.mat.uniforms.uMap.value.set(m?.w ?? 1, m?.h ?? 1);
      buildEdge(m ?? C.world);
    }
    islands?.dispose();
    islands = m ? createIslands3D(scene, m, Q, { shapes, yard, spawn, flagTexture: realm => flagTextures[realm ?? 'windrose'] }) : null;
    dress(scene);
  }

  // ---- Schiffe ----------------------------------------------------------
  const flagTextures = Object.fromEntries(['player', 'enemy', 'spieler', 'haendler', 'krone', 'freie', 'windrose', 'piraten', 'bot', 'struck'].map(k => [k, flagTex(k)]));
  const flagOf = team => flagTextures[team] || flagTextures.enemy;
  const yard = createShipyard(flagOf);
  const shadowMat = new THREE.MeshBasicMaterial({ color: '#00141c', transparent: true, opacity: 0.34, depthWrite: false });
  const ships = {};

  function buildShip({ team, hull, gunsFitted }) {
    const v = yard.build(team, hull, gunsFitted);
    // Einfacher Schatten auf dem Wasser, falls die Stufe keine echten Schatten hat
    v.shadow = new THREE.Mesh(v.shadowGeo, shadowMat); v.shadow.renderOrder = 1; scene.add(v.shadow);
    // Feuerbereiche der Breitseiten (lokal am Schiff, flach auf dem Wasser)
    v.arcs = {};
    for (const side of ['port', 'starboard']) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide }));
      m.renderOrder = 4; m.visible = false; m.frustumCulled = false;
      v.root.add(m); v.arcs[side] = m;
    }
    v.team = team; v.hull = hull; v.guns = gunsFitted;
    scene.add(v.root); dress(v.root);
    return v;
  }
  function dropShip(id) {
    const v = ships[id];
    scene.remove(v.root, v.shadow);
    for (const m of Object.values(v.mat)) m.dispose();
    v.foam.material.dispose(); v.flag.geometry.dispose();
    for (const m of Object.values(v.arcs)) { m.geometry.dispose(); m.material.dispose(); }
    delete ships[id];
  }

  const rotten = new THREE.Color('#7d7060'), charred = new THREE.Color('#4a423c'), white = new THREE.Color('#ffffff');
  function updateShip(state, s, wt) {
    const old = ships[s.id];
    if (old && (old.team !== s.team || old.hull !== s.hull || old.guns !== s.gunsFitted)) dropShip(s.id);
    const v = ships[s.id] || (ships[s.id] = buildShip(s));
    if (s.ghost) { v.root.visible = v.shadow.visible = false; return v; }   // Kamera-Platzhalter im Hafen
    const sinking = !s.alive && !s.struck;
    const sinkDepth = sinking ? Math.pow(s.sinkT, 1.4) * 1.3 : 0;
    const visible = sinkDepth < Sim.formOf(s).rigTop + 8;
    v.root.visible = visible; v.shadow.visible = visible && sinkDepth < 3 && !Q.shadows;
    if (!visible) return v;

    const t = seaTime, ch = Math.cos(s.heading), sh = Math.sin(s.heading);
    // Schiff liegt auf den Wellen: Höhe und Neigung aus derselben Formel wie das Wasser
    const w = swellAt(s.x, s.y, t, calm ? 0 : amp);
    const near = camera.position.distanceToSquared(v.root.position);
    v.root.position.set(s.x, w.h * 0.8, s.y);
    v.root.rotation.y = -s.heading; v.root.scale.setScalar(s.size); v.shadow.scale.setScalar(s.size);
    v.detail.visible = Q.shipDetail && near < 1300 * 1300;
    const along = -w.sx * sh + w.sz * ch, across = w.sx * ch + w.sz * sh;      // Steigung nach achtern und nach Steuerbord
    v.body.position.y = -sinkDepth;
    v.body.rotation.x = -along * 1.1 + (calm ? 0 : Math.sin(t * 0.9 + v.phase) * 0.012) - 0.012 * Math.min(1, s.speed / 12) + (sinking ? s.sinkT * 0.05 : 0);
    v.body.rotation.z = s.heel + across * 0.7 + (calm ? 0 : Math.sin(t * 1.1 + v.phase * 2) * 0.012) + (sinking ? s.sinkT * 0.035 : 0);
    v.shadow.position.set(s.x + 4, 1.1, s.y - 3); v.shadow.rotation.y = -s.heading;
    v.foam.material.uniforms.uTime.value = t; v.foam.material.uniforms.uSpeed.value = Math.min(1, Math.abs(s.speed) / 14);
    v.foam.visible = sinkDepth < 2;

    // Segel: zum Wind gebrasst, bauschen sich je nach Windeinfall
    const relTo = Sim.wrap(state.wind.from + Math.PI - s.heading);       // Wind (wohin) im Schiffssystem
    const yardA = Sim.clamp(relTo / 2, -0.75, 0.75);
    const press = Math.sin(yardA) * Math.sin(relTo) + Math.cos(yardA) * Math.cos(relTo);   // 1 = Wind voll von hinten ins Segel
    const u = v.u, set = Math.max(0, Math.min(1, s.sail));
    u.uTimeS.value = calm ? 0 : t + v.phase;
    u.uReef.value = 0.06 + 0.94 * set;
    u.uBelly.value = press * (s.alive ? 1.25 : 0.3);
    u.uBelly2.value = -Math.sin(relTo) * (s.alive ? 1.15 : 0.3);
    u.uLuff.value = set * (1 - smooth(0.12, 0.5, press)) + 0.05 * set;     // im Wind killen die Segel
    s.masts.forEach((m, mi) => {
      const mv = v.masts[mi]; if (!mv) return;
      mv.group.visible = m.up; mv.fallen.visible = !m.up;
      if (mv.spars) mv.spars.visible = m.up;
      if (mv.flag) { v.flagPivot.position.copy(v.flagAt[m.up ? 0 : 1]); }
      v.detail.children[mi].visible = m.up && (mi === 0 || s.masts[mi - 1].up);
      if (mv.extra) mv.extra.visible = m.up && set > 0.08;
      if (m.up) mv.rig.rotation.y = -yardA;
    });
    const dmg = 1 - s.sails / s.sailsMax, hurt = 1 - s.structure / s.structureMax;
    u.uHoles.value = dmg > 0.03 ? 0.2 + dmg * 0.42 : 0;
    v.mat.sail.color.copy(v.baseSail).lerp(rotten, dmg * 0.6);
    v.mat.hull.color.copy(white).lerp(charred, hurt * 0.85); v.mat.fit.color.copy(v.mat.hull.color);

    // Flagge weht mit dem Wind
    const lx = wt.x * ch + wt.y * sh, lz = -wt.x * sh + wt.y * ch;
    v.flagPivot.rotation.y = Math.atan2(-lz, lx);
    if (near < 1600 * 1600) {
      const fpos = v.flag.geometry.attributes.position, base = v.flag.userData.base;
      for (let i = 0; i < fpos.count; i++) { const x = base[i * 3]; fpos.setZ(i, Math.sin(x * 0.95 - t * 9 + v.phase) * 0.13 * x); }
      fpos.needsUpdate = true;
    }
    v.mat.flag.map = s.struck ? flagTextures.struck : flagOf(s.team);
    return v;
  }

  /** Feuerbereich der eigenen Breitseiten (nur wenn geladen) */
  function updateArcs(v, s, enemy) {
    const c = C.ship, form = Sim.formOf(s), half = form.length * 0.31, rail = form.beam / 2;
    for (const side of ['port', 'starboard']) {
      const m = v.arcs[side];
      m.visible = s.alive && !s.ghost && s.reload[side] <= 0;
      if (!m.visible) continue;
      m.scale.setScalar(1 / s.size);                 // hängt am skalierten Schiff, rechnet aber in Metern
      const sg = side === 'starboard' ? 1 : -1;
      const reach = Math.min(Sim.predictImpact(s, side).range, c.maxRange);
      const inArc = enemy && enemy.alive &&
        Math.hypot(enemy.x - s.x, enemy.y - s.y) < reach &&
        Math.abs(Sim.wrap(Sim.bearing(s, enemy) - s.heading - sg * Math.PI / 2)) < 0.18;
      const sw = Math.tan(c.spread) * reach, y = 1.2;
      const p = m.geometry.attributes.position;
      p.setXYZ(0, sg * rail, y, -half); p.setXYZ(1, sg * reach, y, -half - sw);
      p.setXYZ(2, sg * reach, y, half + sw); p.setXYZ(3, sg * rail, y, half);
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
      const imp = a.imp = Sim.predictImpact(s, side);
      const sg = side === 'starboard' ? 1 : -1;
      const rail = sg * Sim.formOf(s).beam / 2;
      const ox = s.x + Math.cos(s.heading) * rail, oy = s.y + Math.sin(s.heading) * rail;
      const p = a.line.geometry.attributes.position;
      p.setXYZ(0, ox, 1.4, oy); p.setXYZ(1, imp.x, 1.4, imp.y); p.needsUpdate = true;
      a.line.computeLineDistances();
      const r = Math.max(6, imp.range * Math.tan(C.ship.spread * C.ammo[s.loaded[side]].spread));
      a.ring.position.set(imp.x, 1.4, imp.y); a.ring.scale.set(r, 1, r);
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
      ballShadows.setMatrixAt(n, mtx.compose(v3.set(b.x - SUN.x / SUN.y * b.z, 1.1, b.y - SUN.z / SUN.y * b.z), q0, sc.set(r, 1, r)));
      n++;
    }
    balls.count = ballShadows.count = n;
    balls.instanceMatrix.needsUpdate = ballShadows.instanceMatrix.needsUpdate = true;
    if (balls.instanceColor) balls.instanceColor.needsUpdate = true;
  }

  // ---- Effekte (gfx/effects.js) und schwebende Zahlen ---------------------
  const effects = createEffects(scene);
  const spawn = p => effects.spawn(p, Q.particles);
  function updateTexts(dt) {
    for (const t of texts) { t.age += dt; t.x += t.vx * dt; t.y += t.vy * dt; t.h += t.vh * dt; }
    for (let i = texts.length - 1; i >= 0; i--) if (texts[i].age >= texts[i].life) texts.splice(i, 1);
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
        if (e.double) doubled[e.ship] = state.time;          // Doppelladung: mehr Feuer und Rauch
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
        const h = Math.max(1, e.z || 2);
        spawn({ k: 'flash', x: e.x, y: e.y, h, life: 0.14, r: 3 });
        for (let i = 0; i < 12; i++) spawn({ k: 'splinter', x: e.x, y: e.y, h, vx: rnd(-34, 34), vy: rnd(-34, 34), vh: rnd(8, 24), grav: 34, r: rnd(1.4, 3.6), drag: 0.6, life: rnd(0.7, 1.4) });
        for (let i = 0; i < 2; i++) spawn({ k: 'dark', x: e.x, y: e.y, h: h + 1, vx: rnd(-6, 6), vy: rnd(-6, 6), wx: wt.x * 8, wy: wt.y * 8, vh: rnd(2, 5), r: rnd(1.4, 2.4), grow: 4, life: rnd(1.2, 2) });
        if (e.rake) {
          if (e.by === 'player') showBanner('Raking!', e.zone === 'stern' ? 'Längsfeuer durchs Heck' : 'Längsfeuer durch den Bug');
          else if (e.ship === 'player') showBanner('Du wirst geraked!', 'Dreh das Heck weg', true);
        }
      } else if (e.type === 'sunk') {
        shake(0.9);
        for (let i = 0; i < 3; i++) spawn({ k: 'ring', x: e.x, y: e.y, age: -i * 0.5, life: 3, r: 10, grow: 26 });
        for (let i = 0; i < 6; i++) spawn({ k: 'foam', x: e.x + rnd(-14, 14), y: e.y + rnd(-14, 14), age: -rnd(0, 3), life: rnd(5, 9), r: rnd(6, 11), grow: 2.5 });
        for (let i = 0; i < 18; i++) spawn({ k: 'fire', x: e.x + rnd(-8, 8), y: e.y + rnd(-8, 8), h: 4, vx: rnd(-14, 14), vy: rnd(-14, 14), vh: rnd(8, 22), r: rnd(3, 6), life: rnd(0.5, 1.1) });
        for (let i = 0; i < 26; i++) spawn({ k: 'splinter', x: e.x, y: e.y, h: 4, vx: rnd(-45, 45), vy: rnd(-45, 45), vh: rnd(14, 42), grav: 30, r: rnd(2, 6), drag: 0.4, life: rnd(1.2, 2.4) });
        for (let i = 0; i < 12; i++) spawn({ k: 'dark', x: e.x + rnd(-10, 10), y: e.y + rnd(-10, 10), h: 8, vx: rnd(-8, 8), vy: rnd(-8, 8), wx: wt.x * 9, wy: wt.y * 9, vh: rnd(5, 12), r: rnd(4, 7), grow: 7, life: rnd(3, 5) });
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
        // Mündungsfeuer, dann dichter Pulverdampf, der mit dem Wind abzieht
        const at = (d, k) => ({ x: e.x + e.dx * d, y: e.y + e.dy * d, h: C.ship.gunHeight + 0.6, ...k });
        const big = state.time - (doubled[e.ship] ?? -9) < 1.5 && state.time >= doubled[e.ship] ? 1.5 : 1;
        spawn(at(2.5, { k: 'flash', life: 0.13, r: 3.4 * big }));
        for (let i = 0; i < 3; i++) spawn(at(2 + i * 1.8, { k: 'fire', vx: e.dx * 26, vy: e.dy * 26, life: rnd(0.08, 0.16), r: 1.7 - i * 0.3 }));
        for (let i = 0; i < 2; i++) spawn(at(3, { k: 'ember', vx: e.dx * rnd(20, 50) + rnd(-8, 8), vy: e.dy * rnd(20, 50) + rnd(-8, 8), vh: rnd(0, 6), grav: 12, life: rnd(0.3, 0.7) }));
        for (let i = 0; i < 5 * big; i++) spawn(at(3 + i * 1.2, { k: 'smoke', vx: e.dx * rnd(8, 34) + rnd(-3, 3), vy: e.dy * rnd(8, 34) + rnd(-3, 3), wx: wt.x * 7, wy: wt.y * 7, drag: 2.2, vh: rnd(0.4, 2.2), r: rnd(1.4, 2.6), grow: rnd(3.2, 5.4), life: rnd(2.2, 4.6) }));
      } else if (e.type === 'splash') {
        spawn({ k: 'plume', x: e.x, y: e.y, h: 0.2, life: rnd(0.8, 1.1), r: rnd(9, 14) });
        spawn({ k: 'ring', x: e.x, y: e.y, life: 1.3, r: 1.5, grow: 11 });
        spawn({ k: 'foam', x: e.x, y: e.y, life: rnd(2.5, 4), r: 3, grow: 1.5 });
        for (let i = 0; i < 5; i++) spawn({ k: 'drop', x: e.x, y: e.y, h: 0.6, vx: rnd(-7, 7), vy: rnd(-7, 7), vh: rnd(10, 21), grav: 32, life: 1.4 });
      } else if (e.type === 'landHit') {
        for (let i = 0; i < 4; i++) spawn({ k: 'chimney', x: e.x, y: e.y, h: 5, vx: rnd(-8, 8), vy: rnd(-8, 8), vh: rnd(4, 9), r: 2, grow: 4, life: rnd(0.9, 1.6) });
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
      const form = Sim.formOf(s), TOP = form.hullTop, along = rnd(-0.35, 0.35) * form.length, side = rnd(-3, 3);
      const x = s.x + Math.sin(s.heading) * along + Math.cos(s.heading) * side;
      const y = s.y - Math.cos(s.heading) * along + Math.sin(s.heading) * side;
      spawn({ k: 'dark', x, y, h: TOP + 1, vx: 0, vy: 0, wx: wt.x * 10, wy: wt.y * 10, vh: rnd(6, 10), r: rnd(2, 3.4), grow: rnd(4, 6), life: rnd(2.4, 4.2) });
      if (!s.alive || s.fire || dmg > 0.7) {
        for (let i = 0; i < 2; i++) spawn({ k: 'fire', x: x + rnd(-1.5, 1.5), y: y + rnd(-1.5, 1.5), h: TOP + 0.5, vx: 0, vy: 0, wx: wt.x * 5, wy: wt.y * 5, vh: rnd(5, 10), r: rnd(1.8, 3.2), life: rnd(0.45, 0.85) });
        if (Math.random() < 0.4) spawn({ k: 'ember', x, y, h: TOP + 2, vx: 0, vy: 0, wx: wt.x * 14, wy: wt.y * 14, vh: rnd(8, 16), life: rnd(0.8, 1.6) });
      }
    }
  }

  // ---- Kamera ----------------------------------------------------------
  // Zwei Ansichten (view.js), jede mit eigener Einstellung. now folgt goal weich.
  const rig = lim => ({ lim, now: { yaw: 0, tilt: lim.tilt, dist: lim.dist }, goal: { yaw: 0, tilt: lim.tilt, dist: lim.dist } });
  const rigs = { oben: rig(CAM), hinten: rig(CHASE) };
  let view = observer ? 'oben' : savedView();
  const cam = { yaw: 0, tilt: CAM.tilt, dist: CAM.dist };          // was gerade wirklich zu sehen ist
  let blend = 0, behind = null, glance = 0, glanceGoal = 0, lift = 0; // blend: 0 = von oben, 1 = hinter dem Schiff
  const zoomTo = d => { const { goal, lim } = rigs[view]; goal.dist = Sim.clamp(d, lim.minDist, lim.maxDist); };
  const tiltTo = t => { const { goal, lim } = rigs[view]; goal.tilt = Sim.clamp(t, lim.minTilt, lim.maxTilt); };
  /** Drehen und Neigen von Hand: folgt direkt, ohne Nachziehen */
  function orbit(dx, dy) {
    const { goal, now } = rigs[view];
    goal.yaw = Sim.wrap(goal.yaw - dx * 0.006); tiltTo(goal.tilt + dy * 0.005);
    now.yaw = goal.yaw; now.tilt = goal.tilt;
  }
  function resetCam() {
    const { goal, now, lim } = rigs[view];
    now.yaw = Sim.wrap(now.yaw); Object.assign(goal, { yaw: 0, tilt: lim.tilt, dist: lim.dist });
  }
  function setView(v) {
    if (observer || !(v in VIEWS)) return;
    view = v; saveView(v); api.onView?.();
  }
  let drag = null;

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const d = e.deltaY || e.deltaX, { goal } = rigs[view];
    if (e.shiftKey) tiltTo(goal.tilt + (d > 0 ? 3 : -3) * DEG);
    else zoomTo(goal.dist * (d > 0 ? 1.12 : 1 / 1.12));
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
    orbit(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX; drag.y = e.clientY;
  });
  const endDrag = e => { if (drag && e.pointerId === drag.id) drag = null; };
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
  canvas.addEventListener('auxclick', e => e.preventDefault());
  if (observer) canvas.addEventListener('contextmenu', e => e.preventDefault());
  // Verfolger-Kamera: Der Blick folgt der Maus zur Seite
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' && !drag) glanceGoal = glanceFor(e.offsetX / (W || 1) * 2 - 1);
    else if (e.pointerType === 'touch') glanceGoal = 0;
  });
  canvas.addEventListener('pointerleave', () => { glanceGoal = 0; });
  addEventListener('keydown', e => {
    if (e.repeat || e.target.matches?.('input, textarea, select')) return;
    if (e.code === 'KeyC') resetCam();
    if (e.code === 'KeyK') setView(view === 'hinten' ? 'oben' : 'hinten');
  });

  // Für die Touch-Steuerung (touch.js): Pinch-Zoom und Drehen mit zwei Fingern
  const camera3d = {
    zoomBy(f) { zoomTo(rigs[view].goal.dist / f); rigs[view].now.dist = rigs[view].goal.dist; },
    orbit,
    reset: resetCam,
    get yaw() { return cam.yaw; },
    get dist() { return cam.dist; },
    /** Verfolger-Kamera: Wischen mit einem Finger schaut sich um */
    get chase() { return view === 'hinten'; },
    /** Beobachter: Zoom direkt setzen (z. B. ganze Karte zeigen) */
    setDist: zoomTo,
  };

  const target = new THREE.Vector3();
  const mix = (a, b, t) => a + (b - a) * t;
  function placeCamera(player, dt) {
    const k = 1 - Math.exp(-dt * 10);
    for (const { now, goal } of Object.values(rigs)) for (const q in now) now[q] += (goal[q] - now[q]) * k;
    // Im Hafen (Platzhalter statt Schiff) immer von oben, beim Auslaufen schwenkt die Kamera hinter das Schiff
    const chase = view === 'hinten' && !player.ghost;
    blend += ((chase ? 1 : 0) - blend) * (1 - Math.exp(-dt * 2.6));
    if (Math.abs((chase ? 1 : 0) - blend) < 0.002) blend = chase ? 1 : 0;
    if (behind == null || blend === 0) behind = player.heading;
    behind += Sim.wrap(player.heading - behind) * (1 - Math.exp(-dt * 3));
    glance += (glanceGoal - glance) * (1 - Math.exp(-dt * 5));

    const top = rigs.oben.now, back = rigs.hinten.now;
    // Von oben: nah am Schiff senkt sich die Kamera Richtung Horizont (Kapitänsblick)
    const close = smooth(420, CAM.minDist, top.dist);
    const topTilt = top.tilt + (Math.min(top.tilt, CAM.closeTilt) - top.tilt) * close;
    const offset = glance - back.yaw, pose = chasePose({ offset, tilt: back.tilt, dist: back.dist, touch: document.body.classList.contains('touch'), portrait: H > W });
    cam.yaw = top.yaw + Sim.wrap(-(behind + offset) - top.yaw) * blend;
    cam.dist = mix(top.dist, pose.dist, blend);
    const tilt = cam.tilt = mix(topTilt, pose.tilt, blend), pitch = mix(topTilt, pose.pitch, blend);

    const look = (player.alive ? 3 : 0) * (1 - blend);
    target.set(player.x + Math.sin(player.heading) * player.speed * look, mix(close * 8, CHASE.pivot, blend),
      player.y - Math.cos(player.heading) * player.speed * look);
    const sh = trauma * trauma * 16 * (cam.dist / CAM.dist);
    const jx = sh * (Math.random() * 2 - 1), jz = sh * (Math.random() * 2 - 1);
    const hz = Math.cos(tilt) * cam.dist, sin = Math.sin(cam.yaw), cos = Math.cos(cam.yaw);
    camera.position.set(target.x + sin * hz + jx, target.y + Math.sin(tilt) * cam.dist, target.z + cos * hz + jz);
    // Nicht in Hügel, Häuser oder Bäume geraten
    let need = 0;
    if (blend > 0) for (const s of shapes) {
      const { x, z } = camera.position, b = s.box;
      if (x > b.x0 && x < b.x1 && z > b.y0 && z < b.y1) need = Math.max(need, s.height(x, z) + 24 * smooth(20, -30, s.coast(x, z)) - camera.position.y);
    }
    lift += (need - lift) * (1 - Math.exp(-dt * 4));
    camera.position.y += lift * blend;
    camera.lookAt(camera.position.x - sin * Math.cos(pitch), camera.position.y - Math.sin(pitch), camera.position.z - cos * Math.cos(pitch));
    // Der dunkle Kartenrand wäre bei flachem Blick ein schwarzer Strich vor dem Horizont
    if (edgeGroup) edgeGroup.visible = blend < 0.5;
    camera.fov = mix(CAM.fov, CHASE.fov, blend);
    camera.near = Math.max(1, cam.dist * 0.04);
    camera.far = Math.max(cam.dist * 12 + 4000, 9000 * blend);
    camera.updateProjectionMatrix();
    scene.fog.near = mix(cam.dist * 2.2, 1100, blend); scene.fog.far = mix(cam.dist * 8 + 2000, 6500, blend);
    const near = Math.max(260, cam.dist * 1.5, 600 * blend);          // so weit reicht das feine Gitter
    water.mat.uniforms.uCenter.value.set(target.x, target.z); water.mat.uniforms.uSpan.value.set(near, Math.max(20000, cam.dist * 9));
    amp = (1 - smooth(700, 1500, cam.dist)) * wx.sea;
    water.mat.uniforms.uAmp.value = amp;
    skyDome.position.copy(camera.position);
    skyDome.scale.setScalar(camera.far * 0.9);
    // Schattenkamera folgt dem Blickpunkt, Größe passend zum Zoom
    if (Q.shadows) {
      const r = Sim.clamp(cam.dist * 0.95, 160 + 200 * blend, 2200);
      const sc = sun.shadow.camera;
      if (Math.abs(sc.right - r) > 20) { sc.left = sc.bottom = -r; sc.right = sc.top = r; sc.updateProjectionMatrix(); }
      sun.target.position.set(target.x, 0, target.z);
      sun.position.copy(sun.target.position).addScaledVector(SUN, 2000);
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
  function drawOverlay(player, enemy, state) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const rain = wx.storm * (1 - smooth(900, 1800, cam.dist));
    if (rain > 0.2) {
      const to = state.wind.from + Math.PI;          // Wind quer zum Bild
      drawRain(ctx, W, H, { storm: rain, slant: Math.sin(to) * Math.cos(cam.yaw) + Math.cos(to) * Math.sin(cam.yaw), time: calm ? 0 : seaTime, density: Q.particles });
    }
    ctx.textAlign = 'center';
    // Inselnamen und Schiffsnamen (nur in der offenen Welt)
    if (map) {
      ctx.font = '700 15px Cinzel, Georgia, serif';
      for (const isl of map.islands) {
        if (!observer && Math.hypot(isl.x - player.x, isl.y - player.y) > 2600) continue;
        const p = toScreen(isl.x, 80, isl.y);
        if (p.behind || p.x < -100 || p.x > W + 100 || p.y < -40 || p.y > H + 40) continue;
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(6,42,51,.85)'; ctx.strokeText(isl.name, p.x, p.y);
        ctx.fillStyle = '#fff3c4'; ctx.fillText(isl.name, p.x, p.y);
      }
      drawSights(player, state);
      ctx.font = '600 12px Barlow, sans-serif';
      // Das nächste Schiff zuerst: Sein Name bleibt am Platz, verdeckte Namen dahinter rücken nach oben
      const range = s => Math.hypot(s.x - player.x, s.y - player.y), taken = [];
      for (const s of observer ? state.ships : [...state.ships].sort((a, b) => range(a) - range(b))) {
        if (s.id === 'player' || s.ghost || (!s.alive && !s.struck)) continue;
        const p = toScreen(s.x, 48, s.y);
        if (p.behind || p.x < 0 || p.x > W || p.y < 0 || p.y > H) continue;
        const far = range(s);
        if (blend > 0.5 && far > 1600) continue;             // am Horizont stünden sonst alle Namen übereinander
        if (observer) drawMarker(s, p);
        const label = (s.struck ? `${s.name} · ergeben` : s.name) + (blend > 0.5 && s === enemy && s.alive ? ` · ${Math.round(far)} m` : '');
        const what = s.what && (observer ? cam.dist < 3000 : blend <= 0.5 || far < 900) ? s.what : '';      // darunter klein, was es für ein Schiff ist
        if (!observer) {
          const half = Math.max(ctx.measureText(label).width, what ? ctx.measureText(what).width : 0) / 2 + 3, low = what ? 17 : 4;
          for (let i = 0, hit; i < 5 && (hit = taken.find(o => Math.abs(o.x - p.x) < o.half + half && p.y - 12 < o.y + o.low && p.y + low > o.y - 12)); i++) p.y = hit.y - 12 - low;
          taken.push({ x: p.x, y: p.y, half, low });
        }
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,42,51,.85)'; ctx.strokeText(label, p.x, p.y);
        ctx.fillStyle = colorOf(s.team); ctx.fillText(label, p.x, p.y);
        if (what) {
          ctx.font = '600 11px Barlow, sans-serif';
          ctx.strokeText(what, p.x, p.y + 13); ctx.fillText(what, p.x, p.y + 13);
          ctx.font = '600 12px Barlow, sans-serif';
        }
      }
    }
    // Flacher Blick: Der Zielkreis auf dem Wasser ist kaum zu sehen, darum steht die Schussweite darüber
    if (blend > 0.5 && player.alive && !player.ghost) for (const side of ['port', 'starboard']) {
      const { imp } = aims[side], p = imp && toScreen(imp.x, 2, imp.y);
      if (!p || p.behind || p.x < 0 || p.x > W || p.y < 0 || p.y > H) continue;
      ctx.globalAlpha = player.reload[side] === 0 ? 1 : 0.45;
      ctx.fillStyle = '#fff3c4'; ctx.strokeStyle = 'rgba(6,42,51,.9)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 3); ctx.lineTo(p.x - 7, p.y - 15); ctx.lineTo(p.x + 7, p.y - 15); ctx.closePath(); ctx.stroke(); ctx.fill();
      ctx.font = '700 13px Barlow, sans-serif';
      const text = `${Math.round(imp.range)} m`; ctx.strokeText(text, p.x, p.y - 20); ctx.fillText(text, p.x, p.y - 20);
      ctx.globalAlpha = 1;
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
    ctx.fillStyle = colorOf(enemy.team); ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-6, -9); ctx.lineTo(-6, 9); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = colorOf(enemy.team); ctx.font = '700 13px Barlow, sans-serif';
    ctx.fillText(Math.round(Math.hypot(enemy.x - player.x, enemy.y - player.y)) + ' m', px - Math.cos(ang) * 26, py - Math.sin(ang) * 26 + 4);
  }

  /** Namen der kleinen Inseln und Riffe in der Nähe, dazu Wracks und der eigene Schatz mit Entfernung */
  function drawSights(player, state) {
    const label = (x, h, y, text, color, range) => {
      const d = Math.hypot(x - player.x, y - player.y);
      if (!observer && d > range) return;
      const p = toScreen(x, h, y);
      if (p.behind || p.x < 0 || p.x > W || p.y < 0 || p.y > H) return;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,42,51,.85)'; ctx.fillStyle = color;
      const full = observer || color === '#d9ece6' ? text : `${text} · ${Math.round(d / 10) * 10} m`;
      ctx.strokeText(full, p.x, p.y); ctx.fillText(full, p.x, p.y);
    };
    ctx.font = '700 12px Cinzel, Georgia, serif';
    if (!observer || cam.dist < 6000) for (const o of [...map.land.filter(l => !l.ports.length), ...map.reefs]) label(o.x, o.patches ? 14 : 75, o.y, o.name, '#d9ece6', o.reach > 400 ? 2200 : 1300);
    ctx.font = '700 13px Barlow, sans-serif';
    for (const s of state.sites ?? []) label(s.x, 40, s.y, siteName(s), s.kind === 'schatz' || s.kind === 'wrack' ? '#ffd873' : '#e6d8ff', s.away ? 0 : 2200);
    if (state.fort) label(map.fort.landing.x, 82, map.fort.landing.y, state.fort.calm ? 'Piratenfestung (erobert)' : 'Piratenfestung (umkämpft)', '#9ff0bd', 2200);
    for (const n of state.nests ?? []) {
      const own = n.kind === 'lager', left = n.state === 'kampf' ? `noch ${n.left < 60 ? '< 1' : Math.ceil(n.left / 60)} min` : 'abholen';
      label(n.land.x, n.islet === map.fort.id ? 82 : 58, n.land.y, own ? `Deine Truppen (${left})` : NESTS.levels[n.level].name, own ? '#9ff0bd' : '#ff9f88', 2200);
    }
  }

  /** Beobachter: Punkt über jedem Schiff (aus der Ferne sonst kaum zu sehen), Rahmen um das gewählte */
  function drawMarker(s, p) {
    const col = colorOf(s.team);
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
    reflection?.resize(W * dpr * 0.5, H * dpr * 0.5);
    camera.updateProjectionMatrix();
    fx2d.width = Math.round(W * dpr); fx2d.height = Math.round(H * dpr);
  }

  /** Grafikstufe anwenden (beim Start und beim Wechsel über den Knopf) */
  function applyQuality() {
    const native = devicePixelRatio || 1;
    govern = Q.auto ? createFrameGovernor({ min: Math.min(native, Q.minDpr), max: Math.min(native, Q.maxDpr), start: Math.min(native, Q.maxDpr) }) : null;
    gl.shadowMap.enabled = sun.castShadow = Q.shadows;
    sun.shadow.map?.dispose(); sun.shadow.map = null;
    sun.shadow.mapSize.set(Q.shadowSize || 512, Q.shadowSize || 512);
    skyDome.visible = Q.sky || Q.comic;              // der gemalte Himmel ist billig genug für jede Stufe
    if (Q.sky && !scene.environment) { scene.environment = skyEnvironment(gl); }
    water.setGrid(Q.waterGrid);
    if (Q.reflect && !reflection) reflection = createReflection(water);
    if (!Q.reflect && reflection) { reflection.dispose(); reflection = null; }
    water.mat.defines = { ...(Q.level === 'niedrig' ? {} : { FINE: '' }), ...(Q.reflect ? { REFLECT: '' } : {}) };
    scene.traverse(o => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
    setMap(map);                          // Inseln mit passender Dichte neu bauen
    if (W) resize();
  }
  function setQuality(choice) {
    Q = settings(choice);
    applyQuality();
  }

  /** Grafik-Stil anwenden: Licht, Himmel und Effekte umstellen, dann alles mit den passenden Shadern neu aufbauen */
  function applyLook() {
    const m = MOODS[look];
    setComic(Q.comic);
    gl.toneMapping = m.toneMapping; gl.toneMappingExposure = m.exposure;
    scene.environmentIntensity = m.environment;
    weather.setLook(m);
    if (Q.comic) { skyDome.userData.paintClouds(); water.paintStrokes(); }
    effects.setComic(Q.comic);
    applyQuality();
  }
  function setLook(next) {
    if (!Object.hasOwn(LOOKS, next) || next === look) return;
    look = next; Q = { ...Q, comic: look === 'comic' };
    applyLook();
  }
  applyLook();

  // Eigene Uhr für Wellen, Wolken und Möwen: läuft mit den Bildern, unabhängig von Server und Netz
  let seaTime = 0;
  function render(state, frameDt, live) {
    if (govern) {
      if (govern.sample(frameDt) != null) resize();                // auto: Auflösung an die Bildrate anpassen
      if (govern.exhausted && lowerLevel(Q.level)) {               // reicht das nicht: eine Stufe tiefer
        Q = settings('auto', lowerLevel(Q.level)); applyQuality(); api.onQuality?.();
      }
    }
    if (live) { seaTime += frameDt; effects.update(frameDt); updateTexts(frameDt); spawnDamageFx(state, frameDt); }
    checkSalvos(state);
    trauma = Math.max(0, trauma - frameDt * 1.4);
    const player = Sim.getShip(state, 'player'), enemy = Sim.getShip(state, state.enemyId ?? 'enemy');

    const wt = windVec(state), wu = water.mat.uniforms;
    wu.uTime.value = skyDome.material.uniforms.uTime.value = seaTime;

    wx = weather.sample(state, player.x, player.y, map, frameDt);
    placeCamera(player, frameDt);
    weather.mood(1 - smooth(1500, 3000, cam.dist), [wu, skyDome.material.uniforms]);
    weather.update(state, camera, seaTime);
    effects.wake(state, s => Sim.formOf(s).length, Q.wakeEvery, seaTime, amp);
    for (const s of state.ships) updateShip(state, s, wt);
    for (const id in ships) if (!state.ships.some(s => s.id === id)) dropShip(id);
    updateArcs(ships[player.id], player, enemy);
    updateAim(player);
    updateBalls(state);
    islands?.update(state, camera, { time: seaTime, dt: live ? frameDt : 0, wind: wt, amp });
    effects.draw();

    // Spiegelung nur, wenn man sie sieht: nah genug und nicht senkrecht von oben
    if (reflection) {
      const k = (1 - smooth(900, 1600, cam.dist)) * (1 - smooth(66 * DEG, 78 * DEG, cam.tilt));
      wu.uReflect.value = k;
      if (k > 0.01) reflection.render(gl, scene, camera, [water.mesh, skyDome, edgeGroup, ...weather.objects, ...effects.meshes]);
    }
    gl.render(scene, camera);
    drawOverlay(player, enemy, state);
  }

  const api = {
    resize, onEvents, render, screenToWorld, setMap, setQuality, get quality() { return Q; }, setLook, get look() { return look; }, camera: camera3d,
    setSelected(id) { selected = id; },
    setView, get view() { return observer ? null : view; },
    onView: null,                          // wird gerufen, wenn die Ansicht wechselt
    onQuality: null,                       // wird gerufen, wenn die Automatik die Stufe senkt
    debugInfo: () => ({ calls: gl.info.render.calls, triangles: gl.info.render.triangles, programs: gl.info.programs.length }),
  };
  return api;
}
