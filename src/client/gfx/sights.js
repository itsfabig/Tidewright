// =====================================================================
// SEHENSWERTES zwischen den großen Inseln: Riffe, Wahrzeichen der kleinen
// Inseln, Wracks, das Kreuz auf dem Strand und die Lager der Piraten und der
// eigenen Truppen, dazu die Piratenfestung und die verborgenen Orte. Die Bauten
// der verborgenen Orte sieht jeder, der nah genug vorbeisegelt, den gelben Ring
// davor erst, wer sie entdeckt hat. Wird von islands3d.js gerufen. Lage der Riffe und Inseln:
// world/map.js, Wracks und Schatz: state.sites, Lager: state.nests.
// =====================================================================

import * as THREE from 'three';
import { Builder, seeded, hash, noise } from './common.js';
import { swellAt } from './sea.js';
import { dress } from './comic.js';
import { SALVAGE_WORK, PLACES } from '../../config/entdeckungen.js';
import { NESTS } from '../../config/truppen.js';
import { lampLit } from '../discovery.js';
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
const TOWER_H = 58;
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
  leuchtturm(b) {
    // Unten hell, oben ausgewaschenes Rot, die Galerie ist zur Hälfte abgebrochen
    const H = TOWER_H, r = y => 8.6 - y / H * 3.8;
    for (let i = 0; i < 6; i++) b.tube([0, i * H / 6 - (i ? 0 : 4), 0], [0, (i + 1) * H / 6, 0], r(i * H / 6), r((i + 1) * H / 6), 16, null, i % 2 ? '#a5503f' : '#d8cfbb', i === 5);
    b.tube([0, H, 0], [0, H + 1.2, 0], 6.8, 6.8, 16, null, STONE, true);
    for (let i = 0; i < 12; i++) if (i % 5 !== 1 && i !== 7) { const a = i / 12 * 6.283; b.tube([Math.cos(a) * 6.3, H + 1, Math.sin(a) * 6.3], [Math.cos(a) * 6.3, H + 3.6, Math.sin(a) * 6.3], 0.18, 0.18, 4, null, DARK, true); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283; b.tube([Math.cos(a) * 3.6, H + 1, Math.sin(a) * 3.6], [Math.cos(a) * 3.6, H + 8, Math.sin(a) * 3.6], 0.28, 0.28, 5, null, DARK); }
    b.tube([0, H + 8, 0], [0, H + 12.5, 0], 4.6, 0.3, 12, null, '#5b3d33', true).tube([0, H + 1.2, 0], [0, H + 2.6, 0], 2.2, 1.7, 9, null, '#3a3029', true);
    for (const [y, a] of [[12, 0.2], [26, 1.9], [40, 0.4]]) b.box(Math.sin(a) * r(y) * 0.94, y, Math.cos(a) * r(y) * 0.94, 1.7, 3.2, 1.7, null, '#2a231b');
    b.box(0, 0, 8.2, 3.6, 6.4, 2, null, '#2a1c12').box(15, -1, 4, 9, 6, 8, null, STONE).box(18, 5, 4, 3, 3, 8, null, STONE);
    for (const [x, z] of [[-13, 7], [-15, -4], [7, 16]]) b.box(x, -1, z, 4, 3.4, 3.6, null, STONE);
  },
  steine(b) {
    for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283; b.box(Math.cos(a) * 14, -2, Math.sin(a) * 14, 3.6, 10 + (i * 5 % 7), 2.8, null, STONE); }
    b.box(0, -1, 0, 9, 3.4, 5, null, STONE);
  },
};

/** Fahne auf beiden Seiten sichtbar, Mast an (x, z), Tuch oben ab Höhe y */
function buildFlag(b, own, x, y, z, s = 1) {
  const flag = own ? '#3f9a63' : '#14100d', to = x + 22 * s;
  b.quad([x, y - 16 * s, z], [to, y - 17 * s, z], [to, y - 3 * s, z], [x, y - s, z], null, flag).quad([to, y - 17 * s, z], [x, y - 16 * s, z], [x, y - s, z], [to, y - 3 * s, z], null, flag);
  if (!own) for (const d of [0.35, -0.35]) b.box(x + 11 * s, y - 10 * s, z + d, 5.6 * s, 5 * s, 0.3, null, '#ffffff').box(x + 11 * s, y - 12.4 * s, z + d, 3.2 * s, 2.4 * s, 0.3, null, '#ffffff');
}

