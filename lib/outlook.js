// Which day should I go? Scores leaving at every hour for the next two weeks, in several weather models at once.
import { samplePoints, schedule, alongRoute, risk } from './plan.js';
export const MODELS = { ecmwf_ifs025: 'European', gfs_seamless: 'American', gem_seamless: 'Canadian', icon_seamless: 'German' };
export const VARS = { temp: 'temperature_2m', precip: 'precipitation', snow: 'snowfall', code: 'weather_code', vis: 'visibility', gust: 'wind_gusts_10m', wind: 'wind_speed_10m' };
export const outlookPoints = route => samplePoints(route, 0, true);
const mid = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };

/** One place's answer from the weather service, split by model. Models that don't reach that far are left with gaps. */
export function splitModels(r) {
  const h = r.hourly, models = {};
  for (const m of Object.keys(MODELS)) {
    const col = v => h[`${v}_${m}`] ?? [], temp = col(VARS.temp); if (!temp.some(x => x != null)) continue;
    models[m] = { h0: h.time[0], h: { ...Object.fromEntries(Object.entries(VARS).map(([k, v]) => [k, col(v)])), prob: [], day: [] } };
  }
  return { off: r.utc_offset_seconds, models };
}

/** points: outlookPoints with `wx` from splitModels and `town`. Returns one entry an hour, as far as any model sees the whole drive. */
export function outlook(route, points, { from, pace = 1, stops = [], days = 15, extra = null }) {
  const out = [], first = Math.ceil(from / 3600) * 3600;
  for (let t = first; t < first + days * 86400; t += 3600) {
    const sched = schedule(route, { start: t, pace, stops }), runs = [];
    for (const m of Object.keys(MODELS)) {
      const pts = alongRoute(points.map(p => ({ ...p, wx: p.wx?.models[m] })), sched), r = risk(pts, sched, Infinity, 'sev');
      if (r.unknown < 0.5) runs.push({ m, pts, ...r });
    }
    if (!runs.length) continue;
    // The place to worry about: where the models together expect the most trouble.
    let why = null, most = 0;
    points.forEach((p, i) => { const sevs = runs.map(r => r.pts[i]?.sev ?? 0), sum = sevs.reduce((a, b) => a + b, 0); if (sum > most) { most = sum; const top = runs[sevs.indexOf(Math.max(...sevs))].pts[i]; why = { label: top.w.label, icon: top.w.icon, sev: top.sev, town: p.town ?? '', at: top.t, n: sevs.filter(s => s >= 2).length }; } });
    const x = extra?.(sched), sums = runs.map(r => r.sum + (x?.sum ?? 0)), sum = sums.reduce((a, b) => a + b, 0) / sums.length, hi = Math.max(...sums);
    out.push({ t, arrive: sched.arrive, sum, lo: Math.min(...sums), hi, score: (sum + hi) / 2, n: runs.length, haz: runs.filter(r => r.peak >= 3).length, peak: mid(runs.map(r => r.peak)), bad: mid(runs.map(r => r.bad)), game: x?.sec ?? 0, why });
  }
  return out;
}

/** Best leaving hour for each local day, within the hours you'd be willing to leave. */
export function byDay(slots, off, a = 4, b = 12) {
  const days = new Map();
  for (const s of slots) {
    const l = s.t + off, day = Math.floor(l / 86400), h = Math.floor(l % 86400 / 3600); if (h < a || h > b) continue;
    const d = days.get(day) ?? { day, best: s, slots: [] }; d.slots.push(s); if (s.score < d.best.score - 0.05) d.best = s; days.set(day, d);
  }
  return [...days.values()];
}
/** How far to trust it: fewer days out and models that agree. */
export function trust(s, from) {
  const lead = ((s.t + s.arrive) / 2 - from) / 86400, // the middle of the trip, which matters on multi-day ones
    split = s.hi - s.lo > 4 && s.hi > s.lo * 2;
  return s.n < 2 || lead > 9 ? 'rough' : split ? 'split' : lead > 4 ? 'fair' : 'good';
}

