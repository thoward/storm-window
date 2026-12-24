import test from 'node:test';
import assert from 'node:assert/strict';
import { business, caution, cleanPlace, dodge, favOf, rank, suitsNow } from '../lib/places.js';
import { roadAhead } from '../lib/days.js';
const base = { id: 'abcdefgh12', name: ' Turtle  Rock ', lon: -105.58568, lat: 41.31414, uses: ['food', 'nope'], osms: ['W401685028', 'x'], kind: 'food', note: 'good\nvibe' };
test('places: keeps what it knows and nothing else', () => {
  const p = cleanPlace({ ...base, extra: 1 }); assert.deepEqual([p.name, p.uses, p.osms, p.note, p.tell, p.kind, 'extra' in p], ['Turtle Rock', ['food'], ['W401685028'], 'good vibe', true, 'food', false]);
  assert.equal(cleanPlace({ ...base, lat: 'x' }), null); assert.equal(cleanPlace({ ...base, lon: null }), null); assert.equal(cleanPlace({ ...base, id: '../x' }), null); assert.equal(cleanPlace(null), null);
  assert.deepEqual([cleanPlace({ id: 'abcdefgh12', lon: -110, lat: 41 }).name, cleanPlace({ ...base, kind: 'sight' }).kind], ['Saved spot', 'place']);
});
test('places: found again after its map id changes', () => {
  const list = [cleanPlace({ ...base, src: 'f-1' })]; assert.ok(favOf(list, { id: 'f-1', name: 'x', lon: 0, lat: 0 })); assert.ok(favOf(list, { id: 'f-2', name: 'Turtle Rock', lon: -105.5857, lat: 41.3141 }));
  assert.equal(favOf(list, { id: 'f-3', name: 'Turtle Rock', lon: -106, lat: 41.3 }), null); assert.equal(favOf(list, { name: 'Other', lon: -105.58568, lat: 41.31414 }), null);
});
test('places: mentioned only at a sensible hour', () => {
  assert.deepEqual(suitsNow(['camp', 'dog'], { hour: 12, dark: false }), ['dog']); assert.deepEqual(suitsNow(['camp', 'dog'], { hour: 21, dark: true }), ['camp']);
  assert.deepEqual(suitsNow(['lot', 'gas'], { hour: 12, dark: false }), ['gas']); assert.deepEqual(suitsNow(['food'], { hour: 23, dark: true }), []); assert.deepEqual([suitsNow([], { hour: 12, dark: false }), suitsNow([], { hour: 22, dark: true })], [['any'], []]);
});
test('places: a camp spot counts as overnight for friends, however short the stay', () => {
  const route = { coords: [[-110, 41], [-111, 41]], cumD: [0, 84000], cumT: [0, 3000], dist: 84000, dur: 3000 }, out = roadAhead({ route, pts: [], sched: { eta: d => d, arrive: 84000, rests: [] }, stops: [{ d: 40000, lon: -110.5, lat: 41, name: 'x', sec: 600, camp: true }, { d: 50000, lon: -110.6, lat: 41, name: 'y', sec: 600 }] });
  assert.deepEqual(out.stops.map(s => s.night), [true, false]);
});
test('places: good for one thing and bad for another', () => {
  const p = cleanPlace({ ...base, uses: ['gas'], bad: ['gas', 'lot', 'dog'], like: 0 }), no = cleanPlace({ ...base, id: 'abcdefgh13', name: 'B', lon: -110, like: -1 }), list = [p, no];
  assert.deepEqual([p.uses, p.bad, p.like], [['gas'], ['lot', 'dog'], 0]); assert.equal(cleanPlace(base).like, 1);
  assert.deepEqual([dodge(list, p, 'gas'), dodge(list, p, 'lot'), dodge(list, no, 'gas'), dodge([], p, 'gas'), dodge(list, { name: 'C', lon: 0, lat: 0 }, 'gas')], [false, true, true, false, false]);
  assert.deepEqual([rank(list, p), rank(list, no), rank(list, { name: 'C', lon: 0, lat: 0 })], [1, -1, 0]);
  const many = cleanPlace({ ...base, uses: ['gas', 'dog', 'lot'] }); assert.ok(rank([many], many) > rank([cleanPlace(base)], cleanPlace(base)));
  assert.equal(caution(cleanPlace({ ...base, name: 'Maverik', uses: ['gas'], bad: ['dog'], note: 'Goatheads in the field!' })), 'Careful at Maverik: you marked it bad for dog run or walk. Goatheads in the field.'); assert.equal(caution(cleanPlace(base)), null);
});
test('places: business details, with only web links kept as links', () => {
  const b = business({ name: 'Inn', address: { house_number: '1', road: 'Main St', town: 'Eden', 'ISO3166-2-lvl4': 'US-ID' }, extratags: { phone: '+1 208 555 0100', website: 'javascript:alert(1)', dog: 'no', opening_hours: '24/7' } });
  assert.deepEqual(b, { name: 'Inn', town: 'Eden, ID', info: { address: '1 Main St', phone: '+1 208 555 0100', website: '', hours: '24/7', dogs: 'No dogs', fee: '' } });
  assert.deepEqual(cleanPlace({ ...base, info: b.info }).info, { address: '1 Main St', phone: '+1 208 555 0100', hours: '24/7', dogs: 'No dogs' });
});
test('a favorite within a short walk lifts the stop beside it', async () => {
  const { nextDoor, rank } = await import('../lib/places.js'), at = (id, lat, x = {}) => ({ id, name: id, lon: -117.8078, lat, uses: [], bad: [], like: 1, ...x });
  const stop = at('stop', 44.785), dog = at('dogwalk', 44.7821, { uses: ['dog', 'fun'] }), far = at('faraway', 44.8, { uses: ['food'] }), no = at('disliked', 44.7845, { like: -1, uses: ['food'] });
  assert.deepEqual(nextDoor([far, dog, no], stop).map(f => f.id), ['dogwalk']); assert.equal(rank([far, no], stop), 0); assert.equal(rank([dog], stop), 2); assert.equal(rank([dog, at('stop', 44.785, { uses: ['gas'] })], stop), 4); assert.deepEqual(nextDoor([dog], dog), []);
});
