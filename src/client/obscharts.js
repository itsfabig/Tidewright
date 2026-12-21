// =====================================================================
// Kleine SVG-Diagramme für den Beobachter-Modus: Verlaufskurve mit
// Zeitachse und Fadenkreuz beim Überfahren, und Mini-Kurven für Tabellen.
// Kein Framework, nur Text-SVG. Eine Kurve pro Diagramm (Lager und Preis
// stehen in zwei Diagrammen untereinander, nicht mit zwei y-Achsen).
// =====================================================================

const fmt = n => Number(n).toLocaleString('de-DE', { maximumFractionDigits: 0 });
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Mini-Kurve (ohne Achsen) für eine Tabellenzeile */
export function sparkline(values, { w = 78, h = 20, color = '#338ced' } = {}) {
  if (values.length < 2) return '<svg class="spark" width="78" height="20" aria-hidden="true"></svg>';
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1) * (w - 4) + 2).toFixed(1)},${(h - 3 - (v - lo) / span * (h - 6)).toFixed(1)}`);
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

/** Runde Achsenschritte (1, 2, 5, 10, 20, 50 ...) */
function niceTicks(lo, hi, n = 4) {
  const raw = (hi - lo) / n || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(f => f * p).find(s => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

/**
 * Verlaufskurve. points: [{ t (ms), v }]. ref: waagrechte Bezugslinie
 * (z. B. Normalbestand). Rückgabe: HTML. Danach attachHover(element).
 */
export function lineChart({ title, points, color, ref = null, refLabel = '', unit = '', w = 340, h = 150 }) {
  if (points.length < 2) {
    return `<figure class="chart empty"><figcaption>${esc(title)}</figcaption><p class="muted small">Noch zu wenig Messpunkte. Alle 15 Sekunden kommt einer dazu.</p></figure>`;
  }
  const L = 40, R = 10, T = 10, B = 22;
  const t0 = points[0].t, t1 = points.at(-1).t;
  const vals = points.map(p => p.v).concat(ref != null ? [ref] : []);
  let lo = Math.min(0, ...vals), hi = Math.max(...vals);
  if (hi === lo) hi = lo + 1;
  hi += (hi - lo) * 0.08;
  const X = t => L + (t - t0) / (t1 - t0 || 1) * (w - L - R);
  const Y = v => T + (1 - (v - lo) / (hi - lo)) * (h - T - B);
  const grid = niceTicks(lo, hi).map(v => `<line class="grid" x1="${L}" x2="${w - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="tick" x="${L - 5}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`).join('');
  // Zeitachse: Minuten vor jetzt
  const mins = (t1 - t0) / 60000;
  const tStep = [1, 2, 5, 10, 15, 30, 60].find(s => mins / s <= 4) ?? 60;
  let xt = '';
  for (let m = 0; m <= mins + 1e-9; m += tStep) {
    const x = X(t1 - m * 60000);
    xt += `<text class="tick" x="${x.toFixed(1)}" y="${h - 6}" text-anchor="${m === 0 ? 'end' : 'middle'}">${m === 0 ? 'jetzt' : `−${m} min`}</text>`;
  }
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
  const refLine = ref != null
    ? `<line class="ref" x1="${L}" x2="${w - R}" y1="${Y(ref).toFixed(1)}" y2="${Y(ref).toFixed(1)}"/><text class="tick ref" x="${w - R}" y="${(Y(ref) - 4).toFixed(1)}" text-anchor="end">${esc(refLabel)} ${fmt(ref)}</text>`
    : '';
  const last = points.at(-1);
  const data = esc(JSON.stringify({ L, R, w, h, T, B, t0, t1, lo, hi, unit, pts: points.map(p => [p.t, p.v]) }));
  return `<figure class="chart" data-chart="${data}">
    <figcaption>${esc(title)} <b>${fmt(last.v)} ${esc(unit)}</b></figcaption>
    <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}: zuletzt ${fmt(last.v)} ${esc(unit)}">
      ${grid}<line class="axis" x1="${L}" x2="${w - R}" y1="${h - B}" y2="${h - B}"/>${refLine}${xt}
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(last.t).toFixed(1)}" cy="${Y(last.v).toFixed(1)}" r="4" fill="${color}" stroke="#08262e" stroke-width="2"/>
      <g class="hover" visibility="hidden"><line class="cross" y1="${T}" y2="${h - B}"/><circle r="4.5" fill="${color}" stroke="#08262e" stroke-width="2"/></g>
    </svg>
    <div class="tip" hidden></div>
  </figure>`;
}

/** Fadenkreuz und Tooltip beim Überfahren eines lineChart */
export function attachHover(fig) {
  if (!fig.dataset.chart) return;
  const d = JSON.parse(fig.dataset.chart);
  const svg = fig.querySelector('svg'), g = fig.querySelector('.hover'), tip = fig.querySelector('.tip');
  const cross = g.querySelector('line'), dot = g.querySelector('circle');
  const X = t => d.L + (t - d.t0) / (d.t1 - d.t0 || 1) * (d.w - d.L - d.R);
  const Y = v => d.T + (1 - (v - d.lo) / (d.hi - d.lo)) * (d.h - d.T - d.B);
  svg.addEventListener('pointermove', e => {
    const r = svg.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * d.w;
    let best = d.pts[0];
    for (const p of d.pts) if (Math.abs(X(p[0]) - x) < Math.abs(X(best[0]) - x)) best = p;
    const px = X(best[0]), py = Y(best[1]);
    cross.setAttribute('x1', px); cross.setAttribute('x2', px);
    dot.setAttribute('cx', px); dot.setAttribute('cy', py);
    g.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.textContent = `${new Date(best[0]).toLocaleTimeString('de-DE')}: ${fmt(best[1])} ${d.unit}`;
    const left = px / d.w * r.width;
    tip.style.left = `${Math.min(r.width - 120, Math.max(0, left - 60))}px`;
  });
  svg.addEventListener('pointerleave', () => { g.setAttribute('visibility', 'hidden'); tip.hidden = true; });
}
