// =====================================================================
// SCHIFFSFORMEN: Was die Klassen fürs Auge unterscheidet, zusätzlich zu den
// Maßen aus sim/config.js (Länge, Breite, Höhen, Masten). Reine Zahlen ohne
// Three.js, die 3D- und die 2D-Ansicht nutzen dieselben.
// =====================================================================

import { hullDims } from '../../sim/ship.js';
import { CONFIG } from '../../sim/config.js';

/**
 * fore, aft   Höhe von Back und Achterdeck über der Bordwand
 * entry, full Bug: Anteil der Länge bis zur vollen Breite und wie bauchig (klein = bauchig)
 * taper       so viel schmaler wird das Heck
 * sprit       Steigung des Bugspriets
 * people      Leute an Deck
 * rigs        je Mast: h = Höhe (Anteil an der höchsten Mastspitze), w = Breite der Rahen (Anteil an der Schiffsbreite),
 *             gaff = Gaffelsegel dahinter { boom, peak: Länge von Baum und Gaffel, foot, throat, top: Höhen (Anteil am Mast) },
 *             pole = Pfahlmast von Schaluppe und Schoner: nur ein Rahsegel ganz oben, keine Mars
 */
const LOOK = {
  schaluppe: { fore: 0, aft: 0.8, entry: 0.52, full: 0.85, taper: 0.36, sprit: 3.6, people: 8,
    rigs: [{ h: 1, w: 1.5, pole: true, gaff: { boom: 27, peak: 17, foot: 0.13, throat: 0.6, top: 0.8 } }] },
  schoner: { fore: 0, aft: 0.7, entry: 0.56, full: 0.9, taper: 0.34, sprit: 3.2, people: 8,
    rigs: [{ h: 0.9, w: 1.25, pole: true, gaff: { boom: 12.6, peak: 11.5, foot: 0.13, throat: 0.6, top: 0.76 } },
      { h: 1, w: 1.3, pole: true, gaff: { boom: 22, peak: 14.5, foot: 0.13, throat: 0.6, top: 0.8 } }] },
  brigg: { fore: 0.7, aft: 1.5, entry: 0.3, full: 0.5, taper: 0.16, sprit: 5.4, people: 13,
    rigs: [{ h: 0.93, w: 1.6 }, { h: 1, w: 1.66, gaff: { boom: 18, peak: 12.5, foot: 0.17, throat: 0.4, top: 0.52 } }] },
  fleute: { fore: 1.1, aft: 2.4, entry: 0.2, full: 0.42, taper: 0.42, sprit: 7, people: 8,
    rigs: [{ h: 0.88, w: 1.3 }, { h: 1, w: 1.45 }, { h: 0.74, w: 0.9, gaff: { boom: 11.5, peak: 9, foot: 0.24, throat: 0.46, top: 0.58 } }] },
  korvette: { fore: 0.2, aft: 0.8, entry: 0.46, full: 0.74, taper: 0.26, sprit: 4.6, people: 14,
    rigs: [{ h: 0.92, w: 1.75 }, { h: 1, w: 1.95 }, { h: 0.8, w: 1.35, gaff: { boom: 14, peak: 11, foot: 0.17, throat: 0.4, top: 0.5 } }] },
  fregatte: { fore: 0.9, aft: 2.6, entry: 0.38, full: 0.62, taper: 0.26, sprit: 6.2, people: 16,
    rigs: [{ h: 0.9, w: 1.62 }, { h: 1, w: 1.86 }, { h: 0.82, w: 1.3, gaff: { boom: 13.2, peak: 10.5, foot: 0.21, throat: 0.42, top: 0.52 } }] },
  schwer: { fore: 1.5, aft: 3.5, entry: 0.34, full: 0.54, taper: 0.2, sprit: 6.8, people: 22,
    rigs: [{ h: 0.92, w: 1.72 }, { h: 1, w: 1.98 }, { h: 0.84, w: 1.4, gaff: { boom: 13.2, peak: 10.5, foot: 0.21, throat: 0.42, top: 0.52 } }] },
};

/** Alle Maße eines Modells, noch ohne den Maßstab der Klasse. guns: Kanonen je Seite, falls sie von der Klasse abweichen */
export function modelDims(hull = 'fregatte', guns = null) {
  const id = LOOK[hull] ? hull : 'fregatte', d = hullDims(id), look = LOOK[id];
  return {
    ...look, hull: id, L: d.length, B: d.beam, top: d.hullTop, rig: d.rigTop, guns: guns ?? d.guns,
    // Höhere Rümpfe tragen die Pforten höher, damit unter dem Farbband Holz bleibt
    gunH: CONFIG.ship.gunHeight + 0.35 + Math.max(0, d.hullTop - CONFIG.ship.hullTop) * 0.7,
    masts: d.masts.map((m, i) => ({ pos: m.pos, ...look.rigs[i] })),
  };
}
