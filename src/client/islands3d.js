// =====================================================================
// INSELN, HÄFEN UND KISTEN in der 3D-Ansicht (Three.js). Wird von
// renderer3d.js benutzt, sobald eine Seekarte gesetzt ist (setMap).
// Liest nur die Kartendaten (src/world/map.js) und den Sim-State.
//
// Alles ist bewusst schlicht und billig gehalten (wenige Dreiecke, keine
// Texturen, Bäume und Häuser als Instanzen), damit es auch auf dem Handy
// flüssig läuft. Die Qualitätsstufe (quality.js) bestimmt, wie dicht der
// Wald steht und ob es Extras wie Palmen, Kai, Boote und Leuchtfeuer gibt.
// =====================================================================

import * as THREE from 'three';
import { SAFE_RADIUS, DOCK_RADIUS } from '../world/map.js';

/** Deterministischer Zufall je Insel, damit Bäume und Häuser immer gleich stehen */
function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
/** Weicher Lichtschein (für das Leuchtfeuer) */
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}
const hash = str => [...str].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Kegelstumpf mit unregelmäßiger Küste (Höhe h, Radius unten r).
 *  colors: [unten, oben] färbt die Hänge von Sand/Fels nach Grün (Vertexfarben) */
function landGeometry(r, h, rnd, colors = null) {
  const g = new THREE.CylinderGeometry(r * 0.62, r, h, 36, colors ? 3 : 2);
  const pos = g.attributes.position;
  const wobble = Array.from({ length: 6 }, () => [rnd() * 6.28, 0.04 + rnd() * 0.06, 2 + Math.floor(rnd() * 4)]);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), a = Math.atan2(z, x);
    let f = 1;
    for (const [ph, amp, n] of wobble) f += Math.sin(a * n + ph) * amp;
    pos.setX(i, x * f); pos.setZ(i, z * f);
  }
  g.translate(0, h / 2, 0);
  g.computeVertexNormals();
  if (colors) {
    const [lo, hi] = colors, c = new THREE.Color(), col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, pos.getY(i) / h * 1.6);
      c.copy(lo).lerp(hi, t * t * (3 - 2 * t)).toArray(col, i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  return g;
}

