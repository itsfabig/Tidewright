// =====================================================================
// SEEKARTE groß (Taste N oder Tippen auf die Minikarte): Kurs für den
// Autopiloten wählen. Dazu die Leiste, die während der Fahrt zeigt, wohin
// es geht, Feinde meldet und den Knopf zum Übernehmen hat.
//
// Ein Tipp auf einen Hafen macht ihn zum Ziel, ein Tipp aufs Meer setzt einen
// Punkt unterwegs, ein Tipp auf einen Punkt nimmt ihn wieder weg. Gefahren
// wird erst nach „Kurs setzen“. Was gilt, entscheidet der Server.
// =====================================================================

import { islandById, coveById, REALMS as NAMES } from '../world/map.js';
import { NESTS } from '../config/truppen.js';
import { COURSE_RULES, checkCourse, planRoute, courseSeconds } from '../world/course.js';
import { sailTrim } from '../world/nav.js';
import { PARTIES, REALMS } from './parties.js';
import { siteName, waitText } from './discovery.js';
import { drawSea, drawWeather, drawSites, drawNests, drawFort, drawShips, drawRoute, drawTarget } from './minimap.js';

const PICK = 24;                        // so nah (in Pixeln) muss man einen Hafen oder Punkt treffen
const DIRS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];
export const direction = (from, to) => DIRS[Math.round(((Math.atan2(to.x - from.x, from.y - to.y) * 180 / Math.PI + 360) % 360) / 45) % 8];
const duration = s => (s < 50 ? 'unter 1 Minute' : s < 90 ? 'etwa 1 Minute' : `etwa ${Math.round(s / 60)} Minuten`);
const short = s => (s < 50 ? '< 1 min' : `${Math.round(s / 60)} min`);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const button = (text, cls, onclick) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = onclick; return b; };

/**
 * onCourse(points): Kurs an den Server, onStop(): selbst übernehmen,
 * onAlarm(text): neuer Feind in Sicht (Ton und Einblendung)
 */
