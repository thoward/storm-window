// StormWindow server: serves the app and fetches routes, forecasts, radar and map tiles.
// Listens on localhost only; `tailscale serve` puts it on your tailnet over HTTPS.
import http from 'node:http';
import { appendFile, readFile, writeFile, mkdir, rename, stat, chmod } from 'node:fs/promises';
import { gzip as gz } from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { lookAt } from './lib/here.js';
import * as Passport from './lib/passport.js';
import { compactRoute, joinRoutes, viaLabel, cells, townNear, findTowns, JUNCTIONS } from './lib/geo.js';
import { EVENTS, laneNote, parseEvents } from './lib/work.js';
import { business, cleanPlace } from './lib/places.js';
import { bearing, haversine, pointAt, project, samplePoints, schedule } from './lib/plan.js';
import { sameDay, timeline } from './lib/days.js';
import { parseReport } from './lib/wydot.js';
import { MODELS, VARS, joinLegs, offAt, outlook, tidyRecent, outlookPoints, splitModels, template } from './lib/outlook.js';
import { cut, daysOf, retrace, stopsBack, stopsMade } from './lib/past.js';
import { cleanFill, cleanPoint, parseOdo, parsePump } from './lib/fuel.js';
import { shares, shareServer } from './lib/share.js';
import { FEEDS, parse511 } from './lib/roads511.js';
import { parseMeta, parseOregon } from './lib/oregon.js';
import { missingFrom } from './lib/chains.js';
import { gather } from './lib/wildlife.js';
import { OPEN, eventsUrl, openUrl, parseOpen, parseOpenEvents } from './lib/midwest.js';
import { gameRisk, hotStretches } from './public/wildlife.js';
import { cellOf, boxOf, osmQuery, wikidataQuery, merge, score, visitTime } from './lib/sights.js';

const gzip = promisify(gz), ROOT = import.meta.dirname;
const PORT = +(process.env.PORT ?? 8787), DATA = process.env.STORMWINDOW_DATA ?? path.join(ROOT, 'data');
const UA = 'stormwindow/0.1 (personal road trip app)';
const now = () => Math.floor(Date.now() / 1000);
const sleep = ms => new Promise(r => setTimeout(r, ms));

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function get(url, { timeout = 20000, ...opt } = {}) {
  const r = await fetch(url, { ...opt, headers: { 'user-agent': UA, ...opt.headers }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) {
    const body = (await r.text().catch(() => '')).slice(0, 200);
    throw Object.assign(new HttpError(502, `${new URL(url).host} answered ${r.status} ${body}`), { upstream: r.status });
  }
  return r;
}
const writeAtomic = async (f, data) => {
  await mkdir(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}`;
  await writeFile(tmp, data); await rename(tmp, f);
};

// ---- routing (public OSRM asks for at most one request a second) ----
let osrmTail = Promise.resolve();
function osrm(url) {
  const run = osrmTail.then(async () => {
    const t = Date.now();
    try { return await (await get('https://router.project-osrm.org' + url, { timeout: 45000 })).json(); }
    finally { await sleep(Math.max(0, 1050 - (Date.now() - t))); }
  });
  osrmTail = run.catch(() => {});
  return run;
}
const num = (v, lo, hi, what) => { v = +v; if (!Number.isFinite(v) || v < lo || v > hi) throw new HttpError(400, `Bad ${what}`); return v; };
const place = p => ({ name: String(p?.name ?? '').slice(0, 120), lon: num(p?.lon, -180, 180, 'longitude'), lat: num(p?.lat, -90, 90, 'latitude') });

// Two routers. Valhalla has fresher roads and realistic speeds but refuses very long trips; OSRM has no
// length limit but misses newer highways (Lincoln's south beltway, for one) and runs about 15% slow.
// So: OSRM picks the corridor for long trips, then Valhalla redoes it in sections. OSRM alone is the fallback.
// pts: [{lon, lat, via?, bearing?}]. A via shapes the route without being a stop.
const OSRM_PACE = 0.87, REACH = 750e3;
function finish(raw, pts, engine) {
  const route = compactRoute(raw);
  if (engine === 'osrm') { route.cumT = route.cumT.map(t => +(t * OSRM_PACE).toFixed(1)); route.dur = route.cumT.at(-1); }
  route.v = 2; route.engine = engine; route.label = viaLabel(route);
  route.vias = pts.filter(p => p.via).map(({ lon, lat, bearing, range }) => ({ lon, lat, bearing, range, via: true, d: project(route, [lon, lat]).d }));
  route.id = createHash('sha1').update(JSON.stringify([route.dist, route.coords[0], route.coords.at(-1), route.label])).digest('hex').slice(0, 10);
  return route;
}
async function osrmRoutes(pts, alternatives = false) {
  const q = new URLSearchParams({ overview: 'full', geometries: 'polyline6', steps: 'true', annotations: 'duration,distance', alternatives: String(alternatives) });
  if (pts.some(p => p.via)) q.set('waypoints', pts.map((p, i) => p.via ? null : i).filter(i => i !== null).join(';'));
  if (pts.some(p => p.bearing != null)) q.set('bearings', pts.map(p => p.bearing != null ? `${Math.round(p.bearing) % 360},${p.range ?? 60}` : '').join(';'));
  const j = await osrm(`/route/v1/driving/${pts.map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';')}?${q}`);
  if (j.code !== 'Ok') throw new HttpError(502, `Routing failed: ${j.code}`);
  return j.routes.map(r => finish(r, pts, 'osrm'));
}
let valBusy = 0;
async function valhalla(pts, { alternates = 0, freeways, avoid = [] } = {}) {
  while (valBusy >= 3) await sleep(100);
  valBusy++;
  try {
    const j = await (await get('https://valhalla1.openstreetmap.de/route', { method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 20000, body: JSON.stringify({
      locations: pts.map(p => ({ lon: +p.lon.toFixed(6), lat: +p.lat.toFixed(6), type: p.via ? 'through' : 'break', ...(p.bearing != null && { heading: Math.round(p.bearing) % 360, heading_tolerance: p.range ?? 60 }) })),
      costing: 'auto', format: 'osrm', shape_format: 'polyline6', ...(alternates && { alternates }),
      ...(freeways && { costing_options: { auto: { use_highways: 1, maneuver_penalty: 60 } } }), ...(avoid.length && { exclude_locations: avoid }),
    }) })).json();
    if (!j.routes?.length) throw new HttpError(502, 'Routing failed');
    return j.routes;
  } finally { valBusy--; }
}
/** Redo a long route in sections, cut on open interstate where both routers agree on the road. */
async function refine(route, pts, opt = {}) {
  const at = pts.map((p, i) => i === 0 ? 0 : i === pts.length - 1 ? route.dist : null);
  let leg = 0; pts.forEach((p, i) => { if (i && !p.via) at[i] = route.legEnds[leg++]; else if (p.via) at[i] = project(route, [p.lon, p.lat]).d; });
  const open = [];
  route.steps.forEach((s, i) => {
    const end = route.steps[i + 1]?.d ?? route.dist; if (!/^I \d/.test(s.ref ?? '')) return;
    for (let d = s.d + 25e3; d < end - 25e3; d += 10e3) if (!at.some(x => Math.abs(x - d) < 5e3)) open.push(d);
  });
  const cuts = []; let from = 0;
  while (route.dist - from > REACH) {
    const c = open.filter(d => d > from + 100e3 && d < from + REACH).at(-1); if (!c) throw new Error('no place to split the route');
    cuts.push(c); from = c;
  }
  const anchor = d => { const a = pointAt(route, d), b = pointAt(route, d + 200); return { lon: a[0], lat: a[1], bearing: bearing(a, b), range: 45 }; };
  const edges = [0, ...cuts, route.dist];
  const parts = await Promise.all(edges.slice(1).map((end, i) => valhalla([
    i ? anchor(edges[i]) : pts[0], ...pts.filter((p, k) => k && k < pts.length - 1 && at[k] > edges[i] && at[k] <= end), i < cuts.length ? anchor(end) : pts.at(-1)], opt)));
  return finish(joinRoutes(parts.map(p => p[0])), pts, 'valhalla');
}
async function routeThrough(pts, { alternatives = false, ...opt } = {}) {
  let crow = 0; for (let i = 1; i < pts.length; i++) crow += haversine([pts[i - 1].lon, pts[i - 1].lat], [pts[i].lon, pts[i].lat]);
  if (crow < REACH) {
    try { return (await valhalla(pts, { ...opt, alternates: alternatives ? 2 : 0 })).map(r => finish(r, pts, 'valhalla')); }
    catch (e) { console.warn('valhalla:', e.message); return osrmRoutes(pts, alternatives); }
  }
  return refineAll(await osrmRoutes(pts, alternatives), pts, opt);
}
const refineAll = (list, pts, opt) => Promise.all(list.map(r => r.engine === 'valhalla' ? r : refine(r, r.vias.length && !pts.some(p => p.via) ? [pts[0], ...r.vias, ...pts.slice(1)] : pts, opt).catch(e => { console.warn('refine:', e.message); return r; })));
const routeOpts = b => ({ freeways: !!b.freeways, avoid: (b.avoid ?? []).slice(0, 20).map(p => ({ lon: num(p.lon, -180, 180, 'longitude'), lat: num(p.lat, -90, 90, 'latitude') })) });
async function apiRoute(b) {
  const from = place(b.from), to = place(b.to), mid = (b.mid ?? []).slice(0, 60).map(m => ({ ...place(m), via: !!m.via, bearing: m.bearing, range: m.range }));
  if (b.heading != null) { from.bearing = num(b.heading, 0, 360, 'heading'); from.range = 60; }
  const opt = routeOpts(b);
  try { return { routes: await routeThrough([from, ...mid, to], opt) }; }
  catch (e) {
    // Heading can rule out every nearby road (parking lot, ramp); retry without it.
    if (from.bearing == null) throw e;
    delete from.bearing;
    return { routes: await routeThrough([from, ...mid, to], opt) };
  }
}
/** The best route plus different corridors worth comparing on weather. */
async function apiCompare(b) {
  const from = place(b.from), to = place(b.to), stops = (b.stops ?? []).slice(0, 8).map(place);
  const opt = routeOpts(b), ends = [from, ...stops, to];
  let crow = 0; for (let i = 1; i < ends.length; i++) crow += haversine([ends[i - 1].lon, ends[i - 1].lat], [ends[i].lon, ends[i].lat]);
  let found = crow < REACH ? await routeThrough(ends, { ...opt, alternatives: !stops.length }) : await osrmRoutes(ends, !stops.length);
  const seen = found.map(cells);
  const direct = haversine([from.lon, from.lat], [to.lon, to.lat]);
  if (!stops.length && direct > 250e3) {
    const cand = JUNCTIONS.filter(c => {
      const a = haversine([from.lon, from.lat], c), z = haversine(c, [to.lon, to.lat]);
      return a > 80e3 && z > 80e3 && a + z < direct * 1.3;
    });
    if (cand.length) {
      const all = [[from.lon, from.lat], ...cand, [to.lon, to.lat]].map(p => p.join(',')).join(';'), last = cand.length + 1;
      try {
        const [out, back] = await Promise.all([osrm(`/table/v1/driving/${all}?sources=0`), osrm(`/table/v1/driving/${all}?destinations=${last}`)]);
        const best = found[0].dur;
        const ranked = cand.map((c, i) => ({ c, dur: out.durations[0][i + 1] + back.durations[i + 1][0] }))
          .filter(x => x.dur && x.dur < best * 1.25).sort((x, y) => x.dur - y.dur);
        let tries = 0;
        for (const { c } of ranked) {
          if (found.length >= 4 || tries >= 4) break;
          if (found.some(r => project(r, c).off < 60e3)) continue;
          tries++;
          // Pin to the carriageway going our way, so the route doesn't double back.
          const via = { lon: c[0], lat: c[1], via: true, bearing: bearing([from.lon, from.lat], [to.lon, to.lat]), range: 90 };
          const [r] = await osrmRoutes([from, via, to]).catch(() => []);
          if (!r || r.dur > best * 1.3) continue;
          const mine = cells(r), dup = seen.some(s => [...mine].filter(x => s.has(x)).length / mine.size > 0.85);
          if (!dup) { found.push(r); seen.push(mine); }
        }
      } catch (e) { console.warn('corridor search:', e.message); }
    }
  }
  found = (await refineAll(found, ends, opt)).sort((a, b) => a.dur - b.dur);
  // Two corridors can share highway names; tell them apart by a town only one passes.
  for (const r of found) if (found.some(o => o !== r && o.label === r.label) && r.vias[0]) r.label += ` via ${townNear(r.vias[0].lon, r.vias[0].lat)?.split(',')[0]}`;
  return { routes: found };
}

// ---- forecasts ----
const M15 = { temp: 'temperature_2m', precip: 'precipitation', snow: 'snowfall', code: 'weather_code', vis: 'visibility', gust: 'wind_gusts_10m', wind: 'wind_speed_10m', dir: 'wind_direction_10m' };
const HR = { ...M15, prob: 'precipitation_probability', day: 'is_day' };
const wx = new Map(), WXFILE = path.join(DATA, 'forecast.json');
try { for (const [k, v] of JSON.parse(await readFile(WXFILE, 'utf8'))) if (now() - v.at < 86400) wx.set(k, v); } catch {}
const ttl = lead => lead < 3 * 3600 ? 600 : lead < 12 * 3600 ? 1200 : lead < 48 * 3600 ? 3600 : 10800;
const wxKey = p => `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
async function fetchWx(pts) {
  const q = new URLSearchParams({
    latitude: pts.map(p => p.lat.toFixed(3)).join(), longitude: pts.map(p => p.lon.toFixed(3)).join(),
    minutely_15: Object.values(M15).join(), hourly: Object.values(HR).join(),
    forecast_minutely_15: '192', forecast_hours: '168', past_hours: '6', timeformat: 'unixtime', timezone: 'auto',
  });
  const j = await (await get('https://api.open-meteo.com/v1/forecast?' + q, { timeout: 30000 })).json();
  (Array.isArray(j) ? j : [j]).forEach((r, i) => {
    const pick = (src, map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, src[v]]));
    wx.set(wxKey(pts[i]), { at: now(), off: r.utc_offset_seconds, m0: r.minutely_15.time[0], m: pick(r.minutely_15, M15), h0: r.hourly.time[0], h: pick(r.hourly, HR) });
  });
}
// Points wait in one queue, nearest first. Requests answer quickly with whatever is known,
// even if old, and `pending` says how many points are still being refreshed.
let wxQueue = new Map(), wxWorkers = 0, wxError = null;
const wxFlying = new Set();
async function wxWorker() {
  wxWorkers++; let bad = 0;
  while (wxQueue.size && bad < 3) {
    const take = [...wxQueue].slice(0, 10); take.forEach(([k]) => { wxQueue.delete(k); wxFlying.add(k); });
    try { await fetchWx(take.map(x => x[1])); wxError = null; bad = 0; }
    catch (e) { bad++; wxError = e.upstream === 429 ? 'The weather service is limiting requests' : e.message; if (bad < 3) take.forEach(([k, p]) => wxQueue.set(k, p)); await sleep(1500 * bad); }
    finally { take.forEach(([k]) => wxFlying.delete(k)); }
  }
  if (--wxWorkers === 0) {
    wxQueue.clear();
    for (const [k, v] of wx) if (now() - v.at > 86400) wx.delete(k);
    writeAtomic(WXFILE, JSON.stringify([...wx])).catch(() => {});
  }
}
async function apiForecast(b) {
  if (!Array.isArray(b.points) || b.points.length > 300) throw new HttpError(400, 'Bad points');
  const pts = b.points.map(p => ({ ...place(p), lead: +p.lead || 0 })).map(p => ({ ...p, k: wxKey(p) }));
  const old = p => { const c = wx.get(p.k); return !c || !c.h.wind || now() - c.at > ttl(p.lead); };
  if (!b.waiting) {
    // Newest request goes to the front, places with no forecast at all before mere refreshes.
    const need = pts.filter(p => old(p) && !wxFlying.has(p.k)).sort((x, y) => wx.has(x.k) - wx.has(y.k));
    if (need.length) wxQueue = new Map([...need.map(p => [p.k, p]), ...wxQueue]);
    for (let n = Math.min(3 - wxWorkers, Math.ceil(need.length / 10)); n > 0; n--) wxWorker();
  }
  const busy = () => pts.filter(p => wxQueue.has(p.k) || wxFlying.has(p.k)).length;
  for (let i = 0; i < 8 && busy(); i++) await sleep(250);
  const pending = busy();
  return { now: now(), pending, error: pending ? null : pts.some(old) ? wxError : null, points: pts.map(p => ({ ...(wx.get(p.k) ?? null), town: townNear(p.lon, p.lat) })) };
}

