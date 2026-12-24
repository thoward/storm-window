// Reservations and big cities along a route. lands.json comes from tools/make-lands.mjs.
import { MI, pointAt } from '../lib/plan.js';
const boxes = new WeakMap(), boxOf = a => { let b = boxes.get(a); if (!b) { b = [Infinity, Infinity, -Infinity, -Infinity]; for (const r of a.r) for (let i = 0; i < r.length; i += 2) { b[0] = Math.min(b[0], r[i]); b[1] = Math.min(b[1], r[i + 1]); b[2] = Math.max(b[2], r[i]); b[3] = Math.max(b[3], r[i + 1]); } boxes.set(a, b); } return b; };
/** Holes are separate rings, so crossing an even number of edges means outside. */
export function inside(a, [x, y]) {
  const b = boxOf(a); if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false; let hit = false;
  for (const r of a.r) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit;
  return hit;
}
/** [{name, state, kind, d, end}] in driving order. City limits are ragged, so gaps under 3 miles are bridged and brief clips are left out. */
export function visits(route, lands) {
  const pts = []; let box = [Infinity, Infinity, -Infinity, -Infinity]; for (let d = 0; d <= route.dist; d += 300) { const p = pointAt(route, d); pts.push([d, p]); box = [Math.min(box[0], p[0]), Math.min(box[1], p[1]), Math.max(box[2], p[0]), Math.max(box[3], p[1])]; }
  const out = [];
  for (const a of lands) {
    const b = boxOf(a); if (b[0] > box[2] || b[2] < box[0] || b[1] > box[3] || b[3] < box[1]) continue; let run = null; const runs = [];
    for (const [d, p] of pts) if (inside(a, p)) { if (run && d - run.end < 3 * MI) { run.end = d; run.n++; } else runs.push(run = { d, end: d, n: 1 }); }
    for (const r of runs) if (r.n * 300 > 1.5 * MI) out.push({ name: a.n, state: a.s, kind: a.k, ...(a.small && { small: 1 }), d: r.d, end: r.end });
  }
  return out.sort((x, y) => x.d - y.d);
}
