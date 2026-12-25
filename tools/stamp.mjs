// Names the app's version after its contents, so phones notice every change: node tools/stamp.mjs
// test/stamp.test.js fails when this hasn't been run.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url), read = f => readFileSync(new URL(f, root));
export function stamp() {
  const sw = read('public/sw.js').toString(), h = createHash('sha256').update(sw.replace(/'shell-\w+'/, ''));
  for (const [, f] of sw.match(/^const FILES = .*$/m)[0].matchAll(/'(\/[^']*)'/g)) {
    const at = [`public${f === '/' ? '/index.html' : f}`, f.slice(1)].find(x => x && existsSync(new URL(x, root))); // map styles come from the server
    if (at) h.update(f).update(read(at));
  }
  return `shell-${h.digest('hex').slice(0, 10)}`;
}
export const current = () => read('public/sw.js').toString().match(/^const SHELL = '([^']+)'/m)[1];
if (process.argv[1] === new URL(import.meta.url).pathname) { const v = stamp(); writeFileSync(new URL('public/sw.js', root), read('public/sw.js').toString().replace(/'shell-\w+'/, `'${v}'`)); console.log(v); }
