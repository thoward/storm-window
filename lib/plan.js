// Shared trip maths: when you reach each point, what the weather is doing then,
// and whether waiting helps. Pure functions; runs in the browser and in node.
// Units: metres, seconds, unix time, metric weather. Display converts to US units.

export const MI = 1609.344;
export const SEV = ['Clear', 'Minor', 'Slow down', 'Hazardous', 'Severe'];
const WEIGHT = [0, 0.2, 2, 7, 20]; // risk per hour driven at each severity

const lerp = (a, b, f) => a + (b - a) * f;

/** Index i such that arr[i] <= x < arr[i+1], clamped to a valid segment. */
export function seg(arr, x) {
  let lo = 0, hi = arr.length - 2;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (arr[m] <= x) lo = m; else hi = m - 1;
  }
  return Math.max(0, lo);
}
function interp(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  if (x >= xs.at(-1)) return ys.at(-1);
  const i = seg(xs, x), w = xs[i + 1] - xs[i];
  return w ? lerp(ys[i], ys[i + 1], (x - xs[i]) / w) : ys[i + 1];
}
export const modelTime = (route, d) => interp(route.cumD, route.cumT, d);
export function pointAt(route, d) {
  const { cumD, coords } = route;
  const i = seg(cumD, d), w = cumD[i + 1] - cumD[i];
  const f = w ? Math.min(1, Math.max(0, (d - cumD[i]) / w)) : 0;
  return [lerp(coords[i][0], coords[i + 1][0], f), lerp(coords[i][1], coords[i + 1][1], f)];
}
export function haversine(a, b) {
  const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}
export function bearing(a, b) {
  const r = Math.PI / 180, dl = (b[0] - a[0]) * r;
  const y = Math.sin(dl) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}

