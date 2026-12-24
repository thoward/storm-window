// Where and when animals are likely on a route. The data comes from lib/wildlife.js; both the page and the server use this.
import { MI, haversine, pointAt, sunAltitude } from '../lib/plan.js';

const RISK = 0.6; // risk per hour for each step above an ordinary night, so the worst place at the worst time is close to "slow down" weather
/** A state's own busiest tenth of squares sets its bar, since states report very differently. */
const bar = s => { const r = s.cells.map(c => (c[2] + c[3] + c[4] + c[5]) / s.years).sort((a, b) => a - b); return Math.max(1, r[Math.floor(r.length * 0.9)] ?? Infinity); };
/** [{d, end, lon, lat, level}]: stretches where animals are often hit in this season. level 1 is a state's busiest tenth. */
export function hotStretches(route, data, t) {
  if (!data || !route) return [];
  const { cumD } = route, bins = new Float64Array(Math.ceil(route.dist / MI) + 1), grid = new Map(), month = new Date(t * 1000).getUTCMonth(), KX = 0.0135, KY = 0.01;
  for (let d = 0; d <= route.dist; d += 300) { const p = pointAt(route, d), k = `${Math.round(p[0] / KX)},${Math.round(p[1] / KY)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push([d, p]); }
  for (const s of Object.values(data.states)) {
    if (!s.cells.length) continue; const top = bar(s), season = c => c[6 + (month + 11) % 12] + c[6 + month] + c[6 + (month + 1) % 12];
    let part = 0, whole = 0; for (const c of s.cells) { part += season(c); for (let m = 6; m < 18; m++) whole += c[m]; }
    for (const c of s.cells) {
      const x = Math.round(c[0] / KX), y = Math.round(c[1] / KY); let near = null, off = 450;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [d, p] of grid.get(`${x + i},${y + j}`) ?? []) { const m = haversine(p, c); if (m < off) { off = m; near = d; } }
      if (near === null) continue;
      // This month with its neighbors, as a yearly pace. A few hits can't show a season, so small counts lean on the whole state's.
      const n = c[2] + c[3] + c[4] + c[5], pace = n / s.years * 4 * (season(c) + 12 * part / whole) / (n + 12) / top, b = Math.floor(near / MI); bins[b] += pace;
    }
  }
  const out = [], n = bins.length;
  for (let i = 0; i < n; i++) {
    const level = (bins[Math.max(0, i - 1)] + bins[i] + bins[Math.min(n - 1, i + 1)]) / 3; if (level < 1) continue;
    const last = out.at(-1); if (last && i - last.to <= 4) { last.to = i; last.level = Math.max(last.level, level); } else out.push({ from: i, to: i, level });
  }
  return out.filter(s => s.to > s.from || s.level > 1.5).map(s => {
    const d = s.from * MI, end = Math.min(route.dist, (s.to + 1) * MI), [lon, lat] = pointAt(route, (d + end) / 2); return { d, end, lon, lat, level: +s.level.toFixed(2) };
  });
}
/** How the time compares with an ordinary hour of the night: {when, x}, x being 0 by day and 1 on an average night.
 *  From 57,000 crashes with exact times in Missouri and Iowa: 30 to 90 minutes after sunset runs about twice the rest of the night, in every season. */
export function hour(lat, lon, t) {
  const up = x => sunAltitude(lat, lon, x) > -0.833; if (up(t)) return { when: 'day', x: 0 };
  if (!up(t - 1800) && up(t - 5400)) return { when: 'peak', x: 2 };
  return { when: 'night', x: !up(t - 5400) && up(t - 7200) || up(t + 3600) ? 1.3 : 1 };
}
/** Place and time together. An ordinary busy stretch only counts in the peak hour; the very worst ones count all night. */
export const score = (s, t) => s.level * hour(s.lat, s.lon, t).x;
export const ALERT = 2;
/** Why it's worth an alert: the hour, or the place itself. */
export const why = (s, t) => hour(s.lat, s.lon, t).when === 'peak' ? 'this is the riskiest time of night' : s.level >= ALERT ? 'this is one of the worst stretches in the state' : 'this is one of the riskier times of night';
/** What a schedule meets: risk to add to the weather's, and seconds in stretches worth an alert. Ordinary night driving adds nothing. */
export function gameRisk(stretches, sched, fromD = -Infinity) {
  let sum = 0, sec = 0;
  for (const s of stretches ?? []) { if (s.d < Math.max(sched.d0 ?? 0, fromD)) continue; const v = score(s, sched.eta((s.d + s.end) / 2)), hrs = (s.end - s.d) / (60 * MI); sum += RISK * Math.min(3, Math.max(0, v - 1)) * hrs; if (v >= ALERT) sec += hrs * 3600; }
  return { sum, sec };
}
/** What to say, once per stretch, as you come up on it or when its bad hour starts while you're in it. */
export function gameCall(s, d, t, said) {
  const k = `${s.lon.toFixed(1)},${s.lat.toFixed(1)}`, left = s.end - Math.max(d, s.d); if (said.has(k) || s.d - d > 1.5 * MI || left < 1.5 * MI || score(s, t) < ALERT) return null;
  said.add(k); return `Watch for animals. They're often hit in the next ${Math.round((s.end - d) / MI)} miles, and ${why(s, t)}.`;
}
