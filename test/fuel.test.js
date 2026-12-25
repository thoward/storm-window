import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePump, parseOdo, tanks, summary, cleanFill } from '../lib/fuel.js';
const I = (...t) => t.map(text => ({ text, conf: 1 }));
test('pump photos: the math finds the right three numbers', () => {
  assert.deepEqual(parsePump(I('28.41', 'THIS SALE $', '10.148', 'GALLONS', '2.799')), { total: 28.41, price: 2.799, gal: 10.148, sure: true });
  const p = parsePump(I('REGULAR 2.799', 'PLUS 3.099', 'PREMIUM 3.499', '$31.45', '10.148', 'PUMP 12')); assert.deepEqual([p.gal, p.price, p.total, p.sure], [10.148, 3.099, 31.45, true]);
});
test('pump photos: a lost decimal point or a garbled number is worked out and flagged', () => {
  const p = parsePump(I('31.07', 'THIS SALE $', 'I03', 'I1.', 'GALLONS', '2798฿')); assert.deepEqual([p.total, p.price, p.worked, p.sure], [31.07, 2.798, 'gal', false]); assert.ok(Math.abs(p.gal - 11.103) < 0.003);
  assert.equal(parsePump(I('PLEASE PAY INSIDE')).gal, null);
});
test('odometer: skips the trip meter and prefers what is expected', () => {
  assert.equal(parseOdo(I('ODO', '148732 mi', 'TRIP A', '206.4 mi')).odo, 148732); assert.equal(parseOdo(I('148,938')).odo, 148938);
  assert.deepEqual(parseOdo(I('148938', '2026'), 148930), { odo: 148938, sure: true }); assert.equal(parseOdo(I('141138'), 148930).far, true); assert.deepEqual(parseOdo(I('148138'), 148930), { odo: 148938, sure: false, mended: true }); assert.equal(parseOdo(I('hello')).odo, null);
});
const f = (id, t, odo, gal, o = {}) => ({ id, t, odo, gal, price: 3, total: gal * 3, full: true, ...o });
test('mileage runs from full tank to full tank, counting part fills', () => {
  const x = tanks([f('a', 1, 1000, 9), f('b', 2, 1100, 3, { full: false }), f('c', 3, 1200, 7)]); assert.equal(x.length, 1); assert.equal(x[0].mpg, 20); assert.equal(tanks([f('a', 1, 1000, 9), f('b', 2, null, 5), f('c', 3, 1300, 10)])[0].mpg, 20);
  assert.equal(tanks([f('a', 1, 1000, 9), f('b', 2, 1100, null), f('c', 3, 1300, 10)]).length, 1);
});
test('the first fill counts toward cost, never toward mileage', () => {
  const s = summary([f('a', 100, 1000, 12, { gps: { m: 0, s: 0 } }), f('b', 9000, 1200, 10, { price: 2.5, total: 25, gps: { m: 1, s: 7200 } })]); assert.equal(s.mpg, 20); assert.equal(s.bought, 22); assert.equal(s.spent, 61); assert.equal(s.perMile, 0.125); assert.equal(s.driving, 7200); assert.equal(s.low.id, 'b'); assert.equal(summary([]), null);
});
test('entries are checked and completed', () => { const e = cleanFill({ total: '30', price: '3', odo: '5', photos: ['../x'] }); assert.equal(e.gal, 10); assert.deepEqual(e.photos, []); assert.equal(cleanFill({}), null); });
import { fillGaps } from '../lib/fuel.js';
const M = 1609.344, g = (m, s = 0) => ({ gps: { m: m * M, s } });
test('gaps: a forgotten odometer comes from the miles the phone counted, forward or back', () => {
  const l = fillGaps([f('a', 1, null, 9, g(0)), f('b', 2, 1200, 10, g(200)), f('c', 3, null, 10, g(400)), f('d', 4, 1604, 10, g(600))]);
  assert.deepEqual(l.map(e => e.odo), [998, 1200, 1402, 1604]); assert.deepEqual(l.map(e => !!e.est.odo), [true, false, true, false]);
});
test('gaps: with no GPS either, miles are shared out by gallons, or stepped by measured mileage', () => {
  assert.equal(fillGaps([f('a', 1, 1000, 9), f('b', 2, null, 5), f('c', 3, 1300, 10)])[1].odo, 1100);
  const l = fillGaps([f('z', 0, null, 9), f('a', 1, 1000, 10), f('b', 2, 1200, 10), f('c', 3, null, 5)]); assert.equal(l[3].odo, 1300); assert.equal(l[0].odo, 800);
});
test('gaps: gallons from miles and measured mileage, price from the nearest fill-ups', () => {
  const l = fillGaps([f('a', 1, 1000, 9, { price: 2 }), f('b', 2, 1200, 10, { price: 3 }), { id: 'c', t: 3, odo: 1300, full: true }, f('d', 4, 1500, 10, { price: 4 })]), c = l[2];
  assert.equal(c.gal, 5); assert.equal(c.price, 3.5); assert.equal(c.total, 17.5); const s = summary(l); assert.equal(s.mpg, 20); assert.equal(s.est.mpg, false); assert.equal(s.est.spent, true); assert.equal(s.miles, 400);
});
test('gaps: far too many miles on one tank means a fill-up went unrecorded', () => {
  const l = fillGaps([f('a', 1, 1000, 9), f('b', 2, 1200, 10), f('c', 3, 1600, 10), f('d', 4, 1800, 10)]), x = l.find(e => e.synth); assert.equal(x.gal, 10); assert.equal(x.odo, 1400); const s = summary(l); assert.equal(s.mpg, 20); assert.equal(s.bought, 49);
  assert.equal(fillGaps([f('a', 1, 1000, 9), f('b', 2, 1200, 10), f('c', 3, 1430, 10)]).some(e => e.synth), false);
});
test('gaps: too little to go on stays blank, and nothing measured is changed', () => {
  const only = fillGaps([f('a', 1, 1000, 9), { id: 'b', t: 2, full: true, town: 'X' }]); assert.ok(!only[1].gal && !only[1].odo); assert.equal(summary(only).mpg, null); assert.equal(only[1].price, 3);
  const src = [f('a', 1, 1000, 9), f('b', 2, 1200, 10)]; assert.deepEqual(fillGaps(src).map(({ est, ...e }) => e), src); assert.ok(cleanFill({ town: 'Sidney' }));
});

