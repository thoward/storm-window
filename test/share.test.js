import test from 'node:test';
import { keepStops } from '../lib/plan.js';
import assert from 'node:assert/strict';
import { shares, shareServer, blur, publicRoute, cleanHere, cleanTip, offRoute, detourMin, about, talesFor } from '../lib/share.js';
const now = () => Date.now() / 1000, town = () => 'Laramie, WY', fix = { lon: -105.59123, lat: 41.31456, moving: true, arrive: now() + 9000, left: 1e5, next: [{ kind: 'gas', town: 'Rawlins', at: now(), name: 'Exact Lot 7' }], secret: 'x', speed: 40 };
const book = () => shares({ file: '', load: {}, save: async () => {}, townOf: town }), ROOT = new URL('..', import.meta.url).pathname;
test('only listed fields are shared, and never speed', () => { const h = cleanHere(fix); assert.ok(!('secret' in h) && !('speed' in h) && !('name' in h.next[0])); assert.equal(cleanHere({ lon: 'a', lat: 1 }), null); });
test('parked or gone quiet: only the area, unless asked otherwise', () => {
  const h = cleanHere({ ...fix, moving: false }), b = blur(h, now() - 700, true, town); assert.deepEqual([b.lon, b.lat, b.area, b.town], [-105.6, 41.3, true, 'Laramie, WY']);
  assert.equal(blur(h, now() - 60, true, town).area, false); assert.equal(blur(h, now() - 700, false, town).area, false); assert.equal(blur({ ...cleanHere(fix), t: now() - 900 }, null, true, town).area, true);
});
test('after a restart, a parked car is not shown exactly', async () => { const b = book(); await b.change({ do: 'add', who: 'Sam', exact: false }); b.here({ ...fix, moving: false }); assert.equal(b.state(b.find(b.view().list[0].token), 0).here.area, true); b.here(fix); assert.equal(b.state(b.find(b.view().list[0].token), 0).here.area, false); });
test('the route loses its first and last miles', () => { const n = 101, r = { id: 'r', coords: Array.from({ length: n }, (_, i) => [-100 - i / 100, 41]), cumD: Array.from({ length: n }, (_, i) => i * 1000), dist: 100e3 }; const p = publicRoute({ route: r, to: { name: '12 Home St', lon: -101, lat: 41 } }, town); assert.ok(p.line[0][0] <= -100.034 && p.line.at(-1)[0] >= -100.966); assert.ok(!JSON.stringify(p).includes('Home')); });
test('links work without login, stay apart, and end when stopped; nothing else is served', async () => {
  const b = book(); await b.change({ do: 'add', who: 'Sam', hours: 1 }); await b.change({ do: 'add', who: 'Alex', hours: 1 }); const [sam, alex] = b.view().list, srv = shareServer(b, ROOT, async () => null, town).listen(0, '127.0.0.1'); await new Promise(r => srv.once('listening', r));
  const u = `http://127.0.0.1:${srv.address().port}`, say = (t, body) => fetch(`${u}/s/${t}/say`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.status), state = t => fetch(`${u}/s/${t}/state`).then(r => r.json());
  try {
    const page = await fetch(`${u}/s/${sam.token}`); assert.equal(page.status, 200); assert.match(page.headers.get('content-security-policy'), /default-src 'none'/); assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(await say(sam.token, { text: 'hi <b>there</b>', me: true, share: alex.id }), 200); assert.equal(await say(sam.token, { text: 'again' }), 429);
    assert.deepEqual((await state(sam.token)).msgs.map(m => [m.me, m.text]), [[false, 'hi <b>there</b>']]); assert.equal((await state(alex.token)).msgs.length, 0); assert.ok(!JSON.stringify(await state(sam.token)).includes('Alex'));
    for (const p of ['/', '/api/trip', '/api/shares', '/api/keys', '/data/trip.json', '/server.js', '/s/', `/s/${'x'.repeat(24)}`, `/s/${sam.token}/../../api/trip`, '/constructor']) assert.equal((await fetch(u + p)).status, 404, p);
    assert.equal((await fetch(`${u}/s/${sam.token}/state`, { method: 'POST' })).status, 405); assert.equal(await say(alex.token, { text: 'x'.repeat(5000) }), 413);
    await b.change({ do: 'stop', id: sam.id }); assert.equal((await fetch(`${u}/s/${sam.token}/state`)).status, 404); assert.equal(b.view().msgs.length, 0);
  } finally { srv.close(); srv.closeAllConnections(); }
});

