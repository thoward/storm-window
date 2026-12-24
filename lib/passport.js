// Passport stamps: states, big cities, state capitals and reservations the car has really been in.
// One book per person. Today that's one file; with accounts, each profile gets its own.
import { MI, haversine } from './plan.js';
import { inside, visits } from '../public/lands.js';
import { STATES } from '../public/borders.js';
const ENOUGH = MI, AGAIN = 12 * 3600;
export const keyOf = a => `${a.k}:${a.n}${a.k === 'city' ? `, ${a.s}` : ''}`;
export const emptyBook = () => ({ v: 1, upto: 0, stamps: {}, open: {} });
const mark = (book, a, from, to) => {
  const s = book.stamps[keyOf(a)] ??= { k: a.k, n: a.n, ...(a.s && { s: a.s }), ...(a.cap && { cap: 1 }), visits: [] }, v = s.visits.at(-1);
  if (v && from - v[1] < AGAIN) { v[0] = Math.min(v[0], from); v[1] = Math.max(v[1], to); } else s.visits.push([from, to]);
};
/** Adds points in time order. A place counts after a mile inside it, so clipping a corner doesn't. Returns the new stamps. */
export function record(book, points, places) {
  const had = new Set(Object.keys(book.stamps));
  for (const p of points) {
    if (!(p.t > book.upto) || !Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
    const last = book.at, step = last && p.t - last.t < 3 * 3600 ? haversine([last.lon, last.lat], [p.lon, p.lat]) : 0, open = {};
    for (const a of places) if (inside(a, [p.lon, p.lat])) { const k = keyOf(a), o = book.open[k]; const w = open[k] = o ? { from: o.from, m: o.m + step } : { from: p.t, m: 0 }; if (w.m >= ENOUGH) mark(book, a, w.from, p.t); }
    book.open = open; book.upto = p.t; book.at = { t: p.t, lon: p.lon, lat: p.lat };
  }
  return Object.keys(book.stamps).filter(k => !had.has(k));
}
/** What to celebrate: first-ever stamps, by key. */
export const firsts = (book, keys) => keys.map(k => { const { k: kind, n, s, icon } = show(book.stamps[k]); return { k: kind, n, s, icon }; });
/** The place a drive set out from counts even if the record starts at its edge. */
export function begin(book, [lon, lat], t, places) { for (const a of places) if (inside(a, [lon, lat]) && !book.stamps[keyOf(a)]?.visits.some(v => Math.abs(v[0] - t) < AGAIN)) { mark(book, a, t, t); book.stamps[keyOf(a)].visits.sort((x, y) => x[0] - y[0]); } }
const show = (s, more) => ({ k: s.k, n: s.n, ...(s.s && { s: s.s }), ...(s.cap && { cap: 1 }), icon: s.k === 'state' ? STATES[s.s]?.[2] ?? '🗺️' : s.k === 'res' ? '🪶' : s.cap ? '🏛️' : '🏙️', ...more });
/** Everything collected, oldest first. With `since`, only what was visited from then on. `here` marks a place the car is in now. */
export function collected(book, since = 0) {
  return Object.entries(book.stamps).map(([k, s]) => { const v = s.visits.filter(v => v[1] >= since); return v.length ? show(s, { t: Math.max(v[0][0], since), n_: v.length, ...(book.open[k] && { here: true }) }) : null; }).filter(Boolean).map(({ n_, ...s }) => ({ ...s, times: n_ })).sort((a, b) => a.t - b.t);
}
/** Places still to come on these routes, in driving order. `legs` is [{route, from}], with `from` in meters. */
export function ahead(legs, places, got) {
  const seen = new Set(got.map(keyOf)), out = [], find = new Map(places.map(a => [keyOf(a), a]));
  for (const { route, from = 0 } of legs) for (const v of visits(route, places)) { const k = keyOf({ k: v.kind, n: v.name, s: v.state }); if (v.end <= from || seen.has(k)) continue; seen.add(k); out.push(show(find.get(k))); }
  return out;
}
/** For friends: when a link hides where the car is parked, a city or reservation it's in right now would give that away, and so would dropping it from the list. It stays "to come" until the car leaves. */
export const forFriends = (p, area) => p && { got: p.got.filter(s => !(area && s.here && s.k !== 'state')).map(({ k, n, s, cap, icon, t }) => ({ k, n, s, cap, icon, t })), ahead: [...(area ? p.got.filter(s => s.here && s.k !== 'state') : []), ...p.ahead].map(({ k, n, s, cap, icon }) => ({ k, n, s, cap, icon })) };
