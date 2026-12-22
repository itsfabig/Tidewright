// =====================================================================
// HAFEN im Browser: Markt, Preise, Werft und Ausrüstung. Werkstätten
// (workshop.js), Mannschaft (mannschaft.js) und Taverne (tavern.js) haben eigene Bildschirme, die von hier aus öffnen.
//
// Der Browser rechnet hier nichts Verbindliches. Er zeigt an, was der
// Server meldet, und schickt Wünsche ({ type: 'port', action, ... }).
// Preise werden mit denselben Regeln wie in der Datenbank vorab
// angezeigt (src/port/rules.js), bezahlt wird, was der Server berechnet.
// Die Oberfläche ist für Finger gebaut: große Knöpfe, eine Spalte auf
// schmalen Bildschirmen, scrollt in sich.
// =====================================================================

import {
  PORT_RULES, buyTotal, sellTotal, provisionsNeeded, minCrew, repairMaterial, seaworthiness, rationFor,
} from '../port/rules.js';
import { GOODS } from '../config/wirtschaft.js';
import { SHIP_TYPES, SHIP_RULES, insuranceCost, insurancePays, resaleValue, builtIn, insurable, freeCover, sellable } from '../config/schiffe.js';
import { createWorkshopScreen, newsView } from './workshop.js';
import { createCrewScreen, crewNews } from './mannschaft.js';
import { createTavernScreen, tavernNews } from './tavern.js';
import { titleOf, hintOf } from '../pve/daily.js';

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
const TABS = [['market', 'Markt'], ['jobs', 'Aufträge'], ['board', 'Preise'], ['yard', 'Werft'], ['equip', 'Ausrüstung']];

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

/**
 * root: leeres Element im Spielfeld, wird zum Hafen-Fenster.
 * send(msg): Nachricht an den Server. onSail(ration): Spieler will auslaufen, ration: mit Notration.
 * onClose(): Hafen-Fenster geschlossen (zurück zum Startfenster).
 * tip(): Element mit einem Hinweis über den Reitern oder null.
 */
