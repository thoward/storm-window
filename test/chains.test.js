import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { missingFrom } from '../lib/chains.js';
const at = (name, lon, lat, kind = 'truck') => ({ name, lon, lat, kind });
test('chains: adds what the map lacks, never the same place twice', () => {
  const c = [at('TA Ft. Bridger', -110.5095, 41.3144)], got = seen => missingFrom(seen, c).length;
  assert.equal(got([]), 1); assert.equal(got([at('Taco Bell', -110.5096, 41.3143, 'food')]), 1);
  assert.equal(got([at('TA', -110.512, 41.318)]), 0); assert.equal(got([at('TravelCenters of America', -110.51, 41.315)]), 0);
  assert.equal(got([at('Maverik', -110.515, 41.3144)]), 1); assert.equal(got([at('Some Truck Stop', -110.5096, 41.3144)]), 0); assert.equal(got([at('TA', -110.56, 41.3144)]), 1);
  assert.equal(missingFrom([at('Pilot', -110, 41)], [at('Flying J', -110.005, 41)]).length, 0);
});
test('chains: the saved list covers the country and has the Fort Bridger TA', () => {
  const l = JSON.parse(readFileSync(new URL('../lib/chains.json', import.meta.url))); assert.ok(l.length > 2000);
  assert.ok(l.some(x => /^TA/.test(x.name) && Math.abs(x.lat - 41.314) < 0.005 && Math.abs(x.lon + 110.51) < 0.005)); assert.equal(new Set(l.map(x => x.id)).size, l.length);
});
