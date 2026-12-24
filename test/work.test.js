import test from 'node:test';
import assert from 'node:assert/strict';
import { laneNote, parseEvents } from '../lib/work.js';
import { workCall } from '../lib/plan.js';
const MI = 1609.344, g = (...s) => s.map((status, i) => ({ order: i + 1, type: 'general', status }));
const note = (...a) => { const n = laneNote(...a); return [n.note, n.keep, n.maybe]; };
test('lanes: which side is closed, from lane lists and from words', () => {
  assert.deepEqual(note('', g('closed', 'open')), ['left lane closed', 'right', false]);
  assert.deepEqual(note('', g('open', 'open', 'closed').reverse()), ['right lane closed', 'left', false]);
  assert.deepEqual(note('Night time construction', g('closed', 'closed', 'open', 'open', 'open')), ['two left lanes closed', 'right', true]);
  assert.deepEqual(note('Crash. Right Lane (of 3 Lanes) Blocked, Right Shoulder Blocked.'), ['right lane closed', 'left', false]);
  assert.deepEqual(note('2 Right Lanes (of 3 Lanes) Blocked'), ['two right lanes closed', 'left', false]);
  assert.deepEqual(note('The right lane is closed due to road construction work.'), ['right lane closed', 'left', false]);
  assert.deepEqual(note('1 Right Lane Intermittent.'), ['right lane closed', 'left', true]);
  assert.deepEqual(note('', g('open', 'closed', 'open')), ['center lane closed', null, false]);
});
test('lanes: no side is made up when the state gives none', () => {
  assert.deepEqual(note('Westbound traffic will use the new bridge, with one lane open.'), ['down to one lane', null, false]);
  assert.deepEqual(note('Eastbound traffic will use the new bridge, with two lanes open.'), ['two lanes open', null, false]);
  assert.deepEqual(note('Lane and full closures for bridge replacements.'), ['lane closures', null, true]);
  assert.deepEqual(note('A lane is closed intermittently.'), ['a lane closed', null, true]);
  assert.deepEqual(note('Crash. No Lanes Blocked.'), ['', null, false]);
  assert.deepEqual(note('Emergency Maintenance. Right Shoulder Blocked.'), ['right shoulder closed', null, false]);
  assert.equal(laneNote('Look out for flaggers').stop, true);
});
const row = x => ({ EventType: 'roadwork', RoadwayName: 'I 84', DirectionOfTravel: 'NB', Description: 'Westbound traffic will use the new bridge, with one lane open.\n\nProject contact: 801-555-0100\na@b.gov\nhttps://x.y', StartDate: 100, PlannedEndDate: 9e9, LanesAffected: 'No Data', Latitude: 41.14, Longitude: -111.85, IsFullClosure: false, Location: 'WB I-84 Weber Canyon', ...x });
test('events: Utah road names, directions and tidy text', () => {
  const [w] = parseEvents('UT', [row()], 1000);
  assert.deepEqual([w.roads, w.dir, w.text, w.note, w.kind], [['I-84'], 'westbound', 'Westbound traffic will use the new bridge, with one lane open.', 'down to one lane', 'work']);
  assert.equal(parseEvents('UT', [row({ RoadwayName: '', Location: 'SB I-215 from A to B' })], 1000)[0].roads[0], 'I-215');
  assert.equal(parseEvents('UT', [row({ RoadwayName: '4400 South', Location: '4400 S over I-15' }), row({ PlannedEndDate: 500 }), row({ StartDate: 1e7 })], 1000).length, 0);
  assert.deepEqual(parseEvents('ID', [row(), row({ EventType: 'accidentsAndIncidents', Location: null, RoadwayName: 'I-84', DirectionOfTravel: 'West', Description: 'Crash on I-84' })], 1000, { work: false }).map(w => [w.kind, w.dir]), [['crash', 'westbound']]);
  assert.throws(() => parseEvents('UT', { error: 1 }, 1000));
});
test('voice: early at 5 miles, again at 1, each once', () => {
  const said = new Set(), w = { d: 10 * MI, roads: ['I-84'], text: 'x', kind: 'work', ...laneNote('Right lane closed') }, at = (m, x = w, o) => workCall(x, (10 - m) * MI, said, o);
  assert.equal(at(6), null); assert.equal(at(5), 'Road work in 5 miles, right lane closed. Move left when you can.'); assert.equal(at(4), null);
  assert.equal(at(1), 'Right lane closed in one mile. Move left.'); assert.equal(at(0.5), null); assert.equal(at(-1), null);
  const plain = { ...w, text: 'y', ...laneNote('') }; assert.equal(at(4, plain), null); assert.equal(at(2, plain), 'Road work in 2 miles.'); assert.equal(at(1, plain), null);
  const some = { ...w, text: 'z', ...laneNote('A lane is closed intermittently') }; assert.equal(at(5, some), 'Road work in 5 miles, possible lane closure.'); assert.equal(at(1, some), null);
  assert.equal(at(5, { ...w, text: 'exit' }, { turnBefore: true }), 'Road work in 5 miles, right lane closed.');
  assert.equal(at(1, { ...w, text: 'late' }), 'Road work in one mile, right lane closed. Move left when you can.'); assert.equal(at(0.9, { ...w, text: 'late' }), null);
});
