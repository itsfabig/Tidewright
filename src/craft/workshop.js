// =====================================================================
// WERKSTATT: Regeln für die eigene Werkstatt eines Spielers.
//
// Reine Logik ohne DOM, Netzwerk oder Datenbank. Der Server entscheidet
// damit, was erlaubt ist, und speichert das Ergebnis. Der Browser rechnet
// damit nur Vorschauen (Dauer, Kosten). Zahlen: src/config/wirtschaft.js.
//
// Eine Werkstatt ist ein einfaches Objekt:
//   { port, levels: { werkbank, lager, handwerk }, upgrade, jobs, store, nextJob }
//   upgrade: null oder { branch, to, until }        (Ausbau läuft bis `until`)
//   jobs:    [{ id, item, batches, qty, started, until }]
//   store:   { ware: Menge }                        (Werkstattlager, fertige Ware)
// Zeiten sind Millisekunden (Date.now() des Servers).
//
// Ablauf eines Auftrags: Eingänge werden beim Start aus Hafenlager und
// Laderaum genommen, nach Ablauf des Timers liegt der Ausgang im
// Werkstattlager. Der Platz dafür wird schon beim Start reserviert.
// =====================================================================

import { GOODS, RECIPES, WORKSHOP } from '../config/wirtschaft.js';

export { RECIPES, WORKSHOP };
export const BRANCHES = Object.keys(WORKSHOP.branches);

const sum = obj => Object.values(obj).reduce((a, n) => a + n, 0);
const err = text => ({ error: text });

/** Neue Werkstatt in einem Hafen (alle Zweige auf Stufe 1) */
export function createWorkshop(port) {
  return { port, levels: Object.fromEntries(BRANCHES.map(b => [b, 1])), upgrade: null, jobs: [], store: {}, nextJob: 1 };
}

/** Werkstatt aus gespeicherten Daten, Unsinn wird verworfen */
export function restoreWorkshop(data) {
  if (!data || typeof data !== 'object' || typeof data.port !== 'string') return null;
  const ws = createWorkshop(data.port);
  for (const b of BRANCHES) {
    const lv = data.levels?.[b];
    if (Number.isInteger(lv)) ws.levels[b] = Math.min(WORKSHOP.branches[b].levels.length, Math.max(1, lv));
  }
  const u = data.upgrade;
  if (u && BRANCHES.includes(u.branch) && Number.isFinite(u.until)) ws.upgrade = { branch: u.branch, to: ws.levels[u.branch] + 1, until: u.until };
  ws.jobs = (Array.isArray(data.jobs) ? data.jobs : [])
    .filter(j => RECIPES[j?.item] && Number.isInteger(j.qty) && j.qty > 0 && Number.isFinite(j.until))
    .map(j => ({ id: j.id | 0, item: j.item, batches: j.batches | 0, qty: j.qty, started: Number(j.started) || 0, until: j.until }));
  for (const [item, n] of Object.entries(data.store ?? {})) if (GOODS[item] && Number.isInteger(n) && n > 0) ws.store[item] = n;
  ws.nextJob = Math.max(Number(data.nextJob) | 0, 1, ...ws.jobs.map(j => j.id + 1));
  return ws;
}

/** Was die Werkstatt auf ihren aktuellen Stufen kann */
export function effects(ws) {
  const lv = b => WORKSHOP.branches[b].levels[ws.levels[b] - 1];
  return { slots: lv('werkbank').slots, speed: lv('werkbank').speed, capacity: lv('lager').capacity, tier: lv('handwerk').tier };
}

/** Belegter Platz im Werkstattlager: fertige Ware plus das, was gerade entsteht */
export const storeUsed = ws => sum(ws.store) + ws.jobs.reduce((a, j) => a + j.qty, 0);

/**
 * Abgelaufene Timer verbuchen: fertige Aufträge ins Werkstattlager,
 * fertiger Ausbau hebt die Stufe. Verändert ws. Rückgabe: was fertig wurde.
 */
export function settle(ws, now) {
  const done = { jobs: [], upgrade: null };
  ws.jobs = ws.jobs.filter(j => {
    if (j.until > now) return true;
    ws.store[j.item] = (ws.store[j.item] || 0) + j.qty;
    done.jobs.push(j);
    return false;
  });
  if (ws.upgrade && ws.upgrade.until <= now) {
    ws.levels[ws.upgrade.branch] = ws.upgrade.to;
    done.upgrade = ws.upgrade;
    ws.upgrade = null;
  }
  return done;
}

/** Dauer eines Auftrags in Millisekunden. timeScale: Zeitraffer (2 = doppelt so schnell) */
export function craftDuration(ws, item, batches, timeScale = 1) {
  return Math.round(RECIPES[item].seconds * batches * effects(ws).speed * 1000 / timeScale);
}

