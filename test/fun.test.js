import test from 'node:test';
import assert from 'node:assert/strict';
import { drift, nextPicture, nextView, pictureFor, sideOf } from '../public/fun.js';
test('each alert gets the picture that matches, and serious ones get none', () => {
  for (const [t, k] of [['Light snow', 'snow'], ['Winter Weather Advisory', 'snow'], ['Spots of ice', 'ice'], ['Freezing rain', 'ice'], ['Slick in spots, snow', 'ice'], ['Heavy rain', 'rain'], ['Thunderstorms', 'rain'], ['Strong crosswind gusts', 'wind'], ['Road closed, ice', null], ['Blizzard Warning', null], ['Dense fog', null], ['Police incident, service road', null], ['', null]]) assert.equal(pictureFor(t), k, t);
});
test('weather pictures wait until about a mile out, and play once', () => {
  const M = 1609.344, snow = { d: 20 * M, text: 'Light snow', sev: 1 }, done = [];
  assert.equal(nextPicture([snow], 0, done), null); assert.equal(nextPicture([snow], 18 * M, done), null); const x = nextPicture([snow], 19.2 * M, done); assert.equal(x.kind, 'snow'); done.push(x);
  assert.equal(nextPicture([{ d: 20 * M, kind: 'work' }], 19 * M, []).kind, 'work');
  assert.equal(nextPicture([{ ...snow, d: 20.5 * M }], 19.6 * M, done), null); assert.equal(nextPicture([{ ...snow, d: 40 * M }], 39.5 * M, done).kind, 'snow'); assert.equal(nextPicture([snow], 21 * M, []), null); assert.equal(nextPicture([{ ...snow, sev: 4 }], 19.5 * M, []), null);
});
test('something to drive over stays put when ready, and keeps ahead when not', () => {
  assert.equal(drift(1000, 900, 30, true), 1000); assert.equal(drift(1000, 900, 30, false), 1080); assert.equal(drift(2000, 900, 30, false), 2000);
});
test('which side of the road a place is on', () => {
  const a = [-118, 45], north = [-118, 45.1], west = [-118.1, 45];
  assert.equal(sideOf(a, north, [-117.9, 45.05]), 1); assert.equal(sideOf(a, north, [-118.1, 45.05]), -1); assert.equal(sideOf(a, west, [-118.05, 45.1]), 1);
});
test('a viewpoint gets a few miles of notice, only when you can pull straight in', () => {
  const M = 1609.344, v = { type: 'viewpoint', off: 100, side: 1, d: 10 * M }, no = () => false;
  assert.equal(nextView([v], 5 * M, no), null); assert.equal(nextView([v], 6.5 * M, no), v); assert.equal(nextView([v], 9.5 * M, no), null); assert.equal(nextView([v], 7 * M, () => true), null);
  assert.equal(nextView([{ ...v, side: -1 }], 7 * M, no), null); assert.equal(nextView([{ ...v, off: 900 }], 7 * M, no), null); assert.equal(nextView([{ ...v, type: 'museum' }], 7 * M, no), null);
});
