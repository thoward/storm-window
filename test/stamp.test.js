import test from 'node:test';
import assert from 'node:assert/strict';
import { current, stamp } from '../tools/stamp.mjs';
test('the version matches the files, so phones pick up every change', () => assert.equal(current(), stamp(), 'run: node tools/stamp.mjs'));
