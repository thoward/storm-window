// Turns raw OSRM output into the compact route the app uses, and names places.
import { readFileSync } from 'node:fs';
import { haversine, pointAt, MI } from './plan.js';

const towns = readFileSync(new URL('./towns.tsv', import.meta.url), 'utf8').trim().split('\n').map(l => {
  const [name, st, lat, lon, pop] = l.split('\t');
  return { name, st, lat: +lat, lon: +lon, pop: +pop };
});
const grid = new Map();
for (const t of towns) {
  const k = `${Math.floor(t.lat * 2)},${Math.floor(t.lon * 2)}`;
  (grid.get(k) ?? grid.set(k, []).get(k)).push(t);
}
/** Recognisable nearby town: close wins, big gets some slack. */
export function townNear(lon, lat) {
  let best = null, score = Infinity;
  const a = Math.floor(lat * 2), b = Math.floor(lon * 2);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
    for (const t of grid.get(`${a + i},${b + j}`) ?? []) {
      const km = haversine([lon, lat], [t.lon, t.lat]) / 1000, s = km - 9 * Math.log10(t.pop);
      if (km < 50 && s < score) { score = s; best = t; }
    }
  return best && `${best.name}, ${best.st}`;
}

/** Towns matching what was typed ("rawlins", "Boise ID", "Portland Oregon"), biggest first. Works offline. */
const STATES = { alabama: 'AL', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY' };
const plain = s => s.toLowerCase().replace(/\bst\.? /g, 'saint ').replace(/[.,']/g, ' ').replace(/\s+/g, ' ').trim();
export function findTowns(text, limit = 6) {
  const q = plain(text), tries = [[q, null]];
  for (const [n, c] of Object.entries(STATES)) for (const x of [n, c.toLowerCase()]) if (q.endsWith(' ' + x)) tries.push([q.slice(0, -x.length - 1), c]);
  return towns.filter(t => tries.some(([n, st]) => (!st || t.st === st) && plain(t.name).startsWith(n))).sort((a, b) => b.pop - a.pop).slice(0, limit)
    .map(t => ({ name: t.name, detail: t.st, lon: t.lon, lat: t.lat }));
}

export function decode(str, precision = 1e6) {
  const out = []; let i = 0, lat = 0, lon = 0;
  const num = () => { let r = 0, s = 0, b; do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < str.length) { lat += num(); lon += num(); out.push([lon / precision, lat / precision]); }
  return out;
}

/** Douglas-Peucker returning kept indices; run in chunks so long routes stay fast. */
export function simplify(coords, tol) {
  const keep = new Uint8Array(coords.length), last = coords.length - 1;
  const CH = 1000;
  for (let s = 0; s < last; s += CH) {
    const stack = [[s, Math.min(last, s + CH)]];
    keep[s] = keep[Math.min(last, s + CH)] = 1;
    while (stack.length) {
      const [a, b] = stack.pop();
      if (b - a < 2) continue;
      const kx = 111320 * Math.cos(coords[a][1] * Math.PI / 180), ky = 110574;
      const dx = (coords[b][0] - coords[a][0]) * kx, dy = (coords[b][1] - coords[a][1]) * ky, l2 = dx * dx + dy * dy;
      let far = 0, at = -1;
      for (let i = a + 1; i < b; i++) {
        const x = (coords[i][0] - coords[a][0]) * kx, y = (coords[i][1] - coords[a][1]) * ky;
        const f = l2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / l2)) : 0, e = Math.hypot(x - f * dx, y - f * dy);
        if (e > far) { far = e; at = i; }
      }
      if (far > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
    }
  }
  return [...keep.keys()].filter(i => keep[i]);
}

/** Join routes that meet mid-highway into one, as if there had been no break there. */
export function joinRoutes(list) {
  const legs = [];
  for (const r of list) {
    const [first, ...rest] = r.legs, prev = legs.at(-1);
    if (prev) prev.steps = [...prev.steps.filter(s => s.maneuver.type !== 'arrive'), ...first.steps.map((s, i) => i ? s : { ...s, maneuver: { ...s.maneuver, type: 'new name', modifier: 'straight' } })];
    else legs.push({ steps: first.steps });
    legs.push(...rest.map(l => ({ steps: l.steps })));
  }
  return { legs, distance: list.reduce((s, r) => s + r.distance, 0), duration: list.reduce((s, r) => s + r.duration, 0) };
}
/** Without per-segment timings, spread each step's time evenly along its own line. */
function fromSteps(r) {
  const raw = [], D = [], T = []; let d0 = 0, t0 = 0;
  for (const s of r.legs.flatMap(l => l.steps)) {
    const g = decode(s.geometry), cum = [0];
    for (let i = 1; i < g.length; i++) cum.push(cum[i - 1] + haversine(g[i - 1], g[i]));
    const len = cum.at(-1) || 1;
    g.forEach((p, i) => { if (i || !raw.length) { raw.push(p); D.push(d0 + s.distance * cum[i] / len); T.push(t0 + s.duration * cum[i] / len); } });
    d0 += s.distance; t0 += s.duration;
  }
  return { raw, D, T };
}
export function compactRoute(r) {
  if (!r.legs[0].annotation) { const { raw, D, T } = fromSteps(r); return pack(r, raw, D, T); }
  const raw = decode(r.geometry), D = [0], T = [0];
  // Annotations cover each piece of geometry; legs meet at a shared point.
  const ds = r.legs.flatMap(l => l.annotation.distance), ts = r.legs.flatMap(l => l.annotation.duration);
  const aligned = ds.length === raw.length - 1;
  for (let i = 1; i < raw.length; i++) {
    D.push(D[i - 1] + (aligned ? ds[i - 1] : haversine(raw[i - 1], raw[i])));
    T.push(T[i - 1] + (aligned ? ts[i - 1] : haversine(raw[i - 1], raw[i]) * r.duration / r.distance));
  }
  return pack(r, raw, D, T);
}
function pack(r, raw, D, T) {
  // Annotations leave out turn delays; scale so the total matches the router.
  const kt = r.duration / (T.at(-1) || 1), kd = r.distance / (D.at(-1) || 1);
  const idx = simplify(raw, 6);
  const route = {
    coords: idx.map(i => raw[i].map(v => +v.toFixed(6))),
    cumD: idx.map(i => +(D[i] * kd).toFixed(1)),
    cumT: idx.map(i => +(T[i] * kt).toFixed(1)),
    steps: [], legEnds: [],
  };
  route.dist = route.cumD.at(-1); route.dur = route.cumT.at(-1);
  let d = 0;
  for (const leg of r.legs) {
    for (const s of leg.steps) {
      const m = s.maneuver, x = s.intersections?.[0];
      route.steps.push({
        d: Math.min(d, route.dist), type: m.type, mod: m.modifier, exit: m.exit, name: s.name, ref: s.ref,
        dest: s.destinations, exits: s.exits, lanes: x?.lanes?.map(l => ({ ok: l.valid, dir: l.indications })),
      });
      d += s.distance;
    }
    route.legEnds.push(Math.min(d, route.dist));
  }
  return route;
}

/** Short label from the highways that carry most of the distance. */
export function viaLabel(route) {
  const by = {};
  route.steps.forEach((s, i) => {
    const ref = (s.ref ?? '').split(';')[0].trim().match(/^[A-Z]+ \d+[A-Z]?/)?.[0];
    if (ref) by[ref] = (by[ref] ?? 0) + (route.steps[i + 1]?.d ?? route.dist) - s.d;
  });
  const top = Object.entries(by).filter(([, m]) => m > Math.max(3 * MI, route.dist * 0.08)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
  const order = top.sort((a, b) => route.steps.findIndex(s => s.ref?.startsWith(a)) - route.steps.findIndex(s => s.ref?.startsWith(b)));
  return order.map(s => s.replace(/^I /, 'I-').replace(/^US /, 'US-')).join(' → ') || 'Local roads';
}
export function cells(route) {
  const s = new Set();
  for (let d = 0; d <= route.dist; d += 5 * MI) { const p = pointAt(route, d); s.add(`${Math.round(p[0] * 5)},${Math.round(p[1] * 5)}`); }
  return s;
}

// Interstate junctions used to find genuinely different long-distance corridors.
export const JUNCTIONS = [
  [-94.49, 39.10], [-96.02, 41.23], [-93.78, 41.65], [-97.64, 38.87], [-97.33, 37.70], [-104.99, 39.78], [-104.86, 41.10],
  [-103.21, 44.11], [-96.77, 43.61], [-96.84, 46.85], [-100.78, 46.83], [-106.67, 44.36], [-108.41, 45.82], [-112.47, 45.99],
  [-114.03, 46.91], [-117.40, 47.65], [-116.28, 43.59], [-112.42, 42.93], [-111.90, 40.72], [-109.55, 38.94], [-106.32, 42.85],
  [-107.23, 41.78], [-119.78, 39.53], [-117.73, 40.97], [-121.50, 38.60], [-106.63, 35.11], [-101.83, 35.19], [-97.46, 35.46],
  [-111.65, 35.17], [-115.18, 36.12], [-117.02, 34.90], [-119.25, 35.37], [-118.80, 45.66], [-119.17, 46.20], [-122.33, 47.59],
  [-93.27, 44.95], [-87.80, 41.75], [-86.16, 39.77], [-86.78, 36.16], [-90.05, 35.15], [-96.80, 32.78], [-106.49, 31.77],
  [-112.07, 33.45], [-110.97, 32.22], [-84.39, 33.75], [-81.69, 41.45], [-83.00, 39.96], [-80.00, 40.44], [-84.51, 39.10],
  [-85.76, 38.25], [-83.92, 35.96], [-80.84, 35.23], [-92.29, 34.75], [-90.07, 29.95], [-95.37, 29.76], [-98.49, 29.42],
];
