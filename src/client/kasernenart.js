// =====================================================================
// BILDER DER KASERNE: der Hof (wächst mit der Stufe) und die Soldaten (SVG).
// Alles entsteht im Code, wie in workshopart.js und tavernart.js.
// =====================================================================

import { barrel, times, frameScene } from './workshopart.js';

const LINE = '#1d1007';
/** Uniform je Truppenstufe: Rock, Hose, Hut, Waffe */
const MEN = {
  1: { coat: '#efe3c8', vest: '#a8322a', legs: '#4f6275', hat: 'tuch', arm: 'saebel' },
  2: { coat: '#2f5a7d', vest: '#efe3c8', legs: '#d8c8a4', hat: 'dreispitz', arm: 'muskete' },
  3: { coat: '#a8281e', vest: '#f3e9d2', legs: '#f0e6d0', hat: 'tschako', arm: 'bajonett' },
};
const HATS = {
  tuch: '<path d="M-11-62Q-11-76 0-76T11-62Q0-67-11-62Z" fill="#a8322a"/><path d="M10-64L19-58L13-67Z" fill="#a8322a"/>',
  dreispitz: '<path d="M-18-62Q-8-68-8-75Q0-80 8-75Q8-68 18-62Q0-70-18-62Z" fill="#23282c"/><path d="M-15-63Q0-71 15-63" stroke="#d9b45a" stroke-width="1.8" fill="none"/>',
  tschako: '<path d="M-10-63L-11-83H11L10-63Q0-67-10-63Z" fill="#1f2326"/><path d="M-11-65Q0-69 11-65" stroke="#d9b45a" stroke-width="2.2" fill="none"/><path d="M0-83Q-3-94 1-97Q5-92 2-83Z" fill="#f3e9d2"/><circle cy="-75" r="3" fill="#d9b45a"/>',
};
const ARMS = {
  saebel: '<path d="M17-32Q30-48 27-68Q36-48 21-29Z" fill="#cfd6d8"/><path d="M13-34L23-27" stroke="#d9b45a" stroke-width="3"/>',
  muskete: '<path d="M15-14L20-40" stroke="#6b4119" stroke-width="5"/><path d="M19-36L26-82" stroke="#6b4119" stroke-width="3.4"/><path d="M20-38L27-86" stroke="#5c666b" stroke-width="1.6"/>',
  bajonett: '<path d="M15-14L20-40" stroke="#54301a" stroke-width="5"/><path d="M19-36L26-82" stroke="#54301a" stroke-width="3.4"/><path d="M26-82L29-100" stroke="#e2e8ea" stroke-width="2.4"/>',
};

/** Soldat, die Füße stehen auf y = 0 */
function man(tier) {
  const m = MEN[tier];
  return `<g stroke="${LINE}" stroke-width="1.4" stroke-linejoin="round">
    <path d="M-9-24H-1V0H-9ZM1-24H9V0H1Z" fill="${m.legs}"/><path d="M-10-7H-1V0H-12ZM1-7H10L12 0H1Z" fill="#2a1c12"/>
    <path d="M-13-50Q0-55 13-50L12-19Q0-15-12-19Z" fill="${m.coat}"/><path d="M-5-51L0-20L5-51Z" fill="${m.vest}"/>
    ${tier === 3 ? '<path d="M-12-49L10-21M12-49L-10-21" stroke="#f3e9d2" stroke-width="3"/><path d="M-15-51H-8M8-51H15" stroke="#d9b45a" stroke-width="4"/>' : ''}
    <path d="M-12-28H12" stroke="#3a210d" stroke-width="4"/>
    <circle cy="-61" r="9.5" fill="#d9a583"/>${HATS[m.hat]}
    <circle cx="-3.4" cy="-60" r=".8" fill="${LINE}"/><circle cx="3.6" cy="-60" r=".8" fill="${LINE}"/>${ARMS[m.arm]}
    <path d="M-13-49Q-20-38-14-27L-9-30Q-12-38-8-46ZM13-49Q22-40 19-30L14-31Q14-38 8-46Z" fill="${m.coat}"/><circle cx="17" cy="-31" r="3.4" fill="#d9a583"/></g>`;
}
const soldier = (tier, x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})">${man(tier)}</g>`;

