/**
 * src/render3d/resources/ripeEmbers.js — ripe embers over the battle map's harvest-ready resource fields
 * [MM-story_mx3tk71a_j].
 *
 * Owner 2026-11-30: "the harvest ready crops on the battle field maps should emit the ripe particles anytime a harvester
 * gets within 4 cells (this will help limit particle count)", then "ripe embers 100% of map on farm, ripe embers near
 * harvest on combat map". So the farm's idle embers (src/farm/view/embers.js) rise off every Fruited plot, and here a
 * battle field lets the same embers drift up only while a live harvester is within RIPE.nearCells of it.
 *
 * A field is harvest-ready when it is revealed (its wave has come) and holds something to take (remaining > 0, not a
 * regrowing stub). The embers are the farm's (EMBER_SHADE.farm: value-noise drift, unlit), coloured by the field's
 * tier on the pod-level scale: common white, uncommon green, rare blue, epic purple.
 *
 * No new particle engine: every ember goes through the world-impact emitter (impacts.emit). Seeded per field (never
 * Math.random), capped per frame and kept to a share of the additive pool, like the farm's idle embers.
 *
 * createRipeEmbers() → { step(dt, state, impacts, K) → embers emitted, stats }
 */
import { POD_LEVELS } from '../../data/farm.js';
import { tierOf } from './models.js';
import { revealedWave } from '../structures/models.js';
import { EMBER_SHADE } from '../fx/impacts.js';

/** The ripe drift (the farm's IDLE embers, sized for a battle field's model) and the harvester reach in cells. */
export const RIPE = Object.freeze({
  every: 0.12, n: 1, nRare: 2, y: 0.35, yJit: 0.3, spread: 0.35, side: 0.4, rise: 0.6, riseJit: [0.7, 1.5],
  life: 1.5, lifeJit: [0.6, 1.4], size: [0.1, 0.15], maxPerFrame: 16, poolShare: 0.4, nearCells: 4,
});
/** A field tier's place on the pod-level colour scale (POD_LEVELS level). */
export const TIER_LEVEL = Object.freeze({ common: 1, uncommon: 2, rare: 3, epic: 4 });

const hexRgb = (h) => { const n = parseInt(String(h).replace('#', ''), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const COL = {};
/** The ember colour [r, g, b] of a field tier. */
export function tierColour(tier) {
  if (!COL[tier]) { const L = POD_LEVELS.find((x) => x.level === (TIER_LEVEL[tier] || 1)) || POD_LEVELS[0]; COL[tier] = hexRgb(L.colour); }
  return COL[tier];
}

/** Whether a field is harvest-ready: revealed by `wave` and holding something to take. */
export function harvestReady(n, wave) {
  if (n.wave != null && n.wave > wave) return false;
  return !n.units || (n.remaining != null ? n.remaining : n.units) > 0;
}

/** The live harvesters' cells: [{ x, y }]. */
export function harvesterCells(state) {
  const out = [];
  for (const id of (state && state.harvesterIds) || []) {
    const u = state.units && state.units.get(id);
    if (u && u.hp > 0 && u.isHarvester && u.pos) out.push({ x: u.pos.x, y: u.pos.y });
  }
  return out;
}

/** Whether any harvester in `near` is within `cells` of the field cell (x, y). Pure. */
export function nearAny(x, y, near, cells = RIPE.nearCells) {
  for (const h of near || []) { const dx = h.x - x, dy = h.y - y; if (dx * dx + dy * dy <= cells * cells) return true; }
  return false;
}

const idNum = (id) => [...String(id)].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);
function prng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const lerp = (R, r) => r[0] + (r[1] - r[0]) * R();

export function createRipeEmbers() {
  const streams = new Map();   // field id → its seeded stream
  let acc = 0;
  const stats = { emitted: 0, fields: 0 };
  return {
    stats,
    /** Ripe embers over every harvest-ready field a harvester is within RIPE.nearCells of. → embers emitted */
    step(dt, state, impacts, K) {
      const nodes = state && state.resourceNodes;
      if (!impacts || !nodes || !nodes.length) return 0;
      acc += dt;
      if (acc < RIPE.every) return 0;
      acc = 0;   // one tick a frame at most: a stalled frame never floods the pool
      const near = harvesterCells(state);
      stats.fields = 0;
      if (!near.length) return 0;
      const cap = (impacts.caps && impacts.caps.additive) || 0, used = (impacts.counts && impacts.counts.additive) || 0;
      let left = Math.min(RIPE.maxPerFrame, Math.max(0, Math.floor(cap * RIPE.poolShare) - used)), n = 0;
      const wave = revealedWave(state);
      for (const f of nodes) {
        if (left <= 0) break;
        if (!harvestReady(f, wave) || !nearAny(f.x, f.y, near)) continue;
        stats.fields++;
        let R = streams.get(f.id);
        if (!R) streams.set(f.id, (R = prng(idNum(f.id) ^ 0x5eed)));
        const tier = tierOf(f), col = tierColour(tier), cx = f.x + 0.5, cz = f.y + 0.5;
        for (let c = Math.min(left, TIER_LEVEL[tier] >= 3 ? RIPE.nRare : RIPE.n); c > 0; c--, left--, n++) {
          impacts.emit(K.EMBER, cx + (R() * 2 - 1) * RIPE.spread, RIPE.y + R() * RIPE.yJit, cz + (R() * 2 - 1) * RIPE.spread,
            (R() - 0.5) * RIPE.side, RIPE.rise * lerp(R, RIPE.riseJit), (R() - 0.5) * RIPE.side,
            RIPE.life * lerp(R, RIPE.lifeJit), lerp(R, RIPE.size), 0, EMBER_SHADE.farm, 0, 0, { col, ns: R() * 100 });
        }
      }
      stats.emitted += n;
      return n;
    },
  };
}
