// =====================================================================
// MANNSCHAFT: eigener Bildschirm für die festen Angestellten.
//
// Oben die Mannschaftskasse, darunter die beiden Plätze mit Können, Lohn,
// Arbeitsplatz und Perks, unten wer welche Werkstatt führt. port.js öffnet
// ihn, hält die Daten vom Server und schickt die Aktionen. Was erlaubt ist
// und was etwas kostet, steht in src/crew/crew.js. Der Rahmen (ws-...) ist
// derselbe wie bei Werkstätten und Taverne.
// =====================================================================

import { GOODS, ISLANDS } from '../config/wirtschaft.js';
import { SHIP_TYPES, insurancePays } from '../config/schiffe.js';
import * as C from '../crew/crew.js';
import * as WS from '../craft/workshop.js';
import { MAP } from '../world/map.js';
import { barrel, times, frameScene } from './workshopart.js';
import { portrait } from './tavernart.js';

const pct = n => `${(Math.round(n * 1000) / 10).toLocaleString('de-DE')} %`;
/** Wirkung von Stufen und Perks als kurzer Text */
const EFFECT = {
  speed: (n, role) => `+${pct(n)} Tempo${role === 'verwalter' ? ' der Werkstatt' : ''}`,
  buy: n => `kauft ${pct(n)} billiger`,
  sell: n => `verkauft ${pct(n)} teurer`,
  wage: n => `${pct(n)} weniger Lohn für die Arbeiter`,
  haggle: n => `handelt überall ${pct(n)} bessere Preise aus`,
  cap: n => `+${pct(n)} Laderaum`,
  seamanship: n => `+${pct(n)} Segelkunst`,
  fight: n => `+${n.toLocaleString('de-DE')} Kampfkraft`,
  skill: (n, role) => `+${pct(n)} ${role === 'krieger' ? 'Geschick im Kampf' : 'Segelkunst'}`,
  reload: n => `lädt die Kanonen ${pct(n)} schneller`,
  board: n => `Kugeln treffen die Mannschaft ${pct(n)} härter, nah am Feind lädt er Kartätschen`,
  repair: n => `repariert auf See ${pct(n)} schneller`,
  sight: n => `sieht Feinde ${pct(n)} weiter`,
  avoid: () => 'flieht vor Feinden in den nächsten Hafen',
};
const effectText = (o, role) => Object.entries(EFFECT).filter(([k]) => o[k]).map(([k, text]) => text(o[k], role)).join(', ');

const deck = `<defs><linearGradient id="himmel" x2="0" y2="1"><stop stop-color="#7fb7cf"/><stop offset="1" stop-color="#f3d9a4"/></linearGradient></defs>
  <path d="M0 0H640V130H0Z" fill="url(#himmel)"/><circle cx="500" cy="84" r="24" fill="#fff0c0"/><path d="M0 112H640V170H0Z" fill="#2f7f93"/>
  ${times(9, i => `<path d="M${i * 76 - 12} ${124 + i % 3 * 9}q14-7 28 0" stroke="#bfe4e6" stroke-width="2" fill="none"/>`)}
  <path d="M0 158H640V220H0Z" fill="#8a5a2e"/>${times(5, i => `<path d="M0 ${168 + i * 12}H640" stroke="#5f3a19" stroke-width="2"/>`)}
  <path d="M0 122H640V132H0Z" fill="#6b4119" stroke="#2c1707" stroke-width="2"/>${times(22, i => `<path d="M${i * 30 + 8} 132V160" stroke="#6b4119" stroke-width="6"/>`)}
  <path d="M306 0H328V206H306Z" fill="#6b4119" stroke="#2c1707" stroke-width="2"/><path d="M190 0H450V52Q320 84 190 52Z" fill="#efe3c8" stroke="#6b5a40" stroke-width="2"/><path d="M180 0H460V8H180Z" fill="#54371e"/>
  <path d="M328 60L470 158M306 60L160 158" stroke="#3a210d" stroke-width="2.5"/>
  <g transform="translate(548 150)"><path d="M-9 0H9V48H-9Z" fill="#54371e" stroke="#2c1707" stroke-width="2"/>${times(8, i => `<path transform="rotate(${i * 45})" d="M0 0V-42" stroke="#54371e" stroke-width="5"/>`)}<circle r="29" fill="none" stroke="#8a5a2e" stroke-width="8"/><circle r="29" fill="none" stroke="#2c1707" stroke-width="1.5"/><circle r="8" fill="#d9b45a" stroke="#2c1707"/></g>
  ${barrel(408, 206, 1.05)}${barrel(446, 212, 0.95, '#7a4d26')}${barrel(232, 210, 1.1)}`;

