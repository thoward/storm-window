import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ahead, begin, collected, emptyBook, forFriends, record } from '../lib/passport.js';
import { haversine } from '../lib/plan.js';
const read = async f => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8')), places = [...await read('../lib/states.json'), ...await read('../public/lands.json')];
const drive = (t0, pts, per = 40) => pts.slice(1).flatMap((b, i) => Array.from({ length: per }, (_, k) => ({ t: t0 + (i * per + k) * 60, lon: pts[i][0] + (b[0] - pts[i][0]) * k / per, lat: pts[i][1] + (b[1] - pts[i][1]) * k / per })));
const names = l => l.map(x => x.n);
test('stamps in order, counted once, and once more after a real gap', () => {
  const b = emptyBook(), road = [[-116.6, 43.63], [-116.0, 43.55]]; record(b, drive(1000, road), places); assert.deepEqual(names(collected(b)), ['Idaho', 'Boise']); assert.equal(collected(b)[1].cap, 1);
  record(b, drive(1000, road), places); assert.equal(collected(b)[0].times, 1); record(b, drive(1000 + 5 * 86400, road), places); assert.equal(collected(b)[1].times, 2); assert.deepEqual(names(collected(b, 9e6)), []);
  assert.deepEqual(names(collected(JSON.parse(JSON.stringify(b)))), ['Idaho', 'Boise']);
});
test('clipping a corner is not a visit, but where a trip starts is', () => {
  const b = emptyBook(); record(b, [{ t: 1, lon: -117.10, lat: 44.0 }, { t: 60, lon: -117.09, lat: 44.0 }], places); assert.ok(!collected(b).length);
  begin(b, [-90.22, 38.63], 500, places); begin(b, [-90.22, 38.63], 500, places); assert.deepEqual(names(collected(b)).sort(), ['Missouri', 'St. Louis']); assert.equal(collected(b)[0].times, 1);
});
test('still to come: skips what is behind or already stamped', () => {
  const coords = [[-116.6, 43.63], [-116.0, 43.55], [-116.0, 42.2], [-116.0, 41.5]], cumD = [0]; for (let i = 1; i < coords.length; i++) cumD.push(cumD[i - 1] + haversine(coords[i - 1], coords[i])); const route = { coords, cumD, dist: cumD.at(-1) };
  assert.deepEqual(names(ahead([{ route }], places, [])), ['Idaho', 'Boise', 'Duck Valley Reservation', 'Nevada']); assert.deepEqual(names(ahead([{ route, from: cumD[1] + 5000 }], places, [{ k: 'state', n: 'Idaho' }])), ['Duck Valley Reservation', 'Nevada']);
});
test('friends never learn the city a hidden car is parked in', () => {
  const p = { got: [{ k: 'state', n: 'Idaho', icon: 'x', t: 1, here: true, times: 1 }, { k: 'city', n: 'Boise', s: 'ID', icon: 'x', t: 2, here: true }, { k: 'city', n: 'Lincoln', s: 'NE', icon: 'x', t: 0 }], ahead: [] };
  assert.deepEqual(names(forFriends(p, true).got), ['Idaho', 'Lincoln']); assert.deepEqual(names(forFriends(p, true).ahead), ['Boise']); assert.equal(forFriends(p, false).got.length, 3); assert.ok(!JSON.stringify(forFriends(p, false)).includes('here')); assert.equal(forFriends(null, true), null);
});
