import test from 'node:test';
import assert from 'node:assert/strict';
import { oregonTime, parseMeta, parseOregon } from '../lib/oregon.js';
import * as P from '../lib/plan.js';
const meta = parseMeta(`<information-response><road-weather-items><weather-condition-list><condition><weather-id>1</weather-id><weather-desc>Overcast</weather-desc></condition><condition><weather-id>5</weather-id><weather-desc>Snow</weather-desc></condition></weather-condition-list>
<road-condition-list><condition><road-cond-id>0</road-cond-id><road-cond-desc>No Report</road-cond-desc></condition><condition><road-cond-id>1</road-cond-id><road-cond-desc>Bare Pavement</road-cond-desc></condition><condition><road-cond-id>4</road-cond-id><road-cond-desc>Packed Snow</road-cond-desc></condition></road-condition-list>
<driving-restriction-list><restriction><restriction-id>0</restriction-id><restriction-desc>&lt;No Restriction&gt;</restriction-desc></restriction><restriction><restriction-id>B</restriction-id><restriction-desc>Chains Required. Traction tires allowed in place of chains</restriction-desc></restriction><restriction><restriction-id>A</restriction-id><restriction-desc>Carry Chains or Traction Tires</restriction-desc></restriction></driving-restriction-list></road-weather-items></information-response>`);
const rep = ({ route = 'I84', dir = '', a = [-118.09, 45.32], b = [-118.79, 45.67], road = 4, sky = 5, rule = 'B', note = '', name = 'MEACHAM' } = {}) => `<road-weather-report><station-id>9</station-id><entry-time>2026-12-25T06:00:00</entry-time><location><location-name>${name}</location-name><route-id>${route}</route-id><hwy-id>6</hwy-id><direction>${dir}</direction><start-location><start-lat>${a[1]}</start-lat><start-long>${a[0]}</start-long><start-milepost>216</start-milepost></start-location><end-location><end-lat>${b[1]}</end-lat><end-long>${b[0]}</end-long><end-milepost>252</end-milepost></end-location></location><weather-conditions><weather-id>${sky}</weather-id></weather-conditions><road-conditions><road-cond-id>${road}</road-cond-id></road-conditions><commercial-vehicle-restriction><restriction-id>1</restriction-id></commercial-vehicle-restriction><driving-restriction><restriction-id>${rule}</restriction-id><restriction-start-milepost>220</restriction-start-milepost><restriction-end-milepost>250</restriction-end-milepost></driving-restriction><comments>${note}</comments></road-weather-report>`;
const doc = (...r) => `<?xml version="1.0"?><information-response><road-weather-reports>${r.join('')}</road-weather-reports></information-response>`;
// A road that bends 5 km away from the straight line between its ends, like the one over the Blue Mountains.
const bend = ([x, y], [u, v]) => { const coords = [], cumD = [0]; for (let i = 0; i <= 300; i++) { const t = i / 300; coords.push([x + (u - x) * t, y + (v - y) * t + 0.05 * Math.sin(Math.PI * t)]); if (i) cumD.push(cumD[i - 1] + P.haversine(coords[i - 1], coords[i])); } return { coords, cumD, dist: cumD.at(-1), steps: [{ d: 0, ref: 'I 84' }] }; };
const E = [-117.8, 45], W = [-119.2, 45.75];
test('Oregon: reads a report and its chain rule', () => {
  const [s] = parseOregon(doc(rep({ note: 'Use care &amp; slow down' })), meta, new Set(['84']));
  assert.equal(s.road, 'I-84'); assert.equal(s.text, 'Packed Snow with snowfall'); assert.equal(s.level, 3); assert.match(s.restriction, /^Chains Required.*mile markers 220 to 250/); assert.equal(s.advisory, 'Use care & slow down');
  const [q] = parseOregon(doc(rep({ road: 1, sky: 1, rule: '0' })), meta); assert.deepEqual([q.text, q.level, q.restriction, q.advisory], ['Dry', 1, '', '']);
  assert.equal(parseOregon(doc(rep({ road: 0 })), meta)[0].text, 'No current report'); assert.equal(parseOregon(doc(rep({ rule: 'D' })), meta)[0].restriction, 'Chain or traction rule D (mile markers 220 to 250)');
  assert.equal(parseOregon(doc(rep({ route: 'ORE138' })), meta, new Set(['84'])).length, 0); assert.throws(() => parseOregon('<html>', meta));
});
test('Oregon: a bending road is covered end to end, your direction only', () => {
  const r = bend(E, W), at = t => r.coords[Math.round(300 * t)], a = at(0.2), b = at(0.7);
  const [s] = P.place511(r, parseOregon(doc(rep({ a, b })), meta)); assert.ok(s.serious); assert.ok(Math.abs(s.d - r.cumD[60]) < 1000 && Math.abs(s.end - r.cumD[210]) < 1000);
  assert.equal(P.place511(r, parseOregon(doc(rep({ a, b, dir: 'EB' })), meta)).length, 0); assert.equal(P.place511(r, parseOregon(doc(rep({ a, b, dir: 'WB' })), meta)).length, 1);
  assert.equal(P.place511(r, parseOregon(doc(rep({ a, b, name: 'MEACHAM EB' })), meta)).length, 0);
  assert.ok(!P.place511(r, parseOregon(doc(rep({ a, b, road: 1, sky: 1, rule: 'A' })), meta))[0].serious); // only carrying them is asked
  assert.deepEqual(P.reportStates(r), ['OR']);
});
test('Oregon: times without a zone are Oregon time', () => {
  const t = Date.parse('2026-12-25T14:00:00Z') / 1000; for (const s of ['2026-12-25T06:00:00', '2026-12-25T06:00:00-08:00', '2026-12-25T14:00:00Z', '2026-12-25T06:00:00.123']) assert.equal(Math.floor(oregonTime(s)), t);
  assert.equal(oregonTime('2026-07-01T06:00:00'), Date.parse('2026-07-01T13:00:00Z') / 1000); assert.equal(oregonTime(''), null);
});
test('water on the road is serious, even with nothing frozen', () => {
  const r = bend(E, W), a = r.coords[60], b = r.coords[210], one = (text, advisory = '') => P.place511(r, [{ state: 'OR', road: 'I-84', num: '84', dir: '', text, level: 1, advisory, restriction: '', at: 1, line: [[a, b]] }])[0].serious;
  assert.ok(one('Standing Water / Flooding')); assert.ok(one('Wet', 'Water over the road near milepost 60')); assert.ok(!one('Wet')); assert.ok(!one('Dry', 'Flood watch until 6 PM'));
});
