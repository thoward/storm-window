import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ALERT, gameCall, gameRisk, hotStretches, hour, score } from '../public/wildlife.js';
import { kindOf, squares } from '../lib/wildlife.js';
import { departures, haversine } from '../lib/plan.js';
const MI = 1609.344, at = s => Date.parse(s) / 1000;
// A straight 60-mile road through La Grande's latitude, with a busy patch in the middle.
const coords = Array.from({ length: 61 }, (_, i) => [-118.6 + i * 0.0206, 45.33]), cumD = [0]; for (let i = 1; i < coords.length; i++) cumD.push(cumD[i - 1] + haversine(coords[i - 1], coords[i]));
const route = { id: 'x', coords, cumD, cumT: cumD.map(d => d / 30), dist: cumD.at(-1), steps: [] };
const cell = (lon, lat, deer, elk, dec) => [lon, lat, deer, elk, 0, 0, ...Array.from({ length: 12 }, (_, m) => (m === 11 ? dec : 0))];
const quiet = Array.from({ length: 200 }, (_, i) => cell(-110, 40 + i / 100, 10, 0, 1)), data = { states: { OR: { years: 10, cells: [...quiet, ...[24, 25, 26, 27, 28, 29].map(i => cell(-118.6 + i * 0.0206, 45.331, 40, 20, 20)), cell(-118.4, 45.4, 90, 0, 90)] } } };
test('wildlife: a hot stretch is found on the road, in its season', () => {
  const l = hotStretches(route, data, at('2026-12-24T12:00Z')); assert.equal(l.length, 1); assert.ok(l[0].d > 20 * MI && l[0].end < 34 * MI, JSON.stringify(l));
  assert.deepEqual(hotStretches(route, data, at('2026-06-24T12:00Z')), []); assert.deepEqual(hotStretches(route, null, 0), []);
});
test('wildlife: the hour after dusk is the peak', () => { // La Grande on Dec 24: sunset 4:14 PM Pacific, sunrise 7:32 AM
  const w = s => { const h = hour(45.33, -118.09, at(s)); return `${h.when} ${h.x}`; };
  assert.equal(w('2026-12-24T23:30Z'), 'day 0'); assert.equal(w('2026-12-25T00:30Z'), 'night 1'); assert.equal(w('2026-12-25T01:15Z'), 'peak 2'); assert.equal(w('2026-12-25T02:00Z'), 'night 1.3'); assert.equal(w('2026-12-25T06:00Z'), 'night 1'); assert.equal(w('2026-12-25T15:00Z'), 'night 1.3');
});
const [found] = hotStretches(route, data, at('2026-12-24T12:00Z')), mild = { ...found, level: 1.2 }, bad = { ...found, level: 4 }, peak = at('2026-12-25T01:15Z'), late = at('2026-12-25T06:00Z'), noon = at('2026-12-24T20:00Z');
test('wildlife: ordinary stretches speak only at the peak, the worst all night, none by day', () => {
  const call = (s, d, t, said = new Set()) => gameCall(s, d, t, said), near = mild.d - MI;
  assert.match(call(mild, near, peak), /riskiest time of night/); assert.equal(call(mild, near, late), null); assert.match(call(bad, near, late), /worst stretches in the state/); assert.equal(call(bad, near, noon), null);
  assert.match(call({ ...mild, level: 1.7 }, near, at('2026-12-25T02:00Z')), /one of the riskier times/);
  assert.equal(call(bad, bad.d - 5 * MI, late), null); assert.ok(call(bad, bad.d + 2 * MI, late)); assert.equal(call(bad, bad.end + 1, late), null);
  const said = new Set(); assert.ok(call(bad, near, late, said)); assert.equal(call(bad, bad.d, late, said), null, 'once');
});
test('wildlife: planning avoids bad places at bad times, not the night itself', () => {
  const run = (s, from) => departures(route, [], { extra: x => gameRisk([s], x) }, from, 0)[0], back = 1200; // reaches the stretch about 20 minutes in
  assert.equal(run({ ...mild, level: 1 }, late - back).sum, 0); assert.ok(run(mild, peak - back).sum > run(mild, late - back).sum * 4); assert.ok(run(mild, peak - back).game > 300); assert.equal(run(bad, noon).sum, 0); assert.ok(score(bad, late) >= ALERT);
});
test('wildlife: records become squares', () => {
  const t = Date.parse('2020-12-01T00:00Z'), r = squares([0, 1, 2].map(i => ({ lon: -118, lat: 45, t: t - i * 366 * 86400e3, k: i ? 0 : 1 }))); assert.equal(r.cells.length, 1); assert.deepEqual(r.cells[0].slice(2, 6), [2, 1, 0, 0]);
  assert.deepEqual(['Mule Deer (Odocoileus)', 'ELK', 'ANTELOPE', '7. MOOSE', '13. DEER UNKNOWN', 'Owl', 'Moose or elk'].map(kindOf), [0, 1, 2, 3, 0, -1, 1]);
});
test('wildlife: the shipped file has every state', async () => { const j = JSON.parse(await readFile(new URL('../public/wildlife.json', import.meta.url), 'utf8')); for (const s of ['OR', 'ID', 'MT', 'WY', 'MO', 'IA']) assert.ok(j.states[s].cells.length > 300 && j.states[s].cells[0].length === 18, s); });
