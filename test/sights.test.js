import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, score, visitTime, cellOf, boxOf } from '../lib/sights.js';
import * as P from '../lib/plan.js';
const node = (id, lon, lat, tags) => ({ type: 'node', id, lon, lat, tags }), wd = (q, name, lon, lat, ao) => ({ i: { value: `http://www.wikidata.org/entity/${q}` }, iLabel: { value: name }, c: { value: `Point(${lon} ${lat})` }, ao: { value: ao } });
test('one place from two sources stays one place, and nameless Wikidata items are dropped', () => {
  const l = merge([node(1, -105.398, 41.131, { name: 'Ames Monument', historic: 'monument', wikidata: 'Q1' }), node(2, -105, 41, { tourism: 'viewpoint' })], [wd('Q1', 'Ames Monument', -105.3981, 41.131, 'ames'), wd('Q9', 'Q9', -105, 41, 'x'), wd('Q3', 'Fossil Cabin', -106, 41.8, 'fossil')], P.haversine);
  assert.deepEqual(l.map(p => [p.name, p.ao]), [['Ames Monument', 'ames'], ['Viewpoint', undefined], ['Fossil Cabin', 'fossil']]);
});
test('ranking: a covered oddity beats a monument, which beats an old house; ordinary statues and private places are left out', () => {
  const l = merge([node(1, -1, 1, { name: 'Smith House', historic: 'building', wikidata: 'Q1' }), node(2, -2, 2, { name: 'Lincoln Monument', historic: 'memorial', wikidata: 'Q2' }), node(3, -3, 3, { name: 'Water', tourism: 'artwork' }), node(4, -4, 4, { name: 'Secret', tourism: 'attraction', access: 'private' })], [wd('Q5', 'Bone Cabin', -5, 5, 'b')], P.haversine), s = Object.fromEntries(l.map(p => [p.name, score({ ...p, links: 1 })]));
  assert.deepEqual(Object.keys(s), ['Smith House', 'Lincoln Monument', 'Water', 'Bone Cabin']); assert.ok(s['Bone Cabin'] > 5 && s['Bone Cabin'] > s['Lincoln Monument'] && s['Lincoln Monument'] > 3 && s['Smith House'] < 2 && s.Water < 2);
  assert.ok(score({ base: 2, name: 'Bridge', text: 'It was demolished in 1901.' }) < 0);
});
test('time there goes by the kind of place, and driving tours are their own kind', () => {
  const [a, b] = merge([node(1, -109, 41, { name: 'Pilot Butte Wild Horse Scenic Loop', highway: 'track' }), node(2, -107, 41, { name: 'Wyoming Frontier Prison', tourism: 'museum' })], [{ ...wd('Q7', 'Old Town', -100, 41, ''), ao: undefined, ghost: { value: '1' } }], P.haversine);
  assert.deepEqual([a.type, visitTime(a), visitTime(b)], ['drive', 90, 75]);
  assert.equal(merge([], [{ ...wd('Q7', 'Old Town', -100, 41, ''), ao: undefined, ghost: { value: '1' } }], P.haversine)[0].type, 'ghost');
});
test('squares', () => { const k = cellOf(-105.4, 41.13), b = boxOf(k); assert.ok(b.w <= -105.4 && b.e > -105.4 && b.s <= 41.13 && b.n > 41.13); });
test('leaving earlier or later to catch a place', () => {
  const H = 3600, ok = t => t >= 9 * H && t < 17 * H;
  assert.deepEqual(P.catchIt(ok, 12 * H), { ok: true, latest: 4.75 * H, shift: 0 });
  assert.equal(P.catchIt(ok, 18 * H).shift, -1.25 * H); assert.equal(P.catchIt(ok, 8 * H).shift, H);
  assert.equal(P.catchIt(ok, 18 * H, { earliest: 0 }).shift, null); assert.equal(P.catchIt(() => null, 0).ok, true);
});
test('detour: extra time and where to leave the highway', () => {
  const mk = (pts, v) => { const cumD = [0], cumT = [0]; for (let i = 1; i < pts.length; i++) { cumD.push(cumD[i - 1] + P.haversine(pts[i - 1], pts[i])); cumT.push(cumD[i] / v); } return { coords: pts, cumD, cumT, dist: cumD.at(-1), dur: cumT.at(-1), steps: [] }; };
  const road = mk(Array.from({ length: 101 }, (_, i) => [-105 - i / 100, 41]), 30), via = mk([...Array.from({ length: 41 }, (_, i) => [-105.1 - i / 100, 41]), [-105.5, 41.05], ...Array.from({ length: 40 }, (_, i) => [-105.51 - i / 100, 41])], 30);
  via.steps = [{ d: P.project(via, [-105.5, 41]).d, type: 'off ramp', exits: '329' }];
  const x = P.detourOf(road, via, road.cumD[10], road.cumD[90]); assert.equal(x.step.exits, '329'); assert.ok(Math.abs(x.exit - road.cumD[50]) < 200, `${x.exit}`); assert.ok(x.sec > 300 && x.sec < 420, `${x.sec}`);
});
