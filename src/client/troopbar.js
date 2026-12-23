// =====================================================================
// TRUPPEN AUF SEE: Leiste mit dem, was sie gerade tun können (Entern, Landen,
// Abholen), und einem Knopf dafür (Taste T). Ob es geht, rechnet der Server aus
// (server/boarding.mjs, snapshot.troops), hier wird nur angezeigt.
// =====================================================================

const ODDS = { gut: 'Aussicht gut', offen: 'Ausgang offen', schlecht: 'Aussicht schlecht' };
const n1 = n => Math.round(n).toLocaleString('de-DE');
const leute = n => `${n} ${n === 1 ? 'Mann' : 'Leute'}`;

/** Anzeige zu snapshot.troops. Rückgabe: { title, text, odds, em, button, ready, progress, alarm } oder null */
export function troopHint(t, { enemyId = null, auto = false } = {}) {
  if (!t) return null;
  if (t.attacked) return { title: `${t.attacked.name} entert dein Schiff!`, text: t.n ? 'Deine Truppen und Matrosen halten dagegen.' : 'Deine Matrosen halten dagegen.', progress: t.attacked.p, alarm: true };
  if (t.fight) return { title: `Deine Leute stürmen die ${t.fight.name}`, text: 'Kampf an Deck, beide Schiffe liegen fest.', progress: t.fight.p };
  const a = t.action;
  if (!a || auto) return null;
  if (a.kind === 'abholen') return { title: 'Deine Leute warten am Strand', text: a.why ?? [a.men ? leute(a.men) : '', a.goods ? `${a.goods} Stück Beute` : ''].filter(Boolean).join(' und '), button: 'Abholen', ready: a.ready };
  const em = ODDS[a.odds], force = `Kraft ${n1(a.own)} gegen ${n1(a.enemy)}`;
  if (a.kind === 'landen') return { title: a.name, text: a.why ?? `${force}, dauert ${a.minutes} min`, odds: a.odds, em, button: 'Landen', ready: a.ready };
  // Vorbeifahrende Händler sind keine Einladung: erst der Gegner oder ein reifes Ziel
  if (!a.ready && a.target !== enemyId) return null;
  return { title: `${a.name} entern`, text: a.why ?? `${force}${a.need ? `. Hier brauchst du ${a.need}` : ''}`, odds: a.odds, em, button: 'Entern', ready: a.ready };
}

/** onOrder(): Befehl an den Server */
export function createTroopBar(stage, { onOrder }) {
  const el = tag => document.createElement(tag);
  const bar = el('div'), box = el('div'), head = el('b'), line = el('span'), em = el('em'), go = el('button'), track = el('i'), fill = el('u');
  bar.id = 'troopBar'; bar.hidden = true; go.type = 'button';
  track.append(fill); box.append(head, em, line); bar.append(box, go, track);
  stage.append(bar);
  let ready = false, shown = '';
  const order = () => { if (!bar.hidden && ready) onOrder(); };
  // Schon beim Antippen, wie die anderen Knöpfe auf See. Per Tastatur kommt nur der Klick (detail 0).
  go.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); order(); });
  go.addEventListener('click', e => { if (!e.detail) order(); });

  return {
    order,
    /** troops: snapshot.troops, null im Hafen */
    update(troops, view) {
      const h = troopHint(troops, view), touch = document.body.classList.contains('touch');
      bar.hidden = !h;
      ready = !!h?.ready;
      if (!h) return;
      const label = h.button ? `${h.button}${touch ? '' : ' (T)'}` : '', key = [h.title, h.text, h.em, label, ready, h.alarm].join('|');
      if (key !== shown) {
        shown = key;
        head.textContent = h.title; line.textContent = h.text; em.textContent = h.em ? `${h.em}. ` : '';
        box.className = h.odds ?? '';
        go.hidden = !label; go.disabled = !ready; go.textContent = label;
        track.hidden = h.progress == null;
        bar.classList.toggle('alarm', !!h.alarm);
      }
      if (h.progress != null) fill.style.width = `${Math.round(h.progress * 100)}%`;
    },
  };
}

/** Meldung zu einem Ereignis der Truppen: [Titel, Text, schlecht] oder null. goodsText(ware): Ware als Text */
export function troopBanner(e, goodsText) {
  const fell = e.fell ? `${e.fell} deiner Leute ${e.fell === 1 ? 'ist' : 'sind'} gefallen.` : 'Niemand ist gefallen.';
  const mine = e.by === 'player';
  if (e.type === 'boarding' && e.ship === 'player') return ['Enterhaken!', 'Feinde stürmen dein Schiff', true];
  if (e.type === 'boarding' && mine) return ['Entern!', 'Deine Leute springen hinüber'];
  if (e.type === 'captured' && mine) return ['Schiff erobert!', `${e.name} segelt jetzt in den nächsten Hafen. ${fell}`];
  if (e.type === 'repelled' && mine) return ['Abgeschlagen!', `${e.name} hält stand. ${fell}`, true];
  if (e.type === 'repelled' && e.ship === 'player') return ['Angriff abgeschlagen!', 'Dein Schiff ist noch deins'];
  if (e.ship !== 'player') return null;
  if (e.type === 'landing') return ['An Land!', `${leute(e.men)} ${e.men === 1 ? 'stürmt' : 'stürmen'} den Strand. Bleib in der Nähe, dann geht es schneller und weniger fallen.`];
  if (e.type === 'pickup') return ['Wieder an Bord', [e.men ? leute(e.men) : '', e.gold ? `${e.gold} Gold` : '', goodsText(e.items)].filter(Boolean).join(', ')];
  return null;
}
