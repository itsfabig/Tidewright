// =====================================================================
// NAVIGATION für KI-Schiffe und Bots: Kurs zum Ziel finden, um Inseln
// herumfahren, gegen den Wind kreuzen und das Ruder legen.
//
// Reine Logik: arbeitet mit einem Schiff aus dem Sim-State, der Karte
// und dem Wind. Liefert Kommandos im selben Format wie ein Spieler.
// Das Gedächtnis (Kreuzschlag) liegt in `mem`, das der Aufrufer hält.
// =====================================================================

import { CONFIG } from '../sim/config.js';
import { polar, handlingOf } from '../sim/ship.js';
import { isLand, isBlocked, coastGap, reefAt, reefGap, nearestPort, SAFE_RADIUS } from './map.js';

const DEG = Math.PI / 180;
const wrap = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const bearingTo = (from, to) => Math.atan2(to.x - from.x, -(to.y - from.y));

/** Kürzester Winkel zum Wind, unter dem ein Rahsegler noch Fahrt macht */
export const MIN_OFF_WIND = 52 * DEG;
/** Bester Winkel zum Wind beim Kreuzen je Rumpf: Dort kommt er am schnellsten nach Luv. Schoner fahren höher als Rahsegler */
const BEST_TACK = Object.fromEntries(Object.keys(CONFIG.hulls).map(hull => {
  let best = MIN_OFF_WIND;
  for (let a = 52; a <= 66; a++) if (polar(a * DEG, hull) * Math.cos(a * DEG) > polar(best, hull) * Math.cos(best)) best = a * DEG;
  return [hull, best];
}));
/** Beim Kreuzen reicht ein kurzer Blick voraus: Wer weit schaut, traut sich in keine Passage hinein */
const TACK_LOOK = 340;
/** Enge Durchfahrt: So weit und mit so viel Abstand muss es voraus mindestens frei sein, damit ein Schiff weiterfährt statt umzukehren */
const TIGHT_LOOK = 120, TIGHT_PAD = 32;
/** So viel Fahrt braucht ein Schiff, bevor es beim Kreuzen wieder wendet. Lahme Schiffe wenden, sobald sie `TACK_LEG` Einheiten gefahren sind */
const TACK_WAY = 9, TACK_LEG = 150;

/** Ist der Weg in Richtung `heading` auf `dist` Einheiten frei von Land und Riffen? */
export function rayClear(map, x, y, heading, dist, pad = 55) {
  const sx = Math.sin(heading), sy = -Math.cos(heading);
  // Dicht an der Küste oder am Riff genügt es, nicht näher heranzukommen. Wer schon drin ist, darf hinaus.
  const shore = isLand(map, x, y, pad) ? Math.max(0, coastGap(map, x, y)) : pad;
  const near = reefAt(map, x, y, pad), gap = near && reefGap(near, x, y);
  for (let d = 40; d <= dist; d += 40) {
    const px = x + sx * d, py = y + sy * d;
    if (isLand(map, px, py, pad) && (shore === pad || coastGap(map, px, py) < shore - 1)) return false;
    const reef = reefAt(map, px, py, pad);
    if (reef && (reef !== near || (gap > 0 && reefGap(reef, px, py) < gap - 1))) return false;
  }
  // Am Kartenrand ist auch Schluss
  const ex = x + sx * dist, ey = y + sy * dist;
  return ex > map.margin + 60 && ex < map.w - map.margin - 60 && ey > map.margin + 60 && ey < map.h - map.margin - 60;
}

/**
 * Wunschkurs Richtung `target` ({x, y}): kreuzt gegen den Wind und weicht
 * Land aus. mem: Objekt für das Gedächtnis (Kreuzschlag), z. B. ship.ai.
 * offWind: so hoch am Wind wird gekreuzt, ohne Angabe im besten Winkel des Rumpfs. Rückgabe: Kurs in Radiant.
 */
