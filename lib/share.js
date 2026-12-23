// What friends with a link may see. This runs on its own port and never touches the private app's routes.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzip as gz } from 'node:zlib';
import { promisify } from 'node:util';
import { bearing, detourOf, keepStops, project } from './plan.js';
const gzip = promisify(gz), now = () => Date.now() / 1000;
export const EMOJI = ['❤️', '👍', '😂', '🎉', '🙌', '🤗', '☕', '🍩', '🚗', '⛄', '🌈', '🦄'];
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const numOr = (v, d = null) => Number.isFinite(v) ? v : d;

/** Only named fields get through, so adding something to the phone's update never publishes it by accident. */
export function cleanHere(b) {
  if (!Number.isFinite(b?.lon) || !Number.isFinite(b?.lat) || Math.abs(b.lon) > 180 || Math.abs(b.lat) > 90) return null;
  return {
    t: Math.min(numOr(b.t, now()), now()), lon: b.lon, lat: b.lat, moving: !!b.moving, brg: numOr(b.brg), nav: !!b.nav, paused: !!b.paused, temp: numOr(b.temp), wx: clean(b.wx, 40), icon: clean(b.icon, 8), elev: numOr(b.elev),
    arrive: numOr(b.arrive), left: numOr(b.left), done: numOr(b.done), hazard: clean(b.hazard, 120), sev: numOr(b.sev, 0),
    next: (Array.isArray(b.next) ? b.next : []).slice(0, 4).map(s => ({ kind: clean(s.kind, 10), town: clean(s.town, 40), at: numOr(s.at) })),
  };
}
/** A place a friend suggests. Coordinates are checked and the town is ours, so only the name and note are their words. */
export function cleanTip(t, townOf) {
  if (!Number.isFinite(t?.lon) || !Number.isFinite(t?.lat) || Math.abs(t.lon) > 180 || Math.abs(t.lat) > 85) return null;
  const name = clean(t.name, 80); if (!name) return null;
  return { name, note: clean(t.note, 280), lon: +t.lon.toFixed(5), lat: +t.lat.toFixed(5), town: townOf(t.lon, t.lat) ?? '', osm: /^[NWR]\d{1,14}$/.test(t.osm) ? t.osm : null, food: !!t.food };
}
/** How far a place is from the road friends can already see, in meters. */
export function offRoute(trip, lon, lat) {
  const r = trip?.route; if (!r?.coords?.length) return null;
  const keep = r.coords.map((_, i) => i).filter(i => r.cumD[i] > 3500 && r.cumD[i] < r.dist - 3500); if (keep.length < 2) return null;
  return Math.round(project({ ...r, coords: keep.map(i => r.coords[i]), cumD: keep.map(i => r.cumD[i]) }, [lon, lat]).off);
}
/** Extra driving a place would add, in minutes: from the router if it answers, else a guess from the distance. null when it isn't near this route. */
export async function detourMin(trip, lon, lat, drive) {
  const off = offRoute(trip, lon, lat); if (off === null || off > 40e3) return null;
  const guess = Math.round(off * 1.35 * 2 / 15 / 60), r = trip.route;
  try {
    const { d } = project(r, [lon, lat]), pad = Math.max(12 * 1609.344, off * 1.6), last = r.coords.length - 2, ai = Math.min(last, Math.max(0, r.cumD.findLastIndex(x => x <= d - pad))), k = r.cumD.findIndex(x => x >= d + pad), bi = k < 0 ? last : Math.min(last, k);
    const at = i => ({ lon: r.coords[i][0], lat: r.coords[i][1] }), brg = i => bearing(r.coords[i], r.coords[i + 1]);
    const j = await drive({ from: at(ai), heading: brg(ai), to: at(bi + 1), mid: [...keepStops(trip.stops, r.cumD[ai], r.cumD[bi], { d, lon, lat }), { ...at(bi), via: true, bearing: brg(bi), range: 60 }] }), x = detourOf(r, j.routes[0], r.cumD[ai], r.cumD[bi + 1]);
    return Number.isFinite(x.sec) ? Math.round(x.sec / 60) : guess;
  } catch { return guess; }
}
/** Someone asleep in their car shouldn't have the exact lot on a web page: after ten minutes stopped, show only the area. */
export function blur(here, stoppedSince, hide, townOf) {
  if (!here) return null;
  const { lon, lat, ...rest } = here, still = here.moving ? now() - here.t > 600 : stoppedSince != null && now() - stoppedSince > 600; // gone quiet counts too: it may have parked with the screen off
  if (!hide || !still) return { ...rest, lon: +lon.toFixed(5), lat: +lat.toFixed(5), area: false };
  return { ...rest, brg: null, elev: null, lon: Math.round(lon * 10) / 10, lat: Math.round(lat * 10) / 10, area: true, town: townOf(lon, lat) ?? '' };
}
/** The planned road without its first and last couple of miles, which could give away a home or a hotel. */
export function publicRoute(trip, townOf) {
  const r = trip?.route; if (!r?.coords?.length) return null;
  const line = r.coords.filter((c, i) => r.cumD[i] > 3500 && r.cumD[i] < r.dist - 3500); if (line.length < 2) return null;
  return { id: r.id, to: townOf(trip.to.lon, trip.to.lat) ?? 'the destination', line: line.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]) };
}

