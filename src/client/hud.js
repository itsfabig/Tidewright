// =====================================================================
// HUD: DOM-Anzeigen (Kompass, Schiffszustand, Steuerstand). Liest den
// Sim-State nur und schreibt nie hinein.
// =====================================================================

import * as Sim from '../sim/index.js';
import { colorOf, isPeaceful } from './parties.js';
import { MAPS } from '../world/map.js';
import { weatherAt, isRowing, STORM_LEVELS, CALM_RULES } from '../world/weather.js';

const C = Sim.CONFIG;

const QUIET_AFTER = 8;                     // Sekunden ohne Gefahr, dann verschwinden die Kampfanzeigen
const KEY = 'tidewright-kampfanzeigen';
let always = false;
try { always = localStorage.getItem(KEY) === 'immer'; } catch { /* privater Modus */ }
/** Kampfanzeigen immer zeigen (true) oder nur bei Gefahr. Ohne Wert: nur nachsehen */
export function fightDisplay(value) {
  if (value !== undefined) {
    always = value;
    try { localStorage.setItem(KEY, value ? 'immer' : 'gefahr'); } catch { /* gilt dann bis zum Neuladen */ }
  }
  return always;
}

/** Braucht der Spieler gerade seine Kanonen? p: eigenes Schiff, e: das nächste andere Schiff oder null */
export function inDanger(p, e) {
  if (p.reload.port > 0 || p.reload.starboard > 0 || p.abilities.double.t > 0) return true;      // er schießt gerade
  if (!e || !e.alive || e.struck || e.mine || p.protected) return false;
  return Math.hypot(e.x - p.x, e.y - p.y) < (isPeaceful(e.team) ? 500 : 1300);
}

