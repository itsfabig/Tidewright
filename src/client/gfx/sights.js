// =====================================================================
// SEHENSWERTES zwischen den großen Inseln: Riffe, Wahrzeichen der kleinen
// Inseln, Wracks, das Kreuz auf dem Strand und die Lager der Piraten und der
// eigenen Truppen. Wird von islands3d.js gerufen. Lage der Riffe und Inseln:
// world/map.js, Wracks und Schatz: state.sites, Lager: state.nests.
// =====================================================================

import * as THREE from 'three';
import { Builder, seeded, hash, noise } from './common.js';
import { swellAt } from './sea.js';
import { dress } from './comic.js';
import { SALVAGE_WORK } from '../../config/entdeckungen.js';
import { NESTS } from '../../config/truppen.js';
import { reefGap, coveById } from '../../world/map.js';

/** Riff wie eine Inselform für die Küstentextur: türkises Flachwasser mit Brandung, aber nie Land */
export function reefShape(reef) {
  const box = { x0: reef.x - reef.reach, x1: reef.x + reef.reach, y0: reef.y - reef.reach, y1: reef.y + reef.reach };
  return { box, coast: (x, y) => { const g = reefGap(reef, x, y), rough = noise(x / 34, y / 34); return 14 + 46 * rough + (g > 0 ? g * 1.5 : 12 * (1 - Math.min(1, -g / 40))); } };
}

/** Felsen im Riff: { x, y, h, s, rot, rx, sy } für instances() in islands3d.js */
export function reefRocks(reef) {
  const rnd = seeded(hash(reef.id)), out = [];
  for (const p of reef.patches) for (let i = 0; i < 26; i++) {
    const a = rnd() * 6.283, r = p.r * (0.25 + 0.66 * Math.sqrt(rnd())), big = rnd() ** 3;
    const x = p.x + Math.cos(a) * r, y = p.y + Math.sin(a) * r;
    out.push({ x, y, h: -0.8, s: 2 + big * 9, rot: rnd() * 6.28, rx: rnd() * 2, sy: 0.7 + big * 0.9 });
  }
  return out;
}