test('suggestions: checked, answered, and a "no" stays private', async () => {
  assert.equal(cleanTip({ name: 'x', lon: 'a', lat: 1 }, town), null); assert.equal(cleanTip({ name: ' ', lon: 1, lat: 1 }, town), null); assert.equal(cleanTip({ name: 'x', lon: 1, lat: 1, osm: 'N1/../x' }, town).osm, null);
  const b = book(); await b.change({ do: 'add', who: 'Sam' }); const s = b.find(b.view().list[0].token);
  await b.hear(s, { tip: { name: 'Cafe', note: 'Pie!', lon: -109.46, lat: 41.52, osm: 'N12', food: true, status: 'added' } });
  const m = b.view().msgs[0]; assert.equal(m.tip.town, 'Laramie, WY'); assert.equal(m.status, undefined); assert.match(m.text, /Cafe.*Pie!/);
  await b.change({ do: 'tip', id: m.id, status: 'no' }); assert.ok(!JSON.stringify(b.state(s, 0)).includes('"no"')); assert.deepEqual(b.state(s, 0).added, []);
  await b.change({ do: 'tip', id: m.id, status: 'added' }); assert.deepEqual(b.state(s, 0).added, [m.id]);
});
test('ending one link never makes later message numbers go backwards', async () => {
  const b = book(); await b.change({ do: 'add', who: 'Sam' }); await b.change({ do: 'add', who: 'Alex' }); const [x, y] = b.view().list;
  await b.change({ do: 'say', id: x.id, text: '1' }); await b.change({ do: 'say', id: y.id, text: '2' }); const top = b.view().msgs.at(-1).id; await b.change({ do: 'stop', id: y.id }); await new Promise(r => setTimeout(r, 2100));
  await b.change({ do: 'say', id: x.id, text: '3' }); assert.ok(b.view().msgs.at(-1).id > top);
});
test('friends can search, with limits, and learn only the distance from the road they already see', async () => {
  const b = book(); await b.change({ do: 'add', who: 'Sam' }); const t = b.view().list[0].token, n = 101, r = { coords: Array.from({ length: n }, (_, i) => [-100 - i / 100, 41]), cumD: Array.from({ length: n }, (_, i) => i * 839), dist: 83900 };
  assert.ok(offRoute({ route: r }, -100, 41) > 3000); assert.ok(offRoute({ route: r }, -100.5, 41) < 5);
  const srv = shareServer(b, ROOT, async () => ({ route: r, to: { name: 'Home' } }), town, async () => ({ results: [{ name: 'Cafe', detail: 'x', lon: -100.5, lat: 41, secret: 1 }] })).listen(0, '127.0.0.1'); await new Promise(r => srv.once('listening', r)); const u = `http://127.0.0.1:${srv.address().port}/s/${t}/find?q=cafe`;
  try { const j = await fetch(u).then(r => r.json()); assert.equal(j.results[0].name, 'Cafe'); assert.ok(!('secret' in j.results[0])); assert.equal((await fetch(u)).status, 429); } finally { srv.close(); srv.closeAllConnections(); }
});