// ---- NWS warnings, watches and advisories crossing the route ----
const alertCache = new Map(), known = new Map(); // known: every alert seen, by id, until it ends
let knownAt = 0;
const ALERTS = process.env.STORMWINDOW_ALERTS_URL ?? 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/1/query';
async function apiAlerts(b) {
  if (!Array.isArray(b.path) || b.path.length < 2 || b.path.length > 400) throw new HttpError(400, 'Bad path');
  const line = b.path.map(p => [num(p[0], -180, 180, 'longitude'), num(p[1], -90, 90, 'latitude')]);
  const key = JSON.stringify(line), hit = alertCache.get(key);
  if (hit && now() - hit.at < 240) return hit;
  const body = new URLSearchParams({
    geometry: JSON.stringify({ paths: [line], spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPolyline', inSR: '4326', outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: 'prod_type,phenom,sig,onset,ends,expiration,url,wfo', f: 'geojson', geometryPrecision: '3', maxAllowableOffset: '0.01',
  });
  // This service sometimes errors or wrongly says "none", so retry, and believe "none" only when repeated.
  let j = null, empties = 0;
  for (let i = 0; i < 4 && !j; i++) {
    if (i) await sleep(700 * i);
    const r = await get(ALERTS, { method: 'POST', body, timeout: 15000 }).then(x => x.json()).catch(() => null);
    if (r?.features?.length || (r?.features && ++empties >= 2)) j = r;
  }
  if (!j) {
    for (const [k, a] of known) if (a.ends < now()) known.delete(k);
    if (!knownAt) throw new HttpError(502, 'NWS alerts unavailable');
    return { at: knownAt, stale: true, alerts: [...known.values()] };
  }
  const ts = s => { const n = Date.parse(s); return Number.isFinite(n) ? n / 1000 : null; };
  const out = { at: now(), alerts: j.features.map(({ properties: p, geometry }) => ({
    name: p.prod_type, phenom: p.phenom, sig: p.sig, wfo: p.wfo, url: p.url, geometry,
    onset: ts(p.onset) ?? 0, ends: ts(p.ends) ?? ts(p.expiration) ?? now() + 21600,
  })) };
  knownAt = out.at; for (const a of out.alerts) known.set(a.url ?? JSON.stringify([a.name, a.onset, a.wfo]), a);
  if (alertCache.size > 12) alertCache.clear();
  alertCache.set(key, out);
  return out;
}

// ---- measured wind: airport and roadside weather stations, most reporting every 20 to 60 minutes ----
const windCache = new Map();
async function apiWind(q) {
  const lat = num(q.get('lat'), -90, 90, 'latitude'), lon = num(q.get('lon'), -180, 180, 'longitude');
  const a = Math.round(lat * 2) / 2, b = Math.round(lon * 2) / 2, k = `${a},${b}`; let c = windCache.get(k);
  if (!c || now() - c.at > 240) {
    const r = await get(`https://aviationweather.gov/api/data/metar?bbox=${a - 0.9},${b - 1.1},${a + 0.9},${b + 1.1}&format=json`, { timeout: 12000 }), text = await r.text();
    c = { at: now(), list: (text ? JSON.parse(text) : []).filter(m => Number.isFinite(m.wspd) && Number.isFinite(m.lat)).map(m => ({
      name: String(m.name ?? m.icaoId).split(',')[0], lat: m.lat, lon: m.lon, t: m.obsTime,
      wind: m.wspd * 1.852, gust: Number.isFinite(m.wgst) ? m.wgst * 1.852 : null, dir: Number.isFinite(m.wdir) && m.wspd > 0 ? m.wdir : null })) };
    windCache.set(k, c); if (windCache.size > 50) windCache.delete(windCache.keys().next().value);
  }
  return { stations: c.list };
}

// ---- radar ----
const IEM = 'https://mesonet.agron.iastate.edu';
let hrrr = null;
async function apiRadar() {
  if (hrrr && now() - hrrr.at < 300) return hrrr;
  // The last frame is written last, so its run time is one whose frames all exist.
  const j = await (await get(`${IEM}/data/gis/images/4326/hrrr/refp_1080.json`)).json();
  const init = Date.parse(j.model_init_utc) / 1000;
  return hrrr = { at: now(), init, stamp: new Date(init * 1000).toISOString().replace(/\D/g, '').slice(0, 12), maxMin: j.forecast_minute };
}

// ---- tiles: cached on this laptop so covered ground works without signal ----
const memo = new Map();
const remember = (k, v) => { memo.set(k, v); if (memo.size > 1200) memo.delete(memo.keys().next().value); return v; };
/** Public land, colored by who manages it. The lines move rarely, so tiles are kept for a day. */
async function landTile(z, x, y) {
  const k = `land/${z}/${x}/${y}`; if (memo.has(k)) return memo.get(k);
  const r = await get(`https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer/tile/${z}/${y}/${x}`);
  return remember(k, { type: 'image/png', body: Buffer.from(await r.arrayBuffer()), age: 86400 });
}
/** Rounded to about 100 m. An answer with a missing part isn't kept, so asking again can fill it in. */
async function apiWhere(b) {
  const lon = +(+b?.lon).toFixed(3), lat = +(+b?.lat).toFixed(3); if (b?.lon == null || b?.lat == null || !(Math.abs(lon) <= 180 && Math.abs(lat) <= 90)) throw new HttpError(400, 'Need a position');
  const k = `where/${lon},${lat}`; if (memo.has(k)) return memo.get(k);
  const v = { ...await lookAt(lon, lat, async u => (await get(u, { timeout: 12000 })).json()), town: townNear(lon, lat) ?? null };
  return v.failed.length ? v : remember(k, v);
}
async function radarTile(layer, z, x, y) {
  if (!/^(nexrad-n0q-900913(-m\d\dm)?|hrrr::REFP-F\d{4}-\d{12}|goes_(east|west)_conus_ch13)$/.test(layer)) throw new HttpError(404, 'Unknown layer');
  const live = layer.startsWith('hrrr') ? '' : Math.floor(now() / 300), k = `${layer}/${live}/${z}/${x}/${y}`;
  if (memo.has(k)) return memo.get(k);
  const r = await get(`${IEM}/cache/tile.py/1.0.0/${layer}/${z}/${x}/${y}.png`);
  return remember(k, { type: 'image/png', body: Buffer.from(await r.arrayBuffer()), age: live ? 120 : 86400 });
}
const OFM = 'https://tiles.openfreemap.org';
let planet = null;
async function planetUrl() {
  if (planet && now() - planet.at < 43200) return planet.url;
  const f = path.join(DATA, 'planet.json');
  try {
    const url = (await (await get(`${OFM}/planet`)).json()).tiles[0];
    planet = { at: now(), url }; await writeAtomic(f, JSON.stringify(planet));
  } catch (e) { planet ??= JSON.parse(await readFile(f, 'utf8').catch(() => { throw e; })); }
  return planet.url;
}
async function cached(file, url, type) {
  const f = path.join(DATA, 'tiles', file);
  try { return { type, body: await readFile(f), age: 604800, disk: true }; } catch {}
  const body = Buffer.from(await (await get(typeof url === 'string' ? url : await url())).arrayBuffer());
  await writeAtomic(f, body);
  return { type, body, age: 604800 };
}
const baseTile = (z, x, y) => cached(`base/${z}/${x}/${y}.pbf`, async () => (await planetUrl()).replace('{z}', z).replace('{x}', x).replace('{y}', y), 'application/x-protobuf');
// Ground height, packed into the colors of a PNG (Terrarium format).
const elevTile = (z, x, y) => cached(`elev/${z}/${x}/${y}.png`, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, 'image/png');
// The stock dark style is nearly black on black. Lift the streets and names so they read at a glance.
const NIGHT = {
  background: { 'background-color': '#19222d' }, water: { 'fill-color': '#0e3350' }, waterway: { 'line-color': '#1d4a6c' }, water_name: { 'text-color': '#8fc0e6', 'text-halo-color': '#0e3350' },
  landuse_residential: { 'fill-color': '#222d3a', 'fill-opacity': 0.8 }, landuse_park: { 'fill-color': '#1c3330' }, landcover_wood: { 'fill-color': '#1c3330', 'fill-pattern': null },
  building: { 'fill-color': '#27323f', 'fill-outline-color': '#354353' }, highway_path: { 'line-color': '#455364' }, highway_minor: { 'line-color': '#56677a', 'line-opacity': 1 },
  highway_major_casing: { 'line-color': '#111922' }, highway_major_inner: { 'line-color': '#7d8fa3' }, highway_major_subtle: { 'line-color': '#5c6d80' },
  highway_motorway_casing: { 'line-color': '#0c131b' }, highway_motorway_inner: { 'line-color': '#a3b2c2' }, highway_motorway_subtle: { 'line-color': '#7d8fa3' },
  boundary_state: { 'line-color': '#76859a' }, 'boundary_country_z0-4': { 'line-color': '#8896a8' }, 'boundary_country_z5-': { 'line-color': '#8896a8' },
};
function nightStyle(s) {
  for (const l of s.layers) {
    for (const [k, v] of Object.entries(NIGHT[l.id] ?? {})) { if (v === null) delete l.paint[k]; else l.paint[k] = v; }
    if (/^railway/.test(l.id)) l.paint['line-color'] = /dash/.test(l.id) ? '#19222d' : '#3b4857';
    if (l.type === 'symbol' && l.layout?.['text-field'] && l.id !== 'water_name') Object.assign(l.paint, { 'text-color': /^place/.test(l.id) ? '#eef3f8' : '#d3dde7', 'text-halo-color': '#141c25', 'text-halo-width': 1.6 });
  }
}
async function mapStyle(name, origin) {
  const s = JSON.parse((await cached(`style-${name}.json`, `${OFM}/styles/${name}`, '')).body);
  for (const src of Object.values(s.sources)) {
    if (src.type === 'vector') { delete src.url; src.tiles = [`${origin}/tiles/base/{z}/{x}/{y}`]; src.maxzoom = 14; src.attribution = '© OpenMapTiles © OpenStreetMap'; }
    if (src.type === 'raster') src.tiles = [`${origin}/tiles/shade/{z}/{x}/{y}`];
  }
  if (name === 'dark') nightStyle(s);
  s.sprite = `${origin}/tiles/sprite/${s.sprite.split('/').pop()}`;
  s.glyphs = `${origin}/tiles/font/{fontstack}/{range}`;
  return s;
}

let offline = { state: 'idle' };
async function saveOffline() {
  const trip = JSON.parse(await readFile(TRIP, 'utf8').catch(() => 'null'));
  if (!trip?.route) throw new HttpError(400, 'Plan a route first');
  if (offline.state === 'running') return offline;
  const want = new Set(), { coords } = trip.route;
  const tile = ([lon, lat], z) => {
    const n = 2 ** z, r = lat * Math.PI / 180;
    return [Math.floor((lon + 180) / 360 * n), Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n)];
  };
  for (let i = 0; i < coords.length - 1; i++) {
    const n = Math.max(1, Math.ceil(haversine(coords[i], coords[i + 1]) / 800));
    for (let k = 0; k <= n; k++) {
      const p = [0, 1].map(j => coords[i][j] + (coords[i + 1][j] - coords[i][j]) * k / n);
      for (let z = 4; z <= 14; z++) {
        const [x, y] = tile(p, z), w = z <= 11 ? 1 : 0;
        for (let a = -w; a <= w; a++) for (let b = -w; b <= w; b++) want.add(`${z}/${x + a}/${y + b}`);
        if (z === 11) want.add(`${z}/${x}/${y}/elev`);
      }
    }
  }
  const list = [...want]; let i = 0;
  offline = { state: 'running', done: 0, total: list.length, bytes: 0, failed: 0 };
  Promise.all(Array.from({ length: 6 }, async () => {
    while (i < list.length) {
      const [z, x, y, elev] = list[i++].split('/');
      try { const t = await (elev ? elevTile : baseTile)(z, x, y); if (!t.disk) offline.bytes += t.body.length; } catch { offline.failed++; if (offline.failed % 20 === 0) await sleep(3000); }
      offline.done++;
    }
  })).then(() => { offline.state = 'done'; });
  return offline;
}

// ---- rest areas and truck stops along the route, from lib/stops.json and the map itself ----
const STOPS = path.join(ROOT, 'lib/stops.json'), cell = (lon, lat) => `${Math.floor(lat * 20)},${Math.floor(lon * 20)}`;
let stops = { mtime: 0, list: [] };
const chains = JSON.parse(await readFile(path.join(ROOT, 'lib/chains.json'), 'utf8').catch(() => '[]')); // the chains' own lists, from tools/fetch-chains.mjs
async function apiStops(b) {
  if (!Array.isArray(b.path) || b.path.length < 2 || b.path.length > 20000) throw new HttpError(400, 'Bad path');
  const m = (await stat(STOPS)).mtimeMs;
  if (m !== stops.mtime) stops = { mtime: m, list: JSON.parse(await readFile(STOPS, 'utf8')) };
  const line = b.path.map(p => [num(p[0], -180, 180, 'longitude'), num(p[1], -90, 90, 'latitude')]), on = new Set(), tiles = new Set();
  for (let i = 1; i < line.length; i++) {
    const n = Math.max(1, Math.ceil(haversine(line[i - 1], line[i]) / 800));
    for (let k = 0; k <= n; k++) {
      const lon = line[i - 1][0] + (line[i][0] - line[i - 1][0]) * k / n, lat = line[i - 1][1] + (line[i][1] - line[i - 1][1]) * k / n;
      on.add(cell(lon, lat));
      // Everything within about 1 km of the road.
      for (const dx of [-0.012, 0.012]) for (const dy of [-0.009, 0.009]) tiles.add(tileAt(lon + dx, lat + dy, 14).join('/'));
    }
  }
  const missing = () => [...tiles].filter(t => !scanned.has(t));
  let left = missing();
  if (left.length && !(b.waiting && scanning)) { scanQueue = left; for (let n = Math.min(6 - scanning, left.length); n > 0; n--) scan(); }
  for (let i = 0; i < 6 && scanning && scanQueue.length; i++) await sleep(250);
  left = missing();
  const near = p => { for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) if (on.has(cell(p.lon + a / 20, p.lat + c / 20))) return true; return false; };
  const seen = [...tiles].flatMap(t => scanned.get(t) ?? []), trucks = seen.filter(p => p.kind === 'truck');
  // Wait for the map to be read here first, so a place doesn't appear twice under two ids.
  const extra = missingFrom(trucks, chains.filter(c => { const t = tileAt(c.lon, c.lat, 14).join('/'); return tiles.has(t) && scanned.has(t); }));
  return { left: left.length, total: tiles.size, searching: scanning > 0, places: [...stops.list.filter(near), ...seen, ...extra] };
}
// Truck stops by name, read from the same map tiles the app draws. Each tile is read once and remembered.
const CHAIN = /^(love'?s|pilot|flying j|ta\b|travelcenters of america|petro\b|sapp bro|little america|bosselman|buc-ee|iowa 80|one9)/i, OTHER = /truck ?stop|truck (station|plaza)|truck (&|and) travel|travel (plaza|center|stop)|^fat dogs?\b|^maveri[ck]+\b/i;
// Both lists count as truck stops; the CHAIN ones are the big ones, usually open all night.
const SCANFILE = path.join(DATA, 'tile-stops-4.json');
const scanned = new Map(JSON.parse(await readFile(SCANFILE, 'utf8').catch(() => '[]')));
let scanQueue = [], scanning = 0, unsaved = 0;
function tileAt(lon, lat, z) {
  const n = 2 ** z, r = lat * Math.PI / 180;
  return [z, Math.floor((lon + 180) / 360 * n), Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n)];
}
async function scan() {
  scanning++; let bad = 0;
  while (scanQueue.length && bad < 8) {
    const key = scanQueue.shift(), [z, x, y] = key.split('/').map(Number);
    if (scanned.has(key)) continue;
    try {
      const layer = new VectorTile(new PbfReader((await baseTile(z, x, y)).body)).layers.poi, found = [];
      for (let i = 0; i < (layer?.length ?? 0); i++) {
        const f = layer.feature(i), p = f.properties, name = p['name:latin'] ?? p.name ?? '';
        const eat = !!name && ['fast_food', 'restaurant', 'cafe'].includes(p.class);
        if (!eat && !(p.class === 'fuel' && p.subclass !== 'charging_station' && (CHAIN.test(name) || OTHER.test(name))) && !(p.subclass === 'convenience' && (CHAIN.test(name) || OTHER.test(name)))) continue;
        const g = f.toGeoJSON(x, y, z).geometry, [lon, lat] = g.type === 'Point' ? g.coordinates : g.coordinates[0];
        if (tileAt(lon, lat, z).join('/') !== key) continue; // tiles overlap at the edges
        if (eat) { found.push({ id: `f${lon.toFixed(4)},${lat.toFixed(4)}`, kind: 'food', eat: p.class, name, lon: +lon.toFixed(5), lat: +lat.toFixed(5), osm: osmId(f.id), town: townNear(lon, lat) }); continue; }
        found.push({ id: `t${lon.toFixed(4)},${lat.toFixed(4)}`, kind: 'truck', name, lon: +lon.toFixed(5), lat: +lat.toFixed(5), major: CHAIN.test(name), area: p.class === 'fuel' || undefined, osm: osmId(f.id), town: townNear(lon, lat) });
      }
      scanned.set(key, found); bad = 0;
      if (++unsaved >= 300) { unsaved = 0; writeAtomic(SCANFILE, JSON.stringify([...scanned])).catch(() => {}); }
    } catch (e) { if (e.upstream === 404) scanned.set(key, []); else { bad++; scanQueue.push(key); await sleep(1500); } }
  }
  if (--scanning === 0) { unsaved = 0; writeAtomic(SCANFILE, JSON.stringify([...scanned])).catch(() => {}); }
}
async function apiSearch(q) {
  const s = new URLSearchParams({ q: String(q.get('q') ?? '').slice(0, 150), limit: '6', lang: 'en' });
  if (q.get('lat')) { s.set('lat', num(q.get('lat'), -90, 90, 'latitude').toFixed(1)); s.set('lon', num(q.get('lon'), -180, 180, 'longitude').toFixed(1)); }
  const text = s.get('q'), local = /\d/.test(text) ? [] : findTowns(text);
  let j;
  try { j = await (await get('https://photon.komoot.io/api/?' + s, { timeout: 5000 })).json(); }
  catch (e) {
    if (local.length) return { results: local };
    // Second opinion for addresses and places; this service allows light use only.
    const n = await (await get('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q: text, format: 'jsonv2', limit: '5', countrycodes: 'us,ca' }), { timeout: 8000 })).json();
    return { results: n.map(x => ({ name: x.name || x.display_name.split(',').slice(0, 2).join(''), detail: x.display_name.split(', ').slice(1, 4).join(', '), lon: +x.lon, lat: +x.lat, osm: x.osm_type ? x.osm_type[0].toUpperCase() + x.osm_id : null, food: /^(restaurant|cafe|fast_food|bar|pub|ice_cream|bakery|food_court|biergarten)$/.test(x.type ?? '') })) };
  }
  const town = f => ['city', 'state', 'county', 'district'].includes(f.properties.type) ? 0 : 1;
  const wantsTown = !/\d/.test(s.get('q'));
  if (wantsTown) j.features.sort((a, b) => town(a) - town(b));
  return { results: j.features.map(({ properties: p, geometry: g }) => {
    const street = [p.housenumber, p.street].filter(Boolean).join(' '), name = p.name ?? (street || p.city);
    return { name, detail: [...new Set([street, p.city, p.state, p.countrycode !== 'US' && p.country])].filter(x => x && x !== name).join(', '), lon: g.coordinates[0], lat: g.coordinates[1], osm: p.osm_type && p.osm_id ? p.osm_type[0].toUpperCase() + p.osm_id : null, food: /^(restaurant|cafe|fast_food|bar|pub|ice_cream|bakery|food_court|biergarten)$/.test(p.osm_value ?? '') };
  }) };
}

// ---- opening hours, from OpenStreetMap ----
/** Map tiles tack the kind of object onto the end of its number. */
const osmId = id => { const k = { 1: 'N', 2: 'W', 3: 'R' }[id % 10]; return k && id > 10 ? k + Math.floor(id / 10) : undefined; };
const HOURSFILE = path.join(DATA, 'hours.json'), hours = new Map(JSON.parse(await readFile(HOURSFILE, 'utf8').catch(() => '[]')));
let hoursTail = Promise.resolve();
async function apiHours(b) {
  const ids = [...new Set(b.ids)].filter(i => /^[NWR]\d{1,14}$/.test(i)).slice(0, 400), fresh = i => now() - (hours.get(i)?.at ?? 0) < 14 * 86400;
  // One request a second at most, 50 places each.
  const run = hoursTail.then(async () => {
    const need = ids.filter(i => !fresh(i));
    for (let k = 0; k < need.length; k += 50) {
      const part = need.slice(k, k + 50);
      const j = await (await get('https://nominatim.openstreetmap.org/lookup?' + new URLSearchParams({ format: 'jsonv2', extratags: '1', osm_ids: part.join() }), { timeout: 12000 })).json();
      const got = new Map(j.map(x => [x.osm_type[0].toUpperCase() + x.osm_id, x.extratags?.opening_hours ?? '']));
      part.forEach(i => hours.set(i, { at: now(), h: String(got.get(i) ?? '').slice(0, 300) }));
      await sleep(1100);
    }
    if (need.length) await writeAtomic(HOURSFILE, JSON.stringify([...hours]));
  });
  hoursTail = run.catch(() => {}); let failed = false;
  await run.catch(e => { failed = true; console.warn('hours:', e.message); });
  return { failed, hours: Object.fromEntries(ids.filter(i => hours.has(i)).map(i => [i, hours.get(i).h])) };
}

// ---- gas and food close to the road just ahead, read from the same map tiles ----
async function apiNearby(b) {
  if (!Array.isArray(b.path) || b.path.length < 2 || b.path.length > 5000 || !['gas', 'food'].includes(b.kind)) throw new HttpError(400, 'Bad request');
  const tiles = new Set(), out = [];
  for (let i = 1; i < b.path.length; i++) {
    const [p, q] = [b.path[i - 1], b.path[i]].map(x => [num(x[0], -180, 180, 'longitude'), num(x[1], -90, 90, 'latitude')]), n = Math.max(1, Math.ceil(haversine(p, q) / 800));
    for (let k = 0; k <= n; k++) for (const dx of [-0.01, 0.01]) for (const dy of [-0.008, 0.008]) { if (tiles.size < 500) tiles.add(tileAt(p[0] + (q[0] - p[0]) * k / n + dx, p[1] + (q[1] - p[1]) * k / n + dy, 14).join('/')); }
  }
  const list = [...tiles]; let next = 0, failed = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < list.length) {
      const key = list[next++], [z, x, y] = key.split('/').map(Number);
      try {
        const layer = new VectorTile(new PbfReader((await baseTile(z, x, y)).body)).layers.poi;
        for (let i = 0; i < (layer?.length ?? 0); i++) {
          const f = layer.feature(i), p = f.properties, fuel = p.class === 'fuel' && p.subclass !== 'charging_station', name = p['name:latin'] ?? p.name ?? (fuel ? 'Gas station' : '');
          if (!name || !(b.kind === 'gas' ? fuel || p.subclass === 'convenience' && (CHAIN.test(name) || OTHER.test(name)) : ['fast_food', 'restaurant', 'cafe'].includes(p.class))) continue;
          const g = f.toGeoJSON(x, y, z).geometry, [lon, lat] = g.type === 'Point' ? g.coordinates : g.coordinates[0]; if (tileAt(lon, lat, z).join('/') !== key) continue;
          out.push({ id: `${b.kind[0]}${lon.toFixed(4)},${lat.toFixed(4)}`, osm: osmId(f.id), eat: b.kind === 'food' ? p.class : undefined, major: (b.kind === 'gas' && CHAIN.test(name)) || undefined, kind: b.kind, name, lon: +lon.toFixed(5), lat: +lat.toFixed(5), town: townNear(lon, lat) });
        }
      } catch (e) { if (e.upstream !== 404) failed++; }
    }
  }));
  return { places: out, failed, total: list.length };
}

