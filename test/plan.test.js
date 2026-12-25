import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/plan.js';

// 600 miles due west at 60 mph.
const N = 601, coords = [], cumD = [], cumT = [];
for (let i = 0; i < N; i++) { coords.push([-90 - i * 0.0186, 40]); cumD.push(i * P.MI); cumT.push(i * 60); }
const route = { coords, cumD, cumT, dist: 600 * P.MI };
const T0 = Date.UTC(2026, 11, 22, 14) / 1000; // 08:00 at UTC-6
const near = (a, b, tol = 2) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

// Forecast with snow (cm/h) given by f(t); clear and dry otherwise.
const series = f => {
  const mk = (n, step, div) => {
    const o = { temp: [], precip: [], snow: [], code: [], vis: [], gust: [], prob: [], day: [] };
    for (let i = 0; i < n; i++) {
      o.temp.push(5); o.precip.push(0); o.snow.push(f(T0 + i * step) / div);
      o.code.push(0); o.vis.push(20000); o.gust.push(10); o.prob.push(0); o.day.push(1);
    }
    return o;
  };
  return { m0: T0, m: mk(192, 900, 4), h0: T0, h: mk(168, 3600, 1) };
};

test('plain schedule: 600 mi at 60 mph takes 10 h, and pos inverts eta', () => {
  const s = P.schedule(route, { start: T0 });
  near(s.arrive, T0 + 36000);
  near(s.eta(300 * P.MI), T0 + 18000);
  near(s.pos(T0 + 18000), 300 * P.MI, 5);
});

test('no stop is ever assumed, however long the drive', () => {
  const s = P.schedule(route, { start: T0 + 14 * 3600 });
  assert.equal(s.rests.length, 0);
  near(s.arrive, T0 + 24 * 3600);
  near(P.longestDrive(s), 36000);
});
test('sleeping at a stop shifts everything after it and resets the driving clock', () => {
  const s = P.schedule(route, { start: T0, stops: [{ d: 360 * P.MI, sec: 8 * 3600 }] });
  near(s.eta(360 * P.MI), T0 + 6 * 3600);
  near(s.arrive, T0 + 18 * 3600);
  assert.equal(s.pausedAt(T0 + 10 * 3600), 'stop');
  near(P.longestDrive(s), 6 * 3600);
});
test('hold delays only what lies beyond it', () => {
  const s = P.schedule(route, { start: T0, holds: [{ d: 100 * P.MI, sec: 3600 }] });
  near(s.eta(100 * P.MI), T0 + 6000);
  near(s.eta(110 * P.MI), T0 + 6600 + 3600);
  near(s.arrive, T0 + 39600);
});

test('schedule works from mid-route and with a stop at the current spot', () => {
  const s = P.schedule(route, { start: T0, d0: 550 * P.MI, stops: [{ d: 550 * P.MI, sec: 600 }] });
  near(s.arrive, T0 + 3000 + 600);
});

test('severity', () => {
  const j = o => P.judge({ snow: 0, rain: 0, code: 0, vis: 20000, gust: 0, temp: 10, wet6: 0, ...o });
  assert.equal(j({}).sev, 0);
  assert.equal(j({ snow: 2 }).label, 'Heavy snow');
  assert.equal(j({ code: 67 }).sev, 4);
  assert.equal(j({ vis: 200 }).sev, 4);
  assert.equal(j({ vis: null }).sev, 0);
  assert.equal(j({ gust: 95 }).sev, 3);
  assert.deepEqual([j({ temp: -3, wet6: 1 }).sev, j({ temp: -3, wet6: 1 }).label], [2, 'Possible ice']);
});

test('weather is read at arrival time, and is null past the forecast', () => {
  const wx = series(t => t >= T0 + 7200 && t < T0 + 10800 ? 2 : 0);
  assert.equal(P.weatherAt(wx, T0 + 3600).sev, 0);
  assert.equal(P.weatherAt(wx, T0 + 9000).sev, 3);
  assert.equal(P.weatherAt(wx, T0 + 5e6), null);
});

