// =====================================================================
// KASERNE: eigener Bildschirm für die Armee im Heimathafen.
//
// Oben Rekruten und Ausbildung, daneben die Truppen im Lager und auf den
// Schiffen, darunter Landung, Ausbau und Umzug. port.js öffnet ihn, hält
// die Daten vom Server und schickt die Aktionen (troop_...). Was erlaubt ist
// und was es kostet, steht in src/army/troops.js. Der Rahmen (ws-...) ist
// derselbe wie bei den Werkstätten.
// =====================================================================

import { GOODS, ISLANDS } from '../config/wirtschaft.js';
import { TROOPS, BARRACKS, ARMY_RULES, NESTS } from '../config/truppen.js';
import { islandById, isletById } from '../world/map.js';
import * as A from '../army/troops.js';
import { barracksScene, trooper } from './kasernenart.js';

const STEP = 5;                  // so viele gehen je Tipp an oder von Bord
const LATER = 'Kaserne Stufe 4 und 5 mit noch stärkeren Truppen kommen später dazu.';

/** ui: Helfer aus port.js, wie bei createWorkshopScreen (workshop.js) */
export function createBarracksScreen(ui) {
  const { el, fmt, fmtLeft, btn, act } = ui;
  let tier = null, qty = 10;       // was ausgebildet werden soll
  let moving = false;              // Umzug angetippt, wartet auf die Bestätigung

  const title = el('div', { className: 'ws-title' }), art = el('div', { style: 'height:100%' });
  const hero = el('div', { className: 'ws-hero' }, art, title);
  const page = el('div', { className: 'ks-page' }), foot = el('div', { className: 'ws-foot' });
  const scroll = el('div', { className: 'ws-scroll' }, hero, page);
  const screen = el('div', { className: 'ws-screen' }, scroll, foot);
  screen.dataset.type = 'kaserne';

  const troops = () => ui.data().barracks, army = () => ui.data().army;
  const now = () => ui.data().workshop.now, scale = () => ui.data().workshop.timeScale || 1;
  const here = () => ui.data().port.id;
  const portName = id => islandById(id)?.name ?? id;
  const row = item => army().rows[item];
  const have = item => ui.goodsIn(army().port)[item] ?? 0;
  const change = fn => () => { fn(); ui.clearMessage(); ui.render(); };
  const span = seconds => fmtLeft(seconds * 1000 / scale());

  /** Was etwas kostet: Material mit dem, was davon schon im Hafenlager liegt, darunter das Gold */
  function costView(goods, q) {
    return el('ul', { className: 'yard-mat ks-cost', ariaLabel: 'Kosten' },
      Object.entries(goods).map(([item, n]) => {
        const own = q.own[item] ?? 0, gone = q.missing[item] ?? 0;
        return el('li', { className: gone ? 'gone' : own >= n ? 'own' : '' }, `${fmt(n)} ${GOODS[item].name}`,
          gone ? ` · ${fmt(gone)} fehlt` : own >= n ? ' · hast du' : own ? ` · ${fmt(own)} von dir` : '');
      }));
  }
  const buyHint = q => (Object.keys(q.missing).length ? `In ${portName(army().port)} gibt es gerade nicht genug davon. Bring es selbst ins Hafenlager.`
    : q.market ? `Was dir im Hafenlager fehlt, kauft die Kaserne für ${fmt(q.market)} G am Markt.` : 'Das Material kommt komplett aus deinem Hafenlager.');
  /** Knopf mit Preis. Zu teuer oder Material fehlt: gesperrt */
  const payBtn = (label, q, msg) => {
    const gone = Object.keys(q.missing).length > 0;
    return btn(gone ? 'Material fehlt' : `${label} (${fmt(q.gold)} G)`, () => act({ ...msg, max: Math.ceil(q.gold * 1.05) + 1 }), { disabled: gone || q.gold > ui.gold() });
  };

  // ------------------------------------------------------------ Noch keine Kaserne

  function foundView() {
    const b = BARRACKS[0], q = A.barracksQuote(0, have, row), isl = army();
    return [
      el('div', { className: 'ws-paper' },
        el('h3', {}, `Kaserne in ${portName(here())} bauen`),
        el('p', {}, 'In der Kaserne bildest du Truppen aus. Sie fahren auf deinen Schiffen mit und können zwei Dinge: ',
          el('b', {}, 'angeschlagene Schiffe entern'), ', dann gehört dir die ganze Ladung und das beschädigte Schiff, und ', el('b', {}, 'Piratennester auf den kleinen Inseln plündern'), '.'),
        el('p', {}, `${portName(here())} wird damit dein Heimathafen. Die Insel hat ${fmt(Math.round(isl.pop))} Einwohner, es melden sich etwa ${fmt(Math.round(A.recruitRate(isl)))} Rekruten je Stunde. Umziehen kannst du später, das kostet aber ${fmt(ARMY_RULES.move.gold)} Gold und ${ARMY_RULES.move.hours} Stunden.`),
        costView(b.goods, q), el('p', { className: 'hint' }, `${buyHint(q)} Die Kaserne belegt keinen Werkstattplatz und steht sofort.`),
        el('div', { className: 'ws-acts' }, payBtn('Kaserne bauen', q, { action: 'troop_build' }))),
      el('div', { className: 'ws-paper' },
        el('h3', {}, 'Wo lohnt es sich?'),
        el('p', { className: 'hint' }, 'Große, gut versorgte Inseln schicken mehr Rekruten. Fehlendes Material kauft die Kaserne auf dem Markt ihrer Insel.'),
        el('ul', { className: 'ks-ports' }, Object.keys(ISLANDS).map(id => el('li', { className: id === here() ? 'on' : '' }, el('b', {}, portName(id)), el('small', {}, islandById(id).character ?? ''))))),
    ];
  }

  // ------------------------------------------------------------ Ausbildung

  function trainView() {
    const t = troops(), isl = army(), q = t.queue, n = Math.floor(t.recruits.n), cap = A.recruitCap(isl), rate = A.recruitRate(isl) * scale();
    const recruits = el('p', {}, el('b', { className: 'ks-big' }, fmt(n)), ` von ${fmt(cap)} Rekruten warten. ${n >= cap ? 'Mehr melden sich erst, wenn du welche ausbildest.' : `Etwa ${fmt(Math.round(rate))} kommen je Stunde dazu.`}`,
      isl.food < 0.8 ? el('span', { className: 'poor' }, ` In ${portName(t.home)} ist das Essen knapp, deshalb melden sich weniger.`) : null);
    if (q) {
      const until = q.start + q.each * q.qty;
      return el('section', {}, el('h3', {}, 'Ausbildung'),
        el('div', { className: 'ks-now' }, trooper(q.tier), el('div', {},
          el('b', {}, `${q.qty} ${TROOPS[q.tier].name}`), el('span', {}, `${q.done} sind fertig, der Rest `, ui.left(until, 'noch ')), ui.bar(q.start, until))),
        el('p', { className: 'hint' }, 'Die Ausbildung läuft weiter, auch wenn du nicht da bist. Fertige Leute gehen sofort ins Truppenlager.'), recruits);
    }
    if (!tier || tier > t.level) tier = t.level;
    const max = A.trainMax(t), block = A.trainBlock(t, tier, now());
    qty = Math.max(1, Math.min(qty, max || 1));
    const cost = A.trainQuote(tier, qty, have, row), T = TROOPS[tier];
    const goods = Object.fromEntries(Object.keys(T.goods).map(i => [i, (cost.own[i] ?? 0) + (cost.buy[i] ?? 0) + (cost.missing[i] ?? 0)]));
    const range = el('input', { type: 'range', min: 1, max: Math.max(1, max), value: qty, disabled: ui.busy() || max < 2, ariaLabel: 'Anzahl' });
    range.addEventListener('change', change(() => { qty = Number(range.value); }));
    const shown = el('b', { className: 'ks-big' }, String(qty));
    range.addEventListener('input', () => { shown.textContent = range.value; });
    return el('section', {}, el('h3', {}, 'Ausbildung'), recruits,
      el('div', { className: 'ks-tiers' }, A.TIERS.map(k => {
        const o = TROOPS[k], shut = k > t.level;
        return el('button', { type: 'button', className: `ks-tier${k === tier ? ' on' : ''}${shut ? ' shut' : ''}`, disabled: ui.busy() || shut, ariaPressed: String(k === tier), onclick: change(() => { tier = k; }) },
          trooper(k), el('b', {}, o.name), el('small', {}, shut ? `ab Kaserne Stufe ${k}` : `Stufe ${k} · Kraft ${o.strength.toLocaleString('de-DE')}`));
      })),
      el('p', { className: 'hint' }, T.about),
      block ? el('p', { className: 'ws-note' }, block) : [
        el('div', { className: 'ws-amount' }, shown, range, btn('Höchstzahl', change(() => { qty = max; }), { disabled: qty >= max, cls: 'plain' })),
        costView(goods, cost),
        el('p', { className: 'hint' }, `Dauert ${span(T.seconds * qty)}. Lohn ${fmt(cost.labour)} G. ${buyHint(cost)}`),
        el('div', { className: 'ws-acts' }, payBtn(`${qty} ausbilden`, cost, { action: 'troop_train', tier, qty }))]);
  }

  // ------------------------------------------------------------ Truppen im Lager und an Bord

  const menLine = men => (A.sizeOf(men) ? `${A.menText(men)}, Kraft ${fmt(Math.round(A.strengthOf(men)))}` : 'niemand');

  function shipView(s) {
    const t = troops(), on = t.aboard[s.id] ?? {}, n = A.sizeOf(on), room = A.roomAboard(s.type), free = room - n;
    const near = s.port === t.home && s.status === 'im_hafen' && !s.captain, shut = A.isClosed(t, now());
    if (!near && !n) return null;
    return el('div', { className: 'ks-ship' },
      el('div', { className: 'ws-row' }, el('span', {}, el('b', {}, `${s.typeName} ${s.name}`), el('small', {}, near ? `${n} von ${room} Plätzen besetzt${n ? ` · Kraft ${fmt(Math.round(A.strengthOf(on)))}` : ''}` : `${s.portName ? `liegt in ${s.portName}` : 'unterwegs'} · ${menLine(on)}`))),
      !near ? el('p', { className: 'hint' }, `Von Bord gehen sie nur in ${portName(t.home)}.`)
        : A.TIERS.filter(k => on[k] || t.camp[k]).map(k => {
          const a = on[k] ?? 0, c = t.camp[k] ?? 0, move = q => act({ action: 'troop_load', ship: s.id, tier: k, qty: q });
          return el('div', { className: 'ks-load' },
            el('span', {}, el('b', {}, TROOPS[k].name), el('small', {}, `${a} an Bord · ${c} im Lager`)),
            btn(`−${Math.min(STEP, a) || STEP}`, () => move(-Math.min(STEP, a)), { disabled: !a || shut, cls: 'plain', title: 'Zurück ins Truppenlager' }),
            btn(`+${Math.min(STEP, c, free) || STEP}`, () => move(Math.min(STEP, c, free)), { disabled: !c || !free || shut, cls: 'plain', title: 'An Bord' }),
            btn('Auffüllen', () => move(Math.min(c, free)), { disabled: !c || !free || shut }));
        }));
  }

  function campView() {
    const t = troops(), ships = ui.data().profile.ships.map(shipView).filter(Boolean), limit = A.armyLimit(t), size = A.armySize(t);
    return el('section', {}, el('h3', { className: 'ws-count' }, 'Deine Truppen', el('small', { className: size >= limit ? 'poor' : '' }, `${size} von ${limit}`)),
      el('div', { className: 'ws-row' }, el('span', {}, el('b', {}, 'Truppenlager'), el('small', {}, menLine(t.camp)))),
      ships.length ? ships : el('p', { className: 'hint' }, `Truppen gehen in ${portName(t.home)} an Bord. Dort liegt gerade keins deiner Schiffe.`),
      size ? el('p', { className: 'hint' }, 'Sinkt ein Schiff, sind die Truppen an Bord verloren.') : null);
  }

  // ------------------------------------------------------------ Landung, Ausbau, Umzug, Neuigkeiten

  function raidView() {
    const r = troops().raid;
    if (!r) return null;
    const isl = isletById(r.islet)?.name ?? 'einer Insel', nest = NESTS.levels[r.level].name;
    const goods = Object.entries(r.goods).filter(([, n]) => n > 0).map(([i, n]) => `${fmt(n)} ${GOODS[i].name}`).join(', ');
    const text = r.state === 'kampf' ? ['', `${menLine(r.men)} kämpfen gegen das ${nest}. Liegt eins deiner Schiffe davor, geht es doppelt so schnell und weniger Leute fallen.`]
      : r.state === 'sieg' ? ['good', `${nest} erobert! ${menLine(r.men)} warten am Strand${goods || r.gold ? ` mit ${[r.gold ? `${fmt(r.gold)} Gold` : '', goods].filter(Boolean).join(', ')}` : ''}. Segle hin und hol sie ab.`]
        : ['poor', `Der Angriff ist gescheitert. ${menLine(r.men)} warten am Strand darauf, dass du sie abholst.`];
    return el('div', { className: 'ws-paper' }, el('h3', {}, `Landung auf ${isl}`), el('p', { className: text[0] }, text[1]),
      r.state === 'kampf' ? el('div', { className: 'ws-prog ks-raid' }, el('i', { style: `width:${Math.round(100 * (1 - r.left / r.total))}%` })) : null,
      r.state === 'kampf' ? el('p', { className: 'hint' }, `Ohne Schiff davor noch etwa ${fmtLeft(r.left * 1000)}.`) : null);
  }

  function raiseView() {
    const t = troops(), b = BARRACKS[t.level];
    if (t.build) return el('section', {}, el('h3', {}, `Ausbau auf Stufe ${t.build.to}`), el('p', {}, 'Die Handwerker sind bei der Arbeit, ', ui.left(t.build.until, 'noch '), '. Ausbilden kannst du so lange weiter.'), ui.bar(t.build.start, t.build.until));
    if (!b) return el('section', {}, el('h3', {}, 'Kaserne'), el('p', {}, 'Deine Kaserne ist voll ausgebaut.'), el('p', { className: 'hint' }, LATER));
    const q = A.barracksQuote(t.level, have, row);
    return el('section', {}, el('h3', {}, `Kaserne auf Stufe ${t.level + 1} ausbauen`),
      el('p', {}, `Schaltet ${TROOPS[t.level + 1].name} frei. Platz für ${b.army} statt ${A.armyLimit(t)} Truppen, ${b.batch} statt ${BARRACKS[t.level - 1].batch} auf einmal in Ausbildung.`),
      costView(b.goods, q), el('p', { className: 'hint' }, `Dauert ${span(b.minutes * 60)}. ${buyHint(q)}`),
      el('div', { className: 'ws-acts' }, payBtn('Ausbauen', q, { action: 'troop_build' })));
  }

  function moveView() {
    const t = troops(), M = ARMY_RULES.move;
    if (A.isClosed(t, now())) return el('section', {}, el('h3', {}, 'Umzug'), el('p', { className: 'ws-note' }, `Die Kaserne zieht nach ${portName(t.home)} um und ist noch geschlossen, `, ui.left(t.closedUntil, 'noch '), '.'));
    if (here() === t.home) return el('section', {}, el('h3', {}, 'Heimathafen'), el('p', { className: 'hint' }, `Deine Kaserne steht in ${portName(t.home)}. Umziehen kannst du, wenn du in einem anderen Hafen liegst.`));
    const wait = t.build || t.queue;
    return el('section', {}, el('h3', {}, `Umzug nach ${portName(here())}`),
      el('p', { className: 'hint' }, `Kostet ${fmt(M.gold)} Gold und dauert ${span(M.hours * 3600)}. So lange bildet sie nicht aus. Die Truppen im Lager ziehen mit.`),
      wait ? el('p', { className: 'ws-note' }, 'Warte, bis Ausbau und Ausbildung fertig sind.')
        : el('div', { className: 'ws-acts' }, moving
          ? [btn(`Ja, umziehen (${fmt(M.gold)} G)`, () => { moving = false; act({ action: 'troop_move' }); }, { disabled: ui.gold() < M.gold }), btn('Doch nicht', change(() => { moving = false; }), { cls: 'plain' })]
          : btn('Hierher umziehen', change(() => { moving = true; }), { disabled: ui.gold() < M.gold, cls: 'plain' })));
  }

  function newsView() {
    const n = troops().news;
    return n.length ? el('div', { className: 'ws-paper' }, el('h3', {}, 'Neuigkeiten'), n.slice().reverse().map(x => el('p', { className: x.bad ? 'poor' : '' }, x.text)), btn('Gelesen', () => act({ action: 'troop_seen' }), { cls: 'plain' })) : null;
  }

  function useView() {
    return el('div', { className: 'ws-paper' }, el('h3', {}, 'Was machen Truppen?'),
      el('div', { className: 'ws-cols' },
        el('section', {}, el('p', {}, el('b', {}, 'Entern. '), 'Zerschieß zuerst Rumpf oder Mannschaft des Gegners auf unter die Hälfte, geh dann längsseits und gleich seine Fahrt an. Landratten reichen für Schaluppen und Händler, für Briggs brauchst du Musketiere, für Fregatten Seesoldaten. Die Ladung gehört danach dir. Das Schiff kommt schwer beschädigt in den nächsten Hafen, dort kannst du es in der Werft herrichten oder zerlegen.')),
        el('section', {}, el('p', {}, el('b', {}, 'Plündern. '), 'Auf der Seekarte zeigt eine schwarze Flagge jedes Piratennest. Halte im roten Ring davor an und schick deine Leute an Land. Wer gewinnt, wartet mit der Beute am Strand, bis du sie abholst.'))),
      el('p', { className: 'hint' }, 'Beides geht auf See mit dem Knopf, der dann erscheint, am PC auch mit der Taste T.'));
  }

  let drawn = '';
  return {
    open() { tier = null; moving = false; scroll.scrollTop = 0; },
    render() {
      const t = troops(), msg = ui.message(), key = `${t.level}/${t.queue?.tier ?? ''}`;
      if (key !== drawn) { drawn = key; art.replaceChildren(barracksScene(t.level, t.queue?.tier)); }
      title.replaceChildren(el('h2', {}, 'Kaserne'), el('p', {}, t.level ? `Stufe ${t.level} in ${portName(t.home)} · ${A.armySize(t)} von ${A.armyLimit(t)} Truppen` : 'Du hast noch keine Kaserne'));
      const keep = scroll.scrollTop;
      page.replaceChildren(...[newsView(), raidView(), t.level ? [el('div', { className: 'ws-paper ws-cols' }, trainView(), campView()), el('div', { className: 'ws-paper ws-cols' }, raiseView(), moveView()), useView()] : foundView()].flat().filter(Boolean));
      scroll.scrollTop = keep;
      foot.replaceChildren(msg.text ? el('p', { className: `port-msg${msg.bad ? ' bad' : ''}`, role: 'status' }, msg.text) : '');
      return screen;
    },
  };
}

/** Neuigkeiten der Armee im Hafenfenster */
export function troopNews({ el, btn, act }, news, openScreen) {
  if (!news?.length) return null;
  return el('div', { className: 'ws-news' }, el('h3', {}, 'Neues von deinen Truppen'),
    news.slice(-4).map(n => el('p', { style: n.bad ? 'color:#ff9a80' : '' }, n.text)),
    btn('Verstanden', () => act({ action: 'troop_seen' })), btn('Zur Kaserne', openScreen, { cls: 'plain' }));
}
