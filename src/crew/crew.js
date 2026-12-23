// =====================================================================
// MANNSCHAFT: Regeln für die festen Angestellten eines Spielers.
//
// Reine Logik ohne DOM, Netzwerk oder Datenbank. Der Server entscheidet
// damit, wer arbeitet und was er kostet, der Browser zeigt es an. Zahlen:
// src/config/mannschaft.js.
//
// Die Mannschaft liegt neben den Werkstätten im selben gespeicherten
// Objekt (src/craft/workshop.js: { v, nextId, shops, crew }):
//   nextId, slots   freigeschaltete Plätze
//   trips           eigene Fahrten in einen anderen Hafen (für die Freischaltung)
//   cash            Mannschaftskasse: Löhne und Ausgaben der Kapitäne, Erlöse der Handelskapitäne
//   self            Werkstatt, in der der Spieler lieber selbst arbeitet, oder null
//   intro           Umstieg bestehender Spieler: { managed, idle }, bis er es gelesen hat
//   news            [{ text, bad }]
//   list            Angestellte:
//     id, name, look
//     role          Schlüssel aus ROLES
//     xp            Dienstsekunden je Aufgabe { verwalter: 3600 }
//     perks         gewählte Perks { verwalter3: 'a' }
//     shop          Werkstatt-ID (Verwalter) oder null
//     ship          Schiff (Kapitäne, siehe shipFor) oder null
//     route         Handelsroute { a, b, out, back }: Ware von a nach b und zurück (null = leer)
//     on            Kapitän fährt (true) oder wartet im Hafen
//     due           aufgelaufener Lohn in Gold
//     earned        Handelskapitän: Gewinn seit der Einstellung
//     readyAt       bis dahin arbeitet er sich ein (Uhrzeit in ms)
//     hurtUntil     bis dahin ist er verletzt
// =====================================================================

import { CREW_RULES, ROLES, FLEET_RULES, MATE_RULES } from '../config/mannschaft.js';
import { CAPTAIN_NAMES } from '../config/kapitaene.js';
import { SHIP_TYPES, freeCover } from '../config/schiffe.js';
import { buyTotal, sellTotal } from '../port/rules.js';
import { GOODS, ISLANDS } from '../config/wirtschaft.js';
import { MAP } from '../world/map.js';
import { seaMiles } from '../world/nav.js';

export { CREW_RULES, ROLES, FLEET_RULES };
const R = CREW_RULES;
const HOUR = 3600;
export const MAX_LEVEL = R.levelHours.length;
export const PERK_LEVELS = [3, 5];

const num = (n, lo, hi, def = 0) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def);
const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);
const err = text => ({ error: text });

export const emptyCrew = () => ({ nextId: 1, slots: 0, trips: 0, cash: 0, self: null, intro: null, news: [], list: [] });

/** Neuer Angestellter. seed: ganze Zahl, daraus ergeben sich Name und Aussehen */
export function addMember(crew, role, seed = 0) {
  const id = crew.nextId++;
  const free = CAPTAIN_NAMES.filter(n => !crew.list.some(e => e.name === n));
  const look = Math.abs(Math.floor(seed) * 31 + id * 7919) % 1000000;
  const e = { id, name: free[look % free.length], look, role, xp: {}, perks: {}, shop: null, ship: null, route: null, on: false, due: 0, earned: 0, readyAt: 0, hurtUntil: 0 };
  crew.list.push(e);
  return e;
}

// ------------------------------------------------------------ Können

/** Stufe 1 bis 5 in seiner Aufgabe */
export const levelOf = (e, role = e.role) => R.levelHours.filter(h => (e.xp[role] ?? 0) >= h * HOUR - 1e-6).length;
/** Fortschritt zur nächsten Stufe: { have, need } in Dienststunden, null auf der höchsten */
export function progress(e) {
  const l = levelOf(e);
  if (l >= MAX_LEVEL) return null;
  return { have: (e.xp[e.role] ?? 0) / HOUR - R.levelHours[l - 1], need: R.levelHours[l] - R.levelHours[l - 1] };
}
/** Perks, die noch zu wählen sind: [3] */
export const openPerks = e => PERK_LEVELS.filter(k => levelOf(e) >= k && !e.perks[e.role + k]);

