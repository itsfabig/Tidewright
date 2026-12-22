// =====================================================================
// WERKSTATT-BILDSCHIRM: eigener Bildschirm für die Werkstätten.
//
// Oben die Plätze, darunter das Bild der gewählten Werkstatt und vier
// Ansichten: Werkstatt (Rezept), Lager (Ware verschieben), Verwalter
// (Kasse, Regeln) und Ausbau (Forschungsbaum). port.js öffnet ihn, hält die Daten vom Server
// und schickt die Aktionen. Hier wird nur gezeichnet.
// =====================================================================

import { GOODS } from '../config/wirtschaft.js';
import * as WS from '../craft/workshop.js';
import { sceneOf } from './workshopart.js';

const VIEWS = [['work', 'Werkstatt'], ['stock', 'Lager'], ['manager', 'Verwalter'], ['tree', 'Ausbau']];
const COLUMNS = ['Werkzeug', 'Handwerk', 'Lager'];
const LEVEL_CLASS = { billig: 'good', gefragt: 'good', teuer: 'poor', ausverkauft: 'poor', 'reichlich da': 'poor' };

/** Preis mit höchstens einer Nachkommastelle */
const price = n => Number(n).toLocaleString('de-DE', { maximumFractionDigits: 1 });
const nameOf = shop => WS.WORKSHOP_TYPES[shop.type]?.name ?? 'Alte Werkstatt';
const good = item => GOODS[item]?.name ?? item;

/** Was ein Ausbau bringt, als kurzer Text */
export function effectText(type, node) {
  const n = WS.TREE[node], recipes = WS.unlocks(type, node);
  if (recipes.length) return `Neu: ${recipes.map(good).join(', ')}`;
  if (n.speed) return `+${Math.round(n.speed * 100)} % Tempo`;
  if (n.capacity) return `+${n.capacity.toLocaleString('de-DE')} Plätze`;
  return `+${Math.round(n.yield * 100)} % Ausbeute`;
}

/**
 * ui: Helfer aus port.js
 *   el, fmt, fmtLeft, btn(label, onclick, { disabled, cls }), act(msg), render(), close(), clearMessage()
 *   data(), gold(), count(item, 'port' | 'ship'), market(item), cargoRoom(), cargoCap(), goodsAt('port' | 'ship'), isCargo(item), message()
 */