// ---- interesting places: looked up one half-degree square at a time, nearest first, and kept for a month ----
const SIGHTS = path.join(DATA, 'sights-5.json'), sightCells = new Map(JSON.parse(await readFile(SIGHTS, 'utf8').catch(() => '[]'))), sightBad = new Map();
let sightQueue = [], sightBusy = 0;
const wiki = async (host, q) => (await get(`https://${host}/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...q })}`, { timeout: 20000 })).json();
const form = q => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/sparql-results+json, application/json' }, body: new URLSearchParams(q), timeout: 45000 });
let wikiRest = 0; // when Wikipedia or Wikidata says slow down, do without their extras for a while
async function extra(host, q) {
  if (now() < wikiRest) return null;
  try { await sleep(1000); return await wiki(host, q); } catch (e) { wikiRest = now() + (e.upstream === 429 ? 300 : 60); console.warn('sights extras:', e.message.slice(0, 60)); return null; }
}
/** Merge what we have for a square, then add how well known each place is. */
async function describe(osm, wd) {
  const list = merge(osm, wd, haversine), known = list.filter(p => p.wd && !p.known);
  for (let i = 0; i < known.length; i += 50) {
    const part = known.slice(i, i + 50), j = await extra('www.wikidata.org', { action: 'wbgetentities', ids: part.map(p => p.wd).join('|'), props: 'sitelinks|descriptions', languages: 'en' });
    for (const p of part) { const e = j?.entities?.[p.wd]; if (!e) continue; p.links = Object.keys(e.sitelinks ?? {}).filter(k => k.endsWith('wiki') && k !== 'commonswiki' && k !== 'cebwiki').length; p.wiki = e.sitelinks?.enwiki?.title; p.text ??= e.descriptions?.en?.value; }
  }
  return list.map(({ wd, known, ...p }) => ({ ...p, min: visitTime(p), score: score(p), town: townNear(p.lon, p.lat) })).filter(p => p.score >= 0.5);
}
/** A few lines from Wikipedia for the places asked about, kept with the place. */
async function apiAbout(b) {
  const want = new Set((Array.isArray(b.ids) ? b.ids : []).slice(0, 20)), found = new Map(); let changed = false;
  for (const c of sightCells.values()) for (const p of c.list) if (want.has(p.id) && p.wiki) (found.get(p.wiki) ?? found.set(p.wiki, []).get(p.wiki)).push(p);
  const need = [...found].filter(([, l]) => !l[0].long).map(([t]) => t);
  if (need.length) {
    const j = await extra('en.wikipedia.org', { action: 'query', prop: 'extracts', exintro: '1', explaintext: '1', exsentences: '3', exlimit: '20', redirects: '1', titles: need.join('|') });
    const to = new Map([...(j?.query?.normalized ?? []), ...(j?.query?.redirects ?? [])].map(x => [x.from, x.to])), pages = new Map((j?.query?.pages ?? []).map(x => [x.title, x.extract]));
    for (const w of need) { let t = w; for (let k = 0; k < 3 && to.has(t); k++) t = to.get(t); const x = pages.get(t)?.replace(/\s*\([^()]*\)/g, '').replace(/\s+/g, ' ').trim(); if (x) for (const p of found.get(w)) { p.text = x.slice(0, 600); p.long = true; p.min = visitTime(p); p.score = score(p); changed = true; } }
  }
  if (changed) await writeAtomic(SIGHTS, JSON.stringify([...sightCells]));
  return { places: Object.fromEntries([...found.values()].flat().filter(p => p.long).map(p => [p.id, { text: p.text, min: p.min, score: p.score, long: true }])) };
}
const sightDone = k => { const c = sightCells.get(k); return c?.full && now() - c.at < 30 * 86400; };
/** Wikidata is quick and has the best places, so every square gets that first. OpenStreetMap's query server is often busy, so it fills in after. */
async function sightWork() {
  sightBusy++; let slow = 2000;
  try {
    while (sightQueue.length) {
      const first = sightQueue.findIndex(k => !sightCells.has(k)), [key] = sightQueue.splice(Math.max(0, first), 1); if (sightDone(key)) continue;
      const box = boxOf(key);
      try {
        if (first >= 0) {
          const wd = (await (await get('https://query.wikidata.org/sparql', form({ query: wikidataQuery(box) }))).json()).results.bindings;
          sightCells.set(key, { at: now(), wd, list: await describe([], wd) }); sightQueue.push(key);
        } else {
          const j = await (await get('https://overpass-api.de/api/interpreter', form({ data: osmQuery(box) }))).json(); if (/error|timed out/i.test(j.remark ?? '')) throw new Error(j.remark);
          sightCells.set(key, { at: now(), full: true, list: await describe(j.elements, sightCells.get(key).wd ?? []) }); slow = 2000;
        }
        slow = 2000; sightBad.delete(key); await writeAtomic(SIGHTS, JSON.stringify([...sightCells]));
      } catch (e) { sightBad.set(key, now()); console.warn('sights', key, e.message.replace(/\s+/g, ' ').slice(0, 90)); slow = Math.min(120e3, Math.max(slow * 2, e.upstream === 429 ? 30e3 : 0)); }
      await sleep(slow > 2000 ? slow : first >= 0 ? 1200 : slow);
    }
  } finally { sightBusy--; }
}
function apiSights(b) {
  if (!Array.isArray(b.path) || b.path.length < 2 || b.path.length > 20000) throw new HttpError(400, 'Bad path');
  const line = b.path.map(p => [num(p[0], -180, 180, 'longitude'), num(p[1], -90, 90, 'latitude')]), want = new Set(); // in driving order, so what's ahead comes first
  for (let i = 1; i < line.length; i++) {
    const n = Math.max(1, Math.ceil(haversine(line[i - 1], line[i]) / 3000));
    for (let k = 0; k <= n; k++) { const lon = line[i - 1][0] + (line[i][0] - line[i - 1][0]) * k / n, lat = line[i - 1][1] + (line[i][1] - line[i - 1][1]) * k / n; for (const dx of [0, -0.1, 0.1]) for (const dy of [0, -0.08, 0.08]) want.add(cellOf(lon + dx, lat + dy)); }
  }
  if (want.size > 400) throw new HttpError(400, 'Route too long');
  const left = [...want].filter(k => !sightDone(k)), ready = left.filter(k => now() - (sightBad.get(k) ?? 0) > 120);
  sightQueue = ready; if (ready.length && !sightBusy) sightWork();
  return { left: left.length, total: want.size, searching: sightBusy > 0, places: [...want].flatMap(k => sightCells.get(k)?.list ?? []) };
}