/** Kleines Ruderboot (für die Häfen) */
function boatGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0, 7); s.quadraticCurveTo(2.6, 3, 2.4, -5); s.lineTo(-2.4, -5); s.quadraticCurveTo(-2.6, 3, 0, 7);
  const g = new THREE.ExtrudeGeometry(s, { depth: 1.6, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  return g;
}

export function createIslands3D(scene, map, q = { trees: 1, houses: 1, extras: true, shore: false, shadows: false }) {
  const root = new THREE.Group();
  scene.add(root);
  const sand = new THREE.MeshStandardMaterial({ color: '#d9c48f', roughness: 1, flatShading: true });
  const shallow = new THREE.MeshBasicMaterial({ color: '#4fb3b0', transparent: true, opacity: 0.35, depthWrite: false });
  const rock = new THREE.MeshStandardMaterial({ color: '#8b8169', roughness: 1, flatShading: true });
  const wall = new THREE.MeshStandardMaterial({ color: '#e8dcc0', roughness: 0.9 });
  const roof = new THREE.MeshStandardMaterial({ color: '#a8452f', roughness: 0.8 });
  const wood = new THREE.MeshStandardMaterial({ color: '#5a3d22', roughness: 0.9 });
  const leaf = new THREE.MeshStandardMaterial({ color: '#2f6a32', roughness: 1, flatShading: true });
  const palmLeaf = new THREE.MeshStandardMaterial({ color: '#4c8a3a', roughness: 1, flatShading: true, side: THREE.DoubleSide });
  const stone = new THREE.MeshStandardMaterial({ color: '#a59d86', roughness: 1 });
  const hullMat = new THREE.MeshStandardMaterial({ color: '#6b4a2a', roughness: 0.9 });
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
  const dockMat = new THREE.MeshBasicMaterial({ color: '#f0c75e', transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });

  const treeGeo = new THREE.ConeGeometry(7, 22, 6); treeGeo.translate(0, 11, 0);
  const houseGeo = new THREE.BoxGeometry(14, 9, 12); houseGeo.translate(0, 4.5, 0);
  const roofGeo = new THREE.ConeGeometry(11, 7, 4); roofGeo.rotateY(Math.PI / 4); roofGeo.translate(0, 12.5, 0);
  // Palme: geneigter Stamm und ein Schopf aus flachen Wedeln
  const trunkGeo = new THREE.CylinderGeometry(0.9, 1.4, 20, 5); trunkGeo.translate(0, 10, 0); trunkGeo.rotateZ(0.18);
  const frondGeo = new THREE.ConeGeometry(9, 4, 7, 1, true); frondGeo.translate(3.6, 20, 0);
  const trees = [], palms = [], houses = [], boats = [], lamps = [];
  const roofColors = ['#a8452f', '#b5653a', '#8c3b2b', '#6e5a4a', '#9a4a3c'].map(c => new THREE.Color(c));
  const wallColors = ['#e8dcc0', '#f1e6cf', '#e3cfa9', '#d8c6a6', '#efe2c6'].map(c => new THREE.Color(c));

  for (const isl of map.islands) {
    const rnd = seeded(hash(isl.id));
    const green = new THREE.MeshStandardMaterial({ color: isl.color, roughness: 1, flatShading: true });
    const slope = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
    const base = new THREE.Color(isl.color);
    const lowCol = new THREE.Color('#b9a77a'), highCol = base.clone().multiplyScalar(0.92);
    for (const b of isl.blobs) {
      const h = 14 + b.r * 0.05;
      // Flaches Wasser: auf "niedrig" als halbdurchsichtige Scheibe, sonst im Wasser-Shader
      if (!q.shore) {
        const sh = new THREE.Mesh(new THREE.CircleGeometry(b.r * 1.32, 40), shallow);
        sh.rotation.x = -Math.PI / 2; sh.position.set(b.x, 0.08, b.y); sh.renderOrder = 1;
        root.add(sh);
      }
      const beach = new THREE.Mesh(landGeometry(b.r * 1.04, 3, rnd), sand);
      beach.position.set(b.x, -0.5, b.y);
      const land = new THREE.Mesh(landGeometry(b.r * 0.94, h, rnd, q.extras ? [lowCol, highCol] : null), q.extras ? slope : green);
      land.position.set(b.x, 1, b.y);
      land.receiveShadow = beach.receiveShadow = true;
      root.add(beach, land);
      // Ein Hügel oder Fels auf größeren Teilen
      if (b.r > 220) {
        const hill = new THREE.Mesh(new THREE.ConeGeometry(b.r * 0.42, b.r * 0.32, 7), rnd() < 0.5 ? rock : green);
        hill.castShadow = hill.receiveShadow = true;
        hill.position.set(b.x + (rnd() - 0.5) * b.r * 0.4, h + b.r * 0.16, b.y + (rnd() - 0.5) * b.r * 0.4);
        root.add(hill);
      }
      // Wald
      // Wald (gleiche Zufallsfolge auf jeder Stufe, weniger Bäume heißt: jeder n-te fehlt)
      for (let i = 0; i < b.r / 9; i++) {
        const a = rnd() * 6.28, rr = Math.sqrt(rnd()) * b.r * 0.55, sz = 0.7 + rnd() * 0.6, keep = rnd();
        if (keep < q.trees) trees.push({ x: b.x + Math.cos(a) * rr, y: b.y + Math.sin(a) * rr, h: h + 1, s: sz });
      }
      // Palmen am Strand
      if (q.extras) {
        for (let i = 0; i < b.r / 30; i++) {
          const a = rnd() * 6.28, rr = b.r * (0.9 + rnd() * 0.08);
          palms.push({ x: b.x + Math.cos(a) * rr, y: b.y + Math.sin(a) * rr, h: 1.5, s: 0.8 + rnd() * 0.5, rot: rnd() * 6.28 });
        }
      }
    }

    // Hafenstadt: Häuser an der Küste zur Einfahrt hin, Steg bis zur Einfahrt, Leuchtturm
    const p = isl.port, dx = Math.sin(p.heading), dy = -Math.cos(p.heading);
    const coast = { x: p.x - dx * 70, y: p.y - dy * 70 };
    const nHouses = Math.round((isl.id === 'port_royal' ? 30 : 18) * q.houses);
    for (let i = 0; i < nHouses; i++) {
      const along = (rnd() - 0.5) * 240, back = 40 + rnd() * 140;
      // Häuser grob an Gassen ausgerichtet statt wild gedreht
      houses.push({ x: coast.x - dx * back - dy * along, y: coast.y - dy * back + dx * along,
        rot: -p.heading + (rnd() < 0.5 ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.3, h: 15, wall: Math.floor(rnd() * 5), roof: Math.floor(rnd() * 5) });
    }
    const pier = new THREE.Mesh(new THREE.BoxGeometry(10, 2, 90), wood);
    pier.position.set((coast.x + p.x) / 2 - dx * 10, 2, (coast.y + p.y) / 2 - dy * 10);
    pier.rotation.y = -p.heading;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(4, 6, 34, 8), wall);
    tower.position.set(coast.x - dy * 130, 17 + 4, coast.y + dx * 130);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(4.5, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffe9a6' }));
    lamp.position.set(tower.position.x, 42, tower.position.z);
    tower.castShadow = pier.castShadow = true;
    root.add(pier, tower, lamp);
    if (q.extras) {
      // Kaimauer entlang der Küste, Ruderboote am Steg, Leuchtfeuer mit Schein
      const quay = new THREE.Mesh(new THREE.BoxGeometry(260, 5, 12), stone);
      quay.position.set(coast.x - dx * 6, 2, coast.y - dy * 6);
      quay.rotation.y = -p.heading + Math.PI / 2;
      quay.receiveShadow = quay.castShadow = true;
      root.add(quay);
      for (let i = 0; i < 3; i++) {
        const along = -30 + i * 22, side = i % 2 ? 1 : -1, out = 20 + i * 16;
        boats.push({ x: coast.x + dx * out - dy * (side * 12 + along * 0.1), y: coast.y + dy * out + dx * (side * 12 + along * 0.1), h: 0.3, rot: -p.heading + 0.2 * side });
      }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffe2a0', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.position.copy(lamp.position); glow.scale.set(40, 40, 1);
      root.add(glow);
      lamps.push(glow);
    }

    // Schutzzone und Einfahrt als Ringe auf dem Wasser
    const zone = new THREE.Mesh(new THREE.RingGeometry(SAFE_RADIUS - 4, SAFE_RADIUS + 4, 120), ringMat);
    zone.rotation.x = -Math.PI / 2; zone.position.set(p.x, 0.3, p.y); zone.renderOrder = 2;
    const dock = new THREE.Mesh(new THREE.RingGeometry(DOCK_RADIUS - 5, DOCK_RADIUS + 5, 48), dockMat);
    dock.rotation.x = -Math.PI / 2; dock.position.set(p.x, 0.35, p.y); dock.renderOrder = 2;
    root.add(zone, dock);
  }

  const place = (geo, mat, list, scale = true) => {
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    const o = new THREE.Object3D();
    list.forEach((t, i) => {
      o.position.set(t.x, t.h, t.y); o.rotation.set(0, t.rot ?? 0, 0);
      const s = scale ? t.s ?? 1 : 1; o.scale.set(s, s, s);
      o.updateMatrix(); m.setMatrixAt(i, o.matrix);
    });
    root.add(m);
    return m;
  };
  const shade = m => { m.castShadow = true; m.receiveShadow = true; return m; };
  if (trees.length) shade(place(treeGeo, leaf, trees));
  if (palms.length) { shade(place(trunkGeo, wood, palms)); shade(place(frondGeo, palmLeaf, palms)); }
  if (boats.length) place(boatGeometry(), hullMat, boats, false);
  if (houses.length) {
    const hw = shade(place(houseGeo, wall, houses, false)), hr = shade(place(roofGeo, roof, houses, false));
    if (q.extras) {
      // Bunte Häuser: Farbe je Instanz (Grundfarbe des Materials auf Weiß, sonst wird multipliziert)
      wall.color.set('#ffffff'); roof.color.set('#ffffff');
      houses.forEach((h, i) => { hw.setColorAt(i, wallColors[h.wall]); hr.setColorAt(i, roofColors[h.roof]); });
    }
  }

  // Kisten mit Beute oder über Bord geworfener Ladung
  const MAX_CRATES = 64;
  const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(5, 4, 5),
    new THREE.MeshStandardMaterial({ color: '#8a5a2b', roughness: 0.8 }), MAX_CRATES);
  crates.count = 0; crates.frustumCulled = false;
  root.add(crates);
  const tmp = new THREE.Object3D();

  return {
    /** Kisten an ihre Positionen setzen (schaukeln leicht), Leuchtfeuer pulsieren */
    update(state) {
      const pulse = 0.75 + 0.25 * Math.sin(state.time * 2.2);
      for (const g of lamps) { g.material.opacity = pulse; g.scale.setScalar(34 + 10 * pulse); }
      const list = state.crates ?? [];
      crates.count = Math.min(MAX_CRATES, list.length);
      for (let i = 0; i < crates.count; i++) {
        const c = list[i];
        tmp.position.set(c.x, 0.6 + Math.sin(state.time * 1.7 + c.id) * 0.4, c.y);
        tmp.rotation.set(Math.sin(state.time + c.id) * 0.15, c.id, 0);
        tmp.updateMatrix(); crates.setMatrixAt(i, tmp.matrix);
      }
      crates.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      scene.remove(root);
      root.traverse(o => { o.geometry?.dispose(); });
    },
  };
}
