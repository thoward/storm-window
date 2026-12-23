import test from 'node:test';
import assert from 'node:assert/strict';
import { shares, shareServer, blur, publicRoute, cleanHere } from '../lib/share.js';
const now = () => Date.now() / 1000, town = () => 'Laramie, WY', fix = { lon: -105.59123, lat: 41.31456, moving: true, arrive: now() + 9000, left: 1e5, next: [{ kind: 'gas', town: 'Rawlins', at: now(), name: 'Exact Lot 7' }], secret: 'x', speed: 40 };
const book = () => shares({ file: '', load: {}, save: async () => {}, townOf: town }), ROOT = new URL('..', import.meta.url).pathname;
test('only listed fields are shared, and never speed', () => { const h = cleanHere(fix); assert.ok(!('secret' in h) && !('speed' in h) && !('name' in h.next[0])); assert.equal(cleanHere({ lon: 'a', lat: 1 }), null); });
test('parked or gone quiet: only the area, unless asked otherwise', () => {
  const h = cleanHere({ ...fix, moving: false }), b = blur(h, now() - 700, true, town); assert.deepEqual([b.lon, b.lat, b.area, b.town], [-105.6, 41.3, true, 'Laramie, WY']);
  assert.equal(blur(h, now() - 60, true, town).area, false); assert.equal(blur(h, now() - 700, false, town).area, false); assert.equal(blur({ ...cleanHere(fix), t: now() - 900 }, null, true, town).area, true);
});
test('after a restart, a parked car is not shown exactly', async () => { const b = book(); await b.change({ do: 'add', who: 'Sam' }); b.here({ ...fix, moving: false }); assert.equal(b.state(b.find(b.view().list[0].token), 0).here.area, true); b.here(fix); assert.equal(b.state(b.find(b.view().list[0].token), 0).here.area, false); });
test('the route loses its first and last miles', () => { const n = 101, r = { id: 'r', coords: Array.from({ length: n }, (_, i) => [-100 - i / 100, 41]), cumD: Array.from({ length: n }, (_, i) => i * 1000), dist: 100e3 }; const p = publicRoute({ route: r, to: { name: '12 Home St', lon: -101, lat: 41 } }, town); assert.equal(p.line.length, 93); assert.ok(!JSON.stringify(p).includes('Home')); });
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
