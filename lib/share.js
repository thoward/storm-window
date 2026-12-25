// What friends with a link may see. This runs on its own port and never touches the private app's routes.
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzip as gz } from 'node:zlib';
import { promisify } from 'node:util';
import { forFriends } from './passport.js';
import { onRoute } from '../public/stories.js';
import { bearing, detourOf, haversine, keepStops, pointAt, project } from './plan.js';
const gzip = promisify(gz), now = () => Date.now() / 1000;
export const EMOJI = ['❤️', '👍', '😂', '🎉', '🙌', '🤗', '☕', '🍩', '🚗', '⛄', '🌈', '🦄'];
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const numOr = (v, d = null) => Number.isFinite(v) ? v : d;

/** Only named fields get through, so adding something to the phone's update never publishes it by accident. */
export function cleanHere(b) {
  if (!Number.isFinite(b?.lon) || !Number.isFinite(b?.lat) || Math.abs(b.lon) > 180 || Math.abs(b.lat) > 90) return null;
  return {
    t: Math.min(numOr(b.t, now()), now()), lon: b.lon, lat: b.lat, moving: !!b.moving, brg: numOr(b.brg), nav: !!b.nav, paused: !!b.paused, mph: numOr(b.mph), temp: numOr(b.temp), wx: clean(b.wx, 40), icon: clean(b.icon, 8), elev: numOr(b.elev),
    arrive: numOr(b.arrive), left: numOr(b.left), done: numOr(b.done), hazard: clean(b.hazard, 120), sev: numOr(b.sev, 0),
    next: (Array.isArray(b.next) ? b.next : []).slice(0, 4).map(s => ({ kind: clean(s.kind, 10), town: clean(s.town, 40), at: numOr(s.at) })),
  };
}
/** The road ahead as the phone sees it: color by stretch, weather and trouble on the way, road reports and every planned stop. Also named fields only. */
export function cleanAhead(a) {
  if (!a || typeof a !== 'object') return null; const many = (l, n) => (Array.isArray(l) ? l : []).slice(0, n), sev = s => Math.min(4, Math.max(0, Math.round(numOr(s, 0)))), spot = s => Number.isFinite(s?.lon) && Number.isFinite(s?.lat) && Math.abs(s.lon) <= 180 && Math.abs(s.lat) <= 90;
  return { t: now(), id: clean(a.id, 60),
    segs: many(a.segs, 300).filter(s => Number.isFinite(s?.a) && Number.isFinite(s?.b) && s.b > s.a).map(s => ({ a: s.a, b: s.b, sev: s.sev === null ? null : sev(s.sev) })),
    wx: many(a.wx, 40).filter(spot).map(w => ({ lon: +w.lon.toFixed(3), lat: +w.lat.toFixed(3), icon: clean(w.icon, 8), temp: numOr(w.temp), at: numOr(w.at), text: clean(w.text, 60), town: clean(w.town, 40) })),
    risks: many(a.risks, 20).filter(spot).map(r => ({ lon: +r.lon.toFixed(3), lat: +r.lat.toFixed(3), icon: clean(r.icon, 8), sev: sev(r.sev), at: numOr(r.at), len: numOr(r.len), text: clean(r.text, 80), town: clean(r.town, 40) })),
    path: many(a.path, 260).filter(p => spot(p) && Number.isFinite(p.t)).map(p => ({ d: numOr(p.d), t: p.t, lon: +p.lon.toFixed(4), lat: +p.lat.toFixed(4), sev: p.sev == null ? null : sev(p.sev), icon: clean(p.icon, 8), temp: numOr(p.temp), text: clean(p.text, 60), town: clean(p.town, 40) })),
    roads: many(a.roads, 15).map(r => ({ sev: sev(r?.sev), text: clean(r?.text, 120), road: clean(r?.road, 30), town: clean(r?.town, 40) })).filter(r => r.text),
    stops: many(a.stops, 40).filter(spot).map(s => ({ lon: s.lon, lat: s.lat, name: clean(s.name, 60), kind: clean(s.kind, 10), town: clean(s.town, 40), at: numOr(s.at), sec: numOr(s.sec), night: !!s.night })) };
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
/** What's around the spot a link already shows. With only a rough area to go on, leave out anything that needs an exact spot. */
export async function about(h, lookup) {
  if (!h || !lookup) return null; const v = await lookup({ lon: h.lon, lat: h.lat }), history = v.history.map(({ tribes, year, link }) => ({ tribes, year, link }));
  return h.area ? { area: true, t: h.t, state: v.state, town: h.town, history } : { area: false, t: h.t, state: v.state, county: v.county, city: v.city, town: v.town, reservation: v.reservation, land: v.land && { code: v.land.code, name: v.land.name }, history, failed: v.failed };
}
const AWAY = 8000;
const NEAR = 5000, away = (p, q) => haversine([p.lon, p.lat], q) > NEAR;
/** How much of the road may show. Someone who sees the exact car sees all of it. Anyone else gets none of it within
 *  three miles of either end, measured straight across, since the road can pass close by the door long before it gets there. */
export function showable(r, hide) {
  if (!hide) return { a: 0, b: r.dist }; const first = r.coords[0], last = r.coords.at(-1), i = r.coords.findIndex(c => haversine(c, first) > NEAR), j = r.coords.findLastIndex(c => haversine(c, last) > NEAR);
  return i < 0 || j < 0 ? { a: 0, b: 0 } : { a: Math.max(3500, r.cumD[i]), b: Math.min(r.dist - 3500, r.cumD[j]) };
}
/** For a link that shows only the general area: nothing pinned near where the road starts or ends. */
const clear = (r, hide) => p => !hide || !r?.coords?.length || (away(p, r.coords[0]) && away(p, r.coords.at(-1)));
/** Part of the route in meters, as far as this link may see. */
function piece(r, a, b, hide) { const s = showable(r, hide); a = Math.max(a, s.a); b = Math.min(b, s.b); return a < b ? [pointAt(r, a), ...r.coords.filter((_, i) => r.cumD[i] > a && r.cumD[i] < b), pointAt(r, b)] : []; }
/** Position over time, as far as this link may see, and without pointing at an overnight spot that's meant to stay vague. */
const pathOf = (r, a, hide) => { const nights = hide ? (a?.stops ?? []).filter(s => s.night) : []; return (a?.path?.length ? a.path : (a?.wx ?? []).map(w => ({ ...w, t: w.at, d: null }))).filter(p => clear(r, hide)(p) && !nights.some(s => haversine([s.lon, s.lat], [p.lon, p.lat]) < AWAY)).map(({ d, at, ...p }) => p); };
/** Everything a friend's map shows: the road with its weather, the stops to come, and where the trip has been. `area` means the car is parked and only its rough whereabouts may show. */
export function wholeTrip(trip, ahead, been, { here, area, hide }, townOf) {
  const base = publicRoute(trip, townOf, hide), r = trip?.route, five = l => l.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]), a = ahead && r && ahead.id === clean(r.id, 60) ? ahead : null, far = p => !area || !here || haversine([p.lon, p.lat], [here.lon, here.lat]) > AWAY;
  // While parked, the line where the color begins, and the end of the trail, would both point at the car.
  let segs = a?.segs ?? []; if (area && segs.length) segs = [{ ...segs[0], a: 0 }, ...segs.slice(1)];
  let trail = been?.trail ?? []; const ok = clear(r, hide), begin = trail[0], open = p => ok(p) && (!hide || !begin || away(p, [begin[0], begin[1]])); if (area && here) { let n = trail.length; while (n && haversine(trail[n - 1], [here.lon, here.lat]) < AWAY) n--; trail = trail.slice(0, n); }
  if (hide) trail = trail.filter(([lon, lat]) => open({ lon, lat }));
  const road = segs.map(s => ({ sev: s.sev, line: five(piece(r, s.a, s.b, hide)) })).filter(s => s.line.length > 1);
  return { to: base?.to ?? null, line: base?.line ?? [], road: road.length ? road : base ? [{ sev: null, line: base.line }] : [], wx: (a?.wx ?? []).filter(ok), risks: (a?.risks ?? []).filter(ok), roads: a?.roads ?? [],
    stops: (a?.stops ?? []).filter(far).map(({ lon, lat, name, ...s }) => hide && s.night ? { ...s, name: '', lon: +lon.toFixed(1), lat: +lat.toFixed(1) } : { ...s, name, lon: +lon.toFixed(4), lat: +lat.toFixed(4) }),
    path: a ? pathOf(r, a, hide).filter(far) : [], past: trail.filter(p => p[2]).filter((_, i, l) => i % Math.ceil(l.length / 700) === 0 || i === l.length - 1).map(([x, y, t]) => [Math.round(t), +x.toFixed(4), +y.toFixed(4)]),
    trail: five(trail), been: (been?.stops ?? []).filter(p => far(p) && open(p)).map(({ lon, lat, name, town, from, to }) => ({ lon, lat, name, town, from, to })) };
}
/** The trip's other days, for friends: the same trims and overnight rules as today's road. */
export function otherDays(plan, routeOf, hide) {
  const five = l => l.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]);
  return (plan?.days ?? []).map(d => {
    const r = routeOf(d.id), a = d.state === 'next' && d.ahead ? cleanAhead(d.ahead) : null, out = { state: d.state, from: d.from, to: d.to, start: d.start, end: d.end, dist: Math.round(d.dist), sev: d.sev ?? null }; if (d.state !== 'next' || !r) return out;
    const road = (a?.segs.length ? a.segs : [{ a: 0, b: r.dist, sev: null }]).map(s => ({ sev: s.sev, line: five(piece(r, s.a, s.b, hide)) })).filter(s => s.line.length > 1);
    return { ...out, road, path: a ? pathOf(r, a, hide) : [], wx: (a?.wx ?? []).filter(clear(r, hide)), risks: (a?.risks ?? []).filter(clear(r, hide)), stops: (a?.stops ?? []).map(s => hide && s.night ? { ...s, name: '', lon: +s.lon.toFixed(1), lat: +s.lat.toFixed(1) } : s) };
  });
}
/** Stories along the trip in the order they come up. The words are the same for everyone, so nothing here depends on where the car is. */
export function talesFor(trip, plan, routeOf, list, told = []) {
  const days = plan?.days ?? [], legs = days.length ? days.map((d, i) => ({ day: days.length > 1 ? i + 1 : null, r: d.state === 'now' ? trip?.route : routeOf?.(d.id) })) : [{ day: null, r: trip?.route }], used = new Set(), at = new Map(told.map(x => [x.id, x.t]));
  return legs.flatMap(({ day, r }) => r?.coords?.length ? onRoute(r, list).map(({ s }) => ({ s, day })) : []).filter(({ s }) => !used.has(s.id) && used.add(s.id)).map(({ s, day }) => ({ id: s.id, title: s.title, place: s.place, text: s.text, more: s.more ?? [], src: s.src, day, told: at.get(s.id) ?? null }));
}
/** The planned road: to the door for a link that shows the exact car, otherwise only the general area. Hidden unless told. */
export function publicRoute(trip, townOf, hide = true) {
  const r = trip?.route; if (!r?.coords?.length) return null;
  const line = piece(r, 0, r.dist, hide); if (line.length < 2) return null;
  return { id: r.id, to: townOf(trip.to.lon, trip.to.lat) ?? 'the destination', line: line.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]) };
}

