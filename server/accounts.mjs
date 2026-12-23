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
//        action: trade { item, qty } · repair { kind, pct, need } (need: Material, bestimmt der Server) · load { item, qty, buy }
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
//        action: buy { type, name, gold, port, take } (take: eigenes Baumaterial aus `port`, wie bei workshopApply) · sell { ship, gold } · insure { ship, gold } · switch { ship }
//        Preise bestimmt der Server (src/config/schiffe.js).
//   prizeShip(id, { key, type, name, port, cond, goods, gold }) -> { profile, kept, gold }
//        Geentertes Schiff ist in `port` angekommen: kommt zur Flotte (kept), oder der Hafen zahlt `gold`,
//        wenn kein Platz ist oder type null ist. goods landet im Hafenlager. key: eindeutige Nummer,
//        dieselbe Prise wird nie zweimal gebucht (Migration 13, ohne sie gibt es immer Gold)
//   setHome(id, port)                     -> Heimathafen ändern (dort gibt es die kostenlose Schaluppe)
//   finishSortie(...)                     -> wie früher (Gefecht ohne Hafenwechsel)
//   releaseShips()                        -> Anzahl Schiffe, die "auf See" hingen
//   missingPorts()                       -> Namen der Häfen, die in der Datenbank fehlen (nur Datenbank)
//   loadWorld() / saveWorld(data)         -> Wirtschaftszustand der Welt (nur Datenbank)
//   workshopGet(id)                       -> { data, version } oder null (alle Werkstätten des Spielers)
//   workshopsAll()                        -> [{ owner, name, data, version }] (beim Serverstart, laufen auch offline)
//   workshopsSave([{ owner, version, data }]) -> [{ owner, version }] (nur die gespeicherten, falsche Version = übersprungen)
//   workshopApply(id, { version, port, data, gold, take, give, message })
//        -> { profile, port, workshop: { data, version }, message }
//        Werkstätten speichern und dabei in einer Transaktion Gold abziehen (gold < 0:
//        auszahlen, z. B. aus der Kasse des Verwalters) und Ware
//        bewegen. Was erlaubt ist, entscheidet der Server (src/craft/workshop.js).
//        take/give: { store: { ware: n }, hold: { ware: n } } (Hafenlager bzw. Laderaum
//        des Schiffs, das in `port` liegt). version: die gelesene Version (0 = neu bauen),
//        passt sie nicht mehr, wird nichts geändert.
//   crewApply(id, { version, data, gold, assign, release, lost, goods, message }) -> wie workshopApply
//        Mannschaft speichern, wenn sich dabei ein Schiff ändert (Migration 9). Der Spieler muss
//        dafür nicht im Hafen sein. Höchstens eines davon:
//        assign:  { ship, captain }  Schiff an einen Kapitän übergeben (captain: Nummer des Angestellten)
//        release: { ship, port, hull, rig, crew, items, goods }  zurücknehmen. items: was an Munition und
//                 Proviant jetzt an Bord ist, goods: Ladung, kommt ins Hafenlager
//        lost:    { ship }           gesunken, weg mit allem an Bord
//        goods:   { port, items }    Beute ins Hafenlager
//   charterStart(id, { id, port, gold, take, data, message }) -> { profile, port, message }
//        Auftrag an einen freien Kapitän: Gold und Ware (take wie oben) abbuchen und den Auftrag anlegen
//   charterFinish(id, { id, port, gold, goods, details }) -> Profil oder null (schon gebucht)
//        Auftrag vorbei: Gold gutschreiben, Ware ins Hafenlager in `port` legen, Auftrag löschen
//   trade, workshopApply und charterStart nehmen auch remote: true (Migration 11). Dann liegt `port` in
//        der Ferne: Das Schiff muss nicht dort sein, und bewegt wird nur das Hafenlager. Ob der Spieler
//        dort einen Verwalter hat, prüft vorher der Server (server/index.mjs).
//   charterLeg(id, { id, port, gold, goods, take, data }) -> { profile, cargo } oder null
//        Ende der Hinfahrt: bucht das Ergebnis, nimmt Ware für die Rückfahrt aus dem Lager in
//        port (höchstens, was da ist) und speichert data als Rückfahrt (Migration 10)
//   chartersAll()                         -> [{ id, owner, name, data }] (offene Aufträge, beim Serverstart)
//
// Fehler, die der Spieler sehen soll (zu wenig Gold, Schiff auf See, ...),
// haben die Eigenschaft `player` mit einem deutschen Text.
// =====================================================================

