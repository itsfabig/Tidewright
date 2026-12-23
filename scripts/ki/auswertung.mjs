// =====================================================================
// AUSWERTUNG der Spieler-Simulation: misst alle 5 Minuten Weltzeit Preise,
// Lager, Goldmenge, Inselproduktion und Werkstätten und fasst am Ende
// zusammen, was jeder Spielstil und jede Werkstatt verdient hat.
// =====================================================================

import { GOODS, ISLANDS, WORKSHOP_TYPES } from '../../src/config/wirtschaft.js';
import { EMPIRE_SHIPS } from '../../src/config/reich.js';
import * as Eco from '../../src/world/economy.js';
import { unitPrice } from '../../src/port/rules.js';
import { ROLES } from '../../src/config/mannschaft.js';
import * as WS from '../../src/craft/workshop.js';
import { STYLES, EARLY, INVEST } from './spieler.mjs';
import { evaluate, prebuilt } from './werkstatt.mjs';

const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const sum = o => Object.values(o).reduce((a, n) => a + n, 0);

export function createMeter({ server, accounts, crew }) {
  const samples = [];
  const lines = {};              // Inselproduktion: wie oft steht sie und warum
  const jam = { n: 0, stuck: 0 };// NPC-Händler, die zwischen zwei Messungen kaum vorankommen
  let lastPos = new Map();
  const halts = {};              // Werkstätten: Messungen je Zustand
  const profiles = () => [...accounts.players.values()];
  const purse = captain => server.workshops.crewOf(captain)?.cash ?? 0;
  const cash = captain => (server.workshops.entries.get(captain)?.all.shops ?? []).reduce((a, s) => a + s.cash, 0) + purse(captain);

  function sample() {
    const eco = server.world.economy, ports = {};
    for (const id in eco.ports) {
      const p = eco.ports[id], price = {}, stock = {};
      for (const item in GOODS) {
        const m = Eco.marketRow(eco, id, item);
        price[item] = +(unitPrice(m.base, m.stock, m.target) / m.base).toFixed(3);
        stock[item] = +(m.stock / m.target).toFixed(3);
      }
      ports[id] = { pop: Math.round(p.pop), food: +p.foodSat.toFixed(2), lux: +p.luxSat.toFixed(2), mood: +p.mood.toFixed(2), shops: p.shops, price, stock };
      // Fehlen einer Insel Rohstoffe, liegt fast nichts davon im Lager
      for (const r of Eco.ISLAND_ECONOMY[id].produce) {
        const l = lines[`${id}:${r.item}`] ??= { n: 0, starved: 0, full: 0 };
        l.n++;
        if (Object.keys(r.needs ?? {}).some(i => p.stock[i] < 1)) l.starved++;
        else if (p.stock[r.item] >= Eco.capStock(eco, id, r.item) * 0.98) l.full++;
      }
    }
    const pos = new Map(server.world.state.ships.filter(s => s.kind === 'trader' && s.alive).map(s => [s.id, { x: s.x, y: s.y }]));
    for (const [id, a] of pos) { const b = lastPos.get(id); if (b) { jam.n++; if (Math.hypot(a.x - b.x, a.y - b.y) < 200) jam.stuck++; } }
    lastPos = pos;
    const shops = [...server.workshops.entries.values()].flatMap(e => e.all.shops);
    for (const s of shops) { const k = s.halt ?? 'läuft'; halts[k] = (halts[k] || 0) + 1; }
    samples.push({
      t: Math.round(server.world.state.time), ports,
      gold: profiles().reduce((a, p) => a + p.gold + cash(p.id), 0),
      online: crew.filter(p => p.mode !== 'offline').length, atSea: crew.filter(p => p.mode === 'see').length,
      ...(samples.length % 6 === 0 ? { recipes: rateRecipes() } : {}),
      shops: shops.length, running: shops.filter(s => !s.halt).length,
    });
  }

  /**
   * Was brächte jedes Rezept gerade am besten Standort (Gold pro Stunde Dauerbetrieb)?
   * auto: nur Verwalter und Markt vor Ort. plain/full: mit eigenen Fahrten, ohne Ausbau und mit drei fertigen Linien.
   */
  function rateRecipes() {
    const prices = Eco.priceBoard(server.world.economy), board = Object.fromEntries(Object.entries(prices).map(([p, x]) => [p, { prices: x }]));
    const out = {};
    for (const type of Object.keys(WORKSHOP_TYPES)) for (const item of WS.recipesOf(type)) {
      const best = (full, local) => Math.max(...Object.keys(ISLANDS).map(port => {
        const s = WS.createShop(0, port, type);
        return evaluate(full ? prebuilt(s, 'tief', board) : s, item, board, local).perHour;
      }));
      out[item] = [best(false, true), best(false, false), best(true, false)].map(x => (Number.isFinite(x) ? Math.round(x) : null));
    }
    return out;
  }

  function finish() {
    for (const p of crew) p.finish(accounts.players.get(p.stats.captain)?.gold);
    const eco = server.world.economy;
    // Ware, die noch in einer Werkstatt liegt, zum Marktpreis vor Ort
    const stockValue = s => [s.input, s.store].reduce((a, o) => a + Object.entries(o ?? {}).reduce((b, [i, n]) => b + Eco.quoteSell(eco, s.port, i, n), 0), 0);
    const players = crew.map(({ stats }) => {
      const p = accounts.players.get(stats.captain);
      const flow = Object.fromEntries(Object.entries(stats.flow).map(([k, n]) => [k, Math.round(n)]));
      if (!p) return { ...stats, flow, gold: 0, cash: 0, goods: 0, income: 0 };
      // Einzahlungen in die Werkstattkassen sind nicht ausgegeben: Entnahmen und Kassenstand zählen mit. Ohne Restware, siehe unten
      const income = Object.entries(flow).filter(([k]) => !INVEST.has(k)).reduce((a, [, n]) => a + n, 0) + (flow.kasse ?? 0) + cash(stats.captain);
      // Ware in den Werkstätten, dazu an Bord und in den Hafenlagern, vorsichtig bewertet
      const goods = Math.round((server.workshops.entries.get(stats.captain)?.all.shops ?? []).reduce((a, s) => a + stockValue(s), 0) + p.items.filter(i => Eco.isCargo(i.type)).reduce((a, i) => a + GOODS[i.type].base * 0.9 * i.quantity, 0));
      return { ...stats, flow, goods, gold: p.gold, cash: cash(stats.captain), ships: p.ships.map(s => s.type), income };
    });
    const shops = crew.flatMap(({ stats }) => {
      const live = new Map((server.workshops.entries.get(stats.captain)?.all.shops ?? []).map(s => [s.id, s]));
      return Object.entries(stats.shops).map(([id, l]) => {
        const s = live.get(Number(id));
        const rest = s ? stockValue(s) : 0;
        const hours = (server.world.state.time - l.since) / 3600;
        // Laufender Gewinn: alles, was Ware und Verwalter gebracht haben, ohne Bau und Ausbau
        const profit = l.sales + l.managerSell + rest - l.inputs - l.managerBuy - l.wages;
        return { ...l, owner: stats.name, style: stats.style, hours, profit, perHour: hours > 0 ? profit / hours : 0, invest: l.build + l.upgradeGold + l.upgradeGoods };
      });
    });
    return { samples, lines, halts, jam, players, shops, empire: server.world.empire?.stats ?? null };
  }
  return { sample, finish };
}

