// =====================================================================
// Zufall und Rauschen für die Grafik. Ohne Three.js, damit auch die Tests
// ohne Browser damit rechnen können.
// =====================================================================

export const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;

/** Zufall mit Startwert: gleiche Zahl, gleiche Welt */
export function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hash = str => [...str].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

// ---- Rauschen ---------------------------------------------------------
const LAT = (() => { const r = seeded(4711), a = new Float32Array(65536); for (let i = 0; i < a.length; i++) a[i] = r(); return a; })();
/** Weiches Rauschen 0..1. period (Zweierpotenz bis 256): danach wiederholt es sich nahtlos */
export function noise(x, y, period = 256) {
  const xi = Math.floor(x), yi = Math.floor(y), m = period - 1;
  let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const x0 = xi & m, x1 = (xi + 1) & m, y0 = (yi & m) << 8, y1 = ((yi + 1) & m) << 8;
  const a = LAT[y0 + x0], b = LAT[y0 + x1], c = LAT[y1 + x0], d = LAT[y1 + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
/** Mehrere Lagen Rauschen, 0..1 */
export function fbm(x, y, oct = 4, period = 256) {
  let v = 0, a = 0.5, sum = 0;
  for (let i = 0; i < oct; i++) {
    v += a * noise(x + i * 17, y + i * 31, period); sum += a;
    x *= 2; y *= 2; a *= 0.5; period = Math.min(256, period * 2);
  }
  return v / sum;
}