/** Wirkung aller Stufen und Perks zusammen, z. B. { speed: 0.12, buy: 0.02 } */
export function boost(e) {
  const def = ROLES[e.role], l = levelOf(e), out = {};
  const add = (o, n = 1) => { for (const [k, v] of Object.entries(o)) if (k !== 'name') out[k] = v === true ? true : (out[k] ?? 0) + v * n; };
  add(def.each, l - 1);
  for (const k of PERK_LEVELS) if (l >= k && has(def.perks[k], e.perks[e.role + k])) add(def.perks[k][e.perks[e.role + k]]);
  return out;
}

/** Lohn pro Stunde Arbeit. Größere Schiffe kosten mehr Heuer. */
export function wage(e, level = levelOf(e)) {
  const base = ROLES[e.role].wage[level - 1];
  return e.ship ? Math.round(base * (FLEET_RULES.hullBase + SHIP_TYPES[e.ship.type].crewMax / FLEET_RULES.hullCrew)) : base;
}

/** Gearbeitete Sekunden verbuchen: Lohn läuft auf, das Können wächst */
export function work(e, seconds) {
  e.due += wage(e) * seconds / HOUR;
  learn(e, seconds * ROLES[e.role].learn);
}
/** Rückgabe: true, wenn er dabei aufgestiegen ist */
export function learn(e, seconds) {
  const before = levelOf(e);
  e.xp[e.role] = (e.xp[e.role] ?? 0) + seconds;
  return levelOf(e) > before;
}

/** Aufgelaufenen Lohn aus `cash` zahlen, in ganzem Gold und höchstens, was da ist. Rückgabe: gezahltes Gold */
export function payWage(e, cash) {
  const gold = Math.max(0, Math.min(Math.floor(e.due + 1e-9), cash));
  e.due -= gold;
  return gold;
}

/** Warum er gerade nicht arbeiten kann: 'verletzt', 'einarbeitung' oder null */
export const absence = (e, now) => (e.hurtUntil > now ? 'verletzt' : e.readyAt > now ? 'einarbeitung' : null);

/** Werte des Steuermanns für den Autopiloten, null ohne Steuermann oder ohne Geld für ihn */
export function mateOf(crew, now) {
  const e = crew.list.find(m => m.role === 'steuermann' && !absence(m, now));
  if (!e || (crew.cash < 1 && e.due >= 1)) return null;
  const b = boost(e);
  return { name: e.name, skill: Math.min(1, MATE_RULES.skill + (b.skill ?? 0)), sight: MATE_RULES.sight + (b.sight ?? 0), speed: b.speed ?? 0, avoid: !!b.avoid };
}

// ------------------------------------------------------------ Wer arbeitet in welcher Werkstatt?

export const managerOf = (crew, shopId, now) => crew.list.find(e => e.role === 'verwalter' && e.shop === shopId && !absence(e, now)) ?? null;

/** Städte, in denen ein Verwalter den Spieler vertritt: [{ port, name }]. Dort handelt er auch aus der Ferne. */
export function townsOf(all, now) {
  const out = [];
  for (const s of all.shops) {
    const m = managerOf(all.crew, s.id, now);
    if (m && !out.some(t => t.port === s.port)) out.push({ port: s.port, name: m.name });
  }
  return out;
}

/**
 * Jede Werkstatt bekommt shop.staff: { by: 'manager', id, boost }, { by: 'self' } oder
 * { by: null }. port: Hafen, in dem der Spieler gerade ist (online und nicht auf See),
 * sonst null. Selbst arbeiten kann er nur in einer Werkstatt zur gleichen Zeit.
 */
export function staffShops(all, port, now) {
  const free = [];
  for (const s of all.shops) {
    const m = managerOf(all.crew, s.id, now);
    s.staff = m ? { by: 'manager', id: m.id, boost: boost(m) } : { by: null };
    if (!m && port && s.port === port) free.push(s);
  }
  const own = free.find(s => s.id === all.crew.self) ?? free.find(s => s.recipe) ?? free[0];
  if (own) own.staff = { by: 'self' };
}

// ------------------------------------------------------------ Aktionen (reine Planung)

