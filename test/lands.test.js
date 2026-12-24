import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inside, visits } from '../public/lands.js';
import { cessions, lookAt } from '../lib/here.js';
import { haversine } from '../lib/plan.js';
const lands = JSON.parse(await readFile(new URL('../public/lands.json', import.meta.url), 'utf8')), named = n => lands.find(x => x.n === n);
test('known points fall inside the right outlines', () => {
  assert.ok(inside(named('Umatilla Reservation'), [-118.60, 45.66])); assert.ok(!inside(named('Umatilla Reservation'), [-118.09, 45.33]));
  assert.ok(inside(named('Boise'), [-116.2, 43.61])); assert.ok(inside(named('Salt Lake City'), [-111.89, 40.76])); assert.ok(named('Nashville') && named('Indianapolis')); assert.ok(!named('Overland Park'));
});
test('cession rows become one entry each, without repeated tribes', () => {
  const p = 'edw.s_usa.BdyPol_TribalCededLandsTable.', row = { [p + 'cessnum']: '362', [p + 'presdaytrb']: 'Confederated Tribes of the Umatilla Indian Reservation, Oregon; Confederated Tribes of the Umatilla Reservation, Oregon', [p + 'cessdate1']: -3615278400000, [p + 'date1link_kappler_treaty']: 'javascript:x' };
  assert.deepEqual(cessions([row, row]), [{ tribes: ['Confederated Tribes of the Umatilla Indian Reservation, Oregon'], year: 1855, link: null }]);
});
test('one source failing leaves the rest', async () => {
  const v = await lookAt(-117.6, 44.2, async u => { if (u.includes('apps.fs')) throw new Error('down'); return { features: u.includes('blm.gov') ? [{ attributes: { ADMIN_AGENCY_CODE: 'BLM', ADMIN_UNIT_NAME: 'Bureau of Land Management' } }] : u.includes('State_County/MapServer/0') ? [{ attributes: { NAME: 'Oregon' } }] : [] }; });
  assert.equal(v.state, 'Oregon'); assert.equal(v.land.code, 'BLM'); assert.equal(v.land.unit, null); assert.equal(v.reservation, null); assert.deepEqual(v.failed, ['history']);
});
test('a drive through a city and a reservation, in order', () => {
  const coords = [[-118.35, 45.50], [-118.60, 45.66], [-118.95, 45.67]], cumD = [0]; for (let i = 1; i < coords.length; i++) cumD.push(cumD[i - 1] + haversine(coords[i - 1], coords[i]));
  const v = visits({ coords, cumD, dist: cumD.at(-1) }, lands); assert.deepEqual(v.map(x => [x.name, x.kind]), [['Umatilla Reservation', 'res']]); assert.ok(v[0].end > v[0].d);
});
