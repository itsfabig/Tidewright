// =====================================================================
// SPIELER-SIMULATION: viele KI-Spieler in der echten Spielwelt, vorgespult.
//
// Läuft im selben Prozess wie der Server (startServer mit manual: true),
// ohne Netzwerk und ohne Browser. Segeln, Wirtschaft und Werkstätten laufen
// alle gleich schnell, so schnell der Rechner kann. ZEITRAFFER beschleunigt
// dagegen nur die Wirtschaft und verzerrt damit das Verhältnis zum Segeln.
//
//   npm run spieler                                24 Stunden, 20 Spieler
//   npm run spieler -- 48 --spieler 40
//   npm run spieler -- 12 --mix haendler=4,handwerker=6,pirat=2
//   npm run spieler -- 24 --dauer-online           alle spielen durch, ohne Pausen
//   npm run spieler -- 24 --startwert 7 --json lauf.json
//   npm run spieler -- 48 --ausbau nie             alle Werkstätten ohne Ausbau (oder: lohnt, alles)
//   npm run spieler -- 24 --fertig tief            jede Werkstatt ist ab dem Bau ausgebaut (breit: 6 Linien auf 3, tief: 3 auf 5)
//   npm run spieler -- 24 --gilde 6 --gildenziel markt    dazu 6 Spieler, die sich absprechen (scripts/ki/gilde.mjs)
//   npm run spieler -- 24 --gilde 5 --gildenziel rum      die Gilde kauft allen Inseln Rum und Zigarren weg
//   npm run spieler -- 24 --gilde 6 --gildengold 20000    die Gilde ist schon reich, je Mitglied so viel mehr Gold
//   npm run spieler -- 24 --gilde 6 --gildenziel ueberfall --flotte 2    jeder Räuber hat 2 Kriegskapitäne (0 bis 2)
//   npm run spieler -- 24 --dienststufe 5          alle Angestellten sind von Anfang an da und auf Stufe 5
//   npm run spieler -- 24 --ohne-mannschaft        Vergleich: niemand stellt jemanden ein
//   npm run spieler -- 24 --spieler 0              Vergleich: nur NPCs
//   npm run spieler -- 1 --tempo 20                genau 20-mal so schnell wie echt
//
// Spielstile und ihre Online-Zeiten: scripts/ki/spieler.mjs (STYLES).
// =====================================================================

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';
import { createMemoryAccounts } from '../server/accounts.mjs';
import { createPlayer, CONTROL, STYLES, DEFAULT_MIX } from './ki/spieler.mjs';
import { BUILDS } from './ki/werkstatt.mjs';
import { createGuild, GOALS } from './ki/gilde.mjs';
import { createMeter, printReport } from './ki/auswertung.mjs';

const NAMES = ['Anna', 'Bruno', 'Clara', 'Dirk', 'Erik', 'Frida', 'Greta', 'Hanno', 'Ida', 'Jonas', 'Kai', 'Lena', 'Mats', 'Nele', 'Ole', 'Pia', 'Rike', 'Sven', 'Tilda', 'Uwe'];

/** Zufall mit Startwert, damit sich ein Lauf wiederholen lässt */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Spielerzahl im Verhältnis der Mischung auf die Stile verteilen. Rückgabe: Liste von Stilen */
export function castStyles(count, mix = DEFAULT_MIX) {
  const sum = Object.values(mix).reduce((a, n) => a + n, 0), out = [];
  const used = Object.fromEntries(Object.keys(mix).map(k => [k, 0]));
  for (let i = 0; i < count; i++) {
    const next = Object.keys(mix).filter(k => mix[k] > 0).sort((a, b) => (used[a] + 0.5) / mix[a] - (used[b] + 0.5) / mix[b])[0];
    used[next]++; out.push(next);
  }
  return sum > 0 ? out : [];
}

