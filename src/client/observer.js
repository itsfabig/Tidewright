// =====================================================================
// BEOBACHTER-MODUS (beobachter.html): God Mode für den Admin.
//
// Der Browser meldet sich mit dem Admin-Schlüssel an und bekommt vom
// Server die ganze Welt: alle Schiffe mit Laderaum, alle Häfen mit
// Lager und Preisen, den Verlauf der letzten 2 Stunden und eine
// Ereignis-Liste (wer kauft, verkauft, kämpft). Man hat kein Schiff,
// ist unsichtbar und fliegt mit einer freien Kamera über die Karte.
//
// Die 3D-Ansicht ist dieselbe wie im Spiel (renderer3d.js mit
// observer: true). Sie folgt immer dem Schiff 'player'. Hier ist das ein
// unsichtbares Kamera-Schiff (ghost), das wir selbst bewegen.
// =====================================================================

import * as Sim from '../sim/index.js';
import { MAP, islandById } from '../world/map.js';
import { createRenderer } from './renderer.js';
import { setupQualityButton } from './quality.js';
import { connect, defaultUrl } from './net.js';
import { colorOf, describeShip } from './parties.js';
import { lineChart, sparkline, attachHover } from './obscharts.js';

const STEP = 1 / 60;
const KEY_STORE = 'segelkampf.adminKey';
const $ = id => document.getElementById(id);
const fmt = (n, d = 0) => Number(n).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clock = t => new Date(t).toLocaleTimeString('de-DE');
const portName = id => islandById(id)?.name ?? id ?? '…';

/** Rollen der Schiffe: Farbe (Team im Renderer) und Bezeichnung */
const ROLE = {
  spieler: { team: 'player', label: 'Spieler', order: 0 },
  gast: { team: 'player', label: 'Gast', order: 1 },
  bot: { team: 'bot', label: 'Bot', order: 2 },
  haendler: { team: 'haendler', label: 'Händler', order: 3 },
  reichshandel: { team: 'krone', label: 'Händler eines Reichs', order: 4 },
  reich: { team: 'krone', label: 'Kriegsschiff eines Reichs', order: 5 },
  pirat: { team: 'piraten', label: 'Pirat', order: 6 },
  verlassen: { team: 'enemy', label: 'Verlassen', order: 7 },
};
/** Der Server meldet alle Händler als 'haendler', wem sie gehören, steht am Schiff (role, realm) */
const roleOf = s => ROLE[s.realm && s.kind === 'trader' ? 'reichshandel' : info[s.id]?.role] ?? ROLE.verlassen;
const dot = s => `<i class="dot" style="background:${colorOf(s.team)}"></i>`;

for (const d of document.querySelectorAll('.legend .dot')) d.style.background = colorOf(d.classList[1]);

const canvas = $('view'), stage = $('stage');
const renderer = await createRenderer(canvas, { banner: $('banner'), vignette: $('vignette'), observer: true });
setupQualityButton($('gfxBtn'), renderer);
renderer.setMap?.(MAP);
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
const camera = renderer.camera ?? null;

// ------------------------------------------------------------ Zustand

let state = null, holds = {}, info = {};
let goods = [], shops = [], history = [], ports = {}, log = [], econTime = 0, speed = 1, sampleEvery = 15;
let acc = 0, last = performance.now();
const focus = { x: MAP.w / 2, y: MAP.h / 2 };
let follow = null;           // Schiffs-ID, der die Kamera folgt
let selected = null;         // Schiff in der Seitenleiste
let portSel = MAP.islands[0].id, goodSel = null;
let logFilter = new Set(['handel', 'kampf', 'hafen', 'werkstatt', 'mannschaft', 'auftrag', 'reich', 'wetter']);
let tab = 'ships';
const ghost = Sim.createShip('player', 'player', '', focus.x, focus.y, 0);
ghost.ghost = true; ghost.sail = ghost.sailTarget = 0;

// ------------------------------------------------------------ Verbindung und Anmeldung

