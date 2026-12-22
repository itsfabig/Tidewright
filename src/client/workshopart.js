// =====================================================================
// BILDER DER WERKSTÄTTEN: eine gezeichnete Szene je Handwerk (SVG).
//
// Alles entsteht im Code, es gibt keine Bilddateien. Teile mit der Klasse
// "mv" bewegen sich nur, solange die Werkstatt arbeitet (Klasse "running"
// am Rahmen, siehe werkstatt.css).
// =====================================================================

const W = 640, H = 220;
export const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');

/** Raum: Bretterwand, Balken, Fenster mit Meer, Dielenboden */
export function room({ wall, wall2, floor, light, windowX = 64 }) {
  return `
  <rect width="${W}" height="${H}" fill="${wall}"/>
  ${times(16, i => `<rect x="${i * 40}" width="40" height="160" fill="${i % 3 ? wall : wall2}"/><path d="M${i * 40} 0V160" stroke="#000" stroke-opacity=".35"/>`)}
  <g transform="translate(${windowX} 38)">
    <rect x="-7" y="-7" width="104" height="76" rx="3" fill="#2a170a"/>
    <rect width="90" height="62" fill="#a9d3df"/>
    <path d="M0 40H90V62H0Z" fill="#2f7f93"/><path d="M0 40q11-4 22 0t22 0 22 0 24 0" stroke="#d8f0ee" fill="none" stroke-width="1.5"/>
    <path d="M56 38h22l-4 6H60zM66 14v24M66 15q12 8 0 20zM65 18q-9 7 0 16z" fill="#f3e6c5" stroke="#4a2c12" stroke-width="1.2"/>
    <path d="M45 0V62M0 31H90" stroke="#2a170a" stroke-width="4"/>
  </g>
  <rect width="${W}" height="16" fill="#2d190b"/><rect y="14" width="${W}" height="3" fill="#000" opacity=".4"/>
  <rect y="158" width="${W}" height="62" fill="${floor}"/>
  ${times(4, i => `<path d="M0 ${160 + i * 16}H${W}" stroke="#000" stroke-opacity=".3"/>`)}
  <ellipse cx="350" cy="110" rx="300" ry="120" fill="url(#glow)" opacity="${light}"/>`;
}

export const barrel = (x, y, s = 1, body = '#8a5a2e') => `<g transform="translate(${x} ${y}) scale(${s})">
  <path d="M-17-44Q-24-22-17 0H17Q24-22 17-44Z" fill="${body}" stroke="#2c1707" stroke-width="2"/>
  <path d="M-8-44Q-12-22-8 0M8-44Q12-22 8 0" stroke="#2c1707" stroke-opacity=".5" fill="none"/>
  <path d="M-20-33H20M-20-11H20" stroke="#4b4a48" stroke-width="4"/><ellipse cy="-44" rx="17" ry="4" fill="#b07c45" stroke="#2c1707" stroke-width="1.5"/></g>`;