/** Einen Lauf rechnen. Rückgabe: Messwerte (siehe ki/auswertung.mjs) */
export async function simulate({ hours = 24, players = 20, mix = DEFAULT_MIX, seed = 1, alwaysOn = false, upgrades = null, prebuilt = null, tempo = 0, onHour = null, guild = 0, goal = 'alles', guildGold = 0, fleet = 2, crewLevel = 0, noCrew = false } = {}) {
  // Die Gilde steht hinten, damit die anderen mit und ohne sie dieselben Spieler sind
  const styles = [...castStyles(players, mix), ...Array(guild).fill('gilde')], tokens = {};
  let server = null;
  const group = guild ? createGuild({ goal, random: rng(seed + 2000), ownerOf: ship => server.world.fleet.get(ship)?.owner ?? null }) : null;
  styles.forEach((style, i) => { tokens[`ki-${i + 1}`] = { id: `spieler-${i + 1}`, name: `${NAMES[i % NAMES.length]} ${i + 1}` }; });
  const accounts = createMemoryAccounts(tokens);
  server = await startServer({ manual: true, accounts, log: () => {}, world: { random: rng(seed + 1000) } });
  const foe = ship => (group?.has(ship) ? 'gilde' : /^p\d+-/.test(ship ?? '') || server.world.fleet.get(ship) ? 'spieler' : 'npc');
  const crew = styles.map((style, i) => createPlayer({
    server, captain: `spieler-${i + 1}`, token: `ki-${i + 1}`, name: tokens[`ki-${i + 1}`].name, style, random: rng(seed * 7919 + i), alwaysOn, upgrades, prebuilt, crewLevel, foe,
    crew: noCrew ? [] : i >= players && group.job(i - players).role === 'raeuber' ? Array(fleet).fill('krieger') : null,
    guild: i >= players ? { group, ...group.job(i - players), gold: guildGold, give: (captain, gold) => { accounts.players.get(captain).gold += gold; } } : null,
  }));
  const meter = createMeter({ server, accounts, crew });
  const t0 = performance.now(), steps = Math.round(hours * 3600 / CONTROL);
  for (let n = 0; n < steps; n++) {
    server.advance(CONTROL);
    const busy = crew.map(p => p.step()).filter(Boolean);
    await new Promise(setImmediate);                 // Server-Antworten (Einlaufen, Anmelden) zustellen
    if (busy.length) await Promise.all(busy);        // Hafenbesuche dauern keine Weltzeit
    if (n % (300 / CONTROL) === 0) meter.sample();
    if (onHour && n && n % (3600 / CONTROL) === 0) onHour(n * CONTROL / 3600, (performance.now() - t0) / 1000);
    const ahead = tempo ? n * CONTROL / tempo * 1000 - (performance.now() - t0) : 0;
    if (ahead > 5) await new Promise(ok => setTimeout(ok, ahead));
  }
  return { config: { hours, players, mix, seed, alwaysOn, upgrades, prebuilt, guild, goal: guild ? goal : null, guildGold, fleet, crewLevel, noCrew }, seconds: (performance.now() - t0) / 1000, ...meter.finish() };
}

/** Kommandozeile lesen. Rückgabe: { ...Optionen, json } oder { error } */
export function parseArgs(args) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i], num = () => Number(args[++i]);
    if (/^[\d.]+$/.test(a)) o.hours = Number(a);
    else if (a === '--spieler') o.players = num();
    else if (a === '--startwert') o.seed = num();
    else if (a === '--tempo') o.tempo = num();
    else if (a === '--dauer-online') o.alwaysOn = true;
    else if (a === '--ausbau') {
      o.upgrades = args[++i];
      if (!['nie', 'lohnt', 'alles'].includes(o.upgrades)) return { error: 'Bitte --ausbau nie, lohnt oder alles.' };
    } else if (a === '--fertig') {
      o.prebuilt = args[++i];
      if (!Object.hasOwn(BUILDS, o.prebuilt)) return { error: `Bitte --fertig ${Object.keys(BUILDS).join(' oder ')}.` };
    } else if (a === '--gilde') o.guild = num();
    else if (a === '--gildengold') o.guildGold = num();
    else if (a === '--ohne-mannschaft') o.noCrew = true;
    else if (a === '--flotte') {
      o.fleet = num();
      if (![0, 1, 2].includes(o.fleet)) return { error: 'Bitte --flotte 0, 1 oder 2.' };
    } else if (a === '--dienststufe') {
      o.crewLevel = num();
      if (![1, 2, 3, 4, 5].includes(o.crewLevel)) return { error: 'Bitte --dienststufe 1 bis 5.' };
    }
    else if (a === '--gildenziel') {
      o.goal = args[++i];
      if (!GOALS.includes(o.goal)) return { error: `Bitte --gildenziel ${GOALS.join(', ')}.` };
    } else if (a === '--json') o.json = args[++i];
    else if (a === '--mix') {
      o.mix = Object.fromEntries((args[++i] ?? '').split(',').map(p => p.split('=')).map(([k, n]) => [k, Number(n)]));
      const bad = Object.entries(o.mix).find(([k, n]) => !Object.hasOwn(STYLES, k) || STYLES[k].group || !(n >= 0));
      if (bad) return { error: `Unbekannte Mischung "${bad[0]}". Spielstile: ${Object.keys(STYLES).filter(k => !STYLES[k].group).join(', ')}, z. B. --mix haendler=4,pirat=2` };
    } else return { error: `Unbekannte Option ${a}` };
  }
  // Ohne eigene Spielerzahl zählt die Mischung
  if (o.mix && o.players == null) o.players = Object.values(o.mix).reduce((a, n) => a + n, 0);
  for (const k of ['hours', 'players', 'seed', 'tempo', 'guild', 'guildGold']) if (k in o && !(Number.isFinite(o[k]) && o[k] >= 0)) return { error: `Ungültige Zahl bei ${k}` };
  if ((o.players ?? 0) + (o.guild ?? 0) > 200) return { error: 'Höchstens 200 Spieler.' };
  return o;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { json, error, ...opts } = parseArgs(process.argv.slice(2));
  if (error) { console.error(error); process.exit(1); }
  const result = await simulate({
    ...opts,
    onHour: (h, s) => process.stderr.write(`\r${h} Stunden gerechnet, ${Math.round(h * 3600 / s)}-mal so schnell wie echt   `),
  });
  process.stderr.write('\n');
  if (json) writeFileSync(json, JSON.stringify(result));
  printReport(result);
}
