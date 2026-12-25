import test from 'node:test';
import assert from 'node:assert/strict';
import { dwell, gone, nearly, parked, placeAt } from '../public/here.js';
const at = (m, more = {}) => ({ lon: -119.79878, lat: 45.8251 + m / 111195, ...more }), end = { name: "Love's, Boardman", ...at(0) }, pump = { name: "Love's", ...at(60) };
test('the place: a known name wins, and the day still ends there', () => {
  const x = placeAt(at(120), { known: [pump], end }); assert.equal(x.p.name, "Love's"); assert.ok(x.end && x.planned);
  assert.equal(placeAt(at(120), { end }).p.name, "Love's, Boardman"); assert.equal(placeAt(at(2000), { known: [pump], end }), null);
  const s = { name: 'Geiser Grand', ...at(100) }; assert.equal(placeAt(at(90), { stops: [s], known: [pump] }).stop, s);
});
test('parked: a red light by a truck stop is not a visit, and a nap with the phone asleep is', () => {
  let d = dwell(null, at(0, { t: 0, speed: 0 })); const x = placeAt(at(0), { known: [pump] }); assert.ok(!parked(d, x, 100)); assert.ok(parked(d, x, 160));
  assert.ok(parked(d, placeAt(at(0), { end }), 50)); assert.equal(dwell(d, at(200, { t: 20, speed: 9 })), null);
  d = dwell(null, at(40, { t: 1000, speed: 0.1 }), at(0, { t: 100 })); assert.equal(d.t, 100);
});
test('left: distance and road speed together', () => {
  const v = at(0); assert.ok(!gone(v, at(450, { speed: 14 }))); assert.ok(!gone(v, at(900, { speed: 6 }))); assert.ok(gone(v, at(700, { speed: 25 }))); assert.ok(gone(v, at(1500, { speed: 10 }))); assert.ok(gone(v, at(3000, { speed: 0 })));
});
test('the button is offered close by, or after standing somewhere unknown', () => {
  assert.equal(nearly(at(900), { end }, 12, null, 0), end); assert.equal(nearly(at(900), { end }, 30, null, 0), null); assert.equal(nearly(at(5000), { end }, 0, null, 0), null); assert.deepEqual(nearly(at(5000), { end }, 0, { t: 0 }, 130), {});
});
