// Rain the radar sees on the road ahead, from the same tiles the map shows. It can catch showers no forecast had.
import { MI, pointAt } from '../lib/plan.js';

/** The radar's color key, every 2.5 dBZ from 0 to 75 (Iowa Environmental Mesonet's N0Q colors). */
const KEY = '9098b4 7886ae 6376a8 4b64a1 4568a6 518bbb 60b4d4 6fd6e8 43d67e 10cd17 0eb314 0d9e11 0b840e 096f0c 327308 98a806 ffe200 ffc400 ffac00 ff8f00 f80000 cd0000 aa0000 7f0000 ffeaff ffb3ff f960fa ea2bec a400f7 7900e2 05eaf0'.split(' ').map((h, i) => [i * 2.5, ...[0, 2, 4].map(j => parseInt(h.slice(j, j + 2), 16))]);
/** How strong the echo is, from its color. Clear is -Infinity. */
export function strength(r, g, b, a) {
  if (a < 128) return -Infinity;
  let best = KEY[0], off = Infinity; for (const k of KEY) { const m = (k[1] - r) ** 2 + (k[2] - g) ** 2 + (k[3] - b) ** 2; if (m < off) { off = m; best = k; } } return best[0];
}
export const Z = 8; // about a quarter mile a pixel
/** Where to look on the radar: a spot every half mile, for the next hour or so of road. */
export function spots(route, from, reach = 60 * MI) {
  const out = [], n = 2 ** Z;
  for (let d = from; d <= Math.min(route.dist, from + reach); d += MI / 2) {
    const [lon, lat] = pointAt(route, d), s = Math.sin(lat * Math.PI / 180), x = (lon + 180) / 360 * n, y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    out.push({ d, x: Math.floor(x), y: Math.floor(y), px: Math.floor(x % 1 * 256), py: Math.floor(y % 1 * 256) });
  }
  return out;
}
/** Below 15 is mostly drizzle that never lands, or noise. */
const LIGHT = 15, name = v => v >= 45 ? 'Very heavy rain' : v >= 37.5 ? 'Heavy rain' : v >= 27.5 ? 'Rain' : 'Light rain';
/** The first shower ahead: {d, end, label}, or null. Specks under a mile and a half don't count, and gaps under three miles don't split one. */
export function firstShower(list) {
  const runs = [];
  for (const { d, v } of list) { if (v < LIGHT) continue; const r = runs.at(-1); if (r && d - r.end <= 3 * MI) { r.end = d; r.n++; r.top = Math.max(r.top, v); } else runs.push({ d, end: d, n: 1, top: v }); }
  const r = runs.find(x => x.end - x.d >= 1.5 * MI && x.n >= 3); return r ? { d: r.d, end: r.end + MI / 2, label: name(r.top) } : null;
}
/** What to show, in few words. Snow and rain look the same to a radar, so near freezing it only says showers. */
export function rainLine(s, d, temp) {
  if (!s || s.end <= d) return ''; const n = m => Math.max(1, Math.round(m / MI)), what = temp != null && temp <= 2 ? 'Showers' : s.label;
  return s.d - d < MI ? `${what} here on radar, for ${n(s.end - d)} mi` : `${what} on radar in ${n(s.d - d)} mi, for ${n(s.end - s.d)} mi`;
}
