/**
 * src/render3d/obstructions/shade.js — baked shading and richer colour for the decor [MM-story_mx6fihvl_13].
 *
 * Owner 2026-12-02: "Add wind sway and baked shadows, and more complex color palettes." Everything here is worked out
 * ONCE, when the merged meshes are built (lowpoly.js createMerge), and stored in the vertex colours — it costs nothing
 * a frame. Pure, deterministic (seeded by position, never Math.random), node-tested.
 *
 *   BAKED SHADOWS (occlusion)
 *     · contact: faces near the ground darken (the foot of a trunk, the base of a boulder, the heart of a bush)
 *     · underside: faces that look down (a canopy's belly, an overhanging cap) darken
 *     · the ground under each tree darkens in a soft disc (contactAt — ground/lowpoly.js multiplies it in)
 *   RICHER PALETTES
 *     · every piece gets its own small hue / saturation / value shift off the palette colour, so a grove of one
 *       palette tone reads as many trees, not one tree stamped
 *     · each face is warmed toward sunlight the higher it sits in its piece and cooled toward sky shade the lower,
 *       so a crown reads lit on top and shaded underneath on top of the real lighting
 *   The faceted look stays: colours are per face, never smoothed across facets.
 */

export const SHADE = Object.freeze({
  contact: Object.freeze({ trees: 0.45, plants: 0.14, rocks: 0.32 }),   // the height (cells) contact darkening fades out by
  contactMin: Object.freeze({ trees: 0.62, plants: 0.72, rocks: 0.7 }), // the colour multiplier right at the ground
  under: 0.74,                 // a face looking straight down
  warm: [1.07, 1.0, 0.86],     // top-of-piece tint (sunlight)
  cool: [0.86, 0.93, 1.06],    // bottom-of-piece tint (sky shade)
  tintK: 0.5,                  // how far the warm / cool tints reach
  lift: [0.9, 1.08],           // value bottom → top of a piece
  jitter: Object.freeze({ hue: 0.035, sat: 0.12, val: 0.09 }),   // per-piece variation (± fractions)
  ground: Object.freeze({ radius: 0.95, depth: 0.32 }),           // the dark disc under a tree (cells, darkening)
});

/** A deterministic 0..1 hash of a position (and a salt). */
export function hash3(x, y, z, salt = 0) {
  const s = Math.sin(x * 127.1 + y * 269.5 + z * 311.7 + salt * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Baked occlusion for one face: centroid height `y` above the ground, normal y `ny`, merge `kind`. → multiplier. */
export function occlusion(y, ny, kind) {
  const h = SHADE.contact[kind], lo = SHADE.contactMin[kind];
  let k = 1;
  if (h) { const t = Math.max(0, Math.min(1, y / h)); k *= lo + (1 - lo) * t * (2 - t); }
  if (ny < 0) k *= 1 - (1 - SHADE.under) * Math.min(1, -ny);
  return k;
}

/**
 * The colour of one face: `rgb` (the piece colour), `t` (0 at the bottom of its piece, 1 at the top), occlusion `k`.
 * → [r, g, b]. Warm and light on top, cool and darker below.
 */
export function faceColour(rgb, t, k) {
  const { warm, cool, tintK, lift } = SHADE;
  const v = (lift[0] + (lift[1] - lift[0]) * t) * k;
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const tint = 1 + ((warm[i] - 1) * t + (cool[i] - 1) * (1 - t)) * tintK;
    out[i] = Math.max(0, rgb[i] * tint * v);
  }
  return out;
}

/** RGB (0..1) → HSL. */
function toHsl([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function toRgb([h, s, l]) {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = ((t % 1) + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

/**
 * A piece's own colour: `rgb` shifted by a small seeded hue / saturation / value step from its position. `amount`
 * scales the shift (0 = the palette colour exactly). Near-greys (s < 0.08) only shift in value, so a white snow cap
 * never turns pink.
 */
export function pieceColour(rgb, x, y, z, amount = 1) {
  if (!(amount > 0)) return rgb.slice();
  const J = SHADE.jitter, [h, s, l] = toHsl(rgb);
  const a = (hash3(x, y, z, 1) - 0.5) * 2, b = (hash3(x, y, z, 2) - 0.5) * 2, c = (hash3(x, y, z, 3) - 0.5) * 2;
  const grey = s < 0.08;
  const hs = grey ? h : h + a * J.hue * amount, ss = grey ? s : Math.max(0, Math.min(1, s * (1 + b * J.sat * amount)));
  const ls = Math.max(0, Math.min(1, l * (1 + c * J.val * amount)));
  return toRgb([hs, ss, ls]);
}

/**
 * The ground darkening under the trees: occluders [{ x, z, r? }] → contactAt(x, z) → multiplier (1 = untouched).
 * A cell-bucketed lookup, so the ground build stays fast on a full map.
 */
export function contactShadow(occluders) {
  const R = SHADE.ground.radius, D = SHADE.ground.depth, grid = new Map();
  for (const o of occluders || []) {
    const r = (o.r || 1) * R, k = `${Math.floor(o.x)},${Math.floor(o.z)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ x: o.x, z: o.z, r });
  }
  const at = (x, z) => {
    if (!grid.size) return 1;
    let dark = 0;
    const cx = Math.floor(x), cz = Math.floor(z);
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const list = grid.get(`${cx + i},${cz + j}`);
      if (!list) continue;
      for (const o of list) {
        const d = Math.hypot(x - o.x, z - o.z) / o.r;
        if (d < 1) { const f = 1 - d * d; dark = Math.max(dark, f * f); }
      }
    }
    return 1 - D * dark;
  };
  at.count = (occluders || []).length;
  return at;
}
