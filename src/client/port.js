// =====================================================================
// HAFEN im Browser: Markt, Auktionshaus, Preise, Werkstatt, Werft und Ausrüstung.
//
// Der Browser rechnet hier nichts Verbindliches. Er zeigt an, was der
// Server meldet, und schickt Wünsche ({ type: 'port', action, ... }).
// Preise werden mit denselben Regeln wie in der Datenbank vorab
// angezeigt (src/port/rules.js), bezahlt wird, was der Server berechnet.
// Die Oberfläche ist für Finger gebaut: große Knöpfe, eine Spalte auf
// schmalen Bildschirmen, scrollt in sich.
// =====================================================================

import {
  PORT_RULES, buyTotal, sellTotal, provisionsNeeded, minCrew, repairMaterial, seaworthiness,
} from '../port/rules.js';
import { GOODS } from '../config/wirtschaft.js';
import { SHIP_TYPES, SHIP_RULES, insuranceCost, insurancePays, resaleValue, builtIn, insurable, sellable } from '../config/schiffe.js';
import { AUCTION } from '../config/wirtschaft.js';
import { listingFee, salesTax, npcLimit } from '../port/auction.js';
import * as WS from '../craft/workshop.js';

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
const TABS = [['market', 'Markt'], ['auction', 'Auktionshaus'], ['jobs', 'Aufträge'], ['board', 'Preise'], ['workshop', 'Werkstatt'], ['yard', 'Werft'], ['equip', 'Ausrüstung']];

