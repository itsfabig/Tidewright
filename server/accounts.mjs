// =====================================================================
// KONTEN: Anmeldung prüfen und Spielerdaten in Supabase lesen/schreiben.
//
// Der Browser meldet sich direkt bei Supabase an und schickt dem Server
// nur sein Zugangs-Token. Der Server fragt Supabase, wem das Token gehört,
// und arbeitet danach mit dem geheimen Schlüssel. Der Browser kann so nie
// selbst Gold oder Gegenstände schreiben.
//
// Ohne Supabase-Zugangsdaten gibt createAccounts() null zurück, und der
// Server läuft wie bisher im Gastmodus.
//
// Schnittstelle (auch für die Test-Variante createMemoryAccounts):
//   verify(token)                         -> { id, name } oder null
//   ensurePlayer(id, name)                -> Profil (legt beim ersten Mal an)
//   recordBattle(id, won, gold, details)  -> Profil nach dem Gefecht (ohne Ausfahrt)
//   portState(id)                         -> { profile, port, market }
//   portAction(id, action, args)          -> { profile, port, market, message }
//        action: trade { item, qty } · repair { kind, pct } · load { item, qty, buy }
//                hire { count } · aid {}
//   trade(id, { port, item, qty, gold, place }) -> { profile, port, message }
//        Handel zum Preis, den der Weltserver aus dem echten Hafenlager berechnet hat.
//        qty > 0 kaufen (gold = Preis), qty < 0 verkaufen (gold = Erlös).
//        place: 'hold' (Laderaum des Schiffs) oder 'store' (Hafenlager)
//   startSortie(id)                       -> { ship, hull, rig, crew, crewMax, ammo, profile }
//   endVoyage(id, ship, { port, cond, hold, wins, lost, gold, details }) -> Profil oder null
//        Fahrt vorbei: Schiff liegt jetzt in `port`, Ladung `hold` ({ ware: Menge }),
//        Zustand cond: { hull, rig, crew, ammo: { rundkugel, kettenkugel, kartaetsche } }
//   loseShip(id, ship, { wins, gold, insurance, details }) -> { profile, payout, replaced } oder null
//        Schiff versenkt: weg mit allem an Bord. insurance: Summe, falls versichert.
//        Ohne weiteres Schiff gibt es im Heimathafen kostenlos eine Schaluppe.
//   shipAction(id, action, args)          -> { profile, port, message }
//        action: buy { type, name, gold } · sell { ship, gold } · insure { ship, gold } · switch { ship }
//        Preise bestimmt der Server (src/config/schiffe.js).
//   finishSortie(...)                     -> wie früher (Gefecht ohne Hafenwechsel)
//   releaseShips()                        -> Anzahl Schiffe, die "auf See" hingen
//   loadWorld() / saveWorld(data)         -> Wirtschaftszustand der Welt (nur Datenbank)
//   workshopGet(id)                       -> { data, version } oder null (eigene Werkstatt)
//   workshopApply(id, { version, port, data, gold, take, give, message })
//        -> { profile, port, workshop: { data, version }, message }
//        Werkstatt speichern und dabei in einer Transaktion Gold abziehen und Ware
//        bewegen. Was erlaubt ist, entscheidet der Server (src/craft/workshop.js).
//        take/give: { store: { ware: n }, hold: { ware: n } } (Hafenlager bzw. Laderaum
//        des Schiffs, das in `port` liegt). version: die gelesene Version (0 = neu bauen),
//        passt sie nicht mehr, wird nichts geändert.
//   auctionView(id)                       -> { orders, mine }   alle offenen und die eigenen Aufträge
//   auctionPlace(id, { port, kind, item, qty, price, fee, hours, max }) -> { profile, port, message }
//   auctionTake(id, { order, qty, tax })  -> { profile, port, message, deal }
//        deal: { owner, kind, item, port, qty, gold, net, left, ownerGold } für die Nachricht an den anderen
//   auctionCancel(id, { order })          -> { profile, port, message }
//   auctionOffers() / auctionExpire()     -> offene Angebote / Anzahl abgelaufener Aufträge
//   auctionNpc(order, { qty, price, tax }) -> { owner, net, left, total, earned, ownerGold } oder null
//   moveCargo(id, { item, qty })          -> Hafenlager -> Laderaum (qty < 0: zurück)
//
// Fehler, die der Spieler sehen soll (zu wenig Gold, Schiff auf See, ...),
// haben die Eigenschaft `player` mit einem deutschen Text.
// =====================================================================

import {
  PORT_RULES, buyTotal, sellTotal, provisionsNeeded, minCrew, repairMaterial, seaworthiness,
} from '../src/port/rules.js';
import { GOODS, isCargo } from '../src/world/economy.js';
import { islandById } from '../src/world/map.js';
import { SHIP_TYPES, SHIP_RULES, randomShipName } from '../src/config/schiffe.js';

/** Fehler mit Meldung für den Spieler */
export function playerError(text) {
  const err = new Error(text);
  err.player = text;
  return err;
}

