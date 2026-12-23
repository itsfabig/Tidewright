// =====================================================================
// TAVERNE: eigener Bildschirm für die freien Kapitäne.
//
// Drei Ansichten: "Kapitäne" (wer gerade hier liegt, dazu der Auftrag für
// eine Fahrt), "Deine Fahrten" und "Gerüchte" (Preise anderer Häfen). port.js öffnet ihn, hält die Daten vom
// Server und schickt die Aktionen. Preise und Fahrtzeiten rechnet der
// Server, hier wird nur gezeichnet und der Erlös am Ziel geschätzt.
// Der Rahmen (ws-...) ist derselbe wie bei den Werkstätten.
// =====================================================================

import { GOODS, ISLANDS } from '../config/wirtschaft.js';
import { BOOK_RULES, SOURCES } from '../trade/book.js';
import { dangerLabel, purseFor, suggestLimit } from '../config/kapitaene.js';
import { buyTotal, countBelow, lastPrice, sellTotal, yardBonus } from '../port/rules.js';
import { tavernScene, portrait } from './tavernart.js';

const SAIL_TEXT = ['segelt schlecht am Wind und macht Umwege', 'kommt an, nimmt aber nicht den besten Kurs', 'segelt ordentlich', 'nutzt den Wind gut', 'holt aus jedem Wind das Beste heraus'];
const FIGHT_TEXT = ['streicht schnell die Flagge', 'flieht lieber, als zu kämpfen', 'wehrt sich, wenn es sein muss', 'lässt sich nicht so leicht aufbringen', 'gefürchtet unter Piraten'];
const SHOWN = 5;                 // so viele Waren vom Markt ohne "Alle zeigen"

const good = item => GOODS[item]?.name ?? item;
const total = items => Object.values(items).reduce((a, n) => a + n, 0);
const minutes = s => `etwa ${Math.max(1, Math.round(s / 60))} min`;
const emptyCargo = () => ({ hold: {}, store: {}, market: {} });
const emptyBack = () => ({ store: {}, market: {} });
const allOf = cargo => { const load = {}; for (const src in cargo) for (const [i, n] of Object.entries(cargo[src])) load[i] = (load[i] || 0) + n; return load; };