const ov = $('overlay'), loginText = $('loginText'), loginForm = $('loginForm'), keyInput = $('keyInput');
let triedSaved = false;
const net = connect(new URLSearchParams(location.search).get('server') || defaultUrl(), {
  onStatus: s => {
    if (s === 'open') {
      // Erst ohne Eingabe versuchen: gespeicherter Schlüssel oder (Server nur lokal) gar keiner
      triedSaved = true;
      net.send({ type: 'admin', key: sessionStorage.getItem(KEY_STORE) ?? '' });
      loginText.textContent = 'Melde an …';
    } else if (s !== 'kicked') {
      ov.hidden = false; loginForm.hidden = true;
      loginText.textContent = s === 'closed' ? 'Verbindung verloren, verbinde neu …' : 'Verbinde mit dem Server …';
    }
  },
  onMessage: msg => {
    if (msg.type === 'admin') onAdmin(msg);
    else if (msg.type === 'god') onGod(msg);
    else if (msg.type === 'godEco') onEco(msg);
  },
});

loginForm.addEventListener('submit', e => {
  e.preventDefault();
  sessionStorage.setItem(KEY_STORE, keyInput.value);
  net.send({ type: 'admin', key: keyInput.value });
  loginText.textContent = 'Prüfe Schlüssel …';
});

function onAdmin(msg) {
  if (!msg.ok) {
    loginForm.hidden = false;
    loginText.textContent = triedSaved && !keyInput.value ? 'Dieser Server braucht den Admin-Schlüssel.' : msg.error;
    if (/aus\./.test(msg.error)) loginForm.hidden = true;
    sessionStorage.removeItem(KEY_STORE);
    triedSaved = false;
    keyInput.focus();
    return;
  }
  goods = msg.goods; history = msg.history; log = msg.log; ports = msg.ports;
  econTime = msg.eco; speed = msg.speed ?? 1; sampleEvery = msg.sampleEvery ?? 15;
  const first = !goodSel;
  goodSel ??= goods[0]?.id;
  if (first) showWholeMap();               // zum Start die ganze Karte zeigen
  ov.hidden = true;
  canvas.focus();
  renderSide(true);
}

function onGod(msg) {
  state = msg.state;
  holds = msg.holds; info = msg.info;
  for (const s of state.ships) { const r = roleOf(s); s.team = s.realm ?? r.team; s.what = s.role || s.realm ? describeShip(s) : r.label; }
  acc = 0;
  renderer.onEvents(msg.events ?? [], state);
  if (follow && !state.ships.some(s => s.id === follow)) follow = null;
}

function onEco(msg) {
  shops = msg.shops ?? [];
  ports = msg.ports; econTime = msg.eco; speed = msg.speed ?? speed;
  if (msg.sample) {
    history.push(msg.sample);
    if (history.length > 480) history.shift();
  }
  if (msg.log?.length) {
    log.push(...msg.log);
    if (log.length > 400) log.splice(0, log.length - 400);
  }
  if (tab !== 'ships') renderSide();
}

// ------------------------------------------------------------ Kamera

