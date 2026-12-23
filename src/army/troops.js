// =====================================================================
// ARMEE: Regeln ohne Server und ohne DOM. Zahlen: src/config/truppen.js.
//
// Gespeichert wird die Armee als `troops` zusammen mit Werkstätten und
// Mannschaft (server/workshops.mjs):
//   { home, level, build: { to, start, until } | null, closedUntil,
//     recruits: { n, at }, queue: { tier, qty, done, start, each } | null,
//     camp: { 1: n, 2: n, 3: n }, aboard: { [Schiff]: { 1: n, ... } }, raid, news,
//     wrecks: [{ id, type, name, port, paid }] }
//   home    Heimathafen oder null, level 0 = noch keine Kaserne
//   queue   laufende Ausbildung: alle `each` ms wird einer fertig
//   raid    Landung auf einer kleinen Insel:
//           { islet, level, men, total, left, guarded, at, state, goods, gold, fell }
//           state 'kampf', danach warten 'sieg' oder 'niederlage' am Strand
//   wrecks  geenterte Schiffe im Hafen, noch nicht seetüchtig. paid: Das Herrichten ist bezahlt,
//           der Server macht gleich ein Schiff der Flotte daraus (server/troops.mjs)
// Zeiten sind Zeitpunkte in ms, deshalb läuft alles auch ohne den Spieler weiter.
// =====================================================================

import { TROOPS, BARRACKS, ARMY_RULES as R, MELEE, NESTS, BOARDING, PRIZE } from '../config/truppen.js';
import { SHIP_TYPES, SHIP_RULES } from '../config/schiffe.js';
import { GOODS } from '../config/wirtschaft.js';
import { islandById, isletById } from '../world/map.js';
import { materialQuote } from '../port/shipyard.js';

export const TIERS = Object.keys(TROOPS).map(Number);
const HOUR = 3600000;
const err = text => ({ error: text });

export const sizeOf = men => TIERS.reduce((a, t) => a + (men?.[t] ?? 0), 0);
export const strengthOf = men => TIERS.reduce((a, t) => a + (men?.[t] ?? 0) * TROOPS[t].strength, 0);
export const menText = men => TIERS.filter(t => men?.[t]).map(t => `${men[t]} ${TROOPS[t].name}`).join(', ');
const clean = men => Object.fromEntries(TIERS.filter(t => men[t] > 0).map(t => [t, men[t]]));
export const addMen = (a, b) => clean(Object.fromEntries(TIERS.map(t => [t, (a?.[t] ?? 0) + (b?.[t] ?? 0)])));

export const emptyTroops = () => ({ home: null, level: 0, build: null, closedUntil: 0, recruits: { n: 0, at: 0 }, queue: null, camp: {}, aboard: {}, raid: null, news: [], wrecks: [] });

/** Armee aus gespeicherten Daten, Unsinn wird verworfen */
export function restoreTroops(d) {
  const t = emptyTroops();
  if (!d || typeof d !== 'object') return t;
  const int = (v, lo, hi, or = 0) => (Number.isInteger(v) && v >= lo && v <= hi ? v : or);
  const time = v => (Number.isFinite(v) && v > 0 ? v : 0);
  const men = m => clean(Object.fromEntries(TIERS.map(k => [k, int(m?.[k], 0, 1000)])));
  if (islandById(d.home)) { t.home = d.home; t.level = int(d.level, 0, BARRACKS.length); }
  if (t.level && d.build && int(d.build.to, t.level + 1, BARRACKS.length) && time(d.build.until)) t.build = { to: d.build.to, start: time(d.build.start), until: d.build.until };
  t.closedUntil = time(d.closedUntil);
  t.recruits = { n: d.recruits?.n > 0 && d.recruits.n < 10000 ? d.recruits.n : 0, at: time(d.recruits?.at) };
  const q = d.queue;
  if (q && TROOPS[q.tier] && int(q.qty, 1, 1000) && time(q.start) && time(q.each)) t.queue = { tier: q.tier, qty: q.qty, done: int(q.done, 0, q.qty), start: q.start, each: q.each };
  t.camp = men(d.camp);
  for (const [ship, m] of Object.entries(d.aboard ?? {}).slice(0, 20)) if (sizeOf(men(m))) t.aboard[ship] = men(m);
  const r = d.raid;
  if (r && isletById(r.islet) && NESTS.levels[r.level] && ['kampf', 'sieg', 'niederlage'].includes(r.state)) {
    const num = (v, or) => (Number.isFinite(v) && v >= 0 ? v : or), total = num(r.total, 0) || NESTS.levels[r.level].minutes * 60;
    t.raid = { islet: r.islet, level: r.level, men: men(r.men), total, left: Math.min(total, num(r.left, total)), guarded: num(r.guarded, 0), at: time(r.at), state: r.state,
      goods: Object.fromEntries(Object.entries(r.goods ?? {}).filter(([i, n]) => Object.hasOwn(GOODS, i) && int(n, 1, 1000))), gold: int(r.gold, 0, 100000), fell: int(r.fell, 0, 1000) };
  }
  if (Array.isArray(d.wrecks)) {
    t.wrecks = d.wrecks.filter(w => w && typeof w.id === 'string' && Object.hasOwn(SHIP_TYPES, w.type ?? '') && islandById(w.port) && typeof w.name === 'string').slice(0, 20)
      .map(w => ({ id: w.id.slice(0, 64), type: w.type, name: w.name.slice(0, 60), port: w.port, paid: w.paid === true }));
  }
  if (Array.isArray(d.news)) t.news = d.news.filter(n => typeof n?.text === 'string').slice(-R.newsMax).map(n => ({ text: n.text.slice(0, 300), bad: n.bad === true }));
  return t;
}

