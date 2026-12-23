// =====================================================================
// ENTDECKUNGEN: Wracks auf See und Schätze auf den kleinen Inseln.
//
// Ein Wrack liegt eine Weile an einer zufälligen Stelle, gern an Riffen und
// kleinen Inseln. Wer daneben die Segel streicht, birgt nach einigen Sekunden
// Ware. Sie schwimmt als Kiste neben dem Schiff und wird wie jede andere
// eingesammelt (world.mjs), was nicht in den Laderaum passt, treibt weiter.
// Manchmal liegt eine Schatzkarte dabei. Den Schatz sieht nur, wer die Karte
// hat. Er behält sie über Häfen und Verbindungsabbrüche hinweg, bis er den
// Schatz hebt oder sein Schiff verliert. Sie liegt im Speicher des Servers
// und ist nach einem Neustart weg, wie die Post.
//
// Verborgene Orte (MAP.hidden) kennt ein Kapitän erst, wenn er selbst dort
// war. Vorher schickt der Server nichts davon. Was er kennt, steht in
// voyage.places und wird mit seinen Werkstätten gespeichert (src/pve/places.js).
//
// Zahlen: src/config/entdeckungen.js. Bergen können nur Spieler.
// =====================================================================

import { isBlocked, dangerAt, coveById, safeZoneAt } from '../src/world/map.js';
import { GOODS } from '../src/world/economy.js';
import { SALVAGE_WORK as WORK, WRECK, TREASURE, PLACES } from '../src/config/entdeckungen.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Ware im Wert von etwa `value` Gold zum Grundpreis, auf zwei Sorten verteilt */
export function lootOf(goods, value, random) {
  const first = Math.floor(random() * goods.length), second = (first + 1 + Math.floor(random() * (goods.length - 1))) % goods.length;
  const items = {};
  for (const i of [first, second]) items[goods[i]] = Math.max(1, Math.round(value * (0.4 + 0.2 * random()) / GOODS[goods[i]].base));
  return items;
}

/**
 * ctx: { state, map, random(), addCrate(x, y, items, life) } wie bei createNpcs (npc.mjs).
 * clock(): Uhrzeit in ms für die Pausen der verborgenen Orte. onPlace(Kapitän, Ort, { at, next }): entdeckt oder besucht
 */