const keys = new Set();
const typing = e => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
addEventListener('keydown', e => {
  if (typing(e)) return;
  keys.add(e.code);
  if (e.code === 'Escape') { follow = null; }
  if (e.code === 'KeyK') showWholeMap();
  if (e.code === 'Tab') { e.preventDefault(); toggleSide(); }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

function showWholeMap() {
  follow = null;
  // Neben der offenen Seitenleiste zentrieren, sonst verdeckt sie ein Reich
  const bar = side.classList.contains('collapsed') || side.offsetWidth > innerWidth * 0.6 ? 0 : side.offsetWidth;
  focus.x = MAP.w / 2 + bar / 2 * MAP.w * 0.85 / innerHeight; focus.y = MAP.h / 2;
  camera?.reset?.();
  camera?.setDist?.(MAP.w * 1.53);
}

function flyTo(x, y, dist = null) {
  follow = null;
  focus.x = x; focus.y = y;
  if (dist) camera?.setDist?.(dist);
}

function followShip(id, zoom = false) {
  follow = id; selected = id;
  renderer.setSelected?.(id);
  if (zoom && camera && camera.dist > 1500) camera.setDist(700);
  setTab('ships');
}

/** Kamera-Ziel bewegen: Tasten, oder sanft dem gewählten Schiff hinterher */
function moveCamera(dt) {
  const fs = follow && Sim.getShip(state, follow);
  if (fs) {
    const k = 1 - Math.exp(-dt * 6);
    focus.x += (fs.x - focus.x) * k; focus.y += (fs.y - focus.y) * k;
  }
  let fx = 0, fy = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) fy -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) fy += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) fx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) fx += 1;
  if (fx || fy) {
    follow = null;
    const yaw = camera?.yaw ?? 0, len = Math.hypot(fx, fy);
    const v = (camera?.dist ?? 2000) * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.4 : 0.9) * dt / len;
    // Vorwärts heißt: vom Bildschirm weg, also entgegen der Kamera-Blickrichtung gedreht
    focus.x += (fx * Math.cos(yaw) + fy * Math.sin(yaw)) * v;
    focus.y += (-fx * Math.sin(yaw) + fy * Math.cos(yaw)) * v;
  }
  const m = 400;
  focus.x = Sim.clamp(focus.x, -m, MAP.w + m);
  focus.y = Sim.clamp(focus.y, -m, MAP.h + m);
}

// Linke Maustaste ziehen: Karte schieben. Kurzer Klick: Schiff oder Insel wählen.
let drag = null;
const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0 || e.shiftKey) return;
  canvas.focus();
  drag = { id: e.pointerId, start: local(e), last: local(e), moved: false };
  canvas.setPointerCapture?.(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const p = local(e);
  if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > 5) drag.moved = true;
  if (!drag.moved) return;
  const a = renderer.screenToWorld(drag.last.x, drag.last.y), b = renderer.screenToWorld(p.x, p.y);
  follow = null;
  focus.x += a.x - b.x; focus.y += a.y - b.y;
  drag.last = p;
});
canvas.addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.moved) pick(local(e), false);
  drag = null;
});
canvas.addEventListener('dblclick', e => pick(local(e), true));

function pick(p, zoom) {
  if (!state) return;
  const w = renderer.screenToWorld(p.x, p.y);
  const r = 45 + (camera?.dist ?? 1000) * 0.035;
  let best = null, bd = r;
  for (const s of state.ships) {
    if (s.ghost || (!s.alive && !s.struck)) continue;
    const d = Math.hypot(s.x - w.x, s.y - w.y);
    if (d < bd) { bd = d; best = s; }
  }
  if (best) return followShip(best.id, zoom);
  const isl = MAP.islands.find(i => Math.hypot(i.x - w.x, i.y - w.y) < 400);
  if (isl) { portSel = isl.id; setTab('ports'); }
}

// ------------------------------------------------------------ Seitenleiste

const side = $('obsSide');
const tabs = { ships: $('tabShips'), ports: $('tabPorts'), log: $('tabLog') };
for (const b of side.querySelectorAll('[data-tab]')) b.addEventListener('click', () => setTab(b.dataset.tab));
$('btnHide').addEventListener('click', toggleSide);
$('btnMap').addEventListener('click', showWholeMap);
function toggleSide() {
  side.classList.toggle('collapsed');
  $('btnHide').textContent = side.classList.contains('collapsed') ? '⟨' : '⟩';
}
function setTab(t) {
  tab = t;
  side.classList.remove('collapsed'); $('btnHide').textContent = '⟩';
  for (const b of side.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === t));
  for (const [k, el] of Object.entries(tabs)) el.hidden = k !== t;
  renderSide(true);
}

const goodName = id => goods.find(g => g.id === id)?.name ?? id;
const goodsLine = items => Object.entries(items ?? {}).filter(([, n]) => n > 0).map(([k, n]) => `${fmt(n)} ${esc(goodName(k))}`).join(', ');
const total = items => Object.values(items ?? {}).reduce((a, n) => a + n, 0);