export function shares({ file, load, save, townOf }) {
  const S = { name: '', picks: { exact: true, speed: true }, list: [], msgs: [], halt: null, ...load, been: { trail: [], stops: [], ...load?.been } }; const rate = new Map(), looks = new Map();
  let tale = null, ahead = null, last = null, kept = now(), here = null, stopped = 0; // until it's seen moving, assume it's been parked a while
  const keep = () => save(file, JSON.stringify(S)), live = s => s && (!s.until || s.until > now());
  const add = m => { S.msgs.push({ id: Math.max((S.msgs.at(-1)?.id ?? 0) + 1, Math.floor(now())), t: now(), ...m }); if (S.msgs.length > 2000) S.msgs.splice(0, S.msgs.length - 2000); };
  /** Where the trip has been: a point every half mile, and anywhere it stood for five minutes. */
  function wander(h, name) {
    const p = [+h.lon.toFixed(5), +h.lat.toFixed(5)], end = S.been.trail.at(-1), stop = (x, from, to) => { const y = S.been.stops.at(-1); if (y && haversine([y.lon, y.lat], [x.lon, x.lat]) < 600 && from - y.to < 1200) { y.to = to; y.name ||= x.name; } else S.been.stops.push({ lon: x.lon, lat: x.lat, name: x.name, town: townOf(x.lon, x.lat) ?? '', from, to }); if (S.been.stops.length > 300) S.been.stops.shift(); };
    if (!end || haversine(end, p) > 800) { S.been.trail.push([...p, Math.round(h.t)]); if (S.been.trail.length > 6000) S.been.trail = S.been.trail.filter((_, i, l) => i % 2 === 0 || i > l.length - 500); }
    if (!h.moving) { if (S.halt && haversine([S.halt.lon, S.halt.lat], p) > 600) S.halt = null; S.halt ??= { t: h.t, lon: p[0], lat: p[1], name: '' }; S.halt.name ||= name; }
    else {
      if (S.halt) { if (h.t - S.halt.t >= 300) stop(S.halt, S.halt.t, h.t); S.halt = null; }
      else if (last && h.t - last.t > 600 && haversine([last.lon, last.lat], p) < 2000) stop({ lon: last.lon, lat: last.lat, name }, last.t, h.t); // the phone was asleep while parked
    }
    last = { t: h.t, lon: p[0], lat: p[1] }; if (now() - kept > 60) { kept = now(); keep().catch(() => {}); }
  }
  const seen = s => blur(here, stopped, !s?.exact, townOf), picks = (b, d) => ({ exact: typeof b.exact === 'boolean' ? b.exact : d.exact, speed: typeof b.speed === 'boolean' ? b.speed : d.speed }); // a link without a choice on record shows less
  return {
    trip: (trip, s) => { const hide = !s?.exact, h = seen(s); return wholeTrip(trip, ahead, S.been, { here: here ?? (S.been.trail.length ? { lon: S.been.trail.at(-1)[0], lat: S.been.trail.at(-1)[1] } : null), area: !!h?.area || !h && hide, hide }, townOf); },
    find: token => { const s = S.list.find(x => x.token === token); return live(s) ? s : null; },
    spot: s => here ? seen(s) : null,
    active: () => S.list.some(live),
    view: () => ({ name: S.name, picks: S.picks, been: S.been.stops.length, list: S.list.filter(live).map(({ id, token, who, until, seen, left, exact, speed }) => ({ id, token, who, until, seen, on: !!seen && now() - seen < 35 && !(left >= seen),  exact: !!exact, speed: speed !== false })), msgs: S.msgs.filter(m => live(S.list.find(s => s.id === m.share))).slice(-200) }),
    told: () => S.told ?? [],
    async change(b) {
      if (b.do === 'add') { const h = numOr(b.hours, 48); S.picks = picks(b, S.picks); S.list.push({ id: randomBytes(6).toString('hex'), token: randomBytes(18).toString('base64url'), who: clean(b.who, 30) || 'Friend', ...S.picks, made: now(), until: h > 0 ? now() + Math.min(h, 24 * 60) * 3600 : now() + 60 * 86400 }); if (S.list.length > 200) S.list.shift(); }
      else if (b.do === 'stop') { S.list = S.list.filter(s => s.id !== b.id); S.msgs = S.msgs.filter(m => m.share !== b.id); }
      else if (b.do === 'rename') { const s = S.list.find(s => s.id === b.id), who = clean(b.who, 30); if (s && who) s.who = who; }
      else if (b.do === 'set') { if (typeof b.name === 'string') S.name = clean(b.name, 30); }
      else if (b.do === 'show') { const s = S.list.find(s => s.id === b.id); if (s) Object.assign(s, picks(b, { exact: !!s.exact, speed: s.speed !== false })); }
      else if (b.do === 'forget') { S.been = { trail: [], stops: [] }; S.halt = null; S.told = []; }
      else if (b.do === 'tip') { const m = S.msgs.find(m => m.id === b.id && m.tip); if (m && ['added', 'no', null].includes(b.status)) m.status = b.status; }
      else if (b.do === 'say') { const text = clean(b.text, 280); if (text) for (const s of S.list.filter(s => live(s) && (b.id === 'all' || s.id === b.id))) add({ share: s.id, me: true, text }); }
      await keep();
    },
    here(b) {
      const h = cleanHere(b); if (!h) return;
      const limit = numOr(b.limit); if (limit !== null && limit !== S.limit) { S.limit = limit; keep().catch(() => {}); }
      if (h.moving) stopped = null; else stopped ??= now();
      const id = typeof b.tale === 'string' && /^[\w-]{1,40}$/.test(b.tale) ? b.tale : null; if (id !== (tale?.id ?? null)) { tale = id ? { id, t: now() } : null; if (tale) { S.told = [...(S.told ?? []).filter(x => x.id !== id), { ...tale, t: Math.round(tale.t) }].slice(-300); keep().catch(() => {}); } }
      here = h; if (b.ahead) ahead = cleanAhead(b.ahead) ?? ahead; wander(h, clean(b.at, 60));
    },
    /** The page was closed or put away. If it's open somewhere else too, the next look brings it back. */
    bye(s) { s.left = now(); },
    state(s, after) { s.seen = now(); s.left = 0; return { name: S.name || 'Your friend', limit: S.limit ?? null, tale: tale && here && now() - here.t < 180 && !seen(s)?.area ? { id: tale.id, t: Math.round(tale.t) } : null, here: S.list.length && here ? { ...seen(s), ...(s.speed === false && { mph: null }) } : null, emoji: EMOJI, msgs: S.msgs.filter(m => m.share === s.id && m.id > after).slice(-100).map(({ id, t, me, text, tip }) => ({ id, t, me: !!me, text, tip: !!tip })), added: S.msgs.filter(m => m.share === s.id && m.status === 'added').map(m => m.id) }; }, // turning one down stays private
    look(s, what = 'find') { const id = `${what} ${s.id}`, r = (looks.get(id) ?? []).filter(t => now() - t < 3600); if (r.length >= 60 || now() - (r.at(-1) ?? 0) < 1) return false; r.push(now()); looks.set(id, r); return true; },
    async hear(s, b) {
      const r = (rate.get(s.id) ?? []).filter(t => now() - t < 3600); if (r.length >= 60 || now() - (r.at(-1) ?? 0) < 1.5) return false;
      const tip = b?.tip ? cleanTip(b.tip, townOf) : null, text = tip ? `💡 ${tip.name}${tip.town ? `, near ${tip.town}` : ''}${tip.note ? `: ${tip.note}` : ''}` : clean(b?.text, 280); if (!text) return true;
      r.push(now()); rate.set(s.id, r); add({ share: s.id, text, ...(tip && { tip }) }); await keep(); return true;
    },
  };
}

