// =====================================================================
// INSELN, HÄFEN UND KISTEN in der 3D-Ansicht (Three.js). Wird von
// renderer3d.js benutzt, sobald eine Seekarte gesetzt ist (setMap).
// Liest nur die Kartendaten (src/world/map.js) und den Sim-State.
//
// Form der Küste und Berge: gfx/coast.js, Boden und Pflanzen: gfx/nature.js,
// Häuser: gfx/town.js. Hier wird alles gesetzt und bewegt. Die Qualitätsstufe
// (quality.js) bestimmt Feinheit des Geländes und Dichte des Waldes.
// =====================================================================

import * as THREE from 'three';
import { SAFE_RADIUS, DOCK_RADIUS } from '../world/map.js';
import { seeded, hash, smooth, noise, paint } from './gfx/common.js';
import { groundMaterial, plantMaterial, treeGeometry, palmGeometry, shared } from './gfx/nature.js';
import { buildTown } from './gfx/town.js';
import { swellAt } from './gfx/sea.js';
import { createSights3D, reefRocks } from './gfx/sights.js';

let glowTex = null;
/** Weicher Lichtschein (für das Leuchtfeuer) */
const glowTexture = () => (glowTex ??= paint(64, 64, g => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
}));

/** Gelände einer Insel als Gitter, Wasserflächen weit draußen werden ausgelassen */
function terrain(shape, step) {
  const pad = 70, { box } = shape;
  const nx = Math.ceil((box.x1 - box.x0 + pad * 2) / step), ny = Math.ceil((box.y1 - box.y0 + pad * 2) / step), W = nx + 1;
  const pos = new Float32Array(W * (ny + 1) * 3), g4 = new Float32Array(W * (ny + 1) * 4), ix = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const k = j * W + i, x = box.x0 - pad + i * step, y = box.y0 - pad + j * step, c = shape.coast(x, y), t = -c;
    pos[k * 3] = x; pos[k * 3 + 1] = shape.height(x, y, c); pos[k * 3 + 2] = y;
    g4[k * 4] = t; g4[k * 4 + 1] = shape.townAt(x, y); g4[k * 4 + 2] = shape.fieldAt(x, y, t); g4[k * 4 + 3] = shape.woodAt(x, y, t);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * W + i, b = a + W;
    if (Math.max(g4[a * 4], g4[a * 4 + 4], g4[b * 4], g4[b * 4 + 4]) < -45) continue;
    ix.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aGround', new THREE.BufferAttribute(g4, 4));
  g.setIndex(ix); g.computeVertexNormals();
  return g;
}

/**
 * shapes: Inselformen aus gfx/coast.js, yard: Schiffswerft für vertäute Schiffe,
 * spawn: Partikel erzeugen (Rauch aus Schornsteinen)
 */
