// =====================================================================
// BILDER DER WAREN: je Ware ein kleines SVG (48 x 48), gezeichnet wie die
// Werkstatt-Bilder mit dunklem Rand. Benutzt im Lager (depot.js).
// =====================================================================

const barrel = (body, hoop) => `<path fill="${body}" d="M13 8h22c4 10 4 22 0 32H13C9 30 9 18 13 8z"/><path fill="none" d="M20 8c-2 10-2 22 0 32M28 8c2 10 2 22 0 32"/><path fill="${hoop}" d="M11.4 14h25.2l.9 4h-27zM10.5 30h27l-.9 4H11.4z"/>`;
const sack = (body, heap) => `<path fill="${heap}" d="M13 17c2-8 20-8 22 0z"/><path fill="${body}" d="M11 16h26c-1 4 5 12 3 21-1 5-31 5-32 0-2-9 4-17 3-21z"/><path fill="none" d="M14 21c2 1 4 1 6 0M27 34c3 1 6 0 8-2"/>`;
const ball = (x, y, r, fill = '#4a4f55') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/><path stroke="#b9c0c6" fill="none" d="M${x - r * 0.5} ${y - r * 0.25}a${r * 0.6} ${r * 0.6} 0 0 1 ${r * 0.4} -${r * 0.35}"/>`;
const log = (x, y) => `<circle cx="${x}" cy="${y}" r="7.5" fill="#8a5a2e"/><circle cx="${x}" cy="${y}" r="5" fill="#e6bf7f"/><circle cx="${x}" cy="${y}" r="2" fill="none" stroke-width="1"/>`;
const plank = (y, x) => `<path fill="#dcae66" d="M${x} ${y}h34v6h-34z"/><path fill="none" stroke-width=".9" d="M${x + 5} ${y + 3}h11M${x + 20} ${y + 2.4}h9"/>`;

const ART = {
  fisch: '<path fill="#7fa9b8" d="M5 24c7-11 21-12 29-2l9-7c-2 6-2 12 0 18l-9-7c-8 10-22 9-29-2z"/><path fill="#dcebee" stroke="none" d="M8 26c7 6 17 7 24 1-8 2-17 2-24-1z"/><path fill="none" d="M17 17c3 4 3 10 0 14"/><circle cx="12" cy="22" r="1.6" fill="#2a1608"/>',
  getreide: '<path fill="none" stroke="#a87a22" stroke-width="2.4" d="M24 44V20M15 43c5-7 8-12 9-20M33 43c-5-7-8-12-9-20"/><g fill="#eec14f"><path d="M24 4c4 4 4 8 0 12-4-4-4-8 0-12zM14 12c5 1 7 4 7 9-5-1-7-4-7-9zM34 12c-5 1-7 4-7 9 5-1 7-4 7-9zM11 22c5 1 8 4 8 9-6-1-8-4-8-9zM37 22c-5 1-8 4-8 9 6-1 8-4 8-9z"/></g><path fill="#b4532a" d="M17 33h14v4H17z"/>',
  holz: log(16, 33) + log(32, 33) + log(24, 19),
  eisenerz: '<path fill="#7d6a63" d="M6 36l5-15 12-9 14 6 6 17-9 6H13z"/><path fill="#a08d83" d="M11 21l12-9 3 12-9 6zM26 24l11-6 6 17-12 2z"/><path fill="#d0733a" stroke="none" d="M14 32l5-2 2 4-5 2zM30 27l5-1 1 4-4 1zM24 15l4 2-2 3z"/>',
  hanf: '<path fill="none" stroke="#5f7a2c" stroke-width="2.4" d="M24 45V18"/><g fill="#8fae4b"><path d="M24 3c4 8 4 15 0 22-4-7-4-14 0-22zM7 12c9 1 14 6 16 14-8-1-14-6-16-14zM41 12c-9 1-14 6-16 14 8-1 14-6 16-14zM6 29c7-4 13-3 17 1-6 4-12 4-17-1zM42 29c-7-4-13-3-17 1 6 4 12 4 17-1z"/></g>',
  baumwolle: '<path fill="none" stroke="#7a5a2c" stroke-width="2.6" d="M24 45V30"/><path fill="#fbf7ea" d="M24 8c6-4 13 0 12 7 7 2 7 12 0 14-3 5-9 5-12 2-3 3-9 3-12-2-7-2-7-12 0-14-1-7 6-11 12-7z"/><path fill="none" stroke="#b9ad8d" d="M24 9v12M24 21l-8 5M24 21l8 5"/><path fill="#7c5a2b" d="M12 28c4 5 8 6 12 5 4 1 8 0 12-5-1 7-6 11-12 11s-11-4-12-11z"/>',
  zucker: '<path fill="#e9ddbb" d="M8 34h32l-4 8H12z"/><path fill="#fffdf4" d="M15 34c1-12 5-26 9-28 4 2 8 16 9 28z"/><path fill="#5d86a5" d="M14 34c0-4 1-8 2-12h16c1 4 2 8 2 12z"/><path fill="none" d="M16 26h16"/>',
  tabak: '<path fill="#8c9a3a" d="M24 4c12 8 14 22 4 34h-8C10 26 12 12 24 4z"/><path fill="none" stroke="#54601d" d="M24 8v36M24 18l-7-5M24 18l7-5M24 27l-9-5M24 27l9-5M24 35l-7-4M24 35l7-4"/>',
  holzkohle: '<path fill="#3b3733" d="M5 36l4-10 10-4 6 7-3 11H9z"/><path fill="#4b4641" d="M22 40l3-11 9-5 9 8-3 9z"/><path fill="#2f2b28" d="M15 22l5-11 11-2 5 9-6 8-9 2z"/><path fill="none" stroke="#8b837a" d="M21 14l7-2M11 29l5-3M30 31l6-3"/>',
  eisen: '<path fill="#9aa4ac" d="M4 40l4-11h14l4 11zM24 40l4-11h12l4 11z"/><path fill="#bcc5cb" d="M14 27l4-11h14l4 11z"/><path fill="#dfe5e8" stroke="none" d="M19.500 17.500h11l.8 2.500h-12.800zM9.500 30.500h11l.8 2.500H8.700zM29.500 30.500h9l.8 2.500H28.700z"/>',
  planken: plank(12, 5) + plank(20, 9) + plank(28, 6) + plank(36, 8),
  tauwerk: '<circle cx="23" cy="25" r="18" fill="#cfa760"/><circle cx="23" cy="25" r="12.500" fill="#dcb873"/><circle cx="23" cy="25" r="7" fill="#7b5222"/><path fill="none" stroke="#7b5222" d="M23 7l4 6M35 12l-1 7M41 24l-6 4M37 36l-7-1M25 43l-4-6M12 39l1-7M5 28l6-4M8 14l7 1"/><path fill="none" stroke="#2a1608" stroke-width="6" d="M34 39c5 3 7 2 10 5"/><path fill="none" stroke="#cfa760" stroke-width="3.400" d="M34 39c5 3 7 2 10 5"/>',
  segeltuch: '<path fill="#f3e7c6" d="M9 9h30c-4 9-4 20 0 30H9c4-10 4-21 0-30z"/><path fill="none" stroke="#b8a377" d="M19 11c2 9 2 18 0 27M29 11c-2 9-2 18 0 27"/><path fill="#8a5a2e" d="M5 5h38v4.500H5zM5 38.500h38V43H5z"/>',
  tuch: '<path fill="#a8382c" d="M9 14h30v24H9z"/><ellipse cx="9" cy="26" rx="5" ry="12" fill="#c85a48"/><ellipse cx="9" cy="26" rx="2" ry="5" fill="#ecd2a6"/><path fill="#c24a3a" d="M30 14h9c4 0 5 6 5 12s0 14 0 18l-5-3-4 3-5-3z"/><path fill="none" stroke="#ecc27a" d="M17 15v22M23 15v22"/>',
  rumpfteile: '<path fill="none" stroke="#2a1608" stroke-width="8" d="M9 7c0 20 5 31 15 33 10-2 15-13 15-33"/><path fill="none" stroke="#b07a3c" stroke-width="5" d="M9 7c0 20 5 31 15 33 10-2 15-13 15-33"/><path fill="#8a5a2e" d="M21 36h6v9h-6z"/><path fill="#dcae66" d="M9.500 15h29v4.500h-29zM12.500 26h23v4.500h-23z"/>',
  kanone: '<path fill="#555c63" d="M4 15l28-3c7-1 10 3 10 7s-3 8-9 7L4 24z"/><path fill="#6f777e" d="M3 13h5v13H3zM21 12.500h4.500v13H21z"/><path fill="#8a5a2e" d="M14 26h26l3 11H11z"/><circle cx="19" cy="38" r="5.500" fill="#b07a3c"/><circle cx="36" cy="38" r="5.500" fill="#b07a3c"/>',
  werkzeug: '<path fill="#b07a3c" d="M21 17l5-1 2 28h-6z"/><path fill="#8d979f" d="M9 8h22c5 0 8 3 10 8-4-2-7-2-10 1H9z"/><path fill="#c3ccd2" stroke="none" d="M11 9.500h19v2H11z"/>',
  waffen: '<path fill="#cfd7dc" d="M8 4l27 28-4 4L5 9z"/><path fill="#cfd7dc" d="M40 4L13 32l4 4L43 9z"/><path fill="#d9a441" d="M27 38l10-10 3 3-10 10zM21 38L11 28l-3 3 10 10z"/><path fill="#6d4320" d="M34 37l3-3 7 7-3 3zM14 37l-3-3-7 7 3 3z"/>',
  kleidung: '<path fill="#35618a" d="M16 6l8 4 8-4 12 9-5 9-5-3v21H14V21l-5 3-5-9z"/><path fill="#f3e7c6" d="M19 8l5 3 5-3-5 15z"/><path fill="none" d="M24 23v19"/><g fill="#ecc25a" stroke-width=".8"><circle cx="20.500" cy="27" r="1.500"/><circle cx="20.500" cy="33" r="1.500"/><circle cx="27.500" cy="27" r="1.500"/><circle cx="27.500" cy="33" r="1.500"/></g>',
  rum: barrel('#9a5a2a', '#59616a') + '<circle cx="24" cy="24" r="4" fill="#e0b05a"/>',
  zigarren: '<path fill="#8a5a2e" d="M5 24h38v17H5z"/><path fill="#ecc27a" d="M9 29h30v7H9z"/><g fill="#6d4320"><path d="M8 13h6v13H8zM15 11h6v15h-6zM22 13h6v13h-6zM29 11h6v15h-6zM36 13h5v13h-5z"/></g><path fill="#d2442a" d="M8 18h33v3.500H8z"/><path fill="#8a5a2e" d="M5 24h38v4H5z"/>',
  proviant: sack('#d8bd86', '#eec98a') + '<path fill="none" stroke="#8a5a2e" d="M19 29h10M24 24v10"/>',
  rundkugel: ball(15, 33, 8.5) + ball(33, 33, 8.5) + ball(24, 18, 8.5),
  kettenkugel: ball(12, 15, 8) + ball(36, 34, 8) + '<g fill="none" stroke-width="2"><ellipse cx="20" cy="21" rx="3.400" ry="2.200" transform="rotate(40 20 21)"/><ellipse cx="24" cy="24.500" rx="3.400" ry="2.200" transform="rotate(40 24 24.500)"/><ellipse cx="28" cy="28" rx="3.400" ry="2.200" transform="rotate(40 28 28)"/></g>',
  kartaetsche: '<path fill="#c9a35a" d="M11 21h26v21H11z"/><path fill="none" d="M11 27h26M11 36h26"/>' + ball(17, 17, 5) + ball(31, 17, 5) + ball(24, 11, 5) + ball(24, 19, 5),
};
const CRATE = '<path fill="#c08a3e" d="M7 9h34v32H7z"/><path fill="none" d="M7 16h34M7 34h34M12 16l24 18"/>';

/** Bild einer Ware als SVG-Text. Unbekannte Ware ist eine Kiste. */
export const goodArt = item => `<svg viewBox="0 0 48 48" aria-hidden="true"><g stroke="#2a1608" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">${ART[item] ?? CRATE}</g></svg>`;
export const hasArt = item => Object.hasOwn(ART, item);