test('friends are told how far out of the way a place is', async () => {
  const n = 101, r = { coords: Array.from({ length: n }, (_, i) => [-100 - i / 100, 41]), cumD: Array.from({ length: n }, (_, i) => i * 839), dist: 83900 }, bad = async () => { throw new Error('down'); };
  const m = await detourMin({ route: r }, -100.5, 41.15, bad); assert.ok(m > 40 && m < 60, String(m)); assert.equal(await detourMin({ route: r }, -100.5, 43, bad), null); assert.equal(await detourMin(null, -100.5, 41, bad), null);
  const b = book(); await b.change({ do: 'add', who: 'Sam' }); const s = b.find(b.view().list[0].token); assert.equal(b.state(s, 0).limit, null); b.here({ ...fix, limit: 20 }); assert.equal(b.state(s, 0).limit, 20);
});
test('planned stops stay in when measuring a detour', () => {
  const got = keepStops([{ id: 'a', d: 5, lon: 1, lat: 1 }, { id: 'b', d: 50, lon: 2, lat: 2 }, { id: 'c', d: 60, lon: 3, lat: 3, on: false }, { id: 'e', d: 70, lon: 4, lat: 4, done: true }], 10, 90, { id: 'n', d: 40, lon: 9, lat: 9 });
  assert.deepEqual(got, [{ lon: 9, lat: 9 }, { lon: 2, lat: 2 }]);
});

test('a link can be renamed, but not to nothing', async () => { const b = book(); await b.change({ do: 'add', who: '' }); const id = b.view().list[0].id; assert.equal(b.view().list[0].who, 'Friend'); await b.change({ do: 'rename', id, who: ' Sam ' }); await b.change({ do: 'rename', id, who: '  ' }); assert.equal(b.view().list[0].who.trim(), 'Sam'); });

const long = { id: 'r', coords: Array.from({ length: 101 }, (_, i) => [-100 - i / 100, 41]), cumD: Array.from({ length: 101 }, (_, i) => i * 839), dist: 83900 }, tripOf = { route: long, to: { name: '12 Home St', lon: -101, lat: 41 } };
const aheadOf = { id: 'r', secret: 1, segs: [{ a: 40000, b: 60000, sev: 0 }, { a: 60000, b: 83900, sev: 3 }], wx: [{ lon: -100.6, lat: 41, icon: '❄️', temp: 20, at: 1, text: 'Snow' }], risks: [{ lon: -100.7, lat: 41, icon: '🌬️', sev: 3, at: 2, text: 'Gusts' }], stops: [{ lon: -100.8123, lat: 41, name: 'Cafe', kind: 'food', town: 'X' }, { lon: -100.9123, lat: 41.0123, name: 'Quiet Lot', kind: 'truck', town: 'Y', night: true }] };
test('friends see the road ahead by color, weather, trouble and stops, but not an exact overnight spot', async () => {
  const b = book(); b.here({ ...fix, lon: -100.48, moving: true, mph: 71, ahead: aheadOf }); const t = b.trip(tripOf), txt = JSON.stringify(t);
  assert.deepEqual(t.road.map(x => x.sev), [0, 3]); assert.equal(t.wx[0].text, 'Snow'); assert.equal(t.risks[0].text, 'Gusts'); assert.equal(t.stops[0].name, 'Cafe'); assert.deepEqual([t.stops[1].name, t.stops[1].lon, t.stops[1].lat], ['', -100.9, 41]); assert.ok(!/secret|Quiet|Home St/.test(txt)); assert.ok(t.road[1].line.at(-1)[0] > -100.97);
  assert.equal(b.trip(tripOf, { exact: true }).stops[1].name, 'Quiet Lot'); assert.deepEqual(b.trip({ ...tripOf, route: { ...long, id: 'new' } }).stops, []);
});
test('speed shows unless it is turned off', async () => { const b = book(); await b.change({ do: 'add', who: 'Sam' }); const s = b.find(b.view().list[0].token); b.here({ ...fix, moving: true, mph: 71 }); assert.equal(b.state(s, 0).here.mph, 71); await b.change({ do: 'show', id: s.id, speed: false }); assert.equal(b.state(s, 0).here.mph, null); });
test('past stops and the trail are kept, and never point at a parked car', async () => {
  const b = book(), T = Date.now() / 1000 - 3905, at = (dt, i, moving, more) => b.here({ ...fix, t: T + dt, lon: -100 - i / 100, lat: 41, moving, ...more });
  for (let i = 0; i <= 30; i++) at(i * 30, i, true); at(1000, 30, false, { at: 'Diner' }); at(3000, 30, false); at(3030, 31, true); for (let i = 32; i <= 60; i++) at(3000 + (i - 30) * 30, i, true);
  let t = b.trip(tripOf); assert.equal(t.been.length, 1); assert.equal(t.been[0].name, 'Diner'); assert.ok(t.been[0].to - t.been[0].from > 1900); assert.ok(t.trail.at(-1)[0] < -100.58);
  const c = shares({ file: 'x', load: { list: [], been: { trail: t.trail, stops: [...t.been, { lon: -100.6, lat: 41, name: 'Lot', town: 'Z', from: 1, to: 2 }] } }, save: async () => {}, townOf: town });
  t = c.trip(tripOf); assert.ok(t.trail.at(-1)[0] > -100.52, 'trail stops short'); assert.ok(!t.been.some(x => x.name === 'Lot')); // just restarted, car parked: nothing nearby shows
  await b.change({ do: 'forget' }); assert.deepEqual([b.trip(tripOf).been, b.trip(tripOf).trail], [[], []]);
});