const WOOD = '#6b4a2c', DARK = '#4a3524', STONE = '#9a917f', THATCH = '#b89a56', BONE = '#e8e0cc';
/** Wahrzeichen, gebaut um den Nullpunkt (y = 0 ist der Boden) */
const MARKS = {
  huette(b) {
    b.box(0, 0, 0, 13, 7, 10, null, WOOD).box(0, 0, 5.1, 3, 5, 0.3, null, '#2a1c12');
    b.quad([-8, 6, 7], [8, 6, 7], [8, 13, 0], [-8, 13, 0], null, THATCH).quad([8, 6, -7], [-8, 6, -7], [-8, 13, 0], [8, 13, 0], null, THATCH);
    b.tri([-6.5, 7, 5], [-6.5, 7, -5], [-6.5, 12.4, 0], null, WOOD).tri([6.5, 7, -5], [6.5, 7, 5], [6.5, 12.4, 0], null, WOOD);
  },
  kreuz(b) {
    b.tube([0, -2, 0], [0, 26, 0], 1.1, 0.8, 7, null, DARK, true).tube([-7, 18, 0], [7, 18, 0], 0.8, 0.8, 7, null, DARK, true);
    for (let i = 0; i < 9; i++) { const a = i * 0.7; b.box(Math.cos(a) * 3.4, -1, Math.sin(a) * 3.4, 3, 2.6 + (i % 3), 3, null, STONE); }
  },
  boot(b) {
    b.tube([-9, 1.2, 0], [0, 2, 0], 0.6, 3.6, 9, null, WOOD).tube([0, 2, 0], [9, 1.2, 0], 3.6, 0.6, 9, null, WOOD);
    b.tube([-9, 5, 0], [9, 5, 0], 0.4, 0.4, 5, null, DARK, true);
    b.tube([13, -1, 6], [14, 14, 6], 0.5, 0.35, 6, null, DARK, true).quad([14, 13.5, 6], [21, 12, 6], [21, 8, 6], [14, 8.5, 6], null, '#c9bfa6').quad([14, 8.5, 6], [21, 8, 6], [21, 12, 6], [14, 13.5, 6], null, '#c9bfa6');
  },
  galgen(b) {
    b.tube([0, -2, 0], [0, 24, 0], 1, 0.9, 7, null, DARK, true).tube([-1, 23, 0], [11, 23, 0], 0.8, 0.8, 7, null, DARK, true).tube([0, 15, 0], [7, 22.5, 0], 0.5, 0.5, 5, null, DARK);
    b.tube([10, 23, 0], [10, 17, 0], 0.18, 0.18, 4, null, '#c2ab7c');
    for (const [x, z, h] of [[-9, 7, 9], [6, 11, 7], [-5, -10, 8]]) b.tube([x, -2, z], [x, h, z], 0.5, 0.4, 5, null, DARK).box(x, h, z, 2.8, 2.8, 2.8, null, BONE).box(x, h - 0.9, z, 1.8, 1.1, 2.4, null, BONE);
  },
  turm(b) {
    b.tube([0, -3, 0], [0, 27, 0], 9.5, 7.6, 14, null, STONE, true);
    for (let i = 0; i < 9; i++) if (i % 4 !== 1) { const a = i / 9 * 6.283; b.box(Math.cos(a) * 7, 27, Math.sin(a) * 7, 3, 3 + (i * 7 % 5), 3, null, STONE); }
    b.box(0, 0, 9, 4, 7, 2.5, null, '#2a231b').box(3, 14, 8, 1.6, 4, 2, null, '#2a231b');
    for (const [x, z] of [[14, 6], [17, -3], [-13, 9]]) b.box(x, -1, z, 4.5, 4, 3.6, null, STONE);
  },
  steine(b) {
    for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283; b.box(Math.cos(a) * 14, -2, Math.sin(a) * 14, 3.6, 10 + (i * 5 % 7), 2.8, null, STONE); }
    b.box(0, -1, 0, 9, 3.4, 5, null, STONE);
  },
};

/** Lager um den Nullpunkt: Zelte, Feuer, Palisade und Fahne. level: Größe, own: die eigenen Truppen statt Piraten */
function buildCamp(b, level, own) {
  const cloth = own ? '#fff6dd' : '#b08a68', shade = own ? '#e6d9b6' : '#94704f', tents = own ? 3 : 2 + level;
  for (let i = 0; i < tents; i++) {
    const a = 0.6 + i * 1.15, r = 15 + (i % 2) * 5;
    b.at(Math.cos(a) * r, 0, Math.sin(a) * r, 0.5 - i * 0.5, 1.35);
    b.quad([-5, 0, -6], [-5, 0, 6], [0, 8.5, 6], [0, 8.5, -6], null, cloth).quad([5, 0, 6], [5, 0, -6], [0, 8.5, -6], [0, 8.5, 6], null, shade);
    b.tri([-5, 0, 6], [5, 0, 6], [0, 8.5, 6], null, cloth).tri([5, 0, -6], [-5, 0, -6], [0, 8.5, -6], null, shade).tri([-1.8, 0, 6.2], [1.8, 0, 6.2], [0, 6, 6.2], null, '#2a1c12');
  }
  b.at();
  for (let i = 0; i < 6; i++) { const a = i * 1.05; b.tube([Math.cos(a) * 2.6, 0, Math.sin(a) * 2.6], [0, 4.5, 0], 0.5, 0.2, 5, null, i % 2 ? '#e0782a' : DARK); }
  // Fahne auf beiden Seiten sichtbar, hoch genug für einen Blick vom Schiff
  b.tube([-7, -2, 3], [-7, 44, 3], 0.9, 0.6, 7, null, DARK, true);
  const flag = own ? '#3f9a63' : '#14100d', z = 3;
  b.quad([-7, 28, z], [15, 27, z], [15, 41, z], [-7, 43, z], null, flag).quad([15, 27, z], [-7, 28, z], [-7, 43, z], [15, 41, z], null, flag);
  if (own) return;
  for (const s of [1, -1]) b.box(4, 34, z + 0.35 * s, 5.6, 5, 0.3, null, '#ffffff').box(4, 31.6, z + 0.35 * s, 3.2, 2.4, 0.3, null, '#ffffff');
  const posts = 8 + level * 5;
  for (let i = 0; i < posts; i++) { const a = 1.9 + i / posts * 4.6, r = 28, h = 7 + (i * 7 % 4); b.tube([Math.cos(a) * r, -3, Math.sin(a) * r], [Math.cos(a) * r, h, Math.sin(a) * r], 1.3, 0.9, 5, null, WOOD, true); }
  for (let i = 0; i < level * 2; i++) b.at(-14 + i * 5.2, 0, -12 - (i % 2) * 5, i).box(0, 0, 0, 4, 4, 4, null, '#8a5f34');
  b.at();
}

