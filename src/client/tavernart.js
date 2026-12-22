// =====================================================================
// BILDER DER TAVERNE: Schankraum und Porträts der Kapitäne (SVG).
//
// Alles entsteht im Code. Ein Porträt ergibt sich aus der Zahl `look` und
// dem Namen, derselbe Kapitän sieht also überall gleich aus.
// =====================================================================

import { room, barrel, times, frameScene } from './workshopart.js';
import { BEARDED } from '../config/kapitaene.js';

const mug = (x, y) => `<g transform="translate(${x} ${y})"><path d="M8-14h5q4 0 4 5t-4 5H8" fill="none" stroke="#8d949a" stroke-width="2.5"/><path d="M-8-18H8V0H-8Z" fill="#a06a35" stroke="#2c1707" stroke-width="1.5"/><path d="M-8-13H8M-8-5H8" stroke="#8d949a" stroke-width="2"/><path d="M-9-18q0-6 5-5q3-5 7-1q6-1 6 6Z" fill="#fff6df"/></g>`;
const candle = (x, y) => `<g transform="translate(${x} ${y})"><path d="M-4 0V-16H4V0Z" fill="#f3e6c5"/><path d="M-8 0H8V3H-8Z" fill="#8a6a2a"/><g class="mv fire"><path d="M0-30Q6-22 0-16Q-6-22 0-30Z" fill="#ffd45a"/></g></g>`;
const bottle = (x, y, c) => `<path d="M${x - 5} ${y}V${y - 15}Q${x - 5} ${y - 19} ${x - 2} ${y - 21}V${y - 28}H${x + 2}V${y - 21}Q${x + 5} ${y - 19} ${x + 5} ${y - 15}V${y}Z" fill="${c}" stroke="#1d1007"/>`;
/** Gast von hinten am Tisch */
const guest = (x, y, coat, hat) => `<g transform="translate(${x} ${y})"><path d="M-26 40Q-28 2 0 0Q28 2 26 40Z" fill="${coat}" stroke="#1d1007" stroke-width="2"/><circle cy="-10" r="13" fill="#c99470" stroke="#1d1007" stroke-width="1.5"/><path d="M-22-14Q-14-22-11-28Q0-36 11-28Q14-22 22-14Q0-20-22-14Z" fill="${hat}" stroke="#1d1007" stroke-width="1.5"/></g>`;

const taverne = `${room({ wall: '#7a5230', wall2: '#6d4829', floor: '#54371e', light: 1, windowX: 26 })}
  <path d="M150 40H404M150 84H404" stroke="#3a210d" stroke-width="7"/>
  ${times(13, i => bottle(166 + i * 18, 37, ['#3f6b45', '#8c2f1c', '#a9752f', '#2f5a6d'][i % 4]))}
  ${times(6, i => mug(172 + i * 40, 80))}
  <path d="M136 112H430V126H136Z" fill="#9b6431" stroke="#2c1707" stroke-width="2"/><path d="M146 126H420V190H146Z" fill="#6f4522" stroke="#2c1707" stroke-width="2"/>
  ${times(6, i => `<rect x="${154 + i * 45}" y="134" width="36" height="48" fill="none" stroke="#3a210d" stroke-width="2.5"/>`)}
  <g transform="translate(286 112)"><path d="M-22 0Q-24-32 0-34Q24-32 22 0Z" fill="#e8ddc4" stroke="#1d1007" stroke-width="2"/><path d="M-12 0V-20H12V0Z" fill="#8c4a2a"/><circle cy="-44" r="13" fill="#d9a583" stroke="#1d1007" stroke-width="1.5"/><path d="M-13-46Q-12-60 0-60T13-46Q6-52-13-46Z" fill="#5a3518"/><path d="M-6-38Q0-34 6-38" stroke="#5a2a18" stroke-width="1.6" fill="none"/><circle cx="-5" cy="-45" r="1.4"/><circle cx="5" cy="-45" r="1.4"/></g>
  ${mug(330, 112)}${mug(214, 112)}${candle(176, 112)}${candle(398, 112)}
  <g transform="translate(486 24)"><path d="M0-10V8" stroke="#1d1007" stroke-width="3"/><circle cy="30" r="24" fill="none" stroke="#6b4119" stroke-width="6"/><circle cy="30" r="5" fill="#6b4119"/>${times(8, i => `<path transform="rotate(${i * 45} 0 30)" d="M0 30V-2" stroke="#6b4119" stroke-width="4"/>`)}</g>
  ${barrel(470, 160, 1, '#7a4d26')}${barrel(612, 162, 1.1)}
  <ellipse cx="540" cy="176" rx="66" ry="13" fill="#9b6431" stroke="#2c1707" stroke-width="2"/><path d="M540 188V216M518 216H562" stroke="#4e2f14" stroke-width="10"/>
  ${mug(520, 174)}${mug(566, 176)}${candle(543, 173)}
  ${guest(496, 176, '#2f4a63', '#1f1712')}${guest(588, 178, '#7a2f24', '#3b2412')}
  ${barrel(66, 206, 1.15)}${barrel(108, 212, 1, '#7a4d26')}
  ${times(3, i => `<circle class="mv steam" style="animation-delay:-${i * 1.1}s" cx="${556 + i * 5}" cy="150" r="7" fill="#fff" opacity=".25"/>`)}`;