test('each link has its own choices, and new ones start from the last', async () => {
  const b = book(); await b.change({ do: 'add', who: 'Sam' }); await b.change({ do: 'add', who: 'Alex', exact: false, speed: false }); await b.change({ do: 'add', who: 'Kim' }); const l = b.view().list; assert.deepEqual(l.map(x => [x.exact, x.speed]), [[true, true], [false, false], [false, false]]);
  b.here({ ...fix, t: Date.now() / 1000, moving: false }); const [sam, alex] = l.map(x => b.find(x.token)); assert.equal(b.state(sam, 0).here.area, false); assert.equal(b.state(alex, 0).here.area, true); await b.change({ do: 'show', id: alex.id, exact: true }); assert.equal(b.state(alex, 0).here.area, false); assert.equal(b.view().list[1].speed, false);
});
test('watching: on while the page is open, off at once when it closes, back if it is open elsewhere', async () => {
  const b = book(); await b.change({ do: 'add', who: 'Sam' }); await b.change({ do: 'add', who: 'Alex' }); const s = b.find(b.view().list[0].token), on = () => b.view().list.map(x => x.on);
  assert.deepEqual(on(), [false, false]); b.state(s, 0); assert.deepEqual(on(), [true, false]); b.bye(s); assert.deepEqual(on(), [false, false]); b.state(s, 0); assert.deepEqual(on(), [true, false]); s.seen -= 60; assert.deepEqual(on(), [false, false]);
});
test('where they are: looked up from the spot the link shows, and vague when parked', async () => {
  const asked = [], full = { state: 'Wyoming', county: 'Albany County', city: 'Laramie', town: 'Laramie, WY', reservation: null, land: { code: 'BLM', name: 'BLM', unit: 'x' }, history: [{ tribes: ['A'], year: 1868, link: null }], failed: [] }, look = async q => { asked.push(q); return full; };
  const b = book(); await b.change({ do: 'add', who: 'Sam', exact: false }); b.here({ ...fix, moving: false }); const tk = b.view().list[0].token;
  const srv = shareServer(b, ROOT, async () => null, town, null, null, null, null, null, look).listen(0, '127.0.0.1'); await new Promise(r => srv.once('listening', r)); const u = `http://127.0.0.1:${srv.address().port}/s/${tk}/where?lon=1&lat=2`;
  try {
    const v = await (await fetch(u)).json(); assert.deepEqual(asked, [{ lon: -105.6, lat: 41.3 }]); assert.equal(v.area, true); for (const k of ['city', 'county', 'land', 'reservation', 'lon']) assert.ok(!(k in v), k); assert.equal(v.history[0].year, 1868);
    assert.equal((await fetch(u)).status, 429); assert.equal((await fetch(u, { method: 'POST' })).status, 405);
  } finally { srv.close(); srv.closeAllConnections(); }
  const w = await about({ ...fix, area: false, t: 1 }, look); assert.equal(w.county, 'Albany County'); assert.equal(await about(null, look), null);
});

