// =====================================================================
// TOUCH-STEUERUNG für Handy und Tablet.
//
// Blendet Bedienelemente über dem Spielfeld ein und übersetzt Fingertipps
// in dieselben Kommandos wie Tastatur und Maus (über input.touch und
// input.press, siehe input.js). Die Spiellogik merkt keinen Unterschied.
//
// Erscheint nur auf Touch-Geräten (grober Zeiger), sobald jemand den
// Bildschirm berührt, oder erzwungen mit ?touch in der Adresse.
//
//   Ruder-Feld (links unten)      Finger nach links/rechts ziehen, loslassen = mittschiffs
//   Backbord / Steuerbord         große Feuerknöpfe mit Nachlade-Anzeige
//   Segel ▲ ▼                     Segel setzen / reffen
//   Visier-Regler                 hoch = weiter schießen
//   Tippen auf die Minikarte      Seekarte mit Kurswahl für den Autopiloten
//   Tippen aufs Meer              Abstand zum Schiff wird die Schussweite
//   Zwei Finger                   spreizen = Zoom, ziehen = Kamera drehen und neigen
// =====================================================================

import * as Sim from '../sim/index.js';

const C = Sim.CONFIG;
const fmt = (v, d = 1) => v.toFixed(d).replace('.', ',');
const AMMO_SHORT = { round: 'Rund', chain: 'Kette', grape: 'Kartätsche' };
const RANGE_MIN = 20, RANGE_MAX = 900;

const HTML = `
  <div id="tTop">
    <div class="tGroup" aria-label="Munition">
      <button type="button" data-ammo="round">Rund</button>
      <button type="button" data-ammo="chain">Kette</button>
      <button type="button" data-ammo="grape">Kartätsche</button>
    </div>
    <div class="tGroup" aria-label="Reparatur">
      <button type="button" data-repair="hull">Rumpf <small></small></button>
      <button type="button" data-repair="rig">Takel <small></small></button>
    </div>
    <div class="tGroup tUtil">
      <button type="button" data-act="pause" aria-label="Pause">II</button>
      <button type="button" data-act="mute" aria-label="Ton an oder aus">♪</button>
      <button type="button" data-act="fullscreen" aria-label="Vollbild">⛶</button>
      <button type="button" data-act="camera" aria-label="Kamera zurücksetzen">⟲</button>
      <button type="button" data-act="menu" aria-label="Optionen: Kamera, Grafik, Ton">☰</button>
    </div>
  </div>
  <div id="tLeft">
    <div id="tPortRow">
      <button type="button" class="tFire" data-fire="port"><b>Backbord</b><small></small></button>
      <div id="tAbility" aria-label="Fähigkeiten">
        <button type="button" data-ability="sprint" aria-label="Vollzeug, kurzer Sprint">Sprint<small></small></button>
        <button type="button" data-ability="turn" aria-label="Hartruder, enge Kurve">Wende<small></small></button>
        <button type="button" data-ability="double" aria-label="Doppelladung für die nächste Breitseite">Doppel<small></small></button>
      </div>
    </div>
    <div id="tRudder" aria-label="Ruder"><i></i><b></b><span><em>◀</em><em>Ruder</em><em>▶</em></span></div>
  </div>
  <div id="tRight">
    <div id="tAim" aria-label="Visier"><div class="track"><i></i></div><span></span></div>
    <div id="tSail">
      <button type="button" data-sail="1" aria-label="Segel setzen">▲</button>
      <span></span>
      <button type="button" data-sail="-1" aria-label="Segel reffen">▼</button>
    </div>
    <button type="button" class="tFire" data-fire="starboard"><b>Steuerbord</b><small></small></button>
  </div>
  <div id="tInfo"><span></span><small></small></div>
  <div id="tHint">Handy quer halten für mehr Übersicht</div>`;