/** Closest point on the route to p (and which side of the road p is on), searching only distances in [from, to]. */
export function project(route, p, from = 0, to = Infinity) {
  const { coords, cumD } = route;
  const kx = 111320 * Math.cos(p[1] * Math.PI / 180), ky = 110574;
  let best = { off: Infinity, d: from, i: 0, left: false };
  for (let i = from > 0 ? seg(cumD, from) : 0; i < coords.length - 1 && cumD[i] <= to; i++) {
    const ax = (coords[i][0] - p[0]) * kx, ay = (coords[i][1] - p[1]) * ky;
    const bx = (coords[i + 1][0] - p[0]) * kx, by = (coords[i + 1][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const f = l2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0;
    const off = Math.hypot(ax + f * dx, ay + f * dy);
    if (off < best.off) best = { off, d: lerp(cumD[i], cumD[i + 1], f), i, left: dy * ax - dx * ay > 0 };
  }
  return best;
}

/** Forecast points: 5 mi apart for the next 100 mi, 10 mi to 300 mi, then 30 mi.
 *  The grid is measured back from the destination, so it stays put as you move or reroute. */
export function samplePoints(route, d0 = 0, coarse = false) {
  const g = 5 * MI, out = [];
  const add = d => { const [lon, lat] = pointAt(route, d); out.push({ d, lon, lat }); };
  add(d0);
  for (let k = Math.ceil((route.dist - d0) / g) - 1; k > 0; k--) {
    const d = route.dist - k * g, ahead = d - d0;
    const every = coarse ? 8 : ahead < 100 * MI ? 1 : ahead < 300 * MI ? 2 : 6;
    if (k % every === 0) add(d);
  }
  if (route.dist - out.at(-1).d > 500) add(route.dist);
  return out;
}

/** How long an overnight lasts when you get there at t and leave at hour h, local time. At least `min`, however late you got in.
 *  Getting in during the few hours after h means you drove all night: rest `min` rather than losing a day. */
export function overnight(t, { h, off, min = 6 * 3600 }) {
  const gap = ((h * 3600 - (t + off)) % 86400 + 86400) % 86400; return gap < min || gap > 19 * 3600 ? min : gap;
}
/** Walk the trip on the wall clock.
 *  opts: start, d0, pace (multiplier on routing time), stops/holds [{d, sec}]. Nothing is assumed:
 *  the only pauses are the ones passed in. Returns knots; a pause is two knots at the same distance. */
export function schedule(route, opts) {
  const { start, d0 = 0, pace = 1, stops = [], holds = [] } = opts;
  const pauses = [...stops.map(s => ({ ...s, kind: 'stop' })), ...holds.map(h => ({ ...h, kind: 'hold' }))]
    .filter(p => p.d >= d0 - 1 && p.sec > 0).map(p => ({ ...p, d: Math.min(route.dist, Math.max(d0, p.d)) })).sort((a, b) => a.d - b.d);
  const nodes = [...pauses.map(p => p.d), route.dist];
  for (let d = Math.ceil((d0 + 1) / (10 * MI)) * 10 * MI; d < route.dist; d += 10 * MI) nodes.push(d);
  nodes.sort((a, b) => a - b);

  let t = start, d = d0, pi = 0;
  const knots = [{ d, t }], rests = [];
  for (const nd of nodes) {
    if (nd > d) { t += (modelTime(route, nd) - modelTime(route, d)) * pace; d = nd; knots.push({ d, t }); }
    while (pi < pauses.length && pauses[pi].d <= d + 0.5) {
      const p = pauses[pi++], sec = p.wake ? overnight(t, p.wake) : p.sec;
      rests.push({ ...p, sec, from: t, to: t + sec });
      t += sec; knots.push({ d, t, pause: p.kind });
    }
  }
  const ds = knots.map(x => x.d), ts = knots.map(x => x.t);
  return {
    knots, rests, arrive: t, start, d0,
    /** Arrival time at distance x (before any pause there). */
    eta(x) {
      if (x <= d0) return start;
      let lo = 0, hi = ds.length - 1;
      // Half a metre of slack, so a stop exactly here reports arrival, never departure.
      while (lo < hi) { const m = (lo + hi) >> 1; if (ds[m] >= x - 0.6) hi = m; else lo = m + 1; }
      if (ds[lo] <= x || lo === 0) return ts[lo];
      return lerp(ts[lo - 1], ts[lo], (x - ds[lo - 1]) / (ds[lo] - ds[lo - 1]));
    },
    pos: time => interp(ts, ds, time),
    pausedAt: time => { const i = ts.findIndex(x => x > time); return i > 0 && knots[i].pause || null; },
  };
}

// ---- weather ----

const FREEZE = { 56: 3, 57: 4, 66: 3, 67: 4 };
const over = (v, steps) => steps.reduce((n, s) => v >= s ? n + 1 : n, 0);

/** Conditions at one forecast point at unix time t. null when outside the forecast. */
export function weatherAt(s, t) {
  if (!s) return null;
  let r = null;
  const hi = Math.round((t - s.h0) / 3600), H = s.h;
  if (s.m) {
    const i = Math.round((t - s.m0) / 900), M = s.m;
    if (i >= 0 && i < M.temp.length && M.temp[i] != null) {
      const j = Math.min(M.temp.length - 1, Math.max(0, Math.ceil((t - s.m0) / 900))); // sums cover the 15 min before
      r = { rain: (M.precip[j] ?? 0) * 4, snow: (M.snow[j] ?? 0) * 4, code: M.code[i], vis: M.vis[i], gust: M.gust[i], wind: M.wind?.[i], dir: M.dir?.[i], temp: M.temp[i], fine: true };
    }
  }
  if (hi < 0 || hi >= H.temp.length || H.temp[hi] == null) { if (!r) return null; }
  else if (!r) {
    const j = Math.min(H.temp.length - 1, Math.max(0, Math.ceil((t - s.h0) / 3600)));
    r = { rain: H.precip[j] ?? 0, snow: H.snow[j] ?? 0, code: H.code[hi], vis: H.vis[hi], gust: H.gust[hi], wind: H.wind?.[hi], dir: H.dir?.[hi], temp: H.temp[hi], fine: false };
  }
  const c = Math.min(H.temp.length - 1, Math.max(0, hi));
  r.prob = H.prob[c]; r.day = H.day[c];
  r.wet6 = 0;
  for (let i = Math.max(0, c - 5); i <= c; i++) r.wet6 += H.precip[i] ?? 0;
  return Object.assign(r, judge(r));
}

const RAIN = [0.2, 2.5, 7.6, 25]; // mm/h; the usual light, moderate and heavy cutoffs
/** Driving severity 0-4 plus the dominant reason. */
export function judge(w) {
  const c = [];
  const add = (sev, label, icon) => { if (sev > 0) c.push({ sev, label, icon }); };
  if (FREEZE[w.code]) add(FREEZE[w.code], w.code === 57 || w.code === 67 ? 'Heavy freezing rain' : 'Freezing rain', '🧊');
  const storm = w.code >= 95;
  if (storm) add(w.code >= 96 ? 4 : 3, w.code >= 96 ? 'Thunderstorm, hail' : 'Thunderstorm', '⛈️');
  const sn = over(w.snow, [0.1, 0.5, 1.5, 3]); // cm/h
  add(sn, ['', 'Light snow', 'Snow', 'Heavy snow', 'Very heavy snow'][sn], '🌨️');
  if (!sn && !FREEZE[w.code]) {
    const rn = over(w.rain, RAIN);
    add(rn, ['', 'Light rain', 'Rain', 'Heavy rain', 'Torrential rain'][rn], '🌧️');
  }
  const gu = over(w.gust ?? 0, [56, 72, 93, 113]); // km/h: 35, 45, 58, 70 mph
  add(gu, ['', 'Gusty', 'Strong gusts', 'Damaging gusts', 'Extreme gusts'][gu], '💨');
  if (w.vis != null) {
    // Fog forecasts days ahead are guesswork, so fog alone tops out at "slow down" there.
    const vi = Math.min(w.fine === false ? 2 : 4, 4 - over(w.vis, [300, 800, 1600, 5000]));
    add(vi, ['', 'Haze', 'Low visibility', 'Very low visibility', 'Near-zero visibility'][vi], '🌫️');
  }
  if (w.temp != null && w.temp <= 0.5 && w.wet6 >= 0.3) add(2, 'Possible ice', '🧊');
  c.sort((a, b) => b.sev - a.sev);
  const sky = w.code >= 3 ? ['Cloudy', '☁️'] : w.code >= 1 ? ['Partly cloudy', w.day ? '⛅' : '☁️'] : ['Clear', w.day ? '☀️' : '🌙'];
  return { sev: c[0]?.sev ?? 0, label: c[0]?.label ?? sky[0], icon: c[0]?.icon ?? sky[1], also: c.slice(1).map(x => x.label) };
}

// ---- NWS alerts ----

const SHORT_FUSE = new Set(['TO', 'SV', 'SQ', 'DS', 'EW', 'FF']);
const TOP = new Set(['TO', 'SQ', 'EW', 'BZ', 'IS', 'DS']);
const BAD = new Set(['SV', 'FF', 'WS', 'LE', 'HW', 'HU']);
export function alertLevel(p) {
  if (p.sig === 'W') return TOP.has(p.phenom) ? 3 : BAD.has(p.phenom) ? 2 : 1;
  return p.sig === 'Y' ? 1 : 0;
}
function inRing(pt, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
export function inGeometry(pt, g) {
  if (!g) return false;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some(p => inRing(pt, p[0]) && !p.slice(1).some(h => inRing(pt, h)));
}
/** Attach to each sample the alerts whose area contains it. */
export function tagAlerts(samples, alerts) {
  for (const s of samples) s.alerts = alerts.filter(a => inGeometry([s.lon, s.lat], a.geometry));
  return samples;
}
export const activeAlerts = (s, t) => (s.alerts ?? []).filter(a => t >= a.onset && t <= a.ends);

/** Weather at every sample at the moment you arrive there. */
export function alongRoute(samples, sched) {
  return samples.filter(s => s.d >= sched.d0 - 1).map(s => {
    const t = sched.eta(s.d), w = weatherAt(s.wx, t), al = activeAlerts(s, t);
    const top = al.reduce((m, a) => Math.max(m, alertLevel(a)), 0);
    const fast = al.reduce((m, a) => SHORT_FUSE.has(a.phenom) ? Math.max(m, alertLevel(a)) : m, 0);
    const base = w?.sev ?? 0;
    return { ...s, t, w, active: al, known: !!w, riskSev: Math.max(base, fast), sev: Math.max(base, top) };
  });
}

/** Risk of a stretch: severity-weighted hours behind the wheel. */
export function risk(points, sched, toD = Infinity, by = 'riskSev') {
  let sum = 0, peak = 0, unknown = 0, bad = 0;
  for (let i = 0; i < points.length && points[i].d <= toD; i++) {
    const a = points[Math.max(0, i - 1)].d, b = points[Math.min(points.length - 1, i + 1)].d;
    const lo = i ? (a + points[i].d) / 2 : points[i].d, hi = i < points.length - 1 ? (b + points[i].d) / 2 : points[i].d;
    const hrs = Math.max(0, hi - lo) / (60 * MI);
    if (!points[i].known) unknown += hrs;
    sum += WEIGHT[points[i][by]] * hrs;
    if (points[i][by] >= 2) bad += hrs;
    peak = Math.max(peak, points[i][by]);
  }
  return { sum, peak, unknown, bad };
}

/** Group consecutive points into weather zones for lists and map labels. */
export function zones(points) {
  const out = [];
  points.forEach((p, i) => {
    const byAlert = p.sev > (p.w?.sev ?? 0), dry = p.sev === 0 && p.known;
    const label = byAlert ? p.active.reduce((a, b) => alertLevel(b) > alertLevel(a) ? b : a).name : p.w?.label ?? 'Beyond forecast';
    const key = dry ? 'dry' : p.sev + '|' + label;
    const next = points[i + 1];
    let z = out.at(-1);
    if (!z || z.key !== key) out.push(z = { key, sev: p.sev, label: dry ? 'Dry' : label, icon: byAlert ? '⚠️' : p.w?.icon ?? '❔', from: p, pts: [], alerts: new Set() });
    z.pts.push(p);
    z.toD = next ? next.d : p.d; z.toT = next ? next.t : p.t;
    p.active.forEach(a => z.alerts.add(a.name));
  });
  return out;
}

/** First stretch ahead at severity >= min; gaps under 25 mi are bridged.
 *  by 'sev' counts every official warning; 'riskSev' only what waiting could dodge. */
export function nextStorm(points, sched, { min = 2, withinSec = Infinity, by = 'sev' } = {}) {
  const i = points.findIndex(p => p[by] >= min);
  if (i < 0 || points[i].t - sched.start > withinSec) return null;
  let last = i;
  for (let j = i + 1; j < points.length; j++) {
    if (points[j].d - points[last].d > 25 * MI) break;
    if (points[j][by] >= min) last = j;
  }
  const span = points.slice(i, last + 1), worst = span.reduce((a, b) => b[by] > a[by] ? b : a);
  const after = points[Math.min(points.length - 1, last + 1)];
  return { from: points[i], to: after, worst, peak: worst[by], lengthM: after.d - points[i].d };
}

/** What's falling, whatever else is going on. null when dry. */
export function wetName(w) {
  if (!w) return null;
  if (FREEZE[w.code]) return 'Freezing rain';
  const sn = over(w.snow, [0.1, 0.5, 1.5]), rn = over(w.rain, RAIN);
  return sn ? ['Light snow', 'Snow', 'Heavy snow'][sn - 1] : rn ? ['Light rain', 'Rain', 'Heavy rain', 'Torrential rain'][rn - 1] : null;
}
/** Water on the road, as road crews put it. Worth a warning at any temperature. */
const WATER = /standing water|\bflood(ed|ing)?\b(?! (watch|insurance))|high water|water (on|over|across) (the )?(road|highway|roadway|pavement)|hydroplan|ponding/i;
/** Next stretch of rain or snow of any strength; dry gaps under 15 mi are bridged. */
export function nextWet(points) {
  const i = points.findIndex(p => wetName(p.w)); if (i < 0) return null;
  let last = i;
  for (let j = i + 1; j < points.length && points[j].d - points[last].d <= 15 * MI; j++) if (wetName(points[j].w)) last = j;
  const amount = p => (p.w?.rain ?? 0) + (p.w?.snow ?? 0) * 3, worst = points.slice(i, last + 1).reduce((a, b) => amount(b) > amount(a) ? b : a);
  const after = points[Math.min(points.length - 1, last + 1)];
  return { from: points[i], to: after, worst, label: wetName(worst.w), lengthM: after.d - points[i].d };
}

/** Would waiting before the storm help? Tries holds of 0-5 h just short of it. */
export function holdAdvice(route, samples, opts, { maxHours = 5, withinSec = 8 * 3600 } = {}) {
  const base = schedule(route, opts), pts = alongRoute(samples, base);
  const storm = nextStorm(pts, base, { withinSec, by: 'riskSev' });
  if (!storm) return { storm: null };
  const holdD = Math.max(base.d0, storm.from.d - 8 * MI);
  const toD = Math.min(route.dist, storm.to.d + 60 * MI);
  const curve = [];
  for (let m = 0; m <= maxHours * 60; m += 15) {
    const s = schedule(route, { ...opts, holds: [...(opts.holds ?? []), { d: holdD, sec: m * 60 }] });
    const p = alongRoute(samples, s).filter(x => x.d >= holdD - 1);
    const r = risk(p, s, toD);
    curve.push({ min: m, risk: r.sum, peak: r.peak, unknown: r.unknown, cost: r.sum + 0.6 * m / 60 });
  }
  const ok = curve.filter(c => c.unknown === 0);
  const best = ok.reduce((a, b) => b.cost < a.cost ? b : a, curve[0]);
  const helps = best.min > 0 && best.peak < curve[0].peak && best.risk < 0.6 * curve[0].risk;
  const worsens = !helps && curve.slice(1, 9).every(c => c.risk > curve[0].risk * 1.15);
  return { storm, holdD, holdT: base.eta(holdD), curve, best: helps ? best : null, worsens };
}

/** Score leaving at each hour from `from`. */
export function departures(route, samples, opts, from, hours = 48) {
  const out = [];
  for (let h = 0; h <= hours; h++) {
    const start = h ? Math.ceil(from / 3600) * 3600 + (h - 1) * 3600 : from;
    const s = schedule(route, { ...opts, start }), r = risk(alongRoute(samples, s), s, Infinity, 'sev');
    const x = opts.extra?.(s); if (x) r.sum += x.sum; // risk that isn't weather, such as animals after dark
    out.push({ start, arrive: s.arrive, ...r, game: x?.sec ?? 0 });
  }
  return out;
}

/** Height of the sun in degrees, good to a fraction of a degree. */
export function sunAltitude(lat, lon, t) {
  const R = Math.PI / 180, n = t / 86400 - 10957.5, g = (357.529 + 0.98560028 * n) * R, L = 280.459 + 0.98564736 * n;
  const l = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * R, e = 23.439 * R, dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const ha = (280.46062 + 360.98564737 * n + lon) * R - ra;
  return Math.asin(Math.sin(lat * R) * Math.sin(dec) + Math.cos(lat * R) * Math.cos(dec) * Math.cos(ha)) / R;
}
/** Next time after t the sun climbs past alt: -0.833 is sunrise, -6 is first light. null if not within a day or so. */
export function nextSunUp(lat, lon, t, alt = -0.833) {
  for (let x = t, was = sunAltitude(lat, lon, t); x < t + 90000; x += 60) { const a = sunAltitude(lat, lon, x + 60); if (was < alt && a >= alt) return x + 60; was = a; }
  return null;
}

// ---- stops ----

const LONG = 2.5 * 3600; // a stop this long counts as sleep

/** What a stop of each length at distance d does to the rest of the drive.
 *  opts.stops should leave out the stop being tried. */
export function dwellCurve(route, samples, opts, d, { maxHours = 12, step = 30 } = {}) {
  const out = [];
  for (let min = 0; min <= maxHours * 60; min += step) {
    const s = schedule(route, { ...opts, stops: [...(opts.stops ?? []), { d, sec: min * 60 }] });
    const pts = alongRoute(samples, s).filter(p => p.d > d);
    const r = pts.length ? risk(pts, s, Infinity, 'sev') : { sum: 0, peak: 0, bad: 0, unknown: 0 };
    const worst = pts.reduce((a, b) => !a || b.sev > a.sev ? b : a, null);
    const x = opts.extra?.(s, d); if (x) r.sum += x.sum;
    out.push({ min, ...r, game: x?.sec ?? 0, worst, arrive: s.arrive, leave: s.eta(d) + min * 60 });
  }
  return out;
}
/** Best length between lo and hi minutes: less risk is worth waiting for, time for its own sake is not. */
export function bestDwell(curve, lo, hi) {
  const ok = curve.filter(c => c.min >= lo && c.min <= hi), cost = c => c.sum + 0.3 * c.min / 60;
  return ok.length ? ok.reduce((a, b) => cost(b) < cost(a) - 1e-9 ? b : a) : null;
}
/** Longest time at the wheel between sleeps, in seconds of driving. */
export function longestDrive(sched) {
  let run = 0, max = 0;
  sched.knots.forEach((k, i) => {
    if (!i) return;
    const dt = k.t - sched.knots[i - 1].t;
    if (k.pause) { if (dt >= LONG) run = 0; } else max = Math.max(max, run += dt);
  });
  return max;
}

export const HABITS = {
  tank: 215 * MI, // full range
  fuelAim: 0.55, fuelMax: 0.8, // refuel around half a tank; never plan past 80% used
  sleepFrom: 8 * 3600, sleepAim: 9 * 3600, sleepBy: 10 * 3600, sleepMin: 180, sleepMax: 360, sleepUsual: 270, // minutes asleep
  mealFrom: 4 * 3600, mealAim: 5 * 3600, mealBy: 6 * 3600, mealMin: 45, sinceMeal: 0, food: [], // a proper meal every 4-6 h of driving
  open: () => true,
  fuelMin: 15, sinceFuel: 0, sinceSleep: 0, // metres and driving seconds already used when the plan starts
};
const RANK = p => p.kind === 'truck' ? (p.major ? 0 : 1.2) : /turn ?out|pull|weigh|chain|parking area/i.test(p.name ?? '') ? 3 : 0.6;
/** A full set of optional stops for the rest of the trip: fuel, sleep, and waiting out a storm.
 *  Works around stops already in opts.stops ([{d, sec, ref:{kind}}]). Nothing here joins the trip until chosen.
 *  Returns {stops: [{poi, min, why}], gaps: [{from, to, used, next}]}. A gap means: fill up by `from`, because the next
 *  truck stop (none if next is undefined) is out of safe range. used is how far the tank has already gone by then. */
export function planStops(route, samples, opts, pois, habits = {}, advice = null) {
  const H = { ...HABITS, ...habits }, out = [], gaps = [], d0 = opts.d0 ?? 0;
  const all = [...(opts.stops ?? [])], sched = () => schedule(route, { ...opts, stops: all });
  const free = p => !all.some(s => Math.abs(s.d - p.d) < 1500);
  // H.open(place, arrival) rules out places that will be closed when you get there.
  const pick = (lo, hi, aim, ok, w = 35 * MI) => { const s = sched(); return pois.filter(p => p.d >= Math.max(lo, d0 + 1000) && p.d <= hi && ok(p) && free(p) && H.open(p, s.eta(p.d)))
    .reduce((a, b) => { const c = Math.abs(b.d - aim) / w + RANK(b); return !a || c < a.c ? { p: b, c } : a; }, null)?.p; };
  const add = (poi, min, why) => { all.push({ d: poi.d, sec: min * 60, ref: poi }); all.sort((a, b) => a.d - b.d); out.push({ poi, min, why }); };
  const truck = p => p.kind === 'truck', any = () => true;

  if (advice?.best) {
    const s = advice.storm.from.d, p = pick(s - 80 * MI, s - 2 * MI, s - 10 * MI, any);
    if (p) add(p, advice.best.min, 'storm');
  }
  const T = d => modelTime(route, d) * (opts.pace ?? 1);
  const distAt = t => { const k = t / (opts.pace ?? 1); return k >= route.cumT.at(-1) ? Infinity : interp(route.cumT, route.cumD, k); };
  let at = d0, fuel = d0 - H.sinceFuel, wake = T(d0) - H.sinceSleep;
  for (let guard = 0; guard < 120; guard++) {
    let fMax = fuel + H.fuelMax * H.tank; const sBy = distAt(wake + H.sleepBy);
    // On the last leg a bit more of the tank is fine; the destination has gas.
    const needFuel = route.dist > fuel + 0.9 * H.tank, needSleep = T(route.dist) - wake > H.sleepBy + 1800;
    // The next place to fuel, whether already chosen or not. A little past the usual limit beats having no stop at all.
    const s0 = needFuel && sched(), first = needFuel ? [...all.filter(s => truck(s.ref ?? {})).map(s => ({ d: s.d, poi: s.ref, mine: true })),
      ...pois.filter(p => truck(p) && free(p) && H.open(p, s0.eta(p.d))).map(p => ({ d: p.d, poi: p }))]
      .filter(x => x.d > at + 1000).reduce((a, b) => !a || b.d < a.d ? b : a, null) : null;
    if (first && first.d > fMax && first.d <= fuel + 0.9 * H.tank) fMax = first.d;
    if (needFuel && fuel < at - 1 && !(first && first.d <= fMax)) {
      // Too little left in the tank to reach it: fill up here, and plan the rest from full.
      gaps.push({ from: at, to: first?.d ?? route.dist, used: at - fuel, next: first?.poi });
      fuel = at; continue;
    }
    // Take the next chosen stop into account if it comes in time.
    const next = all.find(s => s.d > at + 1);
    if (next && (!needFuel || next.d <= fMax) && (!needSleep || next.d <= sBy)) {
      at = next.d; if (truck(next.ref ?? {})) fuel = at; if (next.sec >= LONG) wake = T(at); continue;
    }
    if (!needFuel && !needSleep) break;
    const sleepLo = distAt(wake + H.sleepFrom);
    if (needSleep && sleepLo <= (needFuel ? fMax : Infinity)) {
      // Sleeping at a rest area is fine only if fuel is still in reach afterwards.
      const ok = p => truck(p) || !needFuel || pois.some(x => truck(x) && x.d > p.d + 1500 && x.d <= fMax);
      const lo = Math.max(at, sleepLo), hi = Math.min(sBy, needFuel ? fMax : Infinity);
      const p = pick(lo, hi, distAt(wake + H.sleepAim), ok) ?? pick(at + 1000, hi, lo, ok);
      if (p) {
        const c = dwellCurve(route, samples, { ...opts, stops: all }, p.d, { maxHours: H.sleepMax / 60 });
        // The usual length, unless a bit more or less dodges bad weather.
        const cost = x => x.sum + 0.3 * Math.abs(x.min - H.sleepUsual) / 60;
        add(p, c.filter(x => x.min >= H.sleepMin).reduce((a, b) => cost(b) < cost(a) ? b : a).min, 'sleep');
        at = p.d; wake = T(at); if (truck(p)) fuel = at; continue;
      }
      wake = T(Math.min(sBy, route.dist)) - H.sleepFrom; // nowhere to sleep here; look again a bit later
      if (!needFuel) { at = Math.min(sBy, route.dist); continue; }
    }
    if (!needFuel) break;
    const aim = fuel + H.fuelAim * H.tank, p = pick(Math.max(at + 1000, aim - 30 * MI), fMax, aim, truck) ?? pick(at + 1000, fMax, aim, truck);
    if (p) { add(p, H.fuelMin, 'fuel'); at = fuel = p.d; continue; }
    // Even a full tank doesn't safely reach the next truck stop: say so, and refuel there.
    gaps.push({ from: at, to: first?.d ?? route.dist, used: 0, next: first?.poi });
    if (!first) break;
    if (!first.mine) add(first.poi, H.fuelMin, 'fuel');
    at = fuel = first.d;
  }
  // Meals last, so they can share a stop that's already planned.
  let ate = T(d0) - H.sinceMeal;
  for (let guard = 0; H.food.length && guard < 40; guard++) {
    const had = all.find(s => s.ref?.kind === 'food' && T(s.d) > ate + 1 && T(s.d) <= ate + H.mealBy);
    if (had) { ate = T(had.d); continue; }
    if (T(route.dist) - ate <= H.mealFrom + 1800) break;
    const lo = Math.max(d0 + 1000, distAt(ate + H.mealFrom)), hi = Math.max(distAt(ate + H.mealBy), lo + 40 * MI), aim = Math.max(distAt(ate + H.mealAim), lo);
    const s = sched(), ok = H.food.filter(p => p.d >= lo && p.d <= hi && H.open(p, s.eta(p.d)) && H.open(p, s.eta(p.d) + H.mealMin * 60));
    const cost = p => Math.abs(p.d - aim) / (60 * MI) + (p.off ?? 0) / 4000 + (p.eat === 'cafe' ? 0.4 : 0) - (all.some(x => Math.abs(x.d - p.d) < 2.5 * MI) ? 0.7 : 0)
      - 0.03 * Math.min(10, ok.filter(x => Math.abs(x.d - p.d) < 2 * MI).length);
    const p = ok.map(p => ({ p, c: cost(p) })).reduce((a, b) => !a || b.c < a.c ? b : a, null)?.p;
    if (p) { add(p, H.mealMin, 'meal'); ate = T(p.d); } else ate = Math.max(ate, T(d0) - H.mealFrom) + 3600; // nothing open around then; look further on
  }
  // Arrival times count the suggested stops that come before.
  const plan = sched();
  return { stops: out.map(x => ({ ...x, at: plan.eta(x.poi.d) })).sort((a, b) => a.poi.d - b.poi.d), gaps };
}

/** Lay Wyoming's I-80 report along a route. Mileposts count up from the Utah line; neighbours that say the same are joined. */
export function placeReport(route, list) {
  const cross = lon => { for (let i = 1; i < route.coords.length; i++) { const [a, b] = [route.coords[i - 1], route.coords[i]]; if ((a[0] - lon) * (b[0] - lon) < 0 && a[1] > 40.95 && a[1] < 41.45) return route.cumD[i - 1] + (route.cumD[i] - route.cumD[i - 1]) * (lon - a[0]) / (b[0] - a[0]); } return null; };
  const utah = cross(-111.0468), neb = cross(-104.0531); if (utah === null && neb === null) return [];
  const west = utah !== null && neb !== null ? utah > neb : route.coords.at(-1)[0] < route.coords[0][0], L = 402.8, sign = west ? -1 : 1;
  const at = utah !== null && neb !== null ? m => utah + (neb - utah) * m / L : utah !== null ? m => utah + sign * m * MI : m => neb - sign * (L - m) * MI;
  const out = [];
  for (const s of list) {
    if (s.dir && s.dir !== (west ? 'W' : 'E')) continue;
    const [a, b] = [at(s.from), at(s.to)].sort((x, y) => x - y), d = Math.max(0, a), end = Math.min(route.dist, b); if (end - d < 200) continue;
    // Only where the route is really on I-80.
    if (!/\bI[ -]?80\b/.test(route.steps.findLast(x => x.d <= (d + end) / 2)?.ref ?? '')) continue;
    out.push({ ...s, d, end, serious: s.level >= 3 || /limited vis|blowing|black ice|drift/i.test(s.text) || WATER.test(s.text) });
  }
  out.sort((a, b) => a.d - b.d);
  return joinSame(out);
}
/** Neighbours that say the same become one. */
function joinSame(out) {
  return out.reduce((all, s) => {
    const p = all.at(-1);
    if (p && p.road === s.road && p.text === s.text && p.level === s.level && p.advisory === s.advisory && p.restriction === s.restriction && s.d - p.end < 3000) { p.end = Math.max(p.end, s.end); p.at = Math.min(p.at ?? s.at, s.at ?? p.at); } else all.push({ ...s });
    return all;
  }, []);
}

/** Which states with a road report feed the route touches. Rough boxes: the reports' own lines decide the rest. */
export function reportStates(route) {
  const inside = { UT: ([x, y]) => x > -114.06 && x < -109.03 && y > 36.99 && y < 42.01 && !(x > -111.04 && y > 41.01), ID: ([x, y]) => x > -117.25 && x < -111.04 && y > 41.99 && y < 49.01, OR: ([x, y]) => x > -124.7 && x < -116.9 && y > 41.99 && y < 46.3,
    ...Object.fromEntries(Object.entries({ NE: [-104.06, 39.99, -95.3, 43.01], KS: [-102.06, 36.98, -94.58, 40.01], IA: [-96.65, 40.37, -90.13, 43.51], MO: [-95.78, 35.98, -89.09, 40.62], SD: [-104.06, 42.47, -96.43, 45.95], ND: [-104.06, 45.93, -96.55, 49.01], MN: [-97.25, 43.49, -89.48, 49.4], WI: [-92.9, 42.49, -86.8, 47.1], IL: [-91.52, 36.96, -87.49, 42.51] }).map(([k, b]) => [k, ([x, y]) => x > b[0] && x < b[2] && y > b[1] && y < b[3]])) };
  return Object.keys(inside).filter(k => route.coords.some(inside[k]));
}
/** Road numbers the route uses, as text. */
export const routeRoads = route => [...new Set(route.steps.flatMap(s => (s.ref ?? '').match(/\d+/g) ?? []))];
/** Lay Utah's, Idaho's and Oregon's reports along a route, by the line each one covers and the road's number. */
export function place511(route, list) {
  const out = [];
  const refAt = d => (route.steps.findLast(x => x.d <= d)?.ref ?? '').match(/\d+/g) ?? [];
  const box = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of route.coords) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  for (const { line, ...s } of list) for (const l of line) {
    let a = Infinity, b = -Infinity;
    for (let i = 1; i < l.length; i++) {
      const n = Math.max(1, Math.ceil(haversine(l[i - 1], l[i]) / 800));
      for (let k = i > 1 ? 1 : 0; k <= n; k++) {
        const p = [lerp(l[i - 1][0], l[i][0], k / n), lerp(l[i - 1][1], l[i][1], k / n)];
        if (p[0] < box[0] - 0.02 || p[0] > box[2] + 0.02 || p[1] < box[1] - 0.02 || p[1] > box[3] + 0.02) continue;
        const at = project(route, p); // the lines are drawn coarsely, so allow some distance but insist on the same road
        if (at.off < 1500 && refAt(at.d).includes(s.num)) { a = Math.min(a, at.d); b = Math.max(b, at.d); }
      }
    }
    if (b - a < 500) continue;
    // The two directions report separately. Keep both when the road doesn't clearly run that way.
    const p = pointAt(route, a), q = pointAt(route, b), ns = /[NS]/.test(s.dir), run = ns ? (q[1] - p[1]) * 110574 : (q[0] - p[0]) * 111320 * Math.cos(p[1] * Math.PI / 180);
    if (s.dir && Math.abs(run) > 0.25 * haversine(p, q) && (/[NE]/.test(s.dir) ? run < 0 : run > 0)) continue;
    out.push({ ...s, d: a, end: b, serious: s.level >= 3 || !!s.restriction && !/^carry/i.test(s.restriction) && /traction|chain/i.test(s.restriction) || /limited vis|low vis|blowing|black ice|drift/i.test(`${s.text} ${s.advisory}`) || WATER.test(`${s.text} ${s.advisory}`) });
  }
  // A US or state route sharing the interstate's name for a while often really runs beside it: there, the interstate's own report is the one that counts.
  const main = out.filter(s => /^I-/.test(s.road) && s.level), beside = s => !/^I-/.test(s.road) && main.reduce((sum, m) => sum + (m.state === s.state ? Math.max(0, Math.min(m.end, s.end) - Math.max(m.d, s.d)) : 0), 0) > (s.end - s.d) / 2;
  const kept = out.filter(s => !beside(s)).sort((x, y) => x.d - y.d || y.level - x.level);
  return joinSame(kept);
}

/** Group places to eat into towns or exits, so a list shows one line for each. */
export function foodSpots(food) {
  const out = [];
  for (const p of [...food].sort((a, b) => a.d - b.d)) {
    const s = out.at(-1);
    if (s && p.d - s.places.at(-1).d < (p.town && p.town === s.places.at(-1).town ? 3 : 1.5) * MI && p.d - s.from < 5 * MI) s.places.push(p); else out.push({ from: p.d, places: [p] });
  }
  return out.map(s => {
    const n = {}; s.places.forEach(p => { if (p.town) n[p.town] = (n[p.town] ?? 0) + 1; });
    return { id: s.places[0].id, d: s.places[s.places.length >> 1].d, town: Object.keys(n).sort((a, b) => n[b] - n[a])[0] ?? '', places: s.places };
  });
}

// ---- speed ----

/** Decide when to chime for speeding. Call on every GPS fix; keeps its memory in st.
 *  Needs 3 s over the margin, allows 8 s to slow down after the limit drops, repeats every 30 s. */
export function speedAlert(st, { mph, limit, t, margin = 10 }) {
  if (limit !== st.limit) { if (limit && st.limit && limit < st.limit) st.grace = t + 8; st.limit = limit; st.since = null; }
  if (!limit || !margin || mph == null) { st.since = null; st.over = false; return false; }
  // Once alerting, it clears only 3 mph below the trigger, so hovering at the edge doesn't nag.
  st.over = mph > limit + margin - (st.over ? 3 : 0);
  if (!st.over) { st.since = null; st.last = null; return false; }
  st.since ??= t;
  if (t - st.since < 3 || t < (st.grace ?? 0) || (st.last != null && t - st.last < 30)) return false;
  st.last = t; return true;
}

/** The softer speed sounds: 'match' as you settle on the limit, 'slow' when you've drifted well under it, or null.
 *  Slow counts only after you've been up to this limit's speed, so ramps, towns and a limit going up stay quiet. `busy` holds it back near turns and while something's talking. */
export function paceSound(st, { mph, limit, t, busy = false }) {
  if (limit !== st.limit) { st.limit = limit; st.been = false; st.under = st.on = null; }
  if (!limit || mph == null) { st.under = st.on = null; return null; }
  const d = mph - limit; if (Math.abs(d) >= 4) st.ready = true; if (Math.abs(d) <= 5) { st.been = true; st.told = false; }
  st.on = Math.abs(d) <= 1 ? st.on ?? t : null; st.under = d <= -10 && mph >= 25 && limit >= 45 ? st.under ?? t : null;
  // If something's talking, as it often is after a merge, wait up to 12 s for it while you hold the speed.
  if (st.on != null && st.ready && t - st.on >= 1 && (!busy || t - st.on > 12)) { st.ready = false; if (!busy && !(t - st.matched < 60)) { st.matched = t; return 'match'; } }
  if (st.under != null && st.been && !st.told && !busy && t - st.under >= 5) { st.told = true; if (!(t - st.slowed < 120)) { st.slowed = t; return 'slow'; } }
  return null;
}

/** How far off the limit: 1 or 2 when over by 5 or 10 mph, -1 or -2 when under. Slow only counts above 30 mph limits. */
export function speedLevel(mph, limit) {
  if (!limit || mph == null) return 0;
  const d = mph - limit;
  if (d > 5) return d > 10 ? 2 : 1;
  return limit > 30 && mph >= 10 && d < -5 ? (d < -10 ? -2 : -1) : 0;
}

// ---- opening hours ----
const WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
/** Read OpenStreetMap hours ("Mo-Fr 06:00-22:00; Sa 07:00-14:00; Su off") into minutes open per weekday.
 *  null for anything unusual (seasons, sunset, special dates): unknown beats wrong. */
export function parseHours(text) {
  const s = String(text ?? '').replace(/"[^"]*"/g, '').trim(); if (!s) return null;
  const days = Array.from({ length: 7 }, () => null);
  // "Mo-Fr 08:00-17:00, Sa 09:00-12:00" is two rules; "Sa,Su 09:00-12:00" is one.
  for (let rule of s.replace(/(\d|off|closed|\+),\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)\b)/g, '$1;').split(';')) {
    rule = rule.trim(); if (!rule || /^(PH|SH)[\s,]/.test(rule) && !/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/.test(rule)) continue;
    const m = rule.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:\s*[-,]\s*)?)*)\s*:?\s*(24\/7|off|closed|[\d:,\s+-]+)$/); if (!m) return null;
    const on = new Set(), list = m[1].replace(/\s/g, '');
    for (const part of list.split(',').filter(x => x && !/PH|SH/.test(x))) {
      const [a, b = a] = part.split('-').map(x => WEEK.indexOf(x)); if (a < 0 || b < 0) return null;
      for (let d = a; ; d = (d + 1) % 7) { on.add(d); if (d === b) break; }
    }
    if (!list) for (let d = 0; d < 7; d++) on.add(d);
    let open = [];
    if (m[2] === '24/7') open = [[0, 1440]];
    else if (!/off|closed/.test(m[2])) for (const r of m[2].split(',')) {
      const t = r.trim().match(/^(\d{1,2}):(\d\d)\s*(?:-\s*(\d{1,2}):(\d\d)\+?|\+)$/); if (!t) return null;
      const a = +t[1] * 60 + +t[2]; let b = t[3] ? +t[3] * 60 + +t[4] : 1440; if (b <= a) b += 1440; open.push([a, b]);
    }
    on.forEach(d => { days[d] = open; });
  }
  return days.some(Boolean) ? days.map(d => d ?? []) : null;
}
/** Is a place open at unix time t, where the clock is off seconds from UTC? {open, change: when that flips} or null if unknown. */
export function openAt(text, t, off) {
  const days = parseHours(text); if (!days) return null;
  const is = x => { const l = x + off, m = (l % 86400) / 60, d = (Math.floor(l / 86400) + 4) % 7; return days[d].some(([a, b]) => m >= a && m < b) || days[(d + 6) % 7].some(([, b]) => m + 1440 < b); };
  const open = is(t); let change = null;
  for (let x = Math.ceil(t / 300) * 300; x < t + 3 * 86400; x += 300) if (is(x) !== open) { change = x; break; }
  return { open, change };
}