/** Was der nächste Platz kostet und ob er zu haben ist: { slot, gold, trips, level, missing: [text] } oder null, wenn alle offen sind */
export function nextSlot(crew) {
  const s = R.slots[crew.slots];
  if (!s) return null;
  const missing = [];
  if (crew.trips < s.trips) missing.push(`${crew.trips} von ${s.trips} eigenen Fahrten`);
  if (s.level && !crew.list.some(e => levelOf(e) >= s.level)) missing.push(`noch keiner deiner Leute ist Stufe ${s.level}`);
  return { slot: crew.slots + 1, ...s, missing };
}

/** Einstellen. Rückgabe: { gold, member } oder { error } */
export function hire(crew, role, gold, seed) {
  if (!has(ROLES, role)) return err('Diese Aufgabe gibt es nicht.');
  let cost = R.rehire;
  if (crew.list.length >= crew.slots) {
    const s = nextSlot(crew);
    if (!s) return err(`Mehr als ${R.slots.length} Angestellte kannst du nicht haben.`);
    if (s.missing.length) return err(`Platz ${s.slot} ist noch nicht frei: ${s.missing.join(', ')}.`);
    cost = s.gold;
  }
  if (gold < cost) return err(`Das Handgeld beträgt ${cost} Gold, du hast nur ${gold}.`);
  if (crew.list.length >= crew.slots) crew.slots++;
  return { gold: cost, member: addMember(crew, role, seed) };
}

/** Andere Aufgabe: Er arbeitet sich ein, sein Können in der alten Aufgabe behält er */
export function changeRole(e, role, now, timeScale = 1) {
  if (!has(ROLES, role)) return err('Diese Aufgabe gibt es nicht.');
  if (role === e.role) return err(`${e.name} ist schon ${ROLES[role].name}.`);
  if (e.ship) return err(`${e.name} muss zuerst das Schiff abgeben.`);
  Object.assign(e, { role, shop: null, route: null, on: false, due: 0, readyAt: now + Math.round(R.trainHours * HOUR * 1000 / timeScale) });
  return {};
}

export function choosePerk(e, level, pick) {
  const perk = ROLES[e.role].perks[level]?.[pick];
  if (!perk) return err('Diesen Perk gibt es nicht.');
  if (levelOf(e) < level) return err(`${e.name} braucht dafür Stufe ${level}.`);
  if (e.perks[e.role + level]) return err('Dieser Perk ist schon gewählt.');
  e.perks[e.role + level] = pick;
  return { perk };
}

/** Handelsroute prüfen: zwei verschiedene Häfen, mindestens eine Ware */
export function checkRoute(raw, isCargo) {
  if (!has(ISLANDS, raw?.a) || !has(ISLANDS, raw?.b)) return err('Diesen Hafen gibt es nicht.');
  if (raw.a === raw.b) return err('Eine Route braucht zwei verschiedene Häfen.');
  const good = i => (i == null ? null : has(GOODS, i) && isCargo(i) ? i : undefined);
  const out = good(raw.out), back = good(raw.back);
  if (out === undefined || back === undefined) return err('Diese Ware kommt nicht in den Laderaum.');
  if (!out && !back) return err('Wähle mindestens eine Ware für die Route.');
  return { route: { a: raw.a, b: raw.b, out, back } };
}

const QTY_STEPS = [0.1, 0.2, 0.35, 0.5, 0.75, 1];

/**
 * Beste Menge einer Ware für eine Fahrt: { qty, cost, gain } oder { why }.
 * from, to: Marktlage in beiden Häfen { base, stock, target }. Große Mengen drücken
 * beim Kauf und Verkauf den Preis, oft lohnt sich nur ein Teil.
 */
export function bestLoad(from, to, cap, cash = Infinity, haggle = 0) {
  const most = Math.min(cap, Math.floor(from.stock - from.target * FLEET_RULES.spare));
  if (most < FLEET_RULES.minQty) return { why: 'markt' };
  let best = null, tried = false;
  for (const f of QTY_STEPS) {
    const qty = Math.max(FLEET_RULES.minQty, Math.round(most * f));
    if (qty > most) continue;
    const cost = Math.ceil(buyTotal(from, qty) * (1 - haggle));
    if (cost > cash) continue;
    tried = true;
    const gain = Math.floor(sellTotal(to, qty) * (1 + haggle)) - cost;
    if (gain > (best?.gain ?? 0)) best = { qty, cost, gain };
  }
  return best ?? { why: tried ? 'preis' : 'kasse' };
}

