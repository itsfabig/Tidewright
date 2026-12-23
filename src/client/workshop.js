// =====================================================================
// WERKSTATT-BILDSCHIRM: eigener Bildschirm für die Werkstätten.
//
// Oben die Plätze, darunter das Bild der gewählten Werkstatt und vier
// Ansichten: Werkstatt (Rezept), Lager (Ware verschieben), Verwalter
// (Kasse, Regeln) und Ausbau (Grundlinien, Wege, Fachlinien). port.js öffnet ihn, hält die
// Daten vom Server und schickt die Aktionen. Hier wird nur gezeichnet.
// =====================================================================

import { GOODS } from '../config/wirtschaft.js';
import * as WS from '../craft/workshop.js';
import { moodSpeed } from '../world/economy.js';
import { levelOf as crewLevel, wage as crewWage } from '../crew/crew.js';
import { sceneOf } from './workshopart.js';

const VIEWS = [['work', 'Werkstatt'], ['stock', 'Lager'], ['manager', 'Verwalter'], ['tree', 'Ausbau']];
const LEVEL_CLASS = { billig: 'good', gefragt: 'good', teuer: 'poor', ausverkauft: 'poor', 'reichlich da': 'poor' };

/** Preis mit höchstens einer Nachkommastelle */
const price = n => Number(n).toLocaleString('de-DE', { maximumFractionDigits: 1 });
const nameOf = shop => WS.WORKSHOP_TYPES[shop.type]?.name ?? 'Alte Werkstatt';
const good = item => GOODS[item]?.name ?? item;

const pct = n => (Math.round(n * 1000) / 10).toLocaleString('de-DE');
const EFFECT_TEXT = {
  speed: n => `${n > 0 ? '+' : '−'}${pct(Math.abs(n))} % Tempo`,
  yield: n => `+${pct(n)} % Ausbeute`,
  thrift: n => `${pct(n)} % weniger Rohstoffe`,
  quality: n => `+${pct(n)} % Chance auf ein Meisterstück`,
  masterPay: n => `Sammler zahlen ${pct(n)} % mehr für Meisterstücke`,
  capacity: n => `+${n.toLocaleString('de-DE')} Plätze`,
  space: n => `${n + 1}-mal so viel Platz`,
  supply: n => `Verwalter hält ${n + 1}-mal so viele Rohstoffe vorrätig`,
  wage: n => (n > 0 ? `${pct(n)} % weniger Lohn` : `${pct(-n)} % mehr Lohn`),
  buy: n => `Verwalter kauft ${pct(n)} % billiger`,
  sell: n => `Verwalter verkauft ${pct(n)} % teurer`,
  learn: n => `Fachlinien steigen ${pct(n)} % schneller`,
  craft: n => `Fachlinien wirken ${n + 1}-mal so stark`,
  build: n => `Ausbauten sind ${pct(n)} % schneller fertig`,
  material: n => `Ausbauten brauchen ${pct(n)} % weniger Material`,
  second: () => 'Zweiter Auftrag: Steht der erste, arbeitet sie am zweiten',
  noMasters: () => 'keine Meisterstücke mehr',
};
/** Was eine Stufe oder ein Weg bringt, als kurzer Text. times: so viele Stufen zusammen */
export const effectText = (def, times = 1) => Object.entries(EFFECT_TEXT).filter(([k]) => def[k]).map(([k, text]) => text(def[k] === true ? 1 : def[k] * times)).join(', ');

/**
 * ui: Helfer aus port.js
 *   el, fmt, fmtLeft, btn(label, onclick, { disabled, cls }), act(msg), render(), close(), clearMessage()
 *   openCrew(): Fenster „Mannschaft“ öffnen
 *   remote(): Stadt ist aus der Ferne offen, canVisit(hafen), visit(hafen): dorthin wechseln
 *   data(), gold(), count(item, 'port' | 'ship'), market(item), cargoRoom(), cargoCap(), goodsAt('port' | 'ship'), isCargo(item), message()
 */