export function shares({ file, load, save, townOf }) {
  const S = { name: '', hide: true, list: [], msgs: [], ...load }; const rate = new Map(), looks = new Map();
  let here = null, stopped = 0; // until it's seen moving, assume it's been parked a while
  const keep = () => save(file, JSON.stringify(S)), live = s => s && (!s.until || s.until > now());
  const add = m => { S.msgs.push({ id: Math.max((S.msgs.at(-1)?.id ?? 0) + 1, Math.floor(now())), t: now(), ...m }); if (S.msgs.length > 2000) S.msgs.splice(0, S.msgs.length - 2000); };
  return {
    find: token => { const s = S.list.find(x => x.token === token); return live(s) ? s : null; },
    active: () => S.list.some(live),
    view: () => ({ name: S.name, hide: S.hide, list: S.list.filter(live).map(({ id, token, who, until, seen }) => ({ id, token, who, until, seen })), msgs: S.msgs.filter(m => live(S.list.find(s => s.id === m.share))).slice(-200) }),
    async change(b) {
      if (b.do === 'add') { const h = numOr(b.hours, 48); S.list.push({ id: randomBytes(6).toString('hex'), token: randomBytes(18).toString('base64url'), who: clean(b.who, 30) || 'Friend', made: now(), until: h > 0 ? now() + Math.min(h, 24 * 60) * 3600 : now() + 60 * 86400 }); if (S.list.length > 200) S.list.shift(); }
      else if (b.do === 'stop') { S.list = S.list.filter(s => s.id !== b.id); S.msgs = S.msgs.filter(m => m.share !== b.id); }
      else if (b.do === 'rename') { const s = S.list.find(s => s.id === b.id), who = clean(b.who, 30); if (s && who) s.who = who; }
      else if (b.do === 'set') { if (typeof b.name === 'string') S.name = clean(b.name, 30); if (typeof b.hide === 'boolean') S.hide = b.hide; }
      else if (b.do === 'tip') { const m = S.msgs.find(m => m.id === b.id && m.tip); if (m && ['added', 'no', null].includes(b.status)) m.status = b.status; }
      else if (b.do === 'say') { const text = clean(b.text, 280); if (text) for (const s of S.list.filter(s => live(s) && (b.id === 'all' || s.id === b.id))) add({ share: s.id, me: true, text }); }
      await keep();
    },
    here(b) {
      const h = cleanHere(b); if (!h) return;
      const limit = numOr(b.limit); if (limit !== null && limit !== S.limit) { S.limit = limit; keep().catch(() => {}); }
      if (h.moving) stopped = null; else stopped ??= now();
      here = h;
    },
    state(s, after) { s.seen = now(); return { name: S.name || 'Your friend', limit: S.limit ?? null, here: S.list.length ? blur(here, stopped, S.hide, townOf) : null, emoji: EMOJI, msgs: S.msgs.filter(m => m.share === s.id && m.id > after).slice(-100).map(({ id, t, me, text, tip }) => ({ id, t, me: !!me, text, tip: !!tip })), added: S.msgs.filter(m => m.share === s.id && m.status === 'added').map(m => m.id) }; }, // turning one down stays private
    look(s, what = 'find') { const id = `${what} ${s.id}`, r = (looks.get(id) ?? []).filter(t => now() - t < 3600); if (r.length >= 60 || now() - (r.at(-1) ?? 0) < 1) return false; r.push(now()); looks.set(id, r); return true; },
    async hear(s, b) {
      const r = (rate.get(s.id) ?? []).filter(t => now() - t < 3600); if (r.length >= 60 || now() - (r.at(-1) ?? 0) < 1.5) return false;
      const tip = b?.tip ? cleanTip(b.tip, townOf) : null, text = tip ? `💡 ${tip.name}${tip.town ? `, near ${tip.town}` : ''}${tip.note ? `: ${tip.note}` : ''}` : clean(b?.text, 280); if (!text) return true;
      r.push(now()); rate.set(s.id, r); add({ share: s.id, text, ...(tip && { tip }) }); await keep(); return true;
    },
  };
}