import {
  PORT_RULES, buyTotal, sellTotal, provisionsNeeded, minCrew, repairMaterial, seaworthiness,
} from '../src/port/rules.js';
import { GOODS, isCargo } from '../src/world/economy.js';
import { MAP, islandById } from '../src/world/map.js';
import { SHIP_TYPES, SHIP_RULES, randomShipName } from '../src/config/schiffe.js';

/** Fehler mit Meldung für den Spieler */
export function playerError(text) {
  const err = new Error(text);
  err.player = text;
  return err;
}

const NOT_ABOARD = 'Dein Schiff liegt in einem anderen Hafen, von hier geht nur das Hafenlager.';
const total = items => Object.values(items ?? {}).reduce((a, n) => a + n, 0);
const tradeText = (item, qty, gold) => `${Math.abs(qty)} × ${GOODS[item]?.name ?? item} für ${gold} Gold ${qty > 0 ? 'gekauft' : 'verkauft'}.`;

/** Parameter der Hafen-Aktionen für die SQL-Funktionen */
const PORT_RPC = {
  trade: (id, a) => ['market_trade', { p_id: id, p_item: a.item, p_qty: a.qty }],
  repair: (id, a) => ['ship_repair', { p_id: id, p_kind: a.kind, p_pct: a.pct, ...(a.need ? { p_need: a.need } : {}) }],
  load: (id, a) => ['ship_load', { p_id: id, p_item: a.item, p_qty: a.qty, p_buy: !!a.buy }],
  hire: (id, a) => ['crew_hire', { p_id: id, p_count: a.count }],
  aid: id => ['port_aid', { p_id: id }],
};