export function createWorkshopScreen(ui) {
  const { el, fmt, fmtLeft, btn, act } = ui;
  let selected = null, view = 'work', line = null, closing = false;
  let choice = null;                      // Ansicht Ausbau: angetippter Weg { key, pick }, der noch bestätigt werden muss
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
  const select = id => { selected = id; line = null; choice = null; picked = null; moveQty = null; closing = false; scroll.scrollTop = 0; ui.clearMessage(); ui.render(); };

  const show = id => { view = id; closing = false; choice = null; picked = null; moveQty = null; ui.clearMessage(); ui.render(); };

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

  const awayNote = shop => (ui.canVisit(shop.port)
    ? el('div', { className: 'ws-row' }, el('span', {}, ui.remote() ? 'In dieser Stadt liegt dein Schiff.' : `Der Verwalter in ${shop.portName} vertritt dich, du kannst die Werkstatt auch von hier aus führen.`, ' '), btn(`${shop.portName} öffnen`, () => ui.visit(shop.port)))
    : el('p', { className: 'ws-note' }, `Du bist in ${ui.data().port?.name}. Ohne Verwalter steht die Werkstatt, solange du weg bist. Einstellen kannst du sie nur in ${shop.portName}.`));

  /** Wer führt diese Werkstatt? Mit Weg zur Mannschaft */
  function staffNote(shop) {
    const e = ui.data().crew?.list.find(m => m.id === shop.staff?.id);
    const text = e ? `${e.name} führt diese Werkstatt (Stufe ${crewLevel(e)}, ${crewWage(e)} G Lohn je Stunde aus dieser Kasse).`
      : shop.staff?.by === 'self' ? 'Hier arbeitest du selbst, solange du im Hafen liegst. Es fällt kein Lohn an, aber niemand kauft Rohstoffe nach oder verkauft. Die Regeln unten gelten erst mit einem Verwalter.'
        : 'Hier arbeitet gerade niemand. Die Regeln unten gelten erst, wenn du einen Verwalter einsetzt.';
    return el('div', { className: e ? 'ws-row' : 'ws-note' }, el('span', {}, text, ' '), btn('Zur Mannschaft', ui.openCrew, { cls: 'plain' }));
  }

  // ------------------------------------------------------------ Ansicht Werkstatt

  const craftName = (shop, craft) => WS.WORKSHOP_TYPES[shop.type].crafts[craft].name;
  function lockText(shop, item) {
    const [craft, level] = WS.WORKSHOP_TYPES[shop.type].needs[item];
    return `Gesperrt bis ${craftName(shop, craft)} Stufe ${level}. Die steigt, wenn du ${WS.WORKSHOP_TYPES[shop.type].crafts[craft].items.map(good).join(' oder ')} herstellst.`;
  }

  /** Zweiter Auftrag (Weg „Auftragsbuch“) */
  function secondView(shop) {
    if (!WS.effects(shop).second || !shop.recipe) return null;
    const here = isHere(shop), s = shop.second;
    const set = (recipe, target) => act({ action: 'ws_second', shop: shop.id, recipe, target });
    const pick = el('select', { disabled: !here || ui.busy(), ariaLabel: 'Zweiter Auftrag' },
      el('option', { value: '' }, 'nichts'), WS.recipesOf(shop.type).filter(i => WS.canMake(shop, i) && i !== shop.recipe).map(i => el('option', { value: i }, good(i))));
    pick.value = s?.recipe ?? '';
    pick.addEventListener('change', () => set(pick.value || null, null));
    return el('div', { className: 'ws-row' },
      el('span', {}, 'Steht dieser Auftrag, solange herstellen', el('small', {}, 'Auftragsbuch: etwa bei erreichtem Ziel oder fehlenden Rohstoffen')),
      el('span', { className: 'ws-acts' }, pick,
        s ? ['bis', numberInput(s.target ?? '', { min: 1, max: WS.LIMITS.target, step: 1, disabled: !here, label: 'Stopp-Ziel des zweiten Auftrags' }, v => set(s.recipe, v))] : null));
  }

  function workView(shop) {
    const here = isHere(shop), fx = WS.effects(shop);
    const recipes = WS.recipesOf(shop.type).map(item => {
      const b = WS.batchOf(shop, item), can = WS.canMake(shop, item);
      const gain = here ? WS.siteReport(item, ui.market, shop).profit : null;
      return el('button', {
        type: 'button', className: `ws-recipe${shop.recipe === item ? ' on' : ''}`, disabled: !here || !can || ui.busy(), ariaPressed: String(shop.recipe === item),
        onclick: () => act({ action: 'ws_set', shop: shop.id, recipe: item, target: shop.recipe === item ? shop.target : null }),
      },
      el('b', {}, `${b.out > 1 ? `${b.out} ` : ''}${good(item)}`),
      gain != null && can ? el('span', { className: `ws-gain ${gain > 0 ? 'good' : gain < 0 ? 'poor' : ''}`, title: 'Im Schnitt mit deinen Ausbauten: Rohstoffe hier kaufen, Lohn zahlen, Ware hier verkaufen' }, `${gain > 0 ? '+' : ''}${price(gain)} G je Durchgang`) : null,
      el('small', {}, `aus ${Object.entries(b.in).map(([i, n]) => `${n} ${good(i)}`).join(' + ')} · Lohn ${price(b.wage)} G · ${fmtLeft(b.seconds * 1000 / ui.data().workshop.timeScale)}`),
      el('small', {}, can ? (here ? siteLine(item) : '') : lockText(shop, item)));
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
            btn('Anhalten', () => act({ action: 'ws_set', shop: shop.id, recipe: null }), { disabled: !here, cls: 'plain' }))) : null,
        secondView(shop)),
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
    if (ui.remote()) aboard.why = 'Dein Schiff liegt nicht hier.';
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
    if (!usable(shop, item)) return 'erst mit einem späteren Rezept nutzbar';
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
          ui.remote() ? null : box('ship', 'Laderaum', aboard, `${fmt(ui.cargoCap() - ui.cargoRoom())} von ${fmt(ui.cargoCap())}`),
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
    const items = shop.recipe ? [...new Set([shop.recipe, shop.second?.recipe].filter(Boolean).flatMap(r => Object.keys(WS.RECIPES[r].in)))] : WS.inputsOf(shop.type);
    const outputs = [...new Set([shop.recipe, shop.second?.recipe, ...Object.keys(shop.store), ...Object.keys(shop.sell)])].filter(Boolean);

    /** Vorschlag beim Einschalten: Einkauf etwas über dem Preis von heute, Verkauf mindestens kostendeckend */
    const suggestBuy = item => { const r = ui.unit(item, 'buy') ?? GOODS[item].base * 1.1; return WS.cleanPrice(Math.max(0.1, r * 1.1)); };
    const suggestSell = item => {
      const b = WS.RECIPES[item] ? WS.batchOf(shop, item) : null;
      const cost = b ? (Object.entries(b.use).reduce((a, [i, n]) => a + (shop.buy[i] ?? suggestBuy(i)) * n, 0) + b.wage) / (b.out + b.bonus) : 0;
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

    return el('div', { className: 'ws-paper' }, here ? null : awayNote(shop), staffNote(shop), el('div', { className: 'ws-cols' },
      el('section', {},
        el('h3', {}, 'Kasse'),
        el('div', { className: 'ws-cash' }, `${fmt(shop.cash)} Gold`),
        el('p', { className: 'hint' }, 'Der Verwalter zahlt Löhne und Einkäufe nur aus dieser Kasse, an dein übriges Gold kommt er nicht. Verkaufserlöse und das Gold der Sammler landen auch hier. Ist sie leer, steht die Produktion.'),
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
        el('p', { className: 'hint' }, `Hält Vorrat für etwa ${WS.WORKSHOP.bufferBatches * WS.effects(shop).supply} Durchgänge, solange ein Stück höchstens so viel kostet:`),
        items.map(i => rule('buy', i)),
        el('h3', { style: 'margin-top:16px' }, 'Fertige Ware verkaufen'),
        el('p', { className: 'hint' }, 'Verkauft an die Stadt, solange ein Stück mindestens so viel bringt. In anderen Häfen bekommst du oft mehr, wenn du selbst fährst.'),
        outputs.length ? outputs.map(i => rule('sell', i)) : el('p', { className: 'hint' }, 'Wähle zuerst ein Rezept.'))));
  }

  // ------------------------------------------------------------ Ansicht Ausbau

  /** Was die nächste Stufe hier beim laufenden Rezept einbringt: Gold pro Stunde und Tage, bis sie bezahlt ist */
  function payback(shop, id, next) {
    if (!isHere(shop) || !shop.recipe) return null;
    const hour = s => WS.siteReport(shop.recipe, ui.market, s).perHour;
    const fork = WS.PERK_LEVELS.includes(next.level);
    const now = hour(shop), then = Math.max(...(fork ? ['a', 'b'].map(p => ({ [id + next.level]: p })) : [{}]).map(perks => hour(WS.withLevel(shop, id, perks))));
    if (now == null || !(then - now > 0.05) || then <= 0) return null;
    const cost = next.gold + Object.entries(next.items).reduce((a, [i, n]) => a + (ui.unit(i, 'buy') ?? GOODS[i].base * 1.1) * n, 0);
    const days = cost / (then - Math.max(0, now)) / 24 / ui.data().workshop.timeScale;
    return el('p', {}, `Bringt bei ${good(shop.recipe)} hier etwa ${price((then - now) * ui.data().workshop.timeScale)} Gold mehr pro Stunde`, days < 90 ? `, bezahlt nach etwa ${days < 1 ? `${Math.max(1, Math.round(days * 24))} Stunden` : `${price(days < 10 ? days : Math.round(days))} Tagen`} Betrieb.` : '.',
      el('small', { className: 'hint', style: 'display:block' }, `Zu den Preisen von heute in diesem Hafen, ohne eigene Fahrten${fork ? ', mit dem einträglicheren Weg' : ''}.`));
  }

  /** Die beiden Wege einer Stufe: wählen, gewählt oder noch gesperrt */
  function perkView(shop, id, level) {
    const key = id + level, chosen = shop.perks[key], open = !chosen && WS.levelOf(shop, id) >= level, here = isHere(shop);
    return el('div', { className: 'ws-fork' },
      el('h4', {}, `Stufe ${level}: ${chosen ? 'dein Weg' : open ? 'Wähle einen Weg' : 'ein Weg von zweien'}`),
      el('div', { className: 'ws-perks' }, Object.entries(WS.LINES[id].perks[level]).map(([pick, perk]) => {
        const sel = choice?.key === key && choice.pick === pick;
        return el('button', {
          type: 'button', className: `ws-perk${chosen === pick ? ' done' : chosen ? ' gone' : open ? ' open' : ''}${sel ? ' sel' : ''}`, disabled: !open || !here || ui.busy(), ariaPressed: String(chosen === pick || sel),
          onclick: () => { choice = sel ? null : { key, pick }; ui.render(); },
        }, el('b', {}, `${chosen === pick ? '✓ ' : ''}${perk.name}`), el('small', {}, effectText(perk)));
      })),
      open && !here ? el('p', { className: 'hint' }, `Wählen kannst du nur in ${shop.portName}.`) : null,
      open && choice?.key === key ? el('div', { className: 'ws-acts' }, el('span', { className: 'poor' }, 'Das lässt sich später nicht ändern.'),
        btn(`„${WS.LINES[id].perks[level][choice.pick].name}“ wählen`, () => { const { pick } = choice; choice = null; act({ action: 'ws_perk', shop: shop.id, line: id, level, pick }); })) : null);
  }

  function lineDetail(shop, id) {
    const here = isHere(shop), up = shop.upgrade, def = WS.LINES[id], next = WS.nextLevel(shop, id), full = WS.levelsUsed(shop) >= WS.WORKSHOP.maxLevels;
    const building = up?.line === id, lacks = next && Object.entries(next.items).some(([i, n]) => have(i) < n);
    const why = !here ? `nur in ${shop.portName}` : up ? 'Es wird schon gebaut' : full ? 'Kein Platz mehr' : ui.gold() < next?.gold ? 'Zu wenig Gold' : lacks ? 'Material fehlt' : null;
    return el('div', { className: 'ws-detail' },
      building ? el('p', {}, `Stufe ${up.to} im Bau, `, ui.left(up.until, 'fertig in '))
        : !next ? el('p', { className: 'good' }, 'Voll ausgebaut.')
          : [el('p', {}, el('b', {}, `Stufe ${next.level}: ${effectText(def.each)}`), WS.PERK_LEVELS.includes(next.level) ? ' und ein Weg zur Wahl' : ''),
            payback(shop, id, next),
            el('p', {}, el('span', { className: ui.gold() < next.gold ? 'poor' : '' }, `${fmt(next.gold)} Gold`),
              Object.entries(next.items).map(([i, n]) => [' · ', el('span', { className: here && have(i) < n ? 'poor' : '' }, `${n} ${good(i)}${here ? ` (du hast ${fmt(have(i))})` : ''}`)]),
              ` · Bauzeit ${fmtLeft(next.minutes * 60000 / ui.data().workshop.timeScale)}`),
            btn(why ?? `Stufe ${next.level} bauen`, () => act({ action: 'ws_upgrade', shop: shop.id, line: id }), { disabled: !!why })],
      WS.PERK_LEVELS.map(k => perkView(shop, id, k)));
  }

  function treeView(shop) {
    const up = shop.upgrade, used = WS.levelsUsed(shop), max = WS.WORKSHOP.maxLevels, waiting = WS.openPerks(shop);
    if (!line) line = waiting[0]?.line ?? up?.line ?? null;
    const lines = Object.entries(WS.LINES).map(([id, def]) => {
      const lvl = WS.levelOf(shop, id), sel = line === id, choose = waiting.some(w => w.line === id);
      return el('div', { className: `ws-line${sel ? ' sel' : ''}` },
        el('button', { type: 'button', ariaExpanded: String(sel), onclick: () => { line = sel ? 'keine' : id; choice = null; ui.render(); } },
          el('b', {}, def.name),
          el('span', { className: 'ws-pips', role: 'img', ariaLabel: `Stufe ${lvl} von ${WS.MAX_LEVEL}` }, Array.from({ length: WS.MAX_LEVEL }, (_, i) => i + 1).map(k =>
            el('i', { className: `${k <= lvl ? 'done' : up?.line === id && k <= up.to ? 'building' : ''}${WS.PERK_LEVELS.includes(k) ? ' fork' : ''}` }))),
          el('small', {}, up?.line === id ? ['Stufe ', String(up.to), ' ', ui.left(up.until, 'fertig in ')] : choose ? el('span', { className: 'tag poor' }, 'Weg wählen') : lvl ? effectText(def.each, lvl) : `je Stufe ${effectText(def.each)}`)),
        sel ? lineDetail(shop, id) : null);
    });
    const each = WS.WORKSHOP.craft.each, hours = WS.WORKSHOP.craft.hours;
    const crafts = Object.entries(WS.WORKSHOP_TYPES[shop.type].crafts).map(([id, c]) => {
      const lvl = WS.craftLevel(shop, id), from = WS.craftWork(lvl), to = WS.craftWork(lvl + 1), xp = shop.xp[id] ?? 0, top = lvl >= hours.length;
      const opens = Object.entries(WS.WORKSHOP_TYPES[shop.type].needs).filter(([, [k, n]]) => k === id && n > lvl);
      const nextOpen = Math.min(...opens.map(([, [, n]]) => n));
      return el('div', { className: 'ws-craft' },
        el('div', {}, el('b', {}, c.name), el('span', {}, `Stufe ${lvl} von ${hours.length}`)),
        el('div', { className: 'ws-xp' }, el('i', { style: `width:${top ? 100 : Math.min(100, 100 * (xp - from) / (to - from))}%` })),
        el('small', {}, [lvl ? effectText(each, lvl) : `Wirkt auf ${c.items.map(good).join(', ')}`,
          top ? 'Großmeister' : `noch ${fmtLeft((to - xp) / WS.WORKSHOP.autoSpeed * 1000 / ui.data().workshop.timeScale)} Herstellung bei Tempo 100 %`,
          opens.length ? `Stufe ${nextOpen} bringt ${opens.filter(([, [, n]]) => n === nextOpen).map(([i]) => good(i)).join(', ')}` : null].filter(Boolean).join(' · ')));
    });
    return el('div', { className: 'ws-paper' }, isHere(shop) ? null : awayNote(shop), el('div', { className: 'ws-cols ws-tree' },
      el('section', {},
        el('h3', { className: 'ws-count' }, 'Grundlinien', el('small', { className: used >= max ? 'poor' : '' }, `${used} von ${max} Stufen vergeben`)),
        el('p', { className: 'hint' }, `Für alle ${Object.keys(WS.LINES).length * WS.MAX_LEVEL} Stufen ist kein Platz, entscheide dich. Es wird immer eine gleichzeitig gebaut, auch während du weg bist.`),
        lines),
      el('section', {},
        el('h3', {}, 'Fachlinien'),
        el('p', { className: 'hint' }, `Sie steigen von selbst, je länger du etwas herstellst. Jede Stufe: ${effectText(each)} auf die eigenen Waren.`),
        crafts)));
  }

  // ------------------------------------------------------------ Rahmen

  /** Anteil der Stimmung am Tempo, z. B. „davon Stimmung −12 %“ */
  function moodFact(shop) {
    const p = Math.round((moodSpeed(shop.mood ?? 0, shop.type) - 1) * 100);
    return p ? `davon Stimmung ${p > 0 ? '+' : '−'}${Math.abs(p)}\u00a0%` : null;
  }

  function drawHero(shop) {
    const [st, text] = shop ? status(shop) : [];
    const b = shop?.batch, w = ui.data().workshop;
    let bar = null;
    if (b) {
      const speed = WS.batchOf(shop, b.item).speed * w.timeScale / 1000;       // Arbeitssekunden pro Millisekunde
      bar = ui.bar(w.now - (b.total - b.left) / speed, w.now + b.left / speed);
    }
    const now = shop?.type && (b?.item ?? shop.recipe) ? WS.batchOf(shop, b?.item ?? shop.recipe) : null;
    const facts = now ? [`Tempo ${Math.round(now.speed / WS.WORKSHOP.autoSpeed * 100)} %`, now.bonus && `Ausbeute +${pct(now.bonus / now.out)} %`, now.quality && `Meisterstücke ${pct(now.quality)} %`, st === 'run' && moodFact(shop)].filter(Boolean) : [];
    const key = `${shop?.type ?? ''}:${st === 'run'}`;
    if (key !== sceneKey) { sceneKey = key; hero.replaceChildren(sceneOf(shop?.type ?? null, st === 'run'), title); }
    title.replaceChildren(
      el('h2', {}, shop ? nameOf(shop) : 'Neue Werkstatt'),
      shop ? el('p', {}, `${shop.portName} · `, el('span', { className: st === 'run' ? 'ok' : 'bad' }, text),
facts.map(t => ` · ${t}`)) : el('p', {}, 'Such dir ein Handwerk aus'),
      bar ?? '');
  }

  return {
    /** Bildschirm öffnen: am liebsten mit der Werkstatt in diesem Hafen */
    open() { closing = false; line = null; choice = null; picked = null; moveQty = null; scroll.scrollTop = 0; if (!current()) selected = (shops().find(isHere) ?? shops()[0])?.id ?? 'new'; },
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
        el('div', { className: 'ws-places', role: 'group', ariaLabel: 'Deine Werkstätten' },
          shops().map(s => el('button', { type: 'button', className: s === shop ? 'on' : '', ariaPressed: String(s === shop), onclick: () => select(s.id) },
            el('i', { className: status(s)[0] }), nameOf(s), el('small', {}, s.portName))),
          w.unavailable || many ? null : el('button', { type: 'button', className: shop ? '' : 'on', onclick: () => select('new') }, '+ Neue Werkstatt', el('small', {}, `Platz ${shops().length + 1} von ${WS.MAX_SHOPS}`))));
      drawHero(shop);
      page.replaceChildren(
        shop?.type ? el('div', { className: 'ws-views', role: 'tablist' }, VIEWS.map(([id, label]) => el('button', {
          type: 'button', role: 'tab', ariaSelected: String(view === id), className: view === id ? 'on' : '', onclick: () => show(id),
        }, label, id === 'tree' && WS.openPerks(shop).length ? el('i', { className: 'dot', title: 'Ein Weg ist noch zu wählen' }) : null))) : el('div', { style: 'height:12px' }),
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
        r.masters?.n && `${fmt(r.masters.n)} ${r.masters.n > 1 ? 'Meisterstücke' : 'Meisterstück'} für ${fmt(r.masters.gold)} G`,
        r.wages && `Löhne ${fmt(r.wages)} G`].filter(Boolean).join(' · '),
      r.halt && r.recipe ? el('span', { style: 'color:#ff9a80' }, ` · Steht still: ${WS.HALT[r.halt]}`) : null)),
    btn('Verstanden', () => act({ action: 'ws_seen' })), btn('Zu den Werkstätten', openScreen, { cls: 'plain' }));
}
