// [MM-story_mx6fihvl_13] Owner 2026-12-02: "Let's create the high res decor for all faction worlds and maps. Add wind sway
// and baked shadows, and more complex color palettes." The wind (wind.js), the baked shading + colour (shade.js), and
// how they land on the merged meshes (lowpoly.js) and the ground (ground/lowpoly.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../../../vendor/three.module.js';
import { WIND, swayWeight, swayOffset, patchSway, windTime, setWindTime } from './wind.js';
import { SHADE, occlusion, faceColour, pieceColour, contactShadow } from './shade.js';
import { buildLowPolyObstructions, STIFF } from './lowpoly.js';
import { buildLowPolyGround } from '../ground/lowpoly.js';
import { buildTerrainMap } from '../../sim/mapgen.js';
import { TIERS } from '../quality.js';
import { LOWPAL } from '../styles/lowpoly-palettes.js';

const FORGE = JSON.parse(readFileSync(new URL('../../../content/maps/forge/powder-map-1.json', import.meta.url), 'utf8'));
const MAP = buildTerrainMap(FORGE, 1, { seed: 0, bakeTune: {} });
const strip = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

test('the tiers: High 3 + sway, Standard 2 + sway, Low the original pieces and still', () => {
  assert.deepEqual(['high', 'standard', 'low'].map((k) => [TIERS[k].decorDetail, TIERS[k].sway]), [[3, true], [2, true], [1, false]]);
});

test('sway: rooted at the ground, full at the reference height, scaled by stiffness, bounded', () => {
  assert.equal(swayWeight(0, 1.3), 0);
  assert.equal(swayWeight(-0.2, 1.3), 0);
  assert.equal(swayWeight(1.3, 1.3), 1);
  assert.equal(swayWeight(5, 1.3), 1, 'capped');
  assert.ok(swayWeight(0.3, 1.3) < swayWeight(0.9, 1.3), 'rises with height');
  assert.ok(swayWeight(0.3, 1.3) < 0.3 / 1.3, 'squared: the foot stays planted');
  assert.equal(swayWeight(1, 1, 0), 0, 'rigid');
  assert.equal(swayWeight(1, 1, 0.5), 0.5);
  let peak = 0;
  for (let t = 0; t < 20; t += 0.05) { const o = swayOffset(10, 7, 1, t); peak = Math.max(peak, Math.hypot(o.dx, o.dz)); }
  assert.ok(peak > WIND.amp * 0.5 && peak < WIND.amp * 2, `peak lean ${peak}`);
  const z = swayOffset(3, 4, 0, 1.5);
  assert.ok(z.dx === 0 && z.dz === 0, 'no weight, no lean');
  const a = swayOffset(0, 0, 1, 2), b = swayOffset(9, 9, 1, 2);
  assert.ok(Math.abs(a.dx - b.dx) > 1e-4, 'the phase runs across the map: gusts roll, trees do not nod together');
  assert.ok(STIFF.crystal === 0 && STIFF.iceSpire === 0 && STIFF.cactus < 0.3, 'rigid things barely move');
});

test('the wind shader: patched once, reads aSway and the shared time; the view clock drives it, never the sim', () => {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  patchSway(m); patchSway(m);
  const shader = { uniforms: {}, vertexShader: 'void main() {\n#include <begin_vertex>\n}' };
  m.onBeforeCompile(shader);
  assert.equal(shader.uniforms.uWindTime, windTime);
  assert.equal((shader.vertexShader.match(/attribute float aSway/g) || []).length, 1, 'patched once');
  assert.ok(/transformed\.x \+=/.test(shader.vertexShader));
  assert.ok(m.customProgramCacheKey().includes('sway'));
  setWindTime(12.5); assert.equal(windTime.value, 12.5);
  setWindTime(NaN); assert.equal(windTime.value, 0);
  const index = strip('../index.js');
  assert.ok(/r\.clock \+= [^\n]*\n\s*setWindTime\(r\.clock\)/.test(index), 'index.js advances the wind on the view clock');
  for (const f of ['./wind.js', './shade.js']) assert.ok(!/Math\.random|Date\.now/.test(strip(f)), `${f}: deterministic`);
});

test('baked shadows: dark at the ground and under overhangs, untouched up top', () => {
  assert.ok(occlusion(0, 1, 'trees') <= SHADE.contactMin.trees + 1e-9);
  assert.equal(occlusion(2, 1, 'trees'), 1);
  assert.ok(occlusion(0.1, 1, 'trees') < occlusion(0.3, 1, 'trees'));
  assert.ok(Math.abs(occlusion(2, -1, 'trees') - SHADE.under) < 1e-9, 'a face looking straight down');
  assert.equal(occlusion(2, 0, 'glow'), 1, 'glow is never occluded');
  const ground = contactShadow([{ x: 5, z: 5, r: 1 }]);
  assert.ok(Math.abs(ground(5, 5) - (1 - SHADE.ground.depth)) < 1e-9, 'darkest right under the tree');
  assert.ok(ground(5.4, 5) > ground(5, 5) && ground(5.4, 5) < 1);
  assert.equal(ground(8, 5), 1, 'untouched away from it');
  assert.equal(contactShadow([])(5, 5), 1);
});

