// =====================================================================
// MANNSCHAFT auf dem Server: Aktionen aus dem Fenster „Mannschaft“ und das
// Geschäft der fest angestellten Kapitäne. Regeln: src/crew/crew.js,
// Zahlen: src/config/mannschaft.js, Fahrten auf See: fleet.mjs.
//
// Der Browser schickt { type: 'port', action: 'crew_...', ... }:
//   crew_hire  { role }                Einstellen (schaltet bei Bedarf den nächsten Platz frei)
//   crew_fire  { id }                  Entlassen, sein Schiff liegt danach wieder frei im Hafen
//   crew_job   { id, role }            Andere Aufgabe, danach arbeitet er sich ein
//   crew_shop  { id, shop }            Verwalter: Werkstatt zuweisen, null = keine
//   crew_ship  { id, ship }            Kapitän: Schiff aus diesem Hafen übergeben, null = zurückgeben
//   crew_route { id, a, b, out, back } Handelskapitän: Häfen und Ware hin und zurück (null = leer)
//   crew_order { id, on }              Kapitän fährt (true) oder bleibt im Hafen
//   crew_perk  { id, level, pick }     Perk auf Stufe 3 oder 5 wählen, endgültig
//   crew_cash  { gold }                Mannschaftskasse: einzahlen (+) oder entnehmen (-)
//   crew_self  { shop }                In dieser Werkstatt selbst arbeiten, wenn ich dort bin
//   crew_seen                          Hinweis zum Umstieg und Neuigkeiten gelesen
//
// Die Mannschaft wird zusammen mit den Werkstätten gespeichert (workshops.mjs).
// Schiffe unter einem Kapitän bleiben in der Datenbank als „im Hafen, Kapitän X“
// stehen. Ihr Zustand steht so lange nur hier und kommt bei der Rückgabe zurück.
// Startet der Server neu, laufen Handelskapitäne mit derselben Ladung noch einmal
// aus dem letzten Hafen aus.
// =====================================================================

import * as C from '../src/crew/crew.js';
import * as Eco from '../src/world/economy.js';
import { islandById } from '../src/world/map.js';
import { SHIP_TYPES, insurancePays } from '../src/config/schiffe.js';
import { provisionsFor } from '../src/config/kapitaene.js';
import { PORT_RULES, provisionsNeeded, repairMaterial } from '../src/port/rules.js';
import { playerError } from './accounts.mjs';
import { travelSeconds, shoppingList } from './captains.mjs';

const { CREW_RULES: R, FLEET_RULES: F, ROLES } = C;
const { GOODS, isCargo } = Eco;
const HOUR = 3600000;
const RETRY = 30;                // Sekunden, bis eine gescheiterte Buchung wiederholt wird

const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const total = items => Object.values(items).reduce((a, n) => a + n, 0);
const portName = id => islandById(id)?.name ?? id;
const nameOfGood = i => GOODS[i]?.name ?? i;

/** Anfrage prüfen. Rückgabe: { action, args } oder null */
export function sanitizeCrewRequest(msg) {
  const action = msg?.action, ok = args => ({ action, args });
  const role = typeof msg?.role === 'string' && Object.hasOwn(ROLES, msg.role) ? msg.role : null;
  if (action === 'crew_seen') return ok({});
  if (action === 'crew_hire') return role && ok({ role });
  if (action === 'crew_cash') { const gold = int(msg.gold, -1e9, R.cashMax); return gold ? ok({ gold }) : null; }
  if (action === 'crew_self') { const shop = int(msg.shop, 1, 1e9); return shop && ok({ shop }); }
  const id = int(msg?.id, 1, 1e9);
  if (!id) return null;
  if (action === 'crew_fire') return ok({ id });
  if (action === 'crew_job') return role && ok({ id, role });
  if (action === 'crew_shop') return msg.shop == null ? ok({ id, shop: null }) : int(msg.shop, 1, 1e9) ? ok({ id, shop: msg.shop }) : null;
  if (action === 'crew_ship') return msg.ship == null ? ok({ id, ship: null }) : typeof msg.ship === 'string' && msg.ship.length <= 64 ? ok({ id, ship: msg.ship }) : null;
  if (action === 'crew_order') return typeof msg.on === 'boolean' ? ok({ id, on: msg.on }) : null;
  if (action === 'crew_perk') return C.PERK_LEVELS.includes(msg.level) && (msg.pick === 'a' || msg.pick === 'b') ? ok({ id, level: msg.level, pick: msg.pick }) : null;
  if (action === 'crew_route') {
    const { route } = C.checkRoute(msg, isCargo);
    return route ? ok({ id, ...route }) : null;
  }
  return null;
}

