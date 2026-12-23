// =====================================================================
// GRAFIK-STIL der 3D-Ansicht: „klassisch“ (natürliches Wasser, weiches
// Licht) oder „comic“ (wie gemalt: kräftige Farben, klare Schatten,
// gezeichnete Wellen und Wolken). Unabhängig von der Grafikstufe
// (quality.js). Reine Auswahl ohne Three.js, gezeichnet wird in gfx/comic.js.
//
// Gemerkt wird die Wahl im Browser. Mit ?stil=comic (oder klassisch) in
// der Adresse lässt sie sich erzwingen.
// =====================================================================

export const LOOKS = { klassisch: 'Klassisch', comic: 'Comic' };
export const DEFAULT_LOOK = 'klassisch';
const KEY = 'tidewright.stil';
const known = v => typeof v === 'string' && Object.hasOwn(LOOKS, v);

/** Gewählter Stil: aus der Adresse, sonst gespeichert, sonst klassisch */
export function savedLook(search = globalThis.location?.search ?? '') {
  const fromUrl = new URLSearchParams(search).get('stil');
  if (known(fromUrl)) return fromUrl;
  try { const v = localStorage.getItem(KEY); if (known(v)) return v; } catch { /* privater Modus */ }
  return DEFAULT_LOOK;
}
export function saveLook(look) {
  try { localStorage.setItem(KEY, look); } catch { /* egal */ }
}