/** Parameter der Hafen-Aktionen für die SQL-Funktionen */
const PORT_RPC = {
  trade: (id, a) => ['market_trade', { p_id: id, p_item: a.item, p_qty: a.qty }],
  repair: (id, a) => ['ship_repair', { p_id: id, p_kind: a.kind, p_pct: a.pct }],
  load: (id, a) => ['ship_load', { p_id: id, p_item: a.item, p_qty: a.qty, p_buy: !!a.buy }],
  hire: (id, a) => ['crew_hire', { p_id: id, p_count: a.count }],
  aid: id => ['port_aid', { p_id: id }],
};

/** Aktionen der Werft für die SQL-Funktionen (Migration 6) */
const SHIP_RPC = {
  buy: (id, a) => ['ship_buy', { p_id: id, p_type: a.type, p_name: a.name, p_gold: a.gold, p_max: SHIP_RULES.maxShips }],
  sell: (id, a) => ['ship_sell', { p_id: id, p_ship: a.ship, p_gold: a.gold }],
  insure: (id, a) => ['ship_insure', { p_id: id, p_ship: a.ship, p_gold: a.gold }],
  switch: (id, a) => ['ship_switch', { p_id: id, p_ship: a.ship }],
};

/** Zugangsdaten aus der Umgebung lesen. Rückgabe: { server, browser } oder null */
export function supabaseConfigFromEnv(env = process.env) {
  // Nur https://<projekt>.supabase.co, ohne Pfad: ein mitkopiertes /rest/v1/ würde alle Anfragen ins Leere schicken
  const url = env.SUPABASE_URL?.trim().replace(/\/(rest|auth)\/v1\/?$/, '').replace(/\/+$/, '');
  const secret = (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  const publishable = (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY)?.trim();
  const missing = [];
  if (!url) missing.push('SUPABASE_URL');
  if (!secret) missing.push('SUPABASE_SECRET_KEY');
  if (!publishable) missing.push('SUPABASE_PUBLISHABLE_KEY');
  if (missing.length === 3) return { config: null, missing: [] };
  if (missing.length) return { config: null, missing };
  if (secret.startsWith('sb_publishable_')) return { config: null, missing: ['SUPABASE_SECRET_KEY (dort steht der öffentliche Schlüssel)'] };
  if (publishable.startsWith('sb_secret_')) return { config: null, missing: ['SUPABASE_PUBLISHABLE_KEY (dort steht der geheime Schlüssel!)'] };
  return { config: { url, secret, publishable }, missing: [] };
}

/** Name, den ein neues Konto bei der Registrierung angegeben hat */
const nameFromUser = user =>
  String(user.user_metadata?.display_name || user.email?.split('@')[0] || 'Kapitän').slice(0, 40);

export async function createAccounts({ url, secret }) {
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  async function rpc(fn, args) {
    const { data, error } = await db.rpc(fn, args);
    if (error) {
      // raise exception in den SQL-Funktionen = Meldung für den Spieler
      if (error.code === 'P0001') throw playerError(error.message);
      if (/PGRST202|could not find the function/i.test(`${error.code} ${error.message}`)) {
        throw Object.assign(playerError('Der Hafen ist noch nicht eingerichtet: Die neue Datenbank-Migration fehlt (docs/supabase.md).'), { missing: true });
      }
      throw new Error(`${fn}: ${error.message}`);
    }
    return data;
  }

  return {
    /** Kurzer Test beim Start: Schlüssel gültig, Migration eingespielt? Rückgabe: Fehlertext oder null */
    async check() {
      try {
        const { error } = await db.from('players').select('id', { head: true, count: 'exact' }).limit(1);
        if (!error) return null;
        const m = `${error.code || ''} ${error.message || ''}`;
        if (/fetch failed|ENOTFOUND|ECONNREFUSED|network/i.test(m)) return 'Supabase nicht erreichbar. Stimmt SUPABASE_URL, und hat der Rechner Internet?';
        if (/PGRST205|42P01|does not exist|schema cache/i.test(m)) return 'Die Tabellen fehlen. Spiel die Migration ein (docs/supabase.md, Schritt 3).';
        if (/api key|jwt|401|unauthorized/i.test(m)) return 'Der Schlüssel wird abgelehnt. Prüfe SUPABASE_SECRET_KEY in .env.';
        return m.trim() || 'unbekannter Fehler';
      } catch (err) {
        return `Supabase nicht erreichbar (${err.message}). Stimmt SUPABASE_URL?`;
      }
    },
    async verify(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 4096) return null;
      const { data, error } = await db.auth.getUser(token);
      if (error || !data?.user) return null;
      return { id: data.user.id, name: nameFromUser(data.user) };
    },
    ensurePlayer: (id, name) => rpc('ensure_player', { p_id: id, p_name: name }),
    recordBattle: (id, won, gold, details = {}) =>
      rpc('record_battle', { p_id: id, p_won: won, p_gold: gold, p_details: details }),
    portState: id => rpc('port_state', { p_id: id }),
    portAction(id, action, args = {}) {
      if (!PORT_RPC[action]) throw playerError('Unbekannte Aktion.');
      return rpc(...PORT_RPC[action](id, args));
    },
    startSortie: id => rpc('start_sortie', { p_id: id }),
    finishSortie: (id, ship, cond, outcome, gold, details = {}) =>
      rpc('finish_sortie', {
        p_id: id, p_ship: ship, p_hull: cond.hull, p_rig: cond.rig, p_crew: cond.crew,
        p_ammo: cond.ammo ?? {}, p_outcome: outcome, p_gold: gold, p_details: details,
      }),
    releaseShips: () => rpc('release_ships', {}),
    trade: (id, { port, item, qty, gold, place }) =>
      rpc('world_trade', { p_id: id, p_port: port, p_item: item, p_qty: qty, p_gold: gold, p_place: place }),
    endVoyage: (id, ship, { port, cond, hold, wins = 0, lost = false, gold = 0, details = {} }) =>
      rpc('end_voyage', {
        p_id: id, p_ship: ship, p_port: port, p_hull: cond.hull, p_rig: cond.rig, p_crew: cond.crew,
        p_ammo: cond.ammo ?? {}, p_hold: hold ?? {}, p_wins: wins, p_lost: lost, p_gold: gold, p_details: details,
      }),
    async loseShip(id, ship, { wins = 0, gold = 0, insurance = 0, details = {} } = {}) {
      return rpc('ship_lost', {
        p_id: id, p_ship: ship, p_starter: SHIP_RULES.starter, p_name: randomShipName(),
        p_wins: wins, p_gold: gold, p_insurance: insurance, p_details: details,
      });
    },
    async shipAction(id, action, args = {}) {
      if (!Object.hasOwn(SHIP_RPC, action)) throw playerError('Unbekannte Aktion.');
      return rpc(...SHIP_RPC[action](id, args));
    },
    auctionView: id => rpc('auction_view', { p_id: id }),
    auctionPlace: (id, a) => rpc('auction_place', {
      p_id: id, p_port: a.port, p_kind: a.kind, p_item: a.item, p_qty: a.qty, p_price: a.price,
      p_fee: a.fee, p_hours: a.hours, p_max: a.max,
    }),
    auctionTake: (id, a) => rpc('auction_take', { p_id: id, p_order: a.order, p_qty: a.qty, p_tax: a.tax }),
    auctionCancel: (id, a) => rpc('auction_cancel', { p_id: id, p_order: a.order }),
    auctionOffers: () => rpc('auction_offers', {}),
    auctionNpc: (order, a) => rpc('auction_npc', { p_order: order, p_qty: a.qty, p_price: a.price, p_tax: a.tax }),
    auctionExpire: () => rpc('auction_expire', {}),
    moveCargo: (id, a) => rpc('cargo_move', { p_id: id, p_item: a.item, p_qty: a.qty }),
    workshopGet: id => rpc('workshop_get', { p_id: id }),
    workshopApply: (id, { version, port, data, gold = 0, take = {}, give = {}, message = null }) =>
      rpc('workshop_apply', {
        p_id: id, p_version: version, p_port: port, p_data: data, p_gold: gold,
        p_take: take, p_give: give, p_message: message,
      }),
    async loadWorld() {
      const { data, error } = await db.from('world_state').select('data').eq('id', 'karibik').maybeSingle();
      if (error) throw new Error(`world_state: ${error.message}`);
      return data?.data ?? null;
    },
    async saveWorld(data) {
      const { error } = await db.from('world_state').upsert({ id: 'karibik', data, updated_at: new Date().toISOString() });
      if (error) throw new Error(`world_state: ${error.message}`);
    },
  };
}