test('advises waiting out a storm that clears', () => {
  const samples = P.samplePoints(route).map(s => ({ ...s,
    // Heavy snow over mile 100-160 that ends 3.5 h from now; you reach it at 1h40.
    wx: series(t => s.d >= 100 * P.MI && s.d <= 160 * P.MI && t < T0 + 3.5 * 3600 ? 2 : 0) }));
  const a = P.holdAdvice(route, samples, { start: T0 });
  assert.equal(a.storm.peak, 3);
  assert.ok(a.best, 'expected a hold');
  assert.ok(a.best.min >= 90 && a.best.min <= 150, `held ${a.best.min}`);
  assert.equal(a.best.peak, 0);
  assert.ok(a.holdD < 100 * P.MI && a.holdD > 80 * P.MI);
});

test('does not advise waiting when the storm outlasts the wait', () => {
  const samples = P.samplePoints(route).map(s => ({ ...s, wx: series(() => s.d > 100 * P.MI && s.d < 160 * P.MI ? 2 : 0) }));
  assert.equal(P.holdAdvice(route, samples, { start: T0 }).best, null);
});

test('flags a closing window', () => {
  const samples = P.samplePoints(route).map(s => ({ ...s,
    wx: series(t => s.d > 100 * P.MI && s.d < 200 * P.MI ? (t > T0 + 9000 ? 4 : 0.6) : 0) }));
  assert.equal(P.holdAdvice(route, samples, { start: T0 }).worsens, true);
});

test('unknown weather never counts as a good wait', () => {
  const wx = series(() => 2); wx.m = null;
  for (const k in wx.h) wx.h[k] = wx.h[k].slice(0, 4);
  const samples = P.samplePoints(route).map(s => ({ ...s, wx }));
  assert.equal(P.holdAdvice(route, samples, { start: T0 }).best, null);
});

test('alerts apply only inside their area and hours', () => {
  const geometry = { type: 'Polygon', coordinates: [[[-92, 39], [-91, 39], [-91, 41], [-92, 41], [-92, 39]]] };
  const s = P.tagAlerts(P.samplePoints(route), [{ geometry, onset: T0, ends: T0 + 3 * 3600, sig: 'W', phenom: 'WS', name: 'Winter Storm Warning' }]);
  const p = P.alongRoute(s, P.schedule(route, { start: T0 }));
  assert.ok(p.filter(x => x.active.length).every(x => x.lon >= -92 && x.lon <= -91));
  assert.ok(p.some(x => x.sev === 2));
  const late = P.alongRoute(s, P.schedule(route, { start: T0 + 86400 }));
  assert.ok(late.every(x => !x.active.length));
});

test('projection finds distance along and offset from the route', () => {
  const p = P.project(route, [-90 - 50.5 * 0.0186, 40.001]);
  near(p.d, 50.5 * P.MI, 5); near(p.off, 110.6, 1);
  near(P.project(route, [-90 - 50.5 * 0.0186, 40], 45 * P.MI, 60 * P.MI).d, 50.5 * P.MI, 5);
});

test('zones merge dry stretches and name the alert when it sets the severity', () => {
  const p = (d, sev, w, active = []) => ({ d, t: d, sev, w, known: true, active });
  const z = P.zones([p(0, 0, { sev: 0, label: 'Clear' }), p(1, 0, { sev: 0, label: 'Cloudy' }), p(2, 2, { sev: 1, label: 'Gusty' }, [{ name: 'Winter Storm Warning', sig: 'W', phenom: 'WS' }])]);
  assert.deepEqual(z.map(x => x.label), ['Dry', 'Winter Storm Warning']);
});
test('distant fog alone is not rated hazardous', () => {
  const w = { snow: 0, rain: 0, code: 45, vis: 100, gust: 0, temp: 10, wet6: 0 };
  assert.equal(P.judge({ ...w, fine: false }).sev, 2);
  assert.equal(P.judge({ ...w, fine: true }).sev, 4);
});
test('an official warning counts as a storm even when the forecast looks mild', () => {
  const p = [{ d: 0, t: 0, sev: 0, riskSev: 0 }, { d: 1, t: 1, sev: 2, riskSev: 1 }];
  assert.equal(P.nextStorm(p, { start: 0 }).peak, 2);
  assert.equal(P.nextStorm(p, { start: 0 }, { by: 'riskSev' }), null);
});

const pois = [{ d: 90 * P.MI, kind: 'truck', major: true, name: "Love's" }, { d: 92 * P.MI, kind: 'truck', major: false, name: 'Corner gas' },
  { d: 130 * P.MI, kind: 'rest', name: 'Rest area' }, { d: 540 * P.MI, kind: 'truck', major: true, name: 'Flying J' }];
