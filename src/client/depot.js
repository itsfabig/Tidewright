// =====================================================================
// LAGER im Hafen: Ware als Kacheln, Umladen und Lagerraum kaufen.
//
// createGoodsBoard zeichnet einen Lagerort als Kacheln. Die angetippte Ware
// klappt darunter auf: Menge wählen, dann den Knopf mit dem Ziel. Das Lager
// der Werkstatt (workshop.js) benutzt dieselben Kacheln.
// createDepotPage ist die Seite „Lager“ im Hafenfenster (port.js).
// =====================================================================

import { GOODS } from '../config/wirtschaft.js';
import { DEPOT, depotCapacity, depotLevel, depotUsed, nextDepot } from '../port/depot.js';
import { goodArt } from './goodsart.js';

const good = item => GOODS[item]?.name ?? item;
const total = goods => Object.values(goods).reduce((a, n) => a + n, 0);
const ORDER = Object.keys(GOODS);

/**
 * ui: Helfer aus port.js (el, fmt, btn, act, busy, render, clearMessage)
 * Rückgabe: { box(ort), reset() }
 */
export function createGoodsBoard(ui) {
  const { el, fmt, btn, act } = ui;
  let picked = null, moveQty = null;      // gewählte Ware als 'ort:ware' und Menge (null = alles)

  const icon = item => { const e = el('span', { className: 'gd-art' }); e.innerHTML = goodArt(item); return e; };

  /** Menge wählen und verschieben. list: Ziele [{ label(n), max, why, send(n), cls }], max 0: geht gerade nicht, `why` sagt warum */
  function mover(item, have, note, list) {
    const slider = el('input', { type: 'range', min: 1, max: have, step: 1, disabled: ui.busy() || have < 2, ariaLabel: `Menge ${good(item)}` });
    const number = el('input', { type: 'number', inputMode: 'numeric', min: 1, max: have, step: 1, disabled: ui.busy(), ariaLabel: `Menge ${good(item)} als Zahl` });
    const buttons = list.map(t => btn('', () => act(t.send(Math.min(amount(), t.max))), { cls: t.cls ?? '' }));
    const why = el('p', { className: 'gd-why' });
    const amount = () => Math.min(have, Math.max(1, Math.round(moveQty ?? have)));
    /** Beschriftungen an die Menge anpassen, ohne neu zu zeichnen (sonst reißt das Ziehen ab) */
    const update = (typing = false) => {
      const n = amount();
      slider.value = String(n);
      if (!typing) number.value = String(n);
      list.forEach((t, i) => { buttons[i].textContent = t.label(Math.min(n, t.max)); buttons[i].disabled = ui.busy() || t.max <= 0; });
      why.textContent = [note, ...list.filter(t => t.max < n).map(t => t.why)].filter(Boolean).join(' ');
      why.hidden = !why.textContent;
    };
    const set = (v, typing) => { moveQty = v; update(typing); };
    slider.addEventListener('input', () => set(Number(slider.value)));
    number.addEventListener('input', () => { if (number.value !== '') set(Number(number.value), true); });
    number.addEventListener('change', () => update());
    update();
    return el('div', { className: 'gd-move' },
      el('b', {}, good(item)),
      el('div', { className: 'gd-amount' }, slider, number,
        btn('Hälfte', () => set(Math.ceil(have / 2)), { cls: 'plain', disabled: have < 2 }), btn('Alles', () => set(null), { cls: 'plain' })),
      el('div', { className: 'gd-acts' }, buttons), why);
  }

  return {
    icon,
    reset() { picked = null; moveQty = null; },
    /**
     * Ein Lagerort. place: Kennung, goods: { ware: menge }, used/cap: Füllstand (cap Infinity: ohne Grenze),
     * note(ware): Hinweis, solche Ware steht hinten und blasser. targets(ware): Ziele, null: nur ansehen.
     * extra: Knöpfe unter der Überschrift. empty: Text ohne Ware.
     */
    box({ place, name, goods, used = total(goods), cap = Infinity, note = () => null, targets = null, extra = null, empty = 'Leer.' }) {
      const list = Object.entries(goods).filter(([, n]) => n > 0).map(([item, n]) => ({ item, n, note: note(item) }))
        .sort((a, b) => !!a.note - !!b.note || ORDER.indexOf(a.item) - ORDER.indexOf(b.item));
      const over = used > cap, label = cap === Infinity ? `${fmt(used)} Stück` : `${fmt(used)} von ${fmt(cap)}`;
      return el('section', { className: 'gd-box' },
        el('div', { className: 'gd-head' }, el('h3', {}, name), el('span', { className: over ? 'over' : '' }, label)),
        cap === Infinity ? null : el('div', { className: `gd-fill${over ? ' over' : used >= cap * 0.9 ? ' tight' : ''}`, role: 'meter', ariaLabel: `${name}: ${label}`, ariaValueNow: String(used), ariaValueMin: '0', ariaValueMax: String(cap) },
          el('i', { style: `width:${Math.min(100, 100 * used / cap)}%` })),
        extra,
        list.length ? el('div', { className: 'gd-grid' }, list.map(({ item, n, note: hint }) => {
          const key = `${place}:${item}`, open = !!targets && picked === key;
          return [
            el('button', {
              type: 'button', className: `gd-tile${open ? ' on' : ''}${hint ? ' dim' : ''}`, disabled: !targets || ui.busy(), ariaExpanded: String(open), title: hint ? `${good(item)}: ${hint}` : good(item),
              onclick: () => { picked = open ? null : key; moveQty = null; ui.clearMessage(); ui.render(); },
            }, icon(item), el('b', {}, fmt(n)), el('small', {}, good(item))),
            open ? mover(item, n, hint, targets(item)) : null,
          ];
        })) : el('p', { className: 'gd-empty' }, empty));
    },
  };
}