/** Stammdaten wie in den Migrationen (für die Test-Variante): Name, Kategorie, Grundpreis, alter Normalbestand */
const OLD_TARGET = { holz: 300, hanf: 250, rundkugel: 2000, kettenkugel: 800, kartaetsche: 800, segeltuch: 150, proviant: 400, eisen: 150, rum: 120, tabak: 100 };
const ITEM_TYPES = Object.fromEntries(Object.entries(GOODS).map(([id, g]) => [id, [g.name, g.category, g.base, OLD_TARGET[id] ?? 200]]));
const portName = id => islandById(id)?.name ?? id;
/** Neues Schiff mit voller Mannschaft im Hafen */
function newShip(id, type, name, port, starter = false) {
  const { name: typeName, crewMax, ammoCapacity, provisionsCapacity, cargoCapacity } = SHIP_TYPES[type];
  return { id, type, typeName, name, hull: 100, rig: 100, crew: crewMax, crewMax, ammoCapacity, provisionsCapacity, cargoCapacity,
    insured: false, starter, status: 'im_hafen', port, portName: portName(port) };
}

/**
 * Konten im Arbeitsspeicher, für Tests und zum Ausprobieren ohne Supabase.
 * Verhält sich wie die SQL-Funktionen (gleiche Regeln aus src/port/rules.js),
 * nur ohne Erholung der Händlerbestände über die Zeit.
 * tokens: { token: { id, name } }
 */