/** Restzeit als Text: 45 s, 3:05 min, 2 h 10 min */
export function fmtLeft(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * root: leeres Element im Spielfeld, wird zum Hafen-Fenster.
 * send(msg): Nachricht an den Server. onSail(): Spieler will auslaufen.
 * onClose(): Hafen-Fenster geschlossen (zurück zum Startfenster).
 * tip(): Element mit einem Hinweis über den Reitern oder null.
 */
export function createPort(root, { send, onSail, onClose, tip = () => null }) {
  let data = null;               // { profile, port, market }
  let tab = 'market', qty = 10, busy = false, message = '', bad = false, sailing = false;
  let ahKind = 'sell', ahItem = '', ahQty = 10, ahPrice = 0;      // Formular im Auktionshaus
  let batches = 5, noticeText = '', clockOffset = 0, refreshAsked = false;

  root.id = 'port';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Hafen');

  const ship = () => data?.profile.ships.find(s => s.id === data.profile.activeShip) ?? data?.profile.ships[0];
  const count = (type, where) => (data?.profile.items ?? [])
    .filter(i => i.type === type && (where === 'ship' ? i.ship : i.port)).reduce((a, i) => a + i.quantity, 0);
  const market = item => data?.market.find(m => m.item === item);
  const gold = () => data?.profile.gold ?? 0;
  const ammoAboard = () => AMMO.reduce((a, t) => a + count(t, 'ship'), 0);
  const cargoAboard = () => (data?.profile.items ?? []).filter(i => i.ship && CARGO.has(i.category)).reduce((a, i) => a + i.quantity, 0);
  const gunsOf = s => SHIP_TYPES[s.type]?.guns ?? 8;
  const cargoCap = () => ship()?.cargoCapacity ?? 100;

  /** Aktion an den Server schicken, bis zur Antwort sind alle Knöpfe gesperrt */
  function act(msg) {
    if (busy) return;
    busy = true; message = ''; render();
    send({ type: 'port', ...msg });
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

  // ---------------------------------------------------------------- Markt
  function marketView() {
    const groups = {};
    for (const m of data.market) (groups[m.category] ||= []).push(m);
    const room = cargoCap() - cargoAboard();
    const qtyPick = el('div', { className: 'port-qty', role: 'group', ariaLabel: 'Menge' },
      el('span', {}, 'Menge'),
      [1, 10, 50, 100].map(n => el('button', {
        type: 'button', className: qty === n ? 'on' : '', ariaPressed: String(qty === n),
        onclick: () => { qty = n; render(); },
      }, String(n))));
    const rows = Object.keys(CATEGORY).filter(c => groups[c]).map(cat => el('section', { className: 'port-group' },
      el('h3', {}, CATEGORY[cat]),
      groups[cat].map(m => {
        const cargo = CARGO.has(m.category);
        const hold = cargo ? count(m.item, 'ship') : 0, store = count(m.item, 'port');
        const buy = m.stock >= qty ? buyTotal(m, qty) : null;
        const o = m.order;            // Stadtauftrag: Bonus beim Verkauf, kein Einkauf
        const sell = sellTotal(m, qty) + (o ? Math.min(qty, o.left) * o.bonus : 0);
        const unit = m.stock > 0 ? buyTotal(m, 1) : null;
        const trend = m.stock < m.target * 0.5 ? 'knapp' : m.stock > m.target * 1.5 ? 'reichlich' : '';
        const from = hold >= qty ? 'hold' : store >= qty ? 'store' : null;
        const noRoom = cargo && room < qty;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, m.name, m.produced ? el('em', { className: 'made', title: 'Wird auf dieser Insel hergestellt' }, ' · von hier') : null),
            el('small', {}, `${unit == null ? 'ausverkauft' : fmt(unit) + ' G'} · Lager der Insel ${fmt(m.stock)}`, trend ? el('em', { className: trend }, ` · ${trend}`) : null),
            o ? el('small', { className: 'port-order' }, `Stadtauftrag: noch ${fmt(o.left)} gesucht, +${o.bonus} G pro Stück`) : null,
            el('small', {}, cargo ? `An Bord ${fmt(hold)}${store ? ` · dein Hafenlager ${fmt(store)}` : ''}` : `Dein Hafenlager ${fmt(store)} (an Bord laden unter Ausrüstung)`)),
          el('div', { className: 'port-btns' },
            btn(o ? 'wird gesucht' : buy == null ? 'zu wenig da' : noRoom ? 'Laderaum voll' : `Kaufen ${fmt(buy)} G`,
              () => act({ action: 'trade', item: m.item, qty, place: cargo ? 'hold' : 'store' }),
              { disabled: !!o || buy == null || buy > gold() || noRoom, cls: 'buy' }),
            btn(`Verkaufen ${fmt(sell)} G`, () => act({ action: 'trade', item: m.item, qty: -qty, place: from }),
              { disabled: !from, cls: 'sell' })));
      })));
    const p = data.port;
    return [
      el('p', { className: 'port-hint port-intro' },
        `${p.character ?? ''}. ${fmt(p.pop ?? 0)} Einwohner, Nahrung ${p.food ?? 100} %, Luxus ${p.luxury ?? 100} %. `,
        'Jede Ware liegt hier wirklich im Lager. Wenig Bestand heißt hoher Preis, und Nachschub kommt nur per Schiff.'),
      el('p', { className: 'port-hint' }, `Laderaum: ${cargoAboard()} von ${cargoCap()} belegt. Volle Laderäume machen das Schiff etwas langsamer.`),
      qtyPick, rows,
    ];
  }

  // ---------------------------------------------------------------- Aufträge
  const portName = id => data.board?.[id]?.name ?? id;

  /** Hafen, in dem eine Ware gerade am wenigsten kostet (ohne den Zielhafen) */
  function cheapestSource(item, except) {
    let best = null;
    for (const [id, b] of Object.entries(data.board ?? {})) {
      const p = b.prices[item];
      if (id === except || p?.buy == null || !(p.stock >= 1) || data.orders.some(o => o.port === id && o.item === item)) continue;
      if (!best || p.buy < best.buy) best = { id, buy: p.buy };
    }
    return best;
  }

  function jobsView() {
    const here = data.port?.id, cur = data.mail?.current;
    const list = [...(data.orders ?? [])].sort((a, b) => (b.port === here) - (a.port === here));
    return [
      el('section', { className: 'port-group' },
        el('h3', {}, 'Stadtaufträge'),
        el('p', { className: 'port-hint' }, 'Diese Städte brauchen dringend Ware und zahlen einen Bonus auf den Marktpreis. Du musst nichts annehmen: Verkauf die Ware dort, bevor es ein anderer tut.'),
        list.length ? list.map(o => {
          const src = cheapestSource(o.item, o.port), sell = data.board?.[o.port]?.prices[o.item]?.sell ?? 0;
          const hold = count(o.item, 'ship'), store = count(o.item, 'port');
          const from = hold ? 'hold' : 'store', n = Math.min(o.left, hold || store, 1000);
          return el('div', { className: 'port-row' },
            el('div', { className: 'port-name' },
              el('b', {}, `${portName(o.port)} sucht ${fmt(o.left)} ${goodName(o.item)}`),
              el('small', { className: 'port-order' }, `Zahlt etwa ${fmt(Math.round(sell + o.bonus))} G pro Stück, davon ${o.bonus} G Bonus · noch ${Math.max(1, Math.round(o.seconds / 60))} min`),
              el('small', {}, src ? `Am günstigsten in ${portName(src.id)} für ${fmt(Math.round(src.buy))} G` : 'Zurzeit nirgends zu kaufen', hold ? ` · an Bord ${fmt(hold)}` : '')),
            o.port === here ? el('div', { className: 'port-btns' },
              btn(n ? `${fmt(n)} abliefern` : 'nichts dabei', () => act({ action: 'trade', item: o.item, qty: -n, place: from }), { disabled: !n, cls: 'buy' })) : null);
        }) : el('p', { className: 'port-hint' }, 'Gerade fehlt nirgends etwas Dringendes. Schau später noch einmal vorbei.')),
      el('section', { className: 'port-group' },
        el('h3', {}, 'Postfahrten'),
        el('p', { className: 'port-hint' }, 'Post gibt es immer, sie braucht keinen Laderaum und kein Startgold. Wirst du unterwegs besiegt, ist sie weg.'),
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

  // ---------------------------------------------------------------- Auktionshaus
  const hoursText = s => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.round(s / 3600)} h`);
  /** Verkäufliche Menge: Hafenlager, bei Handelswaren auch der Laderaum */
  const offerable = item => count(item, 'port') + (CARGO.has(GOODS[item].category) ? count(item, 'ship') : 0);

  function auctionView() {
    const a = data.auction, here = data.port?.id;
    const intro = el('p', { className: 'port-hint port-intro' },
      'Hier handeln Kapitäne direkt miteinander, und du bestimmst den Preis. Auch NPC-Käufer kommen vorbei. ',
      'Ein gutes Angebot bringt mehr als der Markt, braucht aber Zeit. Verkauft wird auch, während du auf See bist.');
    if (!a) return [intro, el('p', { className: 'port-hint' }, 'Auktionshaus wird geladen …')];
    if (a.unavailable) return [intro, el('p', { className: 'port-why' }, a.unavailable)];
    return [intro, offersView(a, here), a.mine.length ? myOrdersView(a) : null, placeView(), storeView()];
  }

  /** Aufträge anderer Kapitäne in diesem Hafen */
  function offersView(a, here) {
    const local = a.orders.filter(o => o.port === here && !o.mine);
    const elsewhere = {};
    for (const o of a.orders) if (o.port !== here && !o.mine) elsewhere[o.port] = (elsewhere[o.port] ?? 0) + 1;
    const row = o => {
      const sell = o.kind === 'sell';
      const max = sell ? Math.min(o.left, Math.floor(gold() / o.price)) : Math.min(o.left, offerable(o.item));
      const m = market(o.item), unit = m && (sell ? (m.stock > 0 ? buyTotal(m, 1) : null) : sellTotal(m, 1));
      return el('div', { className: 'port-row' },
        el('div', { className: 'port-name' },
          el('b', {}, sell ? `${fmt(o.left)} ${goodName(o.item)}` : `Sucht ${fmt(o.left)} ${goodName(o.item)}`),
          el('small', {}, `${fmt(o.price)} G pro Stück · von ${o.owner}`),
          el('small', {}, unit == null ? 'Auf dem Markt ausverkauft' : `Markt hier: ${fmt(unit)} G`)),
        el('div', { className: 'port-btns' },
          [...new Set([Math.min(10, max), max])].filter(n => n > 0).map(n => btn(
            sell ? `${fmt(n)} kaufen · ${fmt(n * o.price)} G` : `${fmt(n)} liefern · ${fmt(n * o.price - salesTax(n * o.price))} G`,
            () => act({ action: 'ah_take', order: o.id, qty: n }), { cls: n === max ? 'buy' : '' })),
          max > 0 ? null : btn(sell ? 'zu wenig Gold' : 'nichts dabei', null, { disabled: true })));
    };
    const block = (kind, title, empty) => {
      const list = local.filter(o => o.kind === kind).sort((x, y) => goodName(x.item).localeCompare(goodName(y.item), 'de') || (kind === 'sell' ? x.price - y.price : y.price - x.price));
      return el('section', { className: 'port-group' }, el('h3', {}, title), list.length ? list.map(row) : el('p', { className: 'port-hint' }, empty));
    };
    return [
      block('sell', 'Angebote', 'Gerade bietet hier niemand etwas an.'),
      block('buy', 'Gesuche', 'Gerade sucht hier niemand etwas.'),
      Object.keys(elsewhere).length ? el('p', { className: 'port-hint' }, 'In anderen Häfen: ',
        Object.entries(elsewhere).map(([id, n]) => `${portName(id)} ${n}`).join(' · ')) : null,
    ];
  }

  function myOrdersView(a) {
    const STATE = { fertig: 'erledigt', abgelaufen: 'abgelaufen', zurueckgezogen: 'zurückgezogen' };
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Deine Aufträge'),
      a.mine.map(o => {
        const open = o.status === 'offen', done = o.total - o.left, sell = o.kind === 'sell';
        return el('div', { className: 'port-row' + (open ? '' : ' ws-locked') },
          el('div', { className: 'port-name' },
            el('b', {}, `${sell ? 'Angebot' : 'Gesuch'}: ${fmt(o.total)} ${goodName(o.item)} für je ${fmt(o.price)} G`),
            el('small', {}, `${portName(o.port)} · ${fmt(done)} ${sell ? 'verkauft' : 'bekommen'}${o.earned ? `, ${fmt(o.earned)} G verdient` : ''} · ${open ? `noch ${hoursText(o.seconds)}` : STATE[o.status]}`)),
          open ? el('div', { className: 'port-btns' }, btn('Zurückziehen', () => act({ action: 'ah_cancel', order: o.id }), { cls: 'sell' })) : null);
      }));
  }

  /** Formular: selbst anbieten oder suchen. Tippen ändert nur die Vorschau, damit der Fokus bleibt. */
  function placeView() {
    const sell = ahKind === 'sell';
    const items = Object.keys(GOODS).filter(i => !sell || offerable(i) > 0);
    const kinds = el('div', { className: 'port-qty', role: 'group', ariaLabel: 'Art des Auftrags' },
      [['sell', 'Anbieten'], ['buy', 'Suchen']].map(([k, label]) => el('button', {
        type: 'button', className: ahKind === k ? 'on' : '', ariaPressed: String(ahKind === k),
        onclick: () => { ahKind = k; ahPrice = 0; render(); },
      }, label)));
    const head = [el('h3', {}, 'Selbst einstellen'), kinds];
    if (!items.length) return el('section', { className: 'port-group' }, head, el('p', { className: 'port-hint' }, 'Du hast hier nichts zu verkaufen. Ware aus Laderaum und Hafenlager kannst du anbieten.'));
    if (!items.includes(ahItem)) { ahItem = items[0]; ahPrice = 0; }
    const m = market(ahItem), most = offerable(ahItem);
    const limit = Math.floor(npcLimit(m, 1));
    if (!ahPrice) ahPrice = Math.max(1, sell ? limit : Math.ceil(sellTotal(m, 1)) + 1);
    if (sell) ahQty = Math.min(ahQty, most);
    const hint = el('p', { className: 'port-hint' }), go = btn('', () => act({ action: 'ah_place', kind: ahKind, item: ahItem, qty: ahQty, price: ahPrice }), { cls: 'buy' });
    const preview = () => {
      const ok = Number.isInteger(ahQty) && Number.isInteger(ahPrice) && ahQty >= 1 && ahPrice >= 1 && ahQty <= (sell ? Math.min(most, AUCTION.maxQty) : AUCTION.maxQty) && ahPrice <= AUCTION.maxPrice;
      const total = ok ? ahQty * ahPrice : 0, fee = ok ? listingFee(ahQty, ahPrice) : 0, cost = fee + (sell ? 0 : total);
      hint.textContent = !ok ? `Bitte ganze Zahlen eingeben${sell ? `, höchstens ${fmt(most)} Stück` : ''}.`
        : sell ? `Bringt bis zu ${fmt(total - salesTax(total))} G. Der Markt zahlt für die Menge sofort ${fmt(sellTotal(m, ahQty))} G. ${ahPrice <= limit ? `NPC-Käufer zahlen zurzeit bis etwa ${fmt(limit)} G pro Stück.` : `Für NPC-Käufer ist das zu teuer, sie zahlen zurzeit bis etwa ${fmt(limit)} G.`} Gebühr jetzt: ${fmt(fee)} G.`
          : `Du hinterlegst ${fmt(total)} G und zahlst ${fmt(fee)} G Gebühr. Die Ware kommt in dein Hafenlager hier. NPCs liefern nicht, nur andere Kapitäne.`;
      go.textContent = !ok ? 'Einstellen' : cost > gold() ? 'zu wenig Gold' : `Einstellen (${fmt(cost)} G)`;
      go.disabled = busy || !ok || cost > gold();
    };
    const number = (label, value, max, set) => el('label', {}, label, el('input', {
      type: 'number', inputMode: 'numeric', min: '1', max: String(max), value: String(value),
      oninput: e => { set(Number(e.target.value)); preview(); },
    }));
    const select = el('select', { onchange: e => { ahItem = e.target.value; ahPrice = 0; ahQty = sell ? offerable(ahItem) : 10; render(); } },
      items.map(i => el('option', { value: i, selected: i === ahItem }, goodName(i) + (sell ? ` (${fmt(offerable(i))})` : ''))));
    preview();
    return el('section', { className: 'port-group' }, head,
      el('div', { className: 'ah-form' }, el('label', {}, 'Ware', select),
        number('Menge', ahQty, sell ? most : AUCTION.maxQty, v => { ahQty = v; }),
        number('Preis pro Stück', ahPrice, AUCTION.maxPrice, v => { ahPrice = v; })),
      hint, el('div', { className: 'port-btns wide' }, go),
      el('p', { className: 'port-hint' }, `Ein Auftrag läuft ${AUCTION.hours} Stunden, danach kommt der Rest zurück. Vom Erlös gehen ${AUCTION.taxPct} % ans Auktionshaus.`));
  }

  /** Umladen zwischen Hafenlager und Laderaum */
  function storeView() {
    const items = Object.keys(GOODS).filter(i => CARGO.has(GOODS[i].category) && have(i) > 0), room = cargoCap() - cargoAboard();
    if (!items.length) return null;
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Umladen'),
      el('p', { className: 'port-hint' }, `Laderaum: ${fmt(cargoAboard())} von ${fmt(cargoCap())} belegt.`),
      items.map(i => {
        const store = count(i, 'port'), hold = count(i, 'ship'), n = Math.min(store, room, 1000);
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' }, el('b', {}, goodName(i)), el('small', {}, `Hafenlager ${fmt(store)} · an Bord ${fmt(hold)}`)),
          el('div', { className: 'port-btns' },
            store ? btn(n > 0 ? `${fmt(n)} an Bord` : 'Laderaum voll', () => act({ action: 'cargo', item: i, qty: n }), { disabled: n <= 0 }) : null,
            hold ? btn(`${fmt(hold)} ins Lager`, () => act({ action: 'cargo', item: i, qty: -hold }), { cls: 'sell' }) : null));
      }));
  }

  // ---------------------------------------------------------------- Preistafel
  function boardView() {
    const ports = Object.entries(data.board ?? {});
    const items = data.market.filter(m => CARGO.has(m.category));
    const here = data.port?.id;
    return [
      el('p', { className: 'port-hint port-intro' }, 'Kaufpreise in allen Häfen (Stand jetzt). Grün ist der günstigste Hafen zum Einkaufen, gelb der beste zum Verkaufen. Bis du ankommst, können sich die Preise ändern.'),
      el('div', { className: 'port-board' },
        el('table', {},
          el('thead', {}, el('tr', {}, el('th', {}, 'Ware'), ports.map(([id, b]) => el('th', { className: id === here ? 'here' : '' }, b.name)))),
          el('tbody', {}, items.map(m => {
            const prices = ports.map(([, b]) => b.prices[m.item]);
            const buys = prices.map(p => p?.buy ?? Infinity), sells = prices.map(p => p?.sell ?? 0);
            const lo = Math.min(...buys), hi = Math.max(...sells);
            return el('tr', {}, el('th', {}, m.name), prices.map((p, i) => el('td', {
              className: (buys[i] === lo ? 'cheap ' : '') + (sells[i] === hi ? 'dear ' : '') + (ports[i][0] === here ? 'here' : ''),
              title: p ? `Kaufen ${fmt(p.buy ?? 0)} G, verkaufen ${fmt(p.sell)} G, Lager ${fmt(p.stock)}` : '',
            }, p?.buy == null ? '–' : fmt(Math.round(p.buy)))));
          })))),
    ];
  }

  // ---------------------------------------------------------------- Werkstatt
  const serverNow = () => Date.now() + clockOffset;
  const have = item => count(item, 'port') + count(item, 'ship');
  const goodName = item => GOODS[item]?.name ?? item;
  const itemsText = items => Object.entries(items).map(([i, n]) => `${n} ${goodName(i)}`).join(' + ');
  /** Countdown-Text, den tick() jede Sekunde auffrischt */
  const withData = (e, d) => { Object.assign(e.dataset, d); return e; };
  const left = (until, prefix = '') => withData(el('span', { className: 'ws-left' }, prefix + fmtLeft(until - serverNow())), { until: String(until), prefix });
  const timeBar = (started, until) => withData(el('div', { className: 'port-meter ws-bar' },
    el('i', { style: `width:${Math.min(100, 100 * (serverNow() - started) / Math.max(1, until - started))}%` })), { from: String(started), until: String(until) });

  function workshopView() {
    const w = data.workshop;
    if (!w) return [el('p', { className: 'port-hint' }, 'Werkstatt wird geladen …')];
    const intro = el('p', { className: 'port-hint port-intro' },
      'In deiner Werkstatt machst du aus Rohstoffen wertvollere Waren. Die Eingänge kommen aus deinem Hafenlager und dem Laderaum, ',
      'fertige Ware wartet im Werkstattlager. Ausbauten dauern lange, lohnen sich aber.');
    if (w.unavailable) return [intro, el('p', { className: 'port-why' }, w.unavailable)];
    if (!w.exists) {
      return [intro, el('section', { className: 'port-group' },
        el('h3', {}, 'Eigene Werkstatt'),
        el('p', { className: 'port-hint' }, `Du hast noch keine Werkstatt. Jeder Kapitän kann eine bauen, in einem Hafen seiner Wahl. Wähle mit Bedacht: Rohstoffe müssen dorthin, Ware von dort weg.`),
        el('div', { className: 'port-btns wide' },
          btn(`Hier in ${data.port?.name ?? 'diesem Hafen'} bauen (${fmt(w.buildGold)} G)`, () => act({ action: 'ws_build' }), { disabled: gold() < w.buildGold, cls: 'buy' })))];
    }
    const ws = w.data, fx = w.effects, here = ws.port === data.port?.id;
    const status = [
      el('section', { className: 'port-group' },
        el('h3', {}, `Deine Werkstatt in ${w.portName}`),
        el('p', { className: 'port-hint' },
          `Werkbänke Stufe ${ws.levels.werkbank} (${fx.slots} ${fx.slots === 1 ? 'Auftrag' : 'Aufträge'} gleichzeitig, Tempo ${Math.round(100 / fx.speed)} %) · `,
          `Lager Stufe ${ws.levels.lager} · Handwerke Stufe ${ws.levels.handwerk}`),
        Object.assign(meter(w.used, fx.capacity, `Werkstattlager ${fmt(w.used)} von ${fmt(fx.capacity)} belegt`), { className: 'port-meter ws-store' }),
        !here ? el('p', { className: 'port-why' }, `Du liegst in ${data.port?.name}. Segle nach ${w.portName}, um Aufträge zu starten oder Ware abzuholen.`) : null),
      el('section', { className: 'port-group' },
        el('h3', {}, 'Laufende Aufträge'),
        ws.jobs.length ? ws.jobs.map(j => el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, `${fmt(j.qty)} ${goodName(j.item)}`),
            el('small', {}, left(j.until, 'fertig in '))),
          timeBar(j.started, j.until)))
          : el('p', { className: 'port-hint' }, `Keine. ${fx.slots === 1 ? 'Die Werkbank ist frei.' : `Alle ${fx.slots} Werkbänke sind frei.`}`)),
      el('section', { className: 'port-group' },
        el('h3', {}, 'Werkstattlager'),
        Object.keys(ws.store).length ? Object.entries(ws.store).map(([item, n]) => {
          const cargo = CARGO.has(GOODS[item]?.category), room = cargoCap() - cargoAboard();
          return el('div', { className: 'port-row' },
            el('div', { className: 'port-name' }, el('b', {}, `${fmt(n)} ${goodName(item)}`),
              el('small', {}, `Markt hier: ${market(item)?.stock > 0 ? fmt(buyTotal(market(item), 1)) + ' G' : '–'}`)),
            el('div', { className: 'port-btns' },
              btn('Ins Hafenlager', () => act({ action: 'ws_collect', item, qty: n, place: 'store' }), { disabled: !here }),
              cargo ? btn(room >= n ? 'In den Laderaum' : `${Math.max(0, room)} in den Laderaum`, () => act({ action: 'ws_collect', item, qty: n, place: 'hold' }), { disabled: !here || room <= 0, cls: 'buy' }) : null));
        }) : el('p', { className: 'port-hint' }, 'Leer.')),
    ];
    if (!here) return [intro, status, upgradeView(w, false)];

    const free = fx.capacity - w.used, slotsFree = ws.jobs.length < fx.slots;
    const pick = el('div', { className: 'port-qty', role: 'group', ariaLabel: 'Durchgänge' },
      el('span', {}, 'Durchgänge'),
      [1, 5, 10, 25].map(n => el('button', {
        type: 'button', className: batches === n ? 'on' : '', ariaPressed: String(batches === n),
        onclick: () => { batches = n; render(); },
      }, String(n))));
    const tiers = [1, 2, 3].map(tier => el('section', { className: 'port-group' },
      el('h3', {}, `Rezepte Stufe ${tier}${tier > fx.tier ? ` (ab Handwerke Stufe ${tier})` : ''}`),
      Object.entries(WS.RECIPES).filter(([, r]) => r.tier === tier).map(([item, r]) => {
        const inputs = WS.craftInputs(item, batches), out = r.out * batches;
        const missing = Object.entries(inputs).filter(([i, n]) => have(i) < n);
        const dur = WS.craftDuration(ws, item, batches, w.timeScale);
        const m = WS.recipeMargin(item);
        const why = tier > fx.tier ? 'gesperrt' : !slotsFree ? 'Werkbank belegt' : out > free ? 'Lager zu voll' : missing.length ? 'Zutaten fehlen' : null;
        return el('div', { className: 'port-row' + (tier > fx.tier ? ' ws-locked' : '') },
          el('div', { className: 'port-name' },
            el('b', {}, `${fmt(out)} ${goodName(item)}`, el('em', { className: 'made' }, ` · ${r.craft}`)),
            el('small', {}, 'aus ', Object.entries(inputs).map(([i, n], k) => [k ? ' + ' : '',
              el('span', { className: have(i) < n ? 'ws-miss' : '' }, `${n} ${goodName(i)} (${fmt(have(i))})`)])),
            el('small', {}, `Wert zum Grundpreis ${fmt(m.value)} G statt ${fmt(m.cost)} G pro Durchgang`)),
          el('div', { className: 'port-btns' },
            btn(why ?? `Herstellen · ${fmtLeft(dur)}`, () => act({ action: 'ws_craft', item, batches }), { disabled: !!why, cls: 'buy' })));
      })));
    return [intro, status, pick, tiers, upgradeView(w, true)];
  }

  function upgradeView(w, here) {
    const ws = w.data, up = ws.upgrade;
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Ausbau'),
      up ? el('div', { className: 'port-row' },
        el('div', { className: 'port-name' },
          el('b', {}, `${WS.WORKSHOP.branches[up.branch].name} auf Stufe ${up.to}`),
          el('small', {}, left(up.until, 'fertig in '))))
        : el('p', { className: 'port-hint' }, 'Es kann immer nur ein Zweig gleichzeitig ausgebaut werden. Material kommt aus Hafenlager und Laderaum.'),
      WS.BRANCHES.map(b => {
        const def = WS.WORKSHOP.branches[b], lv = WS.nextLevel(ws, b);
        if (!lv) return el('div', { className: 'port-row' }, el('div', { className: 'port-name' }, el('b', {}, `${def.name}: Stufe ${ws.levels[b]}`), el('small', {}, 'voll ausgebaut')));
        const missing = Object.entries(lv.items ?? {}).filter(([i, n]) => have(i) < n);
        const gain = b === 'werkbank' ? `${lv.slots} ${lv.slots === 1 ? 'Auftrag' : 'Aufträge'}, Tempo ${Math.round(100 / lv.speed)} %`
          : b === 'lager' ? `${fmt(lv.capacity)} Plätze` : `Rezepte bis Stufe ${lv.tier}`;
        const why = !here ? 'nur vor Ort' : up ? 'Ausbau läuft' : lv.gold > gold() ? 'zu wenig Gold' : missing.length ? 'Material fehlt' : null;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, `${def.name}: Stufe ${ws.levels[b]} → ${ws.levels[b] + 1}`),
            el('small', {}, `${def.about}. Dann: ${gain}.`),
            el('small', {}, `${fmt(lv.gold)} G + `, Object.entries(lv.items ?? {}).map(([i, n], k) => [k ? ', ' : '',
              el('span', { className: have(i) < n ? 'ws-miss' : '' }, `${n} ${goodName(i)} (${fmt(have(i))})`)]),
              ` · Bauzeit ${fmtLeft(lv.minutes * 60000 / w.timeScale)}`)),
          el('div', { className: 'port-btns' },
            btn(why ?? 'Ausbauen', () => act({ action: 'ws_upgrade', branch: b }), { disabled: !!why, cls: 'buy' })));
      }));
  }

  /** Countdowns jede Sekunde auffrischen. Läuft ein Timer ab, holt der Browser den neuen Stand. */
  function tick() {
    if (root.hidden || tab !== 'workshop' || !data?.workshop?.exists) return;
    const now = serverNow();
    let expired = false;
    for (const e of root.querySelectorAll('.ws-left')) {
      const until = Number(e.dataset.until);
      e.textContent = (e.dataset.prefix || '') + fmtLeft(until - now);
      if (until <= now) expired = true;
    }
    for (const e of root.querySelectorAll('.ws-bar')) {
      const a = Number(e.dataset.from), b = Number(e.dataset.until);
      e.firstChild.style.width = `${Math.min(100, 100 * (now - a) / Math.max(1, b - a))}%`;
    }
    if (expired && !busy && !refreshAsked) { refreshAsked = true; busy = true; send({ type: 'port', action: 'view' }); }
  }
  setInterval(tick, 1000);

  // ---------------------------------------------------------------- Werft
  function yardView() {
    const s = ship();
    const part = (kind, label, item, itemName) => {
      const now = s[kind], missing = 100 - now;
      const option = pct => {
        const need = repairMaterial(pct), c = costWithMarket(item, need);
        const total = c.gold + pct * PORT_RULES.labourPerPct;
        return { pct, total, need, ...c };
      };
      const small = option(Math.min(10, missing)), full = option(missing);
      const label2 = o => `${o.pct} % für ${Number.isFinite(o.total) ? fmt(o.total) + ' G' : '?'}`;
      return el('section', { className: 'port-group' },
        el('h3', {}, label),
        meter(now, 100, `${now} %`),
        missing > 0
          ? el('div', { className: 'port-btns wide' },
            btn(label2(small), () => act({ action: 'repair', kind, pct: small.pct }), { disabled: small.total > gold() }),
            missing > 10 ? btn(`Komplett: ${label2(full)}`, () => act({ action: 'repair', kind, pct: full.pct }), { disabled: full.total > gold(), cls: 'buy' }) : null)
          : el('p', { className: 'port-hint' }, 'Alles in Ordnung.'),
        el('p', { className: 'port-hint' }, `Je 10 % braucht die Werft 1 ${itemName} und ${PORT_RULES.labourPerPct * 10} Gold Lohn. In deinem Lager: ${fmt(count(item, 'port'))} ${itemName}, Fehlendes wird gekauft.`));
    };
    return [
      el('p', { className: 'port-hint port-intro' }, 'Schäden aus dem Gefecht bleiben am Schiff, bis du sie hier reparieren lässt. Zum Auslaufen brauchst du mindestens 10 % Rumpf und Takelage.'),
      part('hull', 'Rumpf', 'planken', 'Planke(n)'),
      part('rig', 'Takelage', 'segeltuch', 'Segeltuch'),
      s.insured == null ? el('p', { className: 'port-why' }, 'Neue Schiffe und Versicherung brauchen die Datenbank-Migration 6 (docs/supabase.md).') : [insuranceView(s), fleetView(s), shopView()],
    ];
  }

  function insuranceView(s) {
    const cost = insuranceCost(s.type), pays = insurancePays(s.type);
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Versicherung'),
      s.insured ? el('p', { className: 'port-hint' }, `${s.name} ist versichert. Geht das Schiff verloren, bekommst du ${fmt(pays)} Gold.`)
        : !insurable(s) ? el('p', { className: 'port-hint' }, 'Eine geschenkte Schaluppe versichert niemand. Geht sie verloren, bekommst du eine neue.')
          : [el('p', { className: 'port-hint' }, `Wirst du besiegt, ist dein Schiff mit allem an Bord weg. Versichert bekommst du ${fmt(pays)} Gold zurück. Der Beitrag gilt bis zum Verlust, Ladung und Ausrüstung sind nicht dabei.`),
            el('div', { className: 'port-btns wide' }, btn(`${s.name} versichern (${fmt(cost)} G)`, () => act({ action: 'ship_insure' }), { disabled: cost > gold(), cls: 'buy' }))]);
  }

  function fleetView(s) {
    const ships = data.profile.ships, last = ships.length < 2, cargo = cargoAboard() > 0;
    return el('section', { className: 'port-group' },
      el('h3', {}, `Deine Schiffe (${ships.length} von ${SHIP_RULES.maxShips})`),
      ships.map(o => {
        const mine = o.id === s.id, why = !sellable(o) ? 'Geschenk, nicht verkäuflich' : last ? 'dein letztes Schiff' : cargo ? 'erst Laderaum räumen' : null;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, `${o.typeName} ${o.name}`, mine ? el('em', { className: 'made' }, ' · dein Kommando') : null),
            el('small', {}, `${o.portName} · Rumpf ${o.hull} % · Takelage ${o.rig} %${o.insured ? ' · versichert' : ''}`)),
          el('div', { className: 'port-btns' },
            mine ? btn(why ?? `Verkaufen ${fmt(resaleValue(o))} G`, () => act({ action: 'ship_sell' }), { disabled: !!why, cls: 'sell' })
              : btn(o.port === data.port?.id ? 'Übernehmen' : `Nach ${o.portName} reisen`, () => act({ action: 'ship_switch', ship: o.id }), { disabled: o.status !== 'im_hafen' })));
      }));
  }

  function shopView() {
    const full = data.profile.ships.length >= SHIP_RULES.maxShips;
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Neue Schiffe'),
      Object.entries(SHIP_TYPES).map(([type, t]) => {
        const here = builtIn(type, data.port?.id);
        const why = !here ? 'nicht hier' : full ? 'zu viele Schiffe' : t.price > gold() ? `${fmt(t.price)} G` : null;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, t.name),
            el('small', {}, `${t.guns} Kanonen je Seite · ${t.crewMax} Mann · Laderaum ${t.cargoCapacity} · Tempo ${Math.round(t.speed * 100)} %`),
            el('small', {}, here ? t.about : `Gibt es nur in ${t.ports.map(portName).join(' und ')}, für ${fmt(t.price)} G.`)),
          el('div', { className: 'port-btns' }, btn(why ?? `Kaufen ${fmt(t.price)} G`, () => act({ action: 'ship_buy', shipType: type }), { disabled: !!why, cls: 'buy' })));
      }));
  }

  // ---------------------------------------------------------------- Ausrüstung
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
      el('section', { className: 'port-group' },
        el('h3', {}, 'Mannschaft'),
        meter(s.crew, s.crewMax, `${s.crew} von ${s.crewMax} Mann`),
        el('div', { className: 'port-btns wide' },
          crewMissing > 0 ? btn(`${crewMissing} anheuern (${fmt(crewMissing * PORT_RULES.crewWage)} G)`, () => act({ action: 'hire', count: crewMissing }), { disabled: crewMissing * PORT_RULES.crewWage > gold(), cls: 'buy' }) : null),
        el('p', { className: 'port-hint' }, `Mindestbesatzung zum Auslaufen: ${minCrew(s.crewMax)} Mann. Wenige Leute laden, segeln und pumpen langsamer, unter ${Math.round(s.crewMax * 0.12)} wird die Flagge gestrichen.`)),
      el('section', { className: 'port-group' },
        el('h3', {}, 'Proviant'),
        meter(food, s.provisionsCapacity, `${food} von ${s.provisionsCapacity} an Bord`),
        el('div', { className: 'port-btns wide' },
          foodRoom > 0 ? btn(`Auffüllen +${foodRoom} (${foodFill.label})`, () => act({ action: 'load', item: 'proviant', qty: foodRoom, buy: true }), { disabled: foodFill.gold > gold(), cls: 'buy' }) : null),
        el('p', { className: 'port-hint' }, `Jede Ausfahrt verbraucht 1 Proviant pro angefangene ${PORT_RULES.crewPerProvision} Mann, bei deiner Mannschaft ${foodNeed}.`)),
      el('section', { className: 'port-group' },
        el('h3', {}, 'Munition'),
        meter(ammoAboard, s.ammoCapacity, `${ammoAboard} von ${s.ammoCapacity} Kugeln an Bord`),
        AMMO.map(ammoRow),
        el('p', { className: 'port-hint' }, `Jede Kanone verschießt pro Breitseite eine Kugel, eine volle Breitseite also ${gunsOf(s)}. Verschossene Kugeln sind weg.`)),
    ];
  }

  const meter = (v, max, label) => el('div', { className: 'port-meter', role: 'meter', ariaValueNow: String(v), ariaValueMax: String(max), ariaLabel: label },
    el('i', { style: `width:${Math.max(0, Math.min(100, 100 * v / max))}%` }), el('span', {}, label));

  // ---------------------------------------------------------------- Rahmen
  function render() {
    if (root.hidden) return;
    const keep = root.querySelector('.port-body')?.scrollTop ?? 0;
    root.replaceChildren();
    if (!data) {
      root.append(el('div', { className: 'port-box' }, el('p', { className: 'port-hint' }, message || 'Hafen wird geladen …'),
        btn('Schließen', close)));
      return;
    }
    const s = ship();
    const why = seaworthiness(s, count('proviant', 'ship'));
    const poor = gold() < PORT_RULES.aidGoldLimit && why.length > 0;
    const body = el('div', { className: 'port-body' },
      tab === 'market' ? marketView() : tab === 'auction' ? auctionView() : tab === 'jobs' ? jobsView() : tab === 'board' ? boardView() : tab === 'workshop' ? workshopView()
        : tab === 'yard' ? yardView() : equipView());
    root.append(el('div', { className: 'port-box' },
      el('div', { className: 'port-head' },
        el('h2', {}, data.port?.name ?? 'Hafen'),
        el('span', { className: 'port-gold' }, `${fmt(gold())} Gold`),
        el('button', { type: 'button', className: 'port-x', ariaLabel: 'Hafen schließen', onclick: close }, '×')),
      el('div', { className: 'port-ship' },
        `${s.typeName} ${s.name} · Rumpf ${s.hull} % · Takelage ${s.rig} % · ${s.crew} Mann · Laderaum ${cargoAboard()}/${cargoCap()}`),
      tip(),
      el('div', { className: 'port-tabs', role: 'tablist' },
        TABS.map(([id, label]) => el('button', {
          type: 'button', role: 'tab', ariaSelected: String(tab === id), className: tab === id ? 'on' : '',
          onclick: () => { tab = id; render(); root.querySelector('.port-body').scrollTop = 0; },
        }, label))),
      body,
      message ? el('p', { className: 'port-msg' + (bad ? ' bad' : ''), role: 'status' }, message) : null,
      el('div', { className: 'port-foot' },
        why.length ? el('p', { className: 'port-why' }, 'Noch nicht seetüchtig: ', why.join(' ')) : null,
        !why.length && ammoAboard() < gunsOf(s) * 15 ? el('p', { className: 'port-why' },
          `Wenig Munition: ${ammoAboard()} Kugeln reichen für etwa ${Math.floor(ammoAboard() / gunsOf(s))} Breitseiten. Unter Ausrüstung auffüllen.`) : null,
        poor ? btn('Hafenbehörde um Hilfe bitten', () => act({ action: 'aid' }), { cls: 'sell', title: 'Kostenlos: flickt das Schiff bis 25 %, stellt Matrosen und Proviant' }) : null,
        btn(sailing ? 'Lege ab …' : 'Auslaufen', () => { sailing = true; message = ''; render(); onSail(); },
          { disabled: why.length > 0 || sailing, cls: 'port-sail' }))));
    body.scrollTop = keep;
  }

  function open() {
    root.hidden = false; sailing = false; message = ''; bad = false;
    render();
    busy = false;
    send({ type: 'port', action: 'view' });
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
      busy = false;
      if (msg.error) { message = msg.error; bad = true; }
      else {
        data = { profile: msg.profile, port: msg.port, market: msg.market, board: msg.board, workshop: msg.workshop, orders: msg.orders ?? [], mail: msg.mail ?? null, auction: msg.auction ?? null };
        if (msg.workshop?.now) clockOffset = msg.workshop.now - Date.now();
        refreshAsked = false;
        message = msg.message || noticeText; bad = false; noticeText = '';
      }
      render();
    },
    /** Jemand hat im Auktionshaus mit uns gehandelt: neuen Stand holen, aber niemanden beim Tippen stören */
    notice({ text }) {
      if (text) { message = text; bad = false; }
      if (busy || sailing || root.querySelector('input:focus,select:focus')) return;
      noticeText = text ?? '';
      busy = true; send({ type: 'port', action: 'view' });
    },
    /** Auslaufen abgelehnt (z. B. Platz besetzt) */
    sailFailed(text) { sailing = false; message = text; bad = true; render(); },
    /** Profil hat sich anderswo geändert (z. B. nach dem Gefecht) */
    setProfile(profile) { if (data && profile) { data.profile = profile; render(); } },
  };
}
