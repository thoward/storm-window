import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/plan.js';

const line = coords => { const cumD = [0]; for (let i = 1; i < coords.length; i++) cumD.push(cumD[i - 1] + P.haversine(coords[i - 1], coords[i])); return { coords, cumD, dist: cumD.at(-1) }; };
const west = [[-118, 45.5], [-118.3, 45.5], [-118.6, 45.55], [-119, 45.6]];

test('a one-sided pull-off is offered only when heading its way', () => {
  const p = { lon: -118.6, lat: 45.55, way: 300 };
  assert.equal(P.reachable(line(west), p), true);
  assert.equal(P.reachable(line([...west].reverse()), p), false);
  assert.equal(P.reachable(line([...west].reverse()), { ...p, way: undefined }), true);
});
