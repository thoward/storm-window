// A trip is a list of days. Each day is a route of its own, and only one of them is being driven.
import { MI, alongRoute, haversine, pointAt, schedule, zones } from './plan.js';
/** The road ahead in the form friends' map draws: color by stretch, weather, trouble and stops. */
export function roadAhead({ route: r, pts, sched, from = 0, stops = [], roads = [], townAt = () => '' }) {
  const segs = [], wx = []; let a = from, next = from + 15 * MI;
  pts.forEach((p, i) => { const end = i === pts.length - 1, b = end ? r.dist : (p.d + pts[i + 1].d) / 2; if (!end && pts[i + 1].sev === p.sev && pts[i + 1].known === p.known) return; if (b > a) segs.push({ a, b, sev: p.known ? p.sev : null }); a = Math.max(a, b); });
  for (const p of pts) if (p.known && p.w && p.d >= next) { wx.push({ lon: p.lon, lat: p.lat, icon: p.w.icon, temp: p.w.temp == null ? null : p.w.temp * 9 / 5 + 32, at: p.t, text: p.w.label, town: (p.town ?? '').split(',')[0] }); next = p.d + Math.max(35 * MI, (r.dist - from) / 30); }
  // Where the car is over time, every five miles or so, standing still at the stops.
  const path = [], step = Math.max(5 * MI, (r.dist - from) / 130), put = (d, t) => { const [lon, lat] = pointAt(r, d), p = pts.reduce((x, y) => !x || Math.abs(y.d - d) < Math.abs(x.d - d) ? y : x, null); path.push({ d: Math.round(d), t: Math.round(t), lon, lat, sev: p?.known ? p.sev : null, icon: p?.w?.icon, temp: p?.w?.temp == null ? null : p.w.temp * 9 / 5 + 32, text: p?.w?.label, town: (p?.town ?? '').split(',')[0] }); };
  for (let d = from; d < r.dist; d += step) put(d, sched.eta(d)); put(r.dist, sched.arrive ?? sched.eta(r.dist)); for (const x of sched.rests ?? []) { put(x.d, x.from); put(x.d, x.to); } path.sort((x, y) => x.t - y.t || x.d - y.d);
  return { id: r.id, segs, wx, roads, path,
    risks: zones(pts).filter(z => z.sev >= 2).slice(0, 20).map(z => ({ lon: z.from.lon, lat: z.from.lat, icon: z.icon, sev: z.sev, at: z.from.t, len: Math.max(0, z.toD - z.from.d), text: z.label, town: z.from.town })),
    stops: stops.filter(s => s.d > from).sort((x, y) => x.d - y.d).map(s => ({ lon: s.lon, lat: s.lat, name: s.name, kind: s.kind, town: s.town ?? townAt(s.d), at: sched.eta(s.d), sec: s.sec, night: s.wake != null || !!s.camp || s.sec >= 2.5 * 3600 })) };
}
const ends = t => ({ a: t.route.coords[0], b: t.route.coords.at(-1) });
/** Is this route the one for that day? Reroutes change the road but not where it's headed. */
export const sameDay = (trip, day) => !!trip?.route && !!day && (trip.day ? trip.day === day.id : haversine([trip.to.lon, trip.to.lat], [day.trip.to.lon, day.trip.to.lat]) < 5000);
/** Rest until hour `h` the next morning: at least six hours, and no lost day after driving through the night. */
export function rest(start, end, h, off) { const gap = ((h * 3600 - (end + off)) % 86400 + 86400) % 86400, night = start != null && Math.floor((start + off) / 86400) !== Math.floor((end + off) / 86400); return gap < 6 * 3600 || gap > 19 * 3600 && night ? 6 * 3600 : gap; }
/** When each day starts and ends. `live` is today's {start, end}; days after it leave at their hour the next morning. `wxOf(day)` gives forecast points for a day. */
export function timeline(list, cur, { live = null, wxOf = () => [], pace = 1 }) {
  let prev = null, began = null; return list.map((d, i) => {
    const t = d.trip, dist = t.route.dist, state = i < cur || d.done ? 'done' : i === cur ? 'now' : 'next', gap = i ? haversine(ends(list[i - 1].trip).b, ends(t).a) : 0, base = { id: d.id, state, dist, wake: d.wake ?? 7, gap: gap > 10 * MI ? gap : 0 };
    if (state === 'done') { prev = d.done?.end ?? prev; began = d.done?.start ?? null; return { ...base, start: d.done?.start ?? d.left ?? null, end: d.done?.end ?? null }; }
    if (state === 'now' && live) { prev = live.end; began = live.start; return { ...base, start: live.start, end: live.end }; }
    const samples = wxOf(d), off = samples.find(s => s.wx)?.wx.off ?? -7 * 3600; if (prev === null) return { ...base, start: null, end: null };
    const start = prev + rest(began, prev, base.wake, off), stops = t.stops.filter(s => s.on !== false && !s.done), sched = schedule(t.route, { start, pace, stops: stops.map(s => ({ d: s.d, sec: s.sec, ...(s.wake != null && { wake: { h: s.wake, off } }) })) }), pts = alongRoute(samples, sched);
    prev = sched.arrive; began = start; const worst = pts.reduce((m, p) => p.known && p.sev > (m?.sev ?? 0) ? p : m, null);
    return { ...base, start, end: sched.arrive, off, endOff: samples.findLast(s => s.wx)?.wx.off ?? off, sev: worst?.sev ?? (pts.some(p => p.known) ? 0 : null), worst: worst ? { icon: worst.w?.icon ?? '⚠️', text: worst.w?.label ?? '', town: worst.town ?? '' } : null, ahead: roadAhead({ route: t.route, pts, sched, stops }) };
  });
}