const FILES = { '/view.js': ['share/view.js', 'text/javascript'], '/view.css': ['share/view.css', 'text/css'], '/times.js': ['share/times.js', 'text/javascript'], '/aloud.js': ['public/aloud.js', 'text/javascript'], '/maplibre-gl.mjs': ['node_modules/maplibre-gl/dist/maplibre-gl.mjs', 'text/javascript'], '/maplibre-gl-worker.mjs': ['node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', 'text/javascript'], '/maplibre-gl.css': ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'text/css'] };
const HEAD = { 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tiles.openfreemap.org; connect-src 'self' https://tiles.openfreemap.org; font-src https://tiles.openfreemap.org; base-uri 'none'; form-action 'none'" };
export function shareServer(book, root, getTrip, townOf, search, drive, radar, getDays, routeOf, lookup, stampsOf) {
  return http.createServer(async (req, res) => {
    const send = async (code, type, body, cache = 'no-store') => { let buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)); const h = { ...HEAD, 'content-type': `${type}; charset=utf-8`, 'cache-control': cache }; if (buf.length > 1000 && /gzip/.test(req.headers['accept-encoding'] ?? '')) { buf = await gzip(buf); h['content-encoding'] = 'gzip'; } res.writeHead(code, h); res.end(req.method === 'HEAD' ? undefined : buf); };
    try {
      const u = new URL(req.url, 'http://x'), f = Object.hasOwn(FILES, u.pathname) && FILES[u.pathname];
      if (f && req.method === 'GET') return await send(200, f[1], await readFile(path.join(root, f[0])), /^\/(view|times|aloud)\./.test(u.pathname) ? 'no-cache' : 'public, max-age=86400');
      const m = u.pathname.match(/^\/s\/([\w-]{20,40})(\/state|\/route|\/say|\/bye|\/find|\/where|\/stories|\/detour|\/radar\/\d\/\d{1,3}\/\d{1,3})?$/), s = m && book.find(m[1]);
      if (!s) return await send(404, 'text/html', '<!doctype html><meta name=viewport content="width=device-width"><p style="font:18px system-ui;padding:24px">This link has ended, or isn\'t right.</p>');
      if (!m[2] && (req.method === 'GET' || req.method === 'HEAD')) return await send(200, 'text/html', await readFile(path.join(root, 'share/index.html')));
      if (m[2] === '/state' && req.method === 'GET') return await send(200, 'application/json', book.state(s, +u.searchParams.get('after') || 0));
      if (m[2] === '/route' && req.method === 'GET') { const plan = await getDays?.().catch(() => null), h = book.spot(s), stamps = forFriends(await stampsOf?.().catch(() => null), h ? h.area : !s.exact) ?? null, j = JSON.stringify({ ...book.trip(await getTrip(), s), trip: plan?.name ?? '', days: otherDays(plan, routeOf, !s.exact), stamps }), tag = createHash('sha1').update(j).digest('base64url').slice(0, 12); return await send(200, 'application/json', u.searchParams.get('have') === tag ? '{"same":true}' : `{"tag":"${tag}",${j.slice(1)}`); }
      if (m[2]?.startsWith('/radar/') && req.method === 'GET') { const [z, x, y] = m[2].split('/').slice(2).map(Number), t = radar && z >= 3 && z <= 8 && x < 2 ** z && y < 2 ** z ? await radar(z, x, y).catch(() => null) : null; if (!t) return await send(404, 'application/json', {}); res.writeHead(200, { ...HEAD, 'content-type': 'image/png', 'cache-control': 'private, max-age=240', 'content-length': t.body.length }); return res.end(t.body); }
      if (m[2] === '/find' && req.method === 'GET') {
        const q = clean(u.searchParams.get('q'), 100); if (q.length < 2) return await send(200, 'application/json', { results: [] });
        if (!book.look(s)) return await send(429, 'application/json', { error: 'Slow down a little' });
        const near = ['lat', 'lon'].map(k => +u.searchParams.get(k)), p = new URLSearchParams({ q }); if (near.every(Number.isFinite) && near[0] && Math.abs(near[0]) <= 85 && Math.abs(near[1]) <= 180) { p.set('lat', near[0]); p.set('lon', near[1]); }
        const found = await search(p).catch(() => null); if (!found) return await send(502, 'application/json', { error: 'Search isn\'t working right now. You can tap the map instead.' });
        const trip = await getTrip();
        return await send(200, 'application/json', { results: found.results.slice(0, 6).map(({ name, detail, lon, lat, osm, food }) => ({ name, detail, lon, lat, osm, food, off: offRoute(trip, lon, lat) })) });
      }
      if (m[2] === '/where' && req.method === 'GET') {
        if (!book.look(s, 'where')) return await send(429, 'application/json', { error: 'Slow down a little' });
        const v = await about(book.spot(s), lookup).catch(() => null); return v ? await send(200, 'application/json', v) : await send(502, 'application/json', { error: 'Can\'t look this up right now' });
      }
      if (m[2] === '/stories' && req.method === 'GET') {
        const plan = await getDays?.().catch(() => null), list = JSON.parse(await readFile(path.join(root, 'public/stories.json'), 'utf8')).stories;
        return await send(200, 'application/json', { stories: talesFor(await getTrip(), plan, routeOf, list, book.spot(s)?.area ? [] : book.told()) });
      }
      if (m[2] === '/detour' && req.method === 'GET') {
        const [lat, lon] = ['lat', 'lon'].map(k => parseFloat(u.searchParams.get(k))); if (!(Math.abs(lat) <= 85 && Math.abs(lon) <= 180)) return await send(400, 'application/json', { error: 'Where is that?' });
        const trip = await getTrip(), off = offRoute(trip, lon, lat);
        return await send(200, 'application/json', { off, min: await detourMin(trip, lon, lat, book.look(s, 'drive') ? drive : async () => { throw new Error('busy'); }) });
      }
      if (m[2] === '/bye' && req.method === 'POST') { req.resume(); book.bye(s); return await send(200, 'application/json', { ok: true }); }
      if (m[2] === '/say' && req.method === 'POST' && /^application\/json/.test(req.headers['content-type'] ?? '')) {
        let n = 0; const parts = []; for await (const c of req) { if ((n += c.length) > 4000) return await send(413, 'application/json', { error: 'Too long' }); parts.push(c); }
        return await book.hear(s, JSON.parse(Buffer.concat(parts))) ? await send(200, 'application/json', { ok: true }) : await send(429, 'application/json', { error: 'Slow down a little' });
      }
      return await send(405, 'application/json', { error: 'Not allowed' });
    } catch { if (!res.headersSent) await send(400, 'application/json', { error: 'Something went wrong' }).catch(() => {}); else res.end(); }
  });
}