/** Eingänge für `batches` Durchgänge */
export const craftInputs = (item, batches) =>
  Object.fromEntries(Object.entries(RECIPES[item].in).map(([i, n]) => [i, n * batches]));

/**
 * Auftrag planen. have(item): wie viel der Spieler hier hat (Hafenlager + Laderaum).
 * Rückgabe: { take, job } oder { error }
 */
export function planCraft(ws, item, batches, now, have, timeScale = 1) {
  const r = RECIPES[item];
  if (!r) return err('Dafür gibt es kein Rezept.');
  if (!Number.isInteger(batches) || batches < 1 || batches > WORKSHOP.maxBatches) return err(`Bitte 1 bis ${WORKSHOP.maxBatches} Durchgänge.`);
  const fx = effects(ws);
  if (r.tier > fx.tier) return err(`${GOODS[item].name} braucht Handwerke Stufe ${r.tier}.`);
  if (ws.jobs.length >= fx.slots) return err(fx.slots === 1 ? 'Die Werkbank ist belegt.' : `Alle ${fx.slots} Werkbänke sind belegt.`);
  const qty = r.out * batches;
  const free = fx.capacity - storeUsed(ws);
  if (qty > free) return err(`Im Werkstattlager ist nur noch Platz für ${Math.max(0, free)} Stück.`);
  const take = craftInputs(item, batches);
  for (const [i, n] of Object.entries(take)) {
    if (have(i) < n) return err(`Dafür fehlen ${n - have(i)} ${GOODS[i].name}.`);
  }
  const job = { id: ws.nextJob, item, batches, qty, started: now, until: now + craftDuration(ws, item, batches, timeScale) };
  return { take, job };
}

/** Auftrag übernehmen (nach planCraft, wenn die Eingänge abgebucht sind) */
export function startJob(ws, job) {
  ws.jobs.push(job);
  ws.nextJob = job.id + 1;
}

/** Nächste Stufe eines Zweigs oder null, wenn ausgebaut */
export function nextLevel(ws, branch) {
  const b = WORKSHOP.branches[branch];
  return b?.levels[ws.levels[branch]] ?? null;
}

/**
 * Ausbau planen. Rückgabe: { gold, items, upgrade } oder { error }
 * have(item) wie bei planCraft, gold: Gold des Spielers.
 */
export function planUpgrade(ws, branch, now, have, gold, timeScale = 1) {
  if (!WORKSHOP.branches[branch]) return err('Diesen Ausbau gibt es nicht.');
  if (ws.upgrade) return err(`Es wird schon gebaut: ${WORKSHOP.branches[ws.upgrade.branch].name}.`);
  const lv = nextLevel(ws, branch);
  if (!lv) return err(`${WORKSHOP.branches[branch].name} sind voll ausgebaut.`);
  if (gold < lv.gold) return err(`Der Ausbau kostet ${lv.gold} Gold, du hast nur ${gold}.`);
  for (const [i, n] of Object.entries(lv.items ?? {})) {
    if (have(i) < n) return err(`Für den Ausbau fehlen ${n - have(i)} ${GOODS[i].name}.`);
  }
  const upgrade = { branch, to: ws.levels[branch] + 1, until: now + Math.round(lv.minutes * 60000 / timeScale) };
  return { gold: lv.gold, items: { ...(lv.items ?? {}) }, upgrade };
}

/** Ware aus dem Werkstattlager nehmen. Rückgabe: Menge oder { error } */
export function planCollect(ws, item, qty) {
  const have = ws.store[item] ?? 0;
  if (!have) return err('Davon liegt nichts im Werkstattlager.');
  return Math.min(have, Number.isInteger(qty) && qty > 0 ? qty : have);
}

/** Ware aus dem Werkstattlager entfernen */
export function takeFromStore(ws, item, qty) {
  ws.store[item] -= qty;
  if (ws.store[item] <= 0) delete ws.store[item];
}

/**
 * Eine Menge auf Hafenlager und Laderaum aufteilen: erst das Hafenlager,
 * der Rest aus dem Laderaum. count(item, 'store' | 'hold').
 * Rückgabe: { store: {...}, hold: {...} }
 */
export function splitTake(items, count) {
  const out = { store: {}, hold: {} };
  for (const [i, n] of Object.entries(items)) {
    const s = Math.min(n, count(i, 'store'));
    if (s > 0) out.store[i] = s;
    if (n - s > 0) out.hold[i] = n - s;
  }
  return out;
}

/** Wert der Eingänge und des Ausgangs zum Grundpreis (Vorschau im Browser) */
export function recipeMargin(item) {
  const r = RECIPES[item];
  const cost = Object.entries(r.in).reduce((a, [i, n]) => a + GOODS[i].base * n, 0);
  return { cost, value: GOODS[item].base * r.out };
}
