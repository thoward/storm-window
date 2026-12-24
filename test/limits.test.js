import test from 'node:test';
import assert from 'node:assert/strict';
import { limitChanges } from '../lib/plan.js';
const MI = 1609.344, road = (...l) => { let d = 0; return l.map(([mph, len]) => ({ mph, a: d, b: d += len * MI })); };
const says = (...l) => limitChanges(road(...l)).map(x => `${x.from}>${x.to}@${(x.d / MI).toFixed(1)}${x.steps ? ' steps' : ''}`);
test('limit changes: big ones only', () => {
  assert.deepEqual(says([80, 5], [70, 5]), ['80>70@5.0']); assert.deepEqual(says([70, 5], [65, 5], [70, 5]), []);
  assert.deepEqual(says([65, 5], [45, 2], [65, 5]), ['65>45@5.0', '45>65@7.0']);
});
test('limit changes: a town steps down and back up, one call each way', () => {
  assert.deepEqual(says([65, 5], [55, 0.3], [45, 0.3], [35, 1], [45, 0.3], [55, 0.3], [65, 5]), ['65>35@5.0 steps', '35>65@7.2']);
  assert.deepEqual(says([65, 5], [60, 0.3], [55, 3]), ['65>55@5.0 steps']);
});
test('limit changes: blips and gaps in the map data', () => {
  assert.deepEqual(says([65, 5], [40, 0.01], [65, 5]), []); assert.deepEqual(says([80, 5], [null, 20], [65, 5]), []);
  assert.deepEqual(says([70, 5], [null, 0.4], [45, 5]), ['70>45@5.4']); assert.deepEqual(says([80, 5], [null, 0.4], [80, 5]), []); assert.deepEqual(limitChanges([]), []);
});