/** What the wind does to a car. dir is where it blows from, heading where the car points; speeds in km/h.
 *  level 1 or 2 when gusts push sideways past 25 or 40 mph, or blow past 45 or 58 mph from anywhere. */
export function windOnCar({ wind, gust, dir }, heading) {
  const top = Math.max(wind ?? 0, gust ?? 0) / 1.609344, a = dir == null || heading == null ? null : (dir - heading) * Math.PI / 180;
  const side = a === null ? null : Math.sin(a), cross = side === null ? 0 : Math.abs(side) * top;
  const kind = side === null ? '' : Math.abs(side) >= 0.5 ? (side > 0 ? 'right' : 'left') : Math.cos(a) > 0 ? 'head' : 'tail';
  return { cross, kind, level: cross >= 40 || top >= 58 ? 2 : cross >= 25 || top >= 45 ? 1 : 0 };
}
/** Best station to trust: near and recent. null when none is close or fresh enough. */
export function nearestWind(stations, p, t) {
  const cost = s => haversine([s.lon, s.lat], [p.lon, p.lat]) / 1000 + Math.max(0, t - s.t) / 60 * 0.5;
  return stations.filter(s => t - s.t < 80 * 60 && haversine([s.lon, s.lat], [p.lon, p.lat]) < 48e3).reduce((a, b) => !a || cost(b) < cost(a) ? b : a, null);
}