export function courseTo(map, ship, target, wind, mem = {}, { offWind = BEST_TACK[ship.hull] ?? MIN_OFF_WIND } = {}) {
  const dist = Math.hypot(target.x - ship.x, target.y - ship.y);
  const brg = bearingTo(ship, target);
  // Nicht über das Ziel hinaus nach Land suchen (Häfen liegen dicht an der Küste)
  let look = Math.min(clamp(dist, 120, 520), Math.max(40, dist - 20));

  // 1) Gegen den Wind: auf dem besseren Bug kreuzen (mit Trägheit gegen ständiges Wenden)
  let want = brg;
  const off = wrap(brg - wind.from);
  if (Math.abs(off) < offWind) {
    look = Math.min(look, TACK_LOOK);
    const h = s => wind.from + s * offWind;
    const score = s => Math.cos(h(s) - brg) + (rayClear(map, ship.x, ship.y, h(s), look) ? 0 : -2);
    let tack = mem.tack || (off >= 0 ? 1 : -1);
    // Erst auf dem neuen Bug Fahrt aufnehmen, dann wieder wenden: Sonst bleibt das Schiff vor einer Engstelle im Wind liegen
    const slow = mem.tack && ship.speed < TACK_WAY && mem.tackAt && Math.hypot(ship.x - mem.tackAt.x, ship.y - mem.tackAt.y) < TACK_LEG
      && rayClear(map, ship.x, ship.y, h(tack), TIGHT_LOOK, TIGHT_PAD);
    if (!slow && score(-tack) > score(tack) + 0.35) { tack = -tack; mem.tackAt = { x: ship.x, y: ship.y }; }
    mem.tack = tack;
    want = h(tack);
  } else mem.tack = 0;

  // 2) Land voraus? Nächsten freien Kurs suchen, abwechselnd links und rechts
  if (rayClear(map, ship.x, ship.y, want, look)) return want;
  const side = mem.avoid || 1;
  const search = (from, to, dist, pad) => {
    for (let a = from; a <= to; a += 15) {
      for (const s of a ? [side, -side] : [side]) {
        const h = want + s * a * DEG;
        if (Math.abs(wrap(h - wind.from)) < MIN_OFF_WIND - 4 * DEG) continue;
        if (rayClear(map, ship.x, ship.y, h, dist, pad)) { mem.avoid = s; return h; }
      }
    }
    return null;
  };
  // Erst wenn es auch auf kurze Sicht nicht weitergeht, dreht das Schiff ganz ab
  const course = search(15, 75, look) ?? (look > TIGHT_LOOK ? search(0, 60, TIGHT_LOOK, TIGHT_PAD) : null) ?? search(90, 165, look);
  if (course != null) return course;
  return wayOut(map, ship, wind);
}

/** Nirgends freie Fahrt, etwa in einer Bucht, die nach Luv offen ist: der segelbare Kurs, auf dem das Land am weitesten zurückbleibt */
function wayOut(map, ship, wind) {
  let best = wind.from + MIN_OFF_WIND, most = -Infinity;
  for (let a = MIN_OFF_WIND; a <= 2 * Math.PI - MIN_OFF_WIND; a += 15 * DEG) {
    const h = wind.from + a, room = coastGap(map, ship.x + Math.sin(h) * 120, ship.y - Math.cos(h) * 120);
    if (room > most) { most = room; best = h; }
  }
  return best;
}

/** Segelkunst (0..1): Winkel zum Wind beim Kreuzen. Am besten kommt man mit 60 Grad voran. */
export const tackAngle = skill => (60 + 14 * (1 - skill)) * DEG;
/** Segelkunst (0..1): So gut stehen die Segel (Anteil am möglichen Tempo) */
export const sailTrim = skill => 0.84 + 0.16 * skill;

/**
 * Kurs eines Kapitäns mit Segelkunst `skill` (0..1). Gute Kapitäne kreuzen im
 * besten Winkel und meiden den langsamen Kurs platt vor dem Wind. Schlechte
 * kreuzen zu flach und pendeln um den Kurs, das kostet Weg.
 */
export function sailorCourse(map, ship, target, wind, skill, time, mem = {}) {
  const dist = Math.hypot(target.x - ship.x, target.y - ship.y);
  if (dist < 450) return courseTo(map, ship, target, wind, mem);     // Hafen ansteuern kann jeder
  let brg = bearingTo(ship, target);
  const off = wrap(brg - wind.from);
  // Halsen statt platt vor dem Wind, wenn der Umweg sich für diesen Rumpf lohnt
  if (skill >= 0.7 && Math.abs(off) > 160 * DEG && polar(152 * DEG, ship.hull) * Math.cos(Math.abs(off) - 152 * DEG) > polar(off, ship.hull)) {
    mem.gybe ||= off >= 0 ? 1 : -1;
    brg = wind.from + mem.gybe * 152 * DEG;
  } else mem.gybe = 0;
  brg += (1 - skill) * 28 * DEG * Math.sin(time / 14 + (mem.phase ??= ship.x));
  const look = Math.min(dist, 700);
  const aim = { x: ship.x + Math.sin(brg) * look, y: ship.y - Math.cos(brg) * look };
  return courseTo(map, ship, aim, wind, mem, { offWind: tackAngle(skill) });
}