/** ui: Helfer aus port.js, wie bei createWorkshopScreen (workshop.js) */
export function createCrewScreen(ui) {
  const { el, fmt, fmtLeft, btn, act } = ui;
  let menu = null;                 // aufgeklappt: { id, what: 'job' | 'fire' }
  let hiring = null;               // Platz, für den gerade jemand gesucht wird
  let choice = null;               // angetippter Perk { id, level, pick }, der noch bestätigt werden muss
  const drafts = new Map();        // Route, die noch nicht abgeschickt ist: Angestellter -> { a, b, out, back }

  const top = el('div', { className: 'ws-top' }), title = el('div', { className: 'ws-title' });
  const hero = el('div', { className: 'ws-hero' }, frameScene(deck), title);
  const page = el('div', { style: 'padding-top:12px' }), foot = el('div', { className: 'ws-foot' });
  const scroll = el('div', { className: 'ws-scroll' }, hero, page);
  const screen = el('div', { className: 'ws-screen' }, top, scroll, foot);
  screen.dataset.type = 'mannschaft';

  const crew = () => ui.data().crew;
  const shops = () => ui.data().workshop.shops;
  const now = () => ui.data().workshop.now;
  const here = () => ui.data().port?.id;
  const ships = () => ui.data().profile.ships;
  const portName = id => ISLANDS[id]?.name ?? ui.data().board?.[id]?.name ?? id;
  const good = i => GOODS[i]?.name ?? i;
  const shopName = s => `${WS.WORKSHOP_TYPES[s.type]?.name ?? 'Werkstatt'} in ${s.portName}`;
  const change = fn => () => { fn(); ui.clearMessage(); ui.render(); };
  const line = (label, value, cls = '') => el('div', { className: `tv-line ${cls}` }, el('span', {}, label), el('b', {}, value));
  /** Auswahlfeld. options: [[wert, text]] */
  function select(label, options, value, onpick, disabled = false) {
    const s = el('select', { disabled: ui.busy() || disabled, ariaLabel: label }, options.map(([v, text]) => el('option', { value: v }, text)));
    s.value = value ?? '';
    s.addEventListener('change', () => onpick(s.value || null));
    return s;
  }

  // ------------------------------------------------------------ Hinweise

  function introView() {
    const i = crew().intro;
    if (!i) return null;
    return el('div', { className: 'ws-paper mn-intro' },
      el('h3', {}, 'Neu: Deine Werkstätten brauchen jetzt jemanden, der sie führt'),
      el('p', {}, 'Eine Werkstatt arbeitet nur noch mit einem Verwalter, oder solange du selbst in ihrem Hafen liegst. Damit bei dir nichts plötzlich stillsteht, hast du ',
        el('b', {}, i.managed === 1 ? 'einen Verwalter' : `${i.managed} Verwalter`), i.managed === 1 ? ' geschenkt bekommen. Er arbeitet schon und nimmt seinen Lohn aus der Kasse der Werkstatt.' : ' geschenkt bekommen. Sie arbeiten schon und nehmen ihren Lohn aus der Kasse ihrer Werkstatt.'),
      i.idle ? el('p', {}, el('b', {}, i.idle === 1 ? 'Eine weitere Werkstatt' : `${i.idle} weitere Werkstätten`), ' hat niemanden mehr. Sie steht still, wenn du nicht dort bist. Ihre Ware und ihre Kasse bleiben erhalten.') : null,
      el('p', {}, 'Du kannst deinen Leuten hier jederzeit andere Aufgaben geben, zum Beispiel ein Handelsschiff führen oder neben dir in den Kampf segeln.'),
      btn('Verstanden', () => act({ action: 'crew_seen' })));
  }

  function newsView() {
    const n = crew().news;
    if (crew().intro || !n.length) return null;
    return el('div', { className: 'ws-paper' }, el('h3', {}, 'Neuigkeiten'), n.slice(-6).reverse().map(x => el('p', { className: x.bad ? 'poor' : '' }, x.text)),
      btn('Gelesen', () => act({ action: 'crew_seen' }), { cls: 'plain' }));
  }

  function cashView() {
    const c = crew();
    if (!c.list.some(e => e.role !== 'verwalter') && !c.cash) return null;
    return el('div', { className: 'ws-paper' },
      el('h3', {}, 'Mannschaftskasse'),
      el('div', { className: 'mn-cash' }, el('span', { className: 'ws-cash' }, `${fmt(c.cash)} Gold`),
        el('span', { className: 'ws-acts' },
          [100, 500, 2000].map(n => btn(`+${fmt(n)}`, () => act({ action: 'crew_cash', gold: n }), { disabled: ui.gold() < n })),
          btn('Alles entnehmen', () => act({ action: 'crew_cash', gold: -c.cash }), { disabled: !c.cash, cls: 'plain' }))),
      el('p', { className: 'hint' }, 'Hieraus bezahlen Kapitäne und Steuermann Lohn, Ware, Proviant, Kugeln und Reparaturen. Was Handelskapitäne einnehmen, kommt hier hinein. Verwalter nehmen ihren Lohn aus der Kasse ihrer Werkstatt.'));
  }

  // ------------------------------------------------------------ Einstellen

  function roleCards(e, pick) {
    return el('div', { className: 'mn-roles' }, Object.entries(C.ROLES).map(([role, r]) => el('button', {
      type: 'button', className: 'mn-role', disabled: ui.busy() || e?.role === role, onclick: () => pick(role),
    }, el('b', {}, r.name), el('small', {}, r.about),
    el('small', {}, e?.role === role ? 'macht das schon' : e?.xp[role] ? `kann er schon: Stufe ${C.levelOf(e, role)}` : `ab ${r.wage[0]} G Lohn je Stunde Arbeit`))));
  }

  function emptySlot(n) {
    const open = n < crew().slots, slot = open ? null : C.nextSlot(crew()), next = open || n === crew().slots;
    const cost = open ? C.CREW_RULES.rehire : slot.gold;
    if (!next) {
      const s = C.CREW_RULES.slots[n];
      return el('div', { className: 'ws-paper mn-card mn-empty' }, el('h3', {}, `Platz ${n + 1}`),
        el('p', { className: 'hint' }, `Kommt nach dem ersten: ${s.trips} eigene Fahrten in andere Häfen, ein Angestellter auf Stufe ${s.level} und ${fmt(s.gold)} Gold.`));
    }
    const missing = slot?.missing ?? [], poor = ui.gold() < cost;
    return el('div', { className: 'ws-paper mn-card mn-empty' },
      el('h3', {}, `Platz ${n + 1} ist ${missing.length ? 'noch gesperrt' : 'frei'}`),
      missing.length ? [
        el('p', {}, 'Zum Freischalten fehlt noch:'),
        el('ul', {}, missing.map(m => el('li', {}, m))),
        el('p', { className: 'hint' }, `Danach kostet der Platz einmalig ${fmt(cost)} Gold. Eine Fahrt zählt, wenn du in einem anderen Hafen anlegst.`)]
        : hiring === n ? [
          el('p', {}, `Welche Aufgabe soll er übernehmen? Das Handgeld beträgt ${fmt(cost)} Gold.`),
          roleCards(null, role => { hiring = null; act({ action: 'crew_hire', role }); }),
          btn('Abbrechen', change(() => { hiring = null; }), { cls: 'plain' })]
          : [el('p', { className: 'hint' }, 'Jeder Angestellte hat genau eine Aufgabe und wird darin mit der Zeit besser.'),
            btn(poor ? `Kostet ${fmt(cost)} G` : `Jemanden einstellen (${fmt(cost)} G)`, change(() => { hiring = n; }), { disabled: poor })]);
  }

  // ------------------------------------------------------------ Arbeitsplatz

  function managerPlace(e) {
    const s = shops().find(o => o.id === e.shop);
    return [
      el('div', { className: 'ws-row' }, el('span', {}, el('b', {}, 'Führt')),
        select('Werkstatt', [['', 'keine Werkstatt'], ...shops().map(o => [String(o.id), shopName(o)])], e.shop == null ? '' : String(e.shop), v => act({ action: 'crew_shop', id: e.id, shop: v ? Number(v) : null }), !shops().length)),
      !shops().length ? el('p', { className: 'hint' }, 'Du hast noch keine Werkstatt.') : s ? null : el('p', { className: 'ws-note' }, 'Ohne Werkstatt hat er nichts zu tun und bekommt auch keinen Lohn.')];
  }

  /** Was eine Route gerade einbringt: { out, back, gain } */
  function routeCheck(e, r) {
    const cap = e.ship ? C.capOf(e) : SHIP_TYPES.brigg.cargoCapacity, h = C.boost(e).haggle ?? 0;
    const row = (port, item) => { const p = ui.data().board[port]?.prices[item]; return { base: GOODS[item].base, stock: p.stock, target: p.target }; };
    const leg = (item, from, to) => (item ? C.bestLoad(row(from, item), row(to, item), cap, Infinity, h) : null);
    const out = leg(r.out, r.a, r.b), back = leg(r.back, r.b, r.a);
    return { out, back, gain: (out?.gain ?? 0) + (back?.gain ?? 0) };
  }

  /** Beste Route zu den Preisen von jetzt, gemessen am Gewinn je Strecke */
  function suggest(e) {
    const ids = Object.keys(ISLANDS), items = Object.keys(GOODS).filter(ui.isCargo), at = id => MAP.islands.find(i => i.id === id).port;
    let best = null;
    for (const a of ids) for (const b of ids) {
      if (a >= b) continue;
      const top = (from, to) => items.map(i => ({ i, gain: routeCheck(e, from === a ? { a, b, out: i } : { a, b, back: i }).gain })).sort((x, y) => y.gain - x.gain)[0];
      const out = top(a, b), back = top(b, a), score = (out.gain + back.gain) / (900 + Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y));
      if (!best || score > best.score) best = { score, r: { a, b, out: out.gain > 0 ? out.i : null, back: back.gain > 0 ? back.i : null } };
    }
    return best.r;
  }

  function routeView(e) {
    const ids = Object.keys(ISLANDS), items = Object.keys(GOODS).filter(ui.isCargo).sort((x, y) => good(x).localeCompare(good(y)));
    const r = drafts.get(e.id) ?? e.route ?? { a: here(), b: ids.find(i => i !== here()), out: null, back: null };
    const set = k => v => { drafts.set(e.id, { ...r, [k]: v }); ui.clearMessage(); ui.render(); };
    const ports = ids.map(i => [i, portName(i)]), goods = [['', 'leer'], ...items.map(i => [i, good(i)])];
    const valid = r.a !== r.b && (r.out || r.back), check = valid ? routeCheck(e, r) : null;
    const dirty = drafts.has(e.id) && JSON.stringify(r) !== JSON.stringify(e.route);
    const leg = (o, item, from) => (!item ? null : el('small', { className: o.gain ? 'good' : 'poor' }, o.gain ? `${good(item)}: ${fmt(o.qty)} Stück, etwa ${fmt(o.gain)} G Gewinn` : `${good(item)}: ${o.why === 'markt' ? `in ${portName(from)} gerade zu wenig da` : 'lohnt sich gerade nicht'}`));
    return el('div', { className: 'mn-route' },
      el('h4', {}, 'Handelsroute'),
      el('div', { className: 'mn-legs' },
        select('Erster Hafen', ports, r.a, set('a')), select('Ware auf dem Hinweg', goods, r.out, set('out')), el('span', {}, '→'),
        select('Zweiter Hafen', ports, r.b, set('b')), select('Ware auf dem Rückweg', goods, r.back, set('back')), el('span', {}, '→ zurück')),
      check ? el('p', { className: 'mn-check' }, leg(check.out, r.out, r.a), leg(check.back, r.back, r.b)) : el('p', { className: 'hint' }, r.a === r.b ? 'Wähle zwei verschiedene Häfen.' : 'Wähle mindestens eine Ware.'),
      el('div', { className: 'ws-acts' },
        dirty || !e.route ? btn('Route übernehmen', () => { drafts.delete(e.id); act({ action: 'crew_route', id: e.id, ...r }); }, { disabled: !valid }) : null,
        dirty ? btn('Verwerfen', change(() => drafts.delete(e.id)), { cls: 'plain' }) : null,
        btn('Beste Route von heute', change(() => drafts.set(e.id, suggest(e))), { cls: 'plain' })),
      el('p', { className: 'hint' }, 'Ohne Lohn und Proviant gerechnet. Er fährt nur, wenn es sich zu den Preisen beim Ablegen lohnt.'));
  }

  function shipPlace(e) {
    const s = e.ship, war = e.role === 'krieger';
    if (!s) {
      if (ships()[0]?.captain === undefined) return el('p', { className: 'ws-note' }, 'Kapitäne auf eigenen Schiffen brauchen die Datenbank-Migration 9 (docs/supabase.md).');
      const free = ships().filter(o => !o.captain && o.status === 'im_hafen' && o.id !== ui.data().profile.activeShip), near = free.filter(o => o.port === here());
      return [el('p', {}, 'Er braucht ein Schiff. Es muss hier im Hafen liegen, und du darfst es nicht selbst führen.'),
        near.length ? el('div', { className: 'ws-acts' }, near.map(o => btn(`${o.typeName} ${o.name} übergeben`, () => act({ action: 'crew_ship', id: e.id, ship: o.id }))))
          : el('p', { className: 'ws-note' }, free.length ? `Dein freies Schiff liegt in ${[...new Set(free.map(o => o.portName))].join(' und ')}.` : 'Du hast kein zweites Schiff. In der Werft kannst du eins kaufen, danach übernimmst du wieder das Kommando auf deinem alten.')];
    }
    const cond = el('small', {}, `Rumpf ${Math.round(s.cond.hull)} % · Takelage ${Math.round(s.cond.rig)} % · ${Math.round(s.cond.crew)} Mann · ${s.insured ? `versichert (${fmt(insurancePays(s.type))} G)` : 'nicht versichert'}`);
    return [
      el('div', { className: 'ws-row' }, el('span', {}, el('b', {}, `${SHIP_TYPES[s.type].name} ${s.name}`), cond),
        el('span', { className: 'ws-acts' },
          btn(war ? (e.on ? 'Segelt mit' : 'Bleibt im Hafen') : e.on ? 'Fährt' : 'Wartet', () => act({ action: 'crew_order', id: e.id, on: !e.on }), { disabled: !e.on && !war && !e.route, cls: `toggle ${e.on ? 'on' : 'plain'}`, title: e.on ? 'Im Hafen bleiben lassen' : 'Losschicken' }),
          btn('Schiff zurück', () => act({ action: 'crew_ship', id: e.id, ship: null }), { disabled: s.at === 'sea' || s.lost, cls: 'plain', title: s.at === 'sea' ? 'Geht nur, wenn das Schiff im Hafen liegt' : '' }))),
      war ? el('p', { className: 'hint' }, 'Er läuft mit dir aus, wenn sein Schiff im selben Hafen liegt. Er kämpft gegen jeden, der euch beschießt oder den du angreifst, aber auf andere Spieler schießt er nie zuerst. Sinkt sein Schiff, ist es weg.') : routeView(e)];
  }

  // ------------------------------------------------------------ Karte eines Angestellten

  /** Was macht er gerade? [Klasse, Text] */
  function doing(e) {
    const t = now();
    if (e.hurtUntil > t) return ['poor', `verletzt, noch ${fmtLeft(e.hurtUntil - t)}`];
    if (e.readyAt > t) return ['poor', `arbeitet sich ein, noch ${fmtLeft(e.readyAt - t)}`];
    if (e.role === 'verwalter') {
      const s = shops().find(o => o.id === e.shop);
      return !s ? ['poor', 'ohne Werkstatt'] : s.batch ? ['good', `stellt in ${s.portName} ${good(s.batch.item)} her`] : ['poor', `${s.portName}: ${WS.HALT[s.halt] ?? 'steht still'}`];
    }
    if (e.role === 'steuermann') return crew().cash < 1 && e.due >= 1 ? ['poor', 'steuert nicht, die Mannschaftskasse ist leer'] : ['good', 'übernimmt das Ruder, sobald du auf der Seekarte einen Kurs setzt'];
    const s = e.ship;
    if (!s) return ['poor', 'ohne Schiff'];
    if (s.lost) return ['poor', 'Schiff verloren'];
    if (s.at === 'sea') return ['good', e.role === 'krieger' ? 'segelt mit' : `auf See nach ${portName(s.to)}${Object.keys(s.cargo).length ? ` mit ${Object.entries(s.cargo).map(([i, n]) => `${fmt(n)} ${good(i)}`).join(', ')}` : ', leer'}`];
    if (s.why) return ['poor', `liegt in ${portName(s.port)} und ${C.WHY[s.why]}`];
    return [e.on ? 'good' : '', `liegt in ${portName(s.port)}${!e.on ? '' : e.role === 'krieger' ? ' und wartet auf dich' : s.timer > 0 ? `, läuft in ${fmtLeft(Math.max(1, s.timer) * 1000)} aus` : ''}`];
  }

  function perkView(e, level) {
    const chosen = e.perks[e.role + level], open = !chosen && C.levelOf(e) >= level;
    return el('div', { className: 'ws-fork' },
      el('h4', {}, `Stufe ${level}: ${chosen ? 'sein Perk' : open ? 'Wähle einen Perk' : 'ein Perk von zweien'}`),
      el('div', { className: 'ws-perks' }, Object.entries(C.ROLES[e.role].perks[level]).map(([pick, perk]) => {
        const sel = choice?.id === e.id && choice.level === level && choice.pick === pick;
        return el('button', {
          type: 'button', className: `ws-perk${chosen === pick ? ' done' : chosen ? ' gone' : open ? ' open' : ''}${sel ? ' sel' : ''}`, disabled: !open || ui.busy(), ariaPressed: String(chosen === pick || sel),
          onclick: change(() => { choice = sel ? null : { id: e.id, level, pick }; }),
        }, el('b', {}, `${chosen === pick ? '✓ ' : ''}${perk.name}`), el('small', {}, effectText(perk, e.role)));
      })),
      open && choice?.id === e.id && choice.level === level ? el('div', { className: 'ws-acts' }, el('span', { className: 'poor' }, 'Das lässt sich später nicht ändern.'),
        btn(`„${C.ROLES[e.role].perks[level][choice.pick].name}“ wählen`, () => { const { pick } = choice; choice = null; act({ action: 'crew_perk', id: e.id, level, pick }); })) : null);
  }

  function memberCard(e) {
    const r = C.ROLES[e.role], l = C.levelOf(e), p = C.progress(e), [cls, text] = doing(e), away = e.ship?.at === 'sea';
    const bonus = effectText(C.boost({ ...e, perks: {} }), e.role), open = menu?.id === e.id ? menu.what : null;
    const toggle = what => change(() => { menu = open === what ? null : { id: e.id, what }; });
    const learn = r.learn > 1 ? 'auf See, die Zeit zählt sechsfach' : 'Dienst';
    return el('div', { className: 'ws-paper mn-card' },
      el('div', { className: 'tv-head' }, portrait(e.look, e.name),
        el('div', { className: 'tv-info' },
          el('h3', {}, e.name),
          el('span', {}, el('b', {}, r.name), ' ', el('span', { className: 'tv-stars', title: `Stufe ${l} von ${C.MAX_LEVEL}` }, el('b', { ariaLabel: `Stufe ${l} von ${C.MAX_LEVEL}` }, '★'.repeat(l), el('i', {}, '★'.repeat(C.MAX_LEVEL - l))))),
          el('span', { className: cls }, text),
          p ? el('div', { className: 'ws-xp', title: 'Fortschritt zur nächsten Stufe' }, el('i', { style: `width:${Math.min(100, 100 * p.have / p.need)}%` })) : null,
          el('small', {}, p ? `Stufe ${l + 1} nach noch ${fmt(Math.max(1, Math.ceil((p.need - p.have) / r.learn)))} Stunden ${learn}` : 'Höchste Stufe'))),
      e.role === 'verwalter' ? managerPlace(e) : e.role === 'steuermann' ? el('p', { className: 'hint' }, 'Setz auf See mit der Seekarte einen Kurs. Er ersetzt den einfachen Autopiloten, ist schneller und warnt dich früher vor Feinden.') : shipPlace(e),
      line('Lohn je Stunde Arbeit', `${C.wage(e)} G${p ? ` (Stufe ${l + 1}: ${C.wage(e, l + 1)} G)` : ''}`),
      e.role === 'haendler' && e.earned ? line('Eingebracht, ohne Lohn', `${fmt(Math.round(e.earned))} G`, e.earned > 0 ? 'good' : 'poor') : null,
      e.due >= 1 && e.role !== 'verwalter' ? line('Ausstehender Lohn', `${fmt(Math.floor(e.due))} G`, 'poor') : null,
      bonus ? line('Können', bonus) : null,
      C.PERK_LEVELS.map(k => perkView(e, k)),
      el('div', { className: 'ws-acts mn-menu' },
        btn('Andere Aufgabe', toggle('job'), { cls: 'plain', disabled: away, title: away ? 'Erst wenn das Schiff im Hafen liegt' : '' }),
        btn('Entlassen', toggle('fire'), { cls: 'plain', disabled: away, title: away ? 'Erst wenn das Schiff im Hafen liegt' : '' })),
      open === 'job' ? el('div', { className: 'ws-note' },
        el('p', {}, `Die Einarbeitung dauert etwa ${C.CREW_RULES.trainHours} Stunden, so lange arbeitet er nicht. Was er als ${r.name} gelernt hat, vergisst er nicht.`),
        roleCards(e, role => { menu = null; act({ action: 'crew_job', id: e.id, role }); })) : null,
      open === 'fire' ? el('div', { className: 'ws-note' },
        el('p', {}, `${e.name} wirklich entlassen? Erfahrung und Perks sind dann weg. Der Platz bleibt frei, ein Neuer kostet ${C.CREW_RULES.rehire} Gold.`),
        el('div', { className: 'ws-acts' }, btn('Ja, entlassen', () => { menu = null; act({ action: 'crew_fire', id: e.id }); }), btn('Behalten', change(() => { menu = null; }), { cls: 'plain' }))) : null);
  }

  // ------------------------------------------------------------ Wer führt welche Werkstatt?

  function shopsView() {
    if (!shops().length) return null;
    const who = s => {
      if (s.staff?.by === 'manager') return ['good', `${crew().list.find(e => e.id === s.staff.id)?.name ?? 'Ein Verwalter'} führt sie`];
      if (s.staff?.by === 'self') return ['good', 'Du arbeitest hier selbst, solange du im Hafen liegst'];
      return ['poor', s.port === here() ? 'Niemand. Du arbeitest gerade in deiner anderen Werkstatt hier.' : 'Niemand. Sie steht still, bis du dort anlegst oder ein Verwalter kommt.'];
    };
    return el('div', { className: 'ws-paper' },
      el('h3', {}, 'Deine Werkstätten'),
      el('p', { className: 'hint' }, 'Wo du im Hafen liegst, arbeitest du selbst: ohne Lohn, aber du musst die Rohstoffe selbst bringen und die Ware selbst verkaufen. Einkauf und Verkauf erledigt nur ein Verwalter.'),
      shops().map(s => {
        const [cls, text] = who(s), rival = !s.staff?.by && s.port === here();
        return el('div', { className: 'ws-row' }, el('span', {}, el('b', {}, shopName(s)), el('small', { className: cls }, text)),
          rival ? btn('Hier selbst arbeiten', () => act({ action: 'crew_self', shop: s.id }), { cls: 'plain' }) : null);
      }));
  }

  return {
    open() { menu = null; hiring = null; choice = null; drafts.clear(); scroll.scrollTop = 0; },
    render() {
      const c = crew(), msg = ui.message(), max = C.CREW_RULES.slots.length;
      top.replaceChildren(el('button', { type: 'button', onclick: ui.close }, '‹ Zum Hafen'), el('span', { className: 'port-gold' }, `${fmt(ui.gold())} Gold`));
      title.replaceChildren(el('h2', {}, 'Mannschaft'), el('p', {}, `${c.list.length} von ${max} Angestellten${c.list.length ? ` · ${c.list.length === 2 && c.list[0].role === c.list[1].role ? `zweimal ${C.ROLES[c.list[0].role].name}` : c.list.map(e => C.ROLES[e.role].name).join(' und ')}` : ''}`));
      const keep = scroll.scrollTop;
      page.replaceChildren(...[introView(), newsView(), cashView(),
        el('div', { className: 'mn-slots' }, Array.from({ length: max }, (_, i) => (c.list[i] ? memberCard(c.list[i]) : emptySlot(i)))),
        shopsView()].filter(Boolean));
      scroll.scrollTop = keep;
      foot.replaceChildren(msg.text ? el('p', { className: `port-msg${msg.bad ? ' bad' : ''}`, role: 'status' }, msg.text) : '');
      return screen;
    },
  };
}

/** Hinweis zum Umstieg und Neuigkeiten im Hafenfenster */
export function crewNews({ el, btn, act }, crew, openScreen) {
  if (!crew || (!crew.intro && !crew.news.length)) return null;
  const i = crew.intro;
  return el('div', { className: 'ws-news' },
    el('h3', {}, i ? 'Neu: Werkstätten brauchen einen Verwalter' : 'Neues aus deiner Mannschaft'),
    i ? el('p', {}, `Eine Werkstatt läuft nur noch mit einem Verwalter oder solange du selbst im Hafen liegst. ${i.managed === 1 ? 'Einen Verwalter hast' : `${i.managed} Verwalter hast`} du geschenkt bekommen, deine Produktion läuft also weiter.${i.idle ? ` ${i.idle === 1 ? 'Eine Werkstatt hat' : `${i.idle} Werkstätten haben`} noch niemanden und ${i.idle === 1 ? 'steht' : 'stehen'} still, wenn du nicht dort bist.` : ''}`)
      : crew.news.slice(-4).map(n => el('p', { style: n.bad ? 'color:#ff9a80' : '' }, n.text)),
    btn('Verstanden', () => act({ action: 'crew_seen' })), btn('Zur Mannschaft', openScreen, { cls: 'plain' }));
}
