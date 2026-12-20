// =====================================================================
// INSELN, HÄFEN UND KISTEN in der 3D-Ansicht (Three.js). Wird von
// renderer3d.js benutzt, sobald eine Seekarte gesetzt ist (setMap).
// Liest nur die Kartendaten (src/world/map.js) und den Sim-State.
//
// Alles ist bewusst schlicht und billig gehalten (wenige Dreiecke, keine
// Texturen), damit es auch auf dem Handy flüssig läuft.
// =====================================================================

import * as THREE from 'three';
import { SAFE_RADIUS, DOCK_RADIUS } from '../world/map.js';

/** Deterministischer Zufall je Insel, damit Bäume und Häuser immer gleich stehen */
function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const hash = str => [...str].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Kegelstumpf mit unregelmäßiger Küste (Höhe h, Radius unten r) */
function landGeometry(r, h, rnd) {
  const g = new THREE.CylinderGeometry(r * 0.62, r, h, 36, 2);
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
  return g;
}

export function createIslands3D(scene, map) {
  const root = new THREE.Group();
  scene.add(root);
  const sand = new THREE.MeshStandardMaterial({ color: '#d9c48f', roughness: 1, flatShading: true });
  const shallow = new THREE.MeshBasicMaterial({ color: '#4fb3b0', transparent: true, opacity: 0.35, depthWrite: false });
  const rock = new THREE.MeshStandardMaterial({ color: '#8b8169', roughness: 1, flatShading: true });
  const wall = new THREE.MeshStandardMaterial({ color: '#e8dcc0', roughness: 0.9 });
  const roof = new THREE.MeshStandardMaterial({ color: '#a8452f', roughness: 0.8 });
  const wood = new THREE.MeshStandardMaterial({ color: '#5a3d22', roughness: 0.9 });
  const leaf = new THREE.MeshStandardMaterial({ color: '#2f6a32', roughness: 1, flatShading: true });
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
  const dockMat = new THREE.MeshBasicMaterial({ color: '#f0c75e', transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });

  const treeGeo = new THREE.ConeGeometry(7, 22, 6); treeGeo.translate(0, 11, 0);
  const houseGeo = new THREE.BoxGeometry(14, 9, 12); houseGeo.translate(0, 4.5, 0);
  const roofGeo = new THREE.ConeGeometry(11, 7, 4); roofGeo.rotateY(Math.PI / 4); roofGeo.translate(0, 12.5, 0);
  const trees = [], houses = [];

  for (const isl of map.islands) {
    const rnd = seeded(hash(isl.id));
    const green = new THREE.MeshStandardMaterial({ color: isl.color, roughness: 1, flatShading: true });
    for (const b of isl.blobs) {
      const h = 14 + b.r * 0.05;
      const sh = new THREE.Mesh(new THREE.CircleGeometry(b.r * 1.32, 40), shallow);
      sh.rotation.x = -Math.PI / 2; sh.position.set(b.x, 0.08, b.y); sh.renderOrder = 1;
      const beach = new THREE.Mesh(landGeometry(b.r * 1.04, 3, rnd), sand);
      beach.position.set(b.x, -0.5, b.y);
      const land = new THREE.Mesh(landGeometry(b.r * 0.94, h, rnd), green);
      land.position.set(b.x, 1, b.y);
      root.add(sh, beach, land);
      // Ein Hügel oder Fels auf größeren Teilen
      if (b.r > 220) {
        const hill = new THREE.Mesh(new THREE.ConeGeometry(b.r * 0.42, b.r * 0.32, 7), rnd() < 0.5 ? rock : green);
        hill.position.set(b.x + (rnd() - 0.5) * b.r * 0.4, h + b.r * 0.16, b.y + (rnd() - 0.5) * b.r * 0.4);
        root.add(hill);
      }
      // Wald
      for (let i = 0; i < b.r / 9; i++) {
        const a = rnd() * 6.28, rr = Math.sqrt(rnd()) * b.r * 0.55;
        trees.push({ x: b.x + Math.cos(a) * rr, y: b.y + Math.sin(a) * rr, h: h + 1, s: 0.7 + rnd() * 0.6 });
      }
    }

    // Hafenstadt: Häuser an der Küste zur Einfahrt hin, Steg bis zur Einfahrt, Leuchtturm
    const p = isl.port, dx = Math.sin(p.heading), dy = -Math.cos(p.heading);
    const coast = { x: p.x - dx * 70, y: p.y - dy * 70 };
    for (let i = 0; i < 16; i++) {
      const along = (rnd() - 0.5) * 220, back = 40 + rnd() * 130;
      houses.push({ x: coast.x - dx * back - dy * along, y: coast.y - dy * back + dx * along, rot: rnd() * 6.28, h: 15 });
    }
    const pier = new THREE.Mesh(new THREE.BoxGeometry(10, 2, 90), wood);
    pier.position.set((coast.x + p.x) / 2 - dx * 10, 2, (coast.y + p.y) / 2 - dy * 10);
    pier.rotation.y = -p.heading;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(4, 6, 34, 8), wall);
    tower.position.set(coast.x - dy * 130, 17 + 4, coast.y + dx * 130);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(4.5, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffe9a6' }));
    lamp.position.set(tower.position.x, 42, tower.position.z);
    root.add(pier, tower, lamp);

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
  place(treeGeo, leaf, trees);
  place(houseGeo, wall, houses, false);
  place(roofGeo, roof, houses, false);

  // Kisten mit Beute oder über Bord geworfener Ladung
  const MAX_CRATES = 64;
  const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(5, 4, 5),
    new THREE.MeshStandardMaterial({ color: '#8a5a2b', roughness: 0.8 }), MAX_CRATES);
  crates.count = 0; crates.frustumCulled = false;
  root.add(crates);
  const tmp = new THREE.Object3D();

  return {
    /** Kisten an ihre Positionen setzen (schaukeln leicht) */
    update(state) {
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
    dispose() { scene.remove(root); },
  };
}