const FILES = { '/view.js': ['share/view.js', 'text/javascript'], '/view.css': ['share/view.css', 'text/css'], '/maplibre-gl.mjs': ['node_modules/maplibre-gl/dist/maplibre-gl.mjs', 'text/javascript'], '/maplibre-gl-worker.mjs': ['node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', 'text/javascript'], '/maplibre-gl.css': ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'text/css'] };
const HEAD = { 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tiles.openfreemap.org; connect-src 'self' https://tiles.openfreemap.org; font-src https://tiles.openfreemap.org; base-uri 'none'; form-action 'none'" };
export function shareServer(book, root, getTrip, townOf, search, drive) {
  return http.createServer(async (req, res) => {
    const send = async (code, type, body, cache = 'no-store') => { let buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)); const h = { ...HEAD, 'content-type': `${type}; charset=utf-8`, 'cache-control': cache }; if (buf.length > 1000 && /gzip/.test(req.headers['accept-encoding'] ?? '')) { buf = await gzip(buf); h['content-encoding'] = 'gzip'; } res.writeHead(code, h); res.end(req.method === 'HEAD' ? undefined : buf); };
    try {
      const u = new URL(req.url, 'http://x'), f = Object.hasOwn(FILES, u.pathname) && FILES[u.pathname];
      if (f && req.method === 'GET') return await send(200, f[1], await readFile(path.join(root, f[0])), u.pathname.startsWith('/view.') ? 'no-cache' : 'public, max-age=86400');
      const m = u.pathname.match(/^\/s\/([\w-]{20,40})(\/state|\/route|\/say|\/find|\/detour)?$/), s = m && book.find(m[1]);
      if (!s) return await send(404, 'text/html', '<!doctype html><meta name=viewport content="width=device-width"><p style="font:18px system-ui;padding:24px">This link has ended, or isn\'t right.</p>');
      if (!m[2] && (req.method === 'GET' || req.method === 'HEAD')) return await send(200, 'text/html', await readFile(path.join(root, 'share/index.html')));
      if (m[2] === '/state' && req.method === 'GET') return await send(200, 'application/json', book.state(s, +u.searchParams.get('after') || 0));
      if (m[2] === '/route' && req.method === 'GET') return await send(200, 'application/json', publicRoute(await getTrip(), townOf));
      if (m[2] === '/find' && req.method === 'GET') {
        const q = clean(u.searchParams.get('q'), 100); if (q.length < 2) return await send(200, 'application/json', { results: [] });
        if (!book.look(s)) return await send(429, 'application/json', { error: 'Slow down a little' });
        const near = ['lat', 'lon'].map(k => +u.searchParams.get(k)), p = new URLSearchParams({ q }); if (near.every(Number.isFinite) && near[0] && Math.abs(near[0]) <= 85 && Math.abs(near[1]) <= 180) { p.set('lat', near[0]); p.set('lon', near[1]); }
        const found = await search(p).catch(() => null); if (!found) return await send(502, 'application/json', { error: 'Search isn\'t working right now. You can tap the map instead.' });
        const trip = await getTrip();
        return await send(200, 'application/json', { results: found.results.slice(0, 6).map(({ name, detail, lon, lat, osm, food }) => ({ name, detail, lon, lat, osm, food, off: offRoute(trip, lon, lat) })) });
      }
      if (m[2] === '/detour' && req.method === 'GET') {
        const [lat, lon] = ['lat', 'lon'].map(k => parseFloat(u.searchParams.get(k))); if (!(Math.abs(lat) <= 85 && Math.abs(lon) <= 180)) return await send(400, 'application/json', { error: 'Where is that?' });
        const trip = await getTrip(), off = offRoute(trip, lon, lat);
        return await send(200, 'application/json', { off, min: await detourMin(trip, lon, lat, book.look(s, 'drive') ? drive : async () => { throw new Error('busy'); }) });
      }
      if (m[2] === '/say' && req.method === 'POST' && /^application\/json/.test(req.headers['content-type'] ?? '')) {
        let n = 0; const parts = []; for await (const c of req) { if ((n += c.length) > 4000) return await send(413, 'application/json', { error: 'Too long' }); parts.push(c); }
        return await book.hear(s, JSON.parse(Buffer.concat(parts))) ? await send(200, 'application/json', { ok: true }) : await send(429, 'application/json', { error: 'Slow down a little' });
      }
      return await send(405, 'application/json', { error: 'Not allowed' });
    } catch { if (!res.headersSent) await send(400, 'application/json', { error: 'Something went wrong' }).catch(() => {}); else res.end(); }
  });
}