export const armyLimit = t => (t.level ? BARRACKS[t.level - 1].army : 0);
/** Alle Truppen: Lager, Schiffe, an Land und noch in Ausbildung */
export const armySize = t => sizeOf(t.camp) + Object.values(t.aboard).reduce((a, m) => a + sizeOf(m), 0) + sizeOf(t.raid?.men) + (t.queue ? t.queue.qty - t.queue.done : 0);
export const roomAboard = type => R.aboard[type] ?? 0;
export const isClosed = (t, now) => t.closedUntil > now;

export const recruitCap = island => Math.floor(island.pop / R.recruits.perHead);
/** Rekruten je Stunde. island: { pop, food } mit food 0..1 */
export const recruitRate = island => island.pop / 1000 * R.recruits.perHour * (R.recruits.hungry + (1 - R.recruits.hungry) * Math.min(1, Math.max(0, island.food)));

/**
 * Alles nachholen, was bis `now` fertig wurde. island: { pop, food } des Heimathafens.
 * Rückgabe: Neuigkeiten [{ text }]
 */
export function settle(t, now, island, timeScale = 1) {
  const news = [];
  if (!t.home) return news;
  const hours = Math.max(0, now - t.recruits.at) / HOUR * timeScale;
  t.recruits = { n: Math.min(Math.max(t.recruits.n, recruitCap(island)), t.recruits.n + hours * recruitRate(island)), at: now };
  if (t.build && t.build.until <= now) {
    t.level = t.build.to; t.build = null;
    news.push({ text: `Deine Kaserne ist jetzt auf Stufe ${t.level}. Du kannst ${TROOPS[t.level].name} ausbilden.` });
  }
  const q = t.queue;
  if (q) {
    const done = Math.min(q.qty, Math.max(q.done, Math.floor((now - q.start) / q.each)));
    if (done > q.done) { t.camp = addMen(t.camp, { [q.tier]: done - q.done }); q.done = done; }
    if (done >= q.qty) { t.queue = null; news.push({ text: `${q.qty} ${TROOPS[q.tier].name} sind fertig ausgebildet und warten im Truppenlager.` }); }
  }
  return news;
}

const times = (goods, n) => Object.fromEntries(Object.entries(goods).map(([i, k]) => [i, Math.ceil(k * n - 1e-9)]));

/** Kosten der Ausbildung. have(item): eigene Ware im Hafenlager, row(item): Marktzeile im Heimathafen */
export function trainQuote(tier, qty, have, row) {
  const q = materialQuote(times(TROOPS[tier].goods, qty), have, row, R.markup), labour = TROOPS[tier].gold * qty;
  return { ...q, labour, gold: labour + q.market };
}
/** Kosten der nächsten Kasernenstufe, null, wenn es keine mehr gibt */
export function barracksQuote(level, have, row) {
  const b = BARRACKS[level];
  if (!b) return null;
  const q = materialQuote(b.goods, have, row, R.markup);
  return { ...q, labour: b.gold, gold: b.gold + q.market };
}