/**
 * Seite „Lager“ im Hafenfenster.
 * ui zusätzlich: data, gold, goodsAt, goodsIn, isCargo, cargoRoom, cargoCap, remote, canVisit, visit, portName, sellGold(ware, n), help, openEquip()
 */
export function createDepotPage(ui) {
  const { el, fmt, btn, act } = ui, board = createGoodsBoard(ui);
  const split = goods => {
    const cargo = {}, rest = {};
    for (const [item, n] of Object.entries(goods)) (ui.isCargo(item) ? cargo : rest)[item] = n;
    return { cargo, rest };
  };
  const worth = goods => Math.round(Object.entries(goods).reduce((a, [i, n]) => a + n * GOODS[i].base, 0));

  /** Lagerraum kaufen: Stufen, was die nächste bringt und kostet */
  function buyView(depots, port, name) {
    const next = nextDepot(depots, port), level = depotLevel(depots, port), short = next && ui.gold() < next.gold;
    return el('section', { className: 'gd-buy' },
      el('div', {},
        el('h3', {}, next ? 'Mehr Lagerraum' : 'Voll ausgebaut'),
        el('span', { className: 'gd-steps', role: 'img', ariaLabel: `Ausbau ${level} von ${DEPOT.levels.length}` }, DEPOT.levels.map((l, i) => el('i', { className: i < level ? 'done' : '' }))),
        el('p', {}, next ? `Von ${fmt(depotCapacity(depots, port))} auf ${fmt(next.capacity)} Plätze in ${name}. Einmal bezahlt, gehört er dir für immer.`
          : `Dein Lager in ${name} hat ${fmt(depotCapacity(depots, port))} Plätze, größer geht es nicht.`)),
      next ? btn(short ? `Kostet ${fmt(next.gold)} G` : `Kaufen für ${fmt(next.gold)} G`, () => act({ action: 'depot_buy', level: next.level }), { disabled: short, cls: 'buy' }) : null);
  }

  /** Alle anderen Häfen, in denen noch etwas liegt oder Lagerraum gekauft ist */
  function elsewhere(depots, here) {
    const items = ui.data().profile.items, ports = [...new Set([...items.filter(i => i.port).map(i => i.port), ...Object.keys(depots ?? {})])].filter(p => p !== here);
    const list = ports.map(port => ({ port, goods: ui.goodsIn(port), used: depotUsed(items, port) })).filter(p => total(p.goods) || depotLevel(depots, p.port)).sort((a, b) => b.used - a.used);
    if (!list.length) return null;
    return el('section', { className: 'port-group gd-ports' },
      el('h3', {}, 'Deine Lager in anderen Häfen'),
      list.map(({ port, goods, used }) => {
        const chips = Object.entries(goods).sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
        return el('div', { className: 'port-row' },
          el('div', { className: 'port-name' },
            el('b', {}, ui.portName(port)), el('small', {}, `${fmt(used)}${depots ? ` von ${fmt(depotCapacity(depots, port))}` : ''} Plätzen belegt${used ? `, Ware etwa ${fmt(worth(split(goods).cargo))} G wert` : ''}`),
            el('div', { className: 'gd-chips' }, chips.map(([item, n]) => el('span', { title: good(item) }, board.icon(item), `${fmt(n)} ${good(item)}`)))),
          ui.canVisit(port) ? el('div', { className: 'port-btns' }, btn('Öffnen', () => { board.reset(); ui.visit(port); })) : null);
      }));
  }

  return {
    reset: board.reset,
    render() {
      const { port: { id: port, name }, workshop } = ui.data(), depots = workshop?.depots ?? null;
      const ship = split(ui.goodsAt('ship')).cargo, { cargo: store, rest } = split(ui.goodsAt('port'));
      const cap = depots ? depotCapacity(depots, port) : Infinity, used = total(store), room = Math.max(0, cap - used), away = ui.remote();
      const sell = (item, place) => ({
        label: n => `Verkaufen: ${fmt(n)} für ${fmt(ui.sellGold(item, n))} G`, max: 1000, why: 'Höchstens 1.000 auf einmal.', cls: 'plain',
        send: n => ({ action: 'trade', item, qty: -n, place }),
      });
      const move = (to, max, why, text) => item => ({ label: n => (n > 0 ? `${text}: ${fmt(n)}` : text), max, why, cls: 'buy', send: n => ({ action: 'depot_move', items: { [item]: n }, to }) });
      const stow = move('store', room, 'Im Hafenlager ist nicht genug Platz.', 'Ins Hafenlager'), load = move('hold', ui.cargoRoom(), away ? 'Dein Schiff liegt nicht hier.' : 'Im Laderaum ist nicht genug Platz.', 'An Bord');
      const all = (goods, to, label, free) => (total(goods) ? el('div', { className: 'gd-acts' }, btn(label, () => { board.reset(); act({ action: 'depot_move', items: goods, to }); }, { cls: 'plain', disabled: !free })) : null);
      const info = ui.help('lager', `In jedem Hafen hast du ein eigenes Lager mit ${fmt(DEPOT.free)} Plätzen und kannst es dort größer kaufen. Jedes Stück Ware braucht einen Platz, Munition und Proviant brauchen keinen. `,
          'Was dir ein Kapitän bringt, Beute und Belohnungen kommen immer an, auch wenn das Lager dann überfüllt ist. Selbst einlagern oder dorthin kaufen kannst du erst wieder, wenn Platz ist.');
      return [
        used > cap ? el('p', { className: 'gd-over' }, `Das Lager ist überfüllt. Es geht nichts verloren, aber du kannst erst wieder etwas einlagern, wenn weniger als ${fmt(cap)} Stück darin liegen.`) : null,
        el('div', { className: `gd-cols${away ? ' one' : ''}` },
          el('div', {},
            board.box({
              place: 'port', name: `Hafenlager ${name}`, goods: store, cap, targets: item => (away ? [sell(item, 'store')] : [load(item), sell(item, 'store')]),
              extra: el('div', { className: 'gd-tools' }, away ? null : all(store, 'hold', 'Alles an Bord', ui.cargoRoom()), info), empty: 'Hier liegt noch nichts. Lagere Ware ein, um sie später teurer zu verkaufen oder zu verarbeiten.',
            }),
            depots ? buyView(depots, port, name) : null),
          away ? null : el('div', {},
            board.box({ place: 'ship', name: 'Laderaum', goods: ship, cap: ui.cargoCap(), targets: item => [stow(item), sell(item, 'hold')], extra: el('div', { className: 'gd-tools' }, all(ship, 'store', 'Alles ins Hafenlager', room)), empty: 'Dein Laderaum ist leer.' }))),
        total(rest) ? el('section', { className: 'port-group' },
          el('h3', {}, 'Ausrüstung im Hafenlager'),
          el('div', { className: 'gd-gear' },
            el('div', { className: 'gd-chips' }, Object.entries(rest).map(([item, n]) => el('span', {}, board.icon(item), `${fmt(n)} ${good(item)}`))),
            away ? null : btn('Zur Ausrüstung', ui.openEquip, { cls: 'plain' }))) : null,
        elsewhere(depots, port),
      ];
    },
  };
}
