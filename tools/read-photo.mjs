// Reads numbers in a fuel photo with PaddleOCR's small models, in its own process so the memory is given back right after.
// node tools/read-photo.mjs <folder with the models> <photo.jpg> <odo|pump>  ->  JSON list of what it found
// Uses macOS `sips` to open the JPEG. Elsewhere, swap in any decoder that gives RGBA.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { readPhoto } from '../lib/read.js';
const [dir, photo, kind] = process.argv.slice(2), tmp = await mkdtemp(path.join(os.tmpdir(), 'photo-'));
let b; try { const f = path.join(tmp, 'x.bmp'); await promisify(execFile)('sips', ['-s', 'format', 'bmp', '-Z', '2000', photo, '--out', f]); b = await readFile(f); } finally { await rm(tmp, { recursive: true, force: true }); }
const from = b.readUInt32LE(10), w = b.readInt32LE(18), tall = b.readInt32LE(22), h = Math.abs(tall), n = b.readUInt16LE(28) / 8, row = Math.ceil(w * n / 4) * 4, data = new Uint8ClampedArray(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0, s = from + (tall > 0 ? h - 1 - y : y) * row, k = y * w * 4; x < w; x++, s += n, k += 4) { data[k] = b[s + 2]; data[k + 1] = b[s + 1]; data[k + 2] = b[s]; data[k + 3] = 255; }
const ort = await import(pathToFileURL(path.join(dir, 'ort.wasm.min.mjs'))); ort.env.wasm.wasmPaths = pathToFileURL(dir + path.sep).href; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
const open = async f => ort.InferenceSession.create(new Uint8Array(await readFile(path.join(dir, f))), { logSeverityLevel: 3 });
const kit = { ort, det: await open('det.onnx'), rec: await open('rec.onnx'), chars: JSON.parse(await readFile(path.join(dir, 'chars.json'), 'utf8')) };
process.stdout.write(JSON.stringify(await readPhoto(kit, { data, w, h }, kind)), () => process.exit(0));
