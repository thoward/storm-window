// Collects where animals get hit, from state records, and boils them down to small map squares. Used by tools/make-wildlife.mjs and the server.
const DAY = 86400e3, YEARS = 10;
export const KINDS = ['deer', 'elk', 'pronghorn', 'moose'];
export const kindOf = s => /\belk\b/i.test(s) ? 1 : /pronghorn|antelope/i.test(s) ? 2 : /moose/i.test(s) ? 3 : /deer/i.test(s) ? 0 : -1;
export const SOURCES = {
  OR: { name: 'Oregon DOT', url: 'https://gis.odot.state.or.us/arcgis1006/rest/services/transgis/catalog/MapServer/193', date: 'DATE', kind: 'ANIMAL', byYear: true },
  ID: { name: 'Idaho Fish and Game', url: 'https://gisportal-idfg.idaho.gov/hosting/rest/services/Roadkill/Roadkill_Observations/FeatureServer/1', date: 'observed', kind: 'species', page: 10000 },
  MT: { name: 'Montana DOT', url: 'https://gis.mtmdt.us/hosting/rest/services/Hosted/MDT_Animal_Carcass/FeatureServer/0', date: 'clctn_date', kind: 'animal_typ', page: 2000 },
  MO: { name: 'Missouri DOT', url: 'https://services.arcgis.com/04HiymDgLlsbhaV4/arcgis/rest/services/Hotspot_Base_Data/FeatureServer/2', date: 'Date', kind: 'Crash_Class', page: 2000 }, // crash reports, 2014 to 2023
  IA: { name: 'Iowa DOT', url: 'https://gis.iowadot.gov/agshost/rest/services/Traffic_Safety/Crash_Data/FeatureServer/0', date: 'CRASH_DATE', only: 'MAJCSE = 1', is: 'Deer', page: 2000 }, // crashes caused by an animal; the species isn't given
  WY: { name: 'Wyoming DOT', url: 'https://services2.arcgis.com/WI04Bd6haCzitbuQ/arcgis/rest/services/Roadkill_Reports/FeatureServer/0', date: 'received_ts', kind: 'species', page: 2000 },
};
async function ask(src, params) {
  const r = await fetch(`${src.url}/query?${new URLSearchParams({ f: 'json', ...params })}`, { headers: { 'user-agent': 'stormwindow/0.1 (personal road trip app)' }, signal: AbortSignal.timeout(40000) });
  if (!r.ok) throw new Error(`${src.name} answered ${r.status}`); const j = await r.json(); if (j.error) throw new Error(`${src.name}: ${j.error.message}`); return j;
}
const since = (src, t) => `${src.only ? `${src.only} AND ` : ''}${src.date} >= DATE '${new Date(t - YEARS * 365.25 * DAY).toISOString().slice(0, 7)}-01'`;
/** How many records the state holds now, to tell whether a full download is worth it. */
export const countOf = async (src, t = Date.now()) => (await ask(src, { where: since(src, t), returnCountOnly: 'true' })).count;
/** [{lon, lat, t, k}] for the last ten years. */
export async function records(src, t = Date.now()) {
  const n = await countOf(src, t), out = [], ask1 = p => ask(src, { outFields: [src.date, src.kind].filter(Boolean).join(), outSR: 4326, geometryPrecision: 4, ...p }).then(j => j.features), jobs = [];
  if (src.byYear) { // Oregon's server returns nothing past the first page, but gives a whole year at once
    const y1 = new Date(t).getUTCFullYear();
    for (let y = y1 - YEARS; y <= y1; y++) jobs.push(() => ask1({ where: `${since(src, t)} AND ${src.date} >= DATE '${y}-01-01'${y < y1 ? ` AND ${src.date} < DATE '${y + 1}-01-01'` : ''}` }));
  } else {
    const id = (await (await fetch(`${src.url}?f=json`, { signal: AbortSignal.timeout(20000) })).json()).fields.find(f => f.type === 'esriFieldTypeOID').name;
    for (let o = 0; o < n; o += src.page) jobs.push(() => ask1({ where: since(src, t), orderByFields: id, resultOffset: o, resultRecordCount: src.page }));
  }
  const rows = []; for (let i = 0; i < jobs.length; i += 3) for (const l of await Promise.all(jobs.slice(i, i + 3).map(f => f()))) rows.push(...l);
  if (rows.length < n * 0.99) throw new Error(`${src.name}: got ${rows.length} of ${n} records`);
  for (const f of rows) {
    const k = kindOf(src.is ?? f.attributes[src.kind] ?? ''), when = f.attributes[src.date], { x, y } = f.geometry ?? {};
    if (k >= 0 && Math.abs(x) > 60 && y > 20 && when <= t) out.push({ lon: x, lat: y, t: when, k });
  }
  // A renamed column or a new way of writing species must not pass for a quiet state.
  if (out.length < n * 0.5) throw new Error(`${src.name}: only ${out.length} of ${n} records were usable`);
  return { n, list: out };
}
/** Squares about 0.7 miles across: [lon, lat, deer, elk, pronghorn, moose, Jan..Dec], placed at the middle of what was hit there. */
export function squares(list, min = 3) {
  const m = new Map(); let a = Infinity, b = -Infinity;
  for (const r of list) {
    a = Math.min(a, r.t); b = Math.max(b, r.t); const k = `${Math.round(r.lat / 0.01)},${Math.round(r.lon / 0.0135)}`, c = m.get(k) ?? { n: 0, x: 0, y: 0, v: Array(16).fill(0) };
    c.n++; c.x += r.lon; c.y += r.lat; c.v[r.k]++; c.v[4 + new Date(r.t).getUTCMonth()]++; m.set(k, c);
  }
  const years = Math.max(1, +((b - a) / DAY / 365.25).toFixed(1));
  return { years, from: a, to: b, cells: [...m.values()].filter(c => c.n >= min).map(c => [+(c.x / c.n).toFixed(4), +(c.y / c.n).toFixed(4), ...c.v]) };
}
/** Refresh every state whose records changed; a state that can't be reached keeps what it had. */
export async function gather(old = null, t = Date.now(), log = () => {}) {
  const states = { ...old?.states }, failed = [];
  await Promise.all(Object.entries(SOURCES).map(async ([k, src]) => {
    try { const had = states[k]; if (had && had.n === await countOf(src, t)) return log(k, 'unchanged'); const { n, list } = await records(src, t); states[k] = { name: src.name, n, got: t, ...squares(list) }; log(k, n, 'records', states[k].cells.length, 'squares', states[k].years, 'years'); }
    catch (e) { failed.push(k); log(k, e.message); }
  }));
  return { at: t, failed, states };
}
