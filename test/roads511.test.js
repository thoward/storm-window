import test from 'node:test';
import assert from 'node:assert/strict';
import { level, parse511 } from '../lib/roads511.js';
import * as P from '../lib/plan.js';
const enc = pts => { let o = '', a = 0, b = 0; const n = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 32) { s += String.fromCharCode((32 | v & 31) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); }; for (const [x, y] of pts) { const la = Math.round(y * 1e5), lo = Math.round(x * 1e5); o += n(la - a) + n(lo - b); a = la; b = lo; } return o; };
const line = (a, b, n = 200) => { const coords = [], cumD = [0]; for (let i = 0; i <= n; i++) { coords.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]); if (i) cumD.push(cumD[i - 1] + P.haversine(coords[i - 1], coords[i])); } return { coords, cumD, dist: cumD.at(-1), steps: [{ d: 0, ref: 'I 84' }] }; };
const west = line([-111.4, 41], [-112, 41.15]), east = line([-112, 41.15], [-111.4, 41]);
const ut = (name, cond, pts, more = {}) => ({ Id: 1, RoadCondition: cond, WeatherCondition: 'Fair', Restriction: 'none', RoadwayName: name, EncodedPolyline: [enc(pts)], LastUpdated: 1798000000, ...more });
const A = [-111.4, 41], M = [-111.7, 41.075], B = [-112, 41.15];
test('levels', () => {
  for (const [t, n] of [['Dry', 1], ['Wet', 1], ['Icy Spots', 2], ['Patchy Snow', 2], ['Partly Snow Covered', 2], ['Snow Covered', 3], ['Icy', 3], ['Black Ice', 3], ['Road Closed', 4], ['', 0]]) assert.equal(level(t), n, t);
  assert.equal(level('Dry', 'Snow'), 2);
});
test('Utah: places sections in order and keeps only your direction', () => {
  const rows = [ut('I-84 (Echo to Morgan) (WB)', 'Icy Spots', [A, M]), ut('I-84 (Morgan to Ogden) (WB)', 'Snow Covered', [M, B], { WeatherCondition: 'Snow' }), ut('I-84 (Echo to Ogden) (EB)', 'Dry', [B, A]), ut('SR-66 (Morgan)', 'Icy', [A, B])];
  const w = P.place511(west, parse511('UT', rows, new Set(['84']))), e = P.place511(east, parse511('UT', rows, new Set(['84'])));
  assert.deepEqual(w.map(s => [s.text, s.level, s.serious]), [['Icy Spots', 2, false], ['Snow Covered with snowfall', 3, true]]);
  assert.ok(w[0].d < 1000 && Math.abs(w[1].d - w[0].end) < 1700 && west.dist - w[1].end < 1000);
  assert.deepEqual(e.map(s => s.text), ['Dry']);
});
test('a different road beside yours does not count', () => {
  const l = parse511('UT', [ut('US-89 (x) (WB)', 'Icy', [A, B])]); assert.equal(l.length, 1); assert.equal(P.place511(west, l).length, 0);
  assert.equal(P.place511(west, parse511('UT', [ut('I-84 (x) (WB)', 'Icy', [[-111.4, 41.1], [-112, 41.25]])])).length, 0);
});
test('no report is never called dry; traction rules count as serious', () => {
  const [s] = P.place511(west, parse511('UT', [ut('I-84 (x) (WB)', 'Unknown', [A, B], { WeatherCondition: 'Unknown', Restriction: 'Unknown' })])); assert.deepEqual([s.level, s.text, s.restriction], [0, 'No current report', '']);
  assert.ok(P.place511(west, parse511('UT', [ut('I-84 (x) (WB)', 'Icy Spots', [A, B], { Restriction: 'Traction devices required for vehicles' })]))[0].serious);
});
test('Idaho: its own field names', () => {
  const [s] = parse511('ID', [{ LocationDescription: 'I-84, between A and B', 'Overall Status': 'Partly Covered Snow', 'Weather Conditions': null, 'Special Conditions': 'Blowing Snow', RoadwayName: 'I-84', EncodedPolyline: enc([A, B]), LastUpdated: 5 }]);
  assert.deepEqual([s.state, s.road, s.num, s.level, s.advisory, s.dir], ['ID', 'I-84', '84', 2, 'Blowing Snow', '']);
  assert.throws(() => parse511('ID', { error: 'x' }));
});
test('Idaho: plain clouds are left out, and "No Report" is not a good road', () => {
  const id = (road, sky) => parse511('ID', [{ LocationDescription: 'x', RoadwayName: 'I-84', 'Overall Status': road, 'Weather Conditions': [sky], EncodedPolyline: enc([A, B]) }])[0];
  assert.equal(id('Dry', 'Cloudy').text, 'Dry'); assert.equal(id('Dry', 'Blowing Snow').text, 'Dry with blowing snow'); assert.deepEqual([id('No Report', 'Cloudy').text, id('No Report', 'Cloudy').level], ['No current report', 0]);
});