// ---- road work: states that publish an open feed in the national WZDx format ----
const WORK = [
  ['Iowa', [-96.7, 40.3, -90.1, 43.6], 'https://iowa-atms.cloud-q-free.com/api/rest/dataprism/wzdx/wzdxfeed'],
  ['Missouri', [-95.8, 35.9, -89, 40.7], 'https://traveler.modot.org/timconfig/feed/desktop/mo_wzdx.json'],
  ['Kansas', [-102.1, 36.9, -94.5, 40.1], 'https://ks.carsprogram.org/carsapi_v1/api/wzdx'],
  ['South Dakota', [-104.1, 42.4, -96.4, 46], 'https://sd.cdn.iteris-atis.com/wzdx/sd_wzdx_v1.geojson'],
  ['Idaho', [-117.3, 41.9, -111, 49.1], 'https://511.idaho.gov/api/wzdx'],
  ['Washington', [-125, 45.5, -116.9, 49.1], 'https://wzdx.wsdot.wa.gov/api/v4/WorkZoneFeed'],
  ['Oregon', [-124.7, 41.9, -116.4, 46.3], '/WZDx/v4.0/Workzones', 'OR'], // through Oregon's key
  ['Utah', [-114.1, 36.9, -109, 42.1], EVENTS.UT, 'UT'],
  ['Nebraska', [-104.1, 39.9, -95.3, 43.1], 'open:NE'], // no WZDx feed, so its 511 list covers road work too
  ['Iowa incidents', [-96.7, 40.3, -90.1, 43.6], 'open:IA'],
  ['Missouri incidents', [-95.8, 35.9, -89, 40.7], 'open:MO'],
  ['Idaho incidents', [-117.3, 41.9, -111, 49.1], EVENTS.ID, 'ID'], // its road work comes from the open feed above
];
const workCache = new Map();
async function workFeed([state, , url, needs]) {
  const open = url.startsWith('open:') && url.slice(5), events = open || Object.values(EVENTS).includes(url), c = workCache.get(state); if (c && now() - c.at < (c.bad ? 120 : events ? 300 : 1800)) return c;
  try {
    if (open) { workCache.set(state, { at: now(), list: parseOpenEvents(open, (await (await get(eventsUrl(open), { timeout: 15000 })).json()).features, now()) }); return workCache.get(state); }
    if (events) {
      const base = process.env.STORMWINDOW_511_URL ? `${process.env.STORMWINDOW_511_URL}/${needs}/event` : url;
      const text = await (await get(`${base}?${new URLSearchParams({ key: (await readKeys())[needs], format: 'json' })}`, { timeout: 15000 })).text();
      let rows; try { rows = JSON.parse(text); } catch { throw new Error('not a list of events'); }
      workCache.set(state, { at: now(), list: parseEvents(state.split(' ')[0], rows, now(), { work: needs !== 'ID' }) });
      return workCache.get(state);
    }
    const j = await (await (needs ? askOregon(url, (await readKeys())[needs], 'application/json') : get(url, { timeout: 15000 }))).json(), list = [];
    for (const f of j.features ?? []) {
      const p = f.properties ?? {}, core = p.core_details ?? {}, g = f.geometry; if (!g || (core.event_type && core.event_type !== 'work-zone')) continue;
      const from = Date.parse(p.start_date) / 1000 || 0, to = Date.parse(p.end_date) / 1000 || Infinity; if (to < now() || from > now() + 4 * 86400) continue;
      const pts = g.type === 'MultiLineString' ? g.coordinates.flat() : g.type === 'Point' ? [g.coordinates] : g.coordinates; if (!Array.isArray(pts?.[0])) continue;
      list.push({ state, roads: (core.road_names ?? []).map(String), dir: core.direction, text: String(core.description ?? '').trim().slice(0, 300), kind: 'work', ...laneNote(core.description, p.lanes, p.vehicle_impact ?? ''), closed: p.vehicle_impact === 'all-lanes-closed', lanes: p.vehicle_impact, from, to: Number.isFinite(to) ? to : null, pts: [pts[0], pts[pts.length >> 1], pts.at(-1)].map(x => [+x[0], +x[1]]) });
    }
    workCache.set(state, { at: now(), list });
  } catch (e) { workCache.set(state, { at: now(), list: c?.list ?? [], bad: true }); console.warn('road work', state, e.message); }
  return workCache.get(state);
}
async function apiRoadwork(b) {
  if (!Array.isArray(b.path) || b.path.length < 2 || b.path.length > 20000) throw new HttpError(400, 'Bad path');
  const on = new Set();
  for (let i = 1; i < b.path.length; i++) { const [p, q] = [b.path[i - 1], b.path[i]], n = Math.max(1, Math.ceil(haversine(p, q) / 2000)); for (let k = 0; k <= n; k++) on.add(cell(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n)); }
  const keys = await readKeys(), feeds = WORK.filter(([, x, , needs]) => (!needs || keys[needs]) && b.path.some(p => p[0] > x[0] && p[0] < x[2] && p[1] > x[1] && p[1] < x[3])), got = await Promise.all(feeds.map(workFeed));
  const near = p => { for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) if (on.has(cell(p[0] + a / 20, p[1] + c / 20))) return true; return false; };
  return { states: [...new Set(feeds.map(f => f[0].replace(' incidents', '')))], failed: feeds.filter((f, i) => got[i].bad).map(f => f[0]), work: got.flatMap(g => g.list).filter(w => near(w.pts[0]) && near(w.pts.at(-1))).slice(0, 800) };
}

