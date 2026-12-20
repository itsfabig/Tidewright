// =====================================================================
// GRAFIK-QUALITÄTSSTUFEN für die 3D-Ansicht. Ändert nur die Darstellung,
// nie die Spiellogik.
//
//   niedrig  für ältere Handys: wenig Pixel, einfache Wellen, keine Details
//   mittel   für aktuelle Handys und Laptops
//   hoch     für PCs mit Grafikkarte: volle Auflösung, Schatten, alle Details
//   auto     wählt nach Gerät und passt die Auflösung an die Bildrate an
//
// Gemerkt wird die Wahl im Browser (localStorage). Mit ?grafik=niedrig
// (oder mittel, hoch) in der Adresse lässt sie sich auch erzwingen.
// =====================================================================

export const LEVELS = {
  niedrig: {
    label: 'Niedrig', maxDpr: 1, minDpr: 0.6, antialias: false, shadows: false,
    waves: 4, shore: false, sky: false, particles: 0.5, shipDetail: false,
    trees: 0.4, houses: 0.6, extras: false, wakeEvery: 0.15,
  },
  mittel: {
    label: 'Mittel', maxDpr: 1.5, minDpr: 0.75, antialias: true, shadows: false,
    waves: 6, shore: true, sky: true, particles: 0.8, shipDetail: true,
    trees: 0.75, houses: 1, extras: true, wakeEvery: 0.1,
  },
  hoch: {
    label: 'Hoch', maxDpr: 2, minDpr: 1, antialias: true, shadows: true,
    waves: 8, shore: true, sky: true, particles: 1, shipDetail: true,
    trees: 1, houses: 1, extras: true, wakeEvery: 0.1,
  },
};
export const ORDER = ['auto', 'niedrig', 'mittel', 'hoch'];
const KEY = 'tidewright.grafik';

/** Was das Gerät vermutlich schafft (nur eine Schätzung, die Bildrate korrigiert nach) */
export function guessLevel(nav = globalThis.navigator, media = globalThis.matchMedia) {
  const touch = media?.('(pointer: coarse)').matches ?? false;
  const mem = nav?.deviceMemory ?? 8;               // GB, nur Chrome/Android kennt das
  const cores = nav?.hardwareConcurrency ?? 4;
  if (touch) return mem <= 3 || cores <= 4 ? 'niedrig' : 'mittel';
  if (mem <= 4 || cores <= 2) return 'mittel';
  return 'hoch';
}

/** Gewählte Stufe: aus der Adresse, sonst gespeichert, sonst auto */
export function savedChoice() {
  const fromUrl = new URLSearchParams(globalThis.location?.search ?? '').get('grafik');
  if (fromUrl && ORDER.includes(fromUrl)) return fromUrl;
  try {
    const v = localStorage.getItem(KEY);
    if (ORDER.includes(v)) return v;
  } catch { /* privater Modus: dann eben auto */ }
  return 'auto';
}

export function saveChoice(choice) {
  try { localStorage.setItem(KEY, choice); } catch { /* egal */ }
}

/** Einstellungen zu einer Wahl ('auto' wird zur geschätzten Stufe) */
export function settingsFor(choice) {
  const level = choice === 'auto' ? guessLevel() : choice;
  return { choice, level, auto: choice === 'auto', ...LEVELS[level] };
}

/**
 * Passt die Auflösung an die Bildrate an (nur bei auto): Ruckelt es, wird
 * in Schritten weniger gerechnet, läuft es lange flüssig, wieder mehr.
 */
export function createFrameGovernor({ min, max, start }) {
  let dpr = start, sum = 0, n = 0, goodFor = 0;
  return {
    get dpr() { return dpr; },
    /** dt: Sekunden seit dem letzten Bild. Rückgabe: neue Auflösung oder null */
    sample(dt) {
      if (!(dt > 0) || dt > 0.5) return null;            // Tab im Hintergrund o. Ä.
      sum += dt; n++;
      if (sum < 2) return null;
      const fps = n / sum;
      sum = 0; n = 0;
      if (fps < 40 && dpr > min) { goodFor = 0; dpr = Math.max(min, +(dpr - 0.25).toFixed(2)); return dpr; }
      if (fps > 57) {
        goodFor += 2;
        if (goodFor >= 8 && dpr < max) { goodFor = 0; dpr = Math.min(max, +(dpr + 0.25).toFixed(2)); return dpr; }
      } else goodFor = 0;
      return null;
    },
  };
}

/**
 * Knopf in der Kopfzeile: wechselt Auto -> Niedrig -> Mittel -> Hoch.
 * Ohne 3D-Ansicht (2D-Renderer) bleibt er versteckt.
 */
export function setupQualityButton(btn, renderer) {
  if (!btn) return;
  if (!renderer.setQuality) { btn.hidden = true; return; }
  const show = () => {
    const q = renderer.quality;
    btn.textContent = `Grafik: ${q.auto ? `Auto (${q.label})` : q.label}`;
    btn.title = 'Grafikqualität wechseln. Auf dem Handy flüssiger mit „Niedrig“.';
  };
  btn.addEventListener('click', () => {
    const next = ORDER[(ORDER.indexOf(renderer.quality.choice) + 1) % ORDER.length];
    saveChoice(next);
    renderer.setQuality(next);
    show();
    btn.blur();
  });
  show();
}
