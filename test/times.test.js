import test from 'node:test';
import assert from 'node:assert/strict';
import { tripDays, at, scale } from '../share/times.js';
const H = 3600, N = 1e6 * H, line = { been: [{ from: N - 3 * H, to: N - 2.5 * H, lon: -98, lat: 41, name: 'Cafe', town: 'A' }], past: [[N - 30 * H, -90, 40], [N - 26 * H, -95, 40], [N - 4 * H, -96, 41], [N - 2 * H, -99, 41]], path: [{ t: N + H, lon: -101, lat: 41, sev: 0, town: 'P' }, { t: N + 2 * H, lon: -102, lat: 41, sev: 3, icon: 'x', temp: 20, town: 'Q' }], stops: [{ at: N + H, sec: 600, name: 'Gas', town: 'P', kind: 'fuel' }],
  days: [{ state: 'done', from: 'a', to: 'b', start: N - 30 * H, end: N - 26 * H }, { state: 'now', from: 'b', to: 'c', start: N - 4 * H, end: N + 2 * H }, { state: 'next', from: 'c', to: 'd', start: N + 14 * H, end: N + 18 * H, stops: [], path: [{ t: N + 14 * H, lon: -102, lat: 41 }, { t: N + 18 * H, lon: -106, lat: 41 }] }] };
test('the car can be placed at any time, past or future', () => {
  const d = tripDays(line, { lon: -100, lat: 41, arrive: N + 2 * H }, N); assert.equal(d.length, 3); assert.equal(at(d[0], N - 28 * H).lon, -92.5); assert.equal(at(d[1], N).lon, -100); assert.equal(at(d[1], N + 1.5 * H).lon, -101.5); assert.equal(at(d[2], N + 16 * H).lon, -104);
  assert.equal(at(d[1], N + H + 60).stop.name, 'Gas'); assert.equal(at(d[1], N - 2.8 * H).stop.name, 'Cafe'); assert.equal(at(d[1], N + 1.9 * H).sev, 3); assert.equal(at(d[1], N + 99 * H).lon, -102);
});
test('the long slider skips nights and converts both ways', () => {
  const s = scale(tripDays(line, { lon: -100, lat: 41, arrive: N + 2 * H }, N)); assert.equal(s.parts.length, 3); for (const t of [N - 29 * H, N, N + H, N + 15 * H]) assert.ok(Math.abs(s.when(s.where(t)).t - t) < 1, String((t - N) / H)); assert.equal(s.when(1).day.to, 'd'); assert.ok(Math.abs(s.where(N + 8 * H) - s.where(N + 2 * H)) < 1e-9);
});
test('without days, today still gets a slider; without anything, nothing breaks', () => { const { days, ...rest } = line, [d] = tripDays(rest, { lon: -100, lat: 41, arrive: N + 2 * H }, N); assert.equal(d.t0, N - 4 * H); assert.deepEqual(tripDays(null, null, N), []); assert.equal(at({ pts: [], stops: [] }, N), null); });