/**
 * Lohnendste Route zu den Preisen von jetzt, gemessen am Gewinn je Strecke: { a, b, out, back, gain }.
 * row(port, item): Marktlage { base, stock, target }, items: Waren für den Laderaum
 * Lohnt sich gerade gar nichts, kommt die Route, der am wenigsten fehlt, mit gain 0.
 * others: Routen anderer Kapitäne. Dieselbe Ware in denselben Hafen drückt nur den Preis.
 * ids: Häfen, deren Preise bekannt sind. Bei weniger als zwei ist das Ergebnis null.
 */
export function bestRoute(row, items, cap, haggle = 0, others = [], ids = Object.keys(ISLANDS)) {
  if (ids.length < 2) return null;
  const taken = (to, item) => others.some(r => (r.b === to && r.out === item) || (r.a === to && r.back === item));
  const top = (from, to) => items.map(item => ({ item, gain: taken(to, item) ? 0 : bestLoad(row(from, item), row(to, item), cap, Infinity, haggle).gain ?? 0 })).sort((x, y) => y.gain - x.gain)[0];
  let best = null, score = -1;
  for (const a of ids) for (const b of ids) {
    if (a >= b) continue;
    const out = top(a, b), back = top(b, a), gain = out.gain + back.gain;
    const s = gain / (900 + seaMiles(MAP, a, b));     // 900: so weit käme er, während er im Hafen lädt
    if (s > score) { score = s; best = { a, b, out: out.gain > 0 ? out.item : null, back: back.gain > 0 ? back.item : null, gain }; }
  }
  if (best.gain > 0 || haggle > 0.3) return best;
  return { ...bestRoute(row, items, cap, haggle + 0.08, others, ids), gain: 0 };
}

/** Warum ein Kapitän im Hafen wartet */
export const WHY = {
  preis: 'wartet, weil sich die Fahrt zu den Preisen von jetzt nicht lohnt',
  markt: 'wartet, weil es von der Ware gerade zu wenig gibt',
  kasse: 'wartet, weil in der Mannschaftskasse zu wenig Gold ist',
  proviant: 'wartet, weil es hier keinen Proviant gibt',
  reparatur: 'flickt das Schiff und heuert Leute an',
  lohn: 'will zuerst den ausstehenden Lohn',
};

// ------------------------------------------------------------ Schiff eines Kapitäns

export const AMMO = ['rundkugel', 'kettenkugel', 'kartaetsche'];

/**
 * Schiff aus dem Profil an einen Kapitän übergeben. Solange er es führt, steht sein Zustand
 * nur hier: port (Hafen oder letzter Hafen), cond, ammo, food (Proviant), at 'port' | 'sea',
 * to (Ziel, auch nach einer Flucht), stores (Proviant für diese Fahrt), cargo, cost (Einkauf der Ladung), timer (Sekunden im Hafen),
 * care (Sekunden bis zum nächsten Flicken), why (warum er nicht fährt), lost (gesunken, noch nicht gebucht).
 */
export function shipFor(s, items) {
  const aboard = t => items.filter(i => i.ship === s.id && i.type === t).reduce((a, i) => a + i.quantity, 0);
  return {
    id: s.id, type: s.type, name: s.name, insured: !!s.insured || freeCover(s), port: s.port, cond: { hull: s.hull, rig: s.rig, crew: s.crew },
    ammo: Object.fromEntries(AMMO.map(t => [t, aboard(t)])), food: aboard('proviant'),
    at: 'port', to: null, stores: 0, cargo: {}, cost: 0, timer: 0, care: 0, why: null, lost: false,
  };
}

/** Aufschlag auf seine Preise: unter 0 handelt er schlechter als der Spieler selbst */
export const haggleOf = e => FLEET_RULES.haggle + (boost(e).haggle ?? 0);

/** Laderaum samt Perk */
export const capOf = e => Math.floor(SHIP_TYPES[e.ship.type].cargoCapacity * (1 + (e.role === 'haendler' ? boost(e).cap ?? 0 : 0)));

// ------------------------------------------------------------ Laden

const counts = o => Object.fromEntries(Object.entries(o ?? {}).filter(([i, n]) => has(GOODS, i) && Number.isInteger(n) && n > 0));

