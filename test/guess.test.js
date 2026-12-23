import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/plan.js';
const MI = 1609.344, V = 30, n = 100, route = { coords: [], cumD: [], cumT: [], dist: n * MI }; for (let i = 0; i <= n; i++) { route.coords.push([-100 - i * 0.0185, 41]); route.cumD.push(i * MI); route.cumT.push(i * MI / V); }
const from = { d: 0, t: 0, speed: V }, run = (step, stop, mins) => { const said = new Set(), out = []; for (let t = 0; t <= mins * 60; t += 2) { const e = P.estimate(route, from, t), c = P.guessCue(e, step, stop, said); if (c) { said.add(c.key); out.push([c.key, e.d / MI]); } } return out; };
test('moves at your pace, and the range widens', () => {
  const a = P.estimate(route, from, 60), b = P.estimate(route, from, 1200); assert.ok(Math.abs(a.d - 1800) < 5 && Math.abs(b.d - 36000) < 5); assert.ok(b.hi - b.lo > a.hi - a.lo && b.lo < b.d && b.hi > b.d);
  assert.ok(Math.abs(P.estimate(route, { ...from, speed: 33 }, 1200).d - 36360) < 10, 'extra speed counts for two minutes');
  assert.ok(Math.abs(P.estimate(route, from, 1200, 1.2).d - 30600) < 700);
});
test('parked: no guessing at all', () => { const e = P.estimate(route, { ...from, speed: 0 }, 3600); assert.ok(e.parked && e.d === 0); assert.equal(P.guessCue(e, { d: 100 }, null, new Set()), null); });
test('warns before the turn even if 9% faster or slower than guessed, then goes quiet', () => {
  const at = 12 * MI, out = run({ d: at }, null, 60), keys = out.map(x => x[0]); assert.deepEqual(keys, ['far', 'near', 'passed']);
  assert.ok(out[0][1] * 1.09 < 11 && out[1][1] * 1.09 < 12, JSON.stringify(out));
});
test('stops at a planned stop, since it cannot know if you pulled in', () => { assert.deepEqual(run({ d: 40 * MI }, 10 * MI, 80).map(x => x[0]), ['stop']); });
test('asks for a look every 15 minutes', () => { assert.deepEqual(run({ d: 95 * MI }, null, 46).map(x => x[0]), ['check1', 'check2', 'check3']); });
