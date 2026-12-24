// Builds public/borders.json: the lines between US states, each with the state on its left and right.
// Source: US Census Bureau generalized boundaries (public domain). State lines rarely change, so this seldom needs rerunning.
import { writeFile } from 'node:fs/promises';
const URL_ = 'https://tigerweb.geo.census.gov/arcgis/rest/services/Generalized_ACS2023/State_County/MapServer/7/query?';
const ask = async p => { const r = await fetch(URL_ + new URLSearchParams({ f: 'json', ...p }), { signal: AbortSignal.timeout(60000) }); const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j; };
const ids = (await ask({ where: '1=1', returnIdsOnly: 'true' })).objectIds, shapes = [];
for (let i = 0; i < ids.length; i += 8) shapes.push(...(await ask({ objectIds: ids.slice(i, i + 8).join(), outFields: '*', outSR: '4326', geometryPrecision: '5' })).features);
const edges = new Map(), key = p => p.join(' ');
for (const f of shapes) {
  const st = f.attributes.STUSAB ?? f.attributes.STUSPS; if (!st) throw new Error('No state code in ' + Object.keys(f.attributes));
  // Rings run clockwise, so the state is on the right of each edge.
  for (const ring of f.geometry.rings) for (let i = 1; i < ring.length; i++) if (key(ring[i - 1]) !== key(ring[i])) edges.set(`${key(ring[i - 1])}|${key(ring[i])}`, { st, a: ring[i - 1], b: ring[i] });
}
const pairs = new Map();
for (const e of edges.values()) { const o = edges.get(`${key(e.b)}|${key(e.a)}`); if (!o || o.st === e.st || e.st > o.st) continue; const k = `${o.st} ${e.st}`; if (!pairs.has(k)) pairs.set(k, []); pairs.get(k).push(e); }
const simplify = (l, tol) => {
  if (l.length < 3) return l; const kx = Math.cos(l[0][1] * Math.PI / 180), [a, b] = [l[0], l.at(-1)], dx = (b[0] - a[0]) * kx, dy = b[1] - a[1], n = Math.hypot(dx, dy); let m = 0, at = 0;
  for (let i = 1; i < l.length - 1; i++) { const x = (l[i][0] - a[0]) * kx, y = l[i][1] - a[1], d = n ? Math.abs(x * dy - y * dx) / n : Math.hypot(x, y); if (d > m) { m = d; at = i; } }
  return m > tol ? [...simplify(l.slice(0, at + 1), tol).slice(0, -1), ...simplify(l.slice(at), tol)] : [a, b];
};
const out = []; let points = 0;
for (const [k, list] of [...pairs].sort()) {
  const [left, right] = k.split(' '), from = new Map(list.map(e => [key(e.a), e])), ends = new Set(list.map(e => key(e.b))), used = new Set();
  for (const s of [...list.filter(e => !ends.has(key(e.a))), ...list]) { if (used.has(s)) continue; const line = [s.a]; for (let e = s; e && !used.has(e); e = from.get(key(e.b))) { used.add(e); line.push(e.b); } const l = simplify(line, 0.0003); points += l.length; out.push([left, right, l.flat().map(x => +x.toFixed(4))]); }
}
await writeFile(new URL('../public/borders.json', import.meta.url), JSON.stringify(out)); console.log(shapes.length, 'states,', pairs.size, 'shared borders,', out.length, 'lines,', points, 'points');
