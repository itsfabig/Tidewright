// =====================================================================
// KÜSTE UND GELÄNDE: macht aus den Kreisen der Seekarte (map.js) eine
// natürliche Küstenlinie mit Stränden, Bergen und flachem Baugrund für
// die Hafenstadt. Nur Optik: Die Simulation rechnet weiter mit den Kreisen,
// das sichtbare Land bleibt deshalb immer knapp innerhalb davon.
// =====================================================================

import { fbm, noise, smooth, lerp } from './noise.js';
import { PORT_GAP } from '../../world/map.js';

/** Felder rund um diese Städte: so weit reichen sie */
const FIELDS = { kornfelde: 480, zuckerbucht: 420, goldblatt: 420, fischerhuk: 300, port_royal: 300 };
export const QUAY = 92;                    // halbe Breite der Kaimauer
export const FAR = 260;                    // ab diesem Abstand zur Küste gilt das Meer als tief

/** Stadt-Koordinaten eines Hafens: u entlang der Küste, v landeinwärts (0 = Kaikante) */
export function townFrame({ port: p }) {
  const dx = Math.sin(p.heading), dy = -Math.cos(p.heading), ox = p.x - dx * PORT_GAP, oy = p.y - dy * PORT_GAP;
  return {
    toWorld: (u, v) => ({ x: ox - dx * v - dy * u, y: oy - dy * v + dx * u }),
    toLocal: (x, y) => { const rx = x - ox, ry = y - oy; return { u: -rx * dy + ry * dx, v: -rx * dx - ry * dy }; },
    /** Drehung, bei der die Vorderseite (+z) aufs Wasser schaut */
    rot: Math.atan2(dx, dy),
  };
}

/** land: Landmasse aus map.land, ports: ihre Häfen (map.islands). Eine große Insel kann mehrere Städte haben */
export function createIslandShape(land, ports = []) {
  const { relief } = land, blobs = land.blobs.filter(b => !b.quay), big = land.reach > 400;
  const towns = ports.map(isl => ({ isl, ...townFrame(isl) }));
  const xs = blobs.flatMap(b => [b.x - b.r, b.x + b.r]), ys = blobs.flatMap(b => [b.y - b.r, b.y + b.r]);
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  const NONE = { u: 1e6, v: 1e6 };

  /** Nächste Stadt an diesem Punkt: { town, u, v } */
  function townNear(x, y) {
    let best = null, bd = 700;                              // weiter weg hat die Stadt keinen Einfluss
    for (const t of towns) {
      const d = Math.max(Math.abs(t.isl.port.x - x), Math.abs(t.isl.port.y - y));
      if (d < bd) { bd = d; best = t; }
    }
    return best ? { town: best, ...best.toLocal(x, y) } : NONE;
  }

  /** Abstand zur Küste: negativ an Land, positiv im Wasser */
  function coast(x, y) {
    let d = 1e6;
    for (const b of blobs) {
      const dx = x - b.x, dy = y - b.y, e = Math.sqrt(dx * dx + dy * dy) - b.r;
      const h = Math.max(0, 70 - Math.abs(d - e)) / 70;
      d = Math.min(d, e) - h * h * 70 / 4;                  // Kreise weich verschmelzen
    }
    if (d > FAR + 40 || d < -260) return d;                 // draußen auf See und tief im Land zählt keine Küstenlinie
    const l = townNear(x, y);
    d += lerp(4 + 30 * fbm(x / 85, y / 85, 3) * smooth(-120, 0, d) + 8 * noise(x / 19, y / 19) * smooth(-260, -200, d), 6, smooth(200, 90, Math.abs(l.u)) * smooth(160, 60, Math.abs(l.v)));
    // Aufgeschütteter Kai: gerade Kante vor der Stadt
    const bx = Math.abs(l.u) - QUAY, by = Math.max(1 - l.v, l.v - 80);
    return Math.min(d, Math.hypot(Math.max(bx, 0), Math.max(by, 0)) + Math.min(Math.max(bx, by), 0));
  }
  /** Wie sehr gehört der Punkt zum Stadtgebiet (0..1)? */
  const inTown = l => smooth(215, 165, Math.abs(l.u)) * smooth(-10, 2, l.v) * smooth(215, 165, l.v);
  const townAt = (x, y) => inTown(townNear(x, y));
  /** Geländehöhe (Wasser = 0, darunter Meeresgrund) */
  function height(x, y, c = coast(x, y)) {
    if (c > 0) return -Math.min(26, c * 0.16);
    const t = -c, l = townNear(x, y);
    let h = 3.4 * smooth(0, 26, t) + 7 * smooth(20, 130, t);
    // Große Inseln steigen gleich hinter der Küste an, sodass niemand hinübersieht. Rund um die Stadt bleibt es flacher
    const m = big ? smooth(55, 330, t) * (0.12 + 0.88 * smooth(170, 460, Math.hypot(l.u, l.v - 90))) : smooth(28, 115, t);
    if (m > 0) {
      const w = big ? 1.75 : 1, r1 = 1 - Math.abs(2 * fbm(x / (210 * w) + 3, y / (210 * w) + 8, 4) - 1);         // Grate
      h += relief.peak * m * (0.28 + 0.8 * r1 ** 2.2) * (0.55 + 0.65 * fbm(x / (330 * w), y / (330 * w), 2));
    }
    h += 3 * smooth(30, 90, t) * (fbm(x / 60, y / 60, 3) - 0.4);
    return lerp(h, 4 + 0.012 * Math.max(0, l.v), inTown(l));
  }
  /** Felder rund um die Stadt: 0..1 */
  function fieldAt(x, y, t) {
    const l = townNear(x, y), w = l.town && FIELDS[l.town.isl.id];
    if (!w) return 0;
    const a = Math.abs(l.u);
    return (a > 175 || l.v > 215) && a < w && l.v > 40 && l.v < w * 0.8 && t > 45 && t < 260 && noise(x / 120 + 7, y / 120) > 0.38 ? 1 : 0;
  }
  /** Walddichte 0..1 */
  function woodAt(x, y, t) {
    if (t < 26) return 0;
    const l = townNear(x, y);
    const free = 1 - smooth(255, 190, Math.max(Math.abs(l.u), l.v));
    return smooth(1 - relief.wood - 0.12, 1 - relief.wood + 0.12, fbm(x / 130 + 40, y / 130 + 11, 3) * 1.3 - 0.13) * smooth(26, 60, t) * free;
  }
  return { land, towns, relief, box, townNear, coast, height, townAt, fieldAt, woodAt };
}