/** ui: Helfer aus port.js, wie bei createWorkshopScreen (workshop.js) */
export function createTavernScreen(ui) {
  const { el, fmt, btn, act } = ui;
  let view = 'captains', chosen = null, to = null, cargo = emptyCargo(), sell = true, hiring = false;
  let round = false, backCargo = emptyBack(), backSell = true, limits = {};       // Rückfahrt, limits: selbst eingetippte Höchstpreise
  const all = { out: false, back: false };                           // Marktliste ganz zeigen

  const title = el('div', { className: 'ws-title' });
  const hero = el('div', { className: 'ws-hero' }, tavernScene(), title);
  const page = el('div'), foot = el('div', { className: 'ws-foot' });
  const scroll = el('div', { className: 'ws-scroll' }, hero, page);
  const screen = el('div', { className: 'ws-screen' }, scroll, foot);
  screen.dataset.type = 'taverne';

  const tavern = () => ui.data().tavern;
  const here = () => ui.data().port?.id;
  const { portName } = ui;
  const known = id => ui.data().board?.[id] ?? null;
  const captain = () => tavern().captains.find(c => c.id === chosen) ?? null;
  const goods = items => Object.entries(items).map(([i, n]) => `${fmt(n)} ${good(i)}`).join(', ');
  const change = fn => () => { fn(); ui.clearMessage(); ui.render(); };
  const reset = () => { to = null; cargo = emptyCargo(); round = false; backCargo = emptyBack(); limits = {}; all.out = all.back = false; };
  const choose = id => { chosen = id; reset(); scroll.scrollTop = 0; ui.clearMessage(); ui.render(); };
  const show = id => { view = id; scroll.scrollTop = 0; ui.clearMessage(); ui.render(); };

  const stars = (label, n) => el('span', { className: 'tv-stars', title: `${label}: ${n} von 5` }, `${label} `, el('b', { ariaLabel: `${n} von 5` }, '★'.repeat(n), el('i', {}, '★'.repeat(5 - n))));
  const facts = c => el('small', {}, `Laderaum ${c.cap} · ${c.guns} Kanonen je Seite · ${c.trips ? `${c.trips} Aufträge erledigt` : 'neu im Geschäft'}${c.condition < 100 ? ` · Schiff zu ${c.condition} % in Ordnung` : ''}`);

  // ------------------------------------------------------------ Liste

  function listView() {
    const list = tavern().captains;
    return el('div', { className: 'ws-paper' },
      el('p', {}, 'Freie Kapitäne fahren mit dem eigenen Schiff eine Ladung für dich, auf Wunsch auch hin und zurück, während du etwas anderes machst. Proviant und Kugeln kaufen sie vorher hier auf dem Markt.'),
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

  const orderFor = (port, item) => ui.data().orders.find(o => o.port === port && o.item === item);
  /** Sucht die Werft dort diese Ware? Dann gibt es einen Aufschlag */
  const yardAt = (port, item) => { const e = ui.data().empire, s = e?.sites.find(x => x.port === port); return s && { left: s.left[item] ?? 0, bonus: e.bonus }; };
  /** Marktzeile einer Ware in einem anderen Hafen, nach dem Handelsbuch. null: Die Preise dort kennt der Spieler nicht */
  function marketAt(port, item) {
    const p = ui.data().board?.[port]?.prices[item];
    return p ? { item, base: GOODS[item].base, stock: p.stock, target: p.target, order: orderFor(port, item) } : null;
  }
  /** Die beiden Strecken: wo geladen wird, wohin es geht, welche Ware an Bord soll */
  const legOut = () => ({ id: 'out', cargo, from: here(), to, market: ui.market, own: { hold: ui.goodsAt('ship'), store: ui.goodsAt('port') } });
  const legBack = () => ({ id: 'back', cargo: backCargo, from: to, to: here(), market: item => marketAt(to, item), own: { store: ui.goodsIn(to) } });
  /** Ware am Markt, die man nicht kaufen darf oder kann, hat max 0. Am Ziel darf man alles bestellen: Was dann da ist, zeigt sich erst dort */
  function available(leg, src, item) {
    if (src !== 'market') return leg.own[src][item] ?? 0;
    if (leg.id === 'back') return orderFor(leg.from, item) ? 0 : 1000;
    const m = leg.market(item);
    return !m || m.order ? 0 : Math.min(1000, Math.floor(m.stock));
  }
  /** Erlös am Ziel, geschätzt nach dem Handelsbuch */
  function proceeds(dest, item, n) {
    const m = marketAt(dest, item), o = m?.order;
    return m && n ? sellTotal(m, n) + (o ? Math.min(n, o.left) * o.bonus : yardBonus(m, n, yardAt(dest, item))) : 0;
  }
  /** Wie alt sind die Preise, mit denen gerechnet wird? */
  const basis = id => (known(id)?.live ? 'mit den Preisen von jetzt' : `mit Preisen ${ui.since(known(id))}`);
  /** So viel kommt wohl an: Beim Einkauf am Ziel nur, was es laut Handelsbuch bis zum Höchstpreis gibt */
  const likely = leg => (leg.id === 'back' && known(to) ? { ...leg.cargo, market: Object.fromEntries(Object.entries(leg.cargo.market).map(([i, n]) => [i, countBelow(marketAt(to, i), n, limitOf(i, n))])) } : leg.cargo);
  const income = leg => Object.entries(allOf(likely(leg))).reduce((a, [i, n]) => a + proceeds(leg.to, i, n), 0);
  const purchase = leg => Object.entries(leg.cargo.market).reduce((a, [i, n]) => a + buyTotal(leg.market(i), n), 0);
  /** Höchstpreis je Stück für den Einkauf am Ziel: eingetippt oder ein Vorschlag nach dem Handelsbuch, sonst nach dem üblichen Preis */
  function limitOf(item, n) {
    const m = marketAt(to, item);
    return limits[item] ?? suggestLimit(m?.stock >= 1 ? lastPrice(m, Math.max(1, Math.min(n, Math.floor(m.stock)))) : GOODS[item].base);
  }
  const limitsNow = () => Object.fromEntries(Object.entries(backCargo.market).map(([i, n]) => [i, limitOf(i, n)]));
  /** Was der Einkauf am Ziel nach dem Handelsbuch wohl kostet. Kennt man die Preise nicht, das ganze Einkaufsgeld */
  const expected = (back, purse) => (known(to) ? Object.entries(likely(back).market).reduce((a, [i, n]) => a + (n ? buyTotal(marketAt(to, i), n) : 0), 0) : purse);

  /** Zeile unter einer bestellten Ware: Höchstpreis je Stück */
  function limitRow(item, n) {
    const limit = limitOf(item, n), m = marketAt(to, item), k = m && countBelow(m, n, limit);
    const input = el('input', { type: 'number', inputMode: 'numeric', min: 1, max: 100000, step: 1, value: String(limit), disabled: ui.busy(), ariaLabel: `Höchstpreis je Stück ${good(item)}` });
    input.addEventListener('change', () => { const v = Math.min(100000, Math.round(Number(input.value))); if (v >= 1) limits[item] = v; else delete limits[item]; ui.clearMessage(); ui.render(); });
    return el('label', { className: 'tv-limit' }, 'Höchstens ', input, ' G je Stück',
      m && k < n ? el('span', { className: 'poor' }, k ? `Laut Handelsbuch bekommt er dafür nur ${fmt(k)}.` : 'Laut Handelsbuch bekommt er dafür nichts.') : null);
  }

  function goodsRow(c, leg, src, item) {
    const { cargo } = leg, order = leg.id === 'back' && src === 'market', have = available(leg, src, item), n = Math.min(cargo[src][item] ?? 0, have), room = Math.max(0, c.cap - total(allOf(cargo)) + n), max = Math.min(have, room);
    const set = v => { const k = Math.max(0, Math.min(max, Math.round(v) || 0)); if (k) cargo[src][item] = k; else delete cargo[src][item]; ui.clearMessage(); ui.render(); };
    const input = el('input', { type: 'number', inputMode: 'numeric', min: 0, max, step: 1, value: String(n), disabled: ui.busy() || !max, ariaLabel: `Menge ${good(item)}` });
    input.addEventListener('change', () => set(Number(input.value)));
    const m = leg.market(item), stock = order ? Math.floor(m?.stock ?? 0) : have, most = order && m ? Math.min(max, stock) : max, there = known(leg.to) ? proceeds(leg.to, item, 10) / 10 : null, cost = src === 'market' && stock >= 10 ? buyTotal(m, 10) / 10 : null;
    const price = x => x.toLocaleString('de-DE', { maximumFractionDigits: 1 });
    return el('div', { className: `ws-row${n ? ' tv-picked' : ''}` },
      el('span', {}, el('b', {}, good(item)),
        el('small', {}, order && !m ? `${ISLANDS[leg.from].produce[item] ? 'wird dort hergestellt' : 'vielleicht da'} · üblich ${price(GOODS[item].base)} G` : `${fmt(stock)} da`, cost != null ? ` · ${leg.id === 'out' ? 'hier' : 'dort'} ${price(cost)} G` : '', leg.id === 'out' ? ' · dort ' : ' · hier ', there == null ? 'unbekannt' : el('span', { className: cost == null ? '' : there > cost ? 'good' : 'poor' }, `${price(there)} G`))),
      el('span', { className: 'ws-acts' }, input,
        btn('Max', () => set(most), { cls: 'plain', disabled: !most || n === most }),
        n ? btn('×', () => set(0), { cls: 'plain', title: `${good(item)} weglassen` }) : null),
      order && n ? limitRow(item, n) : null);
  }

  function cargoView(c, leg) {
    const box = (src, label, items) => items.length ? [el('h4', {}, label), items.map(i => goodsRow(c, leg, src, i))] : null;
    const own = src => Object.keys(leg.own[src] ?? {}).filter(ui.isCargo);
    // Vom Markt zuerst, was am Ziel am meisten einbringt. Ohne bekannte Preise zuerst, was dort hergestellt wird
    const gain = i => {
      const m = leg.market(i);
      if (!m) return proceeds(leg.to, i, 20) - 20 * GOODS[i].base + (ISLANDS[leg.from].produce[i] ? 1e6 : 0);
      return proceeds(leg.to, i, 20) - (m.stock >= 20 ? buyTotal(m, 20) : Infinity);
    };
    const market = ui.data().market.map(m => m.item).filter(i => ui.isCargo(i) && available(leg, 'market', i) > 0).sort((a, b) => gain(b) - gain(a));
    const shown = all[leg.id] ? market : market.filter((i, k) => k < SHOWN || leg.cargo.market[i]);
    const out = leg.id === 'out', where = portName(leg.from);
    return el('section', { className: 'tv-leg' },
      el('h3', {}, `${out ? round ? 'Ladung hin' : 'Ladung' : `Ladung zurück nach ${portName(leg.to)}`} (${fmt(total(allOf(leg.cargo)))} von ${fmt(c.cap)})`),
      out && round ? el('p', { className: 'hint' }, 'Ohne Ladung segelt das Schiff leer hin und holt nur die Ware für die Rückfahrt.') : null,
      box('hold', 'Aus deinem Laderaum', own('hold')), box('store', out ? 'Aus deinem Hafenlager' : `Aus deinem Hafenlager in ${where}`, own('store')),
      out || known(leg.from) ? null : el('p', { className: 'hint' }, `Die Preise in ${where} kennst du nicht. Gib vor, was er höchstens zahlen darf. `, btn('In der Taverne nachfragen', () => show('rumors'), { cls: 'plain' })),
      box('market', out ? 'Frisch vom Markt, auf deine Kosten' : `Einkaufen in ${where}${known(leg.from) ? `, Bestand und Preis ${ui.since(known(leg.from))}` : ''}`, shown),
      market.length > SHOWN ? el('p', {}, btn(all[leg.id] ? 'Weniger zeigen' : `Alle ${market.length} Waren zeigen`, change(() => { all[leg.id] = !all[leg.id]; }), { cls: 'plain' })) : null);
  }

  /** Knöpfe, von denen genau einer gilt: [[wert, text], ...] */
  const pickOne = (options, value, set) => el('div', { className: 'ws-acts tv-choice' },
    options.map(([v, label]) => btn(label, change(() => set(v)), { cls: `toggle ${value === v ? 'on' : 'plain'}` })));
  const SELL = [[true, 'Gleich verkaufen'], [false, 'In mein Hafenlager']];

  function orderView(c) {
    const ports = Object.keys(c.quotes);
    to ??= ports.reduce((a, b) => (c.quotes[a].seconds <= c.quotes[b].seconds ? a : b));
    if (tavern().oneWay) round = false;
    const legs = round ? [legOut(), legBack()] : [legOut()], [out, back] = legs;
    // Bestände können sich ändern, während man wählt
    for (const leg of legs) for (const src in leg.cargo) for (const item in leg.cargo[src]) { const n = Math.min(leg.cargo[src][item], available(leg, src, item)); if (n > 0) leg.cargo[src][item] = n; else delete leg.cargo[src][item]; }
    const offer = id => (round ? c.quotes[id].round : c.quotes[id]), q = offer(to);
    const n = total(allOf(cargo)), m = back ? total(allOf(backCargo)) : 0;
    const goodsGold = purchase(out), purse = back ? purseFor(backCargo.market, limitsNow()) : 0, sum = q.price + goodsGold + purse;
    const earned = (sell ? income(out) : 0) + (back && backSell ? income(back) : 0), blind = sell && n > 0 && !known(to);
    const full = tavern().mine.length >= tavern().max;
    const why = !c.fit ? 'Das Schiff wird noch repariert' : q.missing ? 'Hier fehlt Proviant für die Fahrt' : full ? `Schon ${tavern().max} Fahrten unterwegs` : round && !m ? 'Erst Ladung für die Rückfahrt wählen' : !round && !n ? 'Erst Ladung wählen' : n > c.cap || m > c.cap ? 'Zu viel Ladung' : ui.gold() < sum ? `Kostet ${fmt(sum)} G, zu wenig Gold` : null;
    const line = (label, value, cls = '') => el('div', { className: `tv-line ${cls}` }, el('span', {}, label), el('b', {}, value));
    return el('div', { className: 'ws-paper' },
      el('div', { className: 'tv-head' }, portrait(c.look, c.name),
        el('div', { className: 'tv-info' },
          el('h3', {}, c.name), el('small', {}, c.ship), facts(c),
          el('span', {}, stars('Segelkunst', c.sail), el('small', {}, SAIL_TEXT[c.sail - 1])),
          el('span', {}, stars('Kampfkraft', c.fight), el('small', {}, FIGHT_TEXT[c.fight - 1]))),
        btn('‹ Andere Kapitäne', () => choose(null), { cls: 'plain' })),
      el('h3', {}, 'Wohin?'),
      tavern().oneWay ? null : pickOne([[false, 'Nur hin'], [true, 'Hin und zurück']], round, v => { round = v; }),
      el('div', { className: 'tv-ports' }, ports.map(id => el('button', {
        type: 'button', className: `tv-port${id === to ? ' on' : ''}`, ariaPressed: String(id === to), disabled: ui.busy(), onclick: change(() => { if (id !== to) { backCargo = emptyBack(); limits = {}; } to = id; }),
      }, el('b', {}, portName(id).replace('erbucht', 'er\u00adbucht')), el('span', {}, `${fmt(offer(id).price)} G`),
      el('small', {}, minutes(offer(id).seconds), ' · ', el('span', { className: offer(id).danger ? 'poor' : 'good' }, dangerLabel(offer(id).danger)))))),
      el('div', { className: 'ws-cols' }, el('div', {}, legs.map(leg => cargoView(c, leg))),
        el('section', {},
          el('h3', {}, round ? `Ankunft in ${portName(to)}` : 'Bei der Ankunft'),
          pickOne(SELL, sell, v => { sell = v; }),
          el('p', { className: 'hint' }, sell ? 'Der Erlös kommt sofort zu deinem Gold, zu den Preisen, die bei der Ankunft gelten.' : `Die Ware wartet in ${portName(to)} auf dich.`),
          back ? [
            el('h3', { style: 'margin-top:14px' }, `Rückkehr nach ${portName(here())}`),
            pickOne(SELL, backSell, v => { backSell = v; }),
            el('p', { className: 'hint' }, `${c.name} lädt in ${portName(to)}, was dann noch da ist, und kommt damit zurück.`)] : null,
          el('h3', { style: 'margin-top:14px' }, 'Kosten'),
          line(round ? 'Heuer für beide Strecken' : 'Heuer', `${fmt(q.price - q.kitGold)} G`),
          line(`Ausrüstung: ${goods(q.kit) || 'nichts nötig'}`, `${fmt(q.kitGold)} G`),
          goodsGold ? line('Ware vom Markt', `${fmt(goodsGold)} G`) : null,
          purse ? line(`Einkaufsgeld für ${portName(to)}`, `${fmt(purse)} G`) : null,
          line('Zusammen', `${fmt(sum)} G`, 'sum'),
          earned && !blind ? line(round ? 'Erlös, geschätzt' : `Erlös in ${portName(to)}, geschätzt`, `${fmt(earned)} G`, earned > sum - purse + (purse ? expected(back, purse) : 0) ? 'good' : 'poor') : null,
          blind ? el('p', { className: 'hint' }, `Was der Verkauf bringt, ist ungewiss: Die Preise in ${portName(to)} kennst du nicht.`) : earned ? el('p', { className: 'hint' }, known(to) ? `Gerechnet ${basis(to)}. Bei der Ankunft kann es anders aussehen.` : `Gerechnet mit den Preisen von jetzt in ${portName(here())}, wenn er alles bekommt.`) : null,
          purse ? el('p', { className: 'hint' }, `Das Einkaufsgeld reicht für alles zum Höchstpreis. Ist Ware in ${portName(to)} teurer, lässt ${c.name} sie liegen. Was übrig bleibt, bekommst du nach dem Einkauf zurück.`) : null,
          el('p', { className: 'hint' }, `Von der Heuer samt Ausrüstung gehen ${fmt(q.advance)} G als Anzahlung an ${c.name}. ${fmt(q.rest)} G hebt der Wirt auf und zahlt sie ${round ? 'nach der Rückkehr' : 'bei der Ankunft'} aus. Geht das Schiff verloren, bekommst du sie zurück, die Ladung ist aber weg.`),
          el('div', { className: 'tv-go' }, btn(why ?? `Anheuern für ${fmt(sum)} G`, () => { hiring = true; act({ action: 'cap_hire', captain: c.id, to, cargo, sell, back: round ? { cargo: backCargo, sell: backSell, limits: limitsNow() } : null, max: sum }); }, { disabled: !!why })))));
  }

  // ------------------------------------------------------------ Fahrten

  function voyagesView() {
    const fate = sold => sold ? 'wird am Ziel verkauft' : 'kommt ins Hafenlager';
    const status = v => v.state === 'sailing' ? `auf See, noch ${minutes(v.seconds ?? 0)}` : v.state === 'fleeing' ? 'flieht gerade vor einer Gefahr!' : v.state === 'booking' ? 'angekommen, wird abgerechnet' : `liegt in ${portName(v.at)} und läuft gleich aus`;
    return el('div', { className: 'ws-paper' },
      tavern().mine.length ? tavern().mine.map(v => el('div', { className: 'tv-voyage' }, portrait(v.look, v.captain),
        el('div', { className: 'tv-info' },
          el('b', {}, `${v.captain}: ${v.leg === 'zurueck' ? 'zurück von ' : ''}${portName(v.from)} nach ${portName(v.to)}`),
          el('span', { className: v.state === 'fleeing' ? 'poor' : 'good' }, status(v)),
          el('small', {}, `${v.ship} · ${total(v.cargo) ? `${goods(v.cargo)} · ${fate(v.sell)}` : 'ohne Ladung'}`),
          v.back ? el('small', {}, `Danach zurück nach ${portName(v.from)} mit ${goods(v.back.cargo)}${Object.keys(v.back.limits).length ? ` (${Object.entries(v.back.limits).map(([i, g]) => `${good(i)} für höchstens ${fmt(g)} G je Stück`).join(', ')})` : ''} · ${fate(v.back.sell)}`) : null,
          el('small', {}, `Beim Wirt liegen noch ${fmt(v.rest)} G bis zur ${v.back || v.leg === 'zurueck' ? 'Rückkehr' : 'Ankunft'}.${v.purse ? ` ${fmt(v.purse)} G Einkaufsgeld sind an Bord.` : ''}`))))
        : el('p', { className: 'hint' }, 'Zurzeit ist niemand für dich unterwegs.'),
      el('p', { className: 'hint' }, `Du kannst bis zu ${tavern().max} Fahrten gleichzeitig in Auftrag geben. Auf der Seekarte sind deine Kapitäne grün.`));
  }

  // ------------------------------------------------------------ Gerüchte

  /** Der Wirt verkauft die Preise von jetzt aus einem anderen Hafen. Was man am wenigsten kennt, steht oben */
  function rumorsView() {
    const gold = BOOK_RULES.rumorGold, poor = ui.gold() < gold;
    const age = id => (known(id) ? ui.ageOf(known(id)) : Infinity);
    const ports = Object.keys(ISLANDS).filter(id => !known(id)?.live).sort((a, b) => (age(a) === age(b) ? 0 : age(b) - age(a)));
    return el('div', { className: 'ws-paper' },
      el('p', {}, `Seeleute reden gern. Für ${gold} Gold erzählt dir der Wirt, was in einem anderen Hafen gerade im Lager liegt und was es kostet. Du findest die Preise danach im Markt unter „Handelsbuch“.`),
      ports.map(id => {
        const b = known(id);
        return el('div', { className: 'ws-row' },
          el('span', {}, el('b', {}, portName(id)),
            el('small', {}, b ? `Dein Stand: ${ui.since(b)}, ${SOURCES[b.by]}` : 'Preise unbekannt'),
            el('small', {}, `Stellt her: ${Object.keys(ISLANDS[id].produce).map(good).join(', ')}`)),
          btn(`Zuhören (${gold} G)`, () => act({ action: 'book_rumor', port: id }), { disabled: poor }));
      }),
      ports.length ? null : el('p', { className: 'hint' }, 'Du hast überall eigene Leute und weißt mehr als der Wirt.'));
  }

  // ------------------------------------------------------------ Rahmen

  return {
    open() { view = 'captains'; chosen = null; hiring = false; scroll.scrollTop = 0; },
    show,
    render() {
      const t = tavern(), msg = ui.message();
      if (hiring && !ui.busy()) {                          // Antwort auf das Anheuern ist da
        hiring = false;
        if (!msg.bad) { chosen = null; reset(); view = 'voyages'; scroll.scrollTop = 0; }
      }
      const c = view === 'captains' ? captain() : null;
      title.replaceChildren(el('h2', {}, 'Taverne'), el('p', {}, `${ui.data().port?.name} · ${t.captains.length === 1 ? 'ein freier Kapitän' : `${t.captains.length || 'keine'} freie Kapitäne`}`));
      page.replaceChildren(
        el('div', { className: 'ws-views', role: 'tablist' }, [['captains', 'Kapitäne'], ['voyages', `Deine Fahrten${t.mine.length ? ` (${t.mine.length})` : ''}`], ['rumors', 'Gerüchte']].map(([id, label]) => el('button', {
          type: 'button', role: 'tab', ariaSelected: String(view === id), className: view === id ? 'on' : '', onclick: () => show(id),
        }, label))),
        view === 'rumors' ? rumorsView() : t.unavailable ? el('div', { className: 'ws-paper' }, el('p', { className: 'ws-note' }, t.unavailable)) : view === 'voyages' ? voyagesView() : c ? orderView(c) : listView());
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
