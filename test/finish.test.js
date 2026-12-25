import test from 'node:test';
import assert from 'node:assert/strict';
import { finished, recap, words } from '../public/finish.js';
const M = 1609.344, D = 86400, t0 = 1797957000, day = (id, from, to, mi, start, end, state = 'done') => ({ id, from, to, dist: mi * M, start, end, state });
const days = [day('a', 'St. Louis, MO', 'Lincoln, NE', 500, t0, t0 + 36000), day('b', 'Lincoln, NE', 'Portland, OR', 1500.4, t0 + D, t0 + D + 72000)], dayOf = t => Math.floor((t - 8 * 3600) / D);
test('a trip is finished only when every day is', () => {
  assert.equal(finished({ days }), true); assert.equal(finished({ days: [days[0], { ...days[1], state: 'now' }] }), false); assert.equal(finished({ days: [] }), false); assert.equal(finished(null), false);
});
test('adds up miles, calendar days, time on the road and states, and leaves out other trips', () => {
  const st = (n, t) => ({ k: 'state', n, s: n, icon: '⭐', t }), r = recap({ days, dayOf, stamps: [st('Iowa', t0 + 9000), st('Missouri', t0), st('Texas', t0 - 40 * D), { k: 'city', n: 'Boise', t: t0 + D }], fills: [{ id: 'x', t: t0 - 40 * D, gal: 10, price: 3, total: 30, odo: 1000, full: true }] });
  assert.equal(r.miles, 2000); assert.equal(r.road, 30); assert.equal(r.longest, 1500); assert.deepEqual(r.states.map(s => s.n), ['Missouri', 'Iowa']); assert.equal(r.name, 'St. Louis, MO to Portland, OR');
  assert.equal(r.spent, null); assert.equal(r.mpg, null); assert.ok(r.days >= 2 && r.days <= 3); assert.match(words(r), /^You made it! 2,000 miles in \d days, through 2 states\./);
});
test('unknown times are left out', () => { const r = recap({ days: [{ ...days[0], start: null }], dayOf }); assert.equal(r.road, null); assert.equal(r.days, null); assert.equal(words(r), 'You made it! 500 miles. Nicely done.'); });
