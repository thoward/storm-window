// Being somewhere: noticing you've parked at a place, staying put while you wander, and noticing you've left.
import { haversine } from '../lib/plan.js';

const far = (a, b) => haversine([a.lon, a.lat], [b.lon, b.lat]);
/** What you're next to, closest first within each kind: a planned stop, then a known place, then where the day ends.
 *  `end` says the day finishes here, even when a known place has the better name. */
export function placeAt(at, { stops = [], known = [], end = null }) {
  const pick = (l, m) => l.map(p => ({ p, m: far(p, at) })).filter(x => x.m < m).sort((a, b) => a.m - b.m)[0]?.p;
  const stop = pick(stops, 400), last = end && far(end, at) < 400, p = stop ?? pick(known, last ? 400 : 250) ?? (last ? end : null);
  return p ? { p, stop: stop ?? null, end: !!last, planned: !!(stop || last), m: far(p, at) } : null;
}
/** How long the car has stood in one spot. The page is often asleep while parked, so a long gap without much distance counts. */
export function dwell(d, g, prev) {
  if (d && far(d, g) > 80) d = null;
  if (!d && prev && g.t - prev.t > 180 && far(prev, g) / (g.t - prev.t) < 0.5 && !((g.speed ?? 0) > 5)) return { t: prev.t, lon: g.lon, lat: g.lat };
  return d ?? ((g.speed ?? 0) < 1.5 ? { t: g.t, lon: g.lon, lat: g.lat } : null);
}
/** Parked, or only at a light? Planned places need less proof, and being right on top of one needs the least. */
export const parked = (d, x, t) => !!d && !!x && t - d.t >= (!x.planned ? 150 : x.m < 150 ? 45 : 90);
/** Close enough to offer an "I'm here" button. */
export function nearly(at, { stops = [], known = [], end = null }, speed, d, t) {
  const x = speed < 3 && placeAt(at, { stops, known, end }); if (x) return x.p; // stopped right by it
  const l = [...stops, ...(end ? [end] : [])].map(p => ({ p, m: far(p, at) })).filter(x => x.m < 1200).sort((a, b) => a.m - b.m)[0];
  return speed < 20 && l ? l.p : d && t - d.t > 120 ? {} : null;
}
/** Really gone: well away at road speed. Moving to a pump, crossing the street or walking the dog isn't leaving. */
export function gone(v, g) { const m = far(v, g), s = g.speed ?? 0; return m > 2500 || (m > 1200 && s > 7) || (m > 500 && s > 13); }