export function createTouch({ input, renderer, stage, canvas, canPause = false }) {
  let ui = null;

  const wanted = new URLSearchParams(location.search).has('touch') || matchMedia('(pointer: coarse)').matches;
  if (wanted) enable();
  else addEventListener('pointerdown', function first(e) {
    if (e.pointerType !== 'touch') return;
    removeEventListener('pointerdown', first, true);
    enable();
  }, true);

  function enable() {
    if (ui) return;
    document.body.classList.add('touch');
    input.touch.active = true;
    const root = document.createElement('div');
    root.id = 'touchUI';
    root.innerHTML = HTML;
    stage.append(root);
    const q = s => root.querySelector(s);
    ui = {
      root,
      ammo: [...root.querySelectorAll('[data-ammo]')],
      ability: [...root.querySelectorAll('[data-ability]')],
      repair: [...root.querySelectorAll('[data-repair]')],
      fire: { port: q('[data-fire="port"]'), starboard: q('[data-fire="starboard"]') },
      rudder: q('#tRudder'), rudderShip: q('#tRudder i'), rudderThumb: q('#tRudder b'),
      aim: q('#tAim .track'), aimThumb: q('#tAim i'), aimTxt: q('#tAim span'),
      sailTxt: q('#tSail span'), info: q('#tInfo span'), status: q('#tInfo small'),
    };
    if (!canPause) q('[data-act="pause"]').remove();
    if (!document.fullscreenEnabled) q('[data-act="fullscreen"]').remove();

    // Text im Start-Overlay passend zur Bedienung
    const ovText = document.getElementById('ovText');
    if (ovText) ovText.textContent = ovText.textContent.replace('mit der Maus', 'mit dem Visier-Regler (oder per Tippen aufs Meer)');

    // Jede Berührung im Spielfeld schaltet das Visier auf Touch
    stage.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') input.touch.active = true; }, true);

    bindButtons(root);
    bindRudder();
    bindAim();
    bindGestures();
  }

  // ---- Knöpfe: reagieren schon beim Antippen, nicht erst beim Loslassen ----
  function bindButtons(root) {
    root.addEventListener('pointerdown', e => {
      const b = e.target.closest('button');
      if (!b) return;
      e.preventDefault();
      const d = b.dataset;
      if (d.fire) input.press.fire(d.fire);
      if (d.sail) input.press.sail(Number(d.sail));
      if (d.ammo) input.press.ammo(d.ammo);
      if (d.repair) input.press.repair(d.repair);
      if (d.ability) input.press.ability(d.ability);
      if (d.act === 'pause') input.press.handler('pause');
      if (d.act === 'mute') input.press.handler('mute');
      if (d.act === 'camera') renderer.camera?.reset();
      if (d.act === 'fullscreen') toggleFullscreen();
      if (d.act === 'menu') input.press.handler('menu');
      b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit');   // kurzes Aufblinken
      navigator.vibrate?.(d.fire ? 25 : 8);
    });
    // Kein Klick-Ereignis hinterher (sonst würden Fokus-Ringe und doppelte Aktionen stören)
    root.addEventListener('click', e => e.preventDefault());
    root.addEventListener('contextmenu', e => e.preventDefault());
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        await screen.orientation?.lock?.('landscape').catch(() => {});
      }
    } catch { /* Browser hat abgelehnt, egal */ }
    setTimeout(() => renderer.resize(), 200);
  }

  /** Zieht ein Bedienfeld mit einem Finger: onMove(relX, relY) mit 0..1, onEnd() beim Loslassen */
  function dragArea(el, onMove, onEnd) {
    let id = null;
    const move = e => {
      const r = el.getBoundingClientRect();
      onMove(Sim.clamp((e.clientX - r.left) / r.width, 0, 1), Sim.clamp((e.clientY - r.top) / r.height, 0, 1));
    };
    el.addEventListener('pointerdown', e => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId; el.setPointerCapture?.(id); el.classList.add('held'); move(e);
    });
    el.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
    const end = e => {
      if (e.pointerId !== id) return;
      id = null; el.classList.remove('held'); onEnd?.();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
  }

  // ---- Ruder: Ausschlag proportional zum Abstand von der Mitte ----------
  function bindRudder() {
    dragArea(ui.rudder, x => {
      const v = Sim.clamp((x - 0.5) / 0.4, -1, 1);
      input.touch.rudder = Math.round(v * 4) / 4;      // Viertelschritte: weniger Netzverkehr
      input.press.rudder(input.touch.rudder);          // zählt auch bei ganz kurzem Antippen
      ui.rudderThumb.style.left = (x * 100) + '%';
    }, () => {
      input.touch.rudder = 0;
      ui.rudderThumb.style.left = '50%';
    });
  }

  // ---- Visier-Regler: oben = weit, unten = nah ------------------------
  function bindAim() {
    dragArea(ui.aim, (x, y) => {
      input.touch.range = Math.round(RANGE_MIN + (1 - y) * (RANGE_MAX - RANGE_MIN));
    });
  }

  // ---- Gesten auf dem Meer: Tippen zielt, zwei Finger zoomen und drehen ----
  // Mit der Kamera hinter dem Schiff schaut ein wischender Finger sich um, gezielt wird beim Loslassen.
  function bindGestures() {
    const pts = new Map();
    let pinch = null, rangeBefore = null, swipe = null;
    const local = e => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const pair = () => {
      const [a, b] = [...pts.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'touch') return;
      e.preventDefault();
      canvas.setPointerCapture?.(e.pointerId);
      pts.set(e.pointerId, local(e));
      if (pts.size === 1) {
        rangeBefore = input.touch.range;
        if (renderer.camera?.chase) swipe = { ...local(e), moved: false };
        else input.touch.tap = local(e);
      } else if (pts.size === 2) {
        swipe = null;
        // Zweiter Finger: doch eine Geste, das Visier bleibt wie vorher
        input.touch.tap = null;
        if (rangeBefore != null) input.touch.range = rangeBefore;
        pinch = pair();
      }
    });
    canvas.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, local(e));
      if (pts.size >= 2 && pinch) {
        const p = pair();
        renderer.camera?.zoomBy(p.d / pinch.d);
        renderer.camera?.orbit(p.x - pinch.x, p.y - pinch.y);
        pinch = p;
      } else if (swipe) {
        const p = local(e);
        if (!swipe.moved && Math.hypot(p.x - swipe.x, p.y - swipe.y) < 9) return;
        if (swipe.moved) renderer.camera.orbit(p.x - swipe.x, p.y - swipe.y);
        swipe = { ...p, moved: true };
      } else if (pts.size === 1 && !pinch) {
        input.touch.tap = local(e);
      }
    });
    const end = e => {
      if (!pts.delete(e.pointerId)) return;
      if (swipe && !swipe.moved && e.type === 'pointerup') input.touch.tap = { x: swipe.x, y: swipe.y };
      swipe = null;
      if (pts.size < 2) pinch = pts.size ? { done: true } : null;   // erst ganz loslassen, dann wieder zielen
      if (!pts.size) { pinch = null; rangeBefore = null; }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  // ---- Anzeigen auf den Bedienelementen ---------------------------------
  const set = (node, prop, v) => { if (node[prop] !== v) node[prop] = v; };
  function update(state) {
    if (!ui || !state) return;
    const p = Sim.getShip(state, 'player');
    if (!p) return;
    for (const side of ['port', 'starboard']) {
      const b = ui.fire[side], r = p.reload[side];
      const guns = p.guns[side].filter(Boolean).length;
      b.style.setProperty('--p', (1 - r / C.ship.reload).toFixed(3));
      b.classList.toggle('ready', r === 0 && guns > 0 && p.alive);
      set(b.lastElementChild, 'textContent', r === 0 ? `${guns}/${p.guns[side].length} bereit` : `${fmt(r)} s`);
    }
    ui.ammo.forEach(b => {
      const a = b.dataset.ammo, stock = p.ammoStock?.[a];
      b.classList.toggle('on', p.ammo === a);
      b.classList.toggle('empty', stock === 0);
      set(b, 'textContent', AMMO_SHORT[a] + (stock != null ? ` ${stock}` : ''));
    });
    ui.repair.forEach(b => {
      const r = p.repair[b.dataset.repair];
      b.classList.toggle('busy', r.t > 0);
      b.classList.toggle('on', r.t === 0 && r.cd === 0 && r.charges > 0);
      set(b.lastElementChild, 'textContent', r.t > 0 ? `${Math.ceil(r.t)} s` : r.cd > 0 ? `${Math.ceil(r.cd)} s` : `×${r.charges}`);
    });
    ui.ability.forEach(b => {
      const a = p.abilities[b.dataset.ability];
      b.classList.toggle('busy', a.t > 0);
      b.classList.toggle('on', a.t === 0 && a.cd === 0);
      set(b.lastElementChild, 'textContent', a.t > 0 ? `${Math.ceil(a.t)} s` : a.cd > 0 ? `${Math.ceil(a.cd)} s` : 'bereit');
    });
    set(ui.sailTxt, 'textContent', `${Math.round(p.sailTarget * 100)} %`);
    ui.rudderShip.style.left = (50 + p.rudder * 40) + '%';
    const range = input.touch.range;
    ui.aimThumb.style.bottom = (100 * (range - RANGE_MIN) / (RANGE_MAX - RANGE_MIN)) + '%';
    set(ui.aimTxt, 'textContent', `${Math.round(range)} m`);
    const pos = Sim.pointOfSail(p, state.wind);
    set(ui.info, 'textContent', `${fmt(p.speed * C.knots)} kn · ${pos.label}`);
    ui.info.classList.toggle('warn', pos.key === 'irons');
    const net = document.getElementById('netStatus');
    set(ui.status, 'textContent', net ? net.textContent : '');
  }

  return { update, enable };
}
