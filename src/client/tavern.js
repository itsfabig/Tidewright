// =====================================================================
// TAVERNE: eigener Bildschirm für die freien Kapitäne.
//
// Zwei Ansichten: "Kapitäne" (wer gerade hier liegt, dazu der Auftrag für
// eine Fahrt) und "Deine Fahrten". port.js öffnet ihn, hält die Daten vom
// Server und schickt die Aktionen. Preise und Fahrtzeiten rechnet der
// Server, hier wird nur gezeichnet und der Erlös am Ziel geschätzt.
// Der Rahmen (ws-...) ist derselbe wie bei den Werkstätten.
// =====================================================================

import { GOODS } from '../config/wirtschaft.js';
import { dangerLabel } from '../config/kapitaene.js';
import { buyTotal, sellTotal } from '../port/rules.js';
import { tavernScene, portrait } from './tavernart.js';

const SAIL_TEXT = ['segelt schlecht am Wind und macht Umwege', 'kommt an, nimmt aber nicht den besten Kurs', 'segelt ordentlich', 'nutzt den Wind gut', 'holt aus jedem Wind das Beste heraus'];
const FIGHT_TEXT = ['streicht schnell die Flagge', 'flieht lieber, als zu kämpfen', 'wehrt sich, wenn es sein muss', 'lässt sich nicht so leicht aufbringen', 'gefürchtet unter Piraten'];
const SHOWN = 5;                 // so viele Waren vom Markt ohne "Alle zeigen"

const good = item => GOODS[item]?.name ?? item;
const total = items => Object.values(items).reduce((a, n) => a + n, 0);
const minutes = s => `etwa ${Math.max(1, Math.round(s / 60))} min`;
const emptyCargo = () => ({ hold: {}, store: {}, market: {} });