/** So viele lassen sich höchstens gerade ausbilden (ohne die Kosten) */
export const trainMax = t => Math.max(0, Math.min(t.level ? BARRACKS[t.level - 1].batch : 0, armyLimit(t) - armySize(t), Math.floor(t.recruits.n)));

/** Warum geht die Ausbildung nicht? Text oder null */
export function trainBlock(t, tier, now) {
  if (!t.level) return 'Du hast noch keine Kaserne.';
  if (isClosed(t, now)) return 'Die Kaserne zieht gerade um.';
  if (tier > t.level) return `${TROOPS[tier].name} gibt es erst mit Kaserne Stufe ${tier}.`;
  if (t.queue) return 'In der Kaserne läuft schon eine Ausbildung.';
  if (armySize(t) >= armyLimit(t)) return `Mehr als ${armyLimit(t)} Truppen fasst deine Kaserne nicht. Bau sie aus.`;
  if (t.recruits.n < 1) return 'Gerade meldet sich kein Rekrut. Es kommen laufend neue nach.';
  return null;
}

/** Ausbildung beginnen (Kosten bucht der Aufrufer) */
export function train(t, tier, qty, now, timeScale = 1) {
  const no = trainBlock(t, tier, now);
  if (no) return err(no);
  if (qty > trainMax(t)) return err(`Gerade kannst du höchstens ${trainMax(t)} ausbilden.`);
  t.recruits.n -= qty;
  t.queue = { tier, qty, done: 0, start: now, each: TROOPS[tier].seconds * 1000 / timeScale };
  return { until: now + t.queue.each * qty };
}

/** Kaserne bauen (Stufe 1, sofort) oder ausbauen. port: Insel für den Neubau */
export function raise(t, port, now, island, timeScale = 1) {
  if (t.build) return err('An der Kaserne wird schon gebaut.');
  if (isClosed(t, now)) return err('Die Kaserne zieht gerade um.');
  const b = BARRACKS[t.level];
  if (!b) return err('Höher geht es noch nicht.');
  if (!t.level) {
    Object.assign(t, { home: port, level: 1, recruits: { n: recruitCap(island), at: now } });
    return { built: true };
  }
  t.build = { to: t.level + 1, start: now, until: now + b.minutes * 60000 / timeScale };
  return { until: t.build.until };
}

/** Umzug in einen anderen Hafen. Die Truppen aus dem Lager kommen mit. */
export function move(t, port, now, timeScale = 1) {
  if (!t.level) return err('Du hast noch keine Kaserne.');
  if (t.home === port) return err('Hier ist schon dein Heimathafen.');
  if (isClosed(t, now)) return err('Die Kaserne zieht gerade um.');
  if (t.build || t.queue) return err('Warte, bis Ausbau und Ausbildung fertig sind.');
  Object.assign(t, { home: port, closedUntil: now + R.move.hours * HOUR / timeScale, recruits: { n: 0, at: now } });
  return { gold: R.move.gold, until: t.closedUntil };
}

/** Truppen zwischen Lager und Schiff verlegen. qty > 0: an Bord, qty < 0: ins Lager. Rückgabe: { n } */
export function load(t, ship, tier, qty) {
  const on = t.aboard[ship.id] ?? {};
  const n = qty > 0 ? Math.min(qty, t.camp[tier] ?? 0, roomAboard(ship.type) - sizeOf(on)) : Math.max(qty, -(on[tier] ?? 0));
  if (!n) return err(qty < 0 ? 'Davon ist niemand an Bord.' : t.camp[tier] ? 'Für mehr Truppen ist an Bord kein Platz.' : `${TROOPS[tier].name} hast du gerade keine im Lager.`);
  t.camp = addMen(t.camp, { [tier]: -n });
  t.aboard[ship.id] = addMen(on, { [tier]: n });
  if (!sizeOf(t.aboard[ship.id])) delete t.aboard[ship.id];
  return { n: Math.abs(n) };
}

// ------------------------------------------------------------ Kampf

/** Von jeder Stufe bleibt etwa der Anteil `share` übrig, zusammen genau gerundet. Zuerst fallen die einfachen Leute. */
export function thin(men, share) {
  let fall = sizeOf(men) - Math.round(sizeOf(men) * Math.min(1, Math.max(0, share)));
  const left = { ...men };
  const each = Math.ceil(fall / Math.max(1, TIERS.filter(t => men[t]).length) * 1.4);
  for (const cap of [each, Infinity]) for (const t of TIERS) {
    const k = Math.min(left[t] ?? 0, fall, cap);
    if (k > 0) { left[t] -= k; fall -= k; }
  }
  return clean(left);
}