/** Was macht das Schiff gerade? (aus den Infos des Servers) */
function doing(s, i) {
  if (!s.alive) return s.struck ? 'hat die Flagge gestrichen' : 'sinkt';
  const shipName = id => state.ships.find(o => o.id === id)?.name ?? 'ein Schiff';
  if (i?.role === 'haendler') {
    if (i.state === 'fleeing') return `flieht vor ${esc(shipName(i.threat))}`;
    return `unterwegs nach ${esc(portName(i.dest))}`;
  }
  if (i?.role === 'reich') return i.target ? `jagt ${esc(shipName(i.target))}` : 'auf Streife';
  if (i?.role === 'pirat') return i.state === 'hunt' ? `jagt ${esc(shipName(i.target))}` : 'kreuzt und sucht Beute';
  if (i?.origin) return `ausgelaufen in ${esc(portName(i.origin))}`;
  return 'auf See';
}

const bar = (v, max, cls = '') => `<span class="obar ${cls}"><i style="width:${Math.max(0, Math.min(100, v / (max || 1) * 100))}%"></i></span>`;

function shipDetail(s) {
  const i = info[s.id] ?? {}, role = roleOf(s), h = holds[s.id];
  const c = Sim.shipCondition(s);
  const load = total(h?.items);
  const rows = Object.entries(h?.items ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `<tr><td>${esc(goodName(k))}</td><td class="num">${fmt(n)}</td></tr>`).join('');
  const ammo = s.ammoStock ? Object.entries(s.ammoStock).map(([k, n]) => `${fmt(n)} ${esc(Sim.CONFIG.ammo[k]?.label ?? k)}`).join(', ') : '';
  const extra = i.role === 'spieler' || i.role === 'gast' || i.role === 'bot'
    ? `<div class="kv"><span>Siege</span><b>${fmt(i.wins ?? 0)}</b><span>Kopfgeld</span><b>${fmt(i.gold ?? 0)} Gold</b></div>` : '';
  return `<div class="detail">
    <div class="head">${dot(s)}<b>${esc(s.name)}</b><span class="tag">${s.what}</span></div>
    ${i.captain && !s.name.includes(i.captain) ? `<div class="muted">Kapitän: ${esc(i.captain)}</div>` : ''}
    <div class="muted">${doing(s, i)}</div>
    <div class="kv"><span>Fahrt</span><b>${fmt(s.speed * Sim.CONFIG.knots, 1)} kn</b><span>Kurs</span><b>${fmt(((s.heading * 180 / Math.PI) % 360 + 360) % 360)}°</b></div>
    <div class="cond">
      <span>Rumpf</span>${bar(c.hull, 100)}<b>${c.hull} %</b>
      <span>Takelage</span>${bar(c.rig, 100, 'sails')}<b>${c.rig} %</b>
      <span>Mannschaft</span>${bar(c.crew, s.crewMax, 'crew')}<b>${c.crew}/${s.crewMax}</b>
    </div>
    ${extra}
    <h4>Laderaum ${h ? `${fmt(load)} / ${fmt(h.cap)}` : ''}</h4>
    ${h ? bar(load, h.cap, 'hold') : ''}
    ${rows ? `<table class="otable">${rows}</table>` : '<div class="muted">leer</div>'}
    ${ammo ? `<div class="muted small">Munition: ${ammo}</div>` : ''}
    <div class="btns"><button type="button" data-act="follow">${follow === s.id ? 'Folgt' : 'Folgen'}</button><button type="button" data-act="close">Schließen</button></div>
  </div>`;
}