/** Which terrain tile, and which pixel in it, covers a place. */
export function terrainPixel(lon, lat, z) {
  const n = 256 * 2 ** z, r = lat * Math.PI / 180;
  const X = Math.floor((lon + 180) / 360 * n), Y = Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n);
  return { x: X >> 8, y: Y >> 8, i: ((Y & 255) * 256 + (X & 255)) * 4 };
}
/** Terrarium tiles pack meters above sea level into red, green and blue. */
export const terrainMeters = (px, i) => px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768;

/** When would you have to leave to catch a place? ok(t) says if it's worth arriving at time t (null: unknown).
 *  shift: seconds to move your arrival, negative is earlier. {ok, latest (how much later still works), shift (smallest change that works)} */
export function catchIt(ok, eta, { earliest = -6 * 3600, latest = 6 * 3600, step = 900 } = {}) {
  const good = s => ok(eta + s) !== false;
  if (good(0)) { let s = 0; while (s + step <= latest && good(s + step)) s += step; return { ok: true, latest: s + step > latest ? null : s, shift: 0 }; }
  for (let s = step; s <= Math.max(latest, -earliest); s += step) { if (-s >= earliest && good(-s)) return { ok: false, latest: null, shift: -s }; if (s <= latest && good(s)) return { ok: false, latest: null, shift: s }; }
  return { ok: false, latest: null, shift: null };
}
/** Stops already planned on this stretch, with a new place slotted in, so a detour isn't measured as if they were skipped. */
export const keepStops = (stops, a, b, p) => [...(stops ?? []).filter(s => s.on !== false && !s.done && !s.at && !s.noRoute && s.d > a && s.d < b && s.id !== p.id), p].sort((x, y) => x.d - y.d).map(({ lon, lat }) => ({ lon, lat }));
/** Compare a route through a place with the plain route: extra time and distance, and where you leave the highway.
 *  Only the part off the highway counts, so small timing differences over the shared miles don't add up. */
