// =====================================================================
// GRAFIK-QUALITÄTSSTUFEN für die 3D-Ansicht. Ändert nur die Darstellung,
// nie die Spiellogik.
//
//   niedrig  für ältere Handys: wenig Pixel, einfache Wellen, keine Details
//   mittel   für aktuelle Handys und Laptops
//   hoch     für PCs mit Grafikkarte: volle Auflösung, Schatten, Spiegelung, alle Details
//   auto     wählt nach Gerät und passt die Auflösung an die Bildrate an.
//            Reicht das nicht, geht es von selbst eine Stufe tiefer.
//
// terrain = Maschenweite des Geländes, waterGrid = Feinheit der Wellen,
// leaves/fronds = Blattbüschel je Baum und Wedel je Palme
// sight = so weit stehen dichter Wald und feines Gelände (near) und lichter Wald (mid)
//
// Gemerkt wird die Wahl im Browser (localStorage). Mit ?grafik=niedrig
// (oder mittel, hoch) in der Adresse lässt sie sich auch erzwingen.
// =====================================================================

export const LEVELS = {
  niedrig: {
    label: 'Niedrig', maxDpr: 1, minDpr: 0.6, antialias: false, shadows: false,
    shadowSize: 0, reflect: false, waterGrid: 40, terrain: 18, sight: { near: 700, mid: 2100 }, sky: false, particles: 0.5, shipDetail: false,
    trees: 0.35, leaves: 8, fronds: 6, treeShadows: false, houses: 0.8, extras: false, wakeEvery: 0.2,
  },
  mittel: {
    label: 'Mittel', maxDpr: 1.5, minDpr: 0.75, antialias: true, shadows: true,
    shadowSize: 1024, reflect: false, waterGrid: 90, terrain: 11, sight: { near: 850, mid: 2700 }, sky: true, particles: 0.8, shipDetail: true,
    trees: 0.65, leaves: 12, fronds: 7, treeShadows: false, houses: 1, extras: true, wakeEvery: 0.12,
  },
  hoch: {
    label: 'Hoch', maxDpr: 2, minDpr: 1, antialias: true, shadows: true,
    shadowSize: 2048, reflect: true, waterGrid: 150, terrain: 8, sight: { near: 850, mid: 3400 }, sky: true, particles: 1, shipDetail: true,
    trees: 1, leaves: 18, fronds: 9, treeShadows: true, houses: 1, extras: true, wakeEvery: 0.1,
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

/** Nächstniedrigere Stufe oder null */
export const lowerLevel = level => ({ hoch: 'mittel', mittel: 'niedrig' })[level] ?? null;

/** Einstellungen zu einer Wahl ('auto' wird zur geschätzten Stufe, autoLevel legt sie fest) */
export function settingsFor(choice, autoLevel = null) {
  const level = choice === 'auto' ? autoLevel ?? guessLevel() : choice;
  return { choice, level, auto: choice === 'auto', ...LEVELS[level] };
}

/**
 * Passt die Auflösung an die Bildrate an (nur bei auto): Ruckelt es, wird
 * in Schritten weniger gerechnet, läuft es lange flüssig, wieder mehr.
 */
export function createFrameGovernor({ min, max, start }) {
  let dpr = start, sum = 0, n = 0, goodFor = 0, badFor = 0;
  return {
    get dpr() { return dpr; },
    /** Seit 6 Sekunden unter 32 Bildern trotz kleinster Auflösung */
    get exhausted() { return badFor >= 6; },
    /** dt: Sekunden seit dem letzten Bild. Rückgabe: neue Auflösung oder null */
    sample(dt) {
      if (!(dt > 0) || dt > 0.5) return null;            // Tab im Hintergrund o. Ä.
      sum += dt; n++;
      if (sum < 2) return null;
      const fps = n / sum;
      sum = 0; n = 0;
      badFor = fps < 32 && dpr <= min ? badFor + 2 : 0;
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
  renderer.onQuality = show;                 // Automatik hat die Stufe gesenkt
  show();
}