const saegewerk = `${room({ wall: '#8a6238', wall2: '#7c562f', floor: '#6a4522', light: 0.5 })}
  <g transform="translate(566 96)"><g class="mv spin slow">
    <circle r="54" fill="none" stroke="#3b210e" stroke-width="9"/><circle r="38" fill="none" stroke="#5a3618" stroke-width="4"/>
    ${times(8, i => `<g transform="rotate(${i * 45})"><path d="M0 0V-54" stroke="#4a2b12" stroke-width="6"/><rect x="-12" y="-66" width="24" height="15" fill="#6d4420" stroke="#2c1707"/></g>`)}
    <circle r="9" fill="#2a2a2a"/></g></g>
  <path d="M500 158q35-10 70 0t70 0V172H500Z" fill="#3b8aa0" opacity=".9"/>
  ${times(6, i => `<rect x="${20 + (i % 2) * 6}" y="${184 - i * 9}" width="150" height="8" rx="1" fill="${i % 2 ? '#d9ab6a' : '#c99a58'}" stroke="#6b4218"/>`)}
  <path d="M200 176H500M220 176V200M480 176V200" stroke="#3a210d" stroke-width="9"/>
  <g class="mv feed"><rect x="232" y="140" width="220" height="32" rx="15" fill="#75491f" stroke="#35200d" stroke-width="2"/>
    <path d="M250 149H440M246 160H436" stroke="#4b2c10" stroke-width="2"/><ellipse cx="450" cy="156" rx="9" ry="15" fill="#e0b877" stroke="#5a3718" stroke-width="2"/><ellipse cx="450" cy="156" rx="4" ry="8" fill="none" stroke="#a87a40"/></g>
  <path d="M318 34V176M378 34V176" stroke="#432710" stroke-width="12"/><path d="M308 40H388" stroke="#432710" stroke-width="12"/>
  <g class="mv saw"><path d="M322 74H374M322 170H374" stroke="#5f3c1a" stroke-width="8"/>
    ${times(4, i => `<path d="M${330 + i * 12} 76V168" stroke="#d4dbdf" stroke-width="4"/><path d="M${333 + i * 12} 78V166" stroke="#7b868c" stroke-width="1.5" stroke-dasharray="3 3"/>`)}</g>
  ${times(9, i => `<circle class="mv dust" style="animation-delay:-${i * 0.23}s" cx="${330 + i * 5}" cy="172" r="2.2" fill="#f0cf8e"/>`)}
  <path d="M310 206q40-20 84 0Z" fill="#e2b973"/>`;

