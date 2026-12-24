// Where and when animals are likely on a route. The data comes from lib/wildlife.js; both the page and the server use this.
import { MI, haversine, pointAt, sunAltitude } from '../lib/plan.js';

const KINDS = ['Deer', 'Elk', 'Pronghorn', 'Moose'], ICONS = ['🦌', '🫎', '🦌', '🫎'], RISK = 1.5; // risk per hour in a hot stretch at the worst time, a bit less than "slow down" weather
/** A state's own busiest tenth of squares sets its bar, since states report very differently. */
const bar = s => { const r = s.cells.map(c => (c[2] + c[3] + c[4] + c[5]) / s.years).sort((a, b) => a - b); return Math.max(1, r[Math.floor(r.length * 0.9)] ?? Infinity); };
/** [{d, end, lon, lat, level, kind, icon}]: stretches where animals are often hit in this season. level 1 is a state's busiest tenth. */
export function hotStretches(route, data, t) {
  if (!data || !route) return [];
  const { cumD } = route, bins = new Float64Array(Math.ceil(route.dist / MI) + 1), who = bins.length && Array.from(bins, () => [0, 0, 0, 0]), grid = new Map(), month = new Date(t * 1000).getUTCMonth(), KX = 0.0135, KY = 0.01;
  for (let d = 0; d <= route.dist; d += 300) { const p = pointAt(route, d), k = `${Math.round(p[0] / KX)},${Math.round(p[1] / KY)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push([d, p]); }
  for (const s of Object.values(data.states)) {
    if (!s.cells.length) continue; const top = bar(s), season = c => c[6 + (month + 11) % 12] + c[6 + month] + c[6 + (month + 1) % 12];
    let part = 0, whole = 0; for (const c of s.cells) { part += season(c); for (let m = 6; m < 18; m++) whole += c[m]; }
    for (const c of s.cells) {
      const x = Math.round(c[0] / KX), y = Math.round(c[1] / KY); let near = null, off = 450;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [d, p] of grid.get(`${x + i},${y + j}`) ?? []) { const m = haversine(p, c); if (m < off) { off = m; near = d; } }
      if (near === null) continue;
      // This month with its neighbors, as a yearly pace. A few hits can't show a season, so small counts lean on the whole state's.
      const n = c[2] + c[3] + c[4] + c[5], pace = n / s.years * 4 * (season(c) + 12 * part / whole) / (n + 12) / top, b = Math.floor(near / MI); bins[b] += pace; for (let k = 0; k < 4; k++) who[b][k] += c[2 + k] / s.years;
    }
  }
  const out = [], n = bins.length;
  for (let i = 0; i < n; i++) {
    const level = (bins[Math.max(0, i - 1)] + bins[i] + bins[Math.min(n - 1, i + 1)]) / 3; if (level < 1) continue;
    const last = out.at(-1); if (last && i - last.to <= 4) { last.to = i; last.level = Math.max(last.level, level); } else out.push({ from: i, to: i, level });
  }
  return out.filter(s => s.to > s.from || s.level > 1.5).map(s => {
    const d = s.from * MI, end = Math.min(route.dist, (s.to + 1) * MI), sum = [0, 0, 0, 0]; for (let i = Math.max(0, s.from - 1); i <= Math.min(n - 1, s.to + 1); i++) who[i].forEach((v, k) => { sum[k] += v; });
    const total = sum.reduce((a, b) => a + b, 0), order = [0, 1, 2, 3].sort((a, b) => sum[b] - sum[a]), kinds = order.filter((k, i) => i === 0 || (i === 1 && sum[k] > total * 0.2)), [lon, lat] = pointAt(route, (d + end) / 2);
    return { d, end, lon, lat, level: +s.level.toFixed(2), kind: kinds.map((k, i) => i ? KINDS[k].toLowerCase() : KINDS[k]).join(' and '), icon: ICONS[order[0]] };
  });
}
/** How likely animals are to be hit: {when, w}, w being 1 at the worst. From 57,000 deer crashes with exact times in Missouri and Iowa, per car on the road:
 *  10 to 17 times the daytime rate from sunset to sunrise, about 4 times in the hour after sunrise and 2 in the hour before sunset. */
export function active(lat, lon, t) {
  const up = x => sunAltitude(lat, lon, x) > -0.833;
  if (up(t)) return { when: 'day', w: !up(t - 3600) ? 0.27 : !up(t + 3600) ? 0.16 : 0.07 };
  return up(t - 3 * 3600) ? { when: 'evening', w: 1 } : up(t + 1.5 * 3600) ? { when: 'morning', w: 0.9 } : { when: 'night', w: 0.9 };
}
export const peakTime = a => a.w > 0.5;
/** What a schedule meets: risk to add to the weather's, and seconds spent in hot stretches at their peak time. */
export function gameRisk(stretches, sched, fromD = -Infinity) {
  let sum = 0, sec = 0;
  for (const s of stretches ?? []) { if (s.d < Math.max(sched.d0 ?? 0, fromD)) continue; const a = active(s.lat, s.lon, sched.eta((s.d + s.end) / 2)), hrs = (s.end - s.d) / (60 * MI); sum += RISK * Math.min(2, s.level) * a.w * hrs; if (peakTime(a)) sec += hrs * 3600; }
  return { sum, sec };
}
/** What to say, once per stretch, as you come up on it or when its peak time starts while you're in it. */
export function gameCall(s, d, t, said) {
  const k = `${s.lon.toFixed(1)},${s.lat.toFixed(1)}`, left = s.end - Math.max(d, s.d); if (said.has(k) || s.d - d > 1.5 * MI || left < 1.5 * MI || !peakTime(active(s.lat, s.lon, t))) return null;
  said.add(k); return `${s.kind} are often hit in the next ${Math.round((s.end - d) / MI)} miles, mostly in the dark.`;
}
