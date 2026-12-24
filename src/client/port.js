// =====================================================================
// HAFEN im Browser: Markt, Aufträge, Werft und Ausrüstung. Lager (depot.js), Werkstätten
// (workshop.js), Mannschaft (mannschaft.js), Kaserne (kaserne.js) und Taverne (tavern.js) bringen ihre Seiten selbst mit.
//
// Aufbau: Kopf (Stadt, Schiff, Gold), Navigation mit allen Orten und
// „Auslaufen“, daneben die Seite. Kopf und Navigation bleiben immer stehen.
// Erklärungen stecken in help() und sind zugeklappt.
//
// Der Browser rechnet hier nichts Verbindliches. Er zeigt an, was der
// Server meldet, und schickt Wünsche ({ type: 'port', action, ... }).
// Preise werden mit denselben Regeln wie in der Datenbank vorab
// angezeigt (src/port/rules.js), bezahlt wird, was der Server berechnet.
// Die Oberfläche ist für Finger gebaut: große Knöpfe, eine Spalte auf
// schmalen Bildschirmen, scrollt in sich.
// =====================================================================

import {
  PORT_RULES, buyTotal, sellTotal, provisionsNeeded, minCrew, repairMaterial, seaworthiness, rationFor, yardBonus,
} from '../port/rules.js';
import { MAP, REALMS, islandById } from '../world/map.js';
import { buildQuote, canBuild } from '../port/shipyard.js';
import { depotCapacity, depotRoom, depotUsed } from '../port/depot.js';
import { GOODS, ISLANDS, MOOD, SHIP_RUM } from '../config/wirtschaft.js';
import { CONFIG, polar } from '../sim/index.js';
import { SHIP_TYPES, SHIP_RULES, insuranceCost, insurancePays, resaleValue, builtIn, insurable, freeCover, sellable } from '../config/schiffe.js';
import { createWorkshopScreen, newsView } from './workshop.js';
import { createCrewScreen, crewNews } from './mannschaft.js';
import { createBarracksScreen, troopNews } from './kaserne.js';
import { createTavernScreen, tavernNews } from './tavern.js';
import { createDepotPage } from './depot.js';
import { armySize, refitGoods, refitQuote, scrapGoods } from '../army/troops.js';
import { titleOf, hintOf } from '../pve/daily.js';
import { moodSpeed } from '../world/economy.js';
import { BOOK_RULES, SOURCES, ageText, fadeOf } from '../trade/book.js';

const fmt = n => Number(n).toLocaleString('de-DE');
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
  return e;
};
const AMMO = ['rundkugel', 'kettenkugel', 'kartaetsche'];
const CATEGORY = {
  nahrung: 'Nahrung', rohstoff: 'Rohstoffe', bauteil: 'Bauteile', handelsware: 'Handelswaren', munition: 'Munition', proviant: 'Proviant',
};
const CARGO = new Set(['nahrung', 'rohstoff', 'bauteil', 'handelsware']);
// Orte im Hafen: [id, Name, Bild]. workshop, crew, barracks und tavern sind eigene Bildschirme (screens)
const NAV = [
  ['market', 'Markt', '<path d="M4 9h16l-1.5-5h-13z"/><path d="M5 11h2v9H5zM17 11h2v9h-2zM7 14h10v6H7z"/>'],
  ['depot', 'Lager', '<path d="M3 10l9-7 9 7v11H3z"/><path class="l" d="M7 13h10M7 17h10M12 13v8"/>'],
  ['jobs', 'Aufträge', '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path class="l" d="M9 8h6M9 12h6"/>'],
  ['yard', 'Werft', '<path d="M2 13h20l-3.5 7h-13z"/><path d="M11 2v9H4.5zM13 4l5.5 7H13z"/>'],
  ['equip', 'Ausrüstung', '<circle cx="7.5" cy="16" r="4.5"/><circle cx="16.5" cy="16" r="4.5"/><circle cx="12" cy="8" r="4.5"/>'],
  ['workshop', 'Werkstätten', '<path d="M4 4h11l4 3-4 3H4z"/><path d="M8 11h4v10H8z"/>'],
  ['crew', 'Mannschaft', '<circle cx="8.5" cy="7.5" r="3.8"/><path d="M1.5 20c0-5 3-7.5 7-7.5s7 2.5 7 7.5z"/><circle cx="17" cy="9" r="2.8"/><path d="M17 13c3 0 5.5 2 5.5 6h-5c0-2.5-.8-4.3-2-5.5z"/>'],
  ['barracks', 'Kaserne', '<path d="M5 2h2v20H5z"/><path d="M8 3h12l-3 4 3 4H8z"/><path class="l" d="M11 21l8-7M19 21l-8-7"/>'],
  ['tavern', 'Taverne', '<path d="M5 7h11v14H5z"/><path class="l" d="M16 10h2.5a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H16"/><circle cx="7" cy="6" r="2.6"/><circle cx="11" cy="5" r="3"/><circle cx="14.5" cy="6.3" r="2.2"/>'],
];
const NAV_AWAY = new Set(['yard', 'equip', 'crew', 'barracks']);          // gibt es nur dort, wo das Schiff liegt

