import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { active, gameCall, gameRisk, hotStretches, peakTime } from '../public/wildlife.js';
import { kindOf, squares } from '../lib/wildlife.js';
import { departures, haversine } from '../lib/plan.js';
const MI = 1609.344, at = s => Date.parse(s) / 1000;
// A straight 60-mile road through La Grande's latitude, with a busy patch in the middle.
const coords = Array.from({ length: 61 }, (_, i) => [-118.6 + i * 0.0206, 45.33]), cumD = [0]; for (let i = 1; i < coords.length; i++) cumD.push(cumD[i - 1] + haversine(coords[i - 1], coords[i]));
const route = { id: 'x', coords, cumD, cumT: cumD.map(d => d / 30), dist: cumD.at(-1), steps: [] };
const cell = (lon, lat, deer, elk, dec) => [lon, lat, deer, elk, 0, 0, ...Array.from({ length: 12 }, (_, m) => (m === 11 ? dec : 0))];
const quiet = Array.from({ length: 200 }, (_, i) => cell(-110, 40 + i / 100, 10, 0, 1)), data = { states: { OR: { years: 10, cells: [...quiet, ...[24, 25, 26, 27, 28, 29].map(i => cell(-118.6 + i * 0.0206, 45.331, 40, 20, 20)), cell(-118.4, 45.4, 90, 0, 90)] } } };
test('wildlife: a hot stretch is found on the road, in its season, and named', () => {
  const l = hotStretches(route, data, at('2026-12-24T12:00Z')); assert.equal(l.length, 1); assert.ok(l[0].d > 20 * MI && l[0].end < 34 * MI, JSON.stringify(l)); assert.equal(l[0].kind, 'Deer and elk');
  assert.deepEqual(hotStretches(route, data, at('2026-06-24T12:00Z')), []); assert.deepEqual(hotStretches(route, null, 0), []);
});
test('wildlife: active after sunset and before sunrise', () => { // La Grande on Dec 24: sunrise 7:32 AM, sunset 4:14 PM Pacific
  const w = s => active(45.33, -118.09, at(s)).when;
  assert.equal(w('2026-12-24T23:30Z'), 'day'); assert.equal(w('2026-12-25T00:45Z'), 'evening'); assert.equal(w('2026-12-25T06:00Z'), 'night'); assert.equal(w('2026-12-25T14:45Z'), 'morning'); assert.ok(peakTime(active(45.33, -118.09, at('2026-12-25T01:30Z'))));
});
test('wildlife: one call per stretch, only at the active time', () => {
  const [s] = hotStretches(route, data, at('2026-12-24T12:00Z')), said = new Set(), dusk = at('2026-12-25T01:00Z');
  assert.equal(gameCall(s, s.d - 1 * MI, at('2026-12-24T20:00Z'), said), null); assert.equal(gameCall(s, s.d - 5 * MI, dusk, said), null);
  assert.match(gameCall(s, s.d - 1 * MI, dusk, said), /^Deer and elk are often hit in the next \d+ miles/); assert.equal(gameCall(s, s.d, dusk, said), null);
  assert.ok(gameCall(s, s.d + 2 * MI, dusk, new Set()), 'also when its time starts while you are in it'); assert.equal(gameCall(s, s.end + 1, dusk, new Set()), null);
});
test('wildlife: leaving times that miss the active hours score better', () => {
  const hot = hotStretches(route, data, at('2026-12-24T12:00Z')), l = departures(route, [], { extra: s => gameRisk(hot, s) }, at('2026-12-24T18:00Z'), 12), day = l.find(x => x.start === at('2026-12-24T19:00Z')), dusk = l.find(x => x.start === at('2026-12-25T01:00Z'));
  assert.ok(dusk.sum > day.sum * 5, `${dusk.sum} ${day.sum}`); assert.equal(day.game, 0); assert.ok(dusk.game > 300);
});
test('wildlife: records become squares', () => {
  const t = Date.parse('2020-12-01T00:00Z'), r = squares([0, 1, 2].map(i => ({ lon: -118, lat: 45, t: t - i * 366 * 86400e3, k: i ? 0 : 1 }))); assert.equal(r.cells.length, 1); assert.deepEqual(r.cells[0].slice(2, 6), [2, 1, 0, 0]);
  assert.deepEqual(['Mule Deer (Odocoileus)', 'ELK', 'ANTELOPE', '7. MOOSE', '13. DEER UNKNOWN', 'Owl', 'Moose or elk'].map(kindOf), [0, 1, 2, 3, 0, -1, 1]);
});
test('wildlife: the shipped file has every state', async () => { const j = JSON.parse(await readFile(new URL('../public/wildlife.json', import.meta.url), 'utf8')); for (const s of ['OR', 'ID', 'MT', 'WY', 'MO', 'IA']) assert.ok(j.states[s].cells.length > 300 && j.states[s].cells[0].length === 18, s); });
