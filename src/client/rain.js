// =====================================================================
// REGEN als Striche über dem Bild (Canvas 2D), für beide Renderer.
// =====================================================================

/**
 * storm: 0..1, slant: Neigung nach rechts (-1..1, Wind quer zum Bild), time: Sekunden
 * density: 0..1 je nach Grafikstufe
 */
export function drawRain(ctx, W, H, { storm, slant = 0, time, density = 1 }) {
  const k = Math.min(1, Math.max(0, (storm - 0.2) / 0.7));
  if (k <= 0) return;
  const n = Math.round((30 + 190 * k) * density * Math.min(1.4, W * H / 700000 + 0.4));
  const len = 16 + 26 * k, dx = slant * len * (0.5 + 0.5 * k);
  ctx.strokeStyle = `rgba(205,222,230,${(0.14 + 0.2 * k).toFixed(3)})`; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    // Jeder Tropfen fällt für sich, Ort und Tempo folgen allein aus seiner Nummer
    const a = Math.abs(Math.sin(i * 127.1) * 43758.5453) % 1, b = Math.abs(Math.sin(i * 311.7) * 24634.6345) % 1;
    const fall = (b + time * (1.3 + a * 0.9)) % 1, y = fall * (H + len) - len;
    const x = ((a * 1.4 - 0.2) * W + dx / len * y + 2 * W) % W;
    ctx.moveTo(x, y); ctx.lineTo(x + dx, y + len);
  }
  ctx.stroke();
}
