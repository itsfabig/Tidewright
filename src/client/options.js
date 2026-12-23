// =====================================================================
// OPTIONEN (Esc): Kamera, Grafikstufe, Stil, Ton, Vollbild und die Liste der Tasten.
// So bleibt das Spielfeld frei. Die Tastenliste steht als #controls in der
// HTML-Seite, weil sie sich je Seite unterscheidet, und zieht hierher um.
// =====================================================================

import { LEVELS, ORDER, saveChoice } from './quality.js';
import { VIEWS } from './view.js';
import { fightDisplay } from './hud.js';
import { LOOKS, saveLook } from './look.js';

const HINTS = {
  auto: 'Passt sich an: Ruckelt es, wird die Grafik von selbst einfacher.',
  niedrig: 'Am flüssigsten, für ältere Geräte.',
  mittel: 'Schatten und feinere Wellen, für Laptops.',
  hoch: 'Alles an, auch Spiegelungen. Für PCs mit Grafikkarte.',
};
const LOOK_HINTS = {
  klassisch: 'Natürliches Wasser und weiches Licht.',
  comic: 'Wie gemalt: kräftige Farben, klare Schatten, gezeichnete Wellen und Wolken.',
};

/**
 * stage: Spielfeld, renderer: für die Grafikstufe, isMuted/toggleMute: Ton,
 * note: Satz unter der Überschrift, onOpen/onClose: z. B. Pause im Einzelspieler
 */
export function createOptions(stage, { renderer, isMuted, toggleMute, note = '', onOpen, onClose }) {
  const box = document.createElement('div');
  box.id = 'options'; box.hidden = true;
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Optionen');
  box.innerHTML = `<div class="opt-box">
    <div class="opt-head"><h2>Optionen</h2><button type="button" class="port-x" data-close aria-label="Schließen">✕</button></div>
    <p class="opt-note"></p>
    <div class="opt-body">
      <section class="opt-cam"><h3>Kamera</h3><div class="opt-row">${Object.entries(VIEWS).map(([k, label]) =>
        `<button type="button" data-view="${k}">${label}</button>`).join('')}<button type="button" data-reset>Zurücksetzen</button></div><small></small></section>
      <section class="opt-gfx"><h3>Grafik</h3><div class="opt-row">${ORDER.map(k =>
        `<button type="button" data-gfx="${k}">${LEVELS[k]?.label ?? 'Auto'}</button>`).join('')}</div><small></small></section>
      <section class="opt-look"><h3>Stil</h3><div class="opt-row">${Object.entries(LOOKS).map(([k, label]) =>
        `<button type="button" data-look="${k}">${label}</button>`).join('')}</div><small></small></section>
      <section><h3>Ton und Bild</h3><div class="opt-row"><button type="button" data-mute></button><button type="button" data-full></button></div></section>
      <section class="opt-fight"><h3>Kampfanzeigen</h3><div class="opt-row"><button type="button" data-fight="">Nur bei Gefahr</button><button type="button" data-fight="1">Immer</button></div></section>
      <section class="opt-keys"><h3>Steuerung</h3></section>
    </div>
    <button type="button" class="opt-back" data-close>Zurück ins Spiel</button></div>`;
  box.querySelector('.opt-note').textContent = note;
  const keys = document.getElementById('controls');
  if (keys) box.querySelector('.opt-keys').append(keys);
  stage.append(box);

  const mute = box.querySelector('[data-mute]'), full = box.querySelector('[data-full]'), hint = box.querySelector('.opt-gfx small'), camHint = box.querySelector('.opt-cam small'), lookHint = box.querySelector('.opt-look small');
  if (!renderer.setView) box.querySelector('.opt-cam').hidden = true;
  if (!renderer.setQuality) box.querySelector('.opt-gfx').hidden = true;      // 2D-Ansicht kennt keine Stufen
  if (!renderer.camera) box.querySelector('[data-reset]').hidden = true;
  if (!document.getElementById('seaStatus')) box.querySelector('.opt-fight').hidden = true;      // im Einzelspieler ist immer Gefecht
  if (!renderer.setLook) box.querySelector('.opt-look').hidden = true;
  if (!document.fullscreenEnabled) full.hidden = true;

  function refresh() {
    for (const b of box.querySelectorAll('[data-view]')) {
      const on = b.dataset.view === renderer.view;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    }
    camHint.textContent = renderer.view === 'hinten'
      ? (document.body.classList.contains('touch') ? 'Übers Meer wischen: umsehen und zielen.' : 'Maus zur Seite: Blick auf die Breitseite.')
      : 'Schräg von oben, Norden ist oben.';
    const q = renderer.quality;
    if (q) {
      for (const b of box.querySelectorAll('[data-gfx]')) {
        const on = b.dataset.gfx === q.choice;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      }
      hint.textContent = HINTS[q.choice] + (q.auto ? ` Gerade: ${q.label}.` : '');
    }
    for (const b of box.querySelectorAll('[data-fight]')) {
      const on = !!b.dataset.fight === fightDisplay();
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    }
    if (renderer.look) {
      for (const b of box.querySelectorAll('[data-look]')) {
        const on = b.dataset.look === renderer.look;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      }
      lookHint.textContent = LOOK_HINTS[renderer.look];
    }
    mute.textContent = isMuted() ? 'Ton ist aus' : 'Ton ist an';
    mute.classList.toggle('on', !isMuted()); mute.setAttribute('aria-pressed', String(!isMuted()));
    full.textContent = document.fullscreenElement ? 'Vollbild beenden' : 'Vollbild';
    full.classList.toggle('on', !!document.fullscreenElement);
  }
  // Senkt die Automatik die Stufe, erfahren es der Grafik-Knopf und dieses Fenster
  const before = renderer.onQuality;
  renderer.onQuality = () => { before?.(); refresh(); };
  renderer.onView = refresh;
  document.addEventListener('fullscreenchange', refresh);

  function open() {
    if (!box.hidden) return;
    box.hidden = false; refresh(); onOpen?.();
    box.querySelector('.opt-back').focus({ preventScroll: true });
  }
  function close() {
    if (box.hidden) return;
    box.hidden = true; document.activeElement?.blur?.(); onClose?.();
  }
  const toggle = () => (box.hidden ? open() : close());

  box.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (e.target === box || b?.hasAttribute('data-close')) return close();
    if (!b) return;
    if (b.dataset.view) renderer.setView(b.dataset.view);
    else if (b.dataset.gfx) { saveChoice(b.dataset.gfx); renderer.setQuality(b.dataset.gfx); renderer.onQuality(); }
    else if (b.dataset.fight !== undefined) fightDisplay(!!b.dataset.fight);
    else if (b.hasAttribute('data-reset')) { renderer.camera?.reset(); return close(); }
    else if (b.dataset.look) { saveLook(b.dataset.look); renderer.setLook(b.dataset.look); }
    else if (b === mute) toggleMute();
    else if (b === full) (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      .then(() => document.body.classList.contains('touch') && screen.orientation?.lock?.('landscape'))).catch(() => {});       // Handy: gleich quer
    refresh();
  });
  return { open, close, toggle, refresh, get isOpen() { return !box.hidden; } };
}
