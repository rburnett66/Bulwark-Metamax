// [MM-story_mx3tk71a_j] Ripe embers over the battle map's harvest-ready fields, only while a harvester is within 4 cells
// (owner 2026-11-30: "ripe embers 100% of map on farm, ripe embers near harvest on combat map").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createImpacts, K, EMBER_SHADE } from '../fx/impacts.js';
import { createRipeEmbers, RIPE, nearAny, harvestReady, harvesterCells, tierColour } from './ripeEmbers.js';

const field = (id, x, y, extra) => ({ id, x, y, units: 100, remaining: 60, ...extra });
const truck = (id, x, y, extra) => ({ id, isHarvester: true, hp: 50, pos: { x, y }, ...extra });
function battle(nodes, trucks) {
  return { resourceNodes: nodes, harvesterIds: trucks.map((t) => t.id), units: new Map(trucks.map((t) => [t.id, t])), waves: { current: 3 }, map: {} };
}
const run = (state, frames = 30) => {
  const fx = createImpacts(), R = createRipeEmbers();
  let n = 0;
  for (let i = 0; i < frames; i++) n += R.step(1 / 30, state, fx, K);
  return { n, fx, embers: fx.particles.filter((p) => p.kind === K.EMBER && p.shade === EMBER_SHADE.farm), R };
};

test('the reach is 4 cells, from the field cell', () => {
  assert.equal(RIPE.nearCells, 4);
  assert.ok(nearAny(10, 10, [{ x: 14, y: 10 }]), 'exactly 4');
  assert.ok(!nearAny(10, 10, [{ x: 14.1, y: 10 }]), 'just past 4');
  assert.ok(nearAny(10, 10, [{ x: 12.8, y: 12.8 }]) && !nearAny(10, 10, [{ x: 13, y: 13 }]), 'diagonal');
  assert.ok(!nearAny(10, 10, []) && !nearAny(10, 10, null));
  assert.ok(nearAny(10, 10, [{ x: 50, y: 50 }, { x: 11, y: 9 }]), 'any harvester will do');
});

test('no harvester near: no embers; a harvester near: embers over that field only', () => {
  const nodes = [field('a', 5, 5), field('b', 30, 5)];
  assert.equal(run(battle(nodes, [])).n, 0, 'no harvesters');
  assert.equal(run(battle(nodes, [truck('h', 17, 20)])).n, 0, 'a harvester far from both');
  const near = run(battle(nodes, [truck('h', 7, 6)]));
  assert.ok(near.n > 0);
  assert.ok(near.embers.every((p) => Math.abs(p.x - 5.5) < 1 && Math.abs(p.z - 5.5) < 1), 'over field a only');
  assert.equal(run(battle(nodes, [truck('h', 7, 6, { hp: 0 })])).n, 0, 'a dead harvester counts for nothing');
});

test('only harvest-ready fields: revealed and not a regrowing stub', () => {
  assert.ok(harvestReady(field('a', 0, 0), 3));
  assert.ok(!harvestReady(field('a', 0, 0, { remaining: 0, respawns: true }), 3), 'regrowing');
  assert.ok(!harvestReady(field('a', 0, 0, { wave: 5 }), 3), 'not yet revealed');
  const t = [truck('h', 6, 5)];
  assert.equal(run(battle([field('a', 5, 5, { remaining: 0, respawns: true })], t)).n, 0);
  assert.equal(run(battle([field('a', 5, 5, { wave: 6 })], t)).n, 0);
});

test('capped a frame and coloured by tier on the pod-level scale; no Math.random', () => {
  const many = Array.from({ length: 60 }, (_, i) => field('f' + i, 5 + (i % 3), 5 + Math.floor(i / 3) * 0.1));
  const fx = createImpacts(), R = createRipeEmbers();
  assert.ok(R.step(0.2, battle(many, [truck('h', 6, 6)]), fx, K) <= RIPE.maxPerFrame);
  assert.deepEqual(tierColour('common'), [1, 1, 1]);
  assert.notDeepEqual(tierColour('epic'), tierColour('common'));
  const rare = run(battle([field('r', 5, 5, { role: 'quest', color: 'red' })], [truck('h', 5, 6)]));
  assert.ok(rare.embers.length > 0 && rare.embers.every((p) => p.tc && p.tc.join() === tierColour('rare').join()));
  const src = readFileSync(new URL('./ripeEmbers.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.ok(!/Math\.random|Date\.now/.test(src));
  assert.deepEqual(harvesterCells(battle([], [truck('h', 2, 3)])), [{ x: 2, y: 3 }]);
});
