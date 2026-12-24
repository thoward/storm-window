import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { onRoute, pick, quietOn } from '../public/stories.js';
import { MI, haversine } from '../lib/plan.js';
const j = JSON.parse(await readFile(new URL('../public/stories.json', import.meta.url), 'utf8'));
const road = coords => { const cumD = [0]; for (let i = 1; i < coords.length; i++) cumD.push(cumD[i - 1] + haversine(coords[i - 1], coords[i])); return { coords, cumD, dist: cumD.at(-1) }; };
test('every story is complete, and has sources and a sane position', () => {
  assert.equal(new Set(j.stories.map(s => s.id)).size, j.stories.length);
  for (const s of j.stories) { assert.ok(s.title && s.place && s.text.length && s.checked, s.id); assert.ok(s.src.length && s.src.every(([n, u]) => n && u.startsWith('https://')), s.id); for (const [x, y] of [s.at, ...(s.stop ? [s.stop.at] : [])]) assert.ok(x > -125 && x < -66 && y > 24 && y < 50, s.id); if (s.stop) assert.ok(s.stop.name && s.stop.min > 0); }
});
const S = (id, at, words, more = {}) => ({ id, at, lead: 4, text: ['word '.repeat(words)], ...more }), r = road([[-118, 45], [-119, 45], [-120, 45]]), at = d => [-118 - d * MI / haversine([-118, 45], [-119, 45]), 45];
test('told once, near its place, in order, and never late', () => {
  const f = onRoute(r, [S('b', at(40), 90), S('a', at(20), 90), S('far', [-119, 46], 90)]), none = new Set(); assert.deepEqual(f.map(x => x.s.id), ['a', 'b']);
  assert.equal(pick(f, [], 10 * MI, none), null); assert.equal(pick(f, [], 17 * MI, none).s.id, 'a'); assert.equal(pick(f, [], 17 * MI, new Set(['a'])), null); assert.equal(pick(f, [], 25 * MI, none), null); assert.equal(pick(f, [], 37 * MI, none).s.id, 'b');
});
test('nothing starts in a quiet stretch, or runs into one', () => {
  const z = quietOn(r, [{ from: at(20), to: at(30) }]), f = onRoute(r, [S('a', at(20), 160), S('b', at(28), 50)]); assert.equal(z.length, 1);
  assert.equal(pick(f, z, 25 * MI, new Set()), null); assert.equal(pick(f, z, 19.5 * MI, new Set()), null); assert.equal(pick(f, z, 16.5 * MI, new Set(), 30).s.id, 'a'); assert.equal(quietOn(r, [{ from: [-110, 40], to: [-111, 40] }]).length, 0);
});
