// Reads fuel photos on the phone, off the main thread so the map and directions keep moving.
import { readPhoto } from '/lib/read.js';
let kit = null;
const load = () => kit ??= (async () => {
  const ort = await import('/reader/ort.wasm.min.mjs'); ort.env.wasm.wasmPaths = `${location.origin}/reader/`; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
  const get = async n => { const r = await fetch(`/reader/${n}`); if (!r.ok) throw new Error(`${n} ${r.status}`); return r; }, open = async n => ort.InferenceSession.create(new Uint8Array(await (await get(n)).arrayBuffer()), { logSeverityLevel: 3 });
  const [det, rec, chars] = [await open('det.onnx'), await open('rec.onnx'), await (await get('chars.json')).json()]; return { ort, det, rec, chars };
})().catch(e => { kit = null; throw e; });
onmessage = async ({ data: { id, im, kind } }) => {
  try { const k = await load(), t = performance.now(); if (!im) return postMessage({ id, ready: true }); const items = await readPhoto(k, im, kind); postMessage({ id, items, ms: Math.round(performance.now() - t) }); }
  catch (e) { postMessage({ id, error: String(e?.message ?? e) }); }
};