/**
 * root: Gruppe der Inseln, keep/add: wie in islands3d.js, yard: Schiffswerft,
 * shapes: Formen aller Inseln
 */
export function createSights3D(root, { map, shapes, yard, keep, add }) {
  const mat = keep(new THREE.MeshLambertMaterial({ vertexColors: true }));
  for (const shape of shapes) {
    const { land } = shape, b = new Builder(), c = land.blobs.reduce((p, q) => (q.r > p.r ? q : p));
    b.at(0, 0, 0, hash(land.id) % 6); MARKS[land.mark]?.(b);
    if (!b.p.length) continue;
    const m = add(keep(b.build()), mat, true);
    m.position.set(c.x, shape.height(c.x, c.y) - 0.3, c.y);
  }

  const ringGeo = keep(new THREE.RingGeometry(SALVAGE_WORK.radius - 0.9, SALVAGE_WORK.radius + 0.9, 72).rotateX(-Math.PI / 2));
  const ringMat = keep(new THREE.MeshBasicMaterial({ color: '#ffd873', transparent: true, opacity: 0.45, depthWrite: false }));
  const nestRing = keep(new THREE.RingGeometry(NESTS.radius - 1.6, NESTS.radius + 1.6, 96).rotateX(-Math.PI / 2));
  const nestMat = keep(new THREE.MeshBasicMaterial({ color: '#ff5a3c', transparent: true, opacity: 0.5, depthWrite: false })), ownMat = keep(new THREE.MeshBasicMaterial({ color: '#7ce0a3', transparent: true, opacity: 0.5, depthWrite: false }));
  const crossMat = keep(new THREE.MeshLambertMaterial({ color: '#c3261b', emissive: '#5a0d08', side: THREE.DoubleSide })), poleMat = keep(new THREE.MeshLambertMaterial({ color: '#4a3524' })), crossGeo = keep(new THREE.BoxGeometry(19, 1, 3.8)), poleGeo = keep(new THREE.CylinderGeometry(0.3, 0.4, 15, 6)), pennantGeo = keep(new THREE.PlaneGeometry(7, 4));
  const live = new Map();                // Stelle -> { group, wreck }

  function buildWreck(site) {
    const v = yard.build('haendler', 'brigg'), group = new THREE.Group();
    group.add(v.root);
    group.position.set(site.x, 0, site.y);
    v.root.rotation.y = site.rot ?? 0;
    v.body.rotation.set(0.2, 0, 0.5); v.body.position.y = -3.4;       // Heck unter Wasser, auf die Seite gelegt
    v.foam.visible = v.flagPivot.visible = v.detail.visible = false;
    v.masts.forEach((m, i) => { m.group.visible = !i; m.fallen.visible = !!i; if (m.extra) m.extra.visible = false; });
    v.u.uReef.value = 0.55; v.u.uBelly.value = 0.1; v.u.uHoles.value = 0.62;
    v.mat.hull.color.set('#6d6257'); v.mat.fit.color.set('#6d6257'); v.mat.sail.color.set('#8d8371');
    return { group, v };
  }
  /** Stelle an Land gegenüber vom Landeplatz, `deep` Meter hinter der Wasserlinie: { x, y, h } */
  function ashore(site, deep) {
    const cove = coveById(site.islet), l = cove?.landing, shape = cove && shapes.find(s => s.land.id === (cove.land ?? cove.id));
    let x = site.x, y = site.y;
    if (l) {                                                  // vom Landeplatz auf den nächsten Hügel zu
      const c = shape.land.blobs.reduce((p, q) => (Math.hypot(q.x - x, q.y - y) - q.r < Math.hypot(p.x - x, p.y - y) - p.r ? q : p)), n = Math.hypot(c.x - x, c.y - y);
      for (let d = 0; d < n && shape.coast(x, y) > -deep; d += 4) { x = l.x + (c.x - l.x) / n * d; y = l.y + (c.y - l.y) / n * d; }
    }
    return { x, y, h: (shape ? Math.max(1, shape.height(x, y)) : 1) + 0.3 };
  }
  function buildCross(site) {
    const group = new THREE.Group(), { x, y, h } = ashore(site, 22);
    for (const a of [0.785, -0.785]) { const m = new THREE.Mesh(crossGeo, crossMat); m.position.set(x, h, y); m.rotation.y = a; m.castShadow = true; group.add(m); }
    const pole = new THREE.Mesh(poleGeo, poleMat), pennant = new THREE.Mesh(pennantGeo, crossMat);
    pole.position.set(x, h + 6, y); pennant.position.set(x + 3.6, h + 11.4, y); pole.castShadow = true;
    group.add(pole, pennant);
    return { group };
  }
  /** Lager der Piraten oder der eigenen Truppen, die Fahne zeigt zum Landeplatz */
  function buildNest(n) {
    const b = new Builder(), { x, y, h } = ashore(n, 30), own = n.kind === 'lager';
    buildCamp(b, n.level, own);
    const group = new THREE.Group(), geo = b.build(), m = new THREE.Mesh(geo, mat);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m); group.position.set(x, h - 0.4, y); group.rotation.y = Math.atan2(n.x - x, n.y - y);
    return { group, geo, ringGeo: nestRing, ringMat: own ? ownMat : nestMat };
  }
  function free(id) {
    const { group, ring, v, geo } = live.get(id);
    root.remove(group, ring); live.delete(id); geo?.dispose();
    if (v) { for (const m of Object.values(v.mat)) m.dispose(); v.foam.material.dispose(); v.flag.geometry.dispose(); }
  }

  return {
    /** Möwen über den Wracks verraten sie von Weitem: wie `birds` in islands3d.js */
    birds: [],
    update(state, t, amp) {
      const sites = [...(state.sites ?? []), ...(state.nests ?? []).map(n => ({ ...n, id: `${n.id}/${n.islet}`, x: n.land.x, y: n.land.y }))];
      for (const id of live.keys()) if (!sites.some(s => s.id === id)) free(id);
      let fresh = this.birds.length !== [...live.values()].filter(o => o.v).length * 5;
      for (const s of sites) {
        let o = live.get(s.id);
        if (!o) {
          o = s.kind === 'wrack' ? buildWreck(s) : s.kind === 'schatz' ? buildCross(s) : buildNest(s);
          o.site = s; o.ring = new THREE.Mesh(o.ringGeo ?? ringGeo, o.ringMat ?? ringMat); o.ring.position.set(s.x, 1.3, s.y); o.ring.renderOrder = 4;
          root.add(o.group, o.ring); dress(o.group); live.set(s.id, o); fresh = true;
        }
        if (o.v) { const w = swellAt(s.x, s.y, t, amp); o.group.position.y = w.h * 0.35; o.v.root.rotation.z = Math.sin(t * 0.5) * 0.02; o.v.u.uTimeS.value = t; }
      }
      if (fresh) this.birds = [...live.values()].filter(o => o.v).flatMap(({ site }) => Array.from({ length: 5 }, (_, i) => ({ x: site.x, y: site.y, r: 26 + i * 9, h: 34 + i * 5, w: (0.3 + i * 0.05) * (i % 2 ? -1 : 1), ph: i * 1.3 })));
    },
    dispose() { for (const id of [...live.keys()]) free(id); },
  };
}
