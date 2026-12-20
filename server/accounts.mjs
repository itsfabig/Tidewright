// =====================================================================
// KONTEN: Anmeldung prüfen und Spielerdaten in Supabase lesen/schreiben.
//
// Der Browser meldet sich direkt bei Supabase an und schickt dem Server
// nur sein Zugangs-Token. Der Server fragt Supabase, wem das Token gehört,
// und arbeitet danach mit dem geheimen Schlüssel. Der Browser kann so nie
// selbst Gold oder Gegenstände schreiben.
//
// Ohne Supabase-Zugangsdaten gibt createAccounts() null zurück, und der
// Server läuft wie bisher im Gastmodus.
//
// Schnittstelle (auch für die Test-Variante createMemoryAccounts):
//   verify(token)                         -> { id, name } oder null
//   ensurePlayer(id, name)                -> Profil (legt beim ersten Mal an)
//   recordBattle(id, won, gold, details)  -> Profil nach dem Gefecht
// =====================================================================

/** Zugangsdaten aus der Umgebung lesen. Rückgabe: { server, browser } oder null */
export function supabaseConfigFromEnv(env = process.env) {
  // Nur https://<projekt>.supabase.co, ohne Pfad: ein mitkopiertes /rest/v1/ würde alle Anfragen ins Leere schicken
  const url = env.SUPABASE_URL?.trim().replace(/\/(rest|auth)\/v1\/?$/, '').replace(/\/+$/, '');
  const secret = (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  const publishable = (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY)?.trim();
  const missing = [];
  if (!url) missing.push('SUPABASE_URL');
  if (!secret) missing.push('SUPABASE_SECRET_KEY');
  if (!publishable) missing.push('SUPABASE_PUBLISHABLE_KEY');
  if (missing.length === 3) return { config: null, missing: [] };
  if (missing.length) return { config: null, missing };
  if (secret.startsWith('sb_publishable_')) return { config: null, missing: ['SUPABASE_SECRET_KEY (dort steht der öffentliche Schlüssel)'] };
  if (publishable.startsWith('sb_secret_')) return { config: null, missing: ['SUPABASE_PUBLISHABLE_KEY (dort steht der geheime Schlüssel!)'] };
  return { config: { url, secret, publishable }, missing: [] };
}

/** Name, den ein neues Konto bei der Registrierung angegeben hat */
const nameFromUser = user =>
  String(user.user_metadata?.display_name || user.email?.split('@')[0] || 'Kapitän').slice(0, 40);

export async function createAccounts({ url, secret }) {
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  async function rpc(fn, args) {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  }

  return {
    /** Kurzer Test beim Start: Schlüssel gültig, Migration eingespielt? Rückgabe: Fehlertext oder null */
    async check() {
      try {
        const { error } = await db.from('players').select('id', { head: true, count: 'exact' }).limit(1);
        if (!error) return null;
        const m = `${error.code || ''} ${error.message || ''}`;
        if (/fetch failed|ENOTFOUND|ECONNREFUSED|network/i.test(m)) return 'Supabase nicht erreichbar. Stimmt SUPABASE_URL, und hat der Rechner Internet?';
        if (/PGRST205|42P01|does not exist|schema cache/i.test(m)) return 'Die Tabellen fehlen. Spiel die Migration ein (docs/supabase.md, Schritt 3).';
        if (/api key|jwt|401|unauthorized/i.test(m)) return 'Der Schlüssel wird abgelehnt. Prüfe SUPABASE_SECRET_KEY in .env.';
        return m.trim() || 'unbekannter Fehler';
      } catch (err) {
        return `Supabase nicht erreichbar (${err.message}). Stimmt SUPABASE_URL?`;
      }
    },
    async verify(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 4096) return null;
      const { data, error } = await db.auth.getUser(token);
      if (error || !data?.user) return null;
      return { id: data.user.id, name: nameFromUser(data.user) };
    },
    ensurePlayer: (id, name) => rpc('ensure_player', { p_id: id, p_name: name }),
    recordBattle: (id, won, gold, details = {}) =>
      rpc('record_battle', { p_id: id, p_won: won, p_gold: gold, p_details: details }),
  };
}

/**
 * Konten im Arbeitsspeicher, für Tests und zum Ausprobieren ohne Supabase.
 * tokens: { token: { id, name } }
 */
export function createMemoryAccounts(tokens = {}) {
  const players = new Map();
  const profile = p => structuredClone(p);
  return {
    players,
    async verify(token) { return tokens[token] ?? null; },
    async ensurePlayer(id, name) {
      if (!players.has(id)) {
        players.set(id, {
          id, name, gold: 500, wins: 0, losses: 0, homePort: 'port_royal', activeShip: 's-' + id,
          ships: [{ id: 's-' + id, type: 'fregatte', typeName: 'Fregatte', name: 'Möwe', hull: 100, rig: 100, status: 'im_hafen', port: 'port_royal' }],
          items: [{ type: 'rundkugel', name: 'Rundkugel', quantity: 60, port: null, ship: 's-' + id }],
        });
      }
      return profile(players.get(id));
    },
    async recordBattle(id, won, gold) {
      const p = players.get(id);
      if (!p) return null;
      if (won) p.wins++; else p.losses++;
      p.gold += gold;
      return profile(p);
    },
  };
}
