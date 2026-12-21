// =====================================================================
// HAFEN im Browser: Markt, Werft und Ausrüstung (nur mit Konto).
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
const TABS = [['market', 'Markt'], ['board', 'Preise'], ['yard', 'Werft'], ['equip', 'Ausrüstung']];

/**
 * root: leeres Element im Spielfeld, wird zum Hafen-Fenster.
 * send(msg): Nachricht an den Server. onSail(): Spieler will auslaufen.
 * onClose(): Hafen-Fenster geschlossen (zurück zum Startfenster).
 */
export function createPort(root, { send, onSail, onClose }) {
  let data = null;               // { profile, port, market }
  let tab = 'market', qty = 10, busy = false, message = '', bad = false, sailing = false;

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
        const sell = sellTotal(m, qty);
        const unit = m.stock > 0 ? buyTotal(m, 1) : null;
        const trend = m.stock < m.target * 0.5 ? 'knapp' : m.stock > m.target * 1.5 ? 'reichlich' : '';
        const from = hold >= qty ? 'hold' : store >= qty ? 'store' : null;
        const noRoom = cargo && room < qty;
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, m.name, m.produced ? el('em', { className: 'made', title: 'Wird auf dieser Insel hergestellt' }, ' · von hier') : null),
            el('small', {}, `${unit == null ? 'ausverkauft' : fmt(unit) + ' G'} · Lager der Insel ${fmt(m.stock)}`, trend ? el('em', { className: trend }, ` · ${trend}`) : null),
            el('small', {}, cargo ? `An Bord ${fmt(hold)}${store ? ` · dein Hafenlager ${fmt(store)}` : ''}` : `Dein Hafenlager ${fmt(store)} (an Bord laden unter Ausrüstung)`)),
          el('div', { className: 'port-btns' },
            btn(buy == null ? 'zu wenig da' : noRoom ? 'Laderaum voll' : `Kaufen ${fmt(buy)} G`,
              () => act({ action: 'trade', item: m.item, qty, place: cargo ? 'hold' : 'store' }),
              { disabled: buy == null || buy > gold() || noRoom, cls: 'buy' }),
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
    ];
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
    const foodRoom = s.provisionsCapacity - food;

    const ammoRow = item => {
      const m = market(item), aboard = count(item, 'ship'), store = count(item, 'port');
      const add = Math.min(40, ammoRoom), fill = ammoRoom;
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
        el('p', { className: 'port-hint' }, 'Jede Kanone verschießt pro Breitseite eine Kugel, eine volle Breitseite also 8. Verschossene Kugeln sind weg.')),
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
      tab === 'market' ? marketView() : tab === 'board' ? boardView() : tab === 'yard' ? yardView() : equipView());
    root.append(el('div', { className: 'port-box' },
      el('div', { className: 'port-head' },
        el('h2', {}, data.port?.name ?? 'Hafen'),
        el('span', { className: 'port-gold' }, `${fmt(gold())} Gold`),
        el('button', { type: 'button', className: 'port-x', ariaLabel: 'Hafen schließen', onclick: close }, '×')),
      el('div', { className: 'port-ship' },
        `${s.typeName} ${s.name} · Rumpf ${s.hull} % · Takelage ${s.rig} % · ${s.crew} Mann · Laderaum ${cargoAboard()}/${cargoCap()}`),
      el('div', { className: 'port-tabs', role: 'tablist' },
        TABS.map(([id, label]) => el('button', {
          type: 'button', role: 'tab', ariaSelected: String(tab === id), className: tab === id ? 'on' : '',
          onclick: () => { tab = id; render(); root.querySelector('.port-body').scrollTop = 0; },
        }, label))),
      body,
      message ? el('p', { className: 'port-msg' + (bad ? ' bad' : ''), role: 'status' }, message) : null,
      el('div', { className: 'port-foot' },
        why.length ? el('p', { className: 'port-why' }, 'Noch nicht seetüchtig: ', why.join(' ')) : null,
        !why.length && ammoAboard() < 120 ? el('p', { className: 'port-why' },
          `Wenig Munition: ${ammoAboard()} Kugeln reichen für etwa ${Math.floor(ammoAboard() / 8)} Breitseiten. Unter Ausrüstung auffüllen.`) : null,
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
        data = { profile: msg.profile, port: msg.port, market: msg.market, board: msg.board };
        message = msg.message || ''; bad = false;
      }
      render();
    },
    /** Auslaufen abgelehnt (z. B. Platz besetzt) */
    sailFailed(text) { sailing = false; message = text; bad = true; render(); },
    /** Profil hat sich anderswo geändert (z. B. nach dem Gefecht) */
    setProfile(profile) { if (data && profile) { data.profile = profile; render(); } },
  };
}