export function createWorkshopScreen(ui) {
  const { el, fmt, fmtLeft, btn, act } = ui;
  let selected = null, view = 'work', node = null, closing = false;
  let picked = null, moveQty = null;      // Ansicht Lager: gewählte Ware als 'ort:ware' und Menge (null = alles)

  // Rahmen und Bild bleiben beim Neuzeichnen stehen, sonst springen Bewegung und Scrollstand
  const top = el('div', { className: 'ws-top' }), hero = el('div', { className: 'ws-hero' }), title = el('div', { className: 'ws-title' });
  const page = el('div'), foot = el('div', { className: 'ws-foot' });
  const scroll = el('div', { className: 'ws-scroll' }, hero, page);
  const screen = el('div', { className: 'ws-screen' }, top, scroll, foot);
  let sceneKey = null;

  const shops = () => ui.data().workshop?.shops ?? [];
  const current = () => shops().find(s => s.id === selected) ?? null;
  const isHere = shop => shop.port === ui.data().port?.id;
  const have = item => ui.count(item, 'port') + ui.count(item, 'ship');
  const select = id => { selected = id; node = null; picked = null; moveQty = null; closing = false; scroll.scrollTop = 0; ui.clearMessage(); ui.render(); };

  const show = id => { view = id; closing = false; picked = null; moveQty = null; ui.clearMessage(); ui.render(); };

  function status(shop) {
    if (!shop.type) return ['halt', 'Wähle ein Handwerk'];
    if (shop.batch) return ['run', `Stellt ${good(shop.batch.item)} her`];
    return ['halt', WS.HALT[shop.halt] ?? 'Steht still'];
  }

  // ------------------------------------------------------------ Bauen

  /** Preisniveau als farbiges Wort */
  const level = (label, l) => [label, ' ', el('span', { className: `tag ${LEVEL_CLASS[l] ?? ''}` }, l)];
  function siteLine(item) {
    const s = WS.siteReport(item, ui.market);
    return [s.inputs.map((i, k) => [k ? ' · ' : '', level(`${good(i.item)} hier:`, i.level)]), ' · ', level(`${good(item)} hier:`, s.output)];
  }

  function buildView(shop = null) {
    const w = ui.data().workshop, port = ui.data().port?.name;
    const full = !shop && w.buildGold == null;
    return el('div', { className: 'ws-paper' },
      el('h3', {}, shop ? 'Welches Handwerk soll hier einziehen?' : `Neue Werkstatt in ${port}`),
      el('p', {}, shop
        ? 'Werkstätten sind jetzt spezialisiert. Du darfst dieser hier einmal kostenlos ein Handwerk geben. Ausbauten und Ware bleiben erhalten.'
        : `Jede Werkstatt beherrscht ein Handwerk. Du kannst bis zu ${WS.MAX_SHOPS} führen, auch in verschiedenen Häfen. Achte darauf, ob die Rohstoffe hier billig sind und die Ware gefragt ist.`),
      full ? el('p', { className: 'ws-note' }, `Alle ${WS.MAX_SHOPS} Plätze sind belegt.`) : null,
      shop && !isHere(shop) ? awayNote(shop) : null,
      el('div', { className: 'ws-types' }, Object.entries(WS.WORKSHOP_TYPES).map(([type, t]) => el('div', { className: 'ws-type' },
        sceneOf(type),
        el('div', {},
          el('h3', {}, t.name),
          el('p', {}, `${t.about}.`),
          !shop || isHere(shop) ? el('p', { className: 'hint' }, t.start.slice(0, 2).map(r => el('span', { style: 'display:block' }, siteLine(r)))) : null,
          shop ? btn('Dieses Handwerk wählen', () => act({ action: 'ws_type', shop: shop.id, kind: type }), { disabled: !isHere(shop) })
            : btn(full ? 'Kein Platz frei' : `Bauen für ${fmt(w.buildGold)} G`, () => { selected = 'last'; act({ action: 'ws_build', kind: type }); }, { disabled: full || ui.gold() < w.buildGold }))))));
  }

  const awayNote = shop => el('p', { className: 'ws-note' }, `Du liegst in ${ui.data().port?.name}. Die Werkstatt arbeitet weiter, einstellen kannst du sie nur in ${shop.portName}.`);

  // ------------------------------------------------------------ Ansicht Werkstatt

  function workView(shop) {
    const here = isHere(shop), fx = WS.effects(shop);
    const recipes = WS.recipesOf(shop.type).map(item => {
      const b = WS.batchOf(shop, item), can = WS.canMake(shop, item);
      const gain = here ? WS.siteReport(item, ui.market).profit : null;
      return el('button', {
        type: 'button', className: `ws-recipe${shop.recipe === item ? ' on' : ''}`, disabled: !here || !can || ui.busy(), ariaPressed: String(shop.recipe === item),
        onclick: () => act({ action: 'ws_set', shop: shop.id, recipe: item, target: shop.recipe === item ? shop.target : null }),
      },
      el('b', {}, `${b.out > 1 ? `${b.out} ` : ''}${good(item)}`),
      gain != null && can ? el('span', { className: `ws-gain ${gain > 0 ? 'good' : gain < 0 ? 'poor' : ''}`, title: 'Rohstoffe hier kaufen, Lohn zahlen, Ware hier verkaufen' }, `${gain > 0 ? '+' : ''}${fmt(gain)} G je Durchgang`) : null,
      el('small', {}, `aus ${Object.entries(b.in).map(([i, n]) => `${n} ${good(i)}`).join(' + ')} · Lohn ${b.wage} G · ${fmtLeft(b.seconds * 1000 / ui.data().workshop.timeScale)}`),
      el('small', {}, can ? (here ? siteLine(item) : '') : `Gesperrt, braucht den Ausbau „${WS.nodeName(shop.type, WS.unlockedBy(shop.type, item))}“`));
    });

    const stock = from => {
      const list = Object.entries(shop[from]);
      return el('p', { className: list.length ? '' : 'hint' }, list.length ? list.map(([item, n]) => `${fmt(n)} ${good(item)}`).join(' · ') : 'Leer.');
    };
    const bring = here ? WS.inputsOf(shop.type).filter(i => have(i) > 0 && usable(shop, i)) : [];

    return el('div', { className: 'ws-paper' }, here ? null : awayNote(shop), el('div', { className: 'ws-cols' },
      el('section', {},
        el('h3', {}, 'Was soll laufend hergestellt werden?'),
        el('div', { className: 'ws-recipes' }, recipes),
        shop.recipe ? el('div', { className: 'ws-row', style: 'margin-top:8px' },
          el('span', {}, 'Aufhören, sobald so viele im Lager liegen', el('small', {}, 'Leer lassen: weiter, bis das Lager voll ist')),
          el('span', { className: 'ws-acts' },
            numberInput(shop.target ?? '', { min: 1, max: WS.LIMITS.target, step: 1, disabled: !here, label: 'Stopp-Ziel' }, v => act({ action: 'ws_set', shop: shop.id, recipe: shop.recipe, target: v })),
            btn('Anhalten', () => act({ action: 'ws_set', shop: shop.id, recipe: null }), { disabled: !here, cls: 'plain' }))) : null),
      el('section', {},
        el('h3', {}, `Fertige Ware (${fmt(WS.storeUsed(shop))} von ${fmt(fx.capacity)})`),
        stock('store'),
        el('h3', { style: 'margin-top:16px' }, `Rohstoffe (${fmt(WS.inputUsed(shop))} von ${fmt(fx.capacity)})`),
        stock('input'),
        here ? el('p', { className: 'hint' }, bring.length ? `Du hast hier noch ${bring.map(i => `${fmt(have(i))} ${good(i)}`).join(', ')} zum Einlagern.`
          : 'Bring Rohstoffe mit dem Schiff her oder lass den Verwalter nachkaufen.') : null,
        btn(here ? 'Ware verschieben' : 'Lager ansehen', () => show('stock')))));
  }

  // ------------------------------------------------------------ Ansicht Lager

  /** Braucht ein freigeschaltetes Rezept diesen Rohstoff? */
  const usable = (shop, item) => WS.recipesOf(shop.type).some(r => WS.canMake(shop, r) && WS.RECIPES[r].in[item]);

  /** Wohin Ware aus `place` kann: [{ label, max, why, send(n) }]. max 0: geht gerade nicht, `why` sagt warum. */
  function targets(shop, place, item) {
    const inShop = place === 'store' || place === 'input', roomIn = WS.effects(shop).capacity - WS.inputUsed(shop);
    const aboard = {
      label: 'An Bord', max: ui.isCargo(item) ? ui.cargoRoom() : 0,
      why: ui.isCargo(item) ? 'Der Laderaum hat nicht genug Platz.' : 'Munition und Proviant lädst du unter Ausrüstung.',
      send: n => inShop ? { action: 'ws_collect', item, qty: n, from: place, place: 'hold' } : { action: 'ws_load', item, qty: n, to: 'hold' },
    };
    const harbour = {
      label: 'Ins Hafenlager', max: Infinity,
      send: n => inShop ? { action: 'ws_collect', item, qty: n, from: place, place: 'store' } : { action: 'ws_load', item, qty: n, to: 'store' },
    };
    if (inShop) return [aboard, harbour];
    const fits = WS.inputsOf(shop.type).includes(item);
    return [{
      label: 'In die Werkstatt', max: fits ? Math.max(0, roomIn) : 0, why: fits ? 'Das Rohstofflager hat nicht genug Platz.' : `Diese Werkstatt verarbeitet kein ${good(item)}.`,
      send: n => ({ action: 'ws_put', item, qty: n, place: place === 'ship' ? 'hold' : 'store' }),
    }, place === 'ship' ? harbour : aboard];
  }

  /** Was unter dem Namen der Ware steht: warum sie nicht in die Werkstatt passt */
  function goodsNote(shop, place, item) {
    if (place === 'store' || place === 'input') return null;
    if (!WS.inputsOf(shop.type).includes(item)) return 'wird hier nicht verarbeitet';
    if (!usable(shop, item)) return 'erst nach einem weiteren Ausbau nutzbar';
    return WS.inputUsed(shop) >= WS.effects(shop).capacity ? 'Rohstofflager ist voll' : null;
  }

  /** Menge wählen und verschieben, aufgeklappt unter der gewählten Ware */
  function mover(shop, place, item, have) {
    const list = targets(shop, place, item);
    const slider = el('input', { type: 'range', min: 1, max: have, step: 1, disabled: ui.busy() || have < 2, ariaLabel: `Menge ${good(item)}` });
    const number = el('input', { type: 'number', inputMode: 'numeric', min: 1, max: have, step: 1, disabled: ui.busy(), ariaLabel: `Menge ${good(item)} als Zahl` });
    const buttons = list.map(t => btn('', () => act({ ...t.send(Math.min(amount(), t.max)), shop: shop.id })));
    const why = el('p', { className: 'hint' });
    const amount = () => Math.min(have, Math.max(1, Math.round(moveQty ?? have)));
    /** Beschriftungen an die Menge anpassen, ohne neu zu zeichnen (sonst reißt das Ziehen ab) */
    const update = (typing = false) => {
      const n = amount();
      slider.value = String(n);
      if (!typing) number.value = String(n);
      list.forEach((t, i) => { buttons[i].textContent = t.max > 0 ? `${t.label}: ${fmt(Math.min(n, t.max))}` : t.label; buttons[i].disabled = ui.busy() || t.max <= 0; });
      why.textContent = list.filter(t => t.max < n).map(t => t.why).join(' ');
      why.hidden = !why.textContent;
    };
    const set = (v, typing) => { moveQty = v; update(typing); };
    slider.addEventListener('input', () => set(Number(slider.value)));
    number.addEventListener('input', () => { if (number.value !== '') set(Number(number.value), true); });
    number.addEventListener('change', () => update());
    update();
    return el('div', { className: 'ws-move' },
      el('div', { className: 'ws-amount' }, slider, number,
        btn('Hälfte', () => set(Math.ceil(have / 2)), { cls: 'plain', disabled: have < 2 }), btn('Alles', () => set(null), { cls: 'plain' })),
      el('div', { className: 'ws-acts' }, buttons), why);
  }

  function stockView(shop) {
    const here = isHere(shop), cap = WS.effects(shop).capacity, ship = here ? ui.goodsAt('ship') : {}, port = here ? ui.goodsAt('port') : {};
    const aboard = Object.fromEntries(Object.entries(ship).filter(([i]) => ui.isCargo(i)));
    const box = (place, name, goods, sub) => {
      // Was die Werkstatt brauchen kann, steht oben
      const list = Object.entries(goods).filter(([, n]) => n > 0).map(([item, n]) => ({ item, n, note: goodsNote(shop, place, item) })).sort((a, b) => !!a.note - !!b.note);
      return el('div', { className: 'ws-store' },
        el('h3', {}, name, sub ? el('small', {}, sub) : null),
        list.length ? list.map(({ item, n, note }) => {
          const key = `${place}:${item}`, open = here && picked === key;
          return el('div', { className: `ws-good${open ? ' on' : ''}` },
            el('button', { type: 'button', disabled: !here || ui.busy(), ariaExpanded: String(open), onclick: () => { picked = open ? null : key; moveQty = null; ui.clearMessage(); ui.render(); } },
              el('b', {}, good(item)), el('span', {}, fmt(n)), note ? el('small', {}, note) : null),
            open ? mover(shop, place, item, n) : null);
        }) : el('p', { className: 'hint' }, 'Leer.'));
    };
    return el('div', { className: 'ws-paper' }, here ? el('p', { className: 'hint' }, 'Tippe eine Ware an, wähle die Menge und wohin sie soll.') : awayNote(shop),
      el('div', { className: 'ws-cols' },
        here ? el('section', {},
          box('ship', 'Laderaum', aboard, `${fmt(ui.cargoCap() - ui.cargoRoom())} von ${fmt(ui.cargoCap())}`),
          box('port', `Hafenlager in ${shop.portName}`, port)) : null,
        el('section', {},
          box('input', 'Werkstatt: Rohstoffe', shop.input, `${fmt(WS.inputUsed(shop))} von ${fmt(cap)}`),
          box('store', 'Werkstatt: Fertige Ware', shop.store, `${fmt(WS.storeUsed(shop))} von ${fmt(cap)}`))));
  }

  /** Zahlenfeld, das beim Bestätigen schickt. Leer heißt null. */
  function numberInput(value, { min, max, step, disabled, label }, onSet) {
    const input = el('input', { type: 'number', inputMode: step < 1 ? 'decimal' : 'numeric', min, max, step, value: String(value), disabled: disabled || ui.busy(), ariaLabel: label });
    input.addEventListener('change', () => {
      const v = input.value === '' ? null : Math.min(max, Math.max(min, Number(input.value)));
      onSet(v == null || step < 1 ? v : Math.round(v));
    });
    return input;
  }

  // ------------------------------------------------------------ Ansicht Verwalter

  function managerView(shop) {
    const here = isHere(shop), gold = ui.gold();
    const items = shop.recipe ? Object.keys(WS.RECIPES[shop.recipe].in) : WS.inputsOf(shop.type);
    const outputs = [...new Set([shop.recipe, ...Object.keys(shop.store), ...Object.keys(shop.sell)])].filter(Boolean);

    /** Vorschlag beim Einschalten: Einkauf etwas über dem Preis von heute, Verkauf mindestens kostendeckend */
    const suggestBuy = item => { const r = ui.unit(item, 'buy') ?? GOODS[item].base * 1.1; return WS.cleanPrice(Math.max(0.1, r * 1.1)); };
    const suggestSell = item => {
      const r = WS.RECIPES[item];
      const cost = r ? (Object.entries(r.in).reduce((a, [i, n]) => a + (shop.buy[i] ?? suggestBuy(i)) * n, 0) + r.wage) / r.out : 0;
      return WS.cleanPrice(Math.max(0.1, cost, (ui.unit(item, 'sell') ?? 0) * 0.95));
    };
    const rule = (side, item) => {
      const p = shop[side][item], now = here ? ui.unit(item, side) : null;
      const set = v => act({ action: 'ws_rule', shop: shop.id, side, item, price: v });
      return el('div', { className: 'ws-row' },
        el('span', {}, el('b', {}, good(item)), el('small', {}, now == null ? (here ? 'gerade ausverkauft' : '') : `Preis hier gerade ${price(now)} G`)),
        el('span', { className: 'ws-acts' },
          p != null ? [side === 'buy' ? 'bis' : 'ab', numberInput(p, { min: 0.1, max: WS.LIMITS.price, step: 0.1, disabled: !here, label: `Preisgrenze ${good(item)}` }, v => set(v)), 'G'] : null,
          btn(p != null ? 'An' : 'Aus', () => set(p != null ? null : side === 'buy' ? suggestBuy(item) : suggestSell(item)), { disabled: !here, cls: `toggle ${p != null ? 'on' : 'plain'}` })));
    };

    return el('div', { className: 'ws-paper' }, here ? null : awayNote(shop), el('div', { className: 'ws-cols' },
      el('section', {},
        el('h3', {}, 'Kasse'),
        el('div', { className: 'ws-cash' }, `${fmt(shop.cash)} Gold`),
        el('p', { className: 'hint' }, 'Der Verwalter zahlt Löhne und Einkäufe nur aus dieser Kasse, an dein übriges Gold kommt er nicht. Verkaufserlöse landen auch hier. Ist sie leer, steht die Produktion.'),
        el('div', { className: 'ws-acts' },
          [50, 200, 1000].map(n => btn(`+${fmt(n)}`, () => act({ action: 'ws_cash', shop: shop.id, gold: n }), { disabled: !here || gold < n })),
          btn('Alles entnehmen', () => act({ action: 'ws_cash', shop: shop.id, gold: -shop.cash }), { disabled: !here || !shop.cash, cls: 'plain' })),
        closing ? el('div', { className: 'ws-note', style: 'margin-top:22px' },
          el('p', {}, 'Wirklich aufgeben? Kasse und Ware bekommst du zurück, der Baupreis und alle Ausbauten sind weg.'),
          el('div', { className: 'ws-acts' },
            btn('Ja, aufgeben', () => { closing = false; selected = null; act({ action: 'ws_close', shop: shop.id }); }),
            btn('Behalten', () => { closing = false; ui.render(); }, { cls: 'plain' })))
          : el('p', { style: 'margin-top:22px' }, btn('Werkstatt aufgeben', () => { closing = true; ui.render(); }, { disabled: !here, cls: 'plain' }))),
      el('section', {},
        el('h3', {}, 'Rohstoffe nachkaufen'),
        el('p', { className: 'hint' }, `Hält Vorrat für etwa ${WS.WORKSHOP.bufferBatches} Durchgänge, solange ein Stück höchstens so viel kostet:`),
        items.map(i => rule('buy', i)),
        el('h3', { style: 'margin-top:16px' }, 'Fertige Ware verkaufen'),
        el('p', { className: 'hint' }, 'Verkauft an die Stadt, solange ein Stück mindestens so viel bringt. In anderen Häfen bekommst du oft mehr, wenn du selbst fährst.'),
        outputs.length ? outputs.map(i => rule('sell', i)) : el('p', { className: 'hint' }, 'Wähle zuerst ein Rezept.'))));
  }

  // ------------------------------------------------------------ Ansicht Ausbau

  function treeView(shop) {
    const here = isHere(shop), ids = Object.keys(WS.TREE), up = shop.upgrade;
    const state = id => shop.nodes.includes(id) ? 'done' : up?.node === id ? 'building' : WS.missingNeeds(shop, id).length ? 'locked' : 'open';
    if (!node) node = up?.node ?? ids.find(id => state(id) === 'open') ?? ids[0];

    const at = id => [WS.TREE[id].col * 100 + 50, WS.TREE[id].row * 100 + 50];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 300 400');
    svg.setAttribute('preserveAspectRatio', 'none');
    for (const id of ids) for (const from of WS.TREE[id].needs) {
      const p = document.createElementNS(svg.namespaceURI, 'path'), [x1, y1] = at(from), [x2, y2] = at(id);
      p.setAttribute('d', `M${x1} ${y1}C${x1} ${y1 + 50} ${x2} ${y2 - 50} ${x2} ${y2}`);
      if (shop.nodes.includes(from)) p.setAttribute('class', 'done');
      svg.append(p);
    }
    const nodes = ids.map(id => {
      const st = state(id), n = WS.TREE[id];
      return el('button', {
        type: 'button', className: `ws-node ${st}${node === id ? ' sel' : ''}`, ariaPressed: String(node === id),
        style: `grid-column:${n.col + 1};grid-row:${n.row + 1}`, onclick: () => { node = id; ui.render(); },
      },
      el('b', {}, `${st === 'done' ? '✓ ' : ''}${WS.nodeName(shop.type, id)}`),
      el('small', {}, st === 'building' ? ui.left(up.until) : effectText(shop.type, id)));
    });

    const def = WS.TREE[node], st = state(node), missing = WS.missingNeeds(shop, node);
    const lacks = Object.entries(def.items).some(([i, n]) => have(i) < n);
    const why = !here ? `nur in ${shop.portName}` : up ? 'Es wird schon gebaut' : missing.length ? 'Noch gesperrt' : ui.gold() < def.gold ? 'Zu wenig Gold' : lacks ? 'Material fehlt' : null;
    const detail = el('div', { className: 'ws-detail' },
      el('h3', {}, WS.nodeName(shop.type, node)),
      el('p', {}, el('b', {}, effectText(shop.type, node))),
      st === 'done' ? el('p', { className: 'good' }, 'Fertig gebaut.')
        : st === 'building' ? el('p', {}, 'Im Bau, ', ui.left(up.until, 'fertig in '))
          : [missing.length ? el('p', { className: 'poor' }, `Braucht zuerst: ${missing.map(n => WS.nodeName(shop.type, n)).join(' und ')}`) : null,
            el('p', {}, el('span', { className: ui.gold() < def.gold ? 'poor' : '' }, `${fmt(def.gold)} Gold`),
              Object.entries(def.items).map(([i, n]) => [' · ', el('span', { className: here && have(i) < n ? 'poor' : '' }, `${n} ${good(i)}${here ? ` (du hast ${fmt(have(i))})` : ''}`)]),
              ` · Bauzeit ${fmtLeft(def.minutes * 60000 / ui.data().workshop.timeScale)}`),
            btn(why ?? 'Ausbau beginnen', () => act({ action: 'ws_upgrade', shop: shop.id, node }), { disabled: !!why })]);
    return el('div', { className: 'ws-paper' },
      el('p', { className: 'hint', style: 'text-align:center' }, 'Es wird immer ein Ausbau gleichzeitig gebaut, auch während du auf See bist. Material kommt aus Hafenlager und Laderaum.'),
      el('div', { className: 'ws-heads' }, COLUMNS.map(c => el('h3', {}, c))),
      el('div', { className: 'ws-tree' }, svg, nodes), detail);
  }

  // ------------------------------------------------------------ Rahmen

  function drawHero(shop) {
    const [st, text] = shop ? status(shop) : [];
    const b = shop?.batch, w = ui.data().workshop;
    let bar = null;
    if (b) {
      const speed = WS.batchOf(shop, b.item).speed * w.timeScale / 1000;       // Arbeitssekunden pro Millisekunde
      bar = ui.bar(w.now - (b.total - b.left) / speed, w.now + b.left / speed);
    }
    const fx = shop?.type ? WS.effects(shop) : null;
    const key = `${shop?.type ?? ''}:${st === 'run'}`;
    if (key !== sceneKey) { sceneKey = key; hero.replaceChildren(sceneOf(shop?.type ?? null, st === 'run'), title); }
    title.replaceChildren(
      el('h2', {}, shop ? nameOf(shop) : 'Neue Werkstatt'),
      shop ? el('p', {}, `${shop.portName} · `, el('span', { className: st === 'run' ? 'ok' : 'bad' }, text),
        fx ? ` · Tempo ${Math.round(fx.speed * 100)} %${fx.yield ? ` · Ausbeute +${Math.round(fx.yield * 100)} %` : ''}` : '') : el('p', {}, 'Such dir ein Handwerk aus'),
      bar ?? '');
  }

  return {
    /** Bildschirm öffnen: am liebsten mit der Werkstatt in diesem Hafen */
    open() { closing = false; node = null; picked = null; moveQty = null; scroll.scrollTop = 0; if (!current()) selected = (shops().find(isHere) ?? shops()[0])?.id ?? 'new'; },
    render() {
      const w = ui.data().workshop;
      if (selected === 'last' && !ui.busy()) selected = shops().at(-1)?.id ?? 'new';
      if (selected !== 'new' && selected !== 'last' && !current()) selected = shops()[0]?.id ?? 'new';
      const shop = current();
      const body = w.unavailable ? el('div', { className: 'ws-paper' }, el('p', { className: 'ws-note' }, w.unavailable))
        : !shop ? buildView() : !shop.type ? buildView(shop)
          : view === 'work' ? workView(shop) : view === 'stock' ? stockView(shop) : view === 'manager' ? managerView(shop) : treeView(shop);
      const msg = ui.message();
      const many = shops().length >= WS.MAX_SHOPS;
      top.replaceChildren(
        el('button', { type: 'button', onclick: ui.close }, '‹ Zum Hafen'),
        el('div', { className: 'ws-places', role: 'group', ariaLabel: 'Deine Werkstätten' },
          shops().map(s => el('button', { type: 'button', className: s === shop ? 'on' : '', ariaPressed: String(s === shop), onclick: () => select(s.id) },
            el('i', { className: status(s)[0] }), nameOf(s), el('small', {}, s.portName))),
          w.unavailable || many ? null : el('button', { type: 'button', className: shop ? '' : 'on', onclick: () => select('new') }, '+ Neue Werkstatt', el('small', {}, `Platz ${shops().length + 1} von ${WS.MAX_SHOPS}`))),
        el('span', { className: 'port-gold' }, `${fmt(ui.gold())} Gold`));
      drawHero(shop);
      page.replaceChildren(
        shop?.type ? el('div', { className: 'ws-views', role: 'tablist' }, VIEWS.map(([id, label]) => el('button', {
          type: 'button', role: 'tab', ariaSelected: String(view === id), className: view === id ? 'on' : '', onclick: () => show(id),
        }, label))) : el('div', { style: 'height:12px' }),
        body);
      foot.replaceChildren(msg.text ? el('p', { className: `port-msg${msg.bad ? ' bad' : ''}`, role: 'status' }, msg.text) : '');
      screen.dataset.type = shop?.type ?? '';
      return screen;
    },
  };
}

