// =====================================================================
// Ballistik: Flugweite, nötige Rohrerhöhung und Vorhersage des Einschlags.
// =====================================================================

import { CONFIG } from './config.js';
import { sideSign } from './util.js';
import { sideRaise, formOf } from './ship.js';

/** Flugweite bei Elevation el, Mündungsgeschwindigkeit v, Abschusshöhe h0 */
export function rangeFor(el, v, h0) {
  const g = CONFIG.gravity, vs = v * Math.sin(el), vc = v * Math.cos(el);
  const t = (vs + Math.sqrt(vs * vs + 2 * g * h0)) / g;
  return vc * t;
}

/** Benötigte Elevation für eine gewünschte Weite (Bisektion; Bereich der Rohre begrenzt) */
export function elevationFor(range, v, h0) {
  const c = CONFIG.ship;
  let lo = c.elevMin, hi = c.elevMax;
  if (range <= rangeFor(lo, v, h0)) return lo;
  if (range >= rangeFor(hi, v, h0)) return hi;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (rangeFor(mid, v, h0) < range) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Mündungsgeschwindigkeit je Munitionsart (leichtere Ladungen fliegen kürzer) */
export const ammoSpeed = ammo => CONFIG.ship.muzzleSpeed * Math.sqrt(CONFIG.ammo[ammo].range);

/** Wo landet eine Salve dieser Seite gerade? (für Visier-Anzeigen im Renderer) */
export function predictImpact(s, side) {
  const c = CONFIG.ship, sg = sideSign(side);
  const ammo = s.loaded[side], v = ammoSpeed(ammo);
  const el = s.elev[side] + s.heel * c.heelAim * sg;
  const h0 = c.gunHeight + sideRaise(s, side);
  const t = (v * Math.sin(el) + Math.sqrt((v * Math.sin(el)) ** 2 + 2 * CONFIG.gravity * Math.max(0.2, h0))) / CONFIG.gravity;
  const ang = s.heading + sg * Math.PI / 2;
  const hv = v * Math.cos(el);
  const half = sg * formOf(s).beam / 2;
  const ox = s.x + Math.cos(s.heading) * half, oy = s.y + Math.sin(s.heading) * half;
  return {
    x: ox + (Math.sin(ang) * hv + Math.sin(s.heading) * s.speed) * t,
    y: oy + (-Math.cos(ang) * hv - Math.cos(s.heading) * s.speed) * t,
    t, range: hv * t,
  };
}