// ---- Wyoming's own report on I-80, section by section ----
let wydot = { at: 0, list: [] }, wydotBusy = null;
async function apiRoadReport() {
  if (now() - wydot.at > 300) await (wydotBusy ??= (async () => {
    const list = parseReport(await (await get('https://www.wyoroad.info/pls/Browse/WRR.RoutesResults?SelectedRoute=I80', { timeout: 15000 })).text());
    if (list.length < 10) throw new HttpError(502, 'The Wyoming road report looks different than expected');
    wydot = { at: now(), list };
  })().finally(() => { wydotBusy = null; }));
  return wydot;
}

// ---- Utah's, Idaho's and Oregon's reports, through their official feeds (each needs a free key, kept in data/keys.json) ----
const KEYS = path.join(DATA, 'keys.json'), readKeys = async () => JSON.parse(await readFile(KEYS, 'utf8').catch(() => '{}'));
const feeds = {}, feedBusy = {}, OREGON = 'https://api.odot.state.or.us', KEYED = [...Object.keys(FEEDS), 'OR'];
const askOregon = (p, key, accept = 'application/xml') => get(`${process.env.STORMWINDOW_511_URL ?? OREGON}${p}`, { timeout: 20000, headers: { accept, 'Ocp-Apim-Subscription-Key': key } });
async function loadOregon(key) {
  const [xml, meta] = await Promise.all([askOregon('/tripcheck/RW/Reports', key).then(r => r.text()), feeds.OR?.meta ?? askOregon('/tripcheck/RW/Metadata', key).then(async r => parseMeta(await r.text()))]);
  let n = 0; try { n = parseOregon(xml, meta).length; } catch { /* said below */ }
  if (!n || !Object.keys(meta.road).length) throw new HttpError(502, 'Oregon accepted the key, but its reports look different than expected');
  return { at: now(), xml, meta };
}
const loadOpen = async st => { const j = await (await get(openUrl(st), { timeout: 20000 })).json(); if (!j.features?.length) throw new HttpError(502, `No ${st} road conditions came back`); return { at: now(), rows: j.features }; };
const loadFeed = (st, key) => st in OPEN ? loadOpen(st) : st === 'OR' ? loadOregon(key) : load511(st, key), readFeed = (st, nums) => st in OPEN ? parseOpen(st, feeds[st].rows, nums, now()) : st === 'OR' ? parseOregon(feeds.OR.xml, feeds.OR.meta, nums) : parse511(st, feeds[st].rows, nums);
async function load511(st, key) {
  const base = process.env.STORMWINDOW_511_URL ? `${process.env.STORMWINDOW_511_URL}/${st}` : FEEDS[st];
  const text = await (await get(`${base}?${new URLSearchParams({ key, format: 'json' })}`, { timeout: 20000 })).text();
  let rows; try { rows = JSON.parse(text); } catch { /* an unknown key can come back as plain text */ }
  if (!Array.isArray(rows)) throw Object.assign(new HttpError(502, `${st} didn't send road conditions. Check the key.`), { badKey: true });
  return { at: now(), rows };
}
async function apiRoads511(q) {
  const keys = await readKeys(), nums = new Set((q.get('roads') ?? '').split(',').filter(x => /^\d+$/.test(x))), out = { list: [], at: {}, needKey: [], failed: [] };
  await Promise.all((q.get('states') ?? '').split(',').filter(st => KEYED.includes(st) || st in OPEN).map(async st => {
    if (!keys[st] && !(st in OPEN)) return out.needKey.push(st);
    try {
      if (now() - (feeds[st]?.at ?? 0) > 300) await (feedBusy[st] ??= loadFeed(st, keys[st]).then(f => { feeds[st] = f; }).finally(() => { delete feedBusy[st]; }));
    } catch (e) { console.warn(new Date().toLocaleTimeString(), `${st} road report`, e.message.slice(0, 120)); out.failed.push(st); }
    if (feeds[st]) { out.list.push(...readFeed(st, nums)); out.at[st] = feeds[st].at; }
  }));
  return out;
}
/** Try a key before keeping it. An empty key removes the saved one. */
async function saveKey({ state, key }) {
  if (!KEYED.includes(state) || typeof key !== 'string' || key.length > 200) throw new HttpError(400, 'Bad key');
  key = key.trim(); const keys = await readKeys();
  if (key) {
    try { feeds[state] = await loadFeed(state, key); }
    catch (e) { throw e.badKey || (e.upstream >= 400 && e.upstream < 500 && e.upstream !== 429) ? new HttpError(400, 'That key was not accepted. Check it and try again.') : e; }
    keys[state] = key;
  } else { delete keys[state]; delete feeds[state]; }
  if (state === 'OR') workCache.delete('Oregon');
  await writeAtomic(KEYS, JSON.stringify(keys)); await chmod(KEYS, 0o600);
  return { ok: true };
}

// ---- posted speed limits along a stretch of route (OpenStreetMap, via Valhalla) ----
const limitCache = new Map();
async function apiLimits(b) {
  if (!Array.isArray(b.path) || b.path.length < 2 || b.path.length > 8000) throw new HttpError(400, 'Bad path');
  const shape = [];
  b.path.forEach((p, i) => {
    const lon = num(p[0], -180, 180, 'longitude'), lat = num(p[1], -90, 90, 'latitude'), q = b.path[i - 1];
    // The matcher drops stretches where points are over 2 km apart, so fill in long straights.
    const n = q ? Math.ceil(haversine(q, p) / 500) : 1;
    for (let k = 1; k < n; k++) shape.push({ lon: q[0] + (lon - q[0]) * k / n, lat: q[1] + (lat - q[1]) * k / n });
    shape.push({ lon, lat });
  });
  const key = createHash('sha1').update(JSON.stringify(shape)).digest('hex'); if (limitCache.has(key)) return limitCache.get(key);
  const j = await (await get('https://valhalla1.openstreetmap.de/trace_attributes', { method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 25000,
    body: JSON.stringify({ shape, costing: 'auto', shape_match: 'map_snap', filters: { attributes: ['edge.speed_limit', 'edge.length'], action: 'include' } }) })).json();
  let want = 0; for (let i = 1; i < b.path.length; i++) want += haversine(b.path[i - 1], b.path[i]);
  const got = (j.edges ?? []).reduce((s, e) => s + e.length * 1000, 0);
  // If the match covers a different length, positions would be off; better no limit than a wrong one.
  if (!got || Math.abs(got / want - 1) > 0.03) throw new HttpError(502, `Speed limits didn't line up (${Math.round(got)} of ${Math.round(want)} m)`);
  const spans = []; let d = 0;
  for (const e of j.edges) {
    const mph = e.speed_limit > 5 && e.speed_limit < 145 ? Math.round(e.speed_limit / 1.609344 / 5) * 5 : null, end = d + e.length * 1000 * want / got, last = spans.at(-1);
    if (last && last.mph === mph) last.to = end; else spans.push({ from: d, to: end, mph });
    d = end;
  }
  const out = { spans }; limitCache.set(key, out); if (limitCache.size > 100) limitCache.delete(limitCache.keys().next().value);
  return out;
}

