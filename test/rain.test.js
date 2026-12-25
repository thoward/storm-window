import test from 'node:test';
import assert from 'node:assert/strict';
import { MI } from '../lib/plan.js';
import { firstShower, rainLine, spots, strength } from '../public/rain.js';
const road = (...v) => v.map((v, i) => ({ d: i * MI / 2, v }));
test('radar colors become strengths', () => {
  assert.equal(strength(0, 0, 0, 0), -Infinity); assert.equal(strength(96, 180, 212, 255), 15); assert.equal(strength(67, 214, 126, 255), 20); assert.equal(strength(255, 226, 0, 255), 40); assert.ok(strength(87, 109, 164, 255) < 10);
});
test('a shower needs some length, so specks and faint echoes stay quiet', () => {
  assert.equal(firstShower(road(0, 20, 0, 0, 0, 0, 0, 0, 0, 0)), null); assert.equal(firstShower(road(8, 8, 10, 12, 8, 8)), null);
  const s = firstShower(road(0, 0, 0, 0, 20, 20, 0, 30, 20, 0, 0)); assert.equal(s.d, 2 * MI); assert.equal(s.end, 4.5 * MI); assert.equal(s.label, 'Rain');
});
test('the line says how far and how long, and stops once it is behind you', () => {
  const s = { d: 12 * MI, end: 17 * MI, label: 'Light rain' };
  assert.equal(rainLine(s, 0, 8), 'Light rain on radar in 12 mi, for 5 mi'); assert.equal(rainLine(s, 13 * MI, 8), 'Light rain here on radar, for 4 mi'); assert.equal(rainLine(s, 18 * MI, 8), ''); assert.equal(rainLine(s, 0, 1), 'Showers on radar in 12 mi, for 5 mi'); assert.equal(rainLine(null, 0), '');
});
test('spots run down the road, no farther than its end', () => {
  const route = { coords: [[-119.8, 45.82], [-119.0, 45.82]], cumD: [0, 62000], dist: 62000 }, l = spots(route, 0); assert.ok(l.length > 70 && l.at(-1).d <= 62000); assert.ok(l.every(p => p.px >= 0 && p.px < 256 && p.py >= 0 && p.py < 256)); assert.equal(l[0].x, 42);
});