export function createMemoryAccounts(tokens = {}) {
  const players = new Map();
  const market = new Map(Object.entries(ITEM_TYPES).map(([item, [name, category, base, target]]) =>
    [item, { item, name, category, base, factor: 1, stock: target, target }]));
  const clone = x => structuredClone(x);
  const R = PORT_RULES;

  const get = id => {
    const p = players.get(id);
    if (!p) throw playerError('Spieler nicht gefunden.');
    return p;
  };
  const ship = p => p.ships.find(s => s.id === p.activeShip);
  const inPort = p => {
    const s = ship(p);
    if (!s) throw playerError('Du hast kein aktives Schiff.');
    if (s.status !== 'im_hafen') throw playerError('Dein Schiff ist gerade auf See.');
    return s;
  };
  // Gegenstände: ein Stapel je Art und Ort (port: Hafen-ID oder null, ship: Schiffs-ID oder null)
  const count = (p, type, port, shipId) => p.items
    .filter(i => i.type === type && i.port === port && i.ship === shipId).reduce((a, i) => a + i.quantity, 0);
  function add(p, type, qty, port, shipId) {
    if (qty <= 0) return;
    const it = p.items.find(i => i.type === type && i.port === port && i.ship === shipId);
    if (it) it.quantity += qty;
    else p.items.push({ type, name: ITEM_TYPES[type][0], category: ITEM_TYPES[type][1], quantity: qty, port, ship: shipId });
  }
  function take(p, type, qty, port, shipId) {
    if (qty <= 0) return;
    if (count(p, type, port, shipId) < qty) throw playerError('Davon ist nicht genug da.');
    const it = p.items.find(i => i.type === type && i.port === port && i.ship === shipId);
    it.quantity -= qty;
    if (!it.quantity) p.items.splice(p.items.indexOf(it), 1);
  }
  function marketBuy(p, item, qty) {
    if (qty <= 0) return 0;
    const m = market.get(item);
    if (!m) throw playerError('Diese Ware wird hier nicht gehandelt.');
    if (m.stock < qty) throw playerError(`Der Händler hat nur noch ${m.stock} Stück.`);
    const cost = buyTotal(m, qty);
    if (p.gold < cost) throw playerError(`Das kostet ${cost} Gold, du hast nur ${p.gold}.`);
    p.gold -= cost; m.stock -= qty;
    return cost;
  }
  const profile = p => clone(p);
  const state = p => {
    const port = ship(p)?.port ?? p.homePort;
    return { profile: profile(p), port: { id: port, name: portName(port) }, market: [...market.values()].map(clone) };
  };
  const cargoAboard = (p, s) => p.items.filter(i => i.ship === s.id && isCargo(i.type)).reduce((a, i) => a + i.quantity, 0);

  // Alle Aktionen arbeiten auf einer Kopie und übernehmen sie nur bei Erfolg (wie eine Transaktion)
  function transaction(id, fn) {
    const p = clone(get(id));
    const saved = new Map([...market].map(([k, v]) => [k, { ...v }]));
    try {
      const message = fn(p);
      players.set(id, p);
      return { ...state(p), message };
    } catch (err) {
      for (const [k, v] of saved) market.set(k, v);
      throw err;
    }
  }

  // Auktionshaus: Auftrags-ID -> Auftrag. Aufträge getrennter Gäste verschwinden mit ihnen.
  const auctions = new Map();
  let auctionSerial = 0;
  const DAY = 86400000;
  const openOrders = () => {
    for (const [id, o] of auctions) if (!players.has(o.owner)) auctions.delete(id);
    return [...auctions.values()].filter(o => o.status === 'offen' && o.until > Date.now());
  };
  const gone = () => playerError('Diesen Auftrag gibt es nicht mehr.');
  /** Ware für das Auktionshaus: erst aus dem Hafenlager, der Rest aus dem Laderaum */
  function takeGoods(p, s, item, qty) {
    const fromStore = Math.min(qty, count(p, item, s.port, null));
    if (fromStore < qty && !isCargo(item)) throw playerError('Davon ist nicht genug im Hafenlager.');
    take(p, item, fromStore, s.port, null);
    take(p, item, qty - fromStore, null, s.id);
  }
  function sold(o, qty, net) {
    o.left -= qty;
    if (o.kind === 'sell') o.earned += net;
    if (!o.left) { o.status = 'fertig'; o.closed = Date.now(); }
  }
  /** Auftrag schließen, Hinterlegtes geht an den Besitzer zurück */
  function closeOrder(p, o, status) {
    if (o.kind === 'sell') add(p, o.item, o.left, o.port, null);
    else p.gold += o.left * o.price;
    o.status = status; o.closed = Date.now();
  }

  let shipSerial = 0;
  const shipId = p => `s-${p.id}-${++shipSerial}`;
  const pay = (p, gold) => {
    if (!Number.isInteger(gold) || gold <= 0) throw playerError('Ungültiger Preis.');
    if (p.gold < gold) throw playerError(`Das kostet ${gold} Gold, du hast nur ${p.gold}.`);
    p.gold -= gold;
  };
  const shipActions = {
    buy(p, { type, name, gold }) {
      const s = inPort(p);
      if (!Object.hasOwn(SHIP_TYPES, type)) throw playerError('Diesen Schiffstyp gibt es nicht.');
      if (p.ships.length >= SHIP_RULES.maxShips) throw playerError(`Mehr als ${SHIP_RULES.maxShips} Schiffe kannst du nicht besitzen. Verkauf erst eins.`);
      pay(p, gold);
      const n = newShip(shipId(p), type, name, s.port);
      p.ships.push(n); p.activeShip = n.id;
      // Erstausstattung wie in ship_buy: Proviant und Munition für 60 % der Kammern
      add(p, 'rundkugel', Math.floor(n.ammoCapacity * 0.4), null, n.id);
      for (const t of ['kettenkugel', 'kartaetsche']) add(p, t, Math.floor(n.ammoCapacity * 0.1), null, n.id);
      add(p, 'proviant', n.provisionsCapacity, null, n.id);
      return `${n.typeName} ${name} gekauft. Du hast jetzt das Kommando. Mannschaft, Proviant und Munition sind an Bord.`;
    },
    sell(p, { ship: id, gold }) {
      const s = inPort(p);
      if (s.id !== id) throw playerError('Übernimm zuerst das Kommando auf dem Schiff, das du verkaufen willst.');
      if (s.starter) throw playerError('Ein geschenktes Schiff kannst du nicht verkaufen.');
      if (cargoAboard(p, s) > 0) throw playerError('Räum zuerst den Laderaum.');
      const rest = p.ships.filter(o => o !== s && o.status === 'im_hafen').reverse();
      const next = rest.find(o => o.port === s.port) ?? rest[0];
      if (!next) throw playerError('Dein letztes Schiff kannst du nicht verkaufen.');
      for (const i of p.items.filter(x => x.ship === s.id)) add(p, i.type, i.quantity, s.port, null);
      p.items = p.items.filter(i => i.ship !== s.id);
      p.ships = p.ships.filter(o => o !== s);
      p.gold += gold; p.activeShip = next.id;
      return `${s.name} für ${gold} Gold verkauft.`;
    },
    insure(p, { ship: id, gold }) {
      const s = inPort(p);
      if (s.id !== id) throw playerError('Versichern kannst du nur das Schiff, das du gerade führst.');
      if (s.insured) throw playerError('Dieses Schiff ist schon versichert.');
      pay(p, gold);
      s.insured = true;
      return `${s.name} ist jetzt versichert.`;
    },
    switch(p, { ship: id }) {
      inPort(p);
      const s = p.ships.find(o => o.id === id && o.status === 'im_hafen');
      if (!s) throw playerError('Dieses Schiff liegt nicht im Hafen.');
      p.activeShip = s.id;
      return `Du führst jetzt die ${s.name}.`;
    },
  };

  const actions = {
    trade(p, { item, qty }) {
      const s = inPort(p), n = Math.abs(qty | 0);
      if (!n || n > R.maxTrade) throw playerError('Bitte zwischen 1 und 1000 Stück handeln.');
      const m = market.get(item);
      if (!m) throw playerError('Diese Ware wird hier nicht gehandelt.');
      if (qty > 0) {
        const gold = marketBuy(p, item, n);
        add(p, item, n, s.port, null);
        return `${n} × ${m.name} für ${gold} Gold gekauft.`;
      }
      take(p, item, n, s.port, null);
      const gold = sellTotal(m, n);
      p.gold += gold; m.stock += n;
      return `${n} × ${m.name} für ${gold} Gold verkauft.`;
    },
    repair(p, { kind, pct }) {
      if (kind !== 'hull' && kind !== 'rig') throw playerError('Unbekannte Reparatur.');
      const s = inPort(p), item = kind === 'hull' ? 'planken' : 'segeltuch';
      const n = Math.min(Math.max(pct | 0, 0), 100 - s[kind]);
      if (n <= 0) throw playerError('Da gibt es nichts zu reparieren.');
      const need = repairMaterial(n), have = Math.min(need, count(p, item, s.port, null));
      take(p, item, have, s.port, null);
      const bought = marketBuy(p, item, need - have);
      const labour = n * R.labourPerPct;
      if (p.gold < labour) throw playerError(`Der Arbeitslohn kostet ${labour} Gold, du hast nur ${p.gold}.`);
      p.gold -= labour; s[kind] += n;
      return `${kind === 'hull' ? 'Rumpf' : 'Takelage'} um ${n} % repariert: ${need} ${kind === 'hull' ? 'Planken' : 'Segeltuch'}, ${labour + bought} Gold.`;
    },
    load(p, { item, qty, buy }) {
      const s = inPort(p);
      let n = Math.abs(qty | 0);
      if (!n || n > R.maxTrade) throw playerError('Bitte zwischen 1 und 1000 Stück.');
      const cat = ITEM_TYPES[item]?.[1];
      if (cat !== 'munition' && cat !== 'proviant') throw playerError('An Bord kommen nur Munition und Proviant.');
      if (qty < 0) {
        take(p, item, n, null, s.id); add(p, item, n, s.port, null);
        return `${n} × ${ITEM_TYPES[item][0]} ins Hafenlager gebracht.`;
      }
      const room = cat === 'munition'
        ? s.ammoCapacity - p.items.filter(i => i.ship === s.id && i.category === 'munition').reduce((a, i) => a + i.quantity, 0)
        : s.provisionsCapacity - count(p, item, null, s.id);
      if (room <= 0) throw playerError('An Bord ist kein Platz mehr dafür.');
      n = Math.min(n, room);
      const have = Math.min(n, count(p, item, s.port, null));
      if (have < n && !buy) throw playerError(`Im Hafenlager sind nur ${have} Stück.`);
      take(p, item, have, s.port, null);
      const cost = marketBuy(p, item, n - have);
      add(p, item, n, null, s.id);
      return `${n} × ${ITEM_TYPES[item][0]} an Bord genommen${cost ? `, davon ${n - have} gekauft für ${cost} Gold` : ''}.`;
    },
    hire(p, { count: c }) {
      const s = inPort(p);
      if (c > 0) {
        const n = Math.min(c | 0, s.crewMax - s.crew);
        if (n <= 0) throw playerError('Die Mannschaft ist schon vollzählig.');
        const cost = n * R.crewWage;
        if (p.gold < cost) throw playerError(`Das Handgeld kostet ${cost} Gold, du hast nur ${p.gold}.`);
        p.gold -= cost; s.crew += n;
        return `${n} Matrosen für ${cost} Gold angeheuert.`;
      }
      if (c < 0) { const n = Math.min(-c | 0, s.crew); s.crew -= n; return `${n} Matrosen abgemustert.`; }
      throw playerError('Wie viele Matrosen?');
    },
    aid(p) {
      const s = inPort(p);
      if (p.gold >= R.aidGoldLimit) throw playerError('Die Hafenbehörde hilft nur Kapitänen mit weniger als 50 Gold.');
      s.hull = Math.max(s.hull, R.aidRepairTo); s.rig = Math.max(s.rig, R.aidRepairTo);
      s.crew = Math.max(s.crew, minCrew(s.crewMax));
      add(p, 'proviant', provisionsNeeded(s.crew) - count(p, 'proviant', null, s.id), null, s.id);
      return 'Die Hafenbehörde hat dein Schiff notdürftig geflickt, Matrosen und Proviant gestellt.';
    },
  };

  return {
    players, market,
    async verify(token) { return tokens[token] ?? null; },
    async ensurePlayer(id, name) {
      if (!players.has(id)) {
        const sid = 's-' + id;
        const p = {
          id, name, gold: 500, wins: 0, losses: 0, homePort: 'port_royal', activeShip: sid,
          ships: [newShip(sid, 'fregatte', 'Möwe', 'port_royal', true)],
          items: [],
        };
        add(p, 'rundkugel', 200, null, sid); add(p, 'kettenkugel', 60, null, sid);
        add(p, 'kartaetsche', 60, null, sid); add(p, 'proviant', 20, null, sid);
        add(p, 'planken', 10, 'port_royal', null); add(p, 'segeltuch', 5, 'port_royal', null);
        players.set(id, p);
      }
      return profile(players.get(id));
    },
    async recordBattle(id, won, gold) {
      const p = players.get(id);
      if (!p) return null;
      if (won) p.wins++; else p.losses++;
      p.gold += gold;
      return profile(p);
    },
    async portState(id) { return state(get(id)); },
    async portAction(id, action, args = {}) {
      if (!actions[action]) throw playerError('Unbekannte Aktion.');
      return transaction(id, p => actions[action](p, args));
    },
    async startSortie(id) {
      let lo;
      transaction(id, p => {
        const s = inPort(p);
        const why = seaworthiness(s, count(p, 'proviant', null, s.id));
        if (why.length) throw playerError(why[0]);
        take(p, 'proviant', provisionsNeeded(s.crew), null, s.id);
        s.status = 'auf_see';
        lo = {
          ship: s.id, hull: s.hull, rig: s.rig, crew: s.crew, crewMax: s.crewMax,
          ammo: Object.fromEntries(['rundkugel', 'kettenkugel', 'kartaetsche'].map(t => [t, count(p, t, null, s.id)])),
          profile: profile(p),
        };
      });
      return lo;
    },
    async finishSortie(id, shipId, cond, outcome, gold) {
      const p = players.get(id);
      const s = p?.ships.find(x => x.id === shipId);
      if (!s || s.status !== 'auf_see') return null;
      for (const t of ['rundkugel', 'kettenkugel', 'kartaetsche']) {
        const have = count(p, t, null, s.id);
        const left = Math.min(have, Math.max(0, cond.ammo?.[t] ?? have));
        take(p, t, have - left, null, s.id);
      }
      s.hull = Math.min(s.hull, Math.max(0, cond.hull));
      s.rig = Math.min(s.rig, Math.max(0, cond.rig));
      s.crew = Math.min(s.crew, Math.max(0, cond.crew));
      s.status = 'im_hafen';
      if (outcome === 'sieg') p.wins++;
      if (outcome === 'niederlage') p.losses++;
      p.gold += gold;
      return profile(p);
    },
    async trade(id, { port, item, qty, gold, place }) {
      return transaction(id, p => {
        const s = inPort(p), n = Math.abs(qty | 0), name = ITEM_TYPES[item]?.[0];
        if (!name) throw playerError('Diese Ware gibt es nicht.');
        if (s.port !== port) throw playerError('Dein Schiff liegt in einem anderen Hafen.');
        if (!n || n > R.maxTrade) throw playerError('Bitte zwischen 1 und 1000 Stück handeln.');
        if (!Number.isInteger(gold) || gold < 0) throw playerError('Ungültiger Preis.');
        const where = place === 'hold' ? [null, s.id] : [port, null];
        if (place === 'hold' && !isCargo(item)) throw playerError('In den Laderaum kommen nur Handelswaren.');
        if (qty > 0) {
          if (place === 'hold' && cargoAboard(p, s) + n > s.cargoCapacity) {
            throw playerError(`Im Laderaum ist nur noch Platz für ${s.cargoCapacity - cargoAboard(p, s)} Stück.`);
          }
          if (p.gold < gold) throw playerError(`Das kostet ${gold} Gold, du hast nur ${p.gold}.`);
          p.gold -= gold; add(p, item, n, ...where);
          return `${n} × ${name} für ${gold} Gold gekauft.`;
        }
        take(p, item, n, ...where);
        p.gold += gold;
        return `${n} × ${name} für ${gold} Gold verkauft.`;
      });
    },
    async endVoyage(id, shipId, { port, cond, hold = {}, wins = 0, lost = false, gold = 0 }) {
      const p = players.get(id);
      const s = p?.ships.find(x => x.id === shipId);
      if (!s || s.status !== 'auf_see') return null;
      for (const t of ['rundkugel', 'kettenkugel', 'kartaetsche']) {
        const have = count(p, t, null, s.id);
        take(p, t, have - Math.min(have, Math.max(0, cond.ammo?.[t] ?? have)), null, s.id);
      }
      // Laderaum: genau das, was ankommt (Beute kann dazukommen, Verlorenes ist weg)
      p.items = p.items.filter(i => !(i.ship === s.id && isCargo(i.type)));
      let room = s.cargoCapacity;
      for (const [item, n] of Object.entries(hold)) {
        const k = Math.min(Math.max(0, n | 0), room);
        if (isCargo(item) && k > 0) { add(p, item, k, null, s.id); room -= k; }
      }
      s.hull = Math.min(s.hull, Math.max(0, cond.hull));
      s.rig = Math.min(s.rig, Math.max(0, cond.rig));
      s.crew = Math.min(s.crew, Math.max(0, cond.crew));
      s.status = 'im_hafen';
      if (islandById(port)) { s.port = port; s.portName = portName(port); }
      p.wins += Math.max(0, wins | 0);
      if (lost) p.losses++;
      p.gold += Math.max(0, gold | 0);
      return profile(p);
    },
    async loseShip(id, lostId, { wins = 0, gold = 0, insurance = 0 } = {}) {
      const p = players.get(id);
      const s = p?.ships.find(x => x.id === lostId);
      if (!s || s.status !== 'auf_see') return null;
      const payout = s.insured ? insurance : 0;
      p.items = p.items.filter(i => i.ship !== s.id);
      p.ships = p.ships.filter(o => o !== s);
      let next = p.ships.filter(o => o.status === 'im_hafen').at(-1);
      const replaced = !next;
      if (!next) {
        next = newShip(shipId(p), SHIP_RULES.starter, randomShipName(), p.homePort, true);
        p.ships.push(next);
        add(p, 'rundkugel', 60, null, next.id); add(p, 'kettenkugel', 10, null, next.id);
        add(p, 'kartaetsche', 10, null, next.id); add(p, 'proviant', 4, null, next.id);
      }
      p.activeShip = next.id;
      p.wins += Math.max(0, wins | 0); p.losses++;
      p.gold += Math.max(0, gold | 0) + payout;
      return { profile: profile(p), payout, replaced };
    },
    async shipAction(id, action, args = {}) {
      if (!Object.hasOwn(shipActions, action)) throw playerError('Unbekannte Aktion.');
      return transaction(id, p => shipActions[action](p, args));
    },
    auctions,
    async auctionView(id) {
      const open = openOrders();
      return {
        orders: open.sort((a, b) => a.price - b.price).map(o => ({
          id: o.id, port: o.port, kind: o.kind, item: o.item, price: o.price, left: o.left,
          owner: players.get(o.owner).name, mine: o.owner === id,
        })),
        mine: [...auctions.values()].filter(o => o.owner === id && (o.status === 'offen' || o.closed > Date.now() - 2 * DAY)).reverse()
          .map(({ id: oid, port, kind, item, price, left, total, earned, status, until }) =>
            ({ id: oid, port, kind, item, price, left, total, earned, status, seconds: Math.max(0, Math.round((until - Date.now()) / 1000)) })),
      };
    },
    async auctionPlace(id, { port, kind, item, qty, price, fee, hours, max }) {
      return transaction(id, p => {
        const s = inPort(p), name = ITEM_TYPES[item][0];
        if (s.port !== port) throw playerError('Dein Schiff liegt in einem anderen Hafen.');
        if (openOrders().filter(o => o.owner === id).length >= max) throw playerError(`Mehr als ${max} offene Aufträge gehen nicht. Zieh erst einen zurück.`);
        pay(p, fee + (kind === 'buy' ? qty * price : 0));
        if (kind === 'sell') takeGoods(p, s, item, qty);
        const oid = `a-${++auctionSerial}`;
        auctions.set(oid, { id: oid, owner: id, port, kind, item, price, total: qty, left: qty, earned: 0, status: 'offen', until: Date.now() + hours * 3600000, closed: 0 });
        return kind === 'sell' ? `${qty} × ${name} für je ${price} Gold angeboten.` : `Gesuch aufgegeben: ${qty} × ${name} für je ${price} Gold.`;
      });
    },
    async auctionTake(id, { order, qty, tax }) {
      const o = openOrders().find(x => x.id === order);
      if (!o) throw gone();
      if (o.owner === id) throw playerError('Das ist dein eigener Auftrag.');
      const owner = clone(get(o.owner)), gold = qty * o.price, net = gold - Math.round(gold * tax / 100);
      const res = transaction(id, p => {
        const s = inPort(p), name = ITEM_TYPES[o.item][0];
        if (s.port !== o.port) throw playerError('Dieser Auftrag liegt in einem anderen Hafen.');
        if (o.left < qty) throw playerError(`Davon sind nur noch ${o.left} Stück offen.`);
        if (o.kind === 'sell') {
          pay(p, gold);
          owner.gold += net;
          const aboard = isCargo(o.item) && cargoAboard(p, s) + qty <= s.cargoCapacity;
          add(p, o.item, qty, aboard ? null : o.port, aboard ? s.id : null);
          return `${qty} × ${name} für ${gold} Gold gekauft, die Ware ist ${aboard ? 'an Bord' : 'im Hafenlager'}.`;
        }
        takeGoods(p, s, o.item, qty);
        add(owner, o.item, qty, o.port, null);
        p.gold += net;
        return `${qty} × ${name} geliefert, ${net} Gold erhalten.`;
      });
      players.set(o.owner, owner);
      sold(o, qty, net);
      return { ...res, deal: { owner: o.owner, kind: o.kind, item: o.item, port: o.port, qty, gold, net, left: o.left, ownerGold: owner.gold } };
    },
    async auctionCancel(id, { order }) {
      const o = auctions.get(order);
      if (!o || o.owner !== id || o.status !== 'offen') throw gone();
      const back = o.left * o.price;
      return transaction(id, p => {
        inPort(p);
        closeOrder(p, o, 'zurueckgezogen');
        return o.kind === 'sell' ? `Angebot zurückgezogen. Die Ware liegt im Hafenlager von ${portName(o.port)}.` : `Gesuch zurückgezogen, ${back} Gold zurück.`;
      });
    },
    async auctionOffers() {
      return openOrders().filter(o => o.kind === 'sell').map(({ id, port, item, price, left }) => ({ id, port, item, price, left }));
    },
    async auctionNpc(order, { qty, price, tax }) {
      const o = openOrders().find(x => x.id === order && x.kind === 'sell' && x.price === price && x.left >= qty);
      if (!o) return null;
      const p = get(o.owner), net = Math.max(0, qty * price - tax);
      p.gold += net;
      sold(o, qty, net);
      return { owner: o.owner, net, left: o.left, total: o.total, earned: o.earned, ownerGold: p.gold };
    },
    async auctionExpire() {
      openOrders();
      let n = 0;
      for (const [id, o] of auctions) {
        if (o.status === 'offen' && o.until <= Date.now()) { closeOrder(get(o.owner), o, 'abgelaufen'); n++; }
        else if (o.status !== 'offen' && o.closed < Date.now() - 7 * DAY) auctions.delete(id);
      }
      return n;
    },
    async moveCargo(id, { item, qty }) {
      return transaction(id, p => {
        const s = inPort(p), n = Math.abs(qty), name = ITEM_TYPES[item][0];
        if (!isCargo(item)) throw playerError('In den Laderaum kommen nur Handelswaren.');
        const room = s.cargoCapacity - cargoAboard(p, s);
        if (qty > 0 && n > room) throw playerError(`Im Laderaum ist nur noch Platz für ${room} Stück.`);
        const store = [s.port, null], hold = [null, s.id];
        take(p, item, n, ...(qty > 0 ? store : hold));
        add(p, item, n, ...(qty > 0 ? hold : store));
        return `${n} × ${name} ${qty > 0 ? 'an Bord' : 'ins Hafenlager'} gebracht.`;
      });
    },
    async workshopGet(id) {
      const w = get(id).workshop;
      return w ? clone(w) : null;
    },
    async workshopApply(id, { version, port, data, gold = 0, take: out = {}, give: back = {}, message = null }) {
      let ws;
      const res = transaction(id, p => {
        const s = inPort(p);
        if (s.port !== port) throw playerError('Dein Schiff liegt in einem anderen Hafen als die Werkstatt.');
        const cur = p.workshop?.version ?? 0;
        if (version !== cur) {
          throw playerError(!cur ? 'Du hast noch keine Werkstatt.' : version === 0 ? 'Du hast schon eine Werkstatt.' : 'Die Werkstatt hat sich gerade geändert. Bitte noch einmal.');
        }
        if (p.workshop && p.workshop.data.port !== port) throw playerError('Deine Werkstatt liegt in einem anderen Hafen.');
        if (!Number.isInteger(gold) || gold < 0) throw playerError('Ungültiger Preis.');
        if (p.gold < gold) throw playerError(`Das kostet ${gold} Gold, du hast nur ${p.gold}.`);
        p.gold -= gold;
        for (const [item, n] of Object.entries(out.store ?? {})) take(p, item, n, port, null);
        for (const [item, n] of Object.entries(out.hold ?? {})) take(p, item, n, null, s.id);
        for (const [item, n] of Object.entries(back.store ?? {})) add(p, item, n, port, null);
        for (const [item, n] of Object.entries(back.hold ?? {})) {
          if (!isCargo(item)) throw playerError('In den Laderaum kommen nur Handelswaren.');
          if (cargoAboard(p, s) + n > s.cargoCapacity) throw playerError(`Im Laderaum ist nur noch Platz für ${s.cargoCapacity - cargoAboard(p, s)} Stück.`);
          add(p, item, n, null, s.id);
        }
        p.workshop = ws = { data: clone(data), version: cur + 1 };
        return message;
      });
      return { ...res, workshop: clone(ws) };
    },
    async releaseShips() {
      let n = 0;
      for (const p of players.values()) for (const s of p.ships) if (s.status === 'auf_see') { s.status = 'im_hafen'; n++; }
      return n;
    },
  };
}
