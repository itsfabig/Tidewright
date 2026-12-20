// =====================================================================
// KONTO im Browser: Anmelden, Registrieren und Abmelden über Supabase,
// dazu die Anzeige von Profil, Schiff und Inventar im Start-Overlay.
//
// Der Browser spricht nur für die Anmeldung direkt mit Supabase. Danach
// schickt er sein Zugangs-Token an den Spielserver, und der Server liest
// und schreibt die Spielerdaten. Ohne Supabase (Server ohne .env) bleibt
// nur der Gastmodus, und Supabase wird gar nicht erst geladen.
// =====================================================================

const fmt = n => Number(n).toLocaleString('de-DE');
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k != null));
  return e;
};

/** Deutsche Meldungen für die häufigsten Supabase-Fehler */
function explain(error) {
  const m = String(error?.message || error || '');
  if (/invalid login credentials/i.test(m)) return 'E-Mail oder Passwort stimmt nicht.';
  if (/email not confirmed/i.test(m)) return 'Bitte bestätige zuerst den Link in der E-Mail, die wir dir geschickt haben.';
  if (/already registered|already exists/i.test(m)) return 'Für diese E-Mail gibt es schon ein Konto. Melde dich an.';
  if (/password should be at least/i.test(m)) return 'Das Passwort ist zu kurz (mindestens 6 Zeichen).';
  if (/rate limit|too many/i.test(m)) return 'Zu viele Versuche. Warte kurz und probiere es noch einmal.';
  if (/valid email|invalid.*email/i.test(m)) return 'Das sieht nicht nach einer gültigen E-Mail-Adresse aus.';
  if (/failed to fetch|network/i.test(m)) return 'Supabase ist gerade nicht erreichbar. Du kannst als Gast spielen.';
  return m || 'Unbekannter Fehler.';
}

/**
 * root: Element im Overlay, in das das Konto-Feld gezeichnet wird.
 * onToken(token|null): wird gerufen, wenn sich die Anmeldung ändert.
 */