/**
 * Kampf Mann gegen Mann: Kraft gegen Kraft, der Stärkere verliert umso weniger, je größer sein Vorsprung ist.
 * Rückgabe: { win, left, enemy } mit den Anteilen, die auf beiden Seiten übrig bleiben
 */
export function fight(attack, defend, random) {
  const a = attack * (1 - MELEE.luck + 2 * MELEE.luck * random());
  const rest = (winner, loser) => Math.sqrt(1 - Math.min(1, (loser / winner) ** 2));
  if (a > defend) return { win: true, left: rest(a, defend), enemy: 0 };
  return { win: false, left: MELEE.retreat, enemy: rest(defend, a || 1e-9) };
}

/** Aussicht für die Anzeige: 'gut', 'offen' oder 'schlecht' */
export function odds(attack, defend) {
  if (attack * (1 - MELEE.luck) > defend) return 'gut';
  return attack * (1 + MELEE.luck) > defend ? 'offen' : 'schlecht';
}

/** Kraft, mit der die Matrosen eines Schiffs sich wehren. troops: Truppen an Bord */
export function defenceOf(s, troops = null) {
  const k = s.kind === 'pirate' ? BOARDING.pirate[s.tier] ?? 1 : BOARDING[s.kind === 'trader' || s.kind === 'navy' ? s.kind : 'player'];
  return s.crew * BOARDING.crew * k + strengthOf(troops);
}

/** Truppenstufe, die man für dieses Schiff braucht */
export const levelFor = s => (s.kind === 'trader' ? 1 : BOARDING.level[s.hull] ?? 1);
/** Kraft beim Entern: Wer für dieses Schiff zu schlecht ausgebildet ist, zählt nur zum Teil */
export const boardingStrength = (men, s) => TIERS.reduce((a, t) => a + (men?.[t] ?? 0) * TROOPS[t].strength * (t < levelFor(s) ? BOARDING.green : 1), 0);

// ------------------------------------------------------------ Prisen

/** Material zum Herrichten einer Prise */
export const refitGoods = type => Object.fromEntries(Object.entries(SHIP_TYPES[type].material).map(([i, n]) => [i, Math.max(1, Math.round(n * PRIZE.refit))]));
/** Kosten zum Herrichten. have, row wie bei buildQuote (port/shipyard.js) */
export function refitQuote(type, have, row) {
  const q = materialQuote(refitGoods(type), have, row, SHIP_RULES.yardMarkup), labour = Math.round(SHIP_TYPES[type].labour * PRIZE.refit);
  return { ...q, labour, gold: labour + q.market };
}
/** Was das Zerlegen bringt */
export const scrapGoods = type => Object.fromEntries(Object.entries(SHIP_TYPES[type].material).map(([i, n]) => [i, Math.floor(n * PRIZE.scrap)]).filter(([, n]) => n));

// ------------------------------------------------------------ Landung

export function startRaid(t, { islet, level, goods, gold }, men, now, timeScale = 1) {
  const total = NESTS.levels[level].minutes * 60 / timeScale;
  t.raid = { islet, level, men: { ...men }, total, left: total, guarded: 0, at: now, state: 'kampf', goods, gold, fell: 0 };
  return t.raid;
}

/** Landung weiterrechnen. guarded: Ein eigenes Schiff sichert vor der Küste. Rückgabe: true, wenn sie gerade entschieden wurde */
export function advanceRaid(t, now, guarded, random) {
  const r = t.raid;
  if (r?.state !== 'kampf') return false;
  const G = NESTS.guard, dt = Math.max(0, now - r.at) / 1000 * (guarded ? G.pace : 1), step = Math.min(dt, r.left);
  r.at = now; r.left -= step;
  if (guarded) r.guarded += step;
  if (r.left > 0) return false;
  const cover = r.guarded / r.total, n = sizeOf(r.men);
  const f = fight(strengthOf(r.men) * (1 + G.power * cover), NESTS.levels[r.level].strength, random);
  r.men = thin(r.men, 1 - (1 - f.left) * (1 - G.spare * cover));
  r.fell = n - sizeOf(r.men);
  r.state = f.win ? 'sieg' : 'niederlage';
  if (!f.win) { r.goods = {}; r.gold = 0; }
  return true;
}
