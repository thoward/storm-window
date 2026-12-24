import test from 'node:test';
import assert from 'node:assert/strict';
import { sentences, speakable, voiceChoices } from '../public/aloud.js';
test('written shorthand sounds right', () => {
  assert.equal(speakable('🔭 Eden, ID · 12 mi ahead · 35°F'), 'Eden, ID, 12 miles ahead, 35 degrees');
  assert.equal(speakable('About 1 h 20 min, 15–25 mph'), 'About 1 hour 20 minutes, 15 to 25 miles an hour'); assert.equal(speakable('1 mi, 11 mi'), '1 mile, 11 miles');
});
test('text splits into sentences, and nothing is lost', () => {
  assert.deepEqual(sentences(['It opened in 1905. The U.S. Army left later! Is it open?\n🌙\nNo fee']), ['It opened in 1905.', 'The U.S. Army left later!', 'Is it open?', 'No fee.']);
  const long = 'word '.repeat(200).trim() + '.', parts = sentences([long]); assert.ok(parts.every(p => p.length <= 240)); assert.equal(parts.join(' '), long);
  const solid = 'x'.repeat(600); assert.equal(sentences([solid]).join(''), solid + '.');
});
test('voices get names people can choose from', () => {
  const v = (voiceURI, lang, name = voiceURI, localService = true) => ({ voiceURI, lang, name, localService });
  assert.deepEqual(voiceChoices([v('g', 'en_GB', 'English United Kingdom'), v('f', 'fr-FR'), v('a', 'en-US', 'en-us-x-iol-local'), v('b', 'en_US', 'English United States'), v('s', 'en-US', 'Samantha (English (US))'), v('n', 'en-AU', 'Google AU', false), v('a', 'en-US')]).map(x => x.label), ['American 1', 'American 2', 'American: Samantha', 'British', 'Australian: Google AU (needs signal)']);
  assert.deepEqual(voiceChoices([]), []);
});