const flag = (x, y, h) => `<path d="M${x} ${y}V${y - h}" stroke="#4a2c12" stroke-width="4"/><path d="M${x + 2} ${y - h}q16-7 30 0t26-2v26q-12 7-26 2t-30 0Z" fill="#a8281e" stroke="${LINE}" stroke-width="1.5"/><path d="M${x + 22} ${y - h + 5}l12 14m0-14l-12 14" stroke="#f3e9d2" stroke-width="3"/>`;
const tent = (x, y) => `<path d="M${x - 34} ${y}L${x} ${y - 44}L${x + 34} ${y}Z" fill="#e2d3ad" stroke="${LINE}" stroke-width="1.8"/><path d="M${x - 9} ${y}L${x} ${y - 32}L${x + 9} ${y}Z" fill="#3a2817"/>`;
const dummy = (x, y) => `<path d="M${x} ${y}V${y - 50}M${x - 17} ${y - 36}H${x + 17}" stroke="#4a2c12" stroke-width="4"/><path d="M${x - 9} ${y - 42}h18l-3 26h-12Z" fill="#d3ab55" stroke="${LINE}" stroke-width="1.4"/><circle cx="${x}" cy="${y - 51}" r="8" fill="#d3ab55" stroke="${LINE}" stroke-width="1.4"/>`;
const cannon = (x, y) => `<path d="M${x - 24} ${y - 14}L${x + 30} ${y - 26}L${x + 32} ${y - 15}L${x - 20} ${y - 1}Z" fill="#3b4246" stroke="${LINE}" stroke-width="1.6"/><circle cx="${x - 2}" cy="${y - 7}" r="11" fill="#8a5a2e" stroke="${LINE}" stroke-width="2"/><circle cx="${x - 2}" cy="${y - 7}" r="3" fill="${LINE}"/>`;

/** Haus der Kaserne. floors: Stockwerke, stone: gemauert statt aus Holz */
function house(floors, stone) {
  const w = 214, h = 34 + floors * 31, x = 330, y = 166, wall = stone ? '#b9ad97' : '#8a5a2e';
  return `<g stroke="${LINE}" stroke-width="2"><path d="M${x} ${y}V${y - h}H${x + w}V${y}Z" fill="${wall}"/>
    <path d="M${x - 12} ${y - h}L${x + 22} ${y - h - 32}H${x + w - 22}L${x + w + 12} ${y - h}Z" fill="${stone ? '#8c3f2a' : '#5f4526'}"/></g>
    ${stone ? times(floors * 7, i => `<rect x="${x + 8 + (i * 61) % (w - 34)}" y="${y - h + 8 + Math.floor(i / 2) * 11}" width="18" height="6" fill="#9c917d"/>`) : times(5, i => `<path d="M${x} ${y - 14 - i * (h - 12) / 5}H${x + w}" stroke="#5f3a19" stroke-width="1.6"/>`)}
    ${times(floors * 4, i => { const wx = x + 17 + (i % 4) * 50 + (i % 4 > 1 ? 8 : 0), wy = y - h + 11 + Math.floor(i / 4) * 31; return `<rect x="${wx}" y="${wy}" width="20" height="19" fill="#ffd98a" stroke="${LINE}" stroke-width="2.5"/><path d="M${wx + 10} ${wy}v19M${wx} ${wy + 9}h20" stroke="${LINE}" stroke-width="1.5"/>`; })}
    <path d="M${x + 91} ${y}V${y - 27}Q${x + 107} ${y - 41} ${x + 123} ${y - 27}V${y}Z" fill="#3a210d" stroke="${LINE}" stroke-width="2"/>`;
}

/** Hof der Kaserne. level 0: noch nichts gebaut. drill: gerade wird ausgebildet */
export function barracksScene(level, drill = null) {
  const men = drill ? times(4, i => soldier(drill, 214 + i * 33, 206 - (i % 2) * 5, 0.72)) : level ? soldier(level, 300, 205, 0.76) : '';
  return frameScene(`<defs><linearGradient id="ksky" x2="0" y2="1"><stop stop-color="#86bdd2"/><stop offset="1" stop-color="#f4ddae"/></linearGradient></defs>
    <path d="M0 0H640V150H0Z" fill="url(#ksky)"/><path d="M0 116H640V150H0Z" fill="#2f7f93"/><path d="M60 128q16-6 32 0M170 136q16-6 32 0" stroke="#bfe4e6" stroke-width="2" fill="none"/>
    <path d="M0 150Q120 88 250 122T470 100T640 124V220H0Z" fill="#6f8f4c"/><path d="M0 166Q200 146 640 158V220H0Z" fill="#c9a76b"/>
    ${times(17, i => `<path d="M${i * 19 - 6} 168V${134 + i % 3 * 2}l6-7 6 7V168Z" fill="#7a5230" stroke="${LINE}" stroke-width="1.3"/>`)}
    ${level ? house(Math.min(2, level), level > 1) : tent(420, 172) + tent(498, 176)}
    ${level > 2 ? `<path d="M556 168V84H604V168Z" fill="#b9ad97" stroke="${LINE}" stroke-width="2"/><path d="M550 84V72h10v6h8v-6h10v6h8v-6h10v6h4V84Z" fill="#a69a84" stroke="${LINE}" stroke-width="2"/>${flag(580, 73, 58)}` : level ? flag(566, 172, 104) : ''}
    ${level > 1 ? tent(610, 196) : ''}${level > 2 ? cannon(500, 206) : ''}${dummy(372, 204)}${level ? dummy(410, 208) : ''}
    ${men}${barrel(466, 208, 0.8)}`, !!drill);
}

/** Bild einer Truppenstufe für die Auswahl */
export function trooper(tier) {
  const box = document.createElement('div');
  box.className = 'ks-man';
  box.innerHTML = `<svg viewBox="-34 -104 72 108" aria-hidden="true">${man(tier)}</svg>`;
  return box;
}
