// "Where am I": state, county, city, reservation, who manages the land, and the tribes who ceded it. Every source is free and needs no key.
const CENSUS = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/', LAND = 'https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_LimitedScale/MapServer/1', CEDED = 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_TribalCessionLands_01/MapServer/0';
const at = (layer, lon, lat) => `${layer}/query?${new URLSearchParams({ f: 'json', geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: '*', returnGeometry: 'false' })}`;
export const LANDS = { BLM: 'Bureau of Land Management', USFS: 'National forest or grassland', FS: 'National forest or grassland', NPS: 'National Park Service', FWS: 'National wildlife refuge', USFWS: 'National wildlife refuge', BOR: 'Bureau of Reclamation', USBR: 'Bureau of Reclamation', BIA: 'Tribal land', DOD: 'Military land', ST: 'State land', STA: 'State land', LG: 'Local government land', LOC: 'Local government land', PVT: 'Private land', UND: 'Private or unknown', OTHFE: 'Other federal land' };

/** The cession table repeats a tribe under older and newer names, and one place can fall in several cessions. */
export function cessions(rows) {
  const out = new Map();
  for (const r of rows) {
    const a = Object.fromEntries(Object.entries(r).map(([k, v]) => [k.split('.').at(-1).toLowerCase(), v]));
    const tribes = [], seen = new Set(); for (const t of String(a.presdaytrb ?? '').split(';').map(t => t.trim()).filter(Boolean)) { const k = t.toLowerCase().replace(/\b(indian|the|of|tribe|tribes)\b|[^a-z]/g, ''); if (!seen.has(k)) { seen.add(k); tribes.push(t); } }
    if (!tribes.length) continue;
    const link = /^https:\/\//.test(a.date1link_kappler_treaty ?? '') ? a.date1link_kappler_treaty : /^https:\/\//.test(a.date1link_royce_schedule ?? '') ? a.date1link_royce_schedule : null;
    out.set(a.cessnum, { tribes, year: Number.isFinite(a.cessdate1) ? new Date(a.cessdate1).getUTCFullYear() : null, link });
  }
  return [...new Map([...out.values()].map(x => [`${x.year} ${x.tribes}`, x])).values()].sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
}
/** Each part is null when it doesn't apply, and is listed in `failed` when its source didn't answer. `json` fetches a URL. */
export async function lookAt(lon, lat, json) {
  const failed = [], ask = async (name, layer) => { try { const j = await json(at(layer, lon, lat)); if (j.error || !Array.isArray(j.features)) throw new Error('no answer'); return j.features.map(f => f.attributes); } catch { failed.push(name); return []; } };
  const [st, co, city, res, trust, land, ceded] = await Promise.all([ask('state', `${CENSUS}State_County/MapServer/0`), ask('county', `${CENSUS}State_County/MapServer/1`), ask('city', `${CENSUS}Places_CouSub_ConCity_SubMCD/MapServer/4`), ask('reservation', `${CENSUS}AIANNHA/MapServer/2`), ask('reservation', `${CENSUS}AIANNHA/MapServer/3`), ask('land', LAND), ask('history', CEDED)]);
  const code = land[0]?.ADMIN_AGENCY_CODE ?? null;
  return { state: st[0]?.NAME ?? null, county: co[0]?.NAME ?? null, city: city[0]?.BASENAME ?? null, reservation: (res[0] ?? trust[0])?.NAME ?? null,
    land: code && { code, name: LANDS[code] ?? 'Other public land', unit: land[0].ADMIN_UNIT_NAME && land[0].ADMIN_UNIT_NAME !== LANDS[code] ? land[0].ADMIN_UNIT_NAME : null }, history: cessions(ceded), failed: [...new Set(failed)] };
}