const schmiede = `${room({ wall: '#4a3a31', wall2: '#413229', floor: '#392b22', light: 0.9, windowX: 40 })}
  <path d="M400 158V92Q400 60 430 56L446 0H540L556 56Q586 60 586 92V158Z" fill="#6b4a3c" stroke="#24140c" stroke-width="3"/>
  ${times(7, r => times(5, c => `<rect x="${402 + c * 35 + (r % 2) * 12}" y="${66 + r * 13}" width="30" height="10" fill="#7d5443" opacity=".7"/>`))}
  <path d="M432 150V112Q432 84 492 84T552 112V150Z" fill="#180b06"/>
  <g class="mv fire"><path d="M446 150Q440 120 462 112Q458 128 472 126Q470 98 494 92Q490 116 508 118Q522 112 520 102Q544 124 536 150Z" fill="#ff8a1e"/>
    <path d="M462 150Q460 134 474 130Q478 138 486 134Q486 116 498 112Q498 130 512 132Q524 136 520 150Z" fill="#ffd45a"/></g>
  <path d="M430 150H556V158H430Z" fill="#2d2d2d"/>
  <g class="mv bellow"><path d="M596 134L636 112V162Z" fill="#7a4220" stroke="#24140c" stroke-width="2"/></g>
  <path d="M262 172H338V160H322V146H338Q352 144 360 130H252Q256 146 280 146V160H262Z" fill="#59616a" stroke="#1b1e22" stroke-width="2"/>
  <path d="M252 130H360" stroke="#a9b4bd" stroke-width="3"/><path d="M256 172H344V204H256Z" fill="#5d3b1d" stroke="#24140c" stroke-width="2"/>
  <rect class="mv hot" x="276" y="122" width="64" height="8" rx="2" fill="#ff7a26"/>
  <g class="mv hammer" style="transform-origin:392px 150px"><path d="M392 150L318 92" stroke="#8a5a2e" stroke-width="7" stroke-linecap="round"/><rect x="298" y="76" width="22" height="38" rx="3" transform="rotate(-40 309 95)" fill="#3c434a" stroke="#14171a" stroke-width="2"/></g>
  ${times(8, i => `<circle class="mv spark" style="--dx:${(i - 3.5) * 14}px;animation-delay:${(i % 3) * 0.04}s" cx="308" cy="122" r="2.4" fill="#ffd45a"/>`)}
  <g transform="translate(120 172)"><path d="M-70-14L58-22Q66-22 66-14V-4Q66 4 58 4L-70 8Q-84 8-84-3T-70-14Z" fill="#33383c" stroke="#111" stroke-width="2"/><path d="M-40-16V8M10-19V5M50-22V4" stroke="#50585e" stroke-width="4"/><circle cx="-88" cy="-3" r="5" fill="#33383c"/><path d="M-52 10H36L44 28H-60Z" fill="#6a411d" stroke="#24140c" stroke-width="2"/><circle cx="-36" cy="28" r="10" fill="#4b2c12"/><circle cx="22" cy="28" r="10" fill="#4b2c12"/></g>
  ${[[214, 204], [228, 204], [242, 204], [221, 192], [235, 192], [228, 180]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="#23272a" stroke="#0c0d0e"/><circle cx="${x - 2}" cy="${y - 2}" r="2" fill="#6d767c"/>`).join('')}`;

const roll = (x, y, c) => `<rect x="${x}" y="${y}" width="66" height="17" rx="8" fill="${c}" stroke="#3b2412"/><circle cx="${x + 60}" cy="${y + 8.5}" r="6" fill="#fff" opacity=".35"/>`;
const weberei = `${room({ wall: '#a98a62', wall2: '#9c7d56', floor: '#7d5a37', light: 0.6 })}
  <path d="M486 60H630M486 100H630M486 140H630M490 44V158M626 44V158" stroke="#4a2c12" stroke-width="7"/>
  ${[['#b23a2e', 0, 0], ['#e6d8b4', 1, 0], ['#2f6d8f', 0, 1], ['#c9932f', 1, 1], ['#5f7f3a', 0, 2], ['#e6d8b4', 1, 2]].map(([c, x, y]) => roll(492 + x * 68, 40 + y * 40, c)).join('')}
  <path d="M212 34V200M450 34V200M204 40H458M204 178H458" stroke="#4f2f14" stroke-width="12"/>
  <path d="M220 62H442" stroke="#7a4e25" stroke-width="12"/>
  ${times(28, i => `<path d="M${228 + i * 7.7} 66V150" stroke="#f3ead2" stroke-width="1.6"/>`)}
  <g class="mv shaft"><path d="M224 92H440" stroke="#6b4119" stroke-width="6"/>${times(28, i => `<path d="M${231 + i * 7.7} 92V116" stroke="#8d6b43" stroke-width="1"/>`)}<path d="M224 116H440" stroke="#6b4119" stroke-width="5"/></g>
  <path d="M226 142H442V176H226Z" fill="#b23a2e" stroke="#5d1a13"/>${times(5, i => `<path d="M226 ${147 + i * 7}H442" stroke="#e6b85c" stroke-width="1.6" stroke-dasharray="6 5"/>`)}
  <g class="mv shuttle"><path d="M232 134Q248 126 264 134Q248 142 232 134Z" fill="#8a5a2e" stroke="#2c1707" stroke-width="1.5"/><rect x="241" y="131" width="14" height="6" rx="3" fill="#e6b85c"/></g>
  <path d="M190 200H474" stroke="#5b3818" stroke-width="7"/>
  <g transform="translate(116 176)"><path d="M-44-22H44L36 26H-36Z" fill="#a8793f" stroke="#4a2c12" stroke-width="2"/><path d="M-41-8H41M-39 6H39M-30-22L-26 26M0-22V26M30-22L26 26" stroke="#6f4a20"/>
    ${[[-28, -26, 14], [-8, -34, 17], [16, -30, 16], [33, -24, 11], [2, -22, 14]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fffaf0" stroke="#d9cdb2"/>`).join('')}</g>`;

const brennerei = `${room({ wall: '#6d4a33', wall2: '#61402b', floor: '#4d3322', light: 0.75, windowX: 32 })}
  <rect x="232" y="150" width="150" height="54" fill="#6f4f40" stroke="#24140c" stroke-width="3"/>
  <path d="M276 204V178Q276 162 307 162T338 178V204Z" fill="#1a0c06"/>
  <g class="mv fire"><path d="M288 204Q284 184 300 178Q300 188 308 186Q310 176 316 172Q318 186 328 190Q332 198 328 204Z" fill="#ff8a1e"/><path d="M298 204Q298 192 308 190Q318 196 318 204Z" fill="#ffd45a"/></g>
  <path d="M240 150Q224 98 270 84H344Q390 98 374 150Z" fill="#c8703a" stroke="#5a2a10" stroke-width="3"/>
  <path d="M256 140Q244 108 274 94" stroke="#f5b27c" stroke-width="7" fill="none" stroke-linecap="round" opacity=".8"/>
  <path d="M284 84Q270 58 307 46Q344 58 330 84Z" fill="#d57c42" stroke="#5a2a10" stroke-width="3"/>
  <path d="M307 48Q318 22 366 34L448 78" stroke="#5a2a10" stroke-width="15" fill="none"/><path d="M307 48Q318 22 366 34L448 78" stroke="#d57c42" stroke-width="10" fill="none"/>
  ${times(9, i => `<circle cx="${246 + i * 15.2}" cy="${146}" r="2" fill="#5a2a10"/>`)}
  <path d="M414 78H494L486 192H422Z" fill="#87582c" stroke="#2c1707" stroke-width="3"/><path d="M416 100H492M421 168H488" stroke="#4b4a48" stroke-width="5"/>
  <ellipse cx="454" cy="79" rx="40" ry="8" fill="#5ea3b5" stroke="#2c1707" stroke-width="2"/>
  <path d="M484 170H506V178" stroke="#d57c42" stroke-width="6" fill="none"/>
  <circle class="mv drip" cx="506" cy="182" r="3" fill="#e79b3c"/>
  ${barrel(508, 214, 0.62, '#a06a35')}
  ${barrel(572, 206, 1.15)}${barrel(616, 210, 1.1, '#7a4d26')}${barrel(594, 158, 1)}
  ${times(4, i => `<circle class="mv steam" style="animation-delay:-${i * 0.9}s" cx="${440 + i * 9}" cy="70" r="9" fill="#fff" opacity=".3"/>`)}
  ${[[96, 204], [140, 206], [186, 203]].map(([x, y], i) => `<path d="M${x - 24} ${y}Q${x - 30} ${y - 34} ${x - 8} ${y - 48}H${x + 8}Q${x + 30} ${y - 34} ${x + 24} ${y}Z" fill="${i % 2 ? '#d3b98a' : '#c4a873'}" stroke="#5c4320" stroke-width="2"/><path d="M${x - 9} ${y - 46}H${x + 9}" stroke="#7a3b1a" stroke-width="4"/>`).join('')}
  <path d="M112 160q14-10 28 0" fill="#fff8ea"/>`;

const leaf = (x, y, s, c) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 0Q-17 20-11 48Q-6 62 0 70Q6 62 11 48Q17 20 0 0Z" fill="${c}" stroke="#4a3410" stroke-width="1.5"/><path d="M0 0V66M0 20L-9 28M0 20L9 28M0 36L-9 44M0 36L9 44" stroke="#4a3410" stroke-opacity=".6" fill="none"/></g>`;
const cigar = (x, y) => `<rect x="${x}" y="${y}" width="58" height="9" rx="4.5" fill="#7b4a22" stroke="#3a200c"/><rect x="${x + 38}" y="${y}" width="8" height="9" fill="#d8a93c"/>`;
const tabakstube = `${room({ wall: '#7b5735', wall2: '#6f4d2d', floor: '#573a20', light: 0.8 })}
  <path d="M180 34H640" stroke="#c9a467" stroke-width="3"/>
  <g class="mv sway">${times(15, i => leaf(196 + i * 30, 35, 0.8 + (i % 3) * 0.09, ['#a9752f', '#8f6a2a', '#b98a3c'][i % 3]))}</g>
  <path d="M190 150H520V166H190Z" fill="#8f5c2c" stroke="#331c0a" stroke-width="2"/><path d="M206 166V212M504 166V212" stroke="#4e2f14" stroke-width="13"/>
  ${times(3, i => cigar(214 + (i % 2) * 5, 140 - i * 10))}
  <path d="M300 148Q330 134 372 146Q344 154 300 148Z" fill="#b98a3c" stroke="#4a3410" stroke-width="1.5"/>
  <g class="mv rolling">${cigar(306, 134)}</g>
  <path d="M400 150V124H478V150Z" fill="#b5713a" stroke="#4b2610" stroke-width="2"/><path d="M400 124L408 100H486L478 124Z" fill="#c98549" stroke="#4b2610" stroke-width="2"/>
  <path d="M424 104H468L464 120H418Z" fill="#efdca8"/><path d="M434 112H456" stroke="#8c2f1c" stroke-width="4"/>
  ${times(6, i => `<circle cx="${409 + i * 12}" cy="126" r="5" fill="#6a3e1b" stroke="#2f1a09"/>`)}
  <g transform="translate(572 210)"><path d="M-40 0V-92H40V0M-46-92H46" stroke="#4e2f14" stroke-width="10" fill="none"/><path d="M0-88V-52" stroke="#8d949a" stroke-width="9" stroke-dasharray="3 2"/><g class="mv press"><rect x="-32" y="-54" width="64" height="11" fill="#6b4119" stroke="#2c1707"/></g><rect x="-30" y="-38" width="60" height="34" fill="#9b6a35" stroke="#2c1707" stroke-width="2"/><path d="M-26-114H26" stroke="#3a210d" stroke-width="7"/><path d="M0-114V-92" stroke="#8d949a" stroke-width="7"/></g>
  <g transform="translate(108 206)"><rect x="-52" y="-44" width="104" height="44" fill="#8a5a2e" stroke="#2c1707" stroke-width="2"/><path d="M-52-24H52" stroke="#2c1707"/>${times(5, i => leaf(-38 + i * 19, -74, 0.55, i % 2 ? '#8f6a2a' : '#a9752f'))}</g>
  <path class="mv smoke" d="M250 118q-8-12 0-22t0-24" stroke="#fff" stroke-opacity=".35" stroke-width="4" fill="none" stroke-linecap="round"/>`;

/** Alte Werkstatt ohne Handwerk, leerer Platz: leerer Raum mit Werkbank */
const leer = `${room({ wall: '#7c5a38', wall2: '#70502f', floor: '#5c3d21', light: 0.45 })}
  <path d="M230 138H470V152H230Z" fill="#94602f" stroke="#331c0a" stroke-width="2"/><path d="M248 152V206M452 152V206" stroke="#4e2f14" stroke-width="13"/>
  <path d="M290 134L350 126" stroke="#8a5a2e" stroke-width="6"/><rect x="344" y="114" width="18" height="24" rx="2" fill="#59616a"/>${barrel(550, 208, 1.1)}`;

const SCENES = { saegewerk, schmiede, weberei, brennerei, tabakstube };

/** Szene als Element. type: Schlüssel aus WORKSHOP_TYPES oder null */
export const sceneOf = (type, running = false) => frameScene(SCENES[type] ?? leer, running);

/** Gezeichnete Szene in den Rahmen setzen (auch für die Taverne) */
export function frameScene(art, running = false) {
  const box = document.createElement('div');
  box.className = `ws-scene${running ? ' running' : ''}`;
  // Fester Text aus dieser Datei, keine Eingaben von Spielern
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><radialGradient id="glow"><stop stop-color="#ffd58a" stop-opacity=".55"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient></defs>${art}</svg>`;
  return box;
}