export function createPort(root, { send, onSail, onClose, tip = () => null }) {
  let data = null;               // { profile, port, market }
  let town = null;               // Stadt, die gerade aus der Ferne offen ist (dort arbeitet ein Verwalter), null: der eigene Hafen
  let tab = 'market', qty = 10, busy = false, message = '', bad = false, sailing = false;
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
        const noRoom = cargo && !remote() && room < qty;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, m.name, m.produced ? el('em', { className: 'made', title: 'Wird auf dieser Insel hergestellt' }, ' · von hier') : null),
            el('small', {}, `${unit == null ? 'ausverkauft' : fmt(unit) + ' G'} · Lager der Insel ${fmt(m.stock)}`, trend ? el('em', { className: trend }, ` · ${trend}`) : null),
            o ? el('small', { className: 'port-order' }, `Stadtauftrag: noch ${fmt(o.left)} gesucht, +${o.bonus} G pro Stück`) : null,
            el('small', {}, remote() ? `Dein Hafenlager hier ${fmt(store)}` : cargo ? `An Bord ${fmt(hold)}${store ? ` · dein Hafenlager ${fmt(store)}` : ''}` : `Dein Hafenlager ${fmt(store)} (an Bord laden unter Ausrüstung)`)),
          el('div', { className: 'port-btns' },
            btn(o ? 'wird gesucht' : buy == null ? 'zu wenig da' : noRoom ? 'Laderaum voll' : `Kaufen ${fmt(buy)} G`,
              () => act({ action: 'trade', item: m.item, qty, place: cargo && !remote() ? 'hold' : 'store' }),
              { disabled: !!o || buy == null || buy > gold() || noRoom, cls: 'buy' }),
            btn(`Verkaufen ${fmt(sell)} G`, () => act({ action: 'trade', item: m.item, qty: -qty, place: from }),
              { disabled: !from, cls: 'sell' })));
      })));
    const p = data.port;
    return [
      el('p', { className: 'port-hint port-intro' },
        `${p.character ?? ''}. ${fmt(p.pop ?? 0)} Einwohner, Nahrung ${p.food ?? 100} %, Luxus ${p.luxury ?? 100} %. `,
        'Jede Ware liegt hier wirklich im Lager. Wenig Bestand heißt hoher Preis, und Nachschub kommt nur per Schiff.'),
      el('p', { className: 'port-hint port-load' }, remote() ? 'Dein Schiff ist nicht hier. Gekauftes kommt ins Hafenlager dieser Stadt, verkaufen kannst du, was dort liegt.' : `Laderaum: ${cargoAboard()} von ${cargoCap()} belegt. Volle Laderäume machen das Schiff etwas langsamer.`),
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

  /** Drei Tagesaufträge mit Fortschritt und Belohnung */
  function dailyView() {
    const d = data.workshop?.daily;
    if (!d?.list.length) return null;
    const here = data.port?.id;
    return el('section', { className: 'port-group' },
      el('h3', {}, 'Tagesaufträge'),
      el('p', { className: 'port-hint' }, `Jeden Tag drei neue, jeder dauert etwa 10 bis 20 Minuten. Annehmen musst du sie nicht, Siege und Bergung zählen von selbst. Neue in ${fmtLeft(d.until - serverNow())}.`),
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

  function jobsView() {
    const here = data.port?.id, cur = data.mail?.current;
    const list = [...(data.orders ?? [])].sort((a, b) => (b.port === here) - (a.port === here));
    return [
      remote() ? null : dailyView(),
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
      remote() ? null : el('section', { className: 'port-group' },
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
  const goodName = item => GOODS[item]?.name ?? item;
  const serverNow = () => Date.now() + clockOffset;
  const withData = (e, d) => { Object.assign(e.dataset, d); return e; };
  const share = (from, until) => `${Math.max(0, Math.min(100, 100 * (serverNow() - from) / Math.max(1, until - from)))}%`;

  // Eigene Bildschirme. place: null (Hafenfenster) | 'workshop' | 'crew' | 'tavern'
  const ui = {
    el, fmt, fmtLeft, btn, act, gold, count, market,
    data: () => data, busy: () => busy, render, message: () => ({ text: message, bad }), clearMessage: () => { message = ''; },
    openCrew: () => { enter('crew'); if (town) visit(null); },          // die Mannschaft gehört zum eigenen Hafen
    remote, visit,
    /** Arbeitet in dieser Stadt gerade ein Verwalter? Dann ist sie auch aus der Ferne offen */
    canVisit: id => id !== data?.port?.id && (id === data?.home || !!data?.towns.some(t => t.port === id)),
    close: () => { place = null; message = ''; render(); },
    isCargo: item => CARGO.has(GOODS[item]?.category),
    cargoRoom: () => Math.max(0, cargoCap() - cargoAboard()), cargoCap,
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
  const screens = { workshop: createWorkshopScreen(ui), crew: createCrewScreen(ui), tavern: createTavernScreen(ui) };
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
    if (place && data?.[place]) {
      const screen = screens[place].render();              // bleibt dasselbe Element, damit Bild und Scrollstand nicht springen
      if (root.firstChild !== screen || root.childNodes.length > 1) root.replaceChildren(screen);
      return;
    }
    const keep = root.querySelector('.port-body')?.scrollTop ?? 0, keepBox = root.querySelector('.port-box')?.scrollTop ?? 0;
    root.replaceChildren();
    if (remote() && (tab === 'yard' || tab === 'equip')) tab = 'market';
    if (!data) {
      root.append(el('div', { className: 'port-box' }, el('p', { className: 'port-hint' }, message || 'Hafen wird geladen …'),
        btn('Schließen', close)));
      return;
    }
    const s = ship();
    const why = seaworthiness(s, count('proviant', 'ship'));
    // Notration nur, wenn sonst alles zum Auslaufen bereit ist
    const ration = seaworthiness(s, Infinity).length ? null : rationFor({
      crew: s.crew, gold: gold(), aboard: count('proviant', 'ship'), store: count('proviant', 'port'), market: market('proviant')?.stock ?? 0,
    });
    const poor = !ration && gold() < PORT_RULES.aidGoldLimit && why.length > 0;
    const body = el('div', { className: 'port-body' },
      tab === 'market' ? marketView() : tab === 'jobs' ? jobsView() : tab === 'board' ? boardView() : tab === 'yard' ? yardView() : equipView());
    root.append(el('div', { className: 'port-box' },
      el('div', { className: 'port-head' },
        el('h2', {}, data.port?.name ?? 'Hafen'),
        el('span', { className: 'port-gold' }, `${fmt(gold())} Gold`),
        el('button', { type: 'button', className: 'port-x', ariaLabel: 'Hafen schließen', onclick: close }, '×')),
      el('div', { className: 'port-ship' }, remote() ? `${data.towns.find(t => t.port === data.port.id)?.name ?? 'Dein Verwalter'} vertritt dich hier. Dein Schiff liegt in ${portName(data.home)}.`
        : `${s.typeName} ${s.name} · Rumpf ${s.hull} % · Takelage ${s.rig} % · ${s.crew} Mann · Laderaum ${cargoAboard()}/${cargoCap()}`),
      data.forecast.length ? el('p', { className: 'port-weather' }, 'Wetter: ', data.forecast.map((f, i) => [i ? ' · ' : '',
        el(f.level >= 2 && f.ports.some(p => p.id === data.port?.id) ? 'b' : 'span', {}, forecastText(f, portName))])) : null,
      townsView(),
      remote() ? null : tip(),
      crewNews({ el, btn, act }, data.crew, ui.openCrew),
      tavernNews({ el, btn, act }, data.tavern?.news),
      newsView({ el, fmt, btn, act }, data.workshop?.news, openWorkshop),
      el('div', { className: 'port-tabs', role: 'tablist' },
        TABS.filter(([id]) => !remote() || (id !== 'yard' && id !== 'equip')).map(([id, label]) => el('button', {
          type: 'button', role: 'tab', ariaSelected: String(tab === id), className: tab === id ? 'on' : '',
          onclick: () => { tab = id; render(); root.querySelector('.port-body').scrollTop = 0; },
        }, id === 'jobs' && data.workshop?.daily?.list.some(j => j.done && !j.paid) ? `${label} ●` : label))),
      body,
      message ? el('p', { className: 'port-msg' + (bad ? ' bad' : ''), role: 'status' }, message) : null,
      el('div', { className: 'port-foot' },
        remote() ? null : why.length && !ration ? el('p', { className: 'port-why' }, 'Noch nicht seetüchtig: ', why.join(' ')) : null,
        !remote() && !why.length && ammoAboard() < gunsOf(s) * 15 ? el('p', { className: 'port-why' },
          `Wenig Munition: ${ammoAboard()} Kugeln reichen für etwa ${Math.floor(ammoAboard() / gunsOf(s))} Breitseiten. Unter Ausrüstung auffüllen.`) : null,
        poor && !remote() ? btn('Hafenbehörde um Hilfe bitten', () => act({ action: 'aid' }), { cls: 'sell', title: 'Kostenlos: flickt das Schiff bis 25 %, stellt Matrosen und Proviant' }) : null,
        ration && !remote() ? el('p', { className: 'port-why' }, 'Zu wenig Proviant, und der Markt hat nicht genug. Die Hafenbehörde gibt dir eine teure Notration, sie reicht nur für diese Ausfahrt.') : null,
        ration && !remote() ? btn(`Mit Notration auslaufen (${fmt(ration.gold)} G)`, () => { sailing = true; message = ''; render(); onSail(true); }, { disabled: sailing, cls: 'sell' }) : null,
        btn(`Werkstätten${data.workshop?.shops?.length ? ` (${data.workshop.shops.length})` : ''}`, openWorkshop, { cls: 'ws-open' }),
        data.crew && !remote() ? btn(`Mannschaft${data.crew.list.length ? ` (${data.crew.list.length})` : ''}`, ui.openCrew, { cls: 'ws-open tv-open', title: 'Verwalter, Kapitäne und Steuermann' }) : null,
        data.tavern ? btn(`Taverne${data.tavern.captains.length ? ` (${data.tavern.captains.length})` : ''}`, () => openTavern(), { cls: 'ws-open tv-open', title: 'Freie Kapitäne für eine Fahrt anheuern' }) : null,
        remote() ? btn(`Zurück nach ${portName(data.home)}`, () => visit(null), { cls: 'port-sail' }) : btn(sailing ? 'Lege ab …' : 'Auslaufen', () => { sailing = true; message = ''; render(); onSail(); },
          { disabled: why.length > 0 || sailing, cls: 'port-sail' }))));
    body.scrollTop = keep;
    root.firstChild.scrollTop = keepBox;                 // Handy quer mit vielen Nachrichten: der ganze Kasten scrollt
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
        data = { profile: msg.profile, port: msg.port, home: msg.home ?? msg.port?.id, towns: msg.towns ?? [], market: msg.market, board: msg.board, workshop: msg.workshop, crew: msg.workshop?.crew ?? null, tavern: msg.tavern, orders: msg.orders ?? [], forecast: msg.forecast ?? [], mail: msg.mail ?? null };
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