/**
 * Wie viel von der Höchstfahrt bleibt in Richtung `bearing` übrig (0..1)?
 * Gegen den Wind zählt der Zickzackkurs. Der Wind dreht unterwegs, darum das
 * Mittel mehrerer Richtungen.
 */
export function headway(bearing, wind, skill, hull = 'fregatte') {
  const { base, maxShift } = CONFIG.wind, tack = tackAngle(skill);
  const winds = [wind.from, base - maxShift, base - maxShift / 2, base, base + maxShift / 2, base + maxShift];
  return winds.reduce((sum, from) => {
    const off = Math.abs(wrap(bearing - from));
    return sum + (off < tack ? polar(tack, hull) * Math.cos(tack) / Math.cos(off) : polar(off, hull));
  }, 0) / winds.length;
}

/** Fahrt über Grund (Einheiten/s) in Richtung `bearing`, geschätzt. hull: Rumpf, load: wie voll der Laderaum ist (0..1) */
export const cruiseSpeed = (bearing, wind, skill, speedMul = 1, hull = 'fregatte', load = 1) =>
  CONFIG.ship.maxSpeed * 0.93 * speedMul * (1 - handlingOf(hull).cargo * load) * headway(bearing, wind, skill, hull) * (0.9 + 0.1 * skill);

// ---------------------------------------------------------------------
// SEEWEG: courseTo weicht nur dem Land aus, das es vor sich sieht. Liegt eine
// ganze Insel zwischen Schiff und Ziel, noch dazu gegen den Wind, dreht es
// davor Kreise. seaRoute legt deshalb Zwischenpunkte um die Inseln herum.
// ---------------------------------------------------------------------

const ROUTE_PAD = 90, ROUTE_NODES = 12, ROUTE_NODES_SMALL = 8;
const nodesOf = new WeakMap(), portNodes = new WeakMap(), portRoutes = new WeakMap();

/** Abstand der Strecke a-b vom Punkt p */
function legDist(a, b, p) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
  const ex = a.x + dx * t - p.x, ey = a.y + dy * t - p.y;
  return Math.sqrt(ex * ex + ey * ey);
}

/** Freies Wasser auf der Strecke a-b? Dicht an den Enden darf Land näher liegen (Häfen). */
export function legClear(map, a, b) {
  // Schnell entscheiden, bevor die Strecke Punkt für Punkt geprüft wird: ganz frei oder mitten durch eine Insel?
  let near = false;
  for (const l of map.land) {
    if (legDist(a, b, l) > l.reach + ROUTE_PAD) continue;
    for (const c of l.blobs) {
      const gap = legDist(a, b, c) - c.r;
      if (gap < 0) return false;
      if (gap < ROUTE_PAD) near = true;
    }
  }
  near ||= map.reefs.some(r => legDist(a, b, r) < r.reach + ROUTE_PAD);
  if (!near) return true;
  const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(d / 40);
  const inside = [reefAt(map, a.x, a.y, 20), reefAt(map, b.x, b.y, 20)];       // aus einem Riff heraus geht es immer
  for (let i = 1; i < n; i++) {
    const t = i / n, end = Math.min(t, 1 - t) * d, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, pad = end < 200 ? 20 : ROUTE_PAD;
    if (isLand(map, x, y, pad)) return false;
    const reef = reefAt(map, x, y, pad);
    if (reef && !inside.includes(reef)) return false;
  }
  return true;
}

/** Warteschlange der Wegsuche: pop() liefert den Eintrag mit dem kleinsten key */
class Heap {
  list = [];
  push(n, key, c) {
    const l = this.list;
    let i = l.push(null) - 1;
    for (let up; i && l[up = (i - 1) >> 1].key > key; i = up) l[i] = l[up];
    l[i] = { n, key, c };
  }
  pop() {
    const l = this.list, top = l[0], last = l.pop();
    if (!l.length) return top;
    let i = 0;
    for (let k; (k = 2 * i + 1) < l.length; i = k) {
      if (k + 1 < l.length && l[k + 1].key < l[k].key) k++;
      if (l[k].key >= last.key) break;
      l[i] = l[k];
    }
    l[i] = last;
    return top;
  }
}

