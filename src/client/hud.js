// =====================================================================
// HUD: DOM-Anzeigen (Kompass, Schiffszustand, Steuerstand). Liest den
// Sim-State nur und schreibt nie hinein.
// =====================================================================

import * as Sim from '../sim/index.js';

const C = Sim.CONFIG;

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
  const MASTY = [-12, 0, 11];
  function buildShip(prefix, name, enemy) {
    const div = document.createElement('div');
    div.className = 'ship' + (enemy ? ' enemy' : '');
    div.id = prefix + 'Panel';
    div.innerHTML = `<b id="${prefix}Name">${name}</b><div class="row">
      <svg class="diag" viewBox="-16 -48 32 96" aria-hidden="true">
        <path class="hullBg" d="M0,-47 Q13.5,-30 13.5,-4 L12,38 Q11,46 0,46 Q-11,46 -12,38 L-13.5,-4 Q-13.5,-30 0,-47Z"/>
        ${Object.entries(ZONES).map(([z, d]) => `<path class="zone" id="${prefix}z_${z}" d="${d}"/>`).join('')}
        ${MASTY.map((y, i) => `<circle class="mast" id="${prefix}m${i}" cy="${y}" r="3.4"/>`).join('')}
      </svg>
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

  const ABILITY_KEYS = { sprint: 'X', turn: 'V', double: 'B' };
  $('abilities').innerHTML = Object.entries(C.abilities)
    .map(([k, a]) => `<div class="ability"><i></i><kbd>${ABILITY_KEYS[k]}</kbd><b>${a.label}</b><span></span></div>`).join('');

  const el = {
    abilities: Object.keys(C.abilities).map((k, i) => {
      const box = $('abilities').children[i];
      return { k, box, fill: box.querySelector('i'), txt: box.querySelector('span') };
    }),
    wind: $('windArrow'), needle: $('shipNeedle'), windTxt: $('windTxt'),
    speed: $('speedTxt'), pos: $('posTxt'), sailTxt: $('sailTxt'), pips: $('sailPips').children,
    rudder: $('rudder').firstElementChild,
    rl: { port: $('rlPort'), starboard: $('rlStar') },
    ammo: $('ammoChips').children, rep: $('repChips').children, aim: $('aimTxt'),
  };

  function bar(id, value, max, label) {
    $(id).style.width = Math.max(0, Math.min(100, 100 * value / max)) + '%';
    set($(id + 'T'), 'textContent', label);
  }

  /** Vorsatz und Name fürs eigene Schiff, z. B. „Deine Brigg“ */
  const yours = hull => `Deine ${C.hulls[hull].label.replace(/^S(?=chwere )/, 's')}`;
  const TIER = ['', 'I', 'II', 'III', 'IV'];
  function shipPanel(prefix, s) {
    for (const z in ZONES) $(`${prefix}z_${z}`).style.fill = zoneColor(s.armor[z].hp / s.armor[z].max);
    s.masts.forEach((m, i) => { $(`${prefix}m${i}`).style.fill = m.up ? '#f4efe2' : '#3a2a20'; });
    bar(prefix + 'Str', s.structure, s.structureMax, `Struktur ${Math.max(0, Math.ceil(s.structure))}`);
    bar(prefix + 'Sail', s.sails, s.sailsMax, `Segel ${Math.round(100 * s.sails / s.sailsMax)} %`);
    bar(prefix + 'Crew', s.crew, s.crewMax, `Mannschaft ${Math.ceil(s.crew)}`);
    bar(prefix + 'Wat', s.water, C.ship.waterMax, `Wasser ${Math.round(s.water)} %`);
    const st = [];
    if (s.tier) st.push(`Stufe ${TIER[s.tier]} von IV, ${s.bounty} Gold Kopfgeld`);
    if (!s.alive) st.push(`<b>${s.cause}</b>`);
    if (s.fire > 0) st.push('<b>Feuer!</b>');
    if (s.leaks) st.push(`${s.leaks} Leck${s.leaks > 1 ? 's' : ''}`);
    const lost = (s.gunsFitted ?? C.ship.guns) * 2 - s.guns.port.filter(Boolean).length - s.guns.starboard.filter(Boolean).length;
    if (lost) st.push(`${lost} Kanone${lost > 1 ? 'n' : ''} zerstört`);
    if (s.repair.hull.t > 0 || s.repair.rig.t > 0) st.push('repariert …');
    set($(prefix + 'Stat'), 'innerHTML', st.join(' · '));
  }

  function update(state) {
    const p = Sim.getShip(state, 'player'), e = Sim.getShip(state, state.enemyId ?? 'enemy'), w = state.wind;
    el.wind.setAttribute('transform', `rotate(${deg(w.from + Math.PI).toFixed(1)})`);
    el.needle.setAttribute('transform', `rotate(${deg(p.heading).toFixed(1)})`);
    set(el.windTxt, 'textContent', `Wind aus ${cards[Math.round(deg(w.from) / 45) % 8]} (${Math.round(deg(w.from))}°)`);

    const kn = p.speed * C.knots;
    set(el.speed, 'textContent', `${fmt(kn)} kn${kn < -0.05 ? ' achteraus' : ''}`);
    const pos = Sim.pointOfSail(p, w);
    const full = Sim.sailsFull(p, w);
    set(el.pos, 'textContent', full ? `${pos.label}, Segel voll` : pos.label);
    el.pos.classList.toggle('good', full);
    el.pos.classList.toggle('warn', pos.key === 'irons');
    set(el.sailTxt, 'textContent', `Segel ${Math.round(p.sailTarget * 100)} %`);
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
      const chip = el.ammo[i], stock = p.ammoStock?.[a];
      chip.classList.toggle('on', p.ammo === a);
      // Mit Konto ist die Munition begrenzt: Vorrat anzeigen, leer = rot
      chip.classList.toggle('empty', stock === 0);
      set(chip, 'textContent', AMMO_SHORT[a] + (stock != null ? ` ${stock}` : ''));
    });
    ['hull', 'rig'].forEach((k, i) => {
      const r = p.repair[k], chip = el.rep[i];
      chip.classList.toggle('busy', r.t > 0);
      chip.classList.toggle('on', r.t === 0 && r.cd === 0 && r.charges > 0);
      set(chip, 'textContent', (k === 'hull' ? 'Rumpf' : 'Takelage') + ' ' +
        (r.t > 0 ? `${Math.ceil(r.t)} s` : r.cd > 0 ? `${Math.ceil(r.cd)} s` : `×${r.charges}`));
    });
    for (const { k, box, fill, txt } of el.abilities) {
      const a = p.abilities[k], c = C.abilities[k];
      box.classList.toggle('active', a.t > 0);
      box.classList.toggle('ready', a.t === 0 && a.cd === 0);
      fill.style.width = (100 * (a.t > 0 ? a.t / c.time : 1 - a.cd / c.cooldown)) + '%';
      set(txt, 'textContent', a.t > 0 ? `${Math.ceil(a.t)} s` : a.cd > 0 ? `${Math.ceil(a.cd)} s` : 'bereit');
    }
    set(el.aim, 'textContent', `${Math.round(Sim.predictImpact(p, 'starboard').range)} m · ${fmt(p.elev.starboard * 180 / Math.PI)}°`);

    shipPanel('p', p);
    if (!p.ghost) set($('pName'), 'textContent', yours(p.hull));
    // Offene Welt: das nächste Schiff zeigen, sonst den Platz frei lassen
    $('ePanel').hidden = !e;
    if (e) {
      shipPanel('e', e);
      set($('eName'), 'textContent', state.openWorld ? e.name : 'Feindliche Fregatte');
      $('ePanel').className = 'ship ' + (e.team === 'haendler' ? 'trader' : e.team === 'piraten' ? 'enemy pirate' : 'enemy');
    }
  }
  return { update };
}
