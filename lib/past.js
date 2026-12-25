// Trips that are over: turning a drive log into days and stops, and driving an old road again, either way round.
import { bearing, haversine, pointAt, project } from './plan.js';

const HOUR = 3600, ll = p => [p.lon, p.lat], gapOf = (a, b) => haversine(ll(a), ll(b));
/** A drive log cut into days wherever the car stood `night` hours or more. A stop is eight minutes or more without getting anywhere. */
export function daysOf(points, { night = 5 * HOUR, stop = 480 } = {}) {
  const out = []; let day = null;
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    const q = day?.pts.at(-1), idle = q ? p.t - q.t : 0, still = q && gapOf(q, p) < 3000 && gapOf(q, p) / Math.max(1, idle) < 2.5;
    if (!q || (idle >= night && still)) out.push(day = { pts: [p], stops: [] });
    else { if (idle >= stop && still) { const s = day.stops.at(-1); if (s && gapOf(s, q) < 600) s.sec = p.t - s.t; else day.stops.push({ lon: q.lon, lat: q.lat, t: q.t, sec: idle, out: ll(p) }); } day.pts.push(p); }
  }
  return out.filter(d => d.pts.length > 1 && lengthOf(d.pts.map(ll)) > 1000).map(d => ({ ...d, start: d.pts[0].t, end: d.pts.at(-1).t }));
}
export const lengthOf = line => line.reduce((s, p, i) => i ? s + haversine(line[i - 1], p) : 0, 0);
/** Points along a line about every `step` meters, each with the way it's heading. */
export function beads(line, step = 2000) {
  const out = []; let since = step, d = 0;
  for (let i = 0; i < line.length - 1; i++) { if (since >= step) { out.push({ lon: line[i][0], lat: line[i][1], d, bearing: bearing(line[i], line[i + 1]) }); since = 0; } const m = haversine(line[i], line[i + 1]); since += m; d += m; }
  return out;
}
/** Directions that keep to a road already driven. `ask(points)` finds a route; wherever it strays, it's asked again to pass through there.
 *  `mid` are places to stop, each with `d` along the line. */
export async function retrace(line, ask, { mid = [], near = 2000, tries = 5 } = {}) {
  const all = beads(line), size = lengthOf(line), a = { lon: line[0][0], lat: line[0][1] }, b = { lon: line.at(-1)[0], lat: line.at(-1)[1] }, via = x => ({ lon: x.lon, lat: x.lat, d: x.d, via: true, bearing: Math.round(x.bearing), range: 60 });
  let hold = mid.map(m => ({ lon: m.lon, lat: m.lat, d: m.d })); if (gapOf(a, b) < 1000 && size > 4000 && !hold.length) hold = [via(all[all.length >> 1])]; // out and back again
  let best = null, off = Infinity;
  for (let i = 0; i < tries; i++) {
    let r; try { r = await ask([a, ...hold.sort((x, y) => x.d - y.d).map(({ d, ...p }) => p), b]); } catch (e) { if (best) break; throw e; }
    const worst = all.map(x => ({ x, m: project(r, [x.lon, x.lat]).off })).reduce((p, q) => q.m > p.m ? q : p); if (worst.m < off) { best = r; off = worst.m; } if (worst.m < near) break; hold.push(via(worst.x));
  }
  return { route: best, off };
}
/** The stops of an old trip that still make sense going the other way. Rest areas usually serve one side only, and nights are planned fresh. */
export const stopsBack = (stops, route) => stops.filter(s => s.kind !== 'rest' && !s.night).map(s => { const p = project(route, [s.lon, s.lat]); return { ...s, d: p.d, off: undefined, away: p.off }; }).filter(s => s.away < 1500 && s.d > 500 && s.d < route.dist - 500).map(({ away, ...s }) => s).sort((a, b) => a.d - b.d);
/** Where a leg really stopped: the drive log, matched with what was planned, the fill-ups and the places tapped along the way.
 *  What was planned stays, marked `missed` if it was driven past. Anything else that isn't sure is off and marked `maybe`, for the driver to look over.
 *  `sure` is how long an unplanned stop must be to count: a recording is made of its stops, while a trip that was built keeps to its plan (Infinity). */