/** Kennzahlen eines Laufs für Bericht und Vergleich */
export function summarize(r) {
  const late = r.samples.slice(r.samples.length >> 1), ids = Object.keys(ISLANDS);
  const level = {}, stock = {}, empty = {};
  for (const item in GOODS) {
    level[item] = mean(late.flatMap(s => ids.map(p => s.ports[p].price[item])));
    stock[item] = mean(late.flatMap(s => ids.map(p => s.ports[p].stock[item])));
    empty[item] = mean(late.flatMap(s => ids.map(p => (s.ports[p].stock[item] < 0.1 ? 1 : 0))));
  }
  // Preisabstand zwischen den Inseln: davon leben Händler
  const spread = mean(late.flatMap(s => Object.keys(GOODS).filter(Eco.isCargo).map(i => {
    const x = ids.map(p => s.ports[p].price[i]);
    return Math.max(...x) - Math.min(...x);
  })));
  const styles = {};
  for (const style of Object.keys(STYLES)) {
    const list = r.players.filter(p => p.style === style);
    if (!list.length) continue;
    const hours = list.reduce((a, p) => a + p.online, 0) / 3600, flow = {};
    for (const p of list) for (const [k, n] of Object.entries(p.flow)) flow[k] = (flow[k] || 0) + n;
    const shops = r.shops.filter(s => s.style === style);
    styles[style] = {
      count: list.length, hours, perHour: hours ? list.reduce((a, p) => a + p.income + p.goods, 0) / hours : 0,
      gold: median(list.map(p => p.gold + p.cash + p.goods)), trips: list.reduce((a, p) => a + p.trips, 0),
      tripMinutes: list.reduce((a, p) => a + p.tripSeconds, 0) / 60 / Math.max(1, list.reduce((a, p) => a + p.trips, 0)),
      losses: list.reduce((a, p) => a + p.losses, 0), wins: list.reduce((a, p) => a + p.wins, 0), flow,
      shops: shops.length, shopPerHour: shops.length ? mean(shops.map(s => s.perHour)) : null,
    };
  }
  return {
    level, stock, empty, spread, styles,
    gold: { start: r.players.reduce((a, p) => a + 500 + (p.flow.startgeld ?? 0), 0), end: r.samples.at(-1).gold },
    pop: Object.fromEntries(ids.map(p => [p, r.samples.at(-1).ports[p].pop])),
    lux: Object.fromEntries(ids.map(p => [p, mean(late.map(s => s.ports[p].lux))])),
    mood: Object.fromEntries(ids.map(p => [p, mean(late.map(s => s.ports[p].mood))])),
    working: Object.fromEntries(ids.map(p => [p, mean(late.map(s => s.ports[p].shops))])),
    food: Object.fromEntries(ids.map(p => [p, mean(late.map(s => s.ports[p].food))])),
  };
}

