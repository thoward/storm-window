// Gets the files the phone's photo reader needs into data/reader (about 28 MB on disk). Run once: node tools/fetch-reader.mjs
// PaddleOCR PP-OCRv5 mobile models (Apache 2.0) and onnxruntime-web (MIT). Each file must match its checksum.
import { createHash } from 'node:crypto'; import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'; import path from 'node:path';
const DIR = path.join(process.env.STORMWINDOW_DATA ?? path.join(import.meta.dirname, '../data'), 'reader'), HF = 'https://huggingface.co/PaddlePaddle', ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist';
const FILES = JSON.parse(await readFile(path.join(import.meta.dirname, 'reader-files.json'), 'utf8')), from = f => f.replace('HF', HF).replace('ORT', ORT);
await mkdir(DIR, { recursive: true });
for (const { name, url, sha256 } of FILES) {
  const at = path.join(DIR, name), ok = b => createHash('sha256').update(b).digest('hex') === sha256; if (ok(await readFile(at).catch(() => Buffer.alloc(0)))) { console.log('have', name); continue; }
  const r = await fetch(from(url)); if (!r.ok) throw new Error(`${name}: ${r.status}`); const b = Buffer.from(await r.arrayBuffer()); if (!ok(b)) throw new Error(`${name}: wrong checksum`); await writeFile(`${at}.part`, b); await rename(`${at}.part`, at); console.log('got', name, b.length);
}
const yml = await readFile(path.join(DIR, 'rec.yml'), 'utf8'), chars = yml.slice(yml.indexOf('character_dict:')).split('\n').slice(1).filter(l => l.startsWith('  - ')).map(l => { const v = l.slice(4); return v === "''''" ? "'" : /^'.*'$/.test(v) ? v.slice(1, -1) : v; });
await writeFile(path.join(DIR, 'chars.json'), JSON.stringify(chars)); console.log('ready:', DIR);
