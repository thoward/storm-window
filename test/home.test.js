import test from 'node:test';
import assert from 'node:assert/strict';
import { skyNow } from '../public/home.js';
const sky = (l) => t => l[Math.round(t / 3600)] ?? null, w = (temp, rain = 0, snow = 0) => ({ temp, rain, snow });
test('says what changes next, or that nothing does', () => {
  const a = skyNow(sky([w(5), w(4), w(3, 1), w(2, 1)]), 0); assert.deepEqual(a.change, { t: 7200, text: 'Rain' }); assert.equal(a.low, 2); assert.equal(a.high, 5);
  assert.equal(skyNow(sky([w(5, 1), w(4)]), 0).change.text, 'Dry'); assert.equal(skyNow(sky([w(0), w(0, 0, 1)]), 0).change.text, 'Snow');
  const b = skyNow(sky([w(5), w(5), w(5)]), 0); assert.equal(b.change, null); assert.equal(b.steady, 'Dry for the next 2 hours'); assert.equal(skyNow(() => null, 0), null);
});