export function createIslands3D(scene, map, q, { shapes, yard, spawn }) {
  const root = new THREE.Group(); scene.add(root);
  const own = [];                                             // eigene Geometrien und Materialien zum Aufräumen
  const keep = x => { own.push(x); return x; };
  const add = (geo, mat, cast = false, receive = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; root.add(m); return m; };
  const dummy = new THREE.Object3D(), tint = new THREE.Color();
  const instances = (geo, mat, list, cast) => {
    if (!list.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((t, i) => {
      dummy.position.set(t.x, t.h, t.y); dummy.rotation.set(t.rx ?? 0, t.rot, 0); dummy.scale.set(t.s, t.s * (t.sy ?? 1), t.s); dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix); if (t.c) m.setColorAt(i, tint.fromArray(t.c));
    });
    m.castShadow = cast; m.receiveShadow = true; root.add(m); own.push(m);
    return m;
  };

  const plant = keep(plantMaterial(q.extras, q.comic)), n = q.leaves;
  const treeGeos = [treeGeometry(1, n), treeGeometry(2, n, { h: 18, r: 7, flat: 0.95 }), treeGeometry(3, n, { h: 13, r: 9, flat: 0.55 })].map(keep);
  const bushGeo = keep(treeGeometry(4, Math.max(5, n >> 1), { h: 3, r: 3.6, flat: 0.7, bush: true }));
  const palmGeos = [palmGeometry(5, q.fronds), palmGeometry(6, q.fronds)].map(keep);
  const rockGeo = keep(new THREE.IcosahedronGeometry(1, 1));
  { const p = rockGeo.attributes.position; for (let i = 0; i < p.count; i++) { const f = 0.72 + 0.5 * noise(p.getX(i) * 1.7 + 9, p.getY(i) * 1.7 + p.getZ(i) * 2.3 + 5); p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f); } rockGeo.computeVertexNormals(); }
  const rockMat = keep(new THREE.MeshLambertMaterial({ color: '#8d8270', flatShading: true }));
  const ringMat = keep(new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.2, depthWrite: false }));
  const dockMat = keep(new THREE.MeshBasicMaterial({ color: '#ffd873', transparent: true, opacity: 0.2, depthWrite: false }));
  const lamps = [], smoke = [], spins = [], moored = [], buoys = [], birds = [], flags = [];

  for (const shape of shapes) {
    const { isl } = shape, rnd = seeded(hash(isl.id)), { box, town } = shape;
    add(keep(terrain(shape, q.terrain)), keep(groundMaterial(isl.color, q.comic)), false);

    // ---- Pflanzen auf einem leicht verwackelten Raster (gleiche Folge auf jeder Stufe) ----
    const trees = [[], [], []], palms = [[], []], bushes = [], rocks = [], step = 12.5;
    for (let y = box.y0; y < box.y1; y += step) for (let x = box.x0; x < box.x1; x += step) {
      const px = x + (rnd() - 0.5) * step, py = y + (rnd() - 0.5) * step, a = rnd(), b = rnd(), c = rnd(), t = -shape.coast(px, py);
      if (t < -9) continue;
      const rot = b * 6.28;
      if (t < 5) { if (a < 0.085) rocks.push({ x: px, y: py, h: t * 0.12 - 0.3, s: 1.6 + c * c * 6.5, rot, rx: a * 40, sy: 0.75 }); continue; }
      if (a > q.trees && b < 0.98) continue;
      const u = a / q.trees, wood = shape.woodAt(px, py, t), tw = shape.townAt(px, py), l = town.toLocal(px, py);
      if (shape.fieldAt(px, py, t)) { if (c < 0.03) bushes.push({ x: px, y: py, h: shape.height(px, py), s: 0.9, rot, c: [0.3, 0.5, 0.12] }); continue; }
      const nearPort = Math.abs(l.u) < QUAY_CLEAR && l.v < 24;
      const h = shape.height(px, py), steep = Math.abs(shape.height(px + 5, py) - h) + Math.abs(shape.height(px, py + 5) - h);
      if (steep > 6.5) continue;
      if (u < wood * 0.92 && tw < 0.05) {
        const g = 0.75 + c * 0.5, y0 = 0.8 + noise(px / 60, py / 60) * 0.5;
        trees[Math.floor(b * 3)].push({ x: px, y: py, h: h - 0.4, s: 0.72 + c * 0.55, rot, c: [0.27 * g * y0, 0.47 * g, 0.13 * g] });
      } else if (t < 48 && t > 9 && !nearPort && u < 0.1 + 0.42 * smooth(0.45, 0.62, noise(px / 75 + 3, py / 75)) && tw < 0.6) {
        palms[b < 0.5 ? 0 : 1].push({ x: px, y: py, h: h - 0.3, s: 0.72 + c * 0.45, rot, c: [0.42 + c * 0.15, 0.62, 0.22] });
      } else if (tw > 0.5 ? l.v > 34 && u < 0.09 && Math.abs(l.u) > 24 : u < 0.13 && t > 24) {
        (c < 0.6 ? bushes : trees[0]).push({ x: px, y: py, h: h - 0.3, s: 0.6 + b * 0.5, rot, c: [0.3, 0.5, 0.14] });
      }
    }
    trees.forEach((l, i) => instances(treeGeos[i], plant, l, q.treeShadows));
    palms.forEach((l, i) => instances(palmGeos[i], plant, l, q.treeShadows));
    instances(bushGeo, plant, bushes, false); instances(rockGeo, rockMat, rocks, q.treeShadows);

    if (!isl.port) {                                          // kleine Insel: keine Stadt, dafür Möwen
      if (q.extras) for (let i = 0; i < 5; i++) birds.push({ x: isl.x, y: isl.y, r: 40 + rnd() * 90, h: 40 + rnd() * 40, w: (0.16 + rnd() * 0.16) * (rnd() < 0.5 ? -1 : 1), ph: rnd() * 6.28 });
      continue;
    }

    // ---- Stadt ----
    const t = buildTown(shape, q);
    keep(t.mesh.geometry); root.add(t.mesh);
    if (t.spin) { keep(t.spin.geometry); root.add(t.spin.userData.group); spins.push(t.spin); }
    if (q.extras) smoke.push(...t.smoke.map(p => ({ p, wait: rnd() })));
    for (const p of t.lamps) {
      const s = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffdf9a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
      s.position.copy(p); s.scale.setScalar(24); root.add(s); lamps.push(s);
    }
    for (const p of t.flags) {
      const pole = add(keep(new THREE.CylinderGeometry(0.25, 0.35, 16, 5)), townMaterialPlain(), true); pole.position.set(p.x, p.y, p.z);
      const f = add(keep(new THREE.PlaneGeometry(9, 5.5, 8, 1).translate(4.6, 5, 0)), keep(new THREE.MeshLambertMaterial({ color: isl.id === 'port_royal' ? '#b5372c' : '#2f6f9a', side: THREE.DoubleSide })), true);
      f.position.copy(p); f.userData.base = Float32Array.from(f.geometry.attributes.position.array); flags.push(f);
    }
    if (q.extras) for (const [i, m] of t.moor.entries()) {
      const s = yard.build(i ? 'haendler' : 'enemy', i ? 'schaluppe' : 'brigg'); s.root.position.set(m.x, 0, m.y); s.root.rotation.y = m.rot; s.root.scale.setScalar(0.62);
      s.u.uReef.value = 0.05; s.u.uBelly.value = 0.2; s.foam.visible = s.flagPivot.visible = false; for (const k of s.masts) if (k.extra) k.extra.visible = false;
      root.add(s.root); moored.push({ s, x: m.x, y: m.y, ph: rnd() * 6 }); own.push(...Object.values(s.mat), s.foam.material, s.flag.geometry);
    }

    // ---- Schutzzone und Einfahrt: feine Ringe, dazu Tonnen an der Einfahrt ----
    const p = isl.port;
    for (const [r, w, mat, seg] of [[SAFE_RADIUS, 1.4, ringMat, 160], [DOCK_RADIUS, 0.8, dockMat, 72]]) {
      const m = add(keep(new THREE.RingGeometry(r - w, r + w, seg).rotateX(-Math.PI / 2)), mat, false, false);
      m.position.set(p.x, 1.3, p.y); m.renderOrder = 4;
    }
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * 6.283, x = p.x + Math.cos(a) * DOCK_RADIUS, y = p.y + Math.sin(a) * DOCK_RADIUS;
      if (shape.coast(x, y) > 14 && !(Math.abs(town.toLocal(x, y).u) < 80 && town.toLocal(x, y).v > -50)) buoys.push({ x, y, ph: i * 1.7 });
    }
    if (q.extras) for (let i = 0; i < 9; i++) birds.push({ x: p.x, y: p.y, r: 40 + rnd() * 110, h: 32 + rnd() * 34, w: (0.16 + rnd() * 0.16) * (rnd() < 0.5 ? -1 : 1), ph: rnd() * 6.28 });
  }

  for (const r of map.reefs) instances(rockGeo, rockMat, reefRocks(r), q.treeShadows);
  const sights = createSights3D(root, { map, shapes: shapes.filter(s => !s.isl.port), yard, keep, add });

  // Tonnen, Möwen und Kisten bewegen sich, deshalb eigene Instanzen
  const buoyGeo = keep(new THREE.LatheGeometry([[0, -1.5], [2, -0.6], [2.1, 0.9], [1, 2.2], [0.55, 5.2], [0, 5.4]].map(v => new THREE.Vector2(...v)), 9));
  { const p = buoyGeo.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) (p.getY(i) > 2 ? [0.95, 0.75, 0.2] : [0.62, 0.08, 0.05]).forEach((v, k) => { c[i * 3 + k] = v; }); buoyGeo.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
  const moving = (geo, mat, max) => { const m = new THREE.InstancedMesh(geo, mat, Math.max(1, max)); m.count = 0; m.frustumCulled = false; m.castShadow = true; root.add(m); own.push(m); return m; };
  const buoyMesh = moving(buoyGeo, keep(new THREE.MeshLambertMaterial({ vertexColors: true })), buoys.length);
  const birdGeo = keep(new THREE.BufferGeometry());
  birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.9, 0, 0, 0.9, 1.3, 0.6, -0.25, 0, 0, -0.9, -1.3, 0.6, -0.25, 0, 0, 0.9, 1.3, 0.6, -0.5, 1.2, 0.6, 0.15, 3, 0.3, 0.7, -1.3, 0.6, -0.5, -3, 0.3, 0.7, -1.2, 0.6, 0.15], 3));
  birdGeo.computeVertexNormals();
  const birdMesh = moving(birdGeo, keep(new THREE.MeshBasicMaterial({ color: '#f4f6f6', side: THREE.DoubleSide })), birds.length + 5 * MAX_WRECKS); birdMesh.castShadow = false;
  const MAX_CRATES = 64;
  const crates = moving(keep(new THREE.BoxGeometry(5, 4, 5)), keep(new THREE.MeshLambertMaterial({ map: crateTexture() })), MAX_CRATES);

  return {
    /** Alles, was sich bewegt: Kisten, Tonnen, Möwen, Mühlen, Rauch, vertäute Schiffe */
    update(state, camera, { time: t, dt, wind, amp }) {
      shared.uTime.value = t; shared.uWind.value.set(wind.x, wind.y);
      const pulse = 0.6 + 0.4 * Math.sin(t * 2.2);
      for (const g of lamps) { g.material.opacity = pulse; g.scale.setScalar(16 + 12 * pulse); }
      for (const s of spins) s.rotation.z = -t * 0.55;
      const float = (m, i, x, y, ph, s, tilt = 0.12) => {
        const w = swellAt(x, y, t, amp); dummy.position.set(x, w.h + 0.2, y); dummy.scale.setScalar(s);
        dummy.rotation.set(w.sz * 1.2 + Math.sin(t * 1.3 + ph) * tilt, ph, -w.sx * 1.2 + Math.cos(t * 1.1 + ph) * tilt); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
      };
      buoyMesh.count = buoys.length; buoys.forEach((b, i) => float(buoyMesh, i, b.x, b.y, b.ph, 0.75));
      buoyMesh.instanceMatrix.needsUpdate = true;
      sights.update(state, t, amp);
      const flock = [...birds, ...sights.birds.slice(0, 5 * MAX_WRECKS)];
      birdMesh.count = flock.length;
      flock.forEach((b, i) => {
        const a = b.ph + t * b.w, r = b.r * (1 + 0.3 * Math.sin(t * 0.21 + b.ph)), glide = Math.sin(t * 0.7 + b.ph) > 0.1;
        dummy.position.set(b.x + Math.cos(a) * r, b.h + Math.sin(t * 0.5 + b.ph) * 5, b.y + Math.sin(a) * r);
        dummy.rotation.set(0, -a + (b.w > 0 ? Math.PI : 0), 0.25 * Math.sign(b.w)); dummy.scale.set(0.85, glide ? 0.8 : 0.3 + 1.3 * Math.sin(t * 9 + b.ph), 0.85); dummy.updateMatrix(); birdMesh.setMatrixAt(i, dummy.matrix);
      });
      birdMesh.instanceMatrix.needsUpdate = true;
      for (const m of moored) { const w = swellAt(m.x, m.y, t, amp * 0.5); m.s.root.position.y = w.h; m.s.body.rotation.z = Math.sin(t * 0.8 + m.ph) * 0.02; m.s.u.uTimeS.value = t; }
      for (const f of flags) {
        f.rotation.y = Math.atan2(-wind.y, wind.x); const p = f.geometry.attributes.position, b = f.userData.base;
        for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(b[i * 3] * 0.8 - t * 7) * 0.09 * b[i * 3]);
        p.needsUpdate = true;
      }
      if (dt) for (const s of smoke) {
        if ((s.wait -= dt) > 0) continue;
        s.wait = 0.28 + Math.random() * 0.2;
        if (camera.position.distanceToSquared(s.p) < 1500 * 1500) spawn({ k: 'chimney', x: s.p.x, y: s.p.z, h: s.p.y, vx: 0, vy: 0, wx: wind.x * 9, wy: wind.y * 9, vh: 6, r: 1.6, grow: 2.6, life: 5 });
      }
      const list = state.crates ?? [];
      crates.count = Math.min(MAX_CRATES, list.length);
      for (let i = 0; i < crates.count; i++) float(crates, i, list[i].x, list[i].y, list[i].id, 1.15);
      crates.instanceMatrix.needsUpdate = true;
    },
    dispose() { scene.remove(root); sights.dispose(); for (const o of own) o.dispose?.(); },
  };
}

const QUAY_CLEAR = 100, MAX_WRECKS = 4;
let plain = null, crateTex = null;
const townMaterialPlain = () => (plain ??= new THREE.MeshLambertMaterial({ color: '#5a4630' }));
const crateTexture = () => (crateTex ??= paint(64, 64, g => { g.fillStyle = '#b98a4e'; g.fillRect(0, 0, 64, 64); g.fillStyle = 'rgba(50,25,0,.5)'; for (let y = 12; y < 64; y += 12) g.fillRect(0, y, 64, 1.5); g.strokeStyle = '#7d5a2e'; g.lineWidth = 8; g.strokeRect(4, 4, 56, 56); g.beginPath(); g.moveTo(6, 6); g.lineTo(58, 58); g.stroke(); }));