export function detourOf(route, via, a, b) {
  const on = c => { const p = project(route, c, Math.max(0, a - 500), b + 500); return p.off <= 90 ? p.d : null; };
  let i = 0, k = via.coords.length - 1, exit = a, back = b;
  for (; i < via.coords.length; i++) { const d = on(via.coords[i]); if (d === null) break; exit = Math.max(exit, d); }
  for (; k > i; k--) { const d = on(via.coords[k]); if (d === null) break; back = Math.min(back, d); }
  let v0 = via.cumD[Math.max(0, i - 1)]; const v1 = via.cumD[Math.min(via.cumD.length - 1, k + 1)];
  // Ramps run beside the highway for a while: the turn is the ramp just before the roads part.
  const s = via.steps.findLast(s => s.type === 'off ramp' && s.d <= v0 + 800 && s.d > v0 - 3000) ?? via.steps.find(s => s.d > v0 - 800 && !['depart', 'arrive', 'continue', 'new name', 'notification'].includes(s.type)) ?? null;
  if (s && s.d < v0) { const d = on(pointAt(via, s.d)); if (d !== null) { exit = d; v0 = s.d; } }
  return { sec: Math.max(0, modelTime(via, v1) - modelTime(via, v0) - (modelTime(route, back) - modelTime(route, exit))), dist: Math.max(0, v1 - v0 - (back - exit)), exit, step: s };
}

