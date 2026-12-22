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
// Zahlen: src/config/entdeckungen.js. Bergen können nur Spieler.
// =====================================================================

import { isBlocked, isletById, safeZoneAt } from '../src/world/map.js';
import { GOODS } from '../src/world/economy.js';
import { SALVAGE_WORK as WORK, WRECK, TREASURE } from '../src/config/entdeckungen.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Ware im Wert von etwa `value` Gold zum Grundpreis, auf zwei Sorten verteilt */
export function lootOf(goods, value, random) {
  const first = Math.floor(random() * goods.length), second = (first + 1 + Math.floor(random() * (goods.length - 1))) % goods.length;
  const items = {};
  for (const i of [first, second]) items[goods[i]] = Math.max(1, Math.round(value * (0.4 + 0.2 * random()) / GOODS[goods[i]].base));
  return items;
}

/** ctx: { state, map, random(), addCrate(x, y, items, life) } wie bei createNpcs (npc.mjs) */
export function createDiscoveries(ctx) {
  const { map, random, state } = ctx;
  const between = ([a, b]) => a + random() * (b - a);
  const slots = WRECK.slots.map(outer => ({ outer, wreck: null, at: 0 }));
  const treasures = new Map();         // Kapitän -> { id, islet, x, y, progress }
  let serial = 0;

  const isOuter = p => dist(p, map.outerWaters) > map.outerWaters.r;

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

  /** Kann dieses Schiff hier gerade arbeiten? */
  const working = (s, site) => s.alive && dist(s, site) < WORK.radius && Math.abs(s.speed) < WORK.speed && state.time - s.lastHitAt > WORK.underFire;

  function finish(s, kind, items, events, extra) {
    ctx.addCrate(s.x, s.y, items, WRECK.life[0]);
    events.push({ type: 'salvaged', ship: s.id, kind, x: s.x, y: s.y, items, ...extra });
  }

  /**
   * Einmal je Takt. crews: [{ key, ship }] der Spieler auf See (key: Kapitän).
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
  }

  /** Schatzkarte geben (zu einer bestimmten oder zufälligen Insel) */
  function giveMap(key, id = null) {
    const isl = id ? isletById(id) : map.islets[Math.floor(random() * map.islets.length)];
    const t = { id: `s${++serial}`, islet: isl.id, x: isl.landing.x, y: isl.landing.y, progress: 0 };
    treasures.set(key, t);
    return t;
  }

  const view = w => ({ id: w.id, kind: w.kind, x: w.x, y: w.y, rot: w.rot, p: +w.progress.toFixed(2) });

  return {
    slots, treasures, update, giveMap,
    /** Schiff verloren oder Gast weg: Die Karte ist es auch */
    forget: key => treasures.delete(key),
    /** Was ein Spieler sieht: Wracks in Sichtweite und seinen eigenen Schatz */
    seenFrom(p, key) {
      const list = slots.filter(s => s.wreck && dist(s.wreck, p) < WORK.sight).map(s => view(s.wreck));
      const t = treasures.get(key);
      if (t) list.push({ id: t.id, kind: 'schatz', islet: t.islet, x: t.x, y: t.y, p: +t.progress.toFixed(2) });
      return list;
    },
    /** Alle Wracks für den Beobachter */
    all: () => slots.filter(s => s.wreck).map(s => view(s.wreck)),
  };
}