/** Bericht nach der Ankunft: was in der Abwesenheit passiert ist */
export function newsView({ el, fmt, btn, act }, news, openScreen) {
  if (!news?.length) return null;
  const list = obj => Object.entries(obj).map(([i, t]) => `${fmt(t.n)} ${good(i)} für ${fmt(t.gold)} G`).join(', ');
  return el('div', { className: 'ws-news' },
    el('h3', {}, 'Während du weg warst'),
    news.map(r => el('p', {}, el('b', {}, `${nameOf(r)} in ${r.portName}: `),
      [Object.keys(r.made).length && `hergestellt ${Object.entries(r.made).map(([i, n]) => `${fmt(n)} ${good(i)}`).join(', ')}`,
        Object.keys(r.bought).length && `gekauft ${list(r.bought)}`,
        Object.keys(r.sold).length && `verkauft ${list(r.sold)}`,
        r.wages && `Löhne ${fmt(r.wages)} G`].filter(Boolean).join(' · '),
      r.halt && r.recipe ? el('span', { style: 'color:#ff9a80' }, ` · Steht still: ${WS.HALT[r.halt]}`) : null)),
    btn('Verstanden', () => act({ action: 'ws_seen' })), btn('Zu den Werkstätten', openScreen, { cls: 'plain' }));
}