test('dwell curve shows the effect on later driving, and finds when a storm clears', () => {
  const samples = P.samplePoints(route).map(s => ({ ...s, wx: series(t => s.d >= 100 * P.MI && s.d <= 160 * P.MI && t < T0 + 3.5 * 3600 ? 2 : 0) }));
  const c = P.dwellCurve(route, samples, { start: T0 }, 90 * P.MI);
  assert.equal(c[0].peak, 3);
  near(c[4].arrive - c[0].arrive, 7200);
  const b = P.bestDwell(c, 0, 720);
  assert.ok(b.min >= 90 && b.min <= 150 && b.peak === 0, `${b.min}`);
  const sug = P.planStops(route, samples, { start: T0 }, pois, { tank: 9e9 }, P.holdAdvice(route, samples, { start: T0 })).stops;
  assert.deepEqual([sug[0].why, sug[0].poi.name], ['storm', "Love's"]);
});

// 1800 miles at 60 mph with a truck stop every 25 miles and rest areas between.
const long = { coords: [], cumD: [], cumT: [] };
for (let i = 0; i <= 1800; i++) { long.coords.push([-80 - i * 0.0186, 40]); long.cumD.push(i * P.MI); long.cumT.push(i * 60); }
long.dist = 1800 * P.MI;
const along = []; for (let m = 20; m < 1800; m += 25) along.push({ d: m * P.MI, kind: 'truck', major: m % 50 === 20, name: 'T' + m }, { d: (m + 12) * P.MI, kind: 'rest', name: 'R' + m });
const calm = P.samplePoints(long).map(s => ({ ...s, wx: series(() => 0) }));
const check = (route, stops, H = P.HABITS) => {
  let fuel = -H.sinceFuel, wake = -H.sinceSleep;
  for (const s of [...stops].sort((a, b) => a.poi.d - b.poi.d)) {
    if (s.poi.kind === 'truck') { assert.ok(s.poi.d - fuel <= 0.8 * H.tank + 1, `tank stretched ${(s.poi.d - fuel) / P.MI}`); fuel = s.poi.d; }
    if (s.why === 'sleep') { const h = P.modelTime(route, s.poi.d) - wake; assert.ok(h <= 10 * 3600 + 1, `awake ${h / 3600}`); wake = P.modelTime(route, s.poi.d); }
  }
  assert.ok(route.dist - fuel <= 0.9 * H.tank + 1, 'reaches the end on fuel');
  assert.ok(P.modelTime(route, route.dist) - wake <= 10.5 * 3600 + 1, 'reaches the end awake');
};
test('plans fuel near half a tank and 3-6 h sleeps every 8-10 h for the whole trip', () => {
  const { stops, gaps } = P.planStops(long, calm, { start: T0 }, along);
  check(long, stops); assert.equal(gaps.length, 0);
  const sleeps = stops.filter(s => s.why === 'sleep'), fuels = stops.filter(s => s.why === 'fuel');
  assert.equal(sleeps.length, 3);
  assert.ok(sleeps.every(s => s.min === 270), 'usual sleep in calm weather');
  assert.ok(fuels.every(s => s.poi.kind === 'truck') && fuels.length >= 10 && fuels.length <= 16, `${fuels.length} fuel stops`);
});
test('respects miles since fill-up and hours since sleep', () => {
  const H = { ...P.HABITS, sinceFuel: 100 * P.MI, sinceSleep: 7 * 3600 };
  const { stops } = P.planStops(long, calm, { start: T0 }, along, H);
  check(long, stops, H);
  assert.ok(stops[0].poi.d <= 72 * P.MI);
});
test('works around stops already chosen, and warns about long gaps without fuel', () => {
  const mine = [{ d: 110 * P.MI, sec: 900, ref: { kind: 'truck' } }];
  const { stops } = P.planStops(long, calm, { start: T0, stops: mine }, along);
  assert.ok(stops[0].poi.d > 180 * P.MI, 'does not refuel right around a chosen fuel stop');
  const holey = along.filter(p => p.kind === 'rest' || p.d < 300 * P.MI || p.d > 600 * P.MI);
  const g = P.planStops(long, calm, { start: T0 }, holey);
  assert.equal(g.gaps.length, 1);
  assert.ok(g.stops.some(s => s.poi.d > 1500 * P.MI), 'keeps planning after the gap');
});
test('a low tank at the start gives one warning to fill up, never a gap that skips over truck stops', () => {
  const r = { ...long, dist: 313 * P.MI }, pois = [55, 133, 205, 252].map(m => ({ d: m * P.MI, kind: 'truck', major: true, name: 'T' + m }));
  const run = (sinceFuel, more = {}) => P.planStops(r, calm, { start: T0, ...more }, pois, { sinceFuel: sinceFuel * P.MI });
  assert.equal(run(0).gaps.length, 0);
  const near = run(130); // 185 miles by the first stop: past the usual limit, still in reach
  assert.equal(near.gaps.length, 0); assert.equal(near.stops[0].poi.name, 'T55');
  for (const used of [170, 215, 400]) {
    const { gaps, stops } = run(used);
    assert.equal(gaps.length, 1); assert.equal(gaps[0].from, 0); assert.equal(gaps[0].next.name, 'T55');
    assert.ok(Math.abs(gaps[0].used - used * P.MI) < 1);
    assert.deepEqual(stops.map(s => s.poi.name), run(0).stops.map(s => s.poi.name), 'then plans as if full');
  }
  const mine = [{ d: 55 * P.MI, sec: 900, ref: pois[0] }];
  assert.equal(run(130, { stops: mine }).gaps.length, 0, 'a chosen truck stop counts');
  assert.ok(P.planStops(r, calm, { start: T0 }, pois, { sinceFuel: 170 * P.MI, sinceSleep: 7 * 3600 }).stops.some(s => s.why === 'sleep'), 'a low tank does not lose the sleep stop');
});
test('a meal every 4-6 h of driving, open on arrival, sharing a stop when it can', () => {
  const r = { ...long, dist: 700 * P.MI }, food = []; for (let m = 10; m < 700; m += 10) food.push({ id: 'f' + m, kind: 'food', eat: 'fast_food', name: 'F' + m, d: m * P.MI, off: 100 });
  const run = (H, o = {}) => P.planStops(r, calm, { start: T0, ...o }, along, { food, ...H }), meals = x => x.stops.filter(s => s.why === 'meal');
  const got = run({}), m = meals(got);
  assert.equal(m.length, 2);
  let ate = 0; for (const s of m) { const h = (s.poi.d / P.MI - ate) / 60; assert.ok(h >= 4 && h <= 6.01, `${h}`); ate = s.poi.d / P.MI; assert.equal(s.min, 45); }
  assert.ok(m.some(s => got.stops.some(x => x.why !== 'meal' && Math.abs(x.poi.d - s.poi.d) < 2.5 * P.MI)), 'pairs with a planned stop');
  assert.ok(meals(run({ sinceMeal: 5 * 3600 }))[0].poi.d <= 61 * P.MI, 'counts driving already done');
  assert.ok(meals(run({ sinceMeal: 20 * 3600 }))[0].poi.d <= 60 * P.MI, 'overdue means soon');
  assert.ok(meals(run({ open: p => p.kind !== 'food' || p.d > 420 * P.MI }))[0].poi.d > 420 * P.MI, 'skips closed places');
  assert.equal(meals(run({ open: p => p.kind !== 'food' })).length, 0);
  const chosen = [{ d: 300 * P.MI, sec: 2700, ref: { kind: 'food' } }];
  assert.ok(meals(run({}, { stops: chosen })).every(s => s.poi.d > 500 * P.MI), 'works around a chosen meal');
  assert.equal(meals(P.planStops({ ...long, dist: 200 * P.MI }, calm, { start: T0 }, along, { food })).length, 0, 'short drives need none');
});
test('places to eat are grouped by town', () => {
  const at = (m, town) => ({ id: `${m}`, d: m * P.MI, town }), s = P.foodSpots([at(51, 'B'), at(10, 'A'), at(10.5, 'A'), at(50, 'B')]);
  assert.deepEqual(s.map(x => [x.town, x.places.length]), [['A', 2], ['B', 2]]);
});
test('sunrise and first light', () => {
  const t = Date.UTC(2026, 11, 23, 5, 30) / 1000, up = P.nextSunUp(40.92, -98.34, t), dawn = P.nextSunUp(40.92, -98.34, t, -6);
  near(up, Date.UTC(2026, 11, 23, 13, 55) / 1000, 240); // 7:55 AM in Grand Island
  assert.ok(up - dawn > 1500 && up - dawn < 2100);
  assert.ok(P.nextSunUp(40.92, -98.34, up + 60) - up > 86000, 'then tomorrow');
});
test('projection knows which side of the road a rest area is on', () => {
  // Heading west: north is the right-hand side.
  assert.equal(P.project(route, [-90.5, 40.002]).left, false);
  assert.equal(P.project(route, [-90.5, 39.998]).left, true);
});