export function createHUD() {
  const $ = id => document.getElementById(id);
  const cards = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
  const deg = r => r * 180 / Math.PI;
  const AMMO_SHORT = { round: 'Rund', chain: 'Kette', grape: 'Kartätsche' };
  const fmt = (v, d = 1) => v.toFixed(d).replace('.', ',');
  const set = (node, prop, v) => { if (node[prop] !== v) node[prop] = v; };
  const zoneColor = f => f <= 0 ? '#5a4a40' : `hsl(${Math.round(f * 110)},65%,48%)`;

  // Schiffsdiagramm (von oben, Bug oben): Panzerzonen und Masten
  const ZONES = {
    bow: 'M0,-46 Q12,-30 12,-22 L-12,-22 Q-12,-30 0,-46Z',
    port: 'M-12.6,-20 L-7,-20 L-7,30 L-11.6,30Z',
    starboard: 'M12.6,-20 L7,-20 L7,30 L11.6,30Z',
    stern: 'M-11.4,32 L11.4,32 L11,38 Q10,45 0,45 Q-10,45 -11,38Z',
  };
  function buildShip(prefix, name, enemy) {
    const div = document.createElement('div');
    div.className = 'ship' + (enemy ? ' enemy' : '');
    div.id = prefix + 'Panel';
    div.innerHTML = `<b id="${prefix}Name">${name}</b><div class="row">
      <svg class="diag" viewBox="-16 -48 32 96" aria-hidden="true"><g id="${prefix}Form">
        <path class="hullBg" d="M0,-47 Q13.5,-30 13.5,-4 L12,38 Q11,46 0,46 Q-11,46 -12,38 L-13.5,-4 Q-13.5,-30 0,-47Z"/>
        ${Object.entries(ZONES).map(([z, d]) => `<path class="zone" id="${prefix}z_${z}" d="${d}"/>`).join('')}
        ${[0, 1, 2].map(i => `<circle class="mast" id="${prefix}m${i}" r="3.4"/>`).join('')}
      </g></svg>
      <div>
        <div class="bar"><i id="${prefix}Str"></i><span id="${prefix}StrT"></span></div>
        <div class="bar sails"><i id="${prefix}Sail"></i><span id="${prefix}SailT"></span></div>
        <div class="bar crew"><i id="${prefix}Crew"></i><span id="${prefix}CrewT"></span></div>
        <div class="bar water"><i id="${prefix}Wat"></i><span id="${prefix}WatT"></span></div>
      </div></div>
      <div class="status" id="${prefix}Stat"></div>`;
    $('shipsCard').append(div);
  }
  buildShip('p', 'Deine Fregatte', false);
  buildShip('e', 'Feindliche Fregatte', true);

  // Steuerstand: Fahrt, beide Breitseiten mit Visier, Segel und Ruder, darunter eine Leiste
  // aus Feldern. Jedes Feld zeigt Taste, Bild, Name und Vorrat oder Wartezeit.
  const ICONS = {
    round: '<circle cx="12" cy="12" r="6.5"/>',
    chain: '<circle cx="5.5" cy="17" r="4"/><circle cx="18.5" cy="7" r="4"/><path class="l" d="M8.5 14.6l7-5.2" stroke-dasharray="2.6 1.6"/>',
    grape: '<circle cx="12" cy="6" r="2.7"/><circle cx="6.5" cy="11" r="2.7"/><circle cx="17.5" cy="11" r="2.7"/><circle cx="9" cy="17.5" r="2.7"/><circle cx="15" cy="17.5" r="2.7"/>',
    sprint: '<path d="M11 2v15H3.5C8 13 10 8 11 2zM13 5c4 3 6.5 7 7 12h-7z"/><path class="l" d="M3 20.5h18"/>',
    turn: '<path class="l" d="M5 20c0-9 4-13 12-13"/><path d="M14.5 2l7 5-7 5z"/>',
    double: '<circle cx="8" cy="8" r="5.5"/><circle cx="16" cy="16" r="5.5"/>',
    hull: '<path d="M2 11h20l-3.5 8h-13z"/><path class="l" d="M12 9V3M9 6h6"/>',
    rig: '<path d="M11 3v13H3.5z"/><path d="M13 6l7.5 10H13z"/><path class="l" d="M12 2v19"/>',
  };
  const slot = (kind, key, tip) => `<div class="slot" data-k="${kind}" title="${tip}"><i></i><kbd>${key}</kbd><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[kind]}</svg><b></b><span></span></div>`;
  $('helmCard').innerHTML = `
    <div class="reload" id="rlPort"><div class="lbl"><b>Backbord</b> <span></span></div><div class="bar"><i></i></div></div>
    <div class="h-aim" title="Schussweite, mit der Maus einstellen"><div class="val" id="aimTxt"></div><div class="lbl">Visier</div></div>
    <div class="reload" id="rlStar"><div class="lbl"><b>Steuerbord</b> <span></span></div><div class="bar"><i></i></div></div>
    <div class="h-sail"><div><span class="val" id="speedTxt"></span> <span class="lbl" id="posTxt"></span></div>
      <div class="h-line"><span class="lbl" id="sailTxt"></span><div id="sailPips"><i></i><i></i></div></div>
      <div class="h-line"><span class="lbl">Ruder</span><div id="rudder"><i></i></div></div></div>
    <div class="slots">
      <div id="ammoChips" aria-label="Munition">${slot('round', 1, 'Rundkugel: gegen den Rumpf')}${slot('chain', 2, 'Kettenkugel: gegen Segel und Masten')}${slot('grape', 3, 'Kartätsche: gegen die Mannschaft')}</div>
      <div id="abilities" aria-label="Fähigkeiten">${slot('sprint', 'X', 'Vollzeug: kurzer Sprint')}${slot('turn', 'V', 'Hartruder: sehr enge Kurve, kostet Fahrt')}${slot('double', 'B', 'Doppelladung: nächste Breitseite trifft härter')}</div>
      <div id="repChips" aria-label="Reparatur">${slot('hull', 'F', 'Rumpf reparieren')}${slot('rig', 'G', 'Takelage reparieren')}</div>
    </div>`;
  const parts = box => ({ box, fill: box.querySelector('i'), name: box.querySelector('b'), txt: box.querySelector('span') });
  const slots = id => [...$(id).children].map(parts);

  const el = {
    abilities: slots('abilities').map((s, i) => ({ k: Object.keys(C.abilities)[i], ...s })),
    wind: $('windArrow'), needle: $('shipNeedle'), windTxt: $('windTxt'),
    speed: $('speedTxt'), pos: $('posTxt'), sailTxt: $('sailTxt'), pips: $('sailPips').children,
    rudder: $('rudder').firstElementChild,
    rl: { port: $('rlPort'), starboard: $('rlStar') },
    ammo: slots('ammoChips'), rep: slots('repChips'), aim: $('aimTxt'),
  };
  for (const { k, name } of el.abilities) name.textContent = k === 'double' ? 'Doppel' : C.abilities[k].label;

  const wxTxt = document.createElement('div');
  wxTxt.id = 'wxTxt';
  el.windTxt.after(wxTxt);
  /** Wetter am eigenen Ort, bei schönem Wetter leer */
  function weatherText(state, p) {
    const wx = weatherAt(state, p.x, p.y, MAPS[state.map]);
    wxTxt.classList.toggle('bad', wx.level >= 2);
    set(wxTxt, 'textContent', wx.level ? `${STORM_LEVELS[wx.level].name} (${wx.level})` : wx.calm > CALM_RULES.rowFrom ? (isRowing(wx, p) ? 'Flaute, ihr rudert' : 'Flaute') : '');
  }

  /** Gibt es hier nichts zu reparieren? */
  const whole = (p, k) => (k === 'hull' ? p.structure >= p.structureMax && !p.leaks && !(p.water > 0) && !(p.fire > 0) : p.sails >= p.sailsMax && p.masts.every(m => m.up && !m.jury));
  function bar(id, value, max, label, shown) {
    $(id).style.width = Math.max(0, Math.min(100, 100 * value / max)) + '%';
    set($(id + 'T'), 'innerHTML', `${label}<b>${shown}</b>`);
  }

  /** Vorsatz und Name fürs eigene Schiff, z. B. „Deine Brigg“ */
  const yours = hull => `Deine ${C.hulls[hull].label.replace(/^S(?=chwere )/, 's')}`;
  const TIER = ['', 'I', 'II', 'III', 'IV'];
  /** Schiffsdiagramm an die Klasse anpassen: Breite des Rumpfs, Zahl und Platz der Masten */
  const drawn = {};
  function shipForm(prefix, hull) {
    if (drawn[prefix] === hull) return;
    drawn[prefix] = hull;
    const d = Sim.hullDims(hull);
    $(prefix + 'Form').setAttribute('transform', `scale(${(d.beam / C.ship.beam).toFixed(3)} 1)`);
    for (let i = 0; i < 3; i++) {
      const c = $(`${prefix}m${i}`), m = d.masts[i];
      c.style.display = m ? '' : 'none';
      if (m) c.setAttribute('cy', (m.pos * 50).toFixed(1));
    }
  }
  function shipPanel(prefix, s) {
    shipForm(prefix, s.hull);
    for (const z in ZONES) $(`${prefix}z_${z}`).style.fill = zoneColor(s.armor[z].hp / s.armor[z].max);
    s.masts.forEach((m, i) => { $(`${prefix}m${i}`).style.fill = m.up ? '#f4efe2' : '#3a2a20'; });
    bar(prefix + 'Str', s.structure, s.structureMax, 'Rumpf', Math.max(0, Math.ceil(s.structure)));
    bar(prefix + 'Sail', s.sails, s.sailsMax, 'Segel', `${Math.round(100 * s.sails / s.sailsMax)} %`);
    bar(prefix + 'Crew', s.crew, s.crewMax, 'Mannschaft', Math.ceil(s.crew));
    bar(prefix + 'Wat', s.water, C.ship.waterMax, 'Wasser', `${Math.round(s.water)} %`);
    const st = [];
    if (s.what && prefix === 'e') st.push(s.what);
    if (s.tier) st.push(`Stufe ${TIER[s.tier]}, ${s.bounty} Gold Kopfgeld`);
    if (!s.alive) st.push(`<b>${s.cause}</b>`);
    if (s.strain > 0) st.push('<b>Mast reißt!</b>');
    if (s.alive && !s.masts.some(m => m.up)) st.push('<b>Kein Mast mehr</b>');
    if (s.masts.some(m => m.up && m.jury)) st.push('Notmast');
    if (s.fire > 0) st.push('<b>Feuer!</b>');
    if (s.leaks) st.push(`${s.leaks} Leck${s.leaks > 1 ? 's' : ''}`);
    const lost = (s.gunsFitted ?? C.ship.guns) * 2 - s.guns.port.filter(Boolean).length - s.guns.starboard.filter(Boolean).length;
    if (lost) st.push(`${lost} Kanone${lost > 1 ? 'n' : ''} zerstört`);
    if (s.repair.hull.t > 0 || s.repair.rig.t > 0) st.push('repariert …');
    set($(prefix + 'Stat'), 'innerHTML', st.join(' · '));
  }

  // Am PC steht das eigene Schiff mit auf der Tafel unten, am Handy oben rechts beim Gegner
  const own = $('pPanel'), stage = $('stage');
  let quietSince = -Infinity, handy = null;
  function layout(state, p, e) {
    const touch = document.body.classList.contains('touch');
    if (touch !== handy) { handy = touch; $(touch ? 'shipsCard' : 'helmCard').prepend(own); }
    if (always || !state.openWorld || inDanger(p, e) || state.time < quietSince - QUIET_AFTER) quietSince = state.time;
    stage.classList.toggle('ruhig', state.time - quietSince > QUIET_AFTER);
  }

  function update(state) {
    const p = Sim.getShip(state, 'player'), e = Sim.getShip(state, state.enemyId ?? 'enemy'), w = state.wind;
    layout(state, p, e);
    el.wind.setAttribute('transform', `rotate(${deg(w.from + Math.PI).toFixed(1)})`);
    el.needle.setAttribute('transform', `rotate(${deg(p.heading).toFixed(1)})`);
    set(el.windTxt, 'textContent', `Wind aus ${cards[Math.round(deg(w.from) / 45) % 8]}`);

    weatherText(state, p);
    const kn = p.speed * C.knots;
    set(el.speed, 'textContent', `${fmt(kn)} kn${kn < -0.05 ? ' achteraus' : ''}`);
    const pos = Sim.pointOfSail(p, w);
    const full = Sim.sailsFull(p, w);
    const row = isRowing(weatherAt(state, p.x, p.y, MAPS[state.map]), p);
    set(el.pos, 'textContent', pos.label);
    el.pos.classList.toggle('good', full);
    el.pos.classList.toggle('warn', pos.key === 'irons' && !row);
    set(el.sailTxt, 'textContent', row ? 'Ihr rudert' : full ? 'Segel voll' : 'Segel');
    el.pips[0].classList.toggle('on', p.sail > 0.25);
    el.pips[1].classList.toggle('on', p.sail > 0.75);
    el.rudder.style.left = (50 + p.rudder * 50) + '%';

    for (const side of ['port', 'starboard']) {
      const node = el.rl[side], r = p.reload[side];
      const guns = p.guns[side].filter(Boolean).length;
      node.classList.toggle('ready', r === 0);
      node.querySelector('i').style.width = (100 * (1 - r / C.ship.reload)) + '%';
      set(node.querySelector('span'), 'textContent', `${guns}/${p.guns[side].length} · ` + (r === 0 ? 'bereit' : `${fmt(r)} s`));
    }
    ['round', 'chain', 'grape'].forEach((a, i) => {
      const { box, name, txt } = el.ammo[i], stock = p.ammoStock?.[a];
      box.classList.toggle('on', p.ammo === a);
      // Mit Konto ist die Munition begrenzt: Vorrat anzeigen, leer = rot
      box.classList.toggle('empty', stock === 0);
      set(name, 'textContent', AMMO_SHORT[a]);
      set(txt, 'textContent', stock != null ? String(stock) : '');
    });
    ['hull', 'rig'].forEach((k, i) => {
      const r = p.repair[k], { box, fill, name, txt } = el.rep[i];
      box.classList.toggle('active', r.t > 0);
      box.classList.toggle('heil', r.t === 0 && whole(p, k));
      box.classList.toggle('ready', r.t === 0 && r.cd === 0 && r.charges > 0);
      box.classList.toggle('empty', r.charges === 0 && r.t === 0);
      fill.style.height = (r.t > 0 ? 100 * (1 - r.t / C.ship.repair[k].time) : r.cd > 0 ? 100 * (1 - r.cd / C.ship.repair[k].cooldown) : 0) + '%';
      set(name, 'textContent', k === 'hull' ? 'Rumpf' : 'Takelage');
      set(txt, 'textContent', r.t > 0 ? `${Math.ceil(r.t)} s` : r.cd > 0 ? `${Math.ceil(r.cd)} s` : `×${r.charges}`);
    });
    for (const { k, box, fill, txt } of el.abilities) {
      const a = p.abilities[k], c = C.abilities[k];
      box.classList.toggle('active', a.t > 0);
      box.classList.toggle('ready', a.t === 0 && a.cd === 0);
      fill.style.height = (100 * (a.t > 0 ? a.t / c.time : 1 - a.cd / c.cooldown)) + '%';
      set(txt, 'textContent', a.t > 0 ? `${Math.ceil(a.t)} s` : a.cd > 0 ? `${Math.ceil(a.cd)} s` : '');
    }
    set(el.aim, 'textContent', `${Math.round(Sim.predictImpact(p, 'starboard').range)} m`);

    shipPanel('p', p);
    if (!p.ghost) set($('pName'), 'textContent', yours(p.hull));
    // Offene Welt: das nächste Schiff zeigen, sonst den Platz frei lassen
    $('ePanel').hidden = !e;
    if (e) {
      shipPanel('e', e);
      set($('eName'), 'textContent', state.openWorld ? e.name : 'Feindliche Fregatte');
      const panel = $('ePanel');
      if (panel.dataset.team !== e.team) { panel.dataset.team = e.team; $('eName').style.color = colorOf(e.team); }
    }
  }
  return { update };
}
