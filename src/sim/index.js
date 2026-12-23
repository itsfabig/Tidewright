// =====================================================================
// Öffentliche Schnittstelle der Spiellogik.
//
//   import * as Sim from './sim/index.js';
//   const state = Sim.createState(seed);
//   const events = Sim.step(state, { player: cmd, enemy: Sim.think(state, 'enemy', 'player', dt) }, dt);
//
// Alles in diesem Ordner ist frei von DOM, Canvas und Fenster und läuft
// unverändert im Browser und in Node.js. test/sim.test.js prüft das.
// =====================================================================

export { CONFIG, POLAR } from './config.js';
export { clamp, wrap, wrapPos, bearing, getShip, DEG, TAU } from './util.js';
export { createState, step, STATE_VERSION } from './sim.js';
export { createShip, hullDims, formOf, handlingOf, updateAggregates, applyLoadout, shipCondition, polar, pointOfSail, sailsFull, crewFactor, rigFactor, toLocal, insideHull, checkDefeat } from './ship.js';
export { rangeFor, elevationFor, ammoSpeed, predictImpact } from './ballistics.js';
export { think } from './ai.js';
