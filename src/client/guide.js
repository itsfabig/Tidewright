// =====================================================================
// ERSTE SCHRITTE: kurze Einführung für neue Kapitäne in der offenen Welt.
//
// Zeigt immer nur den nächsten Schritt, im Hafen über den Reitern und auf
// See unter der Statuszeile. Ein Schritt ist erledigt, sobald der Spieler
// es wirklich getan hat. Der Stand liegt im Browser (localStorage), wer
// alles kennt, blendet die Einführung aus.
// =====================================================================

const KEY = 'tidewright-einfuehrung';

export const STEPS = [
  { id: 'job', port: 'Öffne „Aufträge“ und nimm eine Postfahrt an. Oder kauf am Markt Ware, die woanders mehr bringt.', sea: 'Segle zurück in den gelben Ring und nimm im Hafen unter „Aufträge“ eine Postfahrt an.' },
  { id: 'sail', port: 'Drück unten auf „Auslaufen“.', sea: '' },
  { id: 'open', port: 'Lauf aus und verlass den weißen Kreis vor dem Hafen.', sea: 'Setz mit W volle Segel und steuere mit A und D. Direkt gegen den Wind geht es nicht voran.',
    touch: 'Setz mit ▲ volle Segel und steuere mit dem Ruder. Direkt gegen den Wind geht es nicht voran.' },
  { id: 'dock', port: 'Lauf aus und segle zu einer anderen Insel.', sea: 'Segle zu einer anderen Insel, dort in den gelben Ring vor der Stadt. Die Karte zeigt dein Postziel als grünen Kreis.' },
  { id: 'fight', port: 'Besiege draußen einen Gegner. Fang mit einer Piratenschaluppe an (Stufe I), schwere Fregatten lauern in der Kartenmitte. Ist dein Schiff heil und genug Munition an Bord?',
    sea: 'Besiege einen Gegner: Zeig ihm die Breitseite und feuere mit der Leertaste. Eine Piratenschaluppe ist am leichtesten. B lädt doppelt, V dreht eng, X hilft bei der Flucht.',
    touch: 'Besiege einen Gegner: Zeig ihm die Breitseite und drück den Feuerknopf dieser Seite. Eine Piratenschaluppe ist am leichtesten. „Doppel“ trifft härter, „Sprint“ hilft bei der Flucht.' },
];

/** Reine Fortschrittslogik (ohne DOM, getestet): Ein späterer Schritt hakt die früheren mit ab */
export function advance(step, doneId) {
  const i = STEPS.findIndex(s => s.id === doneId);
  return i < 0 ? step : Math.max(step, i + 1);
}

export function createGuide(stage) {
  let step = 0;
  try { step = Math.max(0, Math.min(STEPS.length, Number(localStorage.getItem(KEY)) || 0)); } catch { /* privater Modus */ }
  const box = document.createElement('div');
  box.id = 'guide';
  box.hidden = true;
  stage.append(box);
  let shown = '';

  const save = () => { try { localStorage.setItem(KEY, String(step)); } catch { /* dann eben nicht */ } };
  function done(id) {
    const next = advance(step, id);
    if (next !== step) { step = next; save(); }
  }
  const label = () => `Erste Schritte ${step + 1} von ${STEPS.length}`;

  return {
    /** Hinweis im Hafenfenster */
    portTip() {
      const s = STEPS[step];
      if (!s) return null;
      const tip = document.createElement('div');
      tip.className = 'port-tip';
      const text = document.createElement('p'), b = document.createElement('b');
      b.textContent = label();
      text.append(b, ' ', s.port);
      const skip = document.createElement('button');
      skip.type = 'button'; skip.textContent = 'Ausblenden';
      skip.onclick = () => { step = STEPS.length; save(); tip.remove(); };
      tip.append(text, skip);
      return tip;
    },
    onPort(msg) {
      if (msg.mail?.current || msg.profile?.items.some(i => i.ship && ['nahrung', 'rohstoff', 'bauteil', 'handelsware'].includes(i.category))) done('job');
    },
    onSailed() { if (step >= 1) done('sail'); },
    onDocked(msg, from) { if (msg.outcome === 'angelegt' && from && msg.port !== from) done('dock'); },
    onEvents(events) { if (events.some(e => e.type === 'victory' && e.ship === 'player')) done('fight'); },
    update(state, atSea) {
      const me = atSea ? state.ships.find(s => s.id === 'player') : null;
      if (me && !me.ghost && step === 2 && !me.protected && Math.abs(me.speed) > 3) done('open');
      const s = me && !me.ghost && me.alive ? STEPS[step] : null;
      const text = s ? (document.body.classList.contains('touch') && s.touch) || s.sea : '';
      const full = text ? `${label()}: ${text}` : '';
      if (full === shown) return;
      shown = full; box.textContent = full; box.hidden = !full;
    },
  };
}
