/**
 * src/render3d/obstructions/lowpoly.js — the low-poly organic obstructions (owner: low-poly organic "the best
 * yet"; plan v2.2.2 §4; code design §4.8). T4 [MM-story_mv77hsxk_6].
 *
 * Turns placement.js's plan into merged, vertex-coloured, flat-shaded meshes — all rocks (plateau boulder
 * piles, boulders, stones) and all trees — one draw call each; plus, per planet kit [MM-story_mvk4auz0_n], an unlit
 * glow mesh and the walkable ground cover (shapes: families.js). Both cast into and receive the static shadow
 * map. Colours come from a world palette (styles/lowpoly-palettes.js, LP); MEADOW is the default. The off-map
 * world is SUR [MM-story_mv87k0nt_a].
 *
 * [MM-story_mx6fihvl_13] (owner 2026-12-02: "create the high res decor for all faction worlds and maps. Add wind sway
 * and baked shadows, and more complex color palettes"): the pieces come at the tier's detail level (families.js
 * DETAIL), every face carries baked shading and a richer colour (shade.js), and trees, cover and glow bend in the
 * wind (wind.js). The plan — where everything stands — is the same at every level.
 *
 * THREE is injected (no import) — see render3d/index.js.
 */
import { planObstructions, rng } from './placement.js';
import { LOWPAL } from '../styles/lowpoly-palettes.js';
import { DEFAULT_KIT } from '../../data/foliage.js';
import { createGeoms, createDraw, drawRock, drawTree, drawPlant, detailLevel } from './families.js';
import { occlusion, faceColour, pieceColour } from './shade.js';
import { swayWeight, patchSway, WIND } from './wind.js';

/** The default world palette (all eleven live in styles/lowpoly-palettes.js — LP [MM-story_mv87jxp2_7]). */
export const MEADOW = LOWPAL.meadow;

/**
 * How much each tree / cover family bends in the wind (wind.js; 1 = fully). Rigid things (crystals, ice, stone
 * needles, hives) stay still; a cactus or a bare spike barely moves. Unlisted families bend fully.
 */
export const STIFF = Object.freeze({
  cactus: 0.12, spike: 0.25, snag: 0.3, iceSpire: 0, needleSpire: 0, crystal: 0, hive: 0, sporePod: 0.35, mushroom: 0.3,
  smallCactus: 0.1, crystalScatter: 0, rubble: 0, twigs: 0.4, emberTwigs: 0.4, toadstools: 0.4,
});

/**
 * Accumulates transformed, flat-coloured triangles into one geometry (code design §4.8 Merge).
 * `top` = { col, ny } recolours faces whose normal points up more than ny (snow, moss, column tops).
 * `unlit`: the merge is drawn without lighting (the glow mesh), so each face is pre-shaded here by how far it
 * faces up — the facets still read, but the colour never drops into shadow.
 * `kind` (trees / plants / rocks / glow) picks the baked shading (shade.js): every piece gets its own small colour
 * shift, every lit face a warm-top / cool-bottom tint and its contact + underside occlusion. `wind` (the shared draw
 * state { sway, ref }) gives each vertex its bend weight (aSway) for the wind shader; the rocks merge has none.
 */
function createMerge(THREE, { unlit = false, kind = 'rocks', wind = null } = {}) {
  const p = [], c = [], w = [];
  const shaded = kind !== 'glow';
  return {
    add(geo, m4, col, jitter = 0.08, top = null) {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      g.applyMatrix4(m4);
      const a = g.attributes.position.array;
      const r = rng((a.length * 7919 + ((a[0] * 1000) | 0)) | 0);   // per-piece facet jitter, deterministic
      let y0 = Infinity, y1 = -Infinity;
      for (let i = 1; i < a.length; i += 3) { if (a[i] < y0) y0 = a[i]; if (a[i] > y1) y1 = a[i]; }
      const span = y1 - y0 > 1e-6 ? y1 - y0 : 1;
      const e = m4.elements, own = (cc) => pieceColour([cc.r, cc.g, cc.b], e[12], e[13], e[14], shaded ? 1 : 0.4);
      const base = own(col), topCol = top ? own(top.col) : null;
      const bend = wind && wind.sway > 0 ? wind : null;
      for (let i = 0; i < a.length; i += 9) {
        let k = 1 + (r() - 0.5) * jitter, cc = base;
        const ux = a[i + 3] - a[i], uy = a[i + 4] - a[i + 1], uz = a[i + 5] - a[i + 2];
        const vx = a[i + 6] - a[i], vy = a[i + 7] - a[i + 1], vz = a[i + 8] - a[i + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, n = Math.hypot(nx, ny, nz) || 1;
        if (top && ny / n > top.ny) cc = topCol;
        if (unlit) k *= 0.78 + 0.22 * Math.max(0, ny / n);
        let rgb = cc;
        if (shaded) {
          const cy = (a[i + 1] + a[i + 4] + a[i + 7]) / 3;
          rgb = faceColour(cc, (cy - y0) / span, occlusion(cy, ny / n, kind));
        }
        for (let v = 0; v < 3; v++) {
          p.push(a[i + v * 3], a[i + v * 3 + 1], a[i + v * 3 + 2]);
          c.push(rgb[0] * k, rgb[1] * k, rgb[2] * k);
          if (wind) w.push(bend ? swayWeight(a[i + v * 3 + 1], bend.ref, bend.sway) : 0);
        }
      }
      g.dispose();
    },
    mesh(name, { cast = true, swaying = false } = {}) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      if (wind) g.setAttribute('aSway', new THREE.Float32BufferAttribute(w, 1));
      g.computeVertexNormals();   // non-indexed → face normals → the faceted look
      const mat = unlit ? new THREE.MeshBasicMaterial({ vertexColors: true }) : new THREE.MeshLambertMaterial({ vertexColors: true });
      if (swaying && wind) patchSway(mat);
      const m = new THREE.Mesh(g, mat);
      m.name = name;
      m.castShadow = cast;
      m.receiveShadow = !unlit;
      return m;
    },
    get triangles() { return p.length / 9; },
  };
}

