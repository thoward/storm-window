import test from 'node:test';
import assert from 'node:assert/strict';
import { outlook, outlookPoints, splitModels, byDay, trust, template, MODELS } from '../lib/outlook.js';
const n = 201, dist = 800e3, route = { coords: Array.from({ length: n }, (_, i) => [-100 - i * 0.048, 41]), cumD: Array.from({ length: n }, (_, i) => i * 4000), cumT: Array.from({ length: n }, (_, i) => i * 140), dist, dur: 28000, steps: [], legEnds: [dist] };
const T0 = Date.UTC(2026, 11, 23) / 1000, H = 16 * 24, reach = { ecmwf_ifs025: 14, gfs_seamless: 15, gem_seamless: 9, icon_seamless: 6 };
const place = snow => { const hourly = { time: Array.from({ length: H }, (_, i) => T0 + i * 3600) }; for (const m of Object.keys(MODELS)) { const c = f => hourly.time.map((t, i) => i < reach[m] * 24 ? f((t - T0) / 86400, m) : null); Object.assign(hourly, { [`temperature_2m_${m}`]: c(() => -5), [`precipitation_${m}`]: c(() => 0), [`snowfall_${m}`]: c(snow), [`weather_code_${m}`]: c(() => 0), [`wind_gusts_10m_${m}`]: c(() => 10), [`wind_speed_10m_${m}`]: c(() => 5), [`visibility_${m}`]: hourly.time.map(() => null) }); } return splitModels({ utc_offset_seconds: 0, hourly }); };
const run = (snow, o = {}) => outlook(route, outlookPoints(route).map(p => ({ ...p, town: 'X', wx: place(snow) })), { from: T0, ...o });
test('a storm on some days makes the other days win, by local morning', () => {
  const days = byDay(run(d => d >= 3 && d < 5 ? 2 : 0), 0), best = days.reduce((a, b) => b.best.score < a.best.score ? b : a), day = i => days.find(d => d.day === T0 / 86400 + i);
  assert.equal(best.day, T0 / 86400); assert.ok(day(3).best.sum > 20); assert.equal(day(3).best.peak, 3); assert.equal(day(6).best.sum, 0); assert.match(day(3).best.why.label, /snow/i);
  assert.ok(days.every(d => d.slots.every(s => { const h = s.t % 86400 / 3600; return h >= 4 && h <= 12; })));
});
test('models that stop short are left out instead of counted as clear', () => {
  const s = run(() => 0), at = d => s.find(x => x.t === T0 + d * 86400); assert.equal(at(1).n, 4); assert.equal(at(7).n, 3); assert.equal(at(10).n, 2); assert.equal(at(14).n, 1); assert.ok(s.at(-1).arrive <= T0 + 15 * 86400 + 3600);
});
test('disagreement and distance both lower the trust', () => {
  const s = run((d, m) => m === 'gfs_seamless' && d >= 2 && d < 4 ? 2 : 0), at = d => s.find(x => x.t === T0 + d * 86400);
  assert.equal(trust(at(1), T0), 'good'); assert.equal(trust(at(2.5), T0), 'split'); assert.equal(at(2.5).haz, 1); assert.equal(trust(at(6), T0), 'fair'); assert.equal(trust(at(12), T0), 'rough');
});
test('stops push later miles into later weather', () => {
  const storm = d => d >= 0.2 && d < 0.5 ? 2 : 0, a = run(storm)[0], b = run(storm, { stops: [{ d: 400e3, sec: 16 * 3600 }] })[0]; assert.ok(b.sum < a.sum); assert.ok(b.arrive - a.arrive === 16 * 3600);
});
test('a saved trip drops what only mattered that day', () => {
  const t = template({ from: { name: 'A' }, to: { name: 'B' }, route, nav: true, departAt: 5, stops: [{ id: 'x', name: 'Fuel', kind: 'truck', d: 5, sec: 600, done: true, shut: true }, { id: 'tip-1', name: 'Y' }, { name: 'here', at: 99 }, { id: 'z', name: 'Off', on: false }] });
  assert.deepEqual(t.stops.map(s => [s.name, s.on]), [['Fuel', true], ['Y', true], ['Off', false]]); assert.ok(!('done' in t.stops[0]) && !('shut' in t.stops[0]) && !('nav' in t) && !('departAt' in t)); assert.equal(template({ to: {} }), null);
});
test('joined legs line up, with a night between and a morning start', async () => {
  const { joinLegs } = await import('../lib/outlook.js'), { overnight, schedule } = await import('../lib/plan.js'), A = { from: { name: 'A' }, to: { name: 'B', lon: -109.6, lat: 41 }, stops: [{ name: 's1', d: 1000, sec: 60, on: true }], route: { ...route, label: 'I-80' } };
  const B = { to: { name: 'C' }, stops: [{ name: 's2', d: 5000, sec: 60, on: true }], route: { ...route, label: 'I-80 → I-84', steps: [{ d: 10, type: 'turn' }] } }, j = joinLegs(A, B, { wake: 7, link: { ...route, coords: route.coords.slice(0, 2), cumD: [0, 4000], cumT: [0, 140], dist: 4000, dur: 140, label: 'I-80' } });
  assert.equal(j.route.dist, 1604e3); assert.equal(j.route.coords.length, j.route.cumD.length); assert.ok(j.route.cumD.every((d, i, l) => !i || d > l[i - 1])); assert.deepEqual(j.stops.map(s => [s.name, s.d]), [['s1', 1000], ['B', 800e3], ['s2', 809e3]]);
  assert.equal(j.route.steps[0].d, 804010); assert.equal(j.route.label, 'I-80 → I-84'); assert.equal(j.to.name, 'C'); assert.equal(j.route.legEnds.length, 4); assert.equal(A.stops.length, 1);
  assert.deepEqual(joinLegs(A, B, { wake: null }).stops.map(s => s.name), ['s1', 's2']);
  assert.equal(overnight(20 * 3600, { h: 7, off: 0 }), 11 * 3600); assert.equal(overnight(3 * 3600, { h: 7, off: 0 }), 6 * 3600); assert.equal(overnight(20 * 3600, { h: 7, off: -7 * 3600 }), 18 * 3600); assert.equal(overnight(9.5 * 3600, { h: 7, off: 0 }), 6 * 3600);
  const s = schedule(j.route, { start: 10 * 3600, stops: [{ d: 800e3, sec: 1, wake: { h: 7, off: 0 } }] }); assert.equal(s.rests[0].to % 86400, 7 * 3600);
});

test('recent trips: no duplicates of saved or recent ones, and old ones expire', async () => {
  const { tidyRecent: remember } = await import('../lib/outlook.js'), t = (n, on = true) => ({ to: { lon: 1, lat: 1 }, route, stops: [{ name: n, d: 5, sec: 60, on }] }), x = (id, n, at) => ({ id, at, trip: t(n) }), day = 86400;
  assert.deepEqual(remember([x('a', 'A', 100 * day)], [], x('b', 'A', 101 * day), 101 * day).map(r => r.id), ['b']);
  assert.deepEqual(remember([], [x('s', 'A', 0)], x('b', 'A', 0), 0), []); assert.equal(remember([], [x('s', 'A', 0)], { id: 'c', at: 0, trip: t('A', false) }, 0).length, 1);
  const many = Array.from({ length: 25 }, (_, i) => x(`t${i}`, `N${i}`, (200 - i) * day)); assert.equal(remember(many, [], null, 210 * day).length, 25); assert.equal(remember(many, [], null, 500 * day).length, 20); assert.equal(remember(many, [], null, 500 * day)[0].id, 't0');
});