test('speed chime: 3 s over the margin, every 30 s, quiet at the edge, grace when the limit drops', () => {
  const st = {}, hits = [], run = (from, to, mph, limit) => { for (let t = from; t < to; t++) if (P.speedAlert(st, { mph, limit, t })) hits.push(t); };
  run(0, 20, 80, 70); assert.deepEqual(hits, []); // exactly 10 over is fine
  run(20, 60, 82, 70); assert.deepEqual(hits, [23, 53]);
  run(60, 70, 79, 70); run(70, 72, 82, 70); assert.deepEqual(hits, [23, 53]);
  run(72, 80, 65, 70); hits.length = 0;
  run(80, 100, 70, 70); run(100, 120, 70, 55); assert.deepEqual(hits, [108]);
  hits.length = 0; run(120, 200, 95, null); assert.deepEqual(hits, []);
});

test('terrain tiles: right tile, right pixel, right height', () => {
  const p = P.terrainPixel(-104.9903, 39.7392, 11);
  assert.deepEqual([p.x, p.y], [426, 777]);
  assert.ok(p.i >= 0 && p.i < 256 * 256 * 4 && p.i % 4 === 0);
  assert.equal(P.terrainMeters([134, 73, 128, 255], 0), 1609.5);
});
test('speed level: over, under, and slow only above 30 mph limits', () => {
  assert.deepEqual([[75, 70], [76, 70], [80, 70], [81, 70], [65, 70], [64, 70], [59, 70], [15, 30], [5, 70], [50, null]].map(([v, l]) => P.speedLevel(v, l)), [0, 1, 1, 2, 0, -1, -2, 0, 0, 0]);
});
test('light rain ahead is reported, with its length', () => {
  const p = (mi, rain) => ({ d: mi * P.MI, t: mi * 60, w: { rain, snow: 0, code: 0 } });
  const x = P.nextWet([p(0, 0), p(10, 0), p(20, 0.5), p(30, 1), p(40, 0), p(50, 0)]);
  assert.equal(x.label, 'Light rain'); assert.equal(x.from.d, 20 * P.MI); assert.equal(Math.round(x.lengthM / P.MI), 20);
  assert.equal(P.nextWet([p(0, 0), p(10, 0.1)]), null);
});
test('wind on the car: side, strength, and which station to trust', () => {
  const k = 1.609344, w = (wind, gust, dir) => ({ wind: wind * k, gust: gust * k, dir });
  assert.deepEqual([P.windOnCar(w(30, 45, 0), 270)].map(x => [x.kind, x.level]), [['right', 2]]); // north wind, driving west
  assert.deepEqual([P.windOnCar(w(20, 30, 180), 270)].map(x => [x.kind, x.level]), [['left', 1]]);
  assert.deepEqual([P.windOnCar(w(20, 30, 270), 270)].map(x => [x.kind, x.level]), [['head', 0]]);
  assert.equal(P.windOnCar(w(20, 30, 90), 270).kind, 'tail'); assert.equal(P.windOnCar(w(40, 60, null), 270).level, 2);
  const st = [{ name: 'near, stale', lat: 41, lon: -98, t: 0 }, { name: 'near', lat: 41, lon: -98.1, t: 9000 }, { name: 'far', lat: 43, lon: -98, t: 10000 }];
  assert.equal(P.nearestWind(st, { lat: 41, lon: -98 }, 10000).name, 'near');
});
test('opening hours: everyday formats, overnight, and unknown when unsure', () => {
  const at = (h, day, hm) => P.openAt(h, Date.parse(`2026-12-${20 + day}T${hm}:00Z`) / 1000, 0)?.open ?? null; // Dec 20 2026 is a Sunday
  assert.equal(at('24/7', 3, '03:00'), true);
  assert.equal(at('Mo-Fr 06:00-22:30; Sa 07:00-22:30; Su 07:00-22:00', 2, '23:00'), false);
  assert.equal(at('Mo-Fr 06:00-22:30; Sa 07:00-22:30; Su 07:00-22:00', 0, '21:30'), true);
  assert.equal(at('We-Mo 09:00-20:00', 2, '12:00'), false); assert.equal(at('We-Mo 09:00-20:00', 1, '12:00'), true);
  assert.equal(at('Fr-Su 11:00-15:00,16:30-21:30', 5, '16:00'), false);
  assert.equal(at('10:00-02:00', 3, '01:00'), true); assert.equal(at('10:00-02:00', 3, '03:00'), false);
  assert.equal(at('Mo-Fr 08:00-17:00, Sa 09:00-12:00', 6, '10:00'), true); assert.equal(at('Mo-Sa 08:00-20:00; Su off', 0, '10:00'), false);
  assert.equal(at('Mo-Su,PH 00:00+', 3, '04:00'), true); assert.equal(at('Sa,Su 00:00-01:00,11:00-24:00', 6, '00:30'), true);
  for (const odd of ['', 'sunrise-sunset', 'Apr-Oct 08:00-20:00', 'by appointment']) assert.equal(at(odd, 3, '12:00'), null);
  const x = P.openAt('Mo-Su 06:00-22:00', Date.parse('2026-12-23T23:00Z') / 1000, 0); assert.equal(x.change, Date.parse('2026-12-24T06:00Z') / 1000);
});
test('planner skips a truck stop that will be closed', () => {
  const pois = [100, 110].map(mi => ({ id: mi, kind: 'truck', major: true, name: 'T', d: mi * P.MI })), o = { start: 0, d0: 0, stops: [], pace: 1 }, run = open => P.planStops({ ...route, dist: 300 * P.MI }, [], o, pois, { open }).stops[0]?.poi.id;
  const all = run(() => true); assert.ok(all); assert.notEqual(run(p => p.id !== all), all);
});
test('hours are judged at arrival, counting the stops before', () => {
  const r = { ...route, dist: 500 * P.MI }, pois = [100, 200, 210, 300, 310, 400, 410].map(mi => ({ id: mi, kind: 'truck', major: true, name: 'T', d: mi * P.MI })), seen = [];
  const o = { start: 1000, d0: 0, pace: 1, stops: [{ d: 50 * P.MI, sec: 7200, ref: {} }] };
  const got = P.planStops(r, [], o, pois, { open: (p, t) => { seen.push([p.id, t]); return true; } }).stops;
  assert.ok(seen.every(([mi, t]) => t >= 1000 + mi * 60 + 7200 - 1));
  got.forEach((x, i) => assert.equal(Math.round(x.at), 1000 + x.poi.id * 60 + 7200 + got.slice(0, i).reduce((s, y) => s + y.min * 60, 0)));
});