const FORT_R = 38, WALL = '#c9bca2', WALL_DARK = '#a89b84', ROOF = '#8a4f3c';
/** Piratenfestung um den Nullpunkt, das Tor zeigt nach +z zum Wasser. deep: so tief reicht der Sockel in den Hang */
function buildFort(b, deep) {
  const n = 8, at = (i, r) => { const a = (i + 0.5) / n * 6.283; return [Math.sin(a) * r, Math.cos(a) * r]; };
  b.tube([0, -deep, 0], [0, 0, 0], FORT_R + 7, FORT_R + 2, 24, null, WALL_DARK, true);
  for (let i = 0; i < n; i++) {
    const [x0, z0] = at(i - 1, FORT_R), [x1, z1] = at(i, FORT_R), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, len = Math.hypot(x1 - x0, z1 - z0), rot = Math.atan2(mx, mz);
    b.at(mx, 0, mz, rot).box(0, -1, 0, len, 13, 4, null, WALL, null, WALL_DARK);
    for (let k = -3; k <= 3; k++) b.box(k * len / 7.4, 12, 1.2, 2.3, 2.4, 1.6, null, WALL);
    if (i % 2) for (const u of [-len / 4, len / 4]) b.box(u, 5, 1.5, 2.6, 2.4, 1.6, null, '#1d1712').tube([u, 6.2, 1.6], [u, 6, 5.4], 0.7, 0.55, 7, null, '#26221f', true);      // Kanonen
    if (!i) b.box(0, -0.8, 1.7, 8, 9, 1.2, null, '#2a1c12').box(0, 8.4, 1.8, 10, 1.4, 1.6, null, DARK);                                                                       // Tor
  }
  for (let i = 1; i < n; i += 2) {
    const [x, z] = at(i, FORT_R);
    b.at(x, 0, z).tube([0, -deep, 0], [0, 19, 0], 7.6, 6.2, 12, null, WALL, true).tube([0, 19, 0], [0, 20.4, 0], 7.4, 7.4, 12, null, WALL_DARK, true);
    if (i % 4 === 1) b.tube([0, 20, 0], [0, 29, 0], 7.6, 0.4, 12, null, ROOF, true);
    else for (let k = 0; k < 7; k++) { const a = k / 7 * 6.283; if (k !== 3) b.box(Math.cos(a) * 6, 20.2, Math.sin(a) * 6, 2.4, 2.6, 2.4, null, WALL); }
  }
  // Bergfried, Hütten und Beute im Hof
  b.at(0, 0, -9).box(0, -1, 0, 19, 31, 17, null, WALL, null, WALL_DARK);
  for (const s of [-1, 1]) for (const t of [-1, 0, 1]) b.box(t * 7.6, 30, s * 7.6, 3.4, 3, 1.8, null, WALL).box(s * 8.6, 30, t * 6.6, 1.8, 3, 3.2, null, WALL);
  for (const [x, y] of [[-5, 9], [5, 9], [-5, 20], [5, 20]]) b.box(x, y, 8, 2, 4, 1.4, null, '#1d1712');
  for (const [x, z, r] of [[-20, 6, 0.4], [21, 2, -0.5]]) b.at(x, 0, z, r).box(0, 0, 0, 10, 5, 8, null, WOOD).quad([-6, 4.6, 5], [6, 4.6, 5], [6, 10, 0], [-6, 10, 0], null, THATCH).quad([6, 4.6, -5], [-6, 4.6, -5], [-6, 10, 0], [6, 10, 0], null, THATCH);
  b.at();
}