export function createDiscoveries(ctx, { clock = () => ctx.state.time * 1000, onPlace = () => {} } = {}) {
  const { map, random, state } = ctx;
  const between = ([a, b]) => a + random() * (b - a);
  const slots = WRECK.slots.map(outer => ({ outer, wreck: null, at: 0 }));
  const treasures = new Map();         // Kapitän -> { id, islet, x, y, progress }
  const works = new Map(), lamps = new Map();       // Kapitän -> { id, p } Arbeit an einem verborgenen Ort, Kapitän -> bis dahin brennt sein Leuchtfeuer
  const ghost = { ship: null, at: between(PLACES.geist.away) / 2 };
  let serial = 0;

  const isOuter = p => !!dangerAt(map, p);

  /** Platz für ein Wrack: meist an einem Riff oder einer kleinen Insel, sonst irgendwo auf See */
  function place(outer) {
    const near = [...map.reefs, ...map.islets].filter(o => isOuter(o) === outer), edge = map.margin + 200;
    for (let i = 0; i < 200; i++) {
      const o = random() < 0.7 ? near[Math.floor(random() * near.length)] : null, a = random() * Math.PI * 2, r = o ? o.reach + 90 + random() * 130 : 0;
      const p = o ? { x: o.x + Math.sin(a) * r, y: o.y - Math.cos(a) * r }
        : { x: edge + random() * (map.w - 2 * edge), y: edge + random() * (map.h - 2 * edge) };
      if (p.x < edge || p.y < edge || p.x > map.w - edge || p.y > map.h - edge) continue;
      if (isOuter(p) !== outer || isBlocked(map, p.x, p.y, 75) || safeZoneAt(map, p.x, p.y)) continue;
      if (slots.some(s => s.wreck && dist(s.wreck, p) < 1000)) continue;
      if (state.ships.some(s => s.kind === 'player' && dist(s, p) < 1200)) continue;       // nichts taucht vor der Nase auf
      return { x: Math.round(p.x), y: Math.round(p.y) };
    }
    return null;
  }

  /** Das Geisterschiff kommt und geht, nie vor den Augen eines Spielers */
  function haunt() {
    if (state.time < ghost.at) return;
    const seen = p => state.ships.some(s => s.kind === 'player' && dist(s, p) < PLACES.geist.find * 1.5);
    ghost.at = state.time + 10;
    if (ghost.ship) {
      if (seen(ghost.ship)) return;
      ghost.ship = null; ghost.at = state.time + between(PLACES.geist.away);
      return;
    }
    const cape = map.land.find(l => l.id === map.hidden.find(h => h.id === 'geist').land);
    const a = random() * Math.PI * 2, r = cape.reach + 200 + random() * 350, x = Math.round(cape.x + Math.sin(a) * r), y = Math.round(cape.y - Math.cos(a) * r), edge = map.margin + 200;
    if (x < edge || y < edge || x > map.w - edge || y > map.h - edge || isBlocked(map, x, y, 100) || seen({ x, y })) return;
    ghost.ship = { id: `g${++serial}`, x, y, rot: +(random() * 6.28).toFixed(2) };
    ghost.at = state.time + between(PLACES.geist.life);
  }

  /** Verborgene Orte: entdecken und dort arbeiten. c: { key, ship, places } */
  function explore(c, dt, events) {
    const s = c.ship;
    if (!s.alive) return;
    for (const { id, name, landing } of map.hidden) {
      const P = PLACES[id], at = id === 'geist' ? ghost.ship : landing;
      if (!at || dist(s, at) > P.find) continue;
      let rec = c.places[id];
      if (!rec) {
        rec = c.places[id] = { at: clock(), next: 0 };
        onPlace(c.key, id, rec);
        events.push({ type: 'found', ship: s.id, place: id, name, x: s.x, y: s.y });
      }
      if (rec.next > clock() || !working(s, at)) continue;
      let w = works.get(c.key);
      if (w?.id !== id) works.set(c.key, w = { id, p: 0 });
      if ((w.p += dt / P.seconds) < 1) continue;
      works.delete(c.key);
      const first = !rec.next;
      if (id === 'leuchtturm') {
        lamps.set(c.key, state.time + P.lampMinutes * 60);
        const islet = first && !treasures.has(c.key) ? giveMap(c.key).islet : undefined;
        events.push({ type: 'lamp', ship: s.id, x: s.x, y: s.y, minutes: P.lampMinutes, islet });
      } else finish(s, id, lootOf(P.goods, first && P.first ? P.first : P.value, random), events);
      if (id === 'geist') { ghost.ship = null; ghost.at = state.time + between(P.away); continue; }
      c.places[id] = { ...rec, next: clock() + P.again * 3600000 };
      onPlace(c.key, id, c.places[id]);
    }
  }

  /** Kann dieses Schiff hier gerade arbeiten? */
  const working = (s, site) => s.alive && dist(s, site) < WORK.radius && Math.abs(s.speed) < WORK.speed && state.time - s.lastHitAt > WORK.underFire;

  function finish(s, kind, items, events, extra) {
    ctx.addCrate(s.x, s.y, items, WRECK.life[0]);
    events.push({ type: 'salvaged', ship: s.id, kind, x: s.x, y: s.y, items, ...extra });
  }

  /**
   * Einmal je Takt. crews: [{ key, ship, places }] der Spieler auf See (key: Kapitän, places: entdeckte Orte).
   * Neue Ereignisse landen in `events`.
   */
  function update(dt, crews, events) {
    for (const slot of slots) {
      const w = slot.wreck;
      if (!w) {
        if (state.time < slot.at) continue;
        const p = place(slot.outer);
        if (p) slot.wreck = { id: `w${++serial}`, kind: 'wrack', ...p, rot: +(random() * 6.28).toFixed(2), until: state.time + between(WRECK.life), progress: 0, by: null };
        else slot.at = state.time + 30;
        continue;
      }
      // Wer zuerst arbeitet, birgt. Hört er auf, bleibt der Fortschritt für den Nächsten.
      const at = crews.filter(c => working(c.ship, w)), c = at.find(o => o.key === w.by) ?? at[0];
      w.by = c?.key ?? null;
      if (c && (w.progress += dt / WRECK.seconds) >= 1) {
        let islet = null;
        if (!treasures.has(c.key) && random() < WRECK.mapChance) islet = giveMap(c.key).islet;
        finish(c.ship, 'wrack', lootOf(WRECK.goods, slot.outer ? WRECK.outerValue : WRECK.value, random), events, islet ? { islet } : {});
      } else if (c || state.time < w.until) continue;
      slot.wreck = null;
      slot.at = state.time + between(WRECK.respawn);
    }
    for (const { key, ship } of crews) {
      const t = treasures.get(key);
      if (!t || !working(ship, t) || (t.progress += dt / TREASURE.seconds) < 1) continue;
      treasures.delete(key);
      finish(ship, 'schatz', lootOf(TREASURE.goods, TREASURE.value, random), events, { islet: t.islet });
    }
    haunt();
    for (const c of crews) explore(c, dt, events);
  }

  /** Schatzkarte geben (zu einer bestimmten oder zufälligen Insel) */
  function giveMap(key, id = null) {
    const isl = id ? coveById(id) : map.coves[Math.floor(random() * map.coves.length)];
    const t = { id: `s${++serial}`, islet: isl.id, x: isl.landing.x, y: isl.landing.y, progress: 0 };
    treasures.set(key, t);
    return t;
  }

  const view = w => ({ id: w.id, kind: w.kind, x: w.x, y: w.y, rot: w.rot, p: +w.progress.toFixed(2) });

  const viewGhost = p => ({ ...ghost.ship, kind: 'geist', p });
  /** Entdeckter Ort. wait: Minuten, bis dort wieder etwas zu holen ist */
  const viewPlace = ({ id, landing: l }, p, wait) => ({ id, kind: id, islet: id, x: l.x, y: l.y, p, wait });

  return {
    slots, treasures, update, giveMap, ghost,
    /** Schiff verloren oder Gast weg: Die Karte ist es auch */
    forget(key) { treasures.delete(key); works.delete(key); lamps.delete(key); },
    /** Was ein Spieler sieht: Wracks in Sichtweite (mit Leuchtfeuer alle), seinen eigenen Schatz und Orte, die er entdeckt hat */
    seenFrom(p, key, places = {}) {
      const lit = lamps.get(key) > state.time, w = works.get(key);
      const list = slots.filter(s => s.wreck && (lit || dist(s.wreck, p) < WORK.sight)).map(s => view(s.wreck));
      for (const h of map.hidden) {
        const rec = places[h.id], done = w?.id === h.id ? +w.p.toFixed(2) : 0;
        if (!rec) continue;
        if (h.id !== 'geist') list.push(viewPlace(h, done, Math.ceil(Math.max(0, rec.next - clock()) / 60000)));
        else if (ghost.ship && dist(ghost.ship, p) < PLACES.geist.find) list.push(viewGhost(done));
        else list.push({ id: 'geist', kind: 'geist', away: true, x: h.landing.x, y: h.landing.y, p: 0 });
      }
      const t = treasures.get(key);
      if (t) list.push({ id: t.id, kind: 'schatz', islet: t.islet, x: t.x, y: t.y, p: +t.progress.toFixed(2) });
      return list;
    },
    /** Alle Wracks und verborgenen Orte für den Beobachter */
    all: () => [...slots.filter(s => s.wreck).map(s => view(s.wreck)), ...map.hidden.filter(h => h.id !== 'geist').map(h => viewPlace(h, 0, 0)), ...(ghost.ship ? [viewGhost(0)] : [])],
  };
}
