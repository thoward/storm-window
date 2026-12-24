// Rebuilds lib/chains.json: where the truck stop chains say their own locations are. The map alone misses about one in five.
// From All the Places (alltheplaces.xyz, CC0), which reads each chain's store finder weekly. Run: node tools/fetch-chains.mjs
import { writeFile } from 'node:fs/promises';
import { townNear } from '../lib/geo.js';
const CHAINS = [['travelcenters_of_america_us', null, 200], ['pilot_flying_j', null, 500], ['loves_us', "Love's", 400], ['maverik', 'Maverik', 500], ['road_ranger_us', 'Road Ranger', 30]];
const run = await (await fetch('https://data.alltheplaces.xyz/runs/latest.json', { signal: AbortSignal.timeout(20000) })).json(), base = run.output_url.replace(/output\.zip$/, 'output/'), out = [], ids = new Set();
for (const [spider, label, least] of CHAINS) {
  const j = await (await fetch(`${base}${spider}.geojson`, { signal: AbortSignal.timeout(60000) })).json(); let n = 0;
  for (const { geometry: g, properties: p } of j.features) {
    if (g?.type !== 'Point' || p.end_date || (p.amenity && p.amenity !== 'fuel')) continue;
    const [lon, lat] = g.coordinates.map(v => +v.toFixed(5)); if (!lon || !lat) continue;
    const name = (label ?? p.name ?? p.brand ?? '').replace(/\s*#\s*\d+.*$/, '').replace(/^Pilot Licensed?e?$/, 'Pilot').replace(/ Travel (Center|Stop|Plaza)$/i, '').trim(); if (!name || /cardlock/i.test(name)) continue;
    const id = `c${lon.toFixed(4)},${lat.toFixed(4)}`; if (ids.has(id)) continue; ids.add(id);
    out.push({ id, kind: 'truck', name, lon, lat, major: label !== 'Maverik', area: true, town: townNear(lon, lat) || undefined }); n++;
  }
  if (n < least) throw new Error(`${spider}: only ${n} places, so nothing was changed`);
  console.log(spider, n);
}
await writeFile(new URL('../lib/chains.json', import.meta.url), '[\n' + out.map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
console.log(out.length, 'saved');