function renderShips() {
  const el = tabs.ships;
  const list = state ? state.ships.filter(s => !s.ghost) : [];
  list.sort((a, b) => roleOf(a).order - roleOf(b).order || a.name.localeCompare(b.name));
  const sel = selected && list.find(s => s.id === selected);
  if (selected && !sel) { selected = null; renderer.setSelected?.(null); }
  const rows = list.map(s => {
    const h = holds[s.id], role = roleOf(s);
    const load = total(h?.items);
    return `<li data-id="${esc(s.id)}" class="${s.id === selected ? 'on' : ''}${s.alive ? '' : ' dead'}">
      ${dot(s)}
      <span class="name">${esc(s.name)}<small>${s.what} · ${doing(s, info[s.id])}</small></span>
      <span class="load">${h ? `${fmt(load)}/${fmt(h.cap)}` : ''}${load ? `<small>${goodsLine(h.items)}</small>` : ''}</span>
    </li>`;
  }).join('');
  const scroll = el.querySelector('ul')?.scrollTop ?? 0;
  el.innerHTML = (sel ? shipDetail(sel) : '<p class="muted hint">Klick auf ein Schiff (Karte oder Liste), um seine Ladung zu sehen und ihm zu folgen.</p>')
    + `<h3>Alle Schiffe auf See (${list.length})</h3><ul class="olist">${rows || '<li class="muted">Gerade ist niemand auf See.</li>'}</ul>`;
  const ul = el.querySelector('ul'); if (ul) ul.scrollTop = scroll;
}

tabs.ships.addEventListener('click', e => {
  const li = e.target.closest('li[data-id]');
  if (li) return followShip(li.dataset.id);
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'follow' && selected) followShip(selected);
  if (act === 'close') { selected = null; follow = null; renderer.setSelected?.(null); renderSide(true); }
});

/** Bestand vor etwa `minutes` Minuten (aus dem Verlauf) */
function pastSample(minutes) {
  const t = Date.now() - minutes * 60000;
  let best = history[0];
  for (const s of history) { if (s.t <= t) best = s; else break; }
  return best;
}

function trendCell(now, before) {
  if (before == null) return '<td class="num muted">–</td>';
  const d = now - before;
  if (Math.abs(d) < Math.max(1, before * 0.02)) return '<td class="num muted">gleich</td>';
  return `<td class="num ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d))}</td>`;
}

function renderPorts() {
  const el = tabs.ports;
  const p = ports[portSel];
  if (!p || !goods.length) { el.innerHTML = '<p class="muted">Warte auf Daten …</p>'; return; }
  const gi = Object.fromEntries(goods.map((g, i) => [g.id, i]));
  const before = pastSample(10)?.ports[portSel];
  const isl = islandById(portSel);
  const pick = MAP.islands.map(i => `<button type="button" data-port="${i.id}" class="${i.id === portSel ? 'on' : ''}">${esc(i.name)}</button>`).join('');
  const rows = goods.map(g => {
    const m = p.goods[g.id], i = gi[g.id];
    const ratio = m.stock / (m.target || 1);
    const series = history.map(s => s.ports[portSel]?.stock[i]).filter(v => v != null);
    return `<tr data-good="${g.id}" class="${g.id === goodSel ? 'on' : ''}">
      <td>${esc(g.name)}${m.produced ? ' <small title="wird hier hergestellt">⚒</small>' : ''}</td>
      <td class="num" title="Normalbestand ${fmt(m.target)}">${fmt(m.stock)}<small class="${ratio < 0.5 ? 'low' : ratio > 2 ? 'high' : ''}">${fmt(ratio * 100)} %</small></td>
      <td class="num">${m.buy != null ? fmt(m.buy) : '–'}</td>
      <td class="num">${fmt(m.sell)}</td>
      ${trendCell(m.stock, before?.stock[i])}
      <td>${sparkline(series)}</td>
    </tr>`;
  }).join('');
  const span = history.length > 1 ? Math.round((history.at(-1).t - history[0].t) / 60000) : 0;
  el.innerHTML = `<div class="pick">${pick}</div>
    <div class="head"><b>${esc(isl.name)}</b><button type="button" data-act="fly">Hinfliegen</button></div>
    <div class="muted small">${esc(isl.character)}</div>
    <div class="kv"><span>Einwohner</span><b>${fmt(p.pop)}</b><span>Nahrung</span><b class="${p.food < 60 ? 'low' : ''}">${p.food} %</b><span>Luxus</span><b>${p.luxury} %</b><span title="Vorrat an Rum und Zigarren, wirkt auf das Tempo der Werkstätten">Stimmung</span><b class="${p.mood.now < -0.3 ? 'low' : ''}">${fmt(p.mood.now * 100)} %</b></div>
    <table class="otable ports">
      <thead><tr><th>Ware</th><th class="num" title="Lagerbestand und Anteil am Normalbestand">Lager</th><th class="num" title="Preis, den ein Kapitän beim Kauf zahlt">Kauf</th><th class="num" title="Preis, den ein Kapitän beim Verkauf bekommt">Verk.</th><th class="num" title="Änderung des Lagers in den letzten 10 Minuten">10 min</th><th>Verlauf${span ? ` ${span} min` : ''}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="muted small">⚒ = wird hier hergestellt. Lager-% ist der Anteil am Normalbestand (100 % = Grundpreis). Zeile anklicken für Details.</div>
    ${shopTable()}
    <div id="goodDetail">${goodDetail(gi)}</div>`;
  for (const c of el.querySelectorAll('.chart')) attachHover(c);
}