export function stopsMade(points, { planned = [], fills = [], visits = [], route, sure = 480 } = {}) {
  const pts = [...points].sort((a, b) => a.t - b.t); if (pts.length < 2) return planned;
  const found = [], left = planned.filter(s => s.on !== false), far = (a, b) => haversine(ll(a), ll(b)), during = (s, t, slack) => t > s.t - slack && t < s.t + s.sec + slack;
  for (const s of daysOf(pts, { stop: 120, night: Infinity }).flatMap(d => d.stops)) { const p = found.at(-1); if (p && far(p, s) < 900 && s.t - p.t - p.sec < 1200) p.sec = s.t + s.sec - p.t; else found.push({ ...s }); }
  // A fill-up is a stop however quick it was.
  for (const f of fills) { if (found.some(s => during(s, f.t, 900))) continue; const p = pts.reduce((a, b) => Math.abs(b.t - f.t) < Math.abs(a.t - f.t) ? b : a); if (Math.abs(p.t - f.t) < 1200) found.push({ lon: p.lon, lat: p.lat, t: p.t, sec: 300 }); }
  const ends = [pts[0], pts.at(-1)], out = found.filter(s => !ends.some(e => far(e, s) < 800)).map(s => {
    const fill = fills.find(f => during(s, f.t, 900)), seen = visits.find(v => far(v, s) < 1200 && during(s, v.t, 600)), i = left.map((q, k) => [far(q, s), k]).filter(([m]) => m < 1500).sort((a, b) => a[0] - b[0])[0]?.[1], plan = i == null ? null : left.splice(i, 1)[0], aside = route && Math.max(project(route, ll(s)).off, s.out ? project(route, s.out).off : 0) > 80, ok = !!(plan || fill || seen || s.sec >= sure); // a quick pit stop is noted, and left out unless the driver wants it
    return { ...(plan ?? { kind: fill ? 'gas' : seen?.kind ?? 'place', lon: seen?.lon ?? s.lon, lat: seen?.lat ?? s.lat, name: seen?.name || fill?.name || '', town: seen?.town || fill?.town || '' }), t: s.t, sec: Math.round(s.sec), on: ok, ...(!ok && { maybe: true, ...(aside && { aside: true }) }) };
  });
  const passed = left.map(s => !ends.some(e => far(e, s) < 3000) && pts.some(p => far(p, s) < 3000) ? { ...s, missed: true } : s);
  return [...out, ...passed, ...planned.filter(s => s.on === false)].map(s => ({ ...s, d: route ? project(route, ll(s)).d : s.d })).sort((a, b) => a.d - b.d);
}
/** A route in two at `d` meters: what was driven, and what's still to come. */
export function cut(route, d) {
  const at = pointAt(route, d), i = route.cumD.findIndex(x => x > d), k = (d - route.cumD[i - 1]) / (route.cumD[i] - route.cumD[i - 1] || 1), t = route.cumT[i - 1] + k * (route.cumT[i] - route.cumT[i - 1]), id = () => `c${Math.random().toString(36).slice(2, 11)}`, r1 = x => +x.toFixed(1);
  return [
    { ...route, id: id(), coords: [...route.coords.slice(0, i), at], cumD: [...route.cumD.slice(0, i), d], cumT: [...route.cumT.slice(0, i), t], dist: d, dur: t, steps: route.steps.filter(s => s.d < d), vias: (route.vias ?? []).filter(v => v.d < d), legEnds: [d] },
    { ...route, id: id(), coords: [at, ...route.coords.slice(i)], cumD: [0, ...route.cumD.slice(i).map(x => r1(x - d))], cumT: [0, ...route.cumT.slice(i).map(x => r1(x - t))], dist: r1(route.dist - d), dur: r1(route.dur - t), steps: route.steps.filter(s => s.d >= d).map(s => ({ ...s, d: r1(s.d - d) })), vias: (route.vias ?? []).filter(v => v.d >= d).map(v => ({ ...v, d: v.d - d })), legEnds: [r1(route.dist - d)] },
  ];
}