/** Aktionen der Werft für die SQL-Funktionen (Migration 6) */
const SHIP_RPC = {
  // Eigenes Baumaterial bucht ship_build (Migration 12), ohne sie siehe buildInSteps
  buy: (id, a) => [total(a.take?.store) + total(a.take?.hold) ? 'ship_build' : 'ship_buy', {
    p_id: id, p_type: a.type, p_name: a.name, p_gold: a.gold, p_max: SHIP_RULES.maxShips,
    ...(total(a.take?.store) + total(a.take?.hold) ? { p_take: a.take } : {}),
  }],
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

  /** Buchung in einer Stadt, in der das Schiff nicht liegt: Gold, Hafenlager und auf Wunsch Werkstatt oder Auftrag */
  async function remoteApply(id, { port, gold = 0, take = {}, give = {}, workshop = null, charter = null, message = null }) {
    if (total(take.hold) || total(give.hold)) throw playerError(NOT_ABOARD);
    try {
      return await rpc('remote_apply', {
        p_id: id, p_port: port, p_gold: gold, p_take: take.store ?? {}, p_give: give.store ?? {},
        p_workshop: workshop, p_charter: charter, p_message: message,
      });
    } catch (err) {
      if (err.missing) throw playerError('Der Zugriff aus der Ferne braucht die Datenbank-Migration 11 (docs/supabase.md).');
      throw err;
    }
  }

  /** Neubau mit eigenem Material ohne Migration 12: Material einzeln abbuchen, dann kaufen. Klappt etwas nicht, kommt es zurück. */
  async function buildInSteps(id, { take, port, ...args }) {
    const parts = ['store', 'hold'].flatMap(place => Object.entries(take[place] ?? {}).map(([item, qty]) => ({ place, item, qty }))), done = [];
    const move = (p, sign) => rpc('world_trade', { p_id: id, p_port: port, p_item: p.item, p_qty: sign * p.qty, p_gold: 0, p_place: p.place });
    try {
      for (const p of parts) { await move(p, -1); done.push(p); }
      return await rpc(...SHIP_RPC.buy(id, args));
    } catch (err) {
      for (const p of done) await move(p, 1);
      throw err;
    }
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
    async portAction(id, action, args = {}) {
      if (!PORT_RPC[action]) throw playerError('Unbekannte Aktion.');
      try {
        return await rpc(...PORT_RPC[action](id, args));
      } catch (err) {
        // Ohne Migration 12 kennt die Datenbank nur den alten Bedarf (1 je 10 %)
        if (err.missing && action === 'repair' && args.need) return rpc(...PORT_RPC.repair(id, { ...args, need: null }));
        throw err;
      }
    },
    startSortie: id => rpc('start_sortie', { p_id: id }),
    finishSortie: (id, ship, cond, outcome, gold, details = {}) =>
      rpc('finish_sortie', {
        p_id: id, p_ship: ship, p_hull: cond.hull, p_rig: cond.rig, p_crew: cond.crew,
        p_ammo: cond.ammo ?? {}, p_outcome: outcome, p_gold: gold, p_details: details,
      }),
    releaseShips: () => rpc('release_ships', {}),
    trade: (id, { port, item, qty, gold, place, remote = false }) => remote
      ? remoteApply(id, { port, gold: qty > 0 ? gold : -gold, [qty > 0 ? 'give' : 'take']: { store: { [item]: Math.abs(qty) } }, message: tradeText(item, qty, gold) })
      : rpc('world_trade', { p_id: id, p_port: port, p_item: item, p_qty: qty, p_gold: gold, p_place: place }),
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
    async prizeShip(id, { key, type, name, port, cond, goods = {}, gold = 0 }) {
      try {
        return await rpc('ship_prize', {
          p_id: id, p_key: key, p_type: type, p_name: name, p_port: port, p_hull: cond.hull, p_rig: cond.rig, p_crew: cond.crew,
          p_goods: goods, p_gold: gold, p_max: SHIP_RULES.maxShips,
        });
      } catch (err) {
        if (!err.missing) throw err;
        const { profile } = await remoteApply(id, { port, gold: -gold, give: { store: goods } });
        return { profile, kept: false, gold };
      }
    },
    async setHome(id, port) {
      const { error } = await db.from('players').update({ home_port: port }).eq('id', id);
      if (error) throw new Error(`players: ${error.message}`);
    },
    async shipAction(id, action, args = {}) {
      if (!Object.hasOwn(SHIP_RPC, action)) throw playerError('Unbekannte Aktion.');
      const [fn, params] = SHIP_RPC[action](id, args);
      try {
        return await rpc(fn, params);
      } catch (err) {
        if (!err.missing || fn !== 'ship_build') throw err;
        return buildInSteps(id, args);
      }
    },
    workshopGet: id => rpc('workshop_get', { p_id: id }),
    workshopApply: (id, { version, port, data, gold = 0, take = {}, give = {}, message = null, remote = false }) => remote
      ? remoteApply(id, { port, gold, take, give, workshop: { version, data }, message })
      : rpc('workshop_apply', {
        p_id: id, p_version: version, p_port: port, p_data: data, p_gold: gold,
        p_take: take, p_give: give, p_message: message,
      }),
    crewApply: (id, { version, data, gold = 0, message = null, assign, release, lost, goods }) =>
      rpc('crew_apply', { p_id: id, p_version: version, p_data: data, p_gold: gold, p_change: { assign, release, lost, goods }, p_message: message }),
    workshopsAll: async () => (await rpc('workshops_all', {})) ?? [],
    workshopsSave: async rows => (await rpc('workshops_save', { p_rows: rows })) ?? [],
    charterStart: (id, { id: charter, port, gold, take = {}, data, message = null, remote = false }) => remote
      ? remoteApply(id, { port, gold, take, charter: { id: charter, data }, message })
      : rpc('charter_start', { p_id: id, p_charter: charter, p_port: port, p_gold: gold, p_take: take, p_data: data, p_message: message }),
    charterFinish: (id, { id: charter, port, gold = 0, goods = {}, details = {} }) =>
      rpc('charter_finish', { p_id: id, p_charter: charter, p_port: port, p_gold: gold, p_goods: goods, p_details: details }),
    charterLeg: (id, { id: charter, port, gold = 0, goods = {}, take = {}, data }) =>
      rpc('charter_leg', { p_id: id, p_charter: charter, p_port: port, p_gold: gold, p_goods: goods, p_take: take, p_data: data }),
    chartersAll: async () => (await rpc('charters_all', {})) ?? [],
    /** Häfen der Karte, die in der Datenbank fehlen: Dort könnte kein angemeldeter Spieler anlegen */
    async missingPorts() {
      const { data, error } = await db.from('ports').select('id');
      if (error) throw new Error(`ports: ${error.message}`);
      return MAP.islands.filter(i => !data.some(p => p.id === i.id)).map(i => i.name);
    },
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
    insured: false, starter, captain: null, status: 'im_hafen', port, portName: portName(port) };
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

  let shipSerial = 0;
  const shipId = p => `s-${p.id}-${++shipSerial}`;
  const pay = (p, gold) => {
    if (!Number.isInteger(gold) || gold <= 0) throw playerError('Ungültiger Preis.');
    if (p.gold < gold) throw playerError(`Das kostet ${gold} Gold, du hast nur ${p.gold}.`);
    p.gold -= gold;
  };
  const shipActions = {
    buy(p, { type, name, gold, take: out = {} }) {
      const s = inPort(p);
      if (!Object.hasOwn(SHIP_TYPES, type)) throw playerError('Diesen Schiffstyp gibt es nicht.');
      if (p.ships.length >= SHIP_RULES.maxShips) throw playerError(`Mehr als ${SHIP_RULES.maxShips} Schiffe kannst du nicht besitzen. Verkauf erst eins.`);
      for (const [item, n] of Object.entries(out.store ?? {})) take(p, item, n, s.port, null);
      for (const [item, n] of Object.entries(out.hold ?? {})) take(p, item, n, null, s.id);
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
      const rest = p.ships.filter(o => o !== s && o.status === 'im_hafen' && !o.captain).reverse();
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
      if (s.captain) throw playerError('Dieses Schiff führt einer deiner Kapitäne.');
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
    repair(p, { kind, pct, need: wanted }) {
      if (kind !== 'hull' && kind !== 'rig') throw playerError('Unbekannte Reparatur.');
      const s = inPort(p), item = kind === 'hull' ? 'planken' : 'segeltuch';
      const n = Math.min(Math.max(pct | 0, 0), 100 - s[kind]);
      if (n <= 0) throw playerError('Da gibt es nichts zu reparieren.');
      const need = wanted ?? repairMaterial(n), have = Math.min(need, count(p, item, s.port, null));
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
    async trade(id, { port, item, qty, gold, place, remote = false }) {
      return transaction(id, p => {
        const s = remote ? null : inPort(p), n = Math.abs(qty | 0), name = ITEM_TYPES[item]?.[0];
        if (!name) throw playerError('Diese Ware gibt es nicht.');
        if (s ? s.port !== port : place === 'hold') throw playerError(NOT_ABOARD);
        if (!n || n > R.maxTrade) throw playerError('Bitte zwischen 1 und 1000 Stück handeln.');
        if (!Number.isInteger(gold) || gold < 0) throw playerError('Ungültiger Preis.');
        const where = place === 'hold' ? [null, s?.id] : [port, null];
        if (place === 'hold' && !isCargo(item)) throw playerError('In den Laderaum kommen nur Handelswaren.');
        if (qty > 0) {
          if (place === 'hold' && cargoAboard(p, s) + n > s.cargoCapacity) {
            throw playerError(`Im Laderaum ist nur noch Platz für ${s.cargoCapacity - cargoAboard(p, s)} Stück.`);
          }
          if (p.gold < gold) throw playerError(`Das kostet ${gold} Gold, du hast nur ${p.gold}.`);
          p.gold -= gold; add(p, item, n, ...where);
          return tradeText(item, qty, gold);
        }
        take(p, item, n, ...where);
        p.gold += gold;
        return tradeText(item, qty, gold);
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
      let next = p.ships.filter(o => o.status === 'im_hafen' && !o.captain).at(-1);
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
    async prizeShip(id, { key, type, name, port, cond, goods = {}, gold = 0 }) {
      const p = get(id), old = (p.prizes ??= {})[key];
      if (old) return { profile: profile(p), ...old };
      const kept = !!type && p.ships.length < SHIP_RULES.maxShips;
      if (kept) p.ships.push({ ...newShip(key, type, name, port), hull: cond.hull, rig: cond.rig, crew: Math.floor(cond.crew) });
      else p.gold += gold;
      for (const [item, n] of Object.entries(goods)) add(p, item, n, port, null);
      p.prizes[key] = { kept, gold: kept ? 0 : gold };
      return { profile: profile(p), ...p.prizes[key] };
    },
    async setHome(id, port) { get(id).homePort = port; },
    async shipAction(id, action, args = {}) {
      if (!Object.hasOwn(shipActions, action)) throw playerError('Unbekannte Aktion.');
      return transaction(id, p => shipActions[action](p, args));
    },
    async workshopGet(id) {
      const w = get(id).workshop;
      return w ? clone(w) : null;
    },
    async workshopApply(id, { version, port, data, gold = 0, take: out = {}, give: back = {}, message = null, remote = false }) {
      let ws;
      const res = transaction(id, p => {
        const s = remote ? null : inPort(p);
        if (s ? s.port !== port : total(out.hold) || total(back.hold)) throw playerError(s ? 'Dein Schiff liegt in einem anderen Hafen als die Werkstatt.' : NOT_ABOARD);
        const cur = p.workshop?.version ?? 0;
        if (version !== cur) {
          throw playerError(!cur ? 'Du hast noch keine Werkstatt.' : version === 0 ? 'Du hast schon eine Werkstatt.' : 'Die Werkstatt hat sich gerade geändert. Bitte noch einmal.');
        }
        if (!Number.isInteger(gold)) throw playerError('Ungültiger Preis.');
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
    async crewApply(id, { version, data, gold = 0, message = null, assign, release, lost, goods }) {
      let ws;
      const res = transaction(id, p => {
        const cur = p.workshop?.version ?? 0;
        if (version !== cur) throw playerError('Die Werkstatt hat sich gerade geändert. Bitte noch einmal.');
        if (p.gold < gold) throw playerError(`Das kostet ${gold} Gold, du hast nur ${p.gold}.`);
        p.gold -= gold;
        const captained = shipId => {
          const s = p.ships.find(o => o.id === shipId && o.captain);
          if (!s) throw playerError('Dieses Schiff führt kein Kapitän.');
          return s;
        };
        if (assign) {
          const s = p.ships.find(o => o.id === assign.ship);
          if (!s || s.captain || s.status !== 'im_hafen' || s.id === p.activeShip) throw playerError('Dieses Schiff ist nicht frei.');
          if (cargoAboard(p, s) > 0) throw playerError('Räum zuerst den Laderaum.');
          s.captain = assign.captain;
        }
        if (release) {
          const s = captained(release.ship);
          Object.assign(s, { captain: null, port: release.port, portName: portName(release.port), hull: release.hull, rig: release.rig, crew: release.crew });
          p.items = p.items.filter(i => i.ship !== s.id);
          for (const [item, n] of Object.entries(release.items)) add(p, item, n, null, s.id);
          for (const [item, n] of Object.entries(release.goods ?? {})) add(p, item, n, release.port, null);
        }
        if (lost) {
          const s = captained(lost.ship);
          p.items = p.items.filter(i => i.ship !== s.id);
          p.ships = p.ships.filter(o => o !== s);
        }
        if (goods) for (const [item, n] of Object.entries(goods.items)) add(p, item, n, goods.port, null);
        p.workshop = ws = { data: clone(data), version: cur + 1 };
        return message;
      });
      return { ...res, workshop: clone(ws) };
    },
    async workshopsAll() {
      return [...players.values()].filter(p => p.workshop).map(p => ({ owner: p.id, name: p.name, ...clone(p.workshop) }));
    },
    async workshopsSave(rows) {
      const saved = [];
      for (const { owner, version, data } of rows) {
        const p = players.get(owner);
        if (!p || (p.workshop?.version ?? 0) !== version) continue;      // 0: noch nichts gespeichert, neu anlegen
        p.workshop = { data: clone(data), version: version + 1 };
        saved.push({ owner, version: version + 1 });
      }
      return saved;
    },
    async charterStart(id, { id: charter, port, gold, take: out = {}, data, message = null, remote = false }) {
      return transaction(id, p => {
        const s = remote ? null : inPort(p);
        if (s ? s.port !== port : total(out.hold)) throw playerError(NOT_ABOARD);
        pay(p, gold);
        for (const [item, n] of Object.entries(out.store ?? {})) take(p, item, n, port, null);
        for (const [item, n] of Object.entries(out.hold ?? {})) take(p, item, n, null, s.id);
        (p.charters ??= {})[charter] = clone(data);
        return message;
      });
    },
    async charterFinish(id, { id: charter, port, gold = 0, goods = {} }) {
      const p = players.get(id);
      if (!p?.charters?.[charter]) return null;
      delete p.charters[charter];
      p.gold += gold;
      for (const [item, n] of Object.entries(goods)) add(p, item, n, port, null);
      return profile(p);
    },
    async charterLeg(id, { id: charter, port, gold = 0, goods = {}, take: want = {}, data }) {
      const p = players.get(id), old = p?.charters?.[charter];
      if (!old) return null;
      if (old.leg !== 'zurueck') {
        p.gold += gold;
        for (const [item, n] of Object.entries(goods)) add(p, item, n, port, null);
        const cargo = { ...data.cargo };
        for (const [item, n] of Object.entries(want)) {
          const have = p.items.filter(i => i.type === item && i.port === port && !i.ship).reduce((a, i) => a + i.quantity, 0), k = Math.min(n, have);
          if (k > 0) { take(p, item, k, port, null); cargo[item] = (cargo[item] ?? 0) + k; }
        }
        p.charters[charter] = clone({ ...data, cargo });
      }
      return { profile: profile(p), cargo: clone(p.charters[charter].cargo) };
    },
    async chartersAll() {
      return [...players.values()].flatMap(p => Object.entries(p.charters ?? {}).map(([id, data]) => ({ id, owner: p.id, name: p.name, data: clone(data) })));
    },
    async releaseShips() {
      let n = 0;
      for (const p of players.values()) for (const s of p.ships) if (s.status === 'auf_see') { s.status = 'im_hafen'; n++; }
      return n;
    },
  };
}