/** Länge der Strecke a-b, die in diesem Kreis liegt */
function chord(a, b, { x, y, r }) {
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.sqrt(dx * dx + dy * dy);
  if (!l) return 0;
  const t = ((x - a.x) * dx + (y - a.y) * dy) / l, ox = a.x + dx * t / l - x, oy = a.y + dy * t / l - y, h2 = r * r - ox * ox - oy * oy;
  if (h2 <= 0) return 0;
  const h = Math.sqrt(h2);
  return Math.max(0, Math.min(l, t + h) - Math.max(0, t - h));
}
/** Umweg in Einheiten, den ein Kapitän in Kauf nimmt, um die Gefahren auf der Strecke a-b zu meiden. hazards: [{ x, y, r, w }], w: Gewicht je Einheit */
export function legRisk(a, b, hazards) {
  let sum = 0;
  for (const h of hazards) sum += h.w * chord(a, b, h);
  return sum;
}

/**
 * Punkte rund um jede Küste und jedes Riff, zwischen denen freie Fahrt ist (einmal je Karte berechnet).
 * wide: dazu Punkte rund um die Piratengewässer, damit ein Weg außen herum führen kann
 */
function routeNodes(map, wide = false) {
  const known = nodesOf.get(map) ?? nodesOf.set(map, {}).get(map);
  if (known[wide]) return known[wide];
  const nodes = [], edge = map.margin + 120;
  const ring = (o, r, n) => {
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * Math.PI, x = o.x + Math.sin(a) * r, y = o.y - Math.cos(a) * r;
      if (x > edge && y > edge && x < map.w - edge && y < map.h - edge && !isBlocked(map, x, y, ROUTE_PAD)) nodes.push({ id: nodes.length, x, y, links: [] });
    }
  };
  // Große Inseln bestehen aus vielen Kreisen: Jeder bekommt eigene Punkte, sonst lägen sie weit draußen auf See
  for (const o of [...map.land.flatMap(l => l.blobs.filter(b => !b.quay)), ...map.reefs]) {
    const size = o.reach ?? o.r;
    ring(o, size + 160, size > 350 ? ROUTE_NODES : ROUTE_NODES_SMALL);
  }
  if (wide) for (const o of [...map.dangerWaters, map.narrows, ...map.pirateWaters]) ring(o, o.r * 1.05 + 40, ROUTE_NODES);
  nodes.forEach((a, i) => { for (const b of nodes.slice(i + 1)) if (legClear(map, a, b)) { const d = Math.hypot(a.x - b.x, a.y - b.y); a.links.push({ to: b, d }); b.links.push({ to: a, d }); } });
  return known[wide] = nodes;
}

/** Punkte des Netzes, die von p aus frei zu erreichen sind. Für die Hafeneinfahrten wird das nur einmal berechnet */
function reachable(map, nodes, p) {
  const seen = portNodes.get(nodes) ?? portNodes.set(nodes, new Map()).get(nodes);
  if (seen.has(p)) return seen.get(p);
  const list = nodes.filter(n => legClear(map, p, n));
  if (map.islands.some(i => i.port === p)) seen.set(p, list);
  return list;
}

/**
 * Kürzester Weg übers Wasser von `from` nach `to`: Liste von Punkten, der letzte ist `to`.
 * hazards: gefährliche Orte (siehe legRisk). Um sie macht der Weg einen Bogen, solange der Umweg nicht zu groß wird.
 */