/** Werkstätten der Spieler in diesem Hafen */
function shopTable() {
  const list = shops.filter(s => s.port === portSel);
  if (!list.length) return '<h4>Werkstätten der Spieler</h4><div class="muted">Hier steht keine.</div>';
  const name = id => goods.find(g => g.id === id)?.name ?? id;
  return `<h4>Werkstätten der Spieler (${list.length})</h4>
    <table class="otable"><thead><tr><th>Werkstatt</th><th>Stellt her</th><th class="num" title="Fertige Stufen">Ausbau</th><th class="num">Kasse</th></tr></thead><tbody>${list.map(s =>
    `<tr><td>${esc(s.type)}<small> ${esc(s.owner)}</small></td><td>${s.recipe ? esc(name(s.recipe)) : '–'}${s.halt ? `<br><small class="low">${esc(s.halt)}</small>` : ''}</td><td class="num">${fmt(s.levels)}</td><td class="num">${fmt(s.cash)}</td></tr>`).join('')}</tbody></table>`;
}

/** Verlauf einer Ware in diesem Hafen (Lager, Preis) und Vergleich mit den anderen Häfen */
function goodDetail(gi) {
  const g = goods.find(x => x.id === goodSel);
  if (!g) return '';
  const i = gi[g.id];
  const pts = key => history.filter(s => s.ports[portSel]).map(s => ({ t: s.t, v: s.ports[portSel][key][i] })).filter(p => p.v != null);
  const target = ports[portSel].goods[g.id].target;
  const compare = MAP.islands.map(isl => {
    const m = ports[isl.id]?.goods[g.id];
    if (!m) return '';
    return `<tr class="${isl.id === portSel ? 'on' : ''}"><td>${esc(isl.name)}${m.produced ? ' <small>⚒</small>' : ''}</td><td class="num">${fmt(m.stock)}</td><td class="num">${fmt(m.stock / (m.target || 1) * 100)} %</td><td class="num">${m.buy != null ? fmt(m.buy) : '–'}</td><td class="num">${fmt(m.sell)}</td></tr>`;
  }).join('');
  return `<h3>${esc(g.name)} in ${esc(portName(portSel))}</h3>
    ${lineChart({ title: 'Lagerbestand (Stück)', points: pts('stock'), color: '#338ced', ref: target, refLabel: 'Normalbestand', unit: 'Stück' })}
    ${lineChart({ title: 'Kaufpreis (Gold pro Stück)', points: pts('price'), color: '#e76624', unit: 'Gold' })}
    <h4>${esc(g.name)} in allen Häfen</h4>
    <table class="otable"><thead><tr><th>Hafen</th><th class="num">Lager</th><th class="num">Anteil</th><th class="num">Kauf</th><th class="num">Verk.</th></tr></thead><tbody>${compare}</tbody></table>`;
}

tabs.ports.addEventListener('click', e => {
  const b = e.target.closest('[data-port]');
  if (b) { portSel = b.dataset.port; return renderSide(true); }
  const tr = e.target.closest('tr[data-good]');
  if (tr) { goodSel = tr.dataset.good; return renderSide(true); }
  if (e.target.closest('[data-act="fly"]')) { const isl = islandById(portSel); flyTo(isl.port.x, isl.port.y, 1500); }
});