/** Speed limit changes of 10 mph or more: [{d, from, to, steps}] from [{a, b, mph}] spans in meters.
 *  A drop is placed at its first sign and gives the lowest limit it steps down to; a rise is placed at its last sign.
 *  Map data has gaps and blips a few yards long, so short ones are smoothed over and nothing is guessed across a long gap. */
export function limitChanges(spans, { min = 10, gap = 1609, blip = 240, near = 1000 } = {}) {
  const join = l => { const out = []; for (const s of l) { const p = out.at(-1); if (p && p.mph === s.mph && s.a - p.b < gap) p.b = s.b; else out.push({ ...s }); } return out; };
  const known = join(spans.filter(s => s.mph)), l = join(known.filter((s, i) => i === 0 || i === known.length - 1 || s.b - s.a >= blip)), out = [];
  for (let i = 1; i < l.length; i++) {
    const from = l[i - 1].mph, down = l[i].mph < from; if (l[i].a - l[i - 1].b >= gap) continue;
    let j = i; while (l[j + 1] && l[j + 1].mph < l[j].mph === down && l[j + 1].a - l[j].a < near && l[j + 1].a - l[j].b < gap) j++;
    if (Math.abs(l[j].mph - from) >= min) out.push({ d: down ? l[i].a : l[j].a, from, to: l[j].mph, steps: down && j > i }); i = j;
  }
  return out;
}