/** ui: Helfer aus port.js, wie bei createWorkshopScreen (workshop.js) */
export function createTavernScreen(ui) {
  const { el, fmt, btn, act } = ui;
  let view = 'captains', chosen = null, to = null, cargo = emptyCargo(), sell = true, all = false, hiring = false;

  const top = el('div', { className: 'ws-top' }), title = el('div', { className: 'ws-title' });
  const hero = el('div', { className: 'ws-hero' }, tavernScene(), title);
  const page = el('div'), foot = el('div', { className: 'ws-foot' });
  const scroll = el('div', { className: 'ws-scroll' }, hero, page);
  const screen = el('div', { className: 'ws-screen' }, top, scroll, foot);
  screen.dataset.type = 'taverne';

  const tavern = () => ui.data().tavern;
  const here = () => ui.data().port?.id;
  const portName = id => ui.data().board?.[id]?.name ?? id;
  const captain = () => tavern().captains.find(c => c.id === chosen) ?? null;
  const goods = items => Object.entries(items).map(([i, n]) => `${fmt(n)} ${good(i)}`).join(', ');
  const change = fn => () => { fn(); ui.clearMessage(); ui.render(); };
  const choose = id => { chosen = id; to = null; cargo = emptyCargo(); all = false; scroll.scrollTop = 0; ui.clearMessage(); ui.render(); };
  const show = id => { view = id; scroll.scrollTop = 0; ui.clearMessage(); ui.render(); };

  const stars = (label, n) => el('span', { className: 'tv-stars', title: `${label}: ${n} von 5` }, `${label} `, el('b', { ariaLabel: `${n} von 5` }, '★'.repeat(n), el('i', {}, '★'.repeat(5 - n))));
  const facts = c => el('small', {}, `Laderaum ${c.cap} · ${c.guns} Kanonen je Seite · ${c.trips ? `${c.trips} Aufträge erledigt` : 'neu im Geschäft'}${c.condition < 100 ? ` · Schiff zu ${c.condition} % in Ordnung` : ''}`);

  // ------------------------------------------------------------ Liste

  function listView() {
    const list = tavern().captains;
    return el('div', { className: 'ws-paper' },
      el('p', {}, 'Freie Kapitäne fahren mit dem eigenen Schiff eine Ladung für dich, während du etwas anderes machst. Proviant und Kugeln kaufen sie vorher hier auf dem Markt.'),
      list.length ? el('div', { className: 'tv-list' }, list.map(c => {
        const from = Math.min(...Object.values(c.quotes).map(q => q.price));
        return el('button', { type: 'button', className: 'tv-card', onclick: () => choose(c.id), disabled: ui.busy() },
          portrait(c.look, c.name),
          el('span', { className: 'tv-info' },
            el('b', {}, c.name), el('small', {}, c.ship),
            el('span', {}, stars('Segelkunst', c.sail), stars('Kampfkraft', c.fight)),
            facts(c)),
          el('span', { className: 'tv-price' }, c.fit ? `ab ${fmt(from)} G` : 'repariert gerade'));
      })) : el('p', { className: 'ws-note' }, 'Gerade sitzt hier kein freier Kapitän. Sie ziehen von Hafen zu Hafen, schau später noch einmal vorbei.'));
  }

  // ------------------------------------------------------------ Auftrag

  /** Ware am Markt hier, die man nicht kaufen darf oder kann, hat max 0 */
  function available(src, item) {
    if (src !== 'market') return ui.count(item, src === 'hold' ? 'ship' : 'port');
    const m = ui.market(item);
    return !m || m.order ? 0 : Math.min(1000, m.stock);
  }
  /** Erlös am Ziel, geschätzt mit den Preisen von jetzt */
  function proceeds(dest, item, n) {
    const p = ui.data().board?.[dest]?.prices[item], o = ui.data().orders.find(x => x.port === dest && x.item === item);
    return p && n ? sellTotal({ base: GOODS[item].base, stock: p.stock, target: p.target }, n) + (o ? Math.min(n, o.left) * o.bonus : 0) : 0;
  }
  const loaded = () => total(cargo.hold) + total(cargo.store) + total(cargo.market);

  function goodsRow(c, src, item) {
    const have = available(src, item), n = Math.min(cargo[src][item] ?? 0, have), room = Math.max(0, c.cap - loaded() + n), max = Math.min(have, room);
    const set = v => { const k = Math.max(0, Math.min(max, Math.round(v) || 0)); if (k) cargo[src][item] = k; else delete cargo[src][item]; ui.clearMessage(); ui.render(); };
    const input = el('input', { type: 'number', inputMode: 'numeric', min: 0, max, step: 1, value: String(n), disabled: ui.busy() || !max, ariaLabel: `Menge ${good(item)}` });
    input.addEventListener('change', () => set(Number(input.value)));
    const m = ui.market(item), there = proceeds(to, item, 10) / 10, cost = src === 'market' && have >= 10 ? buyTotal(m, 10) / 10 : null;
    const price = x => x.toLocaleString('de-DE', { maximumFractionDigits: 1 });
    return el('div', { className: `ws-row${n ? ' tv-picked' : ''}` },
      el('span', {}, el('b', {}, good(item)),
        el('small', {}, `${fmt(have)} da`, cost != null ? ` · hier ${price(cost)} G` : '', ' · dort ', el('span', { className: cost == null ? '' : there > cost ? 'good' : 'poor' }, `${price(there)} G`))),
      el('span', { className: 'ws-acts' }, input,
        btn('Max', () => set(max), { cls: 'plain', disabled: !max || n === max }),
        n ? btn('×', () => set(0), { cls: 'plain', title: `${good(item)} weglassen` }) : null));
  }

  function cargoView(c) {
    const box = (src, label, items) => items.length ? [el('h4', {}, label), items.map(i => goodsRow(c, src, i))] : null;
    const own = where => Object.keys(ui.goodsAt(where)).filter(ui.isCargo);
    // Vom Markt zuerst, was am Ziel am meisten einbringt
    const gain = i => proceeds(to, i, 20) - (available('market', i) >= 20 ? buyTotal(ui.market(i), 20) : Infinity);
    const market = ui.data().market.filter(m => ui.isCargo(m.item) && available('market', m.item) > 0).map(m => m.item).sort((a, b) => gain(b) - gain(a));
    const shown = all ? market : market.filter((i, k) => k < SHOWN || cargo.market[i]);
    return el('section', {},
      el('h3', {}, `Ladung (${fmt(loaded())} von ${fmt(c.cap)})`),
      box('hold', 'Aus deinem Laderaum', own('ship')), box('store', 'Aus deinem Hafenlager', own('port')),
      box('market', 'Frisch vom Markt, auf deine Kosten', shown),
      market.length > SHOWN ? el('p', {}, btn(all ? 'Weniger zeigen' : `Alle ${market.length} Waren zeigen`, change(() => { all = !all; }), { cls: 'plain' })) : null);
  }

  function orderView(c) {
    const ports = Object.keys(c.quotes);
    to ??= ports.reduce((a, b) => (c.quotes[a].seconds <= c.quotes[b].seconds ? a : b));
    // Bestände können sich ändern, während man wählt
    for (const src in cargo) for (const item in cargo[src]) { const n = Math.min(cargo[src][item], available(src, item)); if (n > 0) cargo[src][item] = n; else delete cargo[src][item]; }
    const q = c.quotes[to], n = loaded();
    const goodsGold = Object.entries(cargo.market).reduce((a, [i, k]) => a + buyTotal(ui.market(i), k), 0), sum = q.price + goodsGold;
    const load = {};
    for (const src in cargo) for (const [i, k] of Object.entries(cargo[src])) load[i] = (load[i] || 0) + k;
    const income = Object.entries(load).reduce((a, [i, k]) => a + proceeds(to, i, k), 0);
    const full = tavern().mine.length >= tavern().max;
    const why = !c.fit ? 'Das Schiff wird noch repariert' : q.missing ? 'Hier fehlt Proviant für die Fahrt' : full ? `Schon ${tavern().max} Fahrten unterwegs` : !n ? 'Erst Ladung wählen' : n > c.cap ? 'Zu viel Ladung' : ui.gold() < sum ? `Kostet ${fmt(sum)} G, zu wenig Gold` : null;
    const line = (label, value, cls = '') => el('div', { className: `tv-line ${cls}` }, el('span', {}, label), el('b', {}, value));
    return el('div', { className: 'ws-paper' },
      el('div', { className: 'tv-head' }, portrait(c.look, c.name),
        el('div', { className: 'tv-info' },
          el('h3', {}, c.name), el('small', {}, c.ship), facts(c),
          el('span', {}, stars('Segelkunst', c.sail), el('small', {}, SAIL_TEXT[c.sail - 1])),
          el('span', {}, stars('Kampfkraft', c.fight), el('small', {}, FIGHT_TEXT[c.fight - 1]))),
        btn('‹ Andere Kapitäne', () => choose(null), { cls: 'plain' })),
      el('h3', {}, 'Wohin?'),
      el('div', { className: 'tv-ports' }, ports.map(id => el('button', {
        type: 'button', className: `tv-port${id === to ? ' on' : ''}`, ariaPressed: String(id === to), disabled: ui.busy(), onclick: change(() => { to = id; }),
      }, el('b', {}, portName(id)), el('span', {}, `${fmt(c.quotes[id].price)} G`),
      el('small', {}, minutes(c.quotes[id].seconds), ' · ', el('span', { className: c.quotes[id].danger ? 'poor' : 'good' }, dangerLabel(c.quotes[id].danger)))))),
      el('div', { className: 'ws-cols' }, cargoView(c),
        el('section', {},
          el('h3', {}, 'Bei der Ankunft'),
          el('div', { className: 'ws-acts tv-choice' },
            [[true, 'Gleich verkaufen'], [false, 'In mein Hafenlager']].map(([v, label]) => btn(label, change(() => { sell = v; }), { cls: `toggle ${sell === v ? 'on' : 'plain'}` }))),
          el('p', { className: 'hint' }, sell ? 'Der Erlös kommt sofort zu deinem Gold, zu den Preisen, die bei der Ankunft gelten.' : `Die Ware wartet in ${portName(to)} auf dich.`),
          el('h3', { style: 'margin-top:14px' }, 'Kosten'),
          line('Heuer', `${fmt(q.price - q.kitGold)} G`),
          line(`Ausrüstung: ${goods(q.kit) || 'nichts nötig'}`, `${fmt(q.kitGold)} G`),
          goodsGold ? line('Ware vom Markt', `${fmt(goodsGold)} G`) : null,
          line('Zusammen', `${fmt(sum)} G`, 'sum'),
          sell && n ? line(`Erlös in ${portName(to)}, geschätzt`, `${fmt(income)} G`, income > sum ? 'good' : 'poor') : null,
          el('p', { className: 'hint' }, `Von der Heuer samt Ausrüstung gehen ${fmt(q.advance)} G als Anzahlung an ${c.name}. ${fmt(q.rest)} G hebt der Wirt auf und zahlt sie bei der Ankunft aus. Geht das Schiff verloren, bekommst du sie zurück, die Ladung ist aber weg.`),
          el('div', { className: 'tv-go' }, btn(why ?? `Anheuern für ${fmt(sum)} G`, () => { hiring = true; act({ action: 'cap_hire', captain: c.id, to, cargo, sell, max: sum }); }, { disabled: !!why })))));
  }

  // ------------------------------------------------------------ Fahrten

  function voyagesView() {
    const status = v => v.state === 'sailing' ? `auf See, noch ${minutes(v.seconds ?? 0)}` : v.state === 'fleeing' ? 'flieht gerade vor einer Gefahr!' : v.state === 'booking' ? 'angekommen, wird abgerechnet' : `liegt in ${portName(v.at)} und läuft gleich aus`;
    return el('div', { className: 'ws-paper' },
      tavern().mine.length ? tavern().mine.map(v => el('div', { className: 'tv-voyage' }, portrait(v.look, v.captain),
        el('div', { className: 'tv-info' },
          el('b', {}, `${v.captain}: ${portName(v.from)} nach ${portName(v.to)}`),
          el('span', { className: v.state === 'fleeing' ? 'poor' : 'good' }, status(v)),
          el('small', {}, `${v.ship} · ${goods(v.cargo)} · ${v.sell ? 'wird am Ziel verkauft' : 'kommt ins Hafenlager'}`),
          el('small', {}, `Beim Wirt liegen noch ${fmt(v.rest)} G bis zur Ankunft.`))))
        : el('p', { className: 'hint' }, 'Zurzeit ist niemand für dich unterwegs.'),
      el('p', { className: 'hint' }, `Du kannst bis zu ${tavern().max} Fahrten gleichzeitig in Auftrag geben. Auf der Seekarte sind deine Kapitäne grün.`));
  }

  // ------------------------------------------------------------ Rahmen

  return {
    open() { view = 'captains'; chosen = null; hiring = false; scroll.scrollTop = 0; },
    show,
    render() {
      const t = tavern(), msg = ui.message();
      if (hiring && !ui.busy()) {                          // Antwort auf das Anheuern ist da
        hiring = false;
        if (!msg.bad) { chosen = null; cargo = emptyCargo(); view = 'voyages'; scroll.scrollTop = 0; }
      }
      const c = view === 'captains' ? captain() : null;
      top.replaceChildren(
        el('button', { type: 'button', onclick: ui.close }, '‹ Zum Hafen'),
        el('span', { className: 'port-gold' }, `${fmt(ui.gold())} Gold`));
      title.replaceChildren(el('h2', {}, 'Taverne'), el('p', {}, `${ui.data().port?.name} · ${t.captains.length === 1 ? 'ein freier Kapitän' : `${t.captains.length || 'keine'} freie Kapitäne`}`));
      page.replaceChildren(
        el('div', { className: 'ws-views', role: 'tablist' }, [['captains', 'Kapitäne'], ['voyages', `Deine Fahrten${t.mine.length ? ` (${t.mine.length})` : ''}`]].map(([id, label]) => el('button', {
          type: 'button', role: 'tab', ariaSelected: String(view === id), className: view === id ? 'on' : '', onclick: () => show(id),
        }, label))),
        t.unavailable ? el('div', { className: 'ws-paper' }, el('p', { className: 'ws-note' }, t.unavailable)) : view === 'voyages' ? voyagesView() : c ? orderView(c) : listView());
      foot.replaceChildren(tavernNews(ui, t.news) ?? '', msg.text ? el('p', { className: `port-msg${msg.bad ? ' bad' : ''}`, role: 'status' }, msg.text) : '');
      return screen;
    },
  };
}

/** Nachrichten der angeheuerten Kapitäne, im Hafenfenster und in der Taverne */
export function tavernNews({ el, btn, act }, news) {
  if (!news?.length) return null;
  return el('div', { className: 'ws-news tv-news' },
    el('h3', {}, 'Nachrichten deiner Kapitäne'),
    news.map(n => el('p', { style: n.bad ? 'color:#ff9a80' : '' }, n.text)),
    btn('Verstanden', () => act({ action: 'cap_seen' })));
}