test('soft speed sounds: a twang on the limit, a falling note when you slip under it', () => {
  const st = {}, hits = [], run = (from, to, mph, limit, busy) => { for (let t = from; t < to; t++) { const k = P.paceSound(st, { mph, limit, t, busy }); if (k) hits.push(k + t); } }, take = () => hits.splice(0);
  run(0, 30, 45, 70); assert.deepEqual(take(), []); // still speeding up: not slow yet
  run(30, 60, 70, 70); assert.deepEqual(take(), ['match31']); run(60, 90, 72, 70); run(90, 120, 70, 70); assert.deepEqual(take(), []); // hovering near it
  run(120, 140, 58, 70); assert.deepEqual(take(), ['slow125']); run(140, 400, 58, 70); assert.deepEqual(take(), []); // once is enough
  run(400, 410, 70, 70); assert.deepEqual(take(), ['match401']); run(410, 440, 55, 70, true); assert.deepEqual(take(), []); // coming up on an exit
  run(500, 540, 70, 70); take(); run(540, 600, 55, 30); run(600, 660, 20, 30); run(660, 700, 58, 70); assert.deepEqual(take(), []); // town, then the limit goes up
});
test('up an on-ramp: the tap waits for the merge directions to finish, but not for long', () => {
  const go = quietAt => { const st = {}, hits = []; for (let t = 0; t < 60; t++) { const k = P.paceSound(st, { mph: Math.min(70, 30 + t * 4), limit: t < 5 ? null : 70, t, busy: t < quietAt }); if (k) hits.push(k + t); } return hits; };
  assert.deepEqual(go(0), ['match11']); assert.deepEqual(go(16), ['match16']); assert.deepEqual(go(40), []);
});