function restoreShip(d) {
  if (!d || typeof d.id !== 'string' || !has(SHIP_TYPES, d.type) || !has(ISLANDS, d.port)) return null;
  return {
    id: d.id, type: d.type, name: String(d.name ?? 'Schiff').slice(0, 40), insured: d.insured === true, port: d.port,
    cond: { hull: num(d.cond?.hull, 0, 100), rig: num(d.cond?.rig, 0, 100), crew: num(d.cond?.crew, 0, SHIP_TYPES[d.type].crewMax) },
    ammo: Object.fromEntries(AMMO.map(t => [t, Math.floor(num(d.ammo?.[t], 0, 10000))])), food: Math.floor(num(d.food, 0, 1000)),
    at: d.at === 'sea' ? 'sea' : 'port', to: has(ISLANDS, d.to) ? d.to : null, stores: Math.floor(num(d.stores, 0, 1000)), cargo: counts(d.cargo), cost: num(d.cost, 0, 1e6),
    timer: num(d.timer, 0, HOUR), care: num(d.care, 0, HOUR), why: typeof d.why === 'string' ? d.why : null, lost: d.lost === true,
  };
}

/** Mannschaft aus gespeicherten Daten, Unsinn wird verworfen. shops: geladene Werkstätten */
export function restoreCrew(d, shops, isCargo = () => true) {
  const c = emptyCrew();
  if (!d || typeof d !== 'object') return c;
  c.slots = Math.floor(num(d.slots, 0, R.slots.length));
  c.trips = Math.floor(num(d.trips, 0, 1e9));
  c.cash = Math.floor(num(d.cash, 0, 1e9));
  c.self = shops.some(s => s.id === d.self) ? d.self : null;
  if (d.intro) c.intro = { managed: Math.floor(num(d.intro.managed, 0, 9)), idle: Math.floor(num(d.intro.idle, 0, 9)) };
  c.news = (Array.isArray(d.news) ? d.news : []).filter(n => typeof n?.text === 'string').slice(-R.newsMax).map(n => ({ text: n.text, bad: !!n.bad }));
  for (const m of Array.isArray(d.list) ? d.list : []) {
    if (!has(ROLES, m?.role) || !Number.isInteger(m.id) || m.id < 1 || c.list.length >= c.slots || c.list.some(e => e.id === m.id)) continue;
    const e = addMember(c, m.role);
    Object.assign(e, { id: m.id, name: typeof m.name === 'string' ? m.name.slice(0, 40) : e.name, look: Math.floor(num(m.look, 0, 1e6)), on: m.on === true,
      due: num(m.due, 0, 1e6), earned: num(m.earned, -1e9, 1e9), readyAt: num(m.readyAt, 0, 1e15), hurtUntil: num(m.hurtUntil, 0, 1e15) });
    for (const r in ROLES) {
      if (m.xp?.[r] > 0 && Number.isFinite(m.xp[r])) e.xp[r] = m.xp[r];
      for (const k of PERK_LEVELS) if (has(ROLES[r].perks[k], m.perks?.[r + k]) && levelOf(e, r) >= k) e.perks[r + k] = m.perks[r + k];
    }
    if (e.role === 'verwalter' && shops.some(s => s.id === m.shop) && !c.list.some(o => o !== e && o.shop === m.shop)) e.shop = m.shop;
    if (ROLES[e.role].place === 'ship') e.ship = restoreShip(m.ship);
    if (e.role === 'haendler') e.route = checkRoute(m.route, isCargo).route ?? null;
  }
  c.nextId = Math.max(1, Math.floor(num(d.nextId, 1, 1e9, 1)), ...c.list.map(e => e.id + 1));
  return c;
}

/**
 * Umstieg: Bisher führte sich jede Werkstatt von allein. Wer schon welche hat, bekommt
 * für die am weitesten ausgebauten kostenlos Verwalter, damit nichts plötzlich stillsteht.
 * rank(shop): Reihenfolge, die größte Zahl zuerst.
 */
export function crewForOldShops(shops, rank, seed = 0) {
  const c = emptyCrew(), busy = [...shops].sort((a, b) => rank(b) - rank(a)).slice(0, R.slots.length);
  if (!shops.length) return c;
  c.slots = busy.length;
  c.trips = R.slots[0].trips;
  for (const s of busy) addMember(c, 'verwalter', seed + s.id).shop = s.id;
  c.intro = { managed: busy.length, idle: shops.length - busy.length };
  return c;
}