/** A trip boiled down to what's worth keeping for next time. */
export function template(trip) {
  if (!trip?.route?.coords?.length || !trip.to) return null;
  const keep = ({ id, osms, major, kind, name, town, lon, lat, d, sec, on, why, night, wake, type, label, score, text, min, ao, wiki, site, off }) => ({ id, osms, major, kind, name, town, lon, lat, d, sec, on: on !== false, why, ...(night && { night, wake }), ...(kind === 'sight' && { checked: true, type, label, score, text, min, ao, wiki, site, off }) });
  return { from: trip.from, to: trip.to, stops: (trip.stops ?? []).filter(s => !s.at).map(keep), avoid: trip.avoid, route: trip.route };
}

/** Two trips end to end, sleeping where the first one stops and leaving at hour `wake` (null: drive straight on). `link` is the drive between them if they don't quite meet. */
export function joinLegs(a, b, { wake = 7, link = null } = {}) {
  const parts = [a.route, link, b.route].filter(Boolean), r = { ...a.route, coords: [], cumD: [], cumT: [], steps: [], vias: [] }; let d0 = 0, t0 = 0; const starts = [];
  for (const p of parts) {
    starts.push(d0); const skip = r.coords.length ? 1 : 0;
    r.coords.push(...p.coords.slice(skip)); r.cumD.push(...p.cumD.slice(skip).map(d => +(d + d0).toFixed(1))); r.cumT.push(...p.cumT.slice(skip).map(t => +(t + t0).toFixed(1)));
    r.steps.push(...p.steps.map(s => ({ ...s, d: +(s.d + d0).toFixed(1) }))); r.vias.push(...(p.vias ?? []).map(v => ({ ...v, d: v.d + d0 })));
    d0 += p.dist; t0 += p.dur;
  }
  const night = { name: a.to.name, lon: a.to.lon, lat: a.to.lat, d: a.route.dist, sec: 9 * 3600, on: true, night: true, wake };
  const stops = [...a.stops, ...(wake === null ? [] : [night]), ...b.stops.map(s => ({ ...s, d: s.d + starts.at(-1) }))].sort((x, y) => x.d - y.d);
  r.dist = +d0.toFixed(1); r.dur = +t0.toFixed(1); r.cumD[r.cumD.length - 1] = r.dist; r.cumT[r.cumT.length - 1] = r.dur;
  r.label = parts.flatMap(p => (p.label ?? '').split(' → ')).filter((x, i, l) => x && x !== l[i - 1]).join(' → '); r.id = `j${Math.random().toString(36).slice(2, 11)}`; r.legEnds = [...stops.map(s => s.d), r.dist];
  return { ...a, to: b.to, stops, avoid: [...(a.avoid ?? []), ...(b.avoid ?? [])], route: r };
}
/** Clock offset at a distance, from whichever forecast point is closest. */
export const offAt = (points, d) => points.reduce((a, p) => Math.abs(p.d - d) < Math.abs(a.d - d) ? p : a).wx?.off ?? 0;

/** Trips tried out or driven, newest first. Exact copies don't pile up. The newest `least` always stay; past that, they go after `days`. */
export function tidyRecent(recent, saved, x, now, { days = 183, least = 20, most = 100 } = {}) {
  const sig = t => JSON.stringify([t.to.lon, t.to.lat, Math.round(t.route.dist), t.route.coords[0], t.stops.map(s => [s.name, Math.round(s.d), s.sec, s.on, s.wake])]), mine = x && sig(x.trip);
  const rest = recent.filter(r => !x || sig(r.trip) !== mine);
  return (x && !saved.some(s => sig(s.trip) === mine) ? [x, ...rest] : rest).filter((r, i) => i < least || now - r.at < days * 86400).slice(0, most);
}