export async function createAccount(root, { onToken, onChange = () => {} }) {
  let supabase = null, session = null, profile = null, serverError = '';
  let mode = 'login', busy = false, message = '';
  const draft = { email: '', password: '', name: '' };   // Eingaben überleben das Neuzeichnen

  // Öffentliche Einstellungen vom Spielserver: Gibt es überhaupt Konten?
  let auth = null;
  try {
    const res = await fetch('config.json', { cache: 'no-store' });
    if (res.ok) auth = (await res.json()).auth;
  } catch { /* alter Server oder statischer Webserver: Gastmodus */ }

  if (auth?.url && auth?.key) {
    try {
      const { createClient } = await import('@supabase/supabase-js');
      supabase = createClient(auth.url, auth.key);
      ({ data: { session } } = await supabase.auth.getSession());
      supabase.auth.onAuthStateChange((event, s) => {
        const had = session?.access_token;
        session = s;
        if (event === 'SIGNED_OUT') { profile = null; onToken(null); }
        else if (event === 'SIGNED_IN' && s && s.access_token !== had) onToken(s.access_token);
        render();
      });
    } catch (err) {
      console.warn('Supabase konnte nicht geladen werden, weiter als Gast:', err);
      supabase = null;
      message = 'Die Anmeldung konnte nicht geladen werden. Du spielst als Gast.';
    }
  }

  async function submit(form) {
    if (busy) return;
    const data = new FormData(form);
    const email = String(data.get('email') || '').trim();
    const password = String(data.get('password') || '');
    busy = true; message = ''; render();
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const name = String(data.get('name') || '').trim();
        if (name.length < 2) throw new Error('Wähle einen Kapitänsnamen mit mindestens 2 Zeichen.');
        const { data: res, error } = await supabase.auth.signUp({
          email, password,
          options: { data: { display_name: name }, emailRedirectTo: location.href.split(/[?#]/)[0] },
        });
        if (error) throw error;
        if (!res.session) {
          mode = 'login';
          message = 'Fast geschafft: Wir haben dir eine E-Mail geschickt. Klick auf den Link darin, danach bist du angemeldet.';
        }
      }
    } catch (err) {
      message = explain(err);
    } finally {
      busy = false; render();
    }
  }

  async function logout() {
    busy = true; render();
    await supabase.auth.signOut().catch(() => {});
    profile = null; busy = false; message = ''; draft.password = '';
    onToken(null); render();
  }

  function profileView() {
    if (!profile) return el('div', { className: 'acc-profile' },
      serverError ? null : el('p', { className: 'acc-note' }, 'Lade dein Profil …'),
      el('button', { type: 'button', className: 'acc-link', disabled: busy, onclick: logout }, 'Abmelden'));
    const ship = profile.ships.find(s => s.id === profile.activeShip) || profile.ships[0];
    const items = profile.items.map(i => el('li', {}, `${fmt(i.quantity)} × ${i.name}`, el('small', {}, i.ship ? ' an Bord' : ' im Hafen')));
    return el('div', { className: 'acc-profile' },
      el('div', { className: 'acc-head' },
        el('b', {}, `Kapitän ${profile.name}`),
        el('span', { className: 'acc-gold' }, `${fmt(profile.gold)} Gold`)),
      el('div', { className: 'acc-stats' }, `${fmt(profile.wins)} Siege · ${fmt(profile.losses)} Niederlagen`),
      ship && el('div', { className: 'acc-ship' }, `Dein Schiff: ${ship.typeName} ${ship.name} · Rumpf ${ship.hull} · Takelage ${ship.rig}`),
      items.length ? el('details', { className: 'acc-items' }, el('summary', {}, 'Inventar'), el('ul', {}, ...items)) : null,
      el('button', { type: 'button', className: 'acc-link', disabled: busy, onclick: logout }, 'Abmelden'));
  }

  function formView() {
    const register = mode === 'register';
    const field = (name, label, type, auto) => el('label', {}, label,
      el('input', { name, type, required: true, autocomplete: auto, value: draft[name], oninput: e => { draft[name] = e.target.value; }, ...(type === 'password' ? { minLength: 6 } : {}), ...(name === 'name' ? { maxLength: 20, minLength: 2 } : {}) }));
    const form = el('form', { className: 'acc-form', onsubmit: e => { e.preventDefault(); submit(form); } },
      el('div', { className: 'acc-tabs', role: 'tablist' },
        el('button', { type: 'button', role: 'tab', ariaSelected: String(!register), className: register ? '' : 'on', onclick: () => { mode = 'login'; message = ''; render(); } }, 'Anmelden'),
        el('button', { type: 'button', role: 'tab', ariaSelected: String(register), className: register ? 'on' : '', onclick: () => { mode = 'register'; message = ''; render(); } }, 'Registrieren')),
      register ? field('name', 'Kapitänsname', 'text', 'nickname') : null,
      field('email', 'E-Mail', 'email', 'email'),
      field('password', 'Passwort', 'password', register ? 'new-password' : 'current-password'),
      el('button', { type: 'submit', className: 'acc-submit', disabled: busy }, busy ? 'Einen Moment …' : register ? 'Konto anlegen' : 'Anmelden'));
    return form;
  }

  function render() {
    root.replaceChildren();
    if (!supabase) {
      root.append(el('p', { className: 'acc-note' }, message || 'Gastmodus: Dieser Server hat keine Datenbank, Fortschritt wird nicht gespeichert.'));
    } else if (session) {
      root.append(profileView());
    } else {
      root.append(formView(), el('p', { className: 'acc-note' }, 'Ohne Konto spielst du als Gast, dann wird nichts gespeichert.'));
    }
    if (message && supabase) root.append(el('p', { className: 'acc-msg', role: 'status' }, message));
    if (serverError) root.append(el('p', { className: 'acc-msg', role: 'status' }, serverError));
    onChange({ loggedIn: !!session, profile, available: !!supabase });
  }

  render();

  return {
    /** Aktuelles Token, damit es nach jedem (Neu-)Verbinden an den Server geht */
    get token() { return session?.access_token ?? null; },
    get profile() { return profile; },
    /** Antwort des Servers auf { type: 'auth' } bzw. nach einem Gefecht */
    setProfile(p, error) {
      profile = p; serverError = error || '';
      render();
    },
  };
}