/** What to say about road work or a crash ahead, or null. `said` remembers it: early at 5 miles, again at 1 mile when a lane is closed. */
export function workCall(w, d, said, { turnBefore = false } = {}) {
  const left = (w.d - d) / 1609.344, k = `${w.roads?.[0]}|${w.text}|${Math.round((w.lon ?? 0) * 500)}|${Math.round((w.lat ?? 0) * 500)}`, lanes = !!w.note && !/shoulder/.test(w.note) && !w.closed, big = lanes || w.closed || w.kind === 'crash';
  if (left <= 0 || left > 5) return null;
  const what = w.closed ? 'Road closure reported' : w.kind === 'crash' ? 'Crash reported' : w.kind === 'incident' ? 'Incident reported' : 'Road work', move = w.keep && !w.maybe && !turnBefore ? w.keep : null;
  const miles = left < 0.75 ? 'half a mile' : left < 1.25 ? 'one mile' : `${Math.round(left * 2) / 2} miles`, note = w.maybe ? `possible ${w.note.replace(/^a lane closed$/, 'lane closure').replace(/ closed$/, ' closure')}` : w.note;
  if (left <= 1.1 && lanes && !w.maybe && said.has(k) && !said.has(`${k}|near`)) {
    said.add(`${k}|near`); return `${note[0].toUpperCase()}${note.slice(1)} in ${miles}.${move ? ` Move ${move}.` : ''}${w.stop ? ' Be ready to stop.' : ''}`;
  }
  if (said.has(k) || left > (big ? 5 : 2)) return null;
  said.add(k); if (left <= 1.5) said.add(`${k}|near`);
  return `${what} in ${miles}${w.note && !w.closed ? `, ${note}` : ''}.${move ? ` Move ${move} when you can.` : ''}${w.stop && !w.maybe ? ' Be ready to stop.' : ''}`;
}

/** Some pull-offs open from one side of a freeway only. Compares the general direction over 20 miles, because mountain roads wind. */
export function reachable(route, place) {
  if (place.way === undefined) return true;
  const { d } = project(route, [place.lon, place.lat]), a = pointAt(route, Math.max(0, d - 10 * MI)), b = pointAt(route, Math.min(route.dist, d + 10 * MI));
  return Math.abs((bearing(a, b) - place.way + 540) % 360 - 180) < 90;
}