export function seaRoute(map, from, to, hazards = null) {
  const careful = !!hazards?.length;
  if (legClear(map, from, to) && (!careful || !legRisk(from, to, hazards))) return [to];
  const nodes = routeNodes(map, careful), line = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const price = (a, b) => line(a, b) + (careful ? legRisk(a, b, hazards) : 0);
  // A*: zuerst dort weitersuchen, wo der bisherige Weg plus Luftlinie zum Ziel am kürzesten ist
  const cost = new Float64Array(nodes.length).fill(Infinity), back = new Array(nodes.length).fill(null), end = new Float64Array(nodes.length).fill(Infinity), open = new Heap();
  const reach = (n, c, from) => { cost[n.id] = c; back[n.id] = from; open.push(n, c + line(n, to), c); };
  for (const n of reachable(map, nodes, to)) end[n.id] = price(n, to);
  for (const n of reachable(map, nodes, from)) reach(n, price(from, n), null);
  let best = null, bestCost = careful && legClear(map, from, to) ? price(from, to) : Infinity;
  for (let o = open.pop(); o && o.key < bestCost; o = open.pop()) {
    const { n, c } = o;
    if (c > cost[n.id]) continue;                          // inzwischen gibt es einen besseren Weg hierher
    if (c + end[n.id] < bestCost) { best = n; bestCost = c + end[n.id]; }
    for (const { to: m, d } of n.links) {
      if (c + d >= cost[m.id]) continue;                   // schon ohne Gefahr zu weit
      const next = careful ? c + d + legRisk(n, m, hazards) : c + d;
      if (next < cost[m.id]) reach(m, next, n);
    }
  }
  const path = [to];
  for (let n = best; n; n = back[n.id]) path.unshift({ x: n.x, y: n.y });
  return path;
}

/** Seeweg zwischen zwei Häfen (einmal berechnet): { path, length }. Um große Inseln herum ist er viel länger als die Luftlinie */
export function portRoute(map, from, to) {
  if (!portRoutes.has(map)) portRoutes.set(map, new Map());
  const known = portRoutes.get(map), key = `${from}>${to}`;
  if (!known.has(key)) {
    const at = id => map.islands.find(i => i.id === id).port, path = from === to ? [] : seaRoute(map, at(from), at(to));
    let length = 0, last = at(from);
    for (const p of path) { length += Math.hypot(p.x - last.x, p.y - last.y); last = p; }
    known.set(key, { path, length });
  }
  return known.get(key);
}
/** Länge des Seewegs zwischen zwei Häfen */
export const seaMiles = (map, from, to) => portRoute(map, from, to).length;

/** Nächster Hafen, den ein Schiff ohne Umweg um eine Insel erreicht. Liegt überall Land dazwischen, einfach der nächste */
export function nearestHaven(map, at) {
  const near = map.islands.map(isl => ({ isl, d: Math.hypot(isl.port.x - at.x, isl.port.y - at.y) })).sort((a, b) => a.d - b.d).slice(0, 4);
  return (near.find(o => legClear(map, at, o.isl.port)) ?? near[0]).isl;
}

const WAY_REACH = 200, WAY_LOST = 900, WAY_CLOSE = 70, WAY_CHECK = 150;
/** Kreist ein Schiff vor einer engen Durchfahrt, weil es dort nicht nach Luv kommt, nimmt es einen anderen Weg. sailed: so weit ist es gefahren, ohne aus dem Umkreis `within` herauszukommen */
const JAM = { sailed: 650, within: 300, shore: 450, ahead: 300, r: 260, w: 6, keep: 3 };

/** Fährt das Schiff schon lange hin und her, ohne vom Fleck zu kommen? */
function circling(ship, mem) {
  const spot = mem.spot;
  if (!spot || Math.hypot(ship.x - spot.x, ship.y - spot.y) > JAM.within) { mem.spot = { x: ship.x, y: ship.y, last: { x: ship.x, y: ship.y }, sailed: 0 }; return false; }
  spot.sailed += Math.hypot(ship.x - spot.last.x, ship.y - spot.last.y);
  spot.last = { x: ship.x, y: ship.y };
  if (spot.sailed < JAM.sailed) return false;
  mem.spot = null;
  return true;
}

/**
 * Nächster Punkt auf dem Weg zu `target`, um Inseln herum. Ohne Land dazwischen ist das `target` selbst.
 * Der Weg liegt in mem.way und wird nur neu gesucht, wenn das Ziel wandert, das Schiff weit abkommt oder
 * beim Kreuzen so versetzt wird, dass Land zwischen ihm und dem nächsten Punkt liegt.
 * hazards: Orte, um die der Weg einen Bogen macht (siehe seaRoute). Ändern sie sich, löscht der Aufrufer mem.way.
 */
