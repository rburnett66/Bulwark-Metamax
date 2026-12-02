/**
 * src/render3d/obstructions/wind.js — wind sway for the trees, ground cover and grass tufts [MM-story_mx6fihvl_13].
 *
 * Owner 2026-12-02: "Add wind sway". The sway is a vertex-shader offset on the merged meshes the decor already draws
 * (lowpoly.js, ground tufts): no new draw calls, a few multiply-adds per vertex. Each vertex carries `aSway`, its
 * bend weight, baked at merge time: 0 at the ground, rising with height (squared, so a trunk's foot stays planted),
 * times the family's stiffness (a cactus or an ice spire barely moves, a crystal not at all).
 *
 * The offset leans along the one wind (fx/impacts.js PHYS.wind, the way the smoke drifts) with two layered waves
 * whose phase runs across the map, so gusts roll over a grove instead of every tree nodding together.
 *
 * RENDER CLOCK ONLY: the time uniform is advanced by the 3D view's own clock (index.js r.clock), never the sim, so
 * replays are untouched. The static shadow map is drawn once and does not sway; the amplitudes are small enough
 * that the shadow still sits under its tree.
 *
 * Pure parts (WIND, swayWeight, swayOffset) are node-tested; patchSway / the uniform take THREE-built materials.
 */
import { PHYS } from '../fx/impacts.js';

const wl = Math.hypot(PHYS.wind.x, PHYS.wind.z) || 1;
export const WIND = Object.freeze({
  dir: Object.freeze({ x: PHYS.wind.x / wl, z: PHYS.wind.z / wl }),
  amp: 0.07,            // cells of lean at full weight
  speed: 1.6,           // main wave, radians / s
  gust: 0.45,           // the second, faster wave's share
  across: 0.28,         // phase change per cell along the wind (gusts travel)
  side: 0.35,           // a little sideways wobble
  ref: Object.freeze({ trees: 1.3, plants: 0.35, tufts: 0.3 }),   // the height (cells) at which a piece bends fully
});

/** A piece's bend weight at height `y` (cells above the ground) for a merge whose full-bend height is `ref`. */
export function swayWeight(y, ref, stiff = 1) {
  if (!(stiff > 0) || !(y > 0)) return 0;
  const t = Math.min(1, y / ref);
  return stiff * t * t;
}

/** The (dx, dz) offset the shader applies at world (x, z), weight `w`, time `t`. Pure — the shader mirrors it. */
export function swayOffset(x, z, w, t) {
  const D = WIND.dir, ph = (x * D.x + z * D.z) * WIND.across * Math.PI * 2 + Math.sin(x * 0.37 + z * 0.23);
  const s = Math.sin(t * WIND.speed - ph) + WIND.gust * Math.sin(t * WIND.speed * 2.3 - ph * 1.7 + 1.1);
  const side = Math.sin(t * WIND.speed * 1.3 - ph * 0.8 + 2.0) * WIND.side;
  const k = w * WIND.amp;
  return { dx: (D.x * s - D.z * side) * k, dz: (D.z * s + D.x * side) * k };
}

/** The shared time uniform every swaying material reads; index.js advances it once a frame. */
export const windTime = { value: 0 };
export function setWindTime(t) { windTime.value = Number.isFinite(t) ? t : 0; }

const GLSL = `
  {
    vec2 wd = vec2(${WIND.dir.x.toFixed(5)}, ${WIND.dir.z.toFixed(5)});
    float ph = dot(position.xz, wd) * ${(WIND.across * Math.PI * 2).toFixed(5)} + sin(position.x * 0.37 + position.z * 0.23);
    float s = sin(uWindTime * ${WIND.speed.toFixed(4)} - ph) + ${WIND.gust.toFixed(4)} * sin(uWindTime * ${(WIND.speed * 2.3).toFixed(4)} - ph * 1.7 + 1.1);
    float sd = sin(uWindTime * ${(WIND.speed * 1.3).toFixed(4)} - ph * 0.8 + 2.0) * ${WIND.side.toFixed(4)};
    float k = aSway * ${WIND.amp.toFixed(4)};
    transformed.x += (wd.x * s - wd.y * sd) * k;
    transformed.z += (wd.y * s + wd.x * sd) * k;
  }`;

/**
 * Make `material` sway by its geometry's `aSway` attribute. Works on Lambert and Basic (both include begin_vertex).
 * Returns the material. Idempotent.
 */
export function patchSway(material) {
  if (!material || material.userData.sway) return material;
  material.userData.sway = true;
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uWindTime = windTime;
    shader.vertexShader = 'attribute float aSway;\nuniform float uWindTime;\n'
      + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + GLSL);
  };
  const key = material.customProgramCacheKey ? material.customProgramCacheKey.bind(material) : () => '';
  material.customProgramCacheKey = () => key() + '|sway';
  return material;
}