/** Restzeit als Text: 45 s, 3:05 min, 2 h 10 min */
export function fmtLeft(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Eine Zeile der Vorhersage, z. B. „Sturm in 3 min, erreicht Eichenholm in 5 min“. name(id): Hafenname */
export function forecastText(f, name) {
  const min = s => `${Math.max(1, Math.round(s / 60))} min`;
  const when = f.starts > 0 ? `${f.label} in ${min(f.starts)}` : `${f.label} noch ${min(f.ends)}`;
  const where = f.ports.map(p => (p.at <= 0 ? `jetzt vor ${name(p.id)}` : `vor ${name(p.id)} in ${min(p.at)}`));
  return `${when}, ${where.length ? where.join(', ') : `auf See bei ${name(f.near)}`}`;
}

/** Stimmung der Insel (-1 bis 1) in Worten */
export const moodName = m => (m >= 0.6 ? 'ausgelassen' : m > 0.03 ? 'gut' : m >= -0.03 ? 'ruhig' : m > -0.6 ? 'gereizt' : 'schlecht');
/** Was die Stimmung für die Werkstätten bedeutet */
export function moodEffect(m) {
  const p = Math.round((moodSpeed(m) - 1) * 100);
  return p ? `Werkstätten hier arbeiten ${Math.abs(p)} % ${p > 0 ? 'schneller' : 'langsamer'}` : 'Werkstätten hier arbeiten normal schnell';
}

/**
 * root: leeres Element im Spielfeld, wird zum Hafen-Fenster.
 * send(msg): Nachricht an den Server. onSail(ration): Spieler will auslaufen, ration: mit Notration.
 * onClose(): Hafen-Fenster geschlossen (zurück zum Startfenster).
 * tip(): Element mit einem Hinweis über den Reitern oder null.
 */
export function createPort(root, { send, onSail, onClose, tip = () => null }) {
  let data = null;               // { profile, port, market }
  let town = null;               // Stadt, die gerade aus der Ferne offen ist (dort arbeitet ein Verwalter), null: der eigene Hafen
  let tab = 'market', prices = false, filter = 'alle', qty = 10, busy = false, message = '', bad = false, sailing = false;
  let clockOffset = 0, refreshAsked = false, place = null, silent = false, queued = null, lastTouch = 0, note = '';

  root.id = 'port';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Hafen');

  const ship = () => data?.profile.ships.find(s => s.id === data.profile.activeShip) ?? data?.profile.ships[0];
  // Das Profil enthält Ware in allen Häfen und auf allen Schiffen. Hier zählt nur dieser Hafen und das aktive Schiff.
  // In einer Stadt aus der Ferne liegt das Schiff nicht, dort gibt es nur das Hafenlager.
  const remote = () => !!data?.port?.remote;
  const itemsAt = where => (data?.profile.items ?? []).filter(i => where === 'ship' ? !remote() && i.ship && i.ship === ship()?.id : i.port && i.port === data.port?.id);
  const count = (type, where) => itemsAt(where).filter(i => i.type === type).reduce((a, i) => a + i.quantity, 0);
  const market = item => data?.market.find(m => m.item === item);
  const gold = () => data?.profile.gold ?? 0;
  const ammoAboard = () => AMMO.reduce((a, t) => a + count(t, 'ship'), 0);
  const cargoAboard = () => itemsAt('ship').filter(i => CARGO.has(i.category)).reduce((a, i) => a + i.quantity, 0);
  const gunsOf = s => SHIP_TYPES[s.type]?.guns ?? 8;
  const cargoCap = () => remote() ? 0 : ship()?.cargoCapacity ?? 100;
  /** Freie Plätze im Hafenlager hier. Ohne Angabe vom Server gibt es keine Grenze. */
  const depotFree = () => data?.workshop?.depots ? depotRoom(data.workshop.depots, data.profile.items, data.port.id) : Infinity;
  /** Erlös für n Stück hier, mit Bonus aus Stadtauftrag oder Baustelle */
  const sellGold = (item, n) => { const m = market(item); return sellTotal(m, n) + (m.order ? Math.min(n, m.order.left) * m.order.bonus : 0) + yardBonus(m, n, m.empire); };

  const ask = msg => send({ type: 'port', ...msg, ...(town ? { town } : {}) });

  /** Aktion an den Server schicken, bis zur Antwort sind alle Knöpfe gesperrt */
  function act(msg) {
    if (busy) return;
    busy = true; message = ''; render();
    if (silent) { queued = msg; return; }              // stille Auffrischung läuft noch, gleich danach
    ask(msg);
  }

  /** Stadt mit Verwalter aus der Ferne öffnen, null oder der eigene Hafen: zurück zum Schiff */
  function visit(id) {
    if (busy) return;
    town = id === data?.home ? null : id;
    if (town && NAV_AWAY.has(place)) place = null;
    act({ action: 'view' });
  }

  /** Kosten einer Aktion schätzen: Material aus dem Lager, Rest vom Händler */
  function costWithMarket(item, need) {
    const fromStore = Math.min(need, count(item, 'port'));
    const m = market(item), rest = need - fromStore;
    if (!rest) return { gold: 0, fromStore, rest };
    if (!m || m.stock < rest) return { gold: Infinity, fromStore, rest };
    return { gold: buyTotal(m, rest), fromStore, rest };
  }

  const btn = (label, onclick, { disabled = false, cls = '', title = '' } = {}) =>
    el('button', { type: 'button', className: cls, disabled: busy || disabled, onclick, title }, label);

  /** Erklärung zum Aufklappen. Bleibt offen, auch wenn die Seite neu gezeichnet wird */
  const opened = new Set();
  const help = (key, ...text) => el('details', {
    className: 'port-help', open: opened.has(key), ontoggle: e => { if (e.target.open) opened.add(key); else opened.delete(key); },
  }, el('summary', { ariaLabel: 'Wie geht das?', title: 'Wie geht das?' }, '?'), el('p', {}, ...text));
  /** Auswahl aus wenigen Möglichkeiten als Knopfreihe. list: [[wert, name], ...] */
  const pick = (label, list, value, set) => el('div', { className: 'port-qty', role: 'group', ariaLabel: label },
    list.map(([v, name]) => el('button', { type: 'button', className: value === v ? 'on' : '', ariaPressed: String(value === v), onclick: () => { set(v); render(); } }, name)));

  // ---------------------------------------------------------------- Markt
  /** Oben im Markt: hier handeln oder das Handelsbuch, dazu der Laderaum */
  function marketTop() {
    return el('div', { className: 'mk-top' },
      pick('Ansicht', [[false, 'Hier handeln'], [true, 'Handelsbuch']], prices, v => { prices = v; }),
      !remote() ? meter(cargoAboard(), cargoCap(), `Laderaum ${fmt(cargoAboard())}/${fmt(cargoCap())}`)
        : depotFree() < Infinity ? meter(depotUsed(data.profile.items, data.port.id), depotCapacity(data.workshop.depots, data.port.id), `Hafenlager ${fmt(depotUsed(data.profile.items, data.port.id))}/${fmt(depotCapacity(data.workshop.depots, data.port.id))}`) : null);
  }

  /** Stimmung der Insel: Vorrat an Rum und Zigarren und was er für die Werkstätten hier bedeutet */
  function moodView() {
    const m = data.port?.mood;
    if (!m) return null;
    const trend = m.goal > m.now + 0.03 ? ', steigt' : m.goal < m.now - 0.03 ? ', sinkt' : '';
    return el('section', { className: 'port-mood' },
      el('div', { className: 'mood-text' },
        el('b', {}, `Stimmung: ${moodName(m.now)}${trend}`),
        el('small', { className: m.now < -0.03 ? 'bad' : m.now > 0.03 ? 'good' : '' }, moodEffect(m.now))),
      m.goods.map(g => el('div', { className: 'mood-good' },
        meter(g.stock, g.target * MOOD.good, `${goodName(g.item)} ${fmt(g.stock)} von ${fmt(Math.round(g.target * MOOD.good))}`),
        el('small', {}, `verbraucht ${fmt(g.perHour)} pro Stunde`))),
      help('stimmung', `Die Insel braucht Rum und Zigarren, und jede laufende Werkstatt braucht mehr davon (hier laufen gerade ${fmt(m.shops)}). Sind beide Lager voll, arbeiten alle Werkstätten bis zu ${MOOD.bonus * 100} % schneller. Fehlt eines von beiden, werden sie nach und nach bis zu ${MOOD.malus * 100} % langsamer, nur Brennerei und Tabakstube nicht. Knappe Ware ist teuer, wer jetzt liefert, verdient gut daran.`));
  }

  function marketView() {
    if (prices) return [marketTop(), boardView()];
    const p = data.port, room = remote() ? depotFree() : cargoCap() - cargoAboard();       // dahin geht der Einkauf
    const own = m => count(m.item, 'port') + (CARGO.has(m.category) ? count(m.item, 'ship') : 0);
    const cats = Object.keys(CATEGORY).filter(c => data.market.some(m => m.category === c));
    if (filter !== 'alle' && filter !== 'meine' && !cats.includes(filter)) filter = 'alle';
    const shown = filter === 'meine' ? data.market.filter(own) : data.market;
    const row = m => {
      const cargo = CARGO.has(m.category);
      const hold = cargo ? count(m.item, 'ship') : 0, store = count(m.item, 'port');
      const buy = m.stock >= qty ? buyTotal(m, qty) : null;
      const o = m.order;            // Stadtauftrag: Bonus beim Verkauf, kein Einkauf
      const sell = sellGold(m.item, qty);
      const unit = m.stock > 0 ? buyTotal(m, 1) : null;
      const trend = m.stock < m.target * 0.5 ? 'knapp' : m.stock > m.target * 1.5 ? 'reichlich' : '';
      const from = hold >= qty ? 'hold' : store >= qty ? 'store' : null;
      const noRoom = cargo && room < qty;
      const no = o ? 'wird gesucht' : buy == null ? 'zu wenig da' : noRoom ? (remote() ? 'Lager voll' : 'kein Platz') : null;
      const mine = remote() || !cargo ? (store ? `${fmt(store)} im Lager` : '') : [hold ? `${fmt(hold)} an Bord` : '', store ? `${fmt(store)} im Lager` : ''].filter(Boolean).join(', ');
      return el('div', { className: 'mk-row' },
        el('div', { className: 'mk-name' },
          el('b', {}, m.name), m.produced ? el('em', { className: 'made', title: 'Wird auf dieser Insel hergestellt' }, 'von hier') : null,
          o ? el('small', { className: 'port-order' }, `Stadtauftrag: noch ${fmt(o.left)} gesucht, +${o.bonus} G pro Stück`)
            : m.empire ? el('small', { className: 'port-order' }, `Werft am Hafen: noch ${fmt(m.empire.left)} gesucht, +${Math.round(m.empire.bonus * 100)} %`) : null),
        el('span', { className: 'mk-unit' }, unit == null ? 'ausverkauft' : `${fmt(unit)} G`),
        el('span', { className: 'mk-stock' }, fmt(m.stock), trend ? el('em', { className: trend }, ` ${trend}`) : null),
        el('span', { className: 'mk-mine' }, mine),
        no ? el('span', { className: 'mk-no' }, no)
          : btn(`${fmt(buy)} G`, () => act({ action: 'trade', item: m.item, qty, place: cargo && !remote() ? 'hold' : 'store' }),
            { disabled: buy > gold(), cls: 'buy', title: `${qty} ${m.name} kaufen` }),
        // Wer nichts davon hat, sieht nur den Preis und keinen Knopf
        own(m) ? btn(`${fmt(sell)} G`, () => act({ action: 'trade', item: m.item, qty: -qty, place: from }), { disabled: !from, cls: 'sell', title: from ? `${qty} ${m.name} verkaufen` : `Du hast weniger als ${qty}` })
          : el('span', { className: 'mk-no' }, `${fmt(sell)} G`));
    };
    return [
      marketTop(),
      help('markt', `${p.character ?? ''}. ${fmt(p.pop ?? 0)} Einwohner, Nahrung ${p.food ?? 100} %, Luxus ${p.luxury ?? 100} %. `,
        'Jede Ware liegt hier wirklich im Lager. Wenig Bestand heißt hoher Preis, und Nachschub kommt nur per Schiff. Volle Laderäume machen das Schiff etwas langsamer. Munition und Proviant kommen ins Hafenlager, an Bord lädst du sie unter Ausrüstung.'),
      moodView(),
      remote() ? el('p', { className: 'port-hint' }, 'Dein Schiff ist nicht hier. Gekauftes kommt ins Hafenlager dieser Stadt, verkaufen kannst du, was dort liegt.') : null,
      el('div', { className: 'mk-bar' },
        el('div', { className: 'mk-tools' },
          el('label', {}, 'Menge', pick('Menge', [1, 10, 50, 100].map(n => [n, String(n)]), qty, v => { qty = v; })),
          pick('Warengruppe', [['alle', 'Alle'], ['meine', 'Meine Ware'], ...cats.map(c => [c, CATEGORY[c]])], filter, v => { filter = v; })),
        el('div', { className: 'mk-row mk-head', ariaHidden: 'true' },
          el('span', {}, 'Ware'), el('span', { className: 'mk-unit' }, 'Stückpreis'), el('span', { className: 'mk-stock' }, 'Lager der Insel'), el('span', { className: 'mk-mine' }, 'Bei dir'),
          el('span', {}, `${qty} kaufen`), el('span', {}, `${qty} verkaufen`))),
      cats.filter(c => filter === 'alle' || filter === 'meine' || filter === c).map(c => [c, shown.filter(m => m.category === c)]).filter(([, list]) => list.length)
        .map(([c, list]) => el('section', { className: 'mk-group' }, el('h3', {}, CATEGORY[c]), list.map(row))),
      shown.length ? null : el('p', { className: 'port-hint' }, remote() ? 'In dieser Stadt hast du nichts im Lager.' : 'Du hast weder an Bord noch im Hafenlager etwas zu verkaufen.'),
    ];
  }

  // ---------------------------------------------------------------- Aufträge
  const portName = id => islandById(id)?.name ?? id;
  /** Wie alt ist, was der Spieler über einen Hafen weiß? */
  const ageOf = b => (b.live ? 0 : serverNow() - b.at);
  const since = b => (b.live ? 'von jetzt' : ageText(ageOf(b)));

  /** Hafen, in dem eine Ware nach dem Handelsbuch am wenigsten kostet (ohne den Zielhafen) */
  function cheapestSource(item, except) {
    let best = null;
    for (const [id, b] of Object.entries(data.board ?? {})) {
      const p = b.prices[item];
      if (id === except || p?.buy == null || !(p.stock >= 1) || data.orders.some(o => o.port === id && o.item === item)) continue;
      if (!best || p.buy < best.buy) best = { id, buy: p.buy, since: since(b) };
    }
    return best;
  }

  /** Drei Tagesaufträge mit Fortschritt und Belohnung */
  function dailyView() {
    const d = data.workshop?.daily;
    if (!d?.list.length) return null;
    const here = data.port?.id;
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Tagesaufträge'),
      help('tag', `Jeden Tag drei neue, jeder dauert etwa 10 bis 20 Minuten. Annehmen musst du sie nicht, Siege und Bergung zählen von selbst. Neue in ${fmtLeft(d.until - serverNow())}.`),
      d.list.map(j => {
        const goods = Object.entries(j.goods).map(([i, n]) => `${fmt(n)} ${goodName(i)}`).join(', ');
        const state = j.paid ? 'Abgeholt' : j.done ? 'Geschafft!' : j.goal > 1 ? `${fmt(j.n)} von ${fmt(j.goal)}` : j.on ? 'Der Händler läuft mit dir aus' : 'Offen';
        const away = j.type === 'geleit' && j.from !== here;
        return el('div', { className: 'port-row daily' + (j.paid ? ' paid' : '') },
          el('div', { className: 'port-name' },
            el('b', {}, titleOf(j)),
            el('small', { className: 'port-order' }, `${fmt(j.gold)} G und ${goods}`),
            el('small', {}, state, j.done ? '' : j.on ? ' · Bleib in seiner Nähe und halte Piraten fern.' : ` · ${hintOf(j)}`)),
          j.paid ? null : el('div', { className: 'port-btns' },
            j.done ? btn('Belohnung abholen', () => act({ action: 'daily_claim', id: j.id }), { cls: 'buy' })
              : j.type !== 'geleit' ? null
                : btn(j.on ? 'Doch nicht' : away ? `Wartet in ${portName(j.from)}` : 'Begleiten', () => act({ action: 'daily_convoy', id: j.id, on: !j.on }), { disabled: away, cls: j.on ? 'sell' : 'buy' })));
      }));
  }

  /** Baustellen des Reichs: was gebaut wird, was noch fehlt, und hier gleich liefern */
  function empireView() {
    const e = data.empire, here = data.port?.id;
    if (!e) return null;
    const sites = [...e.sites].sort((a, b) => (b.port === here) - (a.port === here));
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Die Reiche bauen'),
      help('reich', `Jedes Reich ersetzt seine verlorenen Handels- und Kriegsschiffe und braucht dafür echtes Material. Lieferst du an die Werft, bekommst du ${Math.round(e.bonus * 100)} % mehr als am Markt. Du musst nichts annehmen, wer zuerst liefert, verdient. Nach und nach kauft die Werft auch selbst auf dem Markt ein.`),
      sites.length ? sites.map(s => {
        const open = Object.entries(s.left).filter(([, n]) => n > 0), mine = s.port === here;
        const all = Object.values(s.total).reduce((a, n) => a + n, 0), left = open.reduce((a, [, n]) => a + n, 0);
        const offers = mine ? open.map(([item, n]) => {
          const hold = count(item, 'ship'), store = count(item, 'port'), k = Math.min(n, hold || store);
          return k ? { item, n: k, place: hold ? 'hold' : 'store', gold: sellTotal(market(item), k) + yardBonus(market(item), k, { left: k, bonus: e.bonus }) } : null;
        }).filter(Boolean) : [];
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, `${portName(s.port)}: ${s.ship}`),
            open.length ? el('ul', { className: 'yard-mat', ariaLabel: 'Fehlendes Material' }, open.map(([item, n]) =>
              el('li', { className: count(item, 'ship') + (mine ? count(item, 'port') : 0) ? 'own' : '' }, `${fmt(n)} ${partName(item, n)}`))) : null,
            el('small', {}, open.length ? `Das fehlt noch, ${Math.floor(100 * (all - left) / all)} % vom Material sind schon da` : `Material komplett, fertig in etwa ${Math.max(1, s.minutes ?? 1)} min`)),
          offers.length ? el('div', { className: 'port-btns' }, offers.map(o =>
            btn(`${fmt(o.n)} ${partName(o.item, o.n)} liefern, ${fmt(o.gold)} G`, () => act({ action: 'trade', item: o.item, qty: -o.n, place: o.place }), { cls: 'buy' }))) : null);
      }) : el('p', { className: 'port-hint' }, 'Gerade liegt keine Baustelle. Sobald ein Schiff eines Reichs untergeht, wird hier Material gesucht.'));
  }

  function jobsView() {
    const here = data.port?.id, cur = data.mail?.current;
    const list = [...(data.orders ?? [])].sort((a, b) => (b.port === here) - (a.port === here));
    return [
      remote() ? null : dailyView(),
      el('section', { className: 'port-group' },
        el('h3', {}, 'Stadtaufträge'),
        help('stadt', 'Diese Städte brauchen dringend Ware und zahlen einen Bonus auf den Marktpreis. Du musst nichts annehmen: Verkauf die Ware dort, bevor es ein anderer tut.'),
        list.length ? list.map(o => {
          const src = cheapestSource(o.item, o.port), there = data.board?.[o.port], sell = there?.prices[o.item]?.sell;
          const hold = count(o.item, 'ship'), store = count(o.item, 'port');
          const from = hold ? 'hold' : 'store', n = Math.min(o.left, hold || store, 1000);
          return el('div', { className: 'port-row' },
            el('div', { className: 'port-name' },
              el('b', {}, `${portName(o.port)} sucht ${fmt(o.left)} ${goodName(o.item)}`),
              el('small', { className: 'port-order' }, `${sell == null ? `Zahlt ${o.bonus} G Bonus pro Stück auf den Marktpreis, den du nicht kennst` : `Zahlt etwa ${fmt(Math.round(sell + o.bonus))} G pro Stück, davon ${o.bonus} G Bonus${there.live ? '' : ` (Preis ${since(there)})`}`} · noch ${Math.max(1, Math.round(o.seconds / 60))} min`),
              el('small', {}, src ? `Laut Handelsbuch am günstigsten in ${portName(src.id)} für ${fmt(Math.round(src.buy))} G (${src.since})` : 'In deinem Handelsbuch steht kein Hafen, der das verkauft', hold ? ` · an Bord ${fmt(hold)}` : '')),
            o.port === here ? el('div', { className: 'port-btns' },
              btn(n ? `${fmt(n)} abliefern` : 'nichts dabei', () => act({ action: 'trade', item: o.item, qty: -n, place: from }), { disabled: !n, cls: 'buy' })) : null);
        }) : el('p', { className: 'port-hint' }, 'Gerade fehlt nirgends etwas Dringendes. Schau später noch einmal vorbei.')),
      empireView(),
      remote() ? null : el('section', { className: 'port-group' },
        el('h3', {}, 'Postfahrten'),
        help('post', 'Post gibt es immer, sie braucht keinen Laderaum und kein Startgold. Wirst du unterwegs besiegt, ist sie weg.'),
        cur ? el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, `Post für ${portName(cur.to)} an Bord`),
            el('small', {}, `${fmt(cur.reward)} G, sobald du dort einläufst`)),
          el('div', { className: 'port-btns' }, btn('Zurückgeben', () => act({ action: 'mail_drop' }), { cls: 'sell' })))
          : (data.mail?.offers ?? []).map(m => el('div', { className: 'port-row' },
            el('div', { className: 'port-name' }, el('b', {}, `Nach ${portName(m.to)}`), el('small', {}, `${fmt(m.reward)} G bei Ankunft`)),
            el('div', { className: 'port-btns' }, btn('Annehmen', () => act({ action: 'mail', to: m.to }), { cls: 'buy' }))))),
    ];
  }

  // ---------------------------------------------------------------- Handelsbuch
  const makes = (id, item) => Object.hasOwn(ISLANDS[id]?.produce ?? {}, item);
  function boardView() {
    // Nach Reichen geordnet, jede Gruppe beginnt mit einer Linie
    const order = [...Object.keys(REALMS), null], groups = order.map(realm => MAP.islands.filter(i => i.realm === realm));
    const ports = groups.flat().map(i => [i.id, data.board?.[i.id] ?? null]), first = new Set(groups.map(g => g[0]?.id));
    const here = data.port?.id, items = data.market.filter(m => CARGO.has(m.category));
    const cls = (id, b) => `${id === here ? 'here ' : ''}${first.has(id) ? 'realm-start ' : ''}${b ? ['', 'old', 'older'][fadeOf(ageOf(b))] : 'unknown'}`;
    const missing = ports.filter(([, b]) => !b).length;
    return [
      help('buch', 'Preise ändern sich ständig, und du kennst nur, was du erfahren hast. Wo du anlegst, schreibst du sie auf. Wo deine Kapitäne liegen oder deine Werkstatt oder Kaserne steht, bleiben sie frisch. ',
        `Für ${BOOK_RULES.rumorGold} Gold erzählt dir der Wirt in der Taverne die Preise von jetzt aus einem anderen Hafen. In Windrose hängen am Markt die Preise aller Häfen aus, aber sie sind mindestens ${BOOK_RULES.noticeMinutes} Minuten alt.`),
      el('p', { className: 'port-hint' }, 'Kaufpreise, wie du sie zuletzt erfahren hast. Grün ist am günstigsten zum Einkaufen, gelb am besten zum Verkaufen. Alte Preise verblassen. ', el('span', { className: 'made-key' }, 'Ein Punkt heißt: wird dort hergestellt.')),
      el('div', { className: 'port-board' },
        el('table', {},
          el('thead', {},
            el('tr', {}, el('th', {}), groups.map((g, i) => g.length ? el('th', { colSpan: g.length, className: 'realm-start' }, REALMS[order[i]]?.name ?? 'Freihafen') : null)),
            el('tr', {}, el('th', {}, 'Ware'), ports.map(([id, b]) => el('th', { className: cls(id, b), title: b ? `Preise ${b.live ? 'von jetzt' : SOURCES[b.by]}` : 'Diese Preise kennst du noch nicht' },
              portName(id).replace('erbucht', 'er\u00adbucht'), el('small', {}, b ? (b.live ? 'jetzt' : since(b)) : 'unbekannt'))))),
          el('tbody', {}, items.map(m => {
            const prices = ports.map(([, b]) => b?.prices[m.item]);
            const buys = prices.map(p => p?.buy ?? Infinity), sells = prices.map(p => p?.sell ?? 0);
            const lo = Math.min(...buys), hi = Math.max(...sells);
            return el('tr', {}, el('th', {}, m.name), prices.map((p, i) => el('td', {
              className: (p && buys[i] === lo ? 'cheap ' : '') + (p && sells[i] === hi ? 'dear ' : '') + (makes(ports[i][0], m.item) ? 'made ' : '') + cls(...ports[i]),
              title: p ? `Kaufen ${fmt(p.buy ?? 0)} G, verkaufen ${fmt(p.sell)} G, Lager ${fmt(p.stock)}, ${since(ports[i][1])}` : '',
            }, !p ? '?' : p.buy == null ? '–' : fmt(Math.round(p.buy)))));
          })))),
      data.tavern ? el('div', { className: 'port-btns wide' }, btn(missing ? `In der Taverne umhören (${missing} ${missing === 1 ? 'Hafen' : 'Häfen'} unbekannt)` : 'In der Taverne umhören', () => openTavern('rumors'))) : null,
    ];
  }

  // ---------------------------------------------------------------- Werkstatt
  const goodName = item => GOODS[item]?.name ?? item;
  const serverNow = () => Date.now() + clockOffset;
  const withData = (e, d) => { Object.assign(e.dataset, d); return e; };
  const share = (from, until) => `${Math.max(0, Math.min(100, 100 * (serverNow() - from) / Math.max(1, until - from)))}%`;

  // Eigene Bildschirme. place: null (Hafenfenster) | 'workshop' | 'crew' | 'barracks' | 'tavern'
  const ui = {
    el, fmt, fmtLeft, btn, act, gold, count, market,
    data: () => data, busy: () => busy, render, message: () => ({ text: message, bad }), clearMessage: () => { message = ''; },
    openCrew: () => { enter('crew'); if (town) visit(null); },          // die Mannschaft gehört zum eigenen Hafen
    remote, visit, portName, since, ageOf,
    /** Arbeitet in dieser Stadt gerade ein Verwalter? Dann ist sie auch aus der Ferne offen */
    canVisit: id => id !== data?.port?.id && (id === data?.home || !!data?.towns.some(t => t.port === id)),
    isCargo: item => CARGO.has(GOODS[item]?.category),
    cargoRoom: () => Math.max(0, cargoCap() - cargoAboard()), cargoCap, depotFree, sellGold, help,
    openEquip: () => { tab = 'equip'; message = ''; render(); body.scrollTop = 0; },
    /** Ware hier als { ware: menge }: 'port' (Hafenlager) oder 'ship' (Laderaum) */
    goodsAt: where => itemsAt(where).reduce((o, i) => ({ ...o, [i.type]: (o[i.type] || 0) + i.quantity }), {}),
    /** Ware im eigenen Hafenlager eines beliebigen Hafens */
    goodsIn: port => (data?.profile.items ?? []).filter(i => i.port === port).reduce((o, i) => ({ ...o, [i.type]: (o[i.type] || 0) + i.quantity }), {}),
    /** Preis eines Stücks hier: 'buy' oder 'sell', null wenn ausverkauft */
    unit: (item, side) => { const p = data.board?.[data.port?.id]?.prices[item]; return side === 'buy' ? p?.buy ?? null : p ? sellTotal(market(item), 10) / 10 : null; },
    /** Countdown und Fortschritt, die tick() jede Sekunde auffrischt */
    left: (until, prefix = '') => withData(el('span', { className: 'ws-left' }, prefix + fmtLeft(until - serverNow())), { until: String(until), prefix }),
    bar: (from, until) => withData(el('div', { className: 'ws-prog' }, el('i', { style: `width:${share(from, until)}` })), { from: String(from), until: String(until) }),
  };
  const depot = createDepotPage(ui);
  const screens = { workshop: createWorkshopScreen(ui), crew: createCrewScreen(ui), barracks: createBarracksScreen(ui), tavern: createTavernScreen(ui) };
  const enter = id => { place = id; message = ''; screens[id].open(); render(); };
  const openWorkshop = () => enter('workshop'), openTavern = view => { enter('tavern'); if (view) screens.tavern.show(view); };

  /** Jede Sekunde: Countdowns weiterzählen und den Stand des Bildschirms alle paar Sekunden still nachladen */
  let ticks = 0;
  function tick() {
    if (root.hidden || !place || !data?.[place]) return;
    let expired = false;
    for (const e of root.querySelectorAll('.ws-left')) {
      const until = Number(e.dataset.until);
      e.textContent = (e.dataset.prefix || '') + fmtLeft(until - serverNow());
      if (until <= serverNow()) expired = true;
    }
    for (const e of root.querySelectorAll('.ws-prog')) e.firstChild.style.width = share(Number(e.dataset.from), Number(e.dataset.until));
    const typing = root.contains(document.activeElement) && ['INPUT', 'SELECT'].includes(document.activeElement.tagName);
    const due = ++ticks % 4 === 0 || (expired && !refreshAsked);
    if (due && !busy && !silent && !typing && performance.now() - lastTouch > 600) {
      refreshAsked = expired; silent = true;
      ask({ action: 'view' });
    }
  }
  setInterval(tick, 1000);
  root.addEventListener('pointerdown', () => { lastTouch = performance.now(); });

  // ---------------------------------------------------------------- Werft
  function yardView() {
    const s = ship();
    const per = SHIP_TYPES[s.type]?.repair ?? 1;
    const part = (kind, label, item, itemName) => {
      const now = s[kind], missing = 100 - now;
      const option = pct => {
        const need = repairMaterial(pct, per), c = costWithMarket(item, need);
        const total = c.gold + pct * PORT_RULES.labourPerPct;
        return { pct, total, need, ...c };
      };
      const small = option(Math.min(10, missing)), full = option(missing);
      const label2 = o => `${o.pct} % für ${Number.isFinite(o.total) ? fmt(o.total) + ' G' : '?'}`;
      return el('section', { className: 'port-group' },
        el('h3', {}, label),
        kind === 'rig' ? help('werft', 'Schäden aus dem Gefecht bleiben am Schiff, bis du sie hier reparieren lässt. Zum Auslaufen brauchst du mindestens 10 % Rumpf und Takelage.') : null,
        meter(now, 100, `${now} %`),
        missing > 0
          ? el('div', { className: 'port-btns wide' },
            btn(label2(small), () => act({ action: 'repair', kind, pct: small.pct }), { disabled: small.total > gold() }),
            missing > 10 ? btn(`Komplett: ${label2(full)}`, () => act({ action: 'repair', kind, pct: full.pct }), { disabled: full.total > gold(), cls: 'buy' }) : null)
          : null,
        missing > 0 && el('p', { className: 'port-hint' }, `Je 10 % braucht die Werft ${per} ${itemName} und ${PORT_RULES.labourPerPct * 10} Gold Lohn. In deinem Lager: ${fmt(count(item, 'port'))} ${itemName}, Fehlendes wird gekauft.`));
    };
    return [
      el('div', { className: 'port-cols' }, part('hull', 'Rumpf', 'planken', 'Planke(n)'), part('rig', 'Takelage', 'segeltuch', 'Segeltuch')),
      s.insured == null ? el('p', { className: 'port-why' }, 'Neue Schiffe und Versicherung brauchen die Datenbank-Migration 6 (docs/supabase.md).') : [wreckView(), insuranceView(s), fleetView(s), shopView()],
    ];
  }

  /** Geenterte Schiffe: erst herrichten, dann gehören sie zur Flotte */
  function wreckView() {
    const list = data.barracks?.wrecks ?? [], full = data.profile.ships.length >= SHIP_RULES.maxShips;
    if (!list.length) return null;
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Deine Prisen'),
      help('prisen', 'Geenterte Schiffe sind so zerschossen, dass sie nicht mehr auslaufen können. Zum Herrichten braucht die Werft gut die Hälfte von Material und Lohn eines Neubaus. Oder du lässt sie zerlegen und behältst ein paar Bauteile.'),
      list.map(w => {
        const t = SHIP_TYPES[w.type], here = w.port === data.port?.id, goods = refitGoods(w.type);
        const q = refitQuote(w.type, item => count(item, 'port') + count(item, 'ship'), market), gone = !canBuild(q);
        const why = full ? 'zu viele Schiffe' : gone ? 'Material fehlt' : q.gold > gold() ? `Herrichten kostet ${fmt(q.gold)} G` : null;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' }, el('b', {}, `${t.name} ${w.name}`),
            el('small', {}, w.paid ? 'Die Werft macht sie gerade seetüchtig.' : here ? `Zerlegen bringt ${Object.entries(scrapGoods(w.type)).map(([i, n]) => `${fmt(n)} ${partName(i, n)}`).join(', ')}.` : `Liegt in ${portName(w.port)}. Segle dorthin, um sie herzurichten.`),
            w.paid ? null : materialView({ material: goods }, q, here)),
          here && !w.paid ? el('div', { className: 'port-btns' },
            btn(why ?? `Herrichten ${fmt(q.gold)} G`, () => act({ action: 'troop_refit', id: w.id, max: Math.ceil(q.gold * 1.05) }), { disabled: !!why, cls: 'buy' }),
            btn('Zerlegen', () => act({ action: 'troop_scrap', id: w.id }), { cls: 'sell' })) : null);
      }));
  }

  function insuranceView(s) {
    const cost = insuranceCost(s.type), pays = insurancePays(s.type);
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Versicherung'),
      freeCover(s) && !s.insured ? el('p', { className: 'port-hint' }, `Dein erstes Schiff ist kostenlos versichert. Geht es verloren, bekommst du ${fmt(pays)} Gold.`)
        : s.insured ? el('p', { className: 'port-hint' }, `${s.name} ist versichert. Geht das Schiff verloren, bekommst du ${fmt(pays)} Gold.`)
        : !insurable(s) ? el('p', { className: 'port-hint' }, 'Eine geschenkte Schaluppe versichert niemand. Geht sie verloren, bekommst du eine neue.')
          : [el('p', { className: 'port-hint' }, `Wirst du besiegt, ist dein Schiff mit allem an Bord weg. Versichert bekommst du ${fmt(pays)} Gold zurück. Der Beitrag gilt bis zum Verlust, Ladung und Ausrüstung sind nicht dabei.`),
            el('div', { className: 'port-btns wide' }, btn(`${s.name} versichern (${fmt(cost)} G)`, () => act({ action: 'ship_insure' }), { disabled: cost > gold(), cls: 'buy' }))]);
  }

  function fleetView(s) {
    const ships = data.profile.ships, last = ships.filter(o => !o.captain).length < 2, cargo = cargoAboard() > 0;
    return el('section', { className: 'port-group' },
      el('h3', {}, `Deine Schiffe (${ships.length} von ${SHIP_RULES.maxShips})`),
      ships.map(o => {
        const mine = o.id === s.id, why = !sellable(o) ? 'Geschenk, nicht verkäuflich' : last ? 'dein letztes Schiff' : cargo ? 'erst Laderaum räumen' : null;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, `${o.typeName} ${o.name}`, mine ? el('em', { className: 'made' }, ' · dein Kommando') : null),
            el('small', {}, o.captain ? `Kapitän: ${data.crew?.list.find(e => String(e.id) === o.captain)?.name ?? 'angestellt'}${o.insured || freeCover(o) ? ' · versichert' : ''}` : `${o.portName} · Rumpf ${o.hull} % · Takelage ${o.rig} %${o.insured || freeCover(o) ? ' · versichert' : ''}`)),
          el('div', { className: 'port-btns' },
            mine ? btn(why ?? `Verkaufen ${fmt(resaleValue(o))} G`, () => act({ action: 'ship_sell' }), { disabled: !!why, cls: 'sell' })
              : o.captain ? btn('unter einem Kapitän', ui.openCrew, { cls: 'plain' })
              : btn(o.port === data.port?.id ? 'Übernehmen' : `Nach ${o.portName} reisen`, () => act({ action: 'ship_switch', ship: o.id }), { disabled: o.status !== 'im_hafen' })));
      }));
  }

  const partName = (item, n) => (item === 'kanone' && n > 1 ? 'Kanonen' : goodName(item));
  /** Baumaterial eines Schiffs: was da ist, was die Werft kauft und was fehlt */
  function materialView(t, q, here) {
    const chips = el('ul', { className: 'yard-mat', ariaLabel: 'Baumaterial' }, Object.entries(t.material).map(([item, n]) => {
      const own = q.own[item] ?? 0, gone = here ? q.missing[item] ?? 0 : 0;
      return el('li', { className: gone ? 'gone' : own >= n ? 'own' : '' }, `${fmt(n)} ${partName(item, n)}`,
        gone ? ` · ${fmt(gone)} ${gone > 1 ? 'fehlen' : 'fehlt'}` : own ? ` · ${own >= n ? 'hast du' : `${fmt(own)} von dir`}` : '');
    }));
    if (!here) return chips;
    const src = Object.keys(q.missing).map(item => [item, cheapestSource(item, data.port?.id)]);
    return [chips, src.length
      ? el('small', { className: 'yard-miss' }, src.map(([item, s]) => (s ? `${partName(item, 2)} gibt es in ${portName(s.id)} für ${fmt(Math.round(s.buy))} G (${s.since}).` : `In deinem Handelsbuch steht kein Hafen, der ${partName(item, 2)} verkauft.`)).join(' '))
      : el('small', {}, `Lohn ${fmt(q.labour)} G${q.market ? ` + Material über die Werft ${fmt(q.market)} G` : ', Material komplett von dir'}`)];
  }

  /** Fahrverhalten in einer Zeile. Tempo in Prozent vom Höchsttempo der Fregatte */
  function sailingText(type, t) {
    const at = deg => `${Math.round(100 * t.speed * polar(deg * Math.PI / 180, type))} %`, turn = CONFIG.hulls[type].turn;
    const agile = turn >= 1.3 ? 'sehr wendig' : turn >= 1.1 ? 'wendig' : turn >= 0.9 ? 'normal wendig' : 'träge';
    return `Tempo am Wind ${at(60)}, halber Wind ${at(95)}, vor dem Wind ${at(180)} · ${agile}`;
  }

  function shopView() {
    const full = data.profile.ships.length >= SHIP_RULES.maxShips;
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Neue Schiffe'),
      help('bau', `Jedes Schiff wird aus echtem Material gebaut. Liegt es in deinem Hafenlager oder Laderaum, zahlst du dafür nichts mehr. Was fehlt, kauft die Werft auf dem Markt dieser Insel, mit ${Math.round((SHIP_RULES.yardMarkup - 1) * 100)} % Aufschlag. Selbst liefern ist also billiger.`),
      Object.entries(SHIP_TYPES).map(([type, t]) => {
        const here = builtIn(type, data.port?.id), q = buildQuote(type, item => count(item, 'port') + count(item, 'ship'), market);
        const why = !here ? 'nicht hier' : full ? 'zu viele Schiffe' : !canBuild(q) ? 'Material fehlt' : q.gold > gold() ? `${fmt(q.gold)} G` : null;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, t.name),
            el('small', {}, `${t.guns} Kanonen je Seite · ${t.crewMax} Mann · Laderaum ${t.cargoCapacity}`),
            el('small', {}, sailingText(type, t)),
            el('small', {}, here ? t.about : `Wird nur in ${t.ports.map(portName).join(', ')} gebaut.`),
            materialView(t, q, here)),
          el('div', { className: 'port-btns' }, btn(why ?? `Bauen ${fmt(q.gold)} G`, () => act({ action: 'ship_buy', shipType: type, max: Math.ceil(q.gold * 1.05) }), { disabled: !!why, cls: 'buy' })));
      }));
  }

  // ---------------------------------------------------------------- Ausrüstung
  /** Rum im Laderaum: Die Mannschaft trinkt ihn auf See */
  function rumView(s) {
    const aboard = count('rum', 'ship'), m = market('rum'), minutes = SHIP_RUM.minutes[s.type] ?? 3;
    const n = Math.min(5, cargoCap() - cargoAboard()), cost = m && !m.order && n > 0 && m.stock >= n ? buyTotal(m, n) : null;
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Rum für die Mannschaft'),
      el('div', { className: 'port-row' },
        el('div', { className: 'port-name' },
          el('b', {}, aboard ? `${fmt(aboard)} im Laderaum, reicht für ${fmt(aboard * minutes)} min` : 'Keiner an Bord'),
          el('small', {}, `Auf See trinkt sie alle ${minutes} min 1 Rum aus dem Laderaum, auch aus deiner Handelsware. Dafür segelt das Schiff ${SHIP_RUM.speed * 100} % schneller.`)),
        el('div', { className: 'port-btns' },
          cost == null ? el('span', { className: 'mk-no' }, n > 0 ? 'hier gerade knapp' : 'kein Platz')
            : btn(`+${n} (${fmt(cost)} G)`, () => act({ action: 'trade', item: 'rum', qty: n, place: 'hold' }), { disabled: cost > gold(), cls: 'buy' }))));
  }

  function equipView() {
    const s = ship();
    const ammoAboard = AMMO.reduce((a, t) => a + count(t, 'ship'), 0);
    const ammoRoom = s.ammoCapacity - ammoAboard;
    const load = (item, n) => {
      const c = costWithMarket(item, n);
      return { n, gold: c.gold, label: c.gold ? `${fmt(c.gold)} G` : 'aus Lager' };
    };
    const crewMissing = s.crewMax - s.crew;
    const food = count('proviant', 'ship'), foodNeed = provisionsNeeded(s.crew);
    const foodRoom = Math.min(s.provisionsCapacity - food, count('proviant', 'port') + Math.floor(market('proviant')?.stock ?? 0));

    const ammoRow = item => {
      const m = market(item), aboard = count(item, 'ship'), store = count(item, 'port');
      const there = store + Math.floor(m?.stock ?? 0);           // mehr gibt es hier gerade nicht
      const add = Math.min(40, ammoRoom, there), fill = Math.min(ammoRoom, there);
      const a = load(item, add), f = load(item, fill);
      return el('div', { className: 'port-row' },
        el('div', { className: 'port-name' },
          el('b', {}, m?.name ?? item),
          el('small', {}, `An Bord ${fmt(aboard)} · im Lager ${fmt(store)}`)),
        el('div', { className: 'port-btns' },
          btn(`+${add} (${a.label})`, () => act({ action: 'load', item, qty: add, buy: true }), { disabled: add <= 0 || a.gold > gold() }),
          fill > add ? btn(`Rest +${fill} (${f.label})`, () => act({ action: 'load', item, qty: fill, buy: true }), { disabled: f.gold > gold(), cls: 'buy' }) : null,
          aboard ? btn('Ausladen', () => act({ action: 'load', item, qty: -aboard }), { cls: 'sell' }) : null));
    };

    const foodFill = load('proviant', foodRoom);
    return [
      el('div', { className: 'port-cols' }, el('section', { className: 'port-group' },
        el('h3', {}, 'Matrosen'),
        meter(s.crew, s.crewMax, `${s.crew} von ${s.crewMax} Mann`),
        el('div', { className: 'port-btns wide' },
          crewMissing > 0 ? btn(`${crewMissing} anheuern (${fmt(crewMissing * PORT_RULES.crewWage)} G)`, () => act({ action: 'hire', count: crewMissing }), { disabled: crewMissing * PORT_RULES.crewWage > gold(), cls: 'buy' }) : null),
        el('p', { className: 'port-hint' }, `Zum Auslaufen brauchst du ${minCrew(s.crewMax)} Mann.`)),
      el('section', { className: 'port-group' },
        el('h3', {}, 'Proviant'),
        meter(food, s.provisionsCapacity, `${food} von ${s.provisionsCapacity} an Bord`),
        el('div', { className: 'port-btns wide' },
          foodRoom > 0 ? btn(`Auffüllen +${foodRoom} (${foodFill.label})`, () => act({ action: 'load', item: 'proviant', qty: foodRoom, buy: true }), { disabled: foodFill.gold > gold(), cls: 'buy' }) : null),
        el('p', { className: 'port-hint' }, `Die nächste Ausfahrt verbraucht ${foodNeed}.`))),
      rumView(s),
      el('section', { className: 'port-group' },
        el('h3', {}, 'Munition'),
        help('equip', `Wenige Leute laden, segeln und pumpen langsamer, unter ${Math.round(s.crewMax * 0.12)} wird die Flagge gestrichen. Jede Ausfahrt verbraucht 1 Proviant pro angefangene ${PORT_RULES.crewPerProvision} Mann. Jede Kanone verschießt pro Breitseite eine Kugel, verschossene Kugeln sind weg.`),
        meter(ammoAboard, s.ammoCapacity, `${ammoAboard} von ${s.ammoCapacity} Kugeln an Bord`),
        AMMO.map(ammoRow),
        el('p', { className: 'port-hint' }, `Eine volle Breitseite braucht ${gunsOf(s)} Kugeln.`)),
    ];
  }

  const meter = (v, max, label) => el('div', { className: 'port-meter', role: 'meter', ariaValueNow: String(v), ariaValueMax: String(max), ariaLabel: label },
    el('i', { style: `width:${Math.max(0, Math.min(100, 100 * v / max))}%` }), el('span', {}, label));

  // ---------------------------------------------------------------- Rahmen
  // Die Teile bleiben dieselben Elemente, nur ihr Inhalt wird neu gezeichnet. So springen Bild und Scrollstand nicht.
  const head = el('div', { className: 'port-head' }), nav = el('nav', { className: 'port-nav', ariaLabel: 'Hafen' });
  const main = el('div', { className: 'port-main' }), foot = el('div', { className: 'port-foot' });
  const frame = el('div', { className: 'port-box' }, head, nav, main, foot);
  const body = el('div', { className: 'port-body' });

  function render() {
    if (root.hidden) return;
    if (!data) {
      root.replaceChildren(el('div', { className: 'port-box port-wait' }, el('p', { className: 'port-hint' }, message || 'Hafen wird geladen …'),
        btn('Schließen', close)));
      return;
    }
    if (remote() && NAV_AWAY.has(tab)) tab = 'market';
    if (root.firstChild !== frame) root.replaceChildren(frame);
    const s = ship(), why = remote() ? [] : seaworthiness(s, count('proviant', 'ship'));
    const screen = place && data[place] ? screens[place].render() : null;
    drawHead(s);
    drawNav(s, why, !!screen);
    if (screen) {
      if (main.firstChild !== screen) main.replaceChildren(screen);
      foot.replaceChildren();                           // Meldungen zeigt der Bildschirm selbst
      return;
    }
    const keep = main.firstChild === body ? body.scrollTop : 0;
    body.replaceChildren(...[
      remote() ? null : tip(),
      crewNews({ el, btn, act }, data.crew, ui.openCrew),
      troopNews({ el, btn, act }, data.barracks?.news, () => { enter('barracks'); if (town) visit(null); }),
      tavernNews({ el, btn, act }, data.tavern?.news),
      newsView({ el, fmt, btn, act }, data.workshop?.news, openWorkshop),
      tab === 'market' ? marketView() : tab === 'jobs' ? jobsView() : tab === 'yard' ? yardView() : tab === 'depot' ? depot.render() : equipView(),
    ].flat(Infinity).filter(Boolean));
    if (main.firstChild !== body) main.replaceChildren(body);
    body.scrollTop = keep;
    drawFoot(s, why);
  }

  function drawHead(s) {
    const hurt = [s.hull < 100 && `Rumpf ${s.hull} %`, s.rig < 100 && `Takelage ${s.rig} %`, s.crew < s.crewMax && `${s.crew} von ${s.crewMax} Mann`].filter(Boolean);
    head.replaceChildren(...[
      el('div', { className: 'port-title' },
        el('h2', {}, data.port?.name ?? 'Hafen'),
        el('div', { className: 'port-ship' }, remote() ? `${data.towns.find(t => t.port === data.port.id)?.name ?? 'Dein Verwalter'} vertritt dich hier. Dein Schiff liegt in ${portName(data.home)}.`
          : `${s.typeName} ${s.name}${hurt.length ? ` · ${hurt.join(' · ')}` : ', bereit'}`)),
      townsView(),
      el('span', { className: 'port-gold' }, `${fmt(gold())} Gold`),
      el('button', { type: 'button', className: 'port-x', ariaLabel: 'Hafen schließen', onclick: close }, '×'),
      data.forecast.length ? el('p', { className: 'port-weather' }, 'Wetter: ', data.forecast.map((f, i) => [i ? ' · ' : '',
        el(f.level >= 2 && f.ports.some(p => p.id === data.port?.id) ? 'b' : 'span', {}, forecastText(f, portName))]).flat()) : null,
    ].filter(Boolean));
  }

  /** Alle Orte im Hafen und „Auslaufen“. Ein roter Punkt zeigt, wo etwas zu tun ist. */
  function drawNav(s, why, away) {
    const broken = [s.hull < PORT_RULES.minHull, s.rig < PORT_RULES.minRig].filter(Boolean).length;
    const dot = {
      jobs: data.workshop?.daily?.list.some(j => j.done && !j.paid) && 'Belohnung abholen',
      yard: why.length > 0 && broken > 0 && 'Reparieren', equip: why.length > broken && 'Fehlt zum Auslaufen',
    };
    const number = { workshop: data.workshop?.shops?.length, crew: data.crew?.list.length, barracks: data.barracks && armySize(data.barracks), yard: data.barracks?.wrecks.length, tavern: data.tavern?.captains.length };
    const active = away ? place : tab;
    nav.replaceChildren(
      ...NAV.filter(([id]) => !(remote() && NAV_AWAY.has(id)) && (!screens[id] || id === 'workshop' || data[id])).map(([id, label, icon]) => {
        const b = el('button', {
          type: 'button', className: active === id ? 'on' : '', title: dot[id] || '',
          onclick: () => { if (screens[id]) enter(id); else { place = null; tab = id; message = ''; depot.reset(); render(); body.scrollTop = 0; } },
        }, el('span', {}, label), number[id] ? el('small', {}, String(number[id])) : null, dot[id] ? el('i', { className: 'port-dot' }) : null);
        if (active === id) b.setAttribute('aria-current', 'page');
        b.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`);
        return b;
      }),
      remote() ? btn('Zum Schiff', () => { place = null; visit(null); }, { cls: 'port-sail fern', title: `Zurück nach ${portName(data.home)}` })
        : btn(sailing ? 'Lege ab …' : 'Auslaufen', () => { sailing = true; message = ''; render(); onSail(); }, { disabled: why.length > 0 || sailing, cls: 'port-sail', title: why.join(' ') }));
  }

  /** Unter der Seite: Meldung der letzten Aktion und was vor dem Auslaufen noch fehlt */
  function drawFoot(s, why) {
    // Notration nur, wenn sonst alles zum Auslaufen bereit ist
    const ration = remote() || seaworthiness(s, Infinity).length ? null : rationFor({
      crew: s.crew, gold: gold(), aboard: count('proviant', 'ship'), store: count('proviant', 'port'), market: market('proviant')?.stock ?? 0,
    });
    const poor = !ration && gold() < PORT_RULES.aidGoldLimit && why.length > 0;
    foot.replaceChildren(...[
      message ? el('p', { className: 'port-msg' + (bad ? ' bad' : ''), role: 'status' }, message) : null,
      why.length && !ration ? el('p', { className: 'port-why' }, 'Noch nicht seetüchtig: ', why.join(' ')) : null,
      !remote() && !why.length && ammoAboard() < gunsOf(s) * 15 ? el('p', { className: 'port-why' },
        `Wenig Munition: ${ammoAboard()} Kugeln reichen für etwa ${Math.floor(ammoAboard() / gunsOf(s))} Breitseiten. Unter Ausrüstung auffüllen.`) : null,
      poor ? btn('Hafenbehörde um Hilfe bitten', () => act({ action: 'aid' }), { cls: 'sell', title: 'Kostenlos: flickt das Schiff bis 25 %, stellt Matrosen und Proviant' }) : null,
      ration ? el('p', { className: 'port-why' }, 'Zu wenig Proviant, und der Markt hat nicht genug. Die Hafenbehörde gibt dir eine teure Notration, sie reicht nur für diese Ausfahrt.') : null,
      ration ? btn(`Mit Notration auslaufen (${fmt(ration.gold)} G)`, () => { sailing = true; message = ''; render(); onSail(true); }, { disabled: sailing, cls: 'sell' }) : null,
    ].filter(Boolean));
  }

  /** Der eigene Hafen und die Städte mit Verwalter, zwischen denen man hier wechselt */
  function townsView() {
    const away = data.towns.filter(t => t.port !== data.home);
    if (!away.length && !remote()) return null;
    return el('div', { className: 'port-towns', role: 'group', ariaLabel: 'Deine Städte' },
      [{ port: data.home }, ...away].map(t => el('button', {
        type: 'button', className: t.port === data.port.id ? 'on' : '', ariaPressed: String(t.port === data.port.id), disabled: busy,
        title: t.name ? `${t.name} vertritt dich hier` : 'Hier liegt dein Schiff', onclick: () => { if (t.port !== data.port.id) visit(t.port); },
      }, portName(t.port), el('small', {}, t.name ? 'Verwalter' : 'dein Schiff'))));
  }

  /** Hafenfenster öffnen und neu laden. text: Meldung, die auch nach dem Laden stehen bleibt */
  function open(text = '') {
    root.hidden = false; sailing = false; message = note = text; bad = false; place = null; town = null; silent = false; queued = null;
    render();
    busy = false;
    ask({ action: 'view' });
  }

  /** Hafenfenster schließen. silent: ohne Rückmeldung (z. B. beim Auslaufen) */
  function close(silent = false) {
    root.hidden = true;
    if (silent !== true) onClose?.();
  }

  return {
    open, close,
    get isOpen() { return !root.hidden; },
    /** Antwort des Servers auf eine Hafen-Anfrage */
    handle(msg) {
      const quiet = silent && !queued;
      silent = false;
      if (queued) {                                  // Antwort der stillen Auffrischung, jetzt die wartende Aktion
        const next = queued; queued = null;
        ask(next);
        return;
      }
      if (msg.left && town) {                        // der Verwalter ist weg: zurück in den eigenen Hafen
        town = null; place = null; note = msg.error; busy = true;
        ask({ action: 'view' });
        return;
      }
      if (quiet) {                                   // nur neue Daten, die letzte Meldung bleibt stehen
        if (msg.error) return;
        msg = { ...msg, message };
      }
      busy = false;
      if (msg.error) { message = msg.error; bad = true; }
      else {
        data = { profile: msg.profile, port: msg.port, home: msg.home ?? msg.port?.id, towns: msg.towns ?? [], market: msg.market, board: msg.board, workshop: msg.workshop, crew: msg.workshop?.crew ?? null, barracks: msg.workshop?.troops ?? null, army: msg.army ?? null, tavern: msg.tavern, orders: msg.orders ?? [], empire: msg.empire ?? null, forecast: msg.forecast ?? [], mail: msg.mail ?? null };
        if (msg.workshop?.now) clockOffset = msg.workshop.now - Date.now();
        refreshAsked = false;
        message = msg.message || note; note = ''; if (!quiet) bad = false;
      }
      render();
    },
    /** Stand still nachladen (etwas ist anderswo passiert) */
    refresh() {
      if (root.hidden) return;
      if (busy || silent) { setTimeout(this.refresh.bind(this), 500); return; }     // erst die laufende Anfrage abwarten
      silent = true;
      ask({ action: 'view' });
    },
    /** Verbindung weg: Knöpfe sperren, nach dem Wiederverbinden öffnet open() neu */
    offline() {
      if (root.hidden) return;
      busy = true; bad = true; message = 'Verbindung verloren, verbinde neu …';
      render();
    },
    /** Auslaufen abgelehnt (z. B. Platz besetzt) */
    sailFailed(text) { sailing = false; message = text; bad = true; render(); },
    /** Profil hat sich anderswo geändert (z. B. nach dem Gefecht) */
    setProfile(profile) { if (data && profile) { data.profile = profile; render(); } },
  };
}
