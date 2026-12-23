import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline, sameDay, roadAhead } from '../lib/days.js';
import { otherDays } from '../lib/share.js';
const M = 1609.344, way = (lon, n = 101, id = `r${lon}`) => ({ id, coords: Array.from({ length: n }, (_, i) => [lon - i / 20, 41]), cumD: Array.from({ length: n }, (_, i) => i * 4195), cumT: Array.from({ length: n }, (_, i) => i * 150), dist: 100 * 4195, dur: 15000, steps: [], vias: [] });
const day = (id, lon, more) => ({ id, wake: 7, trip: { to: { name: id, lon: lon - 5, lat: 41 }, stops: [], route: way(lon) }, ...more }), OFF = -7 * 3600, T0 = Date.parse('2026-12-23T00:00:00Z') / 1000, wx = d => [0, 50, 100].map(i => ({ d: i * 4195, lon: d.trip.route.coords[i][0], lat: 41, town: 'X', wx: null }));
test('days follow on: each starts the next morning at its hour, where the last one ended', () => {
  const l = [day('a', -90, { done: { start: T0 - 9e4, end: T0 - 5e4 } }), day('b', -95), day('c', -100), day('d', -105, { wake: 9 })], end = T0 + 3 * 3600, t = timeline(l, 1, { live: { start: T0 - 3e4, end }, wxOf: wx });
  assert.deepEqual(t.map(x => x.state), ['done', 'now', 'next', 'next']); assert.equal(t[1].end, end); assert.equal((t[2].start + OFF) % 86400, 7 * 3600); assert.ok(t[2].start > end); assert.ok(Math.abs(t[2].end - t[2].start - 15000) < 60); assert.equal((t[3].start + OFF) % 86400, 9 * 3600); assert.ok(t.every(x => !x.gap)); assert.equal(t[2].sev, null);
  assert.ok(timeline([l[0], day('z', -120)], 1, {})[1].gap > 100 * M);
});
test('a rerouted day is still that day; a new destination is not', () => { const d = day('b', -95); assert.ok(sameDay({ ...d.trip, route: way(-96) }, d)); assert.ok(!sameDay({ ...d.trip, to: { lon: -80, lat: 30 } }, d)); assert.ok(!sameDay({ ...d.trip, day: 'q' }, d)); assert.ok(!sameDay(null, d)); });
test('friends see later days trimmed at both ends, with overnight stops only by area unless allowed', () => {
  const d = day('c', -100), s = [{ d: 2e5, lon: -102.4123, lat: 41.0123, name: 'Quiet Lot', town: 'Y', sec: 3e4, on: true }], sched = { eta: x => T0 + x }, ahead = roadAhead({ route: d.trip.route, pts: [{ d: 0, known: true, sev: 0, t: T0, lon: -100, lat: 41, active: [] }], sched, stops: s });
  const plan = { days: [{ id: 'b', state: 'done', from: 'P', to: 'Q', dist: 5 }, { id: 'c', state: 'next', from: 'Q', to: 'R', dist: 6, ahead, trip: 'secret' }] }, go = hide => otherDays(plan, () => d.trip.route, hide), [b, c] = go(true);
  assert.ok(!b.road); assert.ok(c.road[0].line[0][0] < -100.03 && c.road.at(-1).line.at(-1)[0] > -104.97); assert.deepEqual([c.stops[0].name, c.stops[0].lon], ['', -102.4]); assert.equal(go(false)[1].stops[0].name, 'Quiet Lot'); assert.ok(!JSON.stringify(go(true)).includes('secret')); assert.deepEqual(otherDays(null, null, true), []);
});
test('the timeline friends slide along never points at a vague overnight spot', () => {
  const d = day('c', -100), s = [{ d: 2e5, lon: -102.4, lat: 41, name: 'Quiet Lot', town: 'Y', sec: 3e4, on: true, night: true, wake: 7 }], sched = { eta: x => T0 + x / 28, arrive: T0 + 15000, rests: [{ d: 2e5, from: T0 + 7000, to: T0 + 37000 }] };
  const ahead = roadAhead({ route: d.trip.route, pts: [{ d: 0, known: true, sev: 0, t: T0, lon: -100, lat: 41, active: [] }], sched, stops: s }), plan = { days: [{ id: 'c', state: 'next', from: 'Q', to: 'R', dist: 6, ahead }] };
  const near = hide => otherDays(plan, () => d.trip.route, hide)[0], hit = x => x.path.filter(p => Math.abs(p.lon - d.trip.route.coords[Math.round(2e5 / 4195)][0]) < 0.02).length;
  assert.ok(hit(near(false)) > 0); if (near(true).stops[0].night) assert.equal(hit(near(true)), 0); else assert.fail('stop is not marked as overnight');
  const p = near(true).path; assert.ok(p[0].lon < -100.03 && p.at(-1).lon > -104.97);
});
