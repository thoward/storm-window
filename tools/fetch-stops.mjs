// Rebuilds lib/stops.json, the official US rest areas and truck parking lots (US DOT inventory).
// Truck stops aren't here: the server reads those from the map tiles. Run: node tools/fetch-stops.mjs
import { writeFile } from 'node:fs/promises';
import { townNear } from '../lib/geo.js';
const clean = s => s.replace(/\b([A-Z]{4,})\b/g, w => w[0] + w.slice(1).toLowerCase()).trim();
const out = [];
for (let off = 0; ; off += 1000) {
  const u = `https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_Truck_Stop_Parking/FeatureServer/0/query?where=1%3D1&outFields=*&returnGeometry=false&resultOffset=${off}&resultRecordCount=1000&f=json`;
  const j = await (await fetch(u, { signal: AbortSignal.timeout(20000) })).json();
  for (const { attributes: a } of j.features) out.push({
    id: 'dot' + a.OBJECTID, kind: 'rest', name: !a.nhs_rest_stop || /^NHS Rest Stop/i.test(a.nhs_rest_stop) ? 'Rest area' : clean(a.nhs_rest_stop),
    lat: +a.latitude.toFixed(5), lon: +a.longitude.toFixed(5), town: townNear(a.longitude, a.latitude), road: a.highway_route, mile: a.mile_post, spots: a.number_of_spots || undefined });
  if (j.features.length < 1000) break;
}
await writeFile(new URL('../lib/stops.json', import.meta.url), '[\n' + out.map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
console.log(out.length, 'rest areas saved');