/**
 * Build the obstruction meshes for `map` (the sim's map) into a Group. Returns { group, stats, plan, occluders, detail }.
 * opts.kit: the planet's prop kit (data/foliage.js key or entry) — trees, rock style and ground cover
 * [MM-story_mvk4auz0_n]; opts.roadAt keeps cover off the roads; opts.plants scales cover (0 = none).
 * opts.detail: the decor detail level 1–3 (quality.js decorDetail; families.js DETAIL); opts.sway: the wind shader on
 * trees, cover and glow. Neither changes the plan.
 * Meshes: obstructions-rocks, obstructions-trees, then obstructions-glow (unlit) and obstructions-plants when non-empty.
 * `occluders` ([{ x, z, r }], one per tree) are what darkens the ground under the trees (ground/lowpoly.js).
 */
export function buildLowPolyObstructions(THREE, map, palette = MEADOW, { kit = DEFAULT_KIT, roadAt = null, plants = 1, cleared = null, detail = 1, sway = false } = {}) {
  const plan = planObstructions(map, { kit, roadAt, plants, cleared });
  const K = plan.kit, kc = K.colors || {};
  const C = (h) => new THREE.Color(h);
  const wind = { sway: 0, ref: WIND.ref.trees };   // the draw state: the current family's stiffness + full-bend height
  const merges = { rocks: createMerge(THREE, { kind: 'rocks' }), trees: createMerge(THREE, { kind: 'trees', wind }),
    glow: createMerge(THREE, { unlit: true, kind: 'glow', wind }), plants: createMerge(THREE, { kind: 'plants', wind }) };
  const D = createDraw(THREE, merges), G = createGeoms(THREE, rng, detailLevel(detail));
  const tone = (t, v) => t === 'rock' ? C(palette.rockB) : t === 'pebble' ? C(palette.pebble)
    : C(palette.rock[v % 4]).multiplyScalar(t === 'plateau3' ? 1.1 : t === 'plateau2' ? 1.06 : 1);
  const ctx = { C, pal: palette, kc, glowSpike: !!(K.glow && K.glow.spike) };

  wind.sway = 0;   // rocks (and the crystals they bristle with) never move
  for (const r of plan.rocks) drawRock(D, G, r, { ...ctx, base: tone(r.tone, r.variant) });
  wind.ref = WIND.ref.trees;
  for (const t of plan.trees) { wind.sway = STIFF[t.kind] ?? 1; drawTree(D, G, t, ctx); }
  wind.ref = WIND.ref.plants;
  for (const p of plan.plants) { wind.sway = STIFF[p.kind] ?? 1; drawPlant(D, G, p, ctx); }

  const group = new THREE.Group();
  group.name = 'obstructions';
  group.add(merges.rocks.mesh('obstructions-rocks'), merges.trees.mesh('obstructions-trees', { swaying: sway }));
  if (merges.glow.triangles) group.add(merges.glow.mesh('obstructions-glow', { swaying: sway }));
  if (merges.plants.triangles) group.add(merges.plants.mesh('obstructions-plants', { cast: false, swaying: sway }));
  G.dispose();
  const occluders = plan.trees.map((t) => ({ x: t.x, z: t.z, r: Math.max(0.6, Math.min(1.6, t.rc ? t.rc * 1.6 : 0.8 * (t.s || 1))) }));
  return {
    group, plan, occluders, detail: G.detail,
    stats: { rocks: plan.rocks.length, trees: plan.trees.length, plants: plan.plants.length,
      triangles: merges.rocks.triangles + merges.trees.triangles + merges.glow.triangles,   // the obstruction budget (§5.3)
      plantTriangles: merges.plants.triangles, glowTriangles: merges.glow.triangles },
  };
}