export function wayTo(map, ship, target, mem = {}, hazards = null) {
  const far = Math.hypot(target.x - ship.x, target.y - ship.y);
  let w = mem.way;
  if (far < 500) return target;
  if (w && Math.hypot(w.to.x - target.x, w.to.y - target.y) > Math.max(150, far * 0.3)) w = mem.jams = null;
  if (w) {
    const n = w.path[0] ?? target, d = Math.hypot(n.x - ship.x, n.y - ship.y);
    w.best = Math.min(w.best, d);
    if (d > w.best + WAY_LOST) w = null;
    else if (circling(ship, mem) && (coastGap(map, ship.x, ship.y) < JAM.shore || reefAt(map, ship.x, ship.y, JAM.shore))) {
      const t = Math.min(1, JAM.ahead / d);
      mem.jams = [...mem.jams ?? [], { x: ship.x + (n.x - ship.x) * t, y: ship.y + (n.y - ship.y) * t, r: JAM.r, w: JAM.w }].slice(-JAM.keep);
      w = null;
    }
    else if (Math.hypot(w.at.x - ship.x, w.at.y - ship.y) > WAY_CHECK) {
      w.at = { x: ship.x, y: ship.y };
      if (!legClear(map, ship, n)) w = null;
    }
  }
  if (!w) w = mem.way = { to: { x: target.x, y: target.y }, at: { x: ship.x, y: ship.y }, path: seaRoute(map, ship, target, mem.jams ? [...hazards ?? [], ...mem.jams] : hazards).slice(0, -1), best: Infinity };
  // Ein Punkt ist erst erreicht, wenn der nächste frei vor dem Bug liegt: Sonst dreht das Schiff vor der Ecke ab
  while (w.path.length) {
    const d = Math.hypot(w.path[0].x - ship.x, w.path[0].y - ship.y);
    if (d > WAY_REACH || (d > WAY_CLOSE && !legClear(map, ship, w.path[1] ?? target))) break;
    w.path.shift(); w.best = Infinity;
  }
  return w.path[0] ?? target;
}

/** Ruder für einen Wunschkurs (PD-Regler wie in src/sim/ai.js) */
export function helm(ship, desired) {
  const err = wrap(desired - ship.heading);
  return clamp(err * 2.2 - ship.angVel * 4, -1, 1);
}

const ROOM = { look: 260, hold: 3, zone: SAFE_RADIUS + 60 };

/**
 * Im Gefecht Platz halten: Liegt Land voraus oder eine Schutzzone, dreht das Schiff auf den freien Kurs, der
 * dem Wunsch `want` am nächsten kommt, und bleibt ein paar Sekunden dabei. Ohne das Festhalten zögen Gefecht
 * und Ausweichen abwechselnd am Ruder, und das Schiff bliebe mit dem Bug im Wind liegen.
 * mem: Gedächtnis, dt: Zeit seit dem letzten Aufruf. Rückgabe: Ruder oder null, wenn voraus alles frei ist
 */
export function seaRoom(map, ship, want, wind, mem, dt) {
  const free = h => rayClear(map, ship.x, ship.y, h, ROOM.look) && !zoneAhead(map, ship, h);
  if ((mem.roomT = (mem.roomT ?? 0) - dt) <= 0) {
    // Mitten in der Wende ist der Kurs zwar frei, aber das Schiff ohne Fahrt: erst zu Ende drehen
    const turning = mem.room != null && Math.abs(wrap(ship.heading - wind.from)) < MIN_OFF_WIND - 7 * DEG;
    if (!turning && free(ship.heading)) { mem.room = null; return null; }
    mem.roomT = ROOM.hold;
    mem.room = clearCourse(want, wind, free) ?? wayOut(map, ship, wind);
  }
  return helm(ship, mem.room);
}
/** Freier Kurs, der `want` am nächsten kommt, oder null */
function clearCourse(want, wind, free) {
  for (let a = 0; a <= 180; a += 20) for (const side of [1, -1]) {
    const h = want + side * a * DEG;
    if (Math.abs(wrap(h - wind.from)) >= MIN_OFF_WIND && free(h)) return h;
  }
  return null;
}
/** Führt dieser Kurs in eine Schutzzone hinein? Wer schon drin ist, darf hinaus */
function zoneAhead(map, ship, h) {
  const x = ship.x + Math.sin(h) * 250, y = ship.y - Math.cos(h) * 250, { island, dist } = nearestPort(map, x, y);
  return dist < ROOM.zone && dist < Math.hypot(ship.x - island.port.x, ship.y - island.port.y);
}

