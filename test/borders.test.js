import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { STATES, crossings, index } from '../public/borders.js';
import { haversine } from '../lib/plan.js';
const raw = JSON.parse(await readFile(new URL('../public/borders.json', import.meta.url), 'utf8')), grid = index(raw);
const road = coords => { const cumD = [0]; for (let i = 1; i < coords.length; i++) cumD.push(cumD[i - 1] + haversine(coords[i - 1], coords[i])); return { coords, cumD }; };
const into = (...p) => crossings(road(p), grid).map(x => x.into);
test('state lines: the right state, both directions', () => {
  assert.deepEqual(into([-111.9, 41.2], [-112.7, 41.96], [-113, 42.3], [-114, 42.6]), ['ID']); assert.deepEqual(into([-114, 42.6], [-113, 42.3], [-112.7, 41.96], [-111.9, 41.2]), ['UT']);
  assert.deepEqual(into([-116.8, 43.9], [-117.1, 44.05]), ['OR']); assert.deepEqual(into([-105, 41.15], [-103, 41.15]), ['NE']); assert.deepEqual(into([-110, 41.3], [-108, 41.3]), []);
  assert.deepEqual(into([-90.0, 38.62], [-90.4, 38.62], [-94.5, 39.1], [-94.8, 39.1]), ['MO', 'KS']);
});
test('state lines: clipping a corner is not a visit', () => {
  const line = { left: 'AA', right: 'BB' }, g = index([['AA', 'BB', [0, -1, 0, 1]]]), r = road([[0.1, 0], [-0.005, 0.001], [0.1, 0.002]]); assert.ok(line && crossings(r, g).length === 0);
  assert.deepEqual(crossings(road([[0.1, 0], [-0.1, 0]]), g).map(x => [x.into, x.from]), [['AA', 'BB']]);
});
test('state lines: every state in the file has a welcome', () => { for (const c of new Set(raw.flatMap(x => [x[0], x[1]]))) assert.equal(STATES[c]?.length, 3, c); });