test('"check later" stays on an entry until it is confirmed', () => { assert.equal(cleanFill({ gal: 9, check: true }).check, true); assert.ok(!('check' in cleanFill({ gal: 9, check: false }))); });
import { cleanPoint } from '../lib/fuel.js';
test('drive log points: bad numbers are dropped, bad places refused', () => {
  const p = cleanPoint({ t: 1.8e9, lon: -104.5, lat: 41.1, mps: 31.234, ele: null, wind: 'x', extra: 1 }); assert.equal(p.mps, 31.2); assert.equal(p.wind, null); assert.equal(p.ele, null); assert.ok(!('extra' in p));
  assert.equal(cleanPoint({ t: 1.8e9, lon: 400, lat: 1 }), null); assert.equal(cleanPoint(null), null);
});

test('pump photos: a real Love\'s pump with no price and a missed decimal point', () => {
  const p = parsePump(I('Loves', 'This Sale', '2704', '9.328', 'Gallons', 'ATTENTION: Pay-at-the-Pump Customers', 'Holds Range From $1 - $125 and Can Last 24 - 72 Hours.')); assert.deepEqual([p.total, p.gal, p.price, p.worked, p.sure], [27.04, 9.328, 2.899, 'price', false]);
});

test('gaps: only the total paid is known, so gallons come from nearby prices', () => {
  const c = fillGaps([f('a', 1, 1000, 9, { price: 2.9 }), f('b', 2, 1200, 10, { price: 2.9 }), { id: 'c', t: 3, odo: 1400, total: 30, full: true }, f('d', 4, 1600, 10, { price: 3.1 })])[2]; assert.equal(c.price, 3); assert.equal(c.gal, 10); assert.equal(c.total, 30); assert.ok(c.est.gal && c.est.price && !c.est.total);
});

test('a real pump whose gallons lost a digit in one reading: dollars on top, gallons below', () => {
  const at = (text, y, h, src = 'a0') => ({ text, y, h, conf: 1, src }), p = parsePump([at('This Sale', 0.11, 0.036), at('1129', 0.27, 0.14), at('4.21', 0.43, 0.105), at('Gallons', 0.54, 0.03), at('1129', 0.27, 0.14, 'a1'), at('4.213', 0.42, 0.1, 'a1'), at('1129', 0.28, 0.14, 'a2'), at('4.213', 0.43, 0.1, 'a2'), at('$1 - $175', 0.69, 0.016)]);
  assert.deepEqual(p, { total: 11.29, gal: 4.213, price: 2.679, worked: 'price', sure: false });
});
test('odometer: the seven-segment reader outranks plain text, which reads those digits wrong or upside down', () => {
  const l = [{ text: '225845', conf: 1, src: 'a0' }, { text: '225845', conf: 1, src: 'a1' }, { text: '548922', conf: 0.3, src: 'a2' }, { text: '226845', conf: 0.76, src: 'seg' }, { text: '2111', conf: 0.24, src: 'seg' }];
  assert.equal(parseOdo(l).odo, 226845); assert.deepEqual(parseOdo(l, 226843), { odo: 226845, sure: true }); assert.deepEqual(parseOdo(l.slice(0, 3), 226843), { odo: 226845, sure: false, mended: true }); assert.equal(parseOdo(l, 230000).odo, 226845);
});

import { stationAt } from '../lib/fuel.js';
import { haversine } from '../lib/plan.js';
test('the station: the closest pump, then the place the day ends, then nothing', () => {
  const at = { lon: -119.79878, lat: 45.8251 }, end = { name: "Love's, Boardman", lon: -119.79874, lat: 45.82517 }, pump = { name: 'Pilot', town: 'Stanfield, OR', lon: -119.7985, lat: 45.8252 }, far = { name: 'Far', lon: -119.7, lat: 45.8 };
  assert.deepEqual(stationAt(at, [far], [end, null], haversine), { name: "Love's", town: 'Boardman' });
  assert.deepEqual(stationAt(at, [far, pump], [end], haversine), { name: 'Pilot', town: 'Stanfield, OR' });
  assert.equal(stationAt(at, [far], [undefined, { name: 'Portland', lon: -122.67, lat: 45.52 }], haversine), null);
});
