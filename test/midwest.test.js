import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOpen, parseOpenEvents } from '../lib/midwest.js';
const now = Date.parse('2026-12-24T18:00Z') / 1000, geometry = { paths: [[[-100, 41], [-99.9, 41]]] };
const road = (st, a, nums = null) => parseOpen(st, [{ attributes: { REPORT_UPDATED: (now - 600) * 1000, ...a }, geometry }], nums, now)[0];
test('plains roads: wording becomes the shared scale', () => {
  const r = road('NE', { ROUTE_NAME: 'I-80', DESCRIPTION: 'Partially Covered With Mixed Snow Ice Or Slush', ROAD_CONDITION: 2 }, new Set(['80'])); assert.equal(r.level, 2); assert.equal(r.road, 'I-80'); assert.equal(r.text, 'Partially covered with mixed snow ice or slush');
  assert.equal(road('NE', { ROUTE_NAME: 'US 30', DESCRIPTION: 'Seasonal Roadway Conditions', ROAD_CONDITION: 1 }).text, 'Normal for the season');
  assert.equal(road('MO', { ROUTE_NAME: 'I-29', HEADLINE: 'Completely Covered with Mixed', DESCRIPTION: 'Completely Covered', ROAD_CONDITION: 3 }).level, 3); assert.equal(road('MN', { ROUTE_NAME: 'I-90', DESCRIPTION: 'Road Closed', ROAD_CONDITION: 0 }).level, 4);
  assert.equal(road('IA', { ROUTE_NAME: 'I-29', HL_PAVEMENT_CONDITION: 'Partially Covered with Ice', ROAD_CONDITION: 'Partially Covered', REPORT_UPDATED: undefined, CARS_MSG_UPDATE_DATE: now * 1000 }).level, 2);
  assert.equal(road('NE', { ROUTE_NAME: 'I-80', DESCRIPTION: 'Completely Covered With Ice', ROAD_CONDITION: 3, REPORT_UPDATED: (now - 2 * 86400) * 1000 }).level, 0, 'old reports say nothing about now');
  assert.equal(road('NE', { ROUTE_NAME: 'I-80', DESCRIPTION: 'Seasonal' }, new Set(['30'])), undefined); assert.throws(() => parseOpen('NE', undefined, null, now));
});
const ev = (st, attributes) => parseOpenEvents(st, [{ attributes, geometry: { x: -97, y: 40.8 } }], now)[0];
test('plains events: Nebraska road work, and incidents elsewhere', () => {
  const w = ev('NE', { STYLE: 'roadwork', Route: 'I-80 WB', headline: 'I-80 WB: Bridge work', phrase: 'Bridge work', Desc0: 'Right lane closed. Web Text: Right lane closed.', IssueDate: '20261201', ExpireDate: '20300101' }); assert.equal(w.kind, 'work'); assert.equal(w.dir, 'westbound'); assert.equal(w.keep, 'left'); assert.deepEqual(w.roads, ['I-80']);
  assert.equal(ev('NE', { STYLE: 'warning', Route: 'US 6', headline: 'US 6: ', msg0: 'There is a weight limit in effect.' }), undefined); assert.equal(ev('NE', { STYLE: 'roadwork', Route: 'S 18th Street', headline: 'x' }), undefined);
  assert.equal(ev('IA', { STYLE: 'lane_closure', Route: 'I-80', headline: 'I-80: Left Lane Closed', phrase: 'Left Lane Closed', cause: 'due to road construction. ' }), undefined);
  assert.equal(ev('IA', { STYLE: 'warning', Route: 'I-80 EB', headline: 'I-80 EB: Crash', phrase: 'Crash', IssueDate: '20261224', IssueTime: '101500' }).kind, 'crash'); assert.equal(ev('IA', { STYLE: 'warning', Route: 'I-80 EB', headline: 'I-80 EB: Crash', phrase: 'Crash', IssueDate: '20261220' }), undefined);
  const m = ev('MO', { STYLE: 'closure', HEADLINE: 'I-29 is CLOSED Northbound due to ACCIDENT.', MESSAGE: 'Road closed due to ACCIDENT I-29 Northbound (HOLT County)</br>Impact reported at 10:30 AM on 12/24/2026. Road will be closed until further notice.<br />NOTE: Use alternate route.' }); assert.equal(m.kind, 'crash'); assert.equal(m.closed, true); assert.equal(m.dir, 'northbound');
  assert.equal(ev('MO', { STYLE: 'closure', HEADLINE: 'MO-752 is CLOSED', MESSAGE: 'Road closed due to Work Zone MO-752 Eastbound (BUCHANAN County)' }), undefined);
});
test('plains roads: a road beside the interstate does not speak for it', async () => {
  const { haversine, place511 } = await import('../lib/plan.js'), coords = [[-95.5, 40], [-95.5, 40.4]], dist = haversine(...coords), route = { coords, cumD: [0, dist], cumT: [0, 1500], dist, steps: [{ d: 0, ref: 'I 29; US 59' }] };
  const at = (road, num, level) => ({ state: 'MO', road, num, dir: '', text: road, level, advisory: '', restriction: '', at: now, line: [[[-95.505, 40.05], [-95.505, 40.3]]] });
  assert.deepEqual(place511(route, [at('I-29', '29', 1), at('US-59', '59', 2)]).map(s => s.road), ['I-29']); assert.deepEqual(place511(route, [at('US-59', '59', 2)]).map(s => s.road), ['US-59']);
});