// ---- http ----
const TRIP = path.join(DATA, 'trip.json');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' };
const STATIC = { '/lib/plan.js': 'lib/plan.js', '/lib/outlook.js': 'lib/outlook.js', '/lib/days.js': 'lib/days.js', '/lib/fuel.js': 'lib/fuel.js', '/lib/places.js': 'lib/places.js', '/lib/read.js': 'lib/read.js', '/vendor/maplibre-gl.mjs': 'node_modules/maplibre-gl/dist/maplibre-gl.mjs', '/vendor/maplibre-gl-worker.mjs': 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', '/vendor/maplibre-gl-shared.mjs': 'node_modules/maplibre-gl/dist/maplibre-gl-shared.mjs', '/vendor/maplibre-gl.css': 'node_modules/maplibre-gl/dist/maplibre-gl.css' };
// ---- saved trips, and which day to go ----
const SAVED = path.join(DATA, 'saved.json'), saved = { trips: [], recent: [], ...JSON.parse(await readFile(SAVED, 'utf8').catch(() => '{}')) };
const savedList = () => { saved.recent = tidyRecent(saved.recent, saved.trips, null, now()); const brief = ({ id, name, at, trip }) => ({ id, name, at, from: trip.from?.name, to: trip.to.name, dist: trip.route.dist, dur: trip.route.dur, stops: trip.stops.filter(s => s.on).length }); return { trips: saved.trips.map(brief), recent: saved.recent.map(brief) }; };
const findSaved = id => [...saved.trips, ...saved.recent].find(x => x.id === id);
async function apiSaved(b) {
  const label = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60), id = Math.random().toString(36).slice(2, 10);
  if (b.do === 'load') { const x = findSaved(b.id); if (!x) throw new HttpError(404, 'That trip is gone'); return { id: x.id, name: x.name, trip: x.trip }; }
  if (b.do === 'save' || b.do === 'recent') {
    const trip = template(b.trip); if (!trip) throw new HttpError(400, 'Plan a route first');
    const x = { id, name: label(b.name) || `${trip.from?.name ?? 'Start'} to ${trip.to.name}`, at: now(), trip };
    const over = b.do === 'save' && b.over ? saved.trips.find(t => t.id === b.over) : null; if (b.do === 'save' && b.over && !over) throw new HttpError(404, 'That saved trip is gone');
    if (over) Object.assign(over, { at: now(), trip }); else if (b.do === 'save') saved.trips.unshift(x); else saved.recent = tidyRecent(saved.recent, saved.trips, x, now());
  } else if (b.do === 'keep') { const i = saved.recent.findIndex(x => x.id === b.id); if (i >= 0) { const [x] = saved.recent.splice(i, 1); saved.trips.unshift({ ...x, name: label(b.name) || x.name }); } }
  else if (b.do === 'join') {
    const [x, y] = [b.id, b.next].map(findSaved); if (!x || !y) throw new HttpError(404, 'That trip is gone');
    const p = ([lon, lat]) => ({ lon, lat }), end = x.trip.route.coords.at(-1), start = y.trip.route.coords[0], link = haversine(end, start) > 500 ? (await routeThrough([p(end), p(start)]))[0] : null;
    saved.trips.unshift({ id, name: label(b.name) || `${x.trip.from?.name ?? 'Start'} to ${y.trip.to.name}`, at: now(), trip: joinLegs(x.trip, y.trip, { wake: b.wake === null ? null : num(b.wake ?? 7, 0, 23, 'hour'), link }) });
  } else if (b.do === 'rename') { const x = findSaved(b.id); if (x && label(b.name)) x.name = label(b.name); }
  else if (b.do === 'drop') { saved.trips = saved.trips.filter(x => x.id !== b.id); saved.recent = saved.recent.filter(x => x.id !== b.id); }
  await writeAtomic(SAVED, JSON.stringify(saved)); return { ...savedList(), id };
}
// ---- favorite places. Removed ones stay as marks, so a second backend can't bring them back. ----
const PLACES = path.join(DATA, 'places.json'), places = { list: [], ...JSON.parse(await readFile(PLACES, 'utf8').catch(() => '{}')) };
const placeView = () => ({ list: places.list.filter(p => !p.deleted) });
async function apiPlaces(b) {
  const i = places.list.findIndex(p => p.id === (b.place?.id ?? b.id));
  if (b.do === 'save') { const p = cleanPlace(b.place); if (!p) throw new HttpError(400, 'That place can\'t be saved'); p.changed = now(); if (i < 0) { if (places.list.length >= 5000) throw new HttpError(400, 'Too many places'); places.list.push(p); } else places.list[i] = { ...p, added: places.list[i].added ?? p.added }; }
  else if (b.do === 'drop') { if (i >= 0) places.list[i] = { id: places.list[i].id, deleted: true, changed: now() }; }
  else throw new HttpError(400, 'Bad request');
  await writeAtomic(PLACES, JSON.stringify(places)); return placeView();
}
/** One business's own details, looked up by its map id. */
const bizCache = new Map();
async function apiBusiness(b) {
  if (!/^[NWR]\d{1,14}$/.test(b.osm ?? '')) throw new HttpError(400, 'Bad id');
  if (!bizCache.has(b.osm)) {
    const run = hoursTail.then(async () => { const j = await (await get('https://nominatim.openstreetmap.org/lookup?' + new URLSearchParams({ format: 'jsonv2', extratags: '1', addressdetails: '1', osm_ids: b.osm }), { timeout: 12000 })).json(); await sleep(1100); return j[0] ? business(j[0]) : null; });
    hoursTail = run.catch(() => {}); bizCache.set(b.osm, await run); if (bizCache.size > 500) bizCache.delete(bizCache.keys().next().value);
  }
  return { place: bizCache.get(b.osm) };
}
/** Businesses within a short walk of a point. Only when asked: it tells an outside map service where the point is. */
async function apiAround(b) {
  const at = place(b), j = await (await get('https://photon.komoot.io/reverse?' + new URLSearchParams({ lon: at.lon, lat: at.lat, radius: '0.3', limit: '12', lang: 'en' }), { timeout: 8000 })).json();
  return { results: j.features.filter(f => f.properties.name && (['amenity', 'shop', 'tourism', 'leisure', 'historic'].includes(f.properties.osm_key) || ['rest_area', 'services'].includes(f.properties.osm_value))).map(f => ({ name: f.properties.name, osm: f.properties.osm_type + f.properties.osm_id, type: f.properties.osm_value, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] })).slice(0, 8) };
}
// ---- the days of a trip. Today's route lives in trip.json, where the phone drives from; the others wait here. ----
const DAYS = path.join(DATA, 'days.json'), days = { name: '', cur: 0, list: [], ...JSON.parse(await readFile(DAYS, 'utf8').catch(() => '{}')) }; let drive = { t: 0, arrive: null, pace: 1 }, plotted = null;
const liveTrip = async () => JSON.parse(await readFile(TRIP, 'utf8').catch(() => 'null'));
/** Every day with its times and weather. Kept a few minutes; `rev` changes when the plan does. */
async function dayPlan() {
  if (!days.list.length) return { name: '', cur: 0, days: [] };
  const live = await liveTrip(), day = days.list[days.cur], today = sameDay(live, day) ? live : null, arrive = today && now() - drive.t < 6 * 3600 ? drive.arrive : null, rev = JSON.stringify([days.list.map(d => [d.id, d.at, d.wake, d.done]), days.cur, today?.departAt, arrive && Math.round(arrive / 600)]);
  if (plotted?.rev === rev && now() - plotted.at < plotted.keep) return plotted.out;
  let liveTimes = null; if (!day.done) { const t = today ?? day.trip, start = Math.max(now(), t.departAt ?? 0); liveTimes = { start: day.left ?? start, end: arrive && arrive > now() - 1800 ? arrive : schedule(t.route, { start, pace: drive.pace, stops: t.stops.filter(s => s.on !== false && !s.done && !s.at).map(s => ({ d: s.d, sec: s.sec })) }).arrive }; }
  const wxs = new Map(); let pending = 0; await Promise.all(days.list.slice(days.cur + 1).map(async (d, i) => { const pts = samplePoints(d.trip.route, 0, true), j = await apiForecast({ points: pts.map(p => ({ ...p, lead: (i + 1) * 86400 })) }).catch(() => null); pending += j?.pending ?? 1; wxs.set(d.id, pts.map((p, k) => ({ ...p, town: j?.points[k]?.town ?? '', wx: j?.points[k]?.h ? j.points[k] : null }))); }));
  const times = timeline(days.list, days.cur, { live: liveTimes, pace: drive.pace, wxOf: d => wxs.get(d.id) ?? [] });
  const out = { name: days.name, cur: days.cur, days: days.list.map((d, i) => { const { a, b } = { a: d.trip.route.coords[0], b: d.trip.route.coords.at(-1) }; return { ...times[i], loaded: i === days.cur && !!today, name: d.name, from: townNear(...a) ?? d.trip.from?.name ?? '', to: townNear(...b) ?? d.trip.to.name, fromName: d.trip.from?.name ?? '', toName: d.trip.to.name, dur: d.trip.route.dur, stops: (i === days.cur && today ? today : d.trip).stops.filter(s => s.on !== false).length }; }) };
  plotted = { rev, at: now(), keep: pending ? 20 : 300, out }; return out;
}
const dayView = async () => { const p = await dayPlan(); return { ...p, open: !!days.open, days: p.days.map(({ ahead, ...d }) => d) }; };
async function apiDays(b) {
  const id = () => Math.random().toString(36).slice(2, 10), i = days.list.findIndex(d => d.id === b.id), day = days.list[i], made = trip => ({ id: id(), at: now(), wake: 7, trip }), label = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const need = () => { if (!day) throw new HttpError(404, 'That stage is gone'); };
  if (b.do === 'load') { need(); return { id: day.id, trip: day.trip, wake: day.wake, start: (await dayPlan()).days[i]?.start ?? null }; }
  // A drive with no plan of days becomes a trip of one, so it ends with a card and is kept.
  if (b.do === 'solo') { const trip = template(b.trip); if (days.list.length || !trip) throw new HttpError(409, 'There\'s a trip already'); days.list = [{ ...made(trip), left: b.left ? num(b.left, 1e9, now() + 60, 'time') : now() }]; days.cur = 0; days.name = ''; days.open = true; }
  // Stopping short: what was driven ends here, and the rest becomes the next leg.
  else if (b.do === 'split') {
    need(); if (i !== days.cur) throw new HttpError(409, 'That isn\'t the stage you\'re driving'); const at = place(b.at), here = { name: label(b.at.name) || townNear(at.lon, at.lat) || 'Here', lon: at.lon, lat: at.lat }, t = template(day.trip), live = await liveTrip(), d = project(t.route, [at.lon, at.lat]).d;
    if (d < 1000 || d > t.route.dist - 1000) throw new HttpError(409, 'You\'re too close to the start or end of this stage to split it');
    const more = (live?.day === day.id ? template(live)?.stops ?? [] : []).filter(s => !t.stops.some(x => x.id === s.id)).map(s => ({ ...s, d: project(t.route, [s.lon, s.lat]).d })), stops = [...t.stops, ...more].sort((x, y) => x.d - y.d), [r1, r2] = cut(t.route, d), next = stops.filter(s => s.d > d + 500).map(s => ({ ...s, d: s.d - d })); r2.legEnds = [...next.map(s => s.d), r2.dist];
    day.trip = { ...t, to: here, stops: stops.filter(s => s.d <= d + 500), route: r1 }; day.at = now(); day.done = { start: day.left ?? now(), end: now() }; days.list.splice(i + 1, 0, made({ ...t, from: here, stops: next, route: r2 }));
  }
  else if (b.do === 'add') {
    const trip = template(b.saved ? findSaved(b.saved)?.trip : b.trip); if (!trip) throw new HttpError(400, 'That route can\'t be added');
    // Adding to a plain route turns it into day 1.
    if (!days.list.length) { const live = template(await liveTrip()); if (live && !b.alone) { days.list.push(made(live)); days.cur = 0; } } days.list.push(made(trip));
  } else if (b.do === 'save') { need(); if (i <= days.cur) throw new HttpError(409, 'That stage has started already'); const trip = template(b.trip); if (!trip) throw new HttpError(400, 'Nothing to save'); Object.assign(day, { trip, at: now() }); if (Number.isFinite(b.wake) && b.wake >= 0 && b.wake < 24) day.wake = b.wake; }
  else if (b.do === 'wake') { need(); day.wake = num(b.wake, 0, 23.99, 'hour'); }
  else if (b.do === 'left') { need(); if (b.at != null) { if (i > days.cur) throw new HttpError(409, 'That stage hasn\'t started'); day.left = num(b.at, 1e9, now(), 'time'); if (day.done) day.done.start = day.left; } else if (i === days.cur) day.left ??= now(); } // `at` corrects it
  else if (b.do === 'done') { need(); day.done = b.undo ? null : { start: num(b.start ?? day.left ?? now(), 1e9, 4e9, 'time'), end: num(b.end ?? now(), 1e9, 4e9, 'time') }; }
  else if (b.do === 'start') { need(); if (i < days.cur) throw new HttpError(409, 'That stage is behind you'); const was = days.list[days.cur]; if (i > days.cur) { was.done ??= { start: was.left ?? now(), end: now() }; drive.arrive = null; } days.cur = i; day.done = null; }
  else if (b.do === 'drop') { need(); if (i <= days.cur) throw new HttpError(409, 'Only stages ahead can be removed'); days.list.splice(i, 1); }
  else if (b.do === 'name') days.name = label(b.name);
  else if (b.do === 'clear') { days.list = []; days.cur = 0; days.name = ''; days.open = false; }
  await writeAtomic(DAYS, JSON.stringify(days)); plotted = null; return { ...await dayView(), id: days.list.at(-1)?.id };
}
// ---- where animals get hit: starts from the copy that ships with the app, then checks the states once a month ----
const WILD = path.join(DATA, 'wildlife.json'); let wildData = null;
async function wildlife() { return wildData ??= JSON.parse(await readFile(WILD, 'utf8').catch(() => readFile(path.join(ROOT, 'public/wildlife.json'), 'utf8'))); }
async function refreshWildlife() {
  try { const old = await wildlife(); if (Date.now() - old.at < 30 * 86400e3) return; const j = await gather(old); if (j.failed.length === Object.keys(j.states).length) throw new Error('no state answered'); await writeAtomic(WILD, JSON.stringify(j)); wildData = j; console.log(new Date().toLocaleTimeString(), 'wildlife data checked', j.failed.length ? `(missed ${j.failed.join()})` : ''); }
  catch (e) { console.warn('wildlife', e.message); }
}
setTimeout(refreshWildlife, 120e3).unref(); setInterval(refreshWildlife, 86400e3).unref();
const LONG = path.join(DATA, 'outlook.json'), longWx = new Map(JSON.parse(await readFile(LONG, 'utf8').catch(() => '[]')).filter(([, v]) => now() - v.at < 2 * 86400));
async function apiOutlook(b) {
  const trip = b.id ? findSaved(b.id)?.trip : template(JSON.parse(await readFile(TRIP, 'utf8').catch(() => 'null'))); if (!trip) throw new HttpError(404, 'That trip is gone');
  const pts = outlookPoints(trip.route), need = [...new Map(pts.filter(p => now() - (longWx.get(wxKey(p))?.at ?? 0) > 3 * 3600).map(p => [wxKey(p), p])).values()]; let error = null;
  const ask = async part => {
    const q = new URLSearchParams({ latitude: part.map(p => p.lat.toFixed(2)).join(), longitude: part.map(p => p.lon.toFixed(2)).join(), hourly: Object.values(VARS).join(), models: Object.keys(MODELS).join(), forecast_days: '16', timeformat: 'unixtime', timezone: 'auto' });
    const j = await (await get('https://api.open-meteo.com/v1/forecast?' + q, { timeout: 30000 })).json();
    (Array.isArray(j) ? j : [j]).forEach((r, i) => longWx.set(wxKey(part[i]), { at: now(), ...splitModels(r) }));
  };
  for (let i = 0; i < need.length && !error; i += 20) await Promise.all([need.slice(i, i + 10), need.slice(i + 10, i + 20)].filter(x => x.length).map(ask)).catch(e => { error = e.upstream === 429 ? 'The weather service is limiting requests' : 'Can\'t reach the weather service'; });
  if (need.length && !error) { for (const [k, v] of longWx) if (now() - v.at > 2 * 86400) longWx.delete(k); await writeAtomic(LONG, JSON.stringify([...longWx])); }
  const have = pts.map(p => ({ ...p, wx: longWx.get(wxKey(p)), town: townNear(p.lon, p.lat) })); if (have.some(p => !p.wx)) throw new HttpError(502, error ?? 'No long-range forecast right now');
  const hot = await wildlife().then(j => hotStretches(trip.route, j, now()), () => null);
  return { now: now(), at: Math.min(...have.map(p => p.wx.at)), error, off: have[0].wx.off, arriveOff: have.at(-1).wx.off, slots: outlook(trip.route, have, { from: now(), extra: hot && (sched => gameRisk(hot, sched)), pace: num(b.pace ?? 1, 0.5, 2, 'pace'), stops: trip.stops.filter(s => s.on).map(s => ({ d: s.d, sec: s.sec, ...(s.wake != null && { wake: { h: s.wake, off: offAt(have, s.d) } }) })) }) };
}
// ---- fuel log. Photos are read by this Mac's own text recognition: nothing leaves the laptop. ----
const FUEL = path.join(DATA, 'fuel.json'), PHOTOS = path.join(DATA, 'fuel'), fuel = { trip: '', list: [], ...JSON.parse(await readFile(FUEL, 'utf8').catch(() => '{}')) };
const run = promisify(execFile), OCR = path.join(DATA, 'ocr'), OCRSRC = path.join(ROOT, 'tools/ocr.swift'); let ocrReady = null;
const getOcr = () => ocrReady ??= (async () => { const [a, b] = await Promise.all([stat(OCR), stat(OCRSRC)].map(p => p.catch(() => null))); if (!a || a.mtimeMs < b.mtimeMs) await run('swiftc', ['-O', OCRSRC, '-o', OCR], { timeout: 120e3 }); })().catch(e => { ocrReady = null; throw e; });
async function apiFuel(b) {
  if (b.do === 'save') { const e = cleanFill(b.entry ?? {}); if (!e) throw new HttpError(400, 'Add the gallons or the odometer'); e.trip ||= fuel.trip; const i = fuel.list.findIndex(x => x.id === e.id); if (i >= 0) fuel.list[i] = e; else fuel.list.push(e); }
  else if (b.do === 'drop') fuel.list = fuel.list.filter(x => x.id !== b.id);
  else if (b.do === 'trip') fuel.trip = String(b.name ?? '').trim().slice(0, 60);
  await writeAtomic(FUEL, JSON.stringify(fuel)); return fuel;
}
// The drive log, one point a line, so mileage can be laid along the road later. It stays in data/, like the trip.
// ---- trips that are over, and recording one as it happens ----
const PAST = path.join(DATA, 'past.json'), past = { list: [], rec: null, gone: [], visits: [], ...JSON.parse(await readFile(PAST, 'utf8').catch(e => { if (e.code === 'ENOENT') return '{}'; throw e; })) }; let pastTail = Promise.resolve();
const townOf = ([lon, lat]) => townNear(lon, lat), nameAt = p => places.list.find(f => haversine([f.lon, f.lat], [p.lon, p.lat]) < 400)?.name, keepPast = () => writeAtomic(PAST, JSON.stringify(past));
const pastDay = d => ({ id: d.id, state: 'done', from: townOf(d.trip.route.coords[0]) ?? d.trip.from?.name ?? '', to: townOf(d.trip.route.coords.at(-1)) ?? d.trip.to.name, dist: d.trip.route.dist, start: d.done.start, end: d.done.end, stops: d.trip.stops.map(({ id, name, town, kind, lon, lat, t, sec, on, maybe, missed, aside }) => ({ id, name, town, kind, lon, lat, t, sec, on: on !== false, maybe, missed, aside })) });
const drivenLog = async (from, to) => { await trackTail; return (await readFile(TRACK, 'utf8').catch(() => '')).trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(p => p?.t >= from && p.t <= to); };
function realStops(pts, planned, route, sure) {
  const [a, b] = [pts[0]?.t ?? 0, pts.at(-1)?.t ?? 0], over = l => l.filter(x => x.t >= a - 900 && x.t <= b + 900);
  return stopsMade(pts, { planned, route, sure, fills: over(fuel.list.filter(e => !e.auto)), visits: over(past.visits) }).map(s => { const town = s.town || (townOf([s.lon, s.lat]) ?? ''); return { osms: [], ...s, id: s.id ?? Math.random().toString(36).slice(2, 10), town, name: s.name || nameAt(s) || ((town ? `Stop in ${town.split(',')[0]}` : 'Stop')) }; });
}
const pastView = () => ({ rec: past.rec, list: past.list.map(x => ({ id: x.id, name: x.name, start: x.start, end: x.end, recorded: !!x.recorded, days: x.days.length, dist: x.days.reduce((a, d) => a + d.trip.route.dist, 0) })) });
async function fileTrip(list, more) {
  const start = list[0].done.start, end = list.at(-1).done.end, b = await passBook(); Passport.begin(b, list[0].trip.route.coords[0], start, marks); await writeAtomic(PASSPORT, JSON.stringify(b));
  const from = townOf(list[0].trip.route.coords[0]) ?? list[0].trip.from?.name ?? 'Start', to = townOf(list.at(-1).trip.route.coords.at(-1)) ?? list.at(-1).trip.to.name;
  const x = { id: Math.random().toString(36).slice(2, 10), at: now(), start, end, days: list, stamps: Passport.collected(b, start).filter(s => s.t <= end).map(({ here, ...s }) => s), ...more }; x.name ||= from === to ? `Around ${from}` : `${from} to ${to}`; past.list.unshift(x); return x.id;
}
/** One change at a time. The past is written before anything is cleared, so a trip is never in neither place. */
function apiPast(b) { const run = pastTail.then(() => changePast(b)); pastTail = run.catch(() => {}); return run; }
async function changePast(b) {
  const label = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60), x = past.list.find(p => p.id === b.id), need = () => { if (!x) throw new HttpError(404, 'That trip is gone'); }, ask = async pts => (await routeThrough(pts, { freeways: !!b.freeways }))[0]; let id = null;
  if (b.do === 'load') { need(); return { id: x.id, name: x.name, recorded: !!x.recorded, days: x.days.map(pastDay), stamps: x.stamps }; }
  if (b.do === 'finish') {
    const live = await liveTrip(), driven = days.list.slice(0, days.cur + 1).filter(d => d.done || d.left), rest = days.list.filter(d => !driven.includes(d));
    if (driven.length) {
      const out = []; for (const d of driven) { const done = d.done?.end ? { start: d.done.start ?? d.left, end: d.done.end } : { start: d.left, end: now() }, trip = template(d.trip); trip.stops = realStops(await drivenLog(done.start - 300, done.end + 300), trip.stops, trip.route, Infinity); out.push({ id: d.id, wake: d.wake, trip, done }); }
      id = await fileTrip(out, { name: label(b.name) || days.name });
    }
    past.gone = [...past.gone, ...days.list.map(d => d.id)].slice(-200); await keepPast();
    // Roads that were planned but not driven stay under Recent.
    for (const t of [...rest.map(d => d.trip), ...(days.list.length ? [] : [live])].map(template).filter(Boolean)) saved.recent = tidyRecent(saved.recent, saved.trips, { id: Math.random().toString(36).slice(2, 10), name: `${t.from?.name ?? 'Start'} to ${t.to.name}`, at: now(), trip: t }, now());
    await writeAtomic(SAVED, JSON.stringify(saved)); Object.assign(days, { list: [], cur: 0, name: '', open: false }); plotted = null; drive.arrive = null; await writeAtomic(DAYS, JSON.stringify(days)); await writeAtomic(TRIP, 'null'); return { ...pastView(), id };
  }
  if (b.do === 'copy') {
    need(); if (days.list.length || (await liveTrip())?.route) throw new HttpError(409, 'Put away the trip you have now first');
    const made = (trip, wake) => ({ id: Math.random().toString(36).slice(2, 10), at: now(), wake, trip }), list = [], kept = t => { const c = template(t); c.stops = c.stops.filter(s => s.on !== false); return c; };
    if (!b.reverse) for (const d of x.days) list.push(made(kept(d.trip), d.wake ?? 7));
    else for (const d of [...x.days].reverse()) {
      const t = kept(d.trip), line = [...t.route.coords].reverse(), { route } = await retrace(line, ask), from = t.to, to = t.from ?? { name: townOf(line.at(-1)) ?? 'Start', lon: line.at(-1)[0], lat: line.at(-1)[1] };
      list.push(made({ from, to, stops: stopsBack(t.stops, route), avoid: [], route }, 7));
    }
    const ends = pastDay(x.days[0]), last = pastDay(x.days.at(-1)); Object.assign(days, { list, cur: 0, open: false, name: label(b.name) || (b.reverse ? (ends.from === last.to ? `${x.name}, backwards`.slice(0, 60) : `${last.to.split(',')[0]} to ${ends.from.split(',')[0]}`) : x.name) }); plotted = null; await writeAtomic(DAYS, JSON.stringify(days)); return { ...await dayView(), id: list[0].id };
  }
  if (b.do === 'record') past.rec ??= { start: num(b.at ?? now(), now() - 3600, now() + 60, 'time') };
  else if (b.do === 'discard') past.rec = null;
  else if (b.do === 'stop') {
    if (!past.rec) throw new HttpError(409, 'Nothing is being recorded'); 
    const legs = daysOf(await drivenLog(past.rec.start - 30, 4e9)); if (!legs.length) throw new HttpError(400, 'That\'s too short to keep as a trip');
    const spot = (p, t) => ({ name: nameAt(p) ?? townOf([p.lon, p.lat]) ?? 'Start', lon: p.lon, lat: p.lat }), list = [];
    for (const d of legs) {
      const line = d.pts.map(p => [p.lon, p.lat]), { route } = await retrace(line, ask, { tries: 8 }), ends = [spot(d.pts[0]), spot(d.pts.at(-1))];
      const stops = realStops(d.pts, [], route);
      list.push({ id: Math.random().toString(36).slice(2, 10), wake: 7, trip: { from: ends[0], to: ends[1], stops, avoid: [], route }, done: { start: d.start, end: d.end } });
    }
    id = await fileTrip(list, { name: label(b.name), recorded: true }); past.rec = null;
  } else if (b.do === 'here') { for (const v of (b.list ?? []).slice(0, 50)) { const p = place(v), t = num(v.t, 1e9, now() + 60, 'time'); if (!past.visits.some(o => Math.abs(o.t - t) < 5)) past.visits.push({ lon: p.lon, lat: p.lat, t, name: label(v.name), town: label(v.town), kind: ['truck', 'rest', 'gas', 'food', 'sight'].includes(v.kind) ? v.kind : 'place' }); } past.visits = past.visits.slice(-400); }
  else if (b.do === 'mark') { need(); const s = x.days.find(d => d.id === b.day)?.trip.stops.find(q => q.id === b.stop); if (!s) throw new HttpError(404, 'That stop is gone'); if (typeof b.on === 'boolean') { s.on = b.on; delete s.maybe; } if (label(b.name)) s.name = label(b.name); }
  else if (b.do === 'rename') { need(); x.name = label(b.name) || x.name; }
  else if (b.do === 'drop') { need(); past.list = past.list.filter(p => p !== x); }
  else throw new HttpError(400, 'Unknown request');
  await keepPast(); return { ...pastView(), id };
}
// ---- passport: places the car has really been, kept across trips ----
const PASSPORT = path.join(DATA, 'passport.json'), marks = [...JSON.parse(await readFile(path.join(ROOT, 'lib/states.json'), 'utf8')), ...JSON.parse(await readFile(path.join(ROOT, 'public/lands.json'), 'utf8'))];
let stampBook = null, stampAhead = null;
/** The first time, fill it in from everywhere the trip has already been. A file that can't be read is left alone, never replaced. */
async function passBook() {
  if (stampBook) return stampBook; const raw = await readFile(PASSPORT, 'utf8').catch(e => { if (e.code === 'ENOENT') return null; throw e; }), b = raw ? JSON.parse(raw) : Passport.emptyBook();
  const old = (await readFile(TRACK, 'utf8').catch(() => '')).trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }), trail = (JSON.parse(await readFile(SHARES, 'utf8').catch(() => '{}')).been?.trail ?? []).map(([lon, lat, t]) => ({ lon, lat, t }));
  if (stampBook) return stampBook; stampBook = b; const from = b.upto; Passport.record(b, [...old, ...trail].filter(p => p?.t > from).sort((x, y) => x.t - y.t), marks); if (b.upto !== from) await writeAtomic(PASSPORT, JSON.stringify(b)); return b;
}
async function stampPoints(points) { const b = await passBook(); const fresh = Passport.record(b, points, marks); await writeAtomic(PASSPORT, JSON.stringify(b)); return Passport.firsts(b, fresh); }
async function passport() {
  const b = await passBook(), first = days.list[0], began = first?.left ?? first?.done?.start ?? null, live = await liveTrip(), day = days.list[days.cur];
  if (began && !b.begun?.includes(first.id)) { Passport.begin(b, first.trip.route.coords[0], began, marks); (b.begun ??= []).push(first.id); await writeAtomic(PASSPORT, JSON.stringify(b)); }
  const got = first && !began ? [] : Passport.collected(b, began ?? now() - 18 * 3600), key = JSON.stringify([live?.route?.id, days.list.map(d => [d.id, !!d.done]), days.cur, b.at?.t && Math.round(b.at.t / 60), got.length]);
  if (stampAhead?.key !== key) {
    const legs = [], r = day && !sameDay(live, day) ? day.trip.route : live?.route; if (r?.coords?.length > 1 && !day?.done) { const at = b.at && project(r, [b.at.lon, b.at.lat]); legs.push({ route: r, from: at && at.off < 5000 ? at.d : 0 }); }
    for (const d of days.list.slice(days.cur + 1)) legs.push({ route: d.trip.route }); stampAhead = { key, list: Passport.ahead(legs, marks, got) };
  }
  return { trip: { name: days.name, got, ahead: stampAhead.list }, all: Passport.collected(b) };
}
const TRACK = path.join(DATA, 'track.jsonl'); let trackEnd = JSON.parse((await readFile(TRACK, 'utf8').catch(() => '')).trim().split('\n').at(-1) || '{}').t ?? 0, trackTail = Promise.resolve();
/** Points already written are skipped, so the phone can safely send a batch again. */
function apiTrack(b) {
  const run = trackTail.then(async () => {
    const fresh = (Array.isArray(b.points) ? b.points : []).slice(0, 5000).map(cleanPoint).filter(p => p && p.t < now() + 600).sort((x, y) => x.t - y.t).filter(p => p.t > trackEnd);
    let stamps = []; if (fresh.length) { await mkdir(DATA, { recursive: true }); await passBook().catch(() => {}); // caught up first, so only these points can earn a new stamp
      await appendFile(TRACK, fresh.map(p => JSON.stringify(p) + '\n').join('')); trackEnd = fresh.at(-1).t; stamps = await stampPoints(fresh).catch(e => { console.warn('passport', e.message); return []; }); } return { ok: true, added: fresh.length, stamps };
  }); trackTail = run.catch(() => {}); return run;
}
async function apiPhoto(req, q) {
  if (req.headers['content-type'] !== 'image/jpeg') throw new HttpError(415, 'Photos only');
  let n = 0; const parts = []; for await (const c of req) { if ((n += c.length) > 8e6) throw new HttpError(413, 'Too large'); parts.push(c); }
  const buf = Buffer.concat(parts); if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new HttpError(400, 'Not a photo');
  const kind = q.get('kind') === 'odo' ? 'odo' : 'pump', id = `${Date.now().toString(36)}-${kind}`, f = path.join(PHOTOS, `${id}.jpg`); await writeAtomic(f, buf);
  // Two readers, each good at what the other misses. Either one is enough.
  const found = await Promise.allSettled([getOcr().then(() => run(OCR, [f, kind], { timeout: 30e3 })), run(process.execPath, [path.join(ROOT, 'tools/read-photo.mjs'), path.join(DATA, 'reader'), f, kind], { timeout: 30e3, maxBuffer: 8e6 })]);
  for (const x of found) if (x.status === 'rejected') console.warn('photo:', x.reason.message.slice(0, 160));
  try { if (!found.some(x => x.status === 'fulfilled')) throw new Error('no reader worked'); const items = found.flatMap(x => x.status === 'fulfilled' ? JSON.parse(x.value.stdout) : []); return { id, items, ...(kind === 'odo' ? parseOdo(items, +q.get('expect') || null) : parsePump(items)) }; }
  catch (e) { console.warn('photo:', e.message.slice(0, 120)); return { id, failed: true }; }
}
// ---- links for friends: a separate little server, so the private app is never reachable through them ----
const SHARES = path.join(DATA, 'shares.json');
const book = shares({ file: SHARES, load: JSON.parse(await readFile(SHARES, 'utf8').catch(() => '{}')), save: async (f, d) => { await writeAtomic(f, d); await chmod(f, 0o600); }, townOf: townNear });
const SHARE_PORT = +(process.env.SHARE_PORT ?? (PORT ? PORT + 3 : 0));
export const shareHttp = shareServer(book, ROOT, async () => JSON.parse(await readFile(TRIP, 'utf8').catch(() => 'null')), townNear, q => apiSearch(q), b => apiRoute(b), (z, x, y) => radarTile('nexrad-n0q-900913', z, x, y), dayPlan, id => days.list.find(d => d.id === id)?.trip.route, q => apiWhere(q), async () => (await passport()).trip).listen(SHARE_PORT, '127.0.0.1');
shareHttp.on('error', e => console.warn('Sharing is off:', e.message));
const shareView = () => ({ ...book.view(), base: process.env.SHARE_URL ?? null });
async function body(req) {
  if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'JSON only');
  let n = 0; const parts = [];
  for await (const c of req) { if ((n += c.length) > 8e6) throw new HttpError(413, 'Too large'); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts)); } catch { throw new HttpError(400, 'Bad JSON'); }
}
async function handle(req, url) {
  const p = decodeURIComponent(url.pathname), post = req.method === 'POST';
  if (post) switch (p) {
    case '/api/route': return apiRoute(await body(req));
    case '/api/compare': return apiCompare(await body(req));
    case '/api/forecast': return apiForecast(await body(req));
    case '/api/alerts': return apiAlerts(await body(req));
    case '/api/limits': return apiLimits(await body(req));
    case '/api/hours': return apiHours(await body(req));
    case '/api/nearby': return apiNearby(await body(req));
    case '/api/roadwork': return apiRoadwork(await body(req));
    case '/api/stops': return apiStops(await body(req));
    case '/api/about': return apiAbout(await body(req));
    case '/api/sights': return apiSights(await body(req));
    case '/api/offline': return saveOffline();
    case '/api/shares': await book.change(await body(req)); return shareView();
    case '/api/here': { const b = await body(req); book.here(b); if (b.nav) drive = { t: now(), arrive: Number.isFinite(b.arrive) ? b.arrive : null, pace: b.pace >= 0.5 && b.pace <= 2 ? b.pace : 1 }; return shareView(); }
    case '/api/days': return apiDays(await body(req));
    case '/api/saved': return apiSaved(await body(req));
    case '/api/where': return apiWhere(await body(req));
    case '/api/places': return apiPlaces(await body(req));
    case '/api/business': return apiBusiness(await body(req));
    case '/api/around': return apiAround(await body(req));
    case '/api/outlook': return apiOutlook(await body(req));
    case '/api/fuel': return apiFuel(await body(req));
    case '/api/track': return apiTrack(await body(req));
    case '/api/photo': return apiPhoto(req, url.searchParams);
    case '/api/key': return saveKey(await body(req));
    case '/api/past': return apiPast(await body(req));
    // A phone that slept through the end of a trip mustn't bring it back.
    case '/api/trip': { const t = await body(req); if (t?.day && past.gone.includes(t.day)) return { ok: false, gone: true }; await writeAtomic(TRIP, JSON.stringify(t)); return { ok: true }; }
    default: throw new HttpError(404, 'Not found');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
  if (p === '/api/wildlife') return wildlife();
  switch (p) {
    case '/api/trip': return JSON.parse(await readFile(TRIP, 'utf8').catch(() => 'null'));
    case '/api/radar': return apiRadar();
    case '/api/roadreport': return apiRoadReport();
    case '/api/roads511': return apiRoads511(url.searchParams);
    case '/api/shares': return shareView();
    case '/api/saved': return savedList();
    case '/api/places': return placeView();
    case '/api/days': return dayView();
    case '/api/past': return pastView();
    case '/api/passport': return passport();
    case '/api/fuel': return fuel;
    case '/api/keys': return Object.fromEntries(Object.keys(await readKeys()).map(k => [k, true]));
    case '/api/wind': return apiWind(url.searchParams);
    case '/api/offline': return offline;
    case '/api/search': return apiSearch(url.searchParams);
  }
  let m;
  if ((m = p.match(/^\/tiles\/elev\/(\d{1,2})\/(\d+)\/(\d+)$/))) return elevTile(m[1], m[2], m[3]);
  if ((m = p.match(/^\/tiles\/radar\/([\w:-]+)\/(\d+)\/(\d+)\/(\d+)$/))) return radarTile(m[1], m[2], m[3], m[4]);
  if ((m = p.match(/^\/tiles\/land\/(\d{1,2})\/(\d+)\/(\d+)$/))) return landTile(m[1], m[2], m[3]);
  if ((m = p.match(/^\/tiles\/base\/(\d+)\/(\d+)\/(\d+)$/))) return baseTile(m[1], m[2], m[3]);
  if ((m = p.match(/^\/tiles\/shade\/(\d+)\/(\d+)\/(\d+)$/))) return cached(`shade/${m[1]}/${m[2]}/${m[3]}.png`, `${OFM}/natural_earth/ne2sr/${m[1]}/${m[2]}/${m[3]}.png`, 'image/png');
  if ((m = p.match(/^\/tiles\/sprite\/(ofm(?:@2x)?)\.(json|png)$/))) return cached(`sprite/${m[1]}.${m[2]}`, `${OFM}/sprites/ofm_f384/${m[1]}.${m[2]}`, TYPES['.' + m[2]]);
  if ((m = p.match(/^\/tiles\/font\/([\w ,-]+)\/(\d+-\d+)$/))) return cached(`font/${m[1]}/${m[2]}.pbf`, `${OFM}/fonts/${encodeURIComponent(m[1])}/${m[2]}.pbf`, 'application/x-protobuf');
  if ((m = p.match(/^\/photo\/([a-z0-9]{4,20}-(?:pump|odo))\.jpg$/))) return { type: 'image/jpeg', body: await readFile(path.join(PHOTOS, `${m[1]}.jpg`)).catch(() => { throw new HttpError(404, 'Not found'); }), age: 604800 };
  if ((m = p.match(/^\/style\/(positron|dark)$/))) {
    const proto = req.headers['x-forwarded-proto'] ?? 'http', host = req.headers['x-forwarded-host'] ?? req.headers.host;
    return mapStyle(m[1], `${proto}://${host}`);
  }
  const file = STATIC[p] ?? (/^\/[\w.-]*$/.test(p) ? path.join('public', p === '/' ? 'index.html' : p) : null);
  if (!file || p.includes('..')) throw new HttpError(404, 'Not found');
  const buf = await readFile(path.join(ROOT, file)).catch(() => { throw new HttpError(404, 'Not found'); });
  return { type: TYPES[path.extname(file)] ?? 'application/octet-stream', body: buf, age: p.startsWith('/vendor/') ? 86400 : 0 };
}

export const server = http.createServer(async (req, res) => {
  let out, status = 200;
  try { out = await handle(req, new URL(req.url, 'http://x')); }
  catch (e) {
    status = e.status ?? (e.name === 'TimeoutError' || e.cause ? 504 : 500);
    if (e.upstream === 404 && req.url.startsWith('/tiles/')) status = 404;
    if (status >= 500 && !req.url.startsWith('/tiles/')) console.warn(new Date().toLocaleTimeString(), req.url.split('?')[0], e.message.replace(/\s+/g, ' ').slice(0, 160));
    out = { error: status === 504 ? 'No connection to the internet service' : e.message };
  }
  const raw = Buffer.isBuffer(out?.body);
  let buf = raw ? out.body : Buffer.from(JSON.stringify(out));
  const type = raw ? out.type : 'application/json';
  const head = { 'content-type': type, 'cache-control': raw && out.age ? `max-age=${out.age}` : 'no-cache' };
  if (buf.length > 1200 && type !== 'image/png' && /gzip/.test(req.headers['accept-encoding'] ?? '')) { buf = await gzip(buf, { level: 5 }); head['content-encoding'] = 'gzip'; }
  head['content-length'] = buf.length;
  res.writeHead(status, head); res.end(req.method === 'HEAD' ? undefined : buf);
});
server.listen(PORT, '127.0.0.1', () => console.log(`StormWindow is running at http://localhost:${PORT}`));
