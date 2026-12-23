// =====================================================================
// KÜSTE UND GELÄNDE: macht aus den Kreisen der Seekarte (map.js) eine
// natürliche Küstenlinie mit Stränden, Bergen und flachem Baugrund für
// die Hafenstadt. Nur Optik: Die Simulation rechnet weiter mit den Kreisen,
// das sichtbare Land bleibt deshalb immer knapp innerhalb davon.
// =====================================================================

import { fbm, noise, smooth, lerp } from './noise.js';

/** Wie bergig und wie bewaldet eine Insel ist (unbekannte Inseln bekommen Mittelwerte) */
const RELIEF = {
  port_royal: { peak: 120, wood: 0.52 }, eichenholm: { peak: 85, wood: 0.8 }, eisenfels: { peak: 170, wood: 0.34 },
  zuckerbucht: { peak: 60, wood: 0.4 }, fischerhuk: { peak: 75, wood: 0.48 },
};
export const QUAY = 92;                    // halbe Breite der Kaimauer
export const FAR = 260;                    // ab diesem Abstand zur Küste gilt das Meer als tief

/** Stadt-Koordinaten: u entlang der Küste, v landeinwärts (0 = Kaikante) */
export function townFrame(isl) {
  if (!isl.port) return { toWorld: (u, v) => ({ x: isl.x + u, y: isl.y - v }), toLocal: () => ({ u: 1e6, v: 1e6 }), rot: 0 };      // kleine Insel ohne Stadt
  const p = isl.port, dx = Math.sin(p.heading), dy = -Math.cos(p.heading);
  const ox = p.x - dx * 70, oy = p.y - dy * 70;
  return {
    toWorld: (u, v) => ({ x: ox - dx * v - dy * u, y: oy - dy * v + dx * u }),
    toLocal: (x, y) => { const rx = x - ox, ry = y - oy; return { u: -rx * dy + ry * dx, v: -rx * dx - ry * dy }; },
    /** Drehung, bei der die Vorderseite (+z) aufs Wasser schaut */
    rot: Math.atan2(dx, dy),
  };
}

export function createIslandShape(isl) {
  const relief = isl.relief ?? RELIEF[isl.id] ?? { peak: 90, wood: 0.5 };
  const town = townFrame(isl);
  const xs = isl.blobs.flatMap(b => [b.x - b.r, b.x + b.r]), ys = isl.blobs.flatMap(b => [b.y - b.r, b.y + b.r]);
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };

  /** Abstand zur Küste: negativ an Land, positiv im Wasser */
  function coast(x, y) {
    let d = 1e6;
    for (const b of isl.blobs) {
      const e = Math.hypot(x - b.x, y - b.y) - b.r;
      const h = Math.max(0, 70 - Math.abs(d - e)) / 70;
      d = Math.min(d, e) - h * h * 70 / 4;                  // Kreise weich verschmelzen
    }
    if (d > FAR + 40) return d;
    const l = town.toLocal(x, y);
    d += lerp(4 + 30 * fbm(x / 85, y / 85, 3) * smooth(-120, 0, d) + 8 * noise(x / 19, y / 19), 6, smooth(200, 90, Math.abs(l.u)) * smooth(160, 60, Math.abs(l.v)));
    // Aufgeschütteter Kai: gerade Kante vor der Stadt
    const bx = Math.abs(l.u) - QUAY, by = Math.max(1 - l.v, l.v - 80);
    return Math.min(d, Math.hypot(Math.max(bx, 0), Math.max(by, 0)) + Math.min(Math.max(bx, by), 0));
  }
  /** Wie sehr gehört der Punkt zum Stadtgebiet (0..1)? */
  function townAt(x, y) {
    const l = town.toLocal(x, y);
    return smooth(215, 165, Math.abs(l.u)) * smooth(-10, 2, l.v) * smooth(215, 165, l.v);
  }
  /** Geländehöhe (Wasser = 0, darunter Meeresgrund) */
  function height(x, y, c = coast(x, y)) {
    if (c > 0) return -Math.min(26, c * 0.16);
    const t = -c;
    let h = 3.4 * smooth(0, 26, t) + 7 * smooth(20, 130, t);
    const m = isl.port ? smooth(70, 330, t) : smooth(28, 115, t);          // kleine Inseln steigen schneller an
    if (m > 0) {
      const r1 = 1 - Math.abs(2 * fbm(x / 210 + 3, y / 210 + 8, 4) - 1);         // Grate
      h += relief.peak * m * (0.25 + 0.75 * r1 ** 2.2) * (0.55 + 0.6 * fbm(x / 330, y / 330, 2));
    }
    h += 3 * smooth(30, 90, t) * (fbm(x / 60, y / 60, 3) - 0.4);
    return lerp(h, 4 + 0.012 * Math.max(0, town.toLocal(x, y).v), townAt(x, y));
  }
  /** Felder rund um die Stadt: 0..1 */
  function fieldAt(x, y, t) {
    if (isl.id !== 'zuckerbucht' && isl.id !== 'fischerhuk' && isl.id !== 'port_royal') return 0;
    const l = town.toLocal(x, y), a = Math.abs(l.u);
    const w = isl.id === 'zuckerbucht' ? 420 : 300;
    return (a > 175 || l.v > 215) && a < w && l.v > 40 && l.v < w * 0.8 && t > 45 && t < 190 && noise(x / 120 + 7, y / 120) > 0.38 ? 1 : 0;
  }
  /** Walddichte 0..1 */
  function woodAt(x, y, t) {
    if (t < 26) return 0;
    const l = town.toLocal(x, y);
    const free = 1 - smooth(255, 190, Math.max(Math.abs(l.u), l.v));
    return smooth(1 - relief.wood - 0.12, 1 - relief.wood + 0.12, fbm(x / 130 + 40, y / 130 + 11, 3) * 1.3 - 0.13) * smooth(26, 60, t) * free;
  }
  return { isl, relief, town, box, coast, height, townAt, fieldAt, woodAt };
}