// ------------------------------------------------------------ Ausgabe

const f = (n, d = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = n => `${f(n * 100)} %`;
const FLOWS = {
  verkauf: 'Verkauf', stadtauftrag: 'Bonus aus Stadt- und Reichsaufträgen', kopfgeld: 'Kopfgeld', tagesauftrag: 'Tagesaufträge (Gold)', tagesware: 'Tagesaufträge (Ware verkauft)', post: 'Postfahrten', einkauf: 'Einkauf',
  ausruestung: 'Mannschaft, Proviant, Munition', reparatur: 'Reparatur', werkstatt: 'Werkstattbau', ausbau: 'Ausbau', ausbaumaterial: 'Material für Ausbau',
  schiffe: 'Schiffskauf', versicherung: 'Versicherung (Saldo)', rum: 'Rum für die Mannschaft', geruecht: 'Gerüchte in der Taverne', blockade: 'Ware weggekauft (Gilde)', notration: 'Notrationen', handgeld: 'Angestellte eingestellt', mannschaft: 'Mannschaftskasse (Saldo)', kasse: 'Werkstattkassen (Saldo)',
};

/**
 * Wie geht es den Einzelspielern, und was hat die Gilde davon?
 * perHour: Verdienst je Stunde online, losses/toGuild: Verluste je Stunde online, stuck: Anteil festgelegen
 */
export function compareGroups(r) {
  const group = list => {
    const hours = list.reduce((a, p) => a + p.online, 0) / 3600 || 1, add = f => list.reduce((a, p) => a + f(p), 0);
    return {
      count: list.length, hours,
      perHour: add(p => p.income + p.goods) / hours, median: median(list.map(p => (p.online ? (p.income + p.goods) / p.online * 3600 : 0))),
      losses: add(p => p.losses) / hours, toGuild: add(p => p.lostTo.gilde ?? 0) / hours, lostGoods: add(p => p.lostGoods) / hours,
      stuck: add(p => p.stuckSeconds) / 3600 / hours, trips: add(p => p.trips) / hours,
      orders: add(p => p.flow.stadtauftrag ?? 0) / hours, blocked: add(p => p.blocked), blockGold: -add(p => p.flow.blockade ?? 0) / hours,
      ships: -add(p => (p.flow.schiffe ?? 0) + (p.flow.versicherung ?? 0)) / hours, captains: add(p => p.crewLost) / hours,
      wealth: add(p => p.gold + p.cash + p.goods),
    };
  };
  const solo = group(r.players.filter(p => !p.role)), guild = group(r.players.filter(p => p.role));
  return { solo, guild, share: guild.wealth / Math.max(1, guild.wealth + solo.wealth) };
}

export function printReport(r) {
  const z = summarize(r), c = r.config, out = console.log;
  out(`\n${c.players}${c.guild ? ` + ${c.guild}` : ''} KI-Spieler, ${f(c.hours, c.hours % 1 ? 1 : 0)} Stunden Weltzeit in ${f(r.seconds / 60, 1)} Minuten (${f(c.hours * 3600 / r.seconds)}-mal so schnell wie echt)`);
  if (r.players.length) {
    out('\nSpielstil                    Anzahl  Verdienst/Std. online  Vermögen Ende  Fahrten  Minuten/Fahrt  Verluste  Siege');
    for (const [k, s] of Object.entries(z.styles)) {
      out(`${STYLES[k].label.padEnd(28)} ${f(s.count).padStart(6)} ${f(s.perHour).padStart(22)} ${f(s.gold).padStart(14)} ${f(s.trips).padStart(8)} ${f(s.tripMinutes, 1).padStart(14)} ${f(s.losses).padStart(9)} ${f(s.wins).padStart(6)}`);
    }
    out(`\nGold im Umlauf: ${f(z.gold.start)} -> ${f(z.gold.end)}`);
    out('\nEinstieg                     Verdient nach ' + EARLY.map(m => `${m} Min.`.padStart(9)).join(' ') + '   (Median, online)');
    for (const k of Object.keys(z.styles)) {
      const list = r.players.filter(p => p.style === k);
      out(`${STYLES[k].label.padEnd(42)} ${EARLY.map(m => { const v = list.map(p => p.early[m]).filter(x => x != null); return (v.length ? f(median(v)) : '–').padStart(9); }).join(' ')}`);
    }
    const rebuilt = r.players.flatMap(p => p.rebuilt);
    if (rebuilt.length) out(`Nach Totalverlust bis zum nächsten gekauften Schiff: ${f(median(rebuilt))} Minuten online (Median, ${rebuilt.length}-mal)`);
    const flow = {};
    for (const p of r.players) for (const [k, n] of Object.entries(p.flow)) flow[k] = (flow[k] || 0) + n;
    for (const [k, label] of Object.entries(FLOWS)) if (flow[k]) out(`  ${label.padEnd(34)} ${f(flow[k]).padStart(12)}`);
  }
  if (c.guild) {
    const { solo, guild, share } = compareGroups(r);
    out(`\nGilde (${c.goal})             Einzelspieler        Gilde`);
    for (const [label, k, d, p] of [['Verdienst/Std. online', 'perHour', 0], ['Verluste/Std. online', 'losses', 2], ['  davon durch die Gilde', 'toGuild', 2], ['Kapitäne versenkt/Std.', 'captains', 2], ['Neue Schiffe, Gold/Std.', 'ships', 0], ['Festgelegen', 'stuck', 0, true], ['Fahrten/Std. online', 'trips', 1], ['Auftragsbonus/Std. online', 'orders', 0]]) {
      const v = n => (p ? pct(n) : f(n, d)).padStart(13);
      out(`${label.padEnd(27)} ${v(solo[k])} ${v(guild[k])}`);
    }
    out(`${c.guild} von ${c.players + c.guild} Spielern gehören ${pct(share)} des Vermögens`);
  }
  const staff = r.players.flatMap(p => p.crew);
  if (staff.length) {
    out('\nAngestellte              Anzahl  Stufe  Arbeit (Std.)  mit Schiff  Gewinn/Std. Arbeit nach Lohn');
    for (const [role, { name }] of Object.entries(ROLES)) {
      const list = staff.filter(e => e.role === role), hours = list.reduce((a, e) => a + e.hours, 0);
      if (!list.length) continue;
      const net = role === 'haendler' && hours ? f(list.reduce((a, e) => a + e.earned - e.wage * e.hours, 0) / hours) : '–';
      out(`${name.padEnd(24)} ${f(list.length).padStart(6)} ${f(mean(list.map(e => e.level)), 1).padStart(6)} ${f(hours).padStart(14)} ${f(list.filter(e => e.ship).length).padStart(11)} ${net.padStart(30)}`);
    }
    out(`Schiffe von Kapitänen verloren: ${f(r.players.reduce((a, p) => a + p.crewLost, 0))}`);
  }
  if (r.shops.length) {
    out('\nWerkstätten (Gewinn pro Stunde Weltzeit, ohne Bau und Ausbau)');
    out('Handwerk     Hafen        Spielstil                    Gewinn/h  Investiert     Stufen  hergestellt');
    for (const s of [...r.shops].sort((a, b) => b.perHour - a.perHour)) {
      out(`${WORKSHOP_TYPES[s.type].name.padEnd(12)} ${s.port.padEnd(12)} ${STYLES[s.style].label.padEnd(28)} ${f(s.perHour, 1).padStart(8)} ${f(s.invest).padStart(11)} ${f(s.levels).padStart(10)}  ${Object.entries(s.made).map(([i, n]) => `${f(n)} ${GOODS[i].name}`).join(', ') || '–'}`);
    }
    const all = sum(r.halts);
    out(`Zustand: ${Object.entries(r.halts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${WS.HALT[k] ?? 'läuft'} ${pct(n / all)}`).join(' · ')}`);
  }
  if (r.empire) {
    const e = r.empire, list = o => Object.entries(o).map(([t, n]) => `${f(n)} ${EMPIRE_SHIPS[t].name}`).join(', ') || 'nichts';
    out(`\nDas Reich: bestellt ${list(e.lost)} · gebaut ${list(e.built)} · Bauzeit ${f(median(e.minutes))} Minuten (Median)`);
    out(`Material: ${Object.entries(e.used).map(([i, n]) => `${f(n)} ${GOODS[i].name}${e.delivered[i] ? ` (${pct(e.delivered[i] / n)} von Spielern)` : ''}`).join(', ')}`);
  }
  out('\nWare         Preisniveau  Lager (Normalbestand = 100 %)  Hafen leer');
  for (const i in GOODS) out(`${GOODS[i].name.padEnd(12)} ${pct(z.level[i]).padStart(11)} ${pct(z.stock[i]).padStart(30)} ${pct(z.empty[i]).padStart(11)}`);
  out(`Preisabstand zwischen billigster und teuerster Insel: ${f(z.spread, 2)} Grundpreise`);
  out('\nInsel          Einwohner Start -> Ende   Nahrung  Luxus  Stimmung  laufende Werkstätten');
  for (const p in ISLANDS) out(`${p.padEnd(12)} ${`${f(ISLANDS[p].pop)} -> ${f(z.pop[p])}`.padStart(24)} ${pct(z.food[p]).padStart(9)} ${pct(z.lux[p]).padStart(6)} ${pct(z.mood[p]).padStart(9)} ${f(z.working[p], 1).padStart(21)}`);
  const dead = Object.entries(r.lines).filter(([, l]) => l.starved / l.n > 0.25).sort((a, b) => b[1].starved / b[1].n - a[1].starved / a[1].n);
  out(`\nInselproduktion ohne Rohstoff: ${dead.map(([k, l]) => `${k.split(':')[0]} ${GOODS[k.split(':')[1]].name} ${pct(l.starved / l.n)}`).join(', ') || 'keine Linie steht mehr als ein Viertel der Zeit'}`);
  const stuck = r.players.reduce((a, p) => a + p.stuckSeconds, 0), online = r.players.reduce((a, p) => a + p.online, 0);
  if (online) out(`Im Hafen festgelegen (kein Proviant, keine Mannschaft): ${pct(stuck / online)} der Online-Zeit`);
  if (r.jam.n) out(`NPC-Händler, die in 5 Minuten kaum vorankommen: ${pct(r.jam.stuck / r.jam.n)}`);
  const errors = {};
  for (const p of r.players) for (const [k, n] of Object.entries(p.errors)) errors[k] = (errors[k] || 0) + n;
  const top = Object.entries(errors).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (top.length) out(`\nAbgelehnte Aktionen: ${top.map(([k, n]) => `${n}x ${k}`).join(' | ')}`);
}