test('friends get the story playing in the car, and never while the car is parked on a private link', async () => {
  const b = book(); await b.change({ do: 'add', who: 'Sam', exact: false }); const tk = b.view().list[0].token, s = b.find(tk);
  b.here({ ...fix, moving: true, t: Date.now() / 1000, tale: 'echo' }); assert.equal(b.state(s, 0).tale.id, 'echo'); assert.deepEqual(b.told().map(x => x.id), ['echo']);
  b.here({ ...fix, moving: true, t: Date.now() / 1000, tale: '<b>' }); assert.equal(b.state(s, 0).tale, null); assert.equal(b.told().length, 1);
  const list = [{ id: 'echo', title: 'E', place: 'P', at: [-100.5, 41], text: ['x'], src: [] }, { id: 'far', title: 'F', place: 'P', at: [-80, 41], text: ['x'], src: [] }], n = 101, r = { coords: Array.from({ length: n }, (_, i) => [-100 - i / 100, 41]), cumD: Array.from({ length: n }, (_, i) => i * 839), dist: 83900 };
  const got = talesFor({ route: r }, null, null, list, b.told()); assert.deepEqual(got.map(x => x.id), ['echo']); assert.ok(got[0].told); assert.ok(!('at' in got[0]));
  assert.deepEqual(talesFor({ route: r }, { days: [{ id: 'a', state: 'done' }, { id: 'b', state: 'now' }] }, () => null, list).map(x => [x.id, x.day]), [['echo', 2]]);
});

import { wholeTrip } from '../lib/share.js';
test('an exact link sees the road to the door; a general one sees nothing pinned near either end, even where the road loops back', () => {
  // West for 100 km, two of them past the house, then back to it.
  const xs = [...Array.from({ length: 101 }, (_, i) => i * 1000), 99000, 98000], coords = xs.map((x, i) => [-100 - x / 84000, i > 100 ? 41.002 : 41]), cumD = xs.map((_, i) => i * 1000), r = { id: 'r', coords, cumD, dist: cumD.at(-1) }, door = coords.at(-1);
  const trip = { route: r, to: { name: '12 Home St', lon: door[0], lat: door[1] } }, pt = c => ({ lon: c[0], lat: c[1] }), ahead = { id: 'r', segs: [{ a: 0, b: r.dist, sev: 1 }], wx: [{ ...pt(door), at: 5 }, { ...pt(coords[50]), at: 3 }], risks: [{ ...pt(door), at: 5 }], stops: [], roads: [], path: [{ ...pt(door), t: 9, d: r.dist }, { ...pt(coords[50]), t: 5, d: 50000 }] };
  const been = { trail: [[...coords[0], 1], [...coords[20], 2]], stops: [{ ...pt(coords[0]), name: 'My garage', town: 'X', from: 0, to: 1 }] }, go = hide => wholeTrip(trip, ahead, been, { here: pt(coords[20]), area: false, hide }, () => 'Portland, OR');
  const far = c => { const k = Math.cos(41 * Math.PI / 180) * 111195; return Math.min(...[door, coords[0]].map(e => Math.hypot((c[0] - e[0]) * k, (c[1] - e[1]) * 111195))); }, open = go(false), shut = go(true);
  assert.ok(far(open.line.at(-1)) < 20); assert.equal(open.wx.length, 2); assert.equal(open.been.length, 1); assert.equal(open.trail.length, 2);
  const seen = [...shut.line, ...shut.road.flatMap(s => s.line), ...shut.trail, ...[...shut.wx, ...shut.risks, ...shut.path, ...shut.been].map(p => [p.lon, p.lat])]; assert.ok(shut.line.length > 50); assert.ok(seen.every(c => far(c) > 4900)); assert.ok(!JSON.stringify(shut).includes('garage')); assert.equal(shut.to, 'Portland, OR');
});