/**
 * Aktion auf dem Entwurf `all` ausführen (reine Planung).
 * Rückgabe: { gold, message, ships? } für store.workshopApply. ships: Schiff übergeben oder
 * zurücknehmen, gebucht mit store.crewApply: { assign: { ship, captain } } oder { release: {...} }
 */
export function planCrew(all, { action, args }, { profile, port, now, timeScale = 1 }) {
  const crew = all.crew;
  const check = r => { if (r?.error) throw playerError(r.error); return r; };

  if (action === 'crew_seen') { crew.intro = null; crew.news = []; return {}; }
  if (action === 'crew_hire') {
    const { gold, member } = check(C.hire(crew, args.role, profile.gold, Math.floor(now / 1000)));
    return { gold, message: `${member.name} arbeitet jetzt als ${ROLES[args.role].name} für dich.` };
  }
  if (action === 'crew_cash') {
    const gold = Math.max(args.gold, -crew.cash);
    if (!gold) throw playerError('Die Mannschaftskasse ist leer.');
    if (gold > profile.gold) throw playerError(`Du hast nur ${profile.gold} Gold.`);
    if (gold > 0 && crew.cash + gold > R.cashMax) throw playerError(`In die Mannschaftskasse passen höchstens ${R.cashMax} Gold.`);
    crew.cash += gold;
    return { gold, message: gold > 0 ? `${gold} Gold in die Mannschaftskasse gelegt.` : `${-gold} Gold aus der Mannschaftskasse genommen.` };
  }
  const shopName = id => { const s = all.shops.find(o => o.id === id); if (!s) throw playerError('Diese Werkstatt gibt es nicht.'); return portName(s.port); };
  if (action === 'crew_self') {
    const where = shopName(args.shop);
    crew.self = args.shop;
    return { message: `In ${where} arbeitest du jetzt selbst in dieser Werkstatt, solange du dort im Hafen liegst.` };
  }

  const e = crew.list.find(m => m.id === args.id);
  if (!e) throw playerError('Diesen Angestellten gibt es nicht.');
  const needShip = () => { if (ROLES[e.role].place !== 'ship') throw playerError(`${e.name} führt kein Schiff.`); };

  /** Schiff zurück in den Hafen: Zustand und Vorräte wieder in die Datenbank */
  function giveBack() {
    const s = e.ship;
    if (s.lost) throw playerError(`Die ${s.name} ist gesunken.`);
    if (s.at === 'sea') throw playerError(`${e.name} ist mit der ${s.name} auf See. Ruf das Schiff zuerst zurück und warte, bis es im Hafen liegt.`);
    const { hull, rig, crew: men } = s.cond;
    e.ship = null; e.on = false;
    return { release: { ship: s.id, port: s.port, hull: Math.round(hull), rig: Math.round(rig), crew: Math.round(men), items: { ...s.ammo, proviant: s.food }, goods: s.cargo } };
  }

  if (action === 'crew_fire') {
    const ships = e.ship ? giveBack() : undefined;
    const gold = -C.payWage(e, crew.cash);
    crew.cash += gold;                                     // den letzten Lohn bekommt er noch
    crew.list = crew.list.filter(m => m !== e);
    return { ships, message: `${e.name} ist entlassen.${ships ? ` Die ${profile.ships.find(s => s.id === ships.release.ship)?.name ?? 'Schiff'} liegt in ${portName(ships.release.port)}.` : ''}` };
  }
  if (action === 'crew_job') {
    const ships = e.ship ? giveBack() : undefined;
    check(C.changeRole(e, args.role, now, timeScale));
    return { ships, message: `${e.name} arbeitet sich als ${ROLES[args.role].name} ein. Das dauert etwa einen Tag.` };
  }
  if (action === 'crew_shop') {
    if (e.role !== 'verwalter') throw playerError(`${e.name} ist kein Verwalter.`);
    if (args.shop == null) { e.shop = null; return { message: `${e.name} führt jetzt keine Werkstatt.` }; }
    const where = shopName(args.shop);
    const old = crew.list.find(m => m !== e && m.shop === args.shop);
    if (old) old.shop = null;
    e.shop = args.shop;
    return { message: `${e.name} führt jetzt deine Werkstatt in ${where}.` };
  }
  if (action === 'crew_perk') {
    const { perk } = check(C.choosePerk(e, args.level, args.pick));
    return { message: `${e.name} ist jetzt ${perk.name}.` };
  }
  if (action === 'crew_ship') {
    needShip();
    if (args.ship == null) {
      if (!e.ship) throw playerError(`${e.name} führt kein Schiff.`);
      const name = e.ship.name, ships = giveBack();
      return { ships, message: `Die ${name} liegt jetzt frei in ${portName(ships.release.port)}.` };
    }
    if (e.ship) throw playerError(`${e.name} führt schon die ${e.ship.name}.`);
    const s = profile.ships.find(o => o.id === args.ship);
    if (!s || s.captain || s.status !== 'im_hafen') throw playerError('Dieses Schiff ist nicht frei.');
    if (s.id === profile.activeShip) throw playerError('Dieses Schiff führst du selbst. Übernimm zuerst das Kommando auf einem anderen.');
    if (s.port !== port) throw playerError(`Die ${s.name} liegt in ${portName(s.port)}. Übergeben kannst du nur Schiffe in deinem Hafen.`);
    if (profile.items.some(i => i.ship === s.id && isCargo(i.type))) throw playerError(`Räum zuerst den Laderaum der ${s.name}.`);
    if (all.troops.aboard[s.id]) throw playerError(`An Bord der ${s.name} sind noch Truppen. Bring sie zuerst in deinem Heimathafen von Bord.`);
    e.ship = C.shipFor(s, profile.items);
    e.on = e.role === 'krieger';
    return { ships: { assign: { ship: s.id, captain: String(e.id) } }, message: `${e.name} führt jetzt die ${s.name}.` };
  }
  if (action === 'crew_route') {
    if (e.role !== 'haendler') throw playerError(`${e.name} ist kein Handelskapitän.`);
    const { id, ...route } = args;
    e.route = route;
    if (e.ship) e.ship.timer = Math.min(e.ship.timer, 5);
    return { message: `${e.name} fährt jetzt zwischen ${portName(route.a)} und ${portName(route.b)}.` };
  }
  if (action === 'crew_order') {
    needShip();
    if (args.on && !e.ship) throw playerError(`${e.name} braucht zuerst ein Schiff.`);
    if (args.on && e.role === 'haendler' && !e.route) throw playerError(`${e.name} braucht zuerst eine Route.`);
    e.on = args.on;
    return { message: args.on ? (e.role === 'krieger' ? `${e.name} segelt mit dir, sobald du ausläufst.` : `${e.name} nimmt die Fahrten auf.`) : `${e.name} bleibt im Hafen, sobald das Schiff einläuft.` };
  }
  throw playerError('Unbekannte Aktion.');
}

