// =====================================================================
// WIEDERVERBINDEN: Was sieht der Spieler, wenn die Leitung weg war?
//
// Der Server kennt eine neue Verbindung nicht und legt sie als Gast in
// den Hafen. Der Browser muss dann das Hafenfenster öffnen, sonst steht
// der Spieler ohne Knöpfe da. Angemeldete warten damit auf ihr Profil,
// sonst käme kurz der Hafen eines Gastes.
//
// Reine Ablauflogik ohne DOM (getestet).
// =====================================================================

/**
 * resume(before, profile): wird nach jedem Abbruch genau einmal gerufen.
 *   before: Stand beim Abbruch (von lost), profile: Konto-Profil oder null (Gast).
 */
export function createReconnect(resume) {
  let before = null, waiting = false;
  const finish = profile => { const b = before; before = null; waiting = false; resume(b, profile); };
  return {
    /** Verbindung weg. Weitere Fehlversuche ändern den gemerkten Stand nicht. */
    lost(now) { before ??= now; waiting = false; },
    /** Neue Verbindung steht. signedIn: Das Konto wird gerade wieder angemeldet. */
    welcome(signedIn) {
      if (!before) return;
      if (signedIn) waiting = true;
      else finish(null);
    },
    /** Antwort auf die Anmeldung. Rückgabe: true, wenn damit das Wiederverbinden fertig ist. */
    profile(profile) {
      if (!waiting) return false;
      finish(profile ?? null);
      return true;
    },
  };
}

/** Meldung im Hafenfenster nach einem Abbruch. port: Name des Hafens, in dem man jetzt liegt */
export function reconnectText({ sea, account }, profile, port) {
  if (!profile) return `Die Verbindung war kurz weg. ${account ? 'Die Anmeldung hat nicht geklappt, du spielst als Gast' : 'Als Gast fängst du neu an'}, dein Schiff liegt in ${port}.`;
  const ship = profile.ships?.find(s => s.id === profile.activeShip);
  if (sea && ship && ship.status !== 'im_hafen') return `Die Verbindung war kurz weg. Dein Schiff ist noch auf See und kehrt nach ${port} zurück, wenn es ein laufendes Gefecht übersteht.`;
  return sea ? `Die Verbindung war kurz weg. Dein Schiff liegt wieder in ${port}.` : 'Die Verbindung war kurz weg, jetzt ist alles wieder da.';
}