test('richer colour: each piece its own shade, warm-lit tops, cool shaded bottoms; greys stay grey', () => {
  const green = [0.2, 0.6, 0.25];
  const a = pieceColour(green, 1, 0, 1), b = pieceColour(green, 4, 0, 7);
  assert.notDeepEqual(a, b, 'two trees of one palette tone differ');
  assert.deepEqual(pieceColour(green, 1, 0, 1), a, 'deterministic');
  for (const c of [a, b]) for (let i = 0; i < 3; i++) assert.ok(Math.abs(c[i] - green[i]) < 0.12, 'a small step, still the palette');
  assert.deepEqual(pieceColour(green, 1, 0, 1, 0), green);
  const snow = pieceColour([0.95, 0.95, 0.95], 3, 1, 2);
  assert.ok(Math.abs(snow[0] - snow[2]) < 1e-9, 'a white cap never turns a colour');
  const top = faceColour(green, 1, 1), bottom = faceColour(green, 0, 1);
  assert.ok(top[0] + top[1] + top[2] > bottom[0] + bottom[1] + bottom[2], 'tops lighter');
  assert.ok(top[0] / top[2] > bottom[0] / bottom[2], 'tops warmer, bottoms cooler');
});

test('the meshes carry it: sway weights on trees / cover / glow (0 at the root, none on rocks), shading in the colours', () => {
  const still = buildLowPolyObstructions(THREE, MAP, LOWPAL.meadow, { kit: 'ground' });
  const swaying = buildLowPolyObstructions(THREE, MAP, LOWPAL.meadow, { kit: 'ground', detail: 3, sway: true });
  const mesh = (b, n) => b.group.children.find((m) => m.name === n);
  assert.ok(!mesh(swaying, 'obstructions-rocks').geometry.getAttribute('aSway'), 'rocks never sway');
  assert.ok(!mesh(still, 'obstructions-trees').material.userData.sway, 'Low: no wind shader');
  const trees = mesh(swaying, 'obstructions-trees');
  assert.ok(trees.material.userData.sway);
  const w = trees.geometry.getAttribute('aSway'), p = trees.geometry.getAttribute('position');
  assert.equal(w.count, p.count);
  let max = 0;
  for (let i = 0; i < w.count; i++) {
    assert.ok(w.getX(i) >= 0 && w.getX(i) <= 1);
    if (p.getY(i) < 1e-6) assert.equal(w.getX(i), 0, 'a root never moves');
    max = Math.max(max, w.getX(i));
  }
  assert.ok(max > 0.5, 'crowns bend');
  assert.ok(mesh(swaying, 'obstructions-plants').material.userData.sway);
  assert.equal(swaying.occluders.length, swaying.plan.trees.length);
  // colours: more than the palette's handful of tones (per-piece shifts + per-face shading)
  const c = trees.geometry.getAttribute('color'), tones = new Set();
  for (let i = 0; i < c.count; i += 3) tones.add(`${c.getX(i).toFixed(2)},${c.getY(i).toFixed(2)},${c.getZ(i).toFixed(2)}`);
  assert.ok(tones.size > 200, `${tones.size} tones`);
});

test('the ground: darker under the trees, tufts sway on the tier that asks', () => {
  const obs = buildLowPolyObstructions(THREE, MAP, LOWPAL.meadow, { kit: 'ground' });
  const plain = buildLowPolyGround(THREE, MAP, LOWPAL.meadow);
  const shaded = buildLowPolyGround(THREE, MAP, LOWPAL.meadow, { occluders: obs.occluders, sway: true });
  const sum = (g) => { const a = g.group.children.find((m) => m.name === 'ground-lowpoly').geometry.getAttribute('color').array; let s = 0; for (const v of a) s += v; return s; };
  assert.ok(sum(shaded) < sum(plain), 'the shade under the trees darkens the ground');
  assert.ok(sum(shaded) > sum(plain) * 0.97, 'only a little of it');
  const tufts = (g) => g.group.children.find((m) => m.name === 'ground-tufts');
  assert.ok(tufts(shaded).material.userData.sway && !tufts(plain).material.userData.sway);
  assert.equal(tufts(shaded).geometry.getAttribute('aSway').count, tufts(shaded).geometry.getAttribute('position').count);
});
