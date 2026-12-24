import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPicture, pictureFor } from '../public/fun.js';
test('each alert gets the picture that matches, and serious ones get none', () => {
  for (const [t, k] of [['Light snow', 'snow'], ['Winter Weather Advisory', 'snow'], ['Spots of ice', 'ice'], ['Freezing rain', 'ice'], ['Slick in spots, snow', 'ice'], ['Heavy rain', 'rain'], ['Thunderstorms', 'rain'], ['Strong crosswind gusts', 'wind'], ['Road closed, ice', null], ['Blizzard Warning', null], ['Dense fog', null], ['Police incident, service road', null], ['', null]]) assert.equal(pictureFor(t), k, t);
});
test('weather pictures wait until about a mile out, and play once', () => {
  const M = 1609.344, snow = { d: 20 * M, text: 'Light snow', sev: 1 }, done = [];
  assert.equal(nextPicture([snow], 0, done), null); assert.equal(nextPicture([snow], 18 * M, done), null); const x = nextPicture([snow], 19.2 * M, done); assert.equal(x.kind, 'snow'); done.push(x);
  assert.equal(nextPicture([{ d: 20 * M, kind: 'work' }], 19 * M, []).kind, 'work');
  assert.equal(nextPicture([{ ...snow, d: 20.5 * M }], 19.6 * M, done), null); assert.equal(nextPicture([{ ...snow, d: 40 * M }], 39.5 * M, done).kind, 'snow'); assert.equal(nextPicture([snow], 21 * M, []), null); assert.equal(nextPicture([{ ...snow, sev: 4 }], 19.5 * M, []), null);
});
