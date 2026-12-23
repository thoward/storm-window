import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { milepost, mountainTime, parseReport } from '../lib/wydot.js';
import * as P from '../lib/plan.js';
const list = parseReport(readFileSync(new URL('fixtures/wydot-i80.html', import.meta.url), 'utf8'));
test('reads every I-80 section, with no holes from Utah to Nebraska', () => {
  assert.equal(list.length, 33);
  const west = list.filter(s => s.dir !== 'E').sort((a, b) => a.from - b.from);
  west.forEach((s, i) => assert.equal(s.from, i ? west[i - 1].to : 0, `${s.from}`));
  assert.equal(west.at(-1).to, 402.8);
  const elk = list.find(s => s.from === 235); assert.match(elk.text, /Limited Visibility/); assert.equal(elk.level, 3); assert.equal(elk.to, 255);
  assert.equal(list.find(s => s.from === 111).to, 130);
  assert.match(list.find(s => s.dir === 'E').restriction, /Width restriction/);
});
test('mileposts and Wyoming time, winter and summer', () => {
  assert.equal(milepost('Exit 18, US 189'), 18); assert.equal(milepost('MM 57, Sweetwater County Line'), 57); assert.equal(milepost('Rawlins'), 211); assert.equal(milepost('Nowhere'), null);
  assert.equal(mountainTime('Dec 22, 2026, 08:55 PM'), Date.UTC(2026, 11, 23, 3, 55) / 1000);
  assert.equal(mountainTime('Jul 1, 2026, 12:05 AM'), Date.UTC(2026, 6, 1, 6, 5) / 1000);
});
const straight = (a, b) => { const n = 200, coords = [], cumD = [0]; for (let i = 0; i <= n; i++) { coords.push([a + (b - a) * i / n, 41.2]); if (i) cumD.push(cumD[i - 1] + P.haversine(coords[i - 1], coords[i])); } return { coords, cumD, dist: cumD[n], steps: [{ d: 0, ref: 'I 80' }] }; };
test('lays the report along the route in both directions, and only on I-80', () => {
  const w = P.placeReport(straight(-102, -112), list), e = P.placeReport(straight(-112, -102), list);
  const i = w.findIndex(s => /^Slick with/.test(s.text)); assert.ok(i > 0 && w[i].serious);
  assert.ok(w.every((s, k) => !k || s.d >= w[k - 1].end - 1), 'in order'); assert.ok(!w.some(s => s.dir === 'E') && e.some(s => /Width/.test(s.restriction)));
  assert.match(w[0].text, /Dry/); assert.match(e[0].text, /Slick in Spots/);
  assert.equal(P.placeReport({ ...straight(-102, -112), steps: [{ d: 0, ref: 'US 30' }] }, list).length, 0);
  assert.equal(P.placeReport(straight(-90, -98), list).length, 0);
  assert.ok(P.placeReport(straight(-106, -112), list).length > 3, 'starting inside Wyoming');
});
test('a closed section counts as closed', () => {
  const [s] = parseReport('<tr><td class="closurelocation">Between Laramie and Rawlins</td><td class="closed" colspan="3">CLOSED due to winter conditions</td><td class="rpttime">Dec 22, 2026, 08:55 PM</td></tr>');
  assert.deepEqual([s.level, s.from, s.to], [4, 211, 313]);
});
