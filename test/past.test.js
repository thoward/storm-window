import test from 'node:test';
import assert from 'node:assert/strict';
import { beads, cut, stopsMade, daysOf, lengthOf, retrace, stopsBack } from '../lib/past.js';
const KM = 1 / 111.195, t0 = 1.8e9, line = (n, x = -120) => Array.from({ length: n }, (_, i) => [x, 45 + i * KM]);
const drive = (from, n, t) => Array.from({ length: n }, (_, i) => ({ t: t + i * 40, lon: -120, lat: 45 + (from + i) * KM }));
const asRoute = coords => { let d = 0; const cumD = coords.map((p, i) => i ? d += lengthOf([coords[i - 1], p]) : 0); return { coords, cumD, cumT: cumD.map(x => x / 25), dist: d }; };
test('a drive log splits into days at the nights and keeps the stops', () => {
  const a = drive(0, 30, t0), b = drive(29.3, 30, a.at(-1).t + 1500), c = drive(59, 20, b.at(-1).t + 9 * 3600), d = daysOf([...a, ...b, ...c]);
  assert.equal(d.length, 2); assert.equal(d[0].stops.length, 1); assert.equal(d[0].stops[0].sec, 1500); assert.equal(d[1].stops.length, 0); assert.equal(d[1].start, c[0].t);
  assert.equal(daysOf([]).length, 0); assert.equal(daysOf(drive(0, 1, t0)).length, 0);
});
test('a long gap in the signal at road speed is not a stop', () => { const a = drive(0, 10, t0), b = drive(40, 10, a.at(-1).t + 1200); const d = daysOf([...a, ...b]); assert.equal(d.length, 1); assert.equal(d[0].stops.length, 0); });
test('keeps to the old road by asking again wherever the new route strays', async () => {
  const old = [...line(20), ...line(20, -119.8).map(([x, y]) => [x, y + 20 * KM])], asked = []; 
  const r = await retrace(old, async pts => { asked.push(pts); return asRoute(pts.some(p => p.via) ? old : [old[0], [-120.3, 45.2], old.at(-1)]); });
  assert.equal(asked.length, 2); assert.ok(r.off < 10); const v = asked[1].find(p => p.via); assert.equal(v.range, 60); assert.ok(v.bearing >= 0 && !('d' in v));
});
test('a loop is not treated as going nowhere, and a failed second try keeps the first answer', async () => {
  const loop = [...line(12), ...line(12, -119.99).reverse(), [-120, 45]]; let n = 0; await retrace(loop, async p => { if (!n++) assert.equal(p.length, 3); return asRoute(loop); });
  let k = 0; const r = await retrace(line(20), async () => { if (k++) throw new Error('offline'); return asRoute(line(20, -119)); }); assert.ok(r.route && r.off > 2000);
  await assert.rejects(retrace(line(20), async () => { throw new Error('offline'); }));
});
test('going back keeps the stops near the road, in the new order', () => {
  const r = asRoute(line(50).reverse()), s = (name, km, more) => ({ name, lon: -120, lat: 45 + km * KM, d: km * 1000, ...more });
  assert.deepEqual(stopsBack([s('A', 10), s('B', 30), s('Rest', 20, { kind: 'rest' }), s('Night', 25, { night: true }), s('Far', 15, { lon: -119.5 })], r).map(x => x.name), ['B', 'A']); assert.ok(beads(line(10)).length >= 3);
});

test('stops made: long ones and fill-ups count, quick ones are maybes, and a skipped plan is flagged', () => {
  const a = drive(0, 20, t0), wait = s => ({ ...a.at(-1), t: a.at(-1).t + s }), b = drive(19, 20, wait(1500).t + 40), c = drive(38, 20, b.at(-1).t + 240), all = [...a, wait(1500), ...b, ...c], at = (name, km, m) => ({ name, lon: -120, lat: 45 + km * KM, d: km * 1000, ...m });
  const r = stopsMade(all, { planned: [at('Diner', 19.2), at('Museum', 48)], route: asRoute(line(60)) }); assert.deepEqual(r.map(s => [s.name, s.on, !!s.maybe]), [['Diner', true, false], ['', false, true], ['Museum', undefined, false]]); assert.equal(r[2].missed, true);
  assert.deepEqual(stopsMade(all, { sure: Infinity, route: asRoute(line(60)) }).map(s => s.on), [false, false]);
  const q = stopsMade(all, { fills: [{ t: b.at(-1).t + 100, name: 'Shell' }], route: asRoute(line(60)) }); assert.deepEqual(q.map(s => [s.name, s.on]), [['', true], ['Shell', true]]);
  const v = stopsMade(all, { visits: [{ name: 'Fruit stand', lon: -120, lat: 45 + 38 * KM, t: b.at(-1).t + 60 }], route: asRoute(line(60)) }); assert.equal(v[1].name, 'Fruit stand'); assert.equal(v[1].on, true);
  assert.deepEqual(stopsMade([], { planned: [at('X', 1)] }).map(s => s.name), ['X']); assert.equal(stopsMade(all, { planned: [at('Elsewhere', 900)], route: asRoute(line(60)) }).find(s => s.name === 'Elsewhere').on, undefined);
});
test('cutting a route in two keeps every mile and turn', () => {
  const r = { ...asRoute(line(30)), steps: [{ d: 0 }, { d: 5000 }, { d: 20000 }], vias: [] }; r.dur = r.cumT.at(-1); const [a, b] = cut(r, 12500);
  assert.ok(Math.abs(a.dist + b.dist - r.dist) < 1 && Math.abs(a.dur + b.dur - r.dur) < 1); assert.equal(a.steps.length, 2); assert.equal(Math.round(b.steps[0].d), 7500); assert.equal(b.cumD.length, b.coords.length); assert.equal(a.cumD.length, a.coords.length); assert.deepEqual(a.coords.at(-1), b.coords[0]);
});

test('a quick pit stop is noted but left out, and told apart from traffic', () => {
  const a = drive(0, 20, t0), route = asRoute(line(60)), go = lon => stopsMade([...a, { ...a.at(-1), lon, t: a.at(-1).t + 30 }, { ...a.at(-1), lon, t: a.at(-1).t + 260 }, ...drive(20, 20, a.at(-1).t + 300)], { route }).map(s => [s.on, !!s.maybe, !!s.aside]);
  assert.deepEqual(go(-120), [[false, true, false]]); assert.deepEqual(go(-120.002), [[false, true, true]]);
});