/** Versteck der Schmuggler in der geheimen Bucht: Hütte auf Pfählen, Boot, Fässer und Kisten unter einem Segel */
function buildHideout(b) {
  b.at(-13, 0, -5, 0.5);
  for (const [x, z] of [[-5, -4], [5, -4], [-5, 4], [5, 4]]) b.tube([x, -5, z], [x, 4, z], 0.6, 0.6, 6, null, DARK);
  b.box(0, 3.6, 0, 13, 0.7, 11, null, WOOD).box(0, 4.3, -1, 9, 5, 7, null, '#7a5a3a').box(0, 4.3, 2.6, 2.4, 4, 0.3, null, '#2a1c12');
  b.quad([-6, 8.8, 4], [6, 8.8, 4], [6, 13, -1], [-6, 13, -1], null, THATCH).quad([6, 8.8, -6], [-6, 8.8, -6], [-6, 13, -1], [6, 13, -1], null, THATCH);
  b.at(9, 0, 9, 1.1).tube([-7, 0.6, 0], [0, 1.2, 0], 0.4, 2.4, 9, null, WOOD).tube([0, 1.2, 0], [7, 0.6, 0], 2.4, 0.4, 9, null, WOOD).tube([-7, 3, 0], [7, 3, 0], 0.3, 0.3, 5, null, DARK, true);
  b.at(10, 0, -6, 0.2);
  for (const [x, y, z] of [[0, 0, 0], [4.4, 0, 0.6], [1.8, 4, 0.2], [0.6, 0, 4.8]]) b.box(x, y, z, 4, 4, 4, null, '#8a5f34');
  for (const [x, z] of [[-4.6, 2], [-5, -2.4], [5.4, 5]]) b.tube([x, -0.5, z], [x, 4, z], 1.7, 1.7, 10, null, '#6b4326', true);
  b.quad([-3, 9, 5], [8, 8.4, 5], [8, 9.8, -4], [-3, 10.4, -4], null, '#b7a987').quad([8, 8.4, 5], [-3, 9, 5], [-3, 10.4, -4], [8, 9.8, -4], null, '#9b8e70');
  for (const [x, z, h] of [[-3, 5, 9], [8, 5, 8.4], [8, -4, 9.8], [-3, -4, 10.4]]) b.tube([x, -2, z], [x, h, z], 0.3, 0.25, 5, null, DARK);
  b.at();
}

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
  buildFlag(b, own, -7, 44, 3);
  if (own) return;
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

  /** Das Geisterschiff: ganz, aber zerfetzte Segel, blass und halb durchsichtig */
  function buildGhost(site) {
    const v = yard.build('enemy', 'fregatte'), group = new THREE.Group();
    group.add(v.root); group.position.set(site.x, 0, site.y); v.root.rotation.y = site.rot;
    v.foam.visible = v.flagPivot.visible = false;
    v.masts.forEach(m => { if (m.extra) m.extra.visible = false; });
    v.u.uReef.value = 0.9; v.u.uBelly.value = 0.3; v.u.uHoles.value = 0.45;
    for (const m of Object.values(v.mat)) {
      m.transparent = true; m.opacity = 0.62;
      m.color?.set('#a9d8cf'); m.emissive?.set('#1f5b52');
    }
    return { group, v };
  }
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
    const inFort = n.islet === map.fort.id, b = new Builder(), { x, y, h } = inFort ? fort : ashore(n, 30), own = n.kind === 'lager';
    if (inFort) { b.tube([-9, 28, -9], [-9, 66, -9], 0.9, 0.5, 7, null, DARK, true); buildFlag(b, own, -9, 65, -9, 1.3); }      // Fahne auf dem Bergfried
    else buildCamp(b, n.level, own);
    const group = new THREE.Group(), geo = b.build(), m = new THREE.Mesh(geo, mat);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m); group.position.set(x, h - 0.4, y); group.rotation.y = Math.atan2(n.x - x, n.y - y);
    return { group, geo, ringGeo: nestRing, ringMat: own ? ownMat : nestMat };
  }
  // Feste Bauten: Piratenfestung und Schmugglerversteck
  const clearings = [], turn = (m, p, l) => { m.position.set(p.x, p.h, p.y); m.rotation.y = Math.atan2(l.x - p.x, l.y - p.y); };
  const siteOf = o => ({ islet: o.id, x: o.landing.x, y: o.landing.y });
  /** Höchster und tiefster Boden im Umkreis r, dort wächst auch nichts */
  function level(p, r, shape) {
    const hs = Array.from({ length: 24 }, (_, i) => { const a = i / 8 * 6.283, d = r * (1 + Math.floor(i / 8)) / 3; return shape.height(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d); });
    clearings.push({ x: p.x, y: p.y, r: r + 8 });
    return [Math.max(...hs), Math.min(...hs)];
  }
  const shapeOf = o => shapes.find(s => s.land.id === o.land), fort = ashore(siteOf(map.fort), 62);
  {
    const [hi, lo] = level(fort, FORT_R, shapeOf(map.fort)), b = new Builder();
    fort.h = hi + 0.5;
    buildFort(b, hi - lo + 4);
    turn(add(keep(b.build()), mat, true), fort, map.fort.landing);
    const cove = map.hidden.find(h => h.id === 'bucht'), p = ashore(siteOf(cove), 24);
    level(p, 20, shapeOf(cove));
    buildHideout(b);
    turn(add(keep(b.build()), mat, true), p, cove.landing);
  }
  // Feuer im alten Leuchtturm, brennt nur, solange der Spieler es angezündet hat
  const tower = shapes.find(s => s.land.mark === 'leuchtturm'), fire = add(keep(new THREE.IcosahedronGeometry(3, 1)), keep(new THREE.MeshBasicMaterial({ color: '#ffd27a' })), false, false);
  { const c = tower.land.blobs.reduce((p, q) => (q.r > p.r ? q : p)); fire.position.set(c.x, tower.height(c.x, c.y) + TOWER_H + 4, c.y); fire.visible = false; clearings.push({ x: c.x, y: c.y, r: 26 }); }

  function free(id) {
    const { group, ring, v, geo } = live.get(id);
    root.remove(group, ring); live.delete(id); geo?.dispose();
    if (v) { for (const m of Object.values(v.mat)) m.dispose(); v.foam.material.dispose(); v.flag.geometry.dispose(); }
  }

  return {
    /** Möwen über den Wracks verraten sie von Weitem: wie `birds` in islands3d.js */
    birds: [],
    /** Kreise, in denen keine Pflanzen stehen dürfen */
    clearings,
    update(state, t, amp) {
      const lamp = (state.sites ?? []).find(s => s.kind === 'leuchtturm');
      fire.visible = !!lamp && lampLit(lamp);
      fire.scale.setScalar(1 + 0.15 * Math.sin(t * 9));
      const sites = [...(state.sites ?? []).filter(s => !s.away), ...(state.nests ?? []).map(n => ({ ...n, id: `${n.id}/${n.islet}`, x: n.land.x, y: n.land.y }))];
      for (const id of live.keys()) if (!sites.some(s => s.id === id)) free(id);
      let fresh = this.birds.length !== [...live.values()].filter(o => o.site.kind === 'wrack').length * 5;
      for (const s of sites) {
        let o = live.get(s.id);
        if (!o) {
          o = s.kind === 'wrack' ? buildWreck(s) : s.kind === 'schatz' ? buildCross(s) : s.kind === 'geist' ? buildGhost(s) : PLACES[s.kind] ? { group: new THREE.Group() } : buildNest(s);
          o.site = s; o.ring = new THREE.Mesh(o.ringGeo ?? ringGeo, o.ringMat ?? ringMat); o.ring.position.set(s.x, 1.3, s.y); o.ring.renderOrder = 4;
          root.add(o.group, o.ring); dress(o.group); live.set(s.id, o); fresh = true;
        }
        o.ring.visible = !s.wait;
        if (o.v) { const w = swellAt(s.x, s.y, t, amp); o.group.position.y = w.h * 0.35; o.v.root.rotation.z = Math.sin(t * 0.5) * 0.02; o.v.u.uTimeS.value = t; }
      }
      if (fresh) this.birds = [...live.values()].filter(o => o.site.kind === 'wrack').flatMap(({ site }) => Array.from({ length: 5 }, (_, i) => ({ x: site.x, y: site.y, r: 26 + i * 9, h: 34 + i * 5, w: (0.3 + i * 0.05) * (i % 2 ? -1 : 1), ph: i * 1.3 })));
    },
    dispose() { for (const id of [...live.keys()]) free(id); },
  };
}
