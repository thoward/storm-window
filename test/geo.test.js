import test from 'node:test';
import assert from 'node:assert/strict';
import { compactRoute, joinRoutes } from '../lib/geo.js';

const enc = pts => { let a = 0, b = 0, s = ''; const n = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { s += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } s += String.fromCharCode(v + 63); }; for (const [lon, lat] of pts) { const y = Math.round(lat * 1e6), x = Math.round(lon * 1e6); n(y - a); n(x - b); a = y; b = x; } return s; };
const step = (type, pts, distance, duration, ref) => ({ maneuver: { type }, geometry: enc(pts), distance, duration, ref });
test('sections joined mid-highway read as one route', () => {
  const a = { distance: 3000, duration: 100, legs: [{ steps: [step('depart', [[-100, 41], [-100.01, 41]], 1000, 60), step('merge', [[-100.01, 41], [-100.03, 41]], 2000, 40, 'I 80'), step('arrive', [[-100.03, 41], [-100.03, 41]], 0, 0)] }] };
  const b = { distance: 5000, duration: 200, legs: [{ steps: [step('depart', [[-100.03, 41], [-100.05, 41]], 2000, 50, 'I 80'), step('off ramp', [[-100.05, 41], [-100.08, 41]], 3000, 150), step('arrive', [[-100.08, 41], [-100.08, 41]], 0, 0)] }] };
  const r = compactRoute(joinRoutes([a, b]));
  assert.equal(r.dist, 8000); assert.equal(r.dur, 300); assert.deepEqual(r.legEnds, [8000]);
  assert.deepEqual(r.steps.map(s => s.type), ['depart', 'merge', 'new name', 'off ramp', 'arrive']);
  assert.ok(r.cumD.every((d, i) => !i || d >= r.cumD[i - 1]) && r.cumT.every((t, i) => !i || t >= r.cumT[i - 1]));
});