/**
 * Ruder, um einem anderen Schiff auszuweichen, oder null: Berühren sich zwei Rümpfe, verlieren beide
 * fast alle Fahrt und hängen oft lange aneinander. Wer von achtern kommt, weicht aus, Schiffe Bug an Bug nach Steuerbord.
 */
export function giveWay(map, ship, ships) {
  if (ship.speed < CLEAR.way) return null;                 // ohne Fahrt hilft kein Ausweichen, dann soll es erst einmal in Fahrt kommen
  let rudder = null, soonest = Infinity;
  for (const o of ships) {
    if (o === ship || !o.alive || (o.protected && ship.protected)) continue;
    const dx = o.x - ship.x, dy = o.y - ship.y;
    if (dx > CLEAR.look || dx < -CLEAR.look || dy > CLEAR.look || dy < -CLEAR.look) continue;
    const rel = wrap(Math.atan2(dx, -dy) - ship.heading);
    if (Math.abs(rel) > CLEAR.astern) continue;             // achteraus: der andere passt auf
    const vx = Math.sin(o.heading) * o.speed - Math.sin(ship.heading) * ship.speed, vy = -Math.cos(o.heading) * o.speed + Math.cos(ship.heading) * ship.speed;
    const v2 = vx * vx + vy * vy, gap = CLEAR.gap * (ship.size + o.size) / 2, touching = dx * dx + dy * dy < gap * gap;
    const t = touching ? 0 : v2 < 0.01 ? Infinity : -(dx * vx + dy * vy) / v2;
    if (t < 0 || t > CLEAR.seconds || t >= soonest) continue;
    // Wo ist der andere bei der größten Annäherung? Läuft er vor dem Bug durch, wird hinter ihm gedreht
    const px = dx + vx * t, py = dy + vy * t;
    if (!touching && px * px + py * py > gap * gap) continue;
    const side = px * Math.cos(ship.heading) + py * Math.sin(ship.heading);
    soonest = t;
    rudder = touching ? (rel > 0 ? -1 : 1) : Math.abs(side) < 6 ? 1 : side > 0 ? -1 : 1;
  }
  if (rudder && !rayClear(map, ship.x, ship.y, ship.heading + rudder * 0.6, 160)) return null;
  return rudder;
}
const CLEAR = { way: 2, look: 170, seconds: 7, gap: 46, astern: 110 * DEG };

/**
 * Komplettes Kommando, um zu einem Punkt zu segeln, auch um Inseln herum. Kurz vor dem Ziel
 * werden die Segel gerefft, damit das Schiff nicht vorbeischießt. dt: Zeit seit dem letzten Aufruf in Sekunden.
 * Mit dieser Angabe wird der Kurs nur viermal in der Sekunde neu bestimmt, das spart Rechenzeit.
 */
export function sailTo(map, ship, target, wind, mem = {}, { arrive = 0, dt = 0 } = {}) {
  mem.sailT = (mem.sailT ?? 0) - dt;
  if (!dt || mem.sailT <= 0 || mem.sailCourse == null) { mem.sailT = 0.25; mem.sailCourse = courseTo(map, ship, wayTo(map, ship, target, mem), wind, mem); }
  const course = mem.sailCourse;
  const dist = Math.hypot(target.x - ship.x, target.y - ship.y);
  const sailSet = arrive && dist < arrive ? 0.5 : 1;
  return { rudder: helm(ship, course), sailSet };
}

/** Kurs weg von einer Gefahr, möglichst mit gutem Wind und ohne Land */
export function fleeCourse(map, ship, threat, wind, refuge = null) {
  const away = bearingTo(threat, ship);
  let best = away, bestScore = -Infinity;
  for (let a = -90; a <= 90; a += 15) {
    const h = away + a * DEG;
    const offWind = Math.abs(wrap(h - wind.from));
    if (offWind < MIN_OFF_WIND + 10 * DEG) continue;
    let score = Math.cos(a * DEG) + (offWind > 90 * DEG && offWind < 150 * DEG ? 0.4 : 0);
    if (refuge) score += 0.8 * Math.cos(wrap(h - bearingTo(ship, refuge)));
    if (!rayClear(map, ship.x, ship.y, h, 400)) score -= 3;
    if (score > bestScore) { bestScore = score; best = h; }
  }
  return best;
}