export function createChart(stage, map, { onCourse, onStop, onAlarm }) {
  const box = el('div');
  box.id = 'chart'; box.hidden = true;
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Seekarte');
  const frame = el('div', 'opt-box chart-box'), head = el('div', 'opt-head'), body = el('div', 'chart-body'), side = el('div', 'chart-side');
  const x = button('✕', 'port-x', () => close());
  x.setAttribute('aria-label', 'Schließen');
  head.append(el('h2', '', 'Seekarte'), x);
  const canvas = el('canvas');
  canvas.setAttribute('aria-label', 'Seekarte: Hafen oder Punkt auf dem Meer antippen');
  const ports = el('div', 'chart-ports'), info = el('p', 'chart-info'), acts = el('div', 'chart-acts'), legend = el('div', 'chart-legend');
  for (const p of Object.values(PARTIES)) if (p.map) {
    const item = el('span', '', p.map), dot = el('i');
    dot.style.background = p.color;
    item.prepend(dot); legend.append(item);
  }
  for (const [cls, text] of [['kiste', 'Treibgut'], ['wrack', 'Wrack'], ['schatz', 'Dein Schatz'], ['nest', 'Piratennest'], ['ort', 'Entdeckter Ort'], ['riff', 'Riff'], ['zone', 'Schutzzone'], ['rand', 'Starke Piraten']]) {
    const item = el('span', '', text);
    item.prepend(el('i', cls)); legend.append(item);
  }
  info.setAttribute('aria-live', 'polite');
  const go = button('Kurs setzen', 'chart-go', () => { onCourse(draft); close(); });
  const clear = button('Leeren', '', () => { draft = []; note = ''; refresh(); });
  const stop = button('Selbst steuern', '', () => { onStop(); close(); });
  acts.append(go, clear, stop);
  side.append(el('h3', '', 'Wohin?'), ports, info, legend, acts);
  body.append(canvas, side);
  frame.append(head, body);
  box.append(frame);
  stage.append(box);

  const bar = el('div');
  bar.id = 'autoBar'; bar.hidden = true;
  const barText = el('span'), take = button('Übernehmen', '', () => onStop());
  bar.append(barText, take);
  stage.append(bar);

  let state = null, auto = null, draft = [], note = '', mail = null, mate = null, size = 0, base = null, lastDraw = 0, lastInfo = 0, alarmed = null;
  const ctx = canvas.getContext('2d');

  for (const realm of [...Object.keys(REALMS), null]) {
    const title = el('h4', '', realm ? NAMES[realm].name : 'Freihafen'), dot = el('i');
    dot.style.background = REALMS[realm]?.color ?? '#7fd0e8';
    title.prepend(dot);
    ports.append(title);
    for (const isl of map.islands.filter(i => i.realm === realm)) {
      const b = button(isl.name, '', () => pickPort(isl.id));
      b.append(el('small'));
      b.dataset.port = isl.id;
      ports.append(b);
    }
  }

  const player = () => state?.ships.find(s => s.id === 'player' && !s.ghost && s.alive) ?? null;
  const lastPort = () => draft.at(-1)?.port ?? null;
  const place = p => (p.port ? islandById(p.port).port : p);

  function change(next) {
    const err = next.length ? checkCourse(map, next).error : null;
    note = err ?? '';
    if (!err) draft = next;
    refresh();
  }
  /** Hafen als Ziel: ersetzt einen schon gewählten Hafen. Noch einmal wählen nimmt ihn weg. */
  function pickPort(id) {
    const way = draft.filter(p => !p.port);
    change(lastPort() === id ? way : [...way, { port: id }]);
  }
  canvas.addEventListener('pointerdown', e => {
    const r = canvas.getBoundingClientRect(), k = map.w / r.width;
    const p = { x: Math.round((e.clientX - r.left) * k), y: Math.round((e.clientY - r.top) * k) };
    const near = q => Math.hypot(q.x - p.x, q.y - p.y) < PICK * k;
    const hit = draft.findIndex(d => !d.port && near(d));
    if (hit >= 0) return change(draft.filter((_, i) => i !== hit));
    const isl = map.islands.find(i => near(i.port));
    if (isl) return pickPort(isl.id);
    // Wrack, Schatz oder Piratennest angetippt: genau dorthin
    const site = [...(state?.sites ?? []), ...(state?.nests ?? []).map(n => n.land), map.fort.landing].find(near);
    if (site) { p.x = site.x; p.y = site.y; }
    // Punkte unterwegs kommen vor den Zielhafen
    const port = lastPort();
    change([...draft.filter(d => !d.port), p, ...(port ? [{ port }] : [])]);
  });

  /** Tempo des Schiffs ohne den Abschlag des Autopiloten */
  const skillOf = m => m?.skill ?? COURSE_RULES.skill, extra = m => 1 + (m?.speed ?? 0);
  const ownSpeed = me => (me.speedMul || 1) / (auto ? sailTrim(skillOf(auto.mate)) * extra(auto.mate) : 1);
  /** m: wer steuert, der angestellte Steuermann { skill, speed } oder null für den einfachen Autopiloten */
  const seconds = (me, path, m = mate) => courseSeconds(me, path, state.wind, ownSpeed(me) * extra(m), me.cargoLoad, skillOf(m), me.hull);

  /** Liegt der Punkt vor einem Piratennest oder dem eigenen Lager? Dann sein Name mit Stärke */
  function nestName(p) {
    const n = (state?.nests ?? []).find(o => Math.hypot(o.land.x - p.x, o.land.y - p.y) < 5), L = n && NESTS.levels[n.level];
    return !n ? null : n.kind === 'lager' ? `deine Truppen auf ${coveById(n.islet).name}` : `${L.name} auf ${coveById(n.islet).name} (Kraft ${L.strength})`;
  }

  /** Wrack, Schatz oder entdeckter Ort an diesem Punkt, mit Wartezeit */
  function placeName(p) {
    const s = (state?.sites ?? []).find(o => Math.hypot(o.x - p.x, o.y - p.y) < 5);
    if (s) return `${siteName(s)}${s.away ? ' (hier taucht es manchmal auf)' : s.wait ? ` (wieder etwas zu holen in ${waitText(s.wait)})` : ''}`;
    const { landing } = map.fort;
    return state?.fort && Math.hypot(landing.x - p.x, landing.y - p.y) < 5 ? `Piratenfestung (${state.fort.calm ? `erobert, noch ${waitText(state.fort.calm)} ruhig` : 'wird gerade angegriffen'})` : null;
  }

  function refresh() {
    lastDraw = 0;
    const me = player(), port = lastPort();
    for (const b of ports.querySelectorAll('button')) {
      const on = b.dataset.port === port;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('mail', b.dataset.port === mail);
      b.lastChild.textContent = me ? short(seconds(me, planRoute(map, me, [islandById(b.dataset.port).port]))) : '';
    }
    go.disabled = !draft.length || !me;
    clear.hidden = !draft.length;
    stop.hidden = !auto;
    go.textContent = auto ? 'Kurs ändern' : 'Kurs setzen';
    let text = 'Wähl einen Hafen oder tippe aufs Meer. Mehrere Punkte fährt der Steuermann nacheinander ab.';
    if (draft.length && me) {
      const path = planRoute(map, me, draft.map(place)), n = draft.filter(p => !p.port).length;
      const goal = port ? islandById(port).name : nestName(draft.at(-1)) ?? placeName(draft.at(-1)) ?? 'Punkt auf See';
      text = `Ziel: ${goal}${n > (port ? 0 : 1) ? `, ${port ? n : n - 1} ${(port ? n : n - 1) > 1 ? 'Punkte' : 'Punkt'} unterwegs` : ''}. Fahrt ${duration(seconds(me, path))}. ${mate ? `${mate.name} steuert.` : 'Selbst gesegelt bist du schneller.'}`;
    }
    info.textContent = note || text;
    info.classList.toggle('bad', !!note);
  }

  function draw() {
    const dpr = Math.min(2, devicePixelRatio || 1), w = canvas.clientWidth;
    if (!w) return;
    if (w !== size || !base) {
      size = w;
      canvas.width = canvas.height = Math.round(size * dpr);
      base = drawSea(map, size, dpr, { font: size > 420 ? 14 : 11 });
    }
    const k = size / map.w, me = player();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state) drawWeather(ctx, k, state);
    for (const isl of map.islands) {
      ctx.fillStyle = isl.id === lastPort() ? '#ffd23f' : REALMS[isl.realm]?.color ?? '#7fd0e8'; ctx.strokeStyle = '#3a2008'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(isl.port.x * k, isl.port.y * k, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    if (mail) drawTarget(ctx, k, islandById(mail).port, 12);
    if (me && draft.length) drawRoute(ctx, k, me, planRoute(map, me, draft.map(place)), { dots: 5 });
    if (state) { drawFort(ctx, k, state, 1.8); drawNests(ctx, k, state, 1.8); drawSites(ctx, k, state, 1.6, size > 300 ? base.taken : null); }
    drawShips(ctx, k, state, 1.5);
  }

  /** Leiste während der Fahrt: Ziel und Dauer oder der Alarm */
  function updateBar(now) {
    const me = player();
    bar.hidden = !auto || !me;
    if (bar.hidden) { alarmed = null; return; }
    const foe = auto.alarm && state.ships.find(s => s.id === auto.alarm);
    if (foe && foe.id !== alarmed) {
      lastInfo = 0;
      onAlarm(`${foe.name} im ${direction(me, foe)}`);
    }
    alarmed = foe?.id ?? null;
    bar.classList.toggle('alarm', !!foe);
    if (now - lastInfo < 500) return;
    lastInfo = now;
    const goal = auto.port ? `nach ${islandById(auto.port).name}` : 'zum Punkt auf See';
    const text = foe
      ? `Feind in Sicht! ${foe.name}, ${Math.round(Math.hypot(foe.x - me.x, foe.y - me.y) / 50) * 50} m im ${direction(me, foe)}.${document.body.classList.contains('touch') ? '' : ' A oder D übernimmt sofort.'}`
      : `${auto.mate?.name ?? 'Autopilot'} ${goal}, noch ${duration(seconds(me, auto.path, auto.mate))}`;
    if (barText.textContent !== text) barText.textContent = text;
  }

  function open() {
    if (!player() || !box.hidden) return;
    // Läuft schon ein Kurs, geht es mit dem Rest davon weiter
    draft = auto ? auto.path.filter(p => !p.via).map((p, i, all) => (auto.port && i === all.length - 1 ? { port: auto.port } : { x: p.x, y: p.y })) : [];
    note = '';
    box.hidden = false;
    refresh();
    canvas.focus?.();
  }
  function close() {
    if (box.hidden) return;
    box.hidden = true;
    document.activeElement?.blur?.();
  }
  box.addEventListener('click', e => { if (e.target === box) close(); });

  return {
    open, close,
    toggle: () => (box.hidden ? open() : close()),
    get isOpen() { return !box.hidden; },
    /** Ziel der Postfahrt hervorheben (Insel-ID oder null) */
    setMail(id) { mail = id ?? null; },
    /** Angestellter Steuermann { name, skill, speed } oder null */
    setMate(m) { mate = m ?? null; },
    /** Jedes Bild: Zustand der Welt und des Autopiloten (snapshot.auto oder null) */
    update(newState, newAuto) {
      const switched = !!auto !== !!newAuto;
      state = newState; auto = newAuto ?? null;
      const now = performance.now();
      updateBar(now);
      if (box.hidden) return;
      if (!player()) return close();                 // eingelaufen oder besiegt
      if (switched) refresh();
      if (now - lastDraw > 100) { lastDraw = now; draw(); }
    },
  };
}
