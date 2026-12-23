import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Runs offline: the tiles it needs are planted as empty files in a temporary data folder.
test('stop search finishes when only a tile or two is left to scan', { timeout: 10000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'stormwindow-'));
  process.env.STORMWINDOW_DATA = dir; process.env.PORT = '0';
  for (let x = 3730; x < 3745; x++) { await mkdir(`${dir}/tiles/base/14/${x}`, { recursive: true }); for (let y = 6090; y < 6150; y++) await writeFile(`${dir}/tiles/base/14/${x}/${y}.pbf`, ''); }
  const { server, shareHttp } = await import('../server.js');
  if (!server.listening) await new Promise(r => server.once('listening', r));
  const ask = path => fetch(`http://127.0.0.1:${server.address().port}/api/stops`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) }).then(r => r.json());
  try {
    const one = [[-98.0, 41.0], [-98.001, 41.0]];
    for (const p of [one, one, [[-98.0, 41.0], [-97.99, 41.001]]]) {
      let j = await ask(p); for (let i = 0; i < 5 && j.left; i++) j = await ask(p);
      assert.equal(j.left, 0); assert.ok(Array.isArray(j.places));
    }
  } finally { shareHttp.close(); server.close(); server.closeAllConnections(); await new Promise(r => setTimeout(r, 200)); await rm(dir, { recursive: true, force: true }); }
});