export const tavernScene = () => frameScene(taverne, true);

const SKIN = ['#e3b28d', '#d49b74', '#b97a50', '#8a5636', '#eec4a2'];
const HAIR = ['#2a1a10', '#5a3518', '#a5662a', '#c9b48a', '#7d7f80', '#8c3f1c'];
const COAT = ['#2f4a63', '#7a2f24', '#3c5a3a', '#5a3a5e', '#6b4a22', '#23282c'];
const HATS = [
  // Dreispitz
  c => `<path d="M14 40Q26 30 30 20Q50 6 70 20Q74 30 86 40Q50 24 14 40Z" fill="${c}" stroke="#120a05" stroke-width="2"/><path d="M20 37Q50 20 80 37" stroke="#d9b45a" stroke-width="2.5" fill="none"/>`,
  // Kopftuch
  () => `<path d="M26 38Q26 14 50 14T74 38Q50 28 26 38Z" fill="#a8322a" stroke="#120a05" stroke-width="2"/><path d="M74 36L88 46L80 32Z" fill="#a8322a" stroke="#120a05" stroke-width="1.5"/>${[38, 50, 62].map(x => `<circle cx="${x}" cy="24" r="2" fill="#f6e2b8"/>`).join('')}`,
  // Schlapphut mit Feder
  c => `<ellipse cx="50" cy="34" rx="38" ry="7" fill="${c}" stroke="#120a05" stroke-width="2"/><path d="M30 33Q30 12 50 12T70 33Z" fill="${c}" stroke="#120a05" stroke-width="2"/><path d="M31 29H69" stroke="#c49a3c" stroke-width="4"/><path d="M66 26Q82 6 94 14Q84 24 66 28Z" fill="#e9dcc0" stroke="#6b5a40"/>`,
  // Mütze
  () => `<path d="M27 36Q25 12 50 12T73 36Z" fill="#2f5a6d" stroke="#120a05" stroke-width="2"/><path d="M25 32H75V40H25Z" fill="#24485a" stroke="#120a05" stroke-width="1.5"/>`,
];

/** Porträt eines Kapitäns als Element */
export function portrait(look, name = '') {
  const pick = (arr, k) => arr[Math.floor(look / k) % arr.length];
  const skin = pick(SKIN, 1), coat = pick(COAT, 30), beard = BEARDED.has(name);
  const hair = name.startsWith('Silber') ? '#d9dadb' : pick(HAIR, 5), patch = name.startsWith('Einauge');
  const box = document.createElement('div');
  box.className = 'tv-face';
  box.innerHTML = `<svg viewBox="0 0 100 110" aria-hidden="true"><rect width="100" height="110" fill="#4b301a"/><circle cx="50" cy="46" r="46" fill="#7d5630"/>
    ${beard ? '' : `<path d="M27 36Q18 66 28 84H72Q82 66 73 36Z" fill="${hair}" stroke="#120a05" stroke-width="1.5"/>`}
    <path d="M6 110Q8 82 38 78H62Q92 82 94 110Z" fill="${coat}" stroke="#120a05" stroke-width="2"/><path d="M38 78L50 100L62 78Z" fill="#efe3c8" stroke="#120a05" stroke-width="1.5"/>
    <path d="M42 66H58V80L50 88L42 80Z" fill="${skin}"/><path d="M28 40Q28 74 50 76T72 40Q70 22 50 22T28 40Z" fill="${skin}" stroke="#120a05" stroke-width="2"/>
    ${beard ? `<path d="M28 46Q28 84 50 88T72 46Q68 58 60 58Q50 54 40 58Q32 58 28 46Z" fill="${hair}" stroke="#120a05" stroke-width="1.5"/>` : `<path d="M28 44Q30 32 42 30Q34 40 28 50ZM72 44Q70 32 58 30Q66 40 72 50Z" fill="${hair}"/>`}
    <path d="M36 43q5-4 10-1M54 42q5-3 10 1" stroke="${hair}" stroke-width="2.6" fill="none"/>
    <circle cx="41" cy="48" r="2.4" fill="#1a120c"/>${patch ? '<path d="M27 38L74 50" stroke="#120a05" stroke-width="2"/><ellipse cx="59" cy="48" rx="7" ry="6" fill="#120a05"/>' : '<circle cx="59" cy="48" r="2.4" fill="#1a120c"/>'}
    <path d="M50 48L47 57H52" stroke="#7a4630" stroke-width="1.6" fill="none"/><path d="M43 65Q50 ${look % 3 ? 69 : 64} 57 65" stroke="#7a2f24" stroke-width="2.2" fill="none" stroke-linecap="round"/>
    ${pick(HATS, 180)(['#241a14', '#3b2412', '#1f2c38'][look % 3])}</svg>`;
  return box;
}
