// =====================================================================
// Renderer-Auswahl für Einzel- und Mehrspieler.
// Standard ist die 3D-Ansicht (Three.js, renderer3d.js). Mit ?2d in der
// Adresse oder wenn WebGL 2 bzw. Three.js nicht laden, läuft der
// 2D-Renderer. Beide haben dieselben Methoden (resize, onEvents, render,
// screenToWorld), die Spielschleife merkt keinen Unterschied.
// =====================================================================

import { createRenderer2D } from './renderer2d.js';

export async function createRenderer(canvas, opts) {
  const want2D = new URLSearchParams(location.search).has('2d') && !opts?.observer;
  if (!want2D && document.createElement('canvas').getContext('webgl2')) {
    try {
      const { createRenderer3D } = await import('./renderer3d.js');
      return createRenderer3D(canvas, opts);
    } catch (err) {
      console.warn('3D-Ansicht nicht verfügbar, nutze 2D:', err);
    }
  }
  return createRenderer2D(canvas, opts);
}
