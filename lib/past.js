// Trips that are over: turning a drive log into days and stops, and driving an old road again, either way round.
import { bearing, haversine, project } from './plan.js';

const HOUR = 3600, ll = p => [p.lon, p.lat], gapOf = (a, b) => haversine(ll(a), ll(b));
/** A drive log cut into days wherever the car stood `night` hours or more. A stop is eight minutes or more without getting anywhere. */
export function daysOf(points, { night = 5 * HOUR, stop = 480 } = {}) {
  const out = []; let day = null;
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    const q = day?.pts.at(-1), idle = q ? p.t - q.t : 0, still = q && gapOf(q, p) < 3000 && gapOf(q, p) / Math.max(1, idle) < 2.5;
    if (!q || (idle >= night && still)) out.push(day = { pts: [p], stops: [] });
    else { if (idle >= stop && still) { const s = day.stops.at(-1); if (s && gapOf(s, q) < 600) s.sec = p.t - s.t; else day.stops.push({ lon: q.lon, lat: q.lat, t: q.t, sec: idle }); } day.pts.push(p); }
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