const KIND = { handel: 'Handel', kampf: 'Kampf', hafen: 'Häfen', werkstatt: 'Werkstatt', mannschaft: 'Mannschaft', auftrag: 'Aufträge', reich: 'Reiche', wetter: 'Wetter' };
function renderLog() {
  const el = tabs.log;
  const chips = Object.entries(KIND).map(([k, l]) => `<button type="button" data-kind="${k}" class="chip ${k} ${logFilter.has(k) ? 'on' : ''}" aria-pressed="${logFilter.has(k)}">${l}</button>`).join('');
  const rows = log.filter(e => logFilter.has(e.kind)).slice(-200).reverse().map(e =>
    `<li data-log="${e.id}" class="${e.kind}${e.x != null || e.port ? ' go' : ''}"><time>${clock(e.t)}</time><span>${esc(e.text)}</span></li>`).join('');
  el.innerHTML = `<div class="pick">${chips}</div>
    <ul class="olog">${rows || '<li class="muted">Noch nichts passiert. Starte Bots mit „npm run bots“.</li>'}</ul>
    <div class="muted small">Klick auf einen Eintrag fliegt die Kamera dorthin.</div>`;
}

tabs.log.addEventListener('click', e => {
  const c = e.target.closest('[data-kind]');
  if (c) { logFilter.has(c.dataset.kind) ? logFilter.delete(c.dataset.kind) : logFilter.add(c.dataset.kind); return renderSide(true); }
  const li = e.target.closest('[data-log]');
  const entry = li && log.find(x => x.id === Number(li.dataset.log));
  if (!entry) return;
  if (entry.ship && state?.ships.some(s => s.id === entry.ship)) followShip(entry.ship);
  else if (entry.x != null) flyTo(entry.x, entry.y);
  else if (entry.port) { const isl = islandById(entry.port); flyTo(isl.port.x, isl.port.y); }
});

let lastSide = 0, sidePressed = false;
side.addEventListener('pointerdown', () => { sidePressed = true; });
addEventListener('pointerup', () => { setTimeout(() => { sidePressed = false; }, 0); });
function renderSide(force = false) {
  const now = performance.now();
  if (!force && now - lastSide < 400) return;
  // Nicht unter dem Zeiger neu bauen, während man klickt oder ein Diagramm liest
  if (!force && (sidePressed || side.querySelector('.chart:hover'))) return;
  lastSide = now;
  const el = tabs[tab], top = el.scrollTop;          // Scroll-Position beim Neuaufbau behalten
  if (tab === 'ships') renderShips();
  else if (tab === 'ports') renderPorts();
  else renderLog();
  el.scrollTop = top;
}

// ------------------------------------------------------------ Kopfleiste

function renderBar() {
  const h = Math.floor(econTime / 60), m = Math.floor(econTime % 60);
  $('obsClock').textContent = `${clock(Date.now())} · Wirtschaftszeit ${h} h ${m} min${speed !== 1 ? ` · Zeitraffer ×${fmt(speed, speed % 1 ? 1 : 0)}` : ''}`;
  const count = {};
  for (const s of state?.ships ?? []) if (!s.ghost && s.alive) { const r = roleOf(s).label; count[r] = (count[r] || 0) + 1; }
  $('obsCounts').textContent = Object.entries(count).map(([k, n]) => `${n} ${k}`).join(' · ') || 'keine Schiffe auf See';
}
setInterval(renderBar, 1000);

// ------------------------------------------------------------ Hauptschleife

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (state) {
    // Vorhersage bis zum nächsten Bild vom Server: nur Bewegung
    acc = Math.min(acc + dt, 0.4);
    while (acc >= STEP) {
      const commands = {};
      for (const s of state.ships) commands[s.id] = { rudder: s.rudderInput };
      Sim.step(state, commands, STEP);
      acc -= STEP;
    }
    moveCamera(dt);
    ghost.x = focus.x; ghost.y = focus.y;
    state.ships.push(ghost);                 // nur für die Kamera, nicht für die Vorhersage
    renderer.render(state, dt, true);
    state.ships.pop();
    if (tab === 'ships') renderSide();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(t => { last = t; frame(t); });