/**
 * Geschäft der Kapitäne. Einmal pro Sekunde tick() aufrufen.
 * workshops: Schnittstelle aus workshops.mjs (entries, commit), dort liegt die Mannschaft
 * fleet(), eco(), wind(): Welt. presence(owner): { playerId, port, voyage } oder null
 * onNews(owner, { text, bad, profile? }): Der Spieler soll es sofort erfahren
 */
export function createCrew({ workshops, fleet, eco, wind, presence, blocked = () => false, onNews = () => {}, note = () => {}, log = () => {}, now = Date.now }) {
  const queue = new Map();         // Besitzer -> Ereignisse von See, bis sein Stand frei ist

  const later = (owner, fn) => { if (!queue.has(owner)) queue.set(owner, []); queue.get(owner).push(fn); };
  const member = (en, id) => en.all.crew.list.find(m => m.id === id);

  function news(owner, en, text, bad = false, profile) {
    en.all.crew.news = [...en.all.crew.news, { text, bad }].slice(-R.newsMax);
    en.dirty = true;
    onNews(owner, { text, bad, profile });
  }
  function levelUp(owner, en, e) {
    const l = C.levelOf(e);
    news(owner, en, `${e.name} ist jetzt ${ROLES[e.role].name} auf Stufe ${l}.${C.PERK_LEVELS.includes(l) ? ' Du kannst einen Perk wählen.' : ''}`);
  }
  function work(owner, en, e, seconds) {
    const before = C.levelOf(e);
    C.work(e, seconds);
    e.due = Math.min(e.due, R.maxDebt + 1);
    en.all.crew.cash -= C.payWage(e, en.all.crew.cash);
    en.dirty = true;
    if (C.levelOf(e) > before) levelUp(owner, en, e);
  }

  // ------------------------------------------------------------ Meldungen von See (aus fleet.mjs)

  function onDock(u, { port, cond, ammo, cargo }) {
    later(u.owner, en => {
      const e = member(en, u.id);
      if (!e?.ship) return;
      const s = e.ship;
      Object.assign(s, { at: 'port', port, cond, ammo, cargo, timer: Math.round(F.dwell * (1 - (C.boost(e).load ?? 0))), care: 5, why: null });
      en.dirty = true;
      workshops.learn(u.owner, port, 'leute');
      if (e.role === 'krieger') { s.to = null; unload(u.owner, en, e); return; }
      if (port !== s.to) { s.timer = F.fled; s.food += Math.floor(s.stores / 2); s.stores = 0; news(u.owner, en, `${e.name} ist vor einem Angriff nach ${portName(port)} geflohen und fährt bald weiter.`, true); return; }
      sellCargo(en, e);
    });
  }

  function onLost(u) {
    later(u.owner, en => {
      const e = member(en, u.id);
      if (!e?.ship) return;
      Object.assign(e.ship, { lost: true, at: 'port', cargo: {} });
      en.dirty = true;
      e.hurtUntil = now() + R.hurtHours * HOUR;
      e.on = false;
      settleLoss(u.owner, e);
    });
  }

  const onWin = (u, { name }) => later(u.owner, en => {
    const e = member(en, u.id);
    if (!e) return;
    en.dirty = true;
    note(`${e.name} (Kriegskapitän von ${en.name ?? 'Gast'}) besiegt ${name}`);
    if (C.learn(e, F.winHours * 3600)) levelUp(u.owner, en, e);
  });

  /** Verlorenes Schiff buchen. Klappt es nicht, versucht tick() es später noch einmal. */
  async function settleLoss(owner, { id }) {
    const en = workshops.entries.get(owner), s = member(en, id)?.ship;
    if (!s?.lost || s.settling > now()) return;
    s.settling = now() + RETRY * 1000;
    try {
      const { profile } = await workshops.commit(owner, all => {
        const e = all.crew.list.find(m => m.id === id);
        e.ship = null;
        return { gold: s.insured ? -insurancePays(s.type) : 0, ships: { lost: { ship: s.id } } };
      });
      const e = member(en, id);
      news(owner, en, `Die ${s.name} ist verloren.${s.insured ? ` Die Versicherung zahlt ${insurancePays(s.type)} Gold.` : ''} ${e?.name ?? 'Der Kapitän'} hat überlebt, ist aber etwa ${R.hurtHours} Stunden verletzt.`, true, profile);
      note(`${en.name ?? 'Gast'} verliert die ${s.name} (Kapitän ${e?.name})`);
    } catch (err) { log(`Verlust der ${s.name} nicht gebucht, neuer Versuch folgt: ${err.message}`); }
  }

  /** Beute eines Kriegskapitäns ins Hafenlager legen */
  async function unload(owner, en, { id }) {
    const s = member(en, id)?.ship;
    if (!s || !total(s.cargo) || s.settling > now()) return;
    s.settling = now() + RETRY * 1000;
    const goods = s.cargo, port = s.port;
    try {
      const { profile } = await workshops.commit(owner, all => {
        const ship = all.crew.list.find(m => m.id === id).ship;
        ship.cargo = {}; delete ship.settling;
        return { ships: { goods: { port, items: goods } } };
      });
      news(owner, en, `${member(en, id)?.name} legt Beute ins Hafenlager ${portName(port)}: ${Object.entries(goods).map(([i, n]) => `${n} ${nameOfGood(i)}`).join(', ')}.`, false, profile);
    } catch (err) { log(`Beute nicht gebucht, neuer Versuch folgt: ${err.message}`); }
  }

  // ------------------------------------------------------------ Im Hafen

  function sellCargo(en, e) {
    const s = e.ship, h = C.haggleOf(e);
    let gold = 0;
    for (const [i, n] of Object.entries(s.cargo)) gold += Math.floor(Eco.sell(eco(), s.port, i, n) * (1 + h));
    if (gold) note(`${e.name} (Handelskapitän von ${en.name ?? 'Gast'}) verkauft in ${portName(s.port)}: ${Object.entries(s.cargo).map(([i, n]) => `${n} ${nameOfGood(i)}`).join(', ')} für ${gold} Gold`, s.port);
    en.all.crew.cash += gold;
    e.earned += gold;
    Object.assign(s, { cargo: {}, cost: 0, to: null });
  }

  /** Mit Material vom Markt flicken und Leute anheuern, bezahlt aus der Mannschaftskasse */
  function care(crew, e) {
    const s = e.ship, stock = eco().ports[s.port].stock, t = SHIP_TYPES[s.type];
    const pay = gold => { if (crew.cash < gold) return false; crew.cash -= gold; e.earned -= gold; return true; };
    for (const [part, item] of [['hull', 'planken'], ['rig', 'segeltuch']]) {
      const pct = Math.min(10, Math.ceil(100 - s.cond[part])), need = repairMaterial(pct, t.repair);
      if (pct <= 0) continue;
      const price = Eco.quoteBuy(eco(), s.port, item, need);
      if (price == null || !pay(price + pct * PORT_RULES.labourPerPct)) continue;
      stock[item] -= need;
      s.cond[part] = Math.min(100, s.cond[part] + pct);
    }
    const men = Math.min(Math.ceil(t.crewMax * 0.2), Math.floor(t.crewMax - s.cond.crew));
    if (men > 0 && pay(men * PORT_RULES.crewWage)) s.cond.crew += men;
  }
  const fit = s => s.cond.hull >= F.minCondition && s.cond.rig >= F.minCondition && s.cond.crew >= SHIP_TYPES[s.type].crewMax * F.minCrew;

  /** Ausrüsten und auslaufen. Rückgabe: Grund, warum es nicht geht, oder null */
  function depart(owner, en, e, { to, food, ammo, reserve = 0 }) {
    const crew = en.all.crew, s = e.ship;
    const kit = shoppingList(eco(), s.port, { food: food - s.food, ammo: Object.fromEntries(C.AMMO.map(a => [a, (ammo[a] ?? 0) - s.ammo[a]])) });
    if (kit.missing) return 'proviant';
    if (kit.gold + reserve > crew.cash) return 'kasse';
    crew.cash -= kit.gold; e.earned -= kit.gold;
    for (const [i, n] of Object.entries(kit.items)) {
      eco().ports[s.port].stock[i] -= n;
      if (i in s.ammo) s.ammo[i] += n;
    }
    s.food = Math.max(0, s.food - food);
    s.stores = food;
    workshops.learn(owner, s.port, 'leute');               // die letzten Preise vor dem Ablegen
    fleet().launch({ owner, id: e.id, role: e.role, name: e.name, ship: s, to, cargo: s.cargo, cap: C.capOf(e), boost: C.boost(e) });
    Object.assign(s, { at: 'sea', to, why: null });
    en.dirty = true;
    return null;
  }

  /** So viel von einer Ware bringen andere Handelskapitäne gerade schon in diesen Hafen */
  function onTheWay(port, item) {
    let n = 0;
    for (const { all } of workshops.entries.values()) for (const { role, ship: s } of all.crew.list) if (role === 'haendler' && s?.to === port) n += s.cargo[item] ?? 0;
    return n;
  }
  /** Was lohnt sich von from nach to? Ware, die die Stadt dringend sucht, gibt sie nicht her. */
  function bestLoad(item, from, to, cap, cash, haggle) {
    if (!item || blocked(from, item)) return { why: 'markt' };
    const there = Eco.marketRow(eco(), to, item);
    return C.bestLoad(Eco.marketRow(eco(), from, item), { ...there, stock: there.stock + onTheWay(to, item) }, cap, cash, haggle);
  }

  function traderInPort(owner, en, e) {
    const s = e.ship, crew = en.all.crew;
    // Nach einer Flucht oder einem Neustart: mit der Ladung weiter ans Ziel
    const onward = s.to && s.to !== s.port && total(s.cargo) > 0;
    if (!onward) {
      if (total(s.cargo)) sellCargo(en, e);
      if (!e.on || !e.route) { s.why = null; return; }
    }
    if (s.timer > 0) return;
    if (C.absence(e, now())) return;
    s.timer = F.wait;
    if (!fit(s)) { s.why = 'reparatur'; return; }
    if (e.due >= R.maxDebt) { s.why = 'lohn'; return; }
    const t = SHIP_TYPES[s.type], b = C.boost(e), skill = Math.min(1, 0.3 + (b.seamanship ?? 0));
    const secondsTo = to => travelSeconds(wind(), s.port, to, skill, t.speed * (1 + (b.speed ?? 0)), s.type, fleet().lane(s.port, to, t.guns));
    const ammo = { rundkugel: t.guns * F.roundPerGun, kettenkugel: t.guns * F.chainPerGun };
    const go = (to, reserve) => depart(owner, en, e, { to, food: provisionsFor(s.cond.crew, secondsTo(to)), ammo, reserve });
    if (onward) { s.why = go(s.to, 0); return; }
    const { a, b: z, out, back } = e.route;
    if (s.port !== a && s.port !== z) { s.why = go(secondsTo(a) <= secondsTo(z) ? a : z, 0); return; }

    const there = s.port === a ? z : a, [good, other] = s.port === a ? [out, back] : [back, out];
    const cap = C.capOf(e), h = C.haggleOf(e);
    const need = provisionsFor(s.cond.crew, secondsTo(there));
    const legCost = C.wage(e) * secondsTo(there) / 3600 + (Eco.quoteBuy(eco(), s.port, 'proviant', need) ?? need * GOODS.proviant.base * 2) + F.wear;
    const load = bestLoad(good, s.port, there, cap, crew.cash - Math.ceil(legCost), h);
    const next = bestLoad(other, there, s.port, cap, Infinity, h);
    // Jede Strecke für sich oder hin und zurück zusammen muss sich lohnen
    const net = l => (l.gain ?? 0) - (l.cost ?? 0) * F.risk;
    const worth = net(load) >= legCost * F.minGain || net(load) + net(next) >= 2 * legCost * F.minGain;
    if (!worth) { s.why = good ? load.why ?? 'preis' : next.why ?? 'preis'; return; }
    s.why = load.qty ? tryLoaded(load) : go(there, 0);

    function tryLoaded({ qty, cost }) {
      s.cargo = { [good]: qty }; s.cost = cost;
      const failed = go(there, cost);
      if (failed) { s.cargo = {}; s.cost = 0; return failed; }
      eco().ports[s.port].stock[good] -= qty;
      crew.cash -= cost; e.earned -= cost;
      note(`${e.name} (Handelskapitän von ${en.name ?? 'Gast'}) lädt in ${portName(s.port)} ${qty} ${nameOfGood(good)} für ${portName(there)}, ${cost} Gold`, s.port);
      return null;
    }
  }

  function warriorInPort(owner, en, e, p) {
    const s = e.ship;
    if (total(s.cargo)) unload(owner, en, e);
    if (!e.on || !p || C.absence(e, now())) { s.why = null; return; }
    const v = p.voyage, joins = v && v.origin === s.port && v.seconds < F.joinWithin;
    const calls = !v && p.port && p.port !== s.port;       // liegt woanders als du: hinterher
    if (!joins && !calls) { if (s.why && s.timer <= 0) { s.why = null; } return; }
    if (s.timer > 0 && !joins) return;
    s.timer = F.wait;
    const t = SHIP_TYPES[s.type];
    const ammo = { rundkugel: t.guns * F.warRoundPerGun, kettenkugel: t.guns * F.warChainPerGun, kartaetsche: t.guns * F.warGrapePerGun };
    s.why = !fit(s) ? 'reparatur' : e.due >= R.maxDebt ? 'lohn' : depart(owner, en, e, { to: calls ? p.port : null, food: provisionsNeeded(s.cond.crew), ammo });
  }

  // ------------------------------------------------------------ Takt

  function step(owner, en) {
    const crew = en.all.crew, p = presence(owner);
    for (const e of crew.list) {
      if (e.role === 'steuermann') { if (p?.voyage?.auto && C.mateOf(crew, now())) work(owner, en, e, 1); continue; }
      const s = e.ship;
      if (!s) continue;
      if (s.lost) { settleLoss(owner, e); continue; }
      const u = fleet().of(owner, e.id);
      if (u) {                                             // nach dem Neuladen eines alten Stands: Die Welt hat recht
        if (s.at !== 'sea') Object.assign(s, { at: 'sea', to: u.dest });
        work(owner, en, e, 1);
        continue;
      }
      if (s.at === 'sea') Object.assign(s, { at: 'port', timer: 10 });       // Neustart des Servers: noch einmal auslaufen
      s.timer = Math.max(0, s.timer - 1);
      if ((s.care -= 1) <= 0) { s.care = F.careEvery; care(crew, e); }
      if (e.role === 'haendler') traderInPort(owner, en, e); else warriorInPort(owner, en, e, p);
    }
  }

  return {
    onDock, onLost, onWin,
    tick() {
      const f = fleet();
      if (!f) return;
      for (const [owner, en] of workshops.entries) {
        if (en.busy || en.broken) continue;
        const events = queue.get(owner);
        if (events) { queue.delete(owner); for (const fn of events) fn(en); if (en.busy) continue; }
        if (en.all.crew.list.length) step(owner, en);
      }
      // Schiffe, deren Besitzer (Gast) oder Kapitän nicht mehr da ist
      for (const u of [...f.units.values()]) {
        const en = workshops.entries.get(u.owner);
        if (!en || (!en.busy && !en.broken && !member(en, u.id)?.ship)) f.drop(u);
      }
      for (const owner of queue.keys()) if (!workshops.entries.has(owner)) queue.delete(owner);
    },
    /** Spieler ist in einen anderen Hafen gesegelt (zählt für die Freischaltung) */
    trip(owner) {
      later(owner, en => {
        const crew = en.all.crew, open = C.nextSlot(crew);
        crew.trips++;
        en.dirty = true;
        if (open?.missing.length && !C.nextSlot(crew).missing.length) news(owner, en, `Du kannst jetzt Platz ${open.slot} in deiner Mannschaft freischalten (${open.gold} Gold).`);
      });
    },
    /** Werte des Steuermanns für den Autopiloten oder null */
    mate: owner => { const en = workshops.entries.get(owner); return en ? C.mateOf(en.all.crew, now()) : null; },
  };
}
