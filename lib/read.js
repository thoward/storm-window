// Reads numbers in a photo without any server: runs in the phone's browser, and in Node for tests.
// PaddleOCR's small models find and read text; a matcher for seven-segment digits reads what they get wrong.
// Images are { data, w, h }, four bytes a pixel (RGBA). Results: [{ text, x, y, h, conf, src }], places from 0 to 1.
const clampTo = (v, a, b) => v < a ? a : v > b ? b : v;
/** Straighten and scale part of a photo: a box centered at cx, cy, turned by `a` radians, drawn at ow x oh. */
export function cut(im, cx, cy, w, h, a, ow, oh) {
  const out = new Uint8ClampedArray(ow * oh * 4), c = Math.cos(a), s = Math.sin(a), n = clampTo(Math.round(h / oh / 1.5), 1, 4);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = ((x + (i + 0.5) / n) / ow - 0.5) * w, v = ((y + (j + 0.5) / n) / oh - 0.5) * h, px = clampTo(cx + u * c - v * s - 0.5, 0, im.w - 1.001), py = clampTo(cy + u * s + v * c - 0.5, 0, im.h - 1.001), x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0, k = (y0 * im.w + x0) * 4, l = k + im.w * 4, d = im.data;
      const mix = o => (d[k + o] * (1 - fx) + d[k + 4 + o] * fx) * (1 - fy) + (d[l + o] * (1 - fx) + d[l + 4 + o] * fx) * fy; r += mix(0); g += mix(1); b += mix(2);
    }
    const o = (y * ow + x) * 4, q = n * n; out[o] = r / q; out[o + 1] = g / q; out[o + 2] = b / q; out[o + 3] = 255;
  }
  return { data: out, w: ow, h: oh };
}
const tint = (im, f) => { const d = new Uint8ClampedArray(im.data.length); for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = f(im.data[i], im.data[i + 1], im.data[i + 2]); d[i + 3] = 255; } return { ...im, data: d }; };
/** Thicken dark strokes, which closes the gaps between a digit's bars. */
function thicken(im, r) {
  let a = im.data; for (const step of [4, im.w * 4]) { const b = new Uint8ClampedArray(a); const span = step === 4 ? im.w : im.h; for (let i = 0; i < a.length; i += 4) { const at = step === 4 ? (i / 4) % im.w : (i / 4 / im.w) | 0; let m = 255; for (let k = -Math.min(r, at); k <= Math.min(r, span - 1 - at); k++) m = Math.min(m, a[i + k * step]); b[i] = b[i + 1] = b[i + 2] = m; b[i + 3] = 255; } a = b; }
  return { ...im, data: a };
}
function tensor(ort, im, mean, std) { const n = im.w * im.h, f = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) f[c * n + i] = (im.data[i * 4 + 2 - c] / 255 - mean[c]) / std[c]; return new ort.Tensor('float32', f, [1, 3, im.h, im.w]); }
const first = o => Object.values(o)[0];
/** Where there's text: turned boxes in photo pixels. */
async function find(ort, det, im, long) {
  const k = Math.min(1, long / Math.max(im.w, im.h)), w = Math.max(32, Math.round(im.w * k / 32) * 32), h = Math.max(32, Math.round(im.h * k / 32) * 32), t = tensor(ort, cut(im, im.w / 2, im.h / 2, im.w, im.h, 0, w, h), [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  const p = first(await det.run({ [det.inputNames[0]]: t })).data, id = new Uint8Array(w * h), out = [], fx = im.w / w, fy = im.h / h;
  for (let s = 0; s < w * h; s++) {
    if (id[s] || p[s] <= 0.3) continue; const q = [s], pts = []; let sum = 0; id[s] = 1;
    while (q.length) { const i = q.pop(), x = i % w, y = (i / w) | 0; pts.push([x * fx, y * fy]); sum += p[i]; for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (nx >= 0 && nx < w && ny >= 0 && ny < h && !id[ny * w + nx] && p[ny * w + nx] > 0.3) { id[ny * w + nx] = 1; q.push(ny * w + nx); } }
    if (pts.length < 20 || sum / pts.length < 0.5) continue;
    const mx = pts.reduce((a, b) => a + b[0], 0) / pts.length, my = pts.reduce((a, b) => a + b[1], 0) / pts.length; let xx = 0, yy = 0, xy = 0; for (const [x, y] of pts) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my); }
    let a = 0.5 * Math.atan2(2 * xy, xx - yy); if (Math.abs(a) > 0.5) a = 0; const c = Math.cos(a), n = Math.sin(a); let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (const [x, y] of pts) { const u = (x - mx) * c + (y - my) * n, v = -(x - mx) * n + (y - my) * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const bw = u1 - u0 + fx, bh = v1 - v0 + fy, grow = bw * bh * 1.5 / (2 * (bw + bh)), um = (u0 + u1) / 2, vm = (v0 + v1) / 2; out.push({ cx: mx + um * c - vm * n, cy: my + um * n + vm * c, w: bw + 2 * grow, h: bh + 2 * grow, a });
  }
  return out;
}
/** What one line of text says. */
async function say(ort, rec, chars, line) {
  const r = first(await rec.run({ [rec.inputNames[0]]: tensor(ort, line, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]) })), [, n, c] = r.dims, d = r.data; let text = '', last = 0, sum = 0, k = 0;
  for (let i = 0; i < n; i++) { let b = 0; for (let j = 1; j < c; j++) if (d[i * c + j] > d[i * c + b]) b = j; if (b && b !== last) { text += chars[b - 1] ?? ' '; sum += d[i * c + b]; k++; } last = b; }
  return { text, conf: k ? sum / k : 0 };
}

// ---- seven-segment digits ----
const TW = 20, TH = 32, SEG = [['0', 'abcdef'], ['1', 'bc'], ['2', 'abged'], ['3', 'abgcd'], ['4', 'fgbc'], ['5', 'afgcd'], ['6', 'afgedc'], ['6', 'fgedc'], ['7', 'abc'], ['7', 'fabc'], ['8', 'abcdefg'], ['9', 'abgfcd'], ['9', 'abgfc']];
const BAR = { a: [0.08, 0, 0.92, 0.12], g: [0.08, 0.44, 0.92, 0.56], d: [0.08, 0.88, 0.92, 1], f: [0, 0.05, 0.2, 0.48], b: [0.8, 0.05, 1, 0.48], e: [0, 0.52, 0.2, 0.95], c: [0.8, 0.52, 1, 0.95] };
/** Fit points into the standard box; slim shapes (a 1) keep their proportions. */
function fit(p, cell) {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } x1 += cell; y1 += cell;
  const g = new Uint8Array(TW * TH), sy = TH / (y1 - y0), slim = x1 - x0 < 0.4 * (y1 - y0), sx = slim ? sy : TW / (x1 - x0), ox = slim ? (TW - (x1 - x0) * sx) / 2 : 0;
  for (const [x, y] of p) { const a = Math.floor((x - x0) * sx + ox), b = Math.max(a, Math.floor((x - x0 + cell) * sx + ox - 0.01)), c = Math.floor((y - y0) * sy), d = Math.max(c, Math.floor((y - y0 + cell) * sy - 0.01)); for (let i = Math.max(0, a); i <= b && i < TW; i++) for (let j = Math.max(0, c); j <= d && j < TH; j++) g[j * TW + i] = 1; }
  return g;
}
let shapes = null;
const templates = () => shapes ??= SEG.flatMap(([ch, bars]) => {
  const p = [], n = 48, m = Math.floor(n * 0.55); for (let yi = 0; yi < n; yi++) for (let xi = 0; xi < m; xi++) { const x = (xi + 0.5) / (n * 0.55), y = (yi + 0.5) / n; if ([...bars].some(k => { const b = BAR[k]; return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]; })) p.push([xi / n, yi / n]); }
  const out = []; for (let i = -5; i <= 5; i++) for (let j = -3; j <= 3; j++) out.push([ch, fit(p.map(([x, y]) => [x - i * 0.06 * y, y + j * 0.1 * x]), 1 / n)]); return out;
});
function match(g) {
  const best = new Map(); for (const [c, t] of templates()) { let a = 0, b = 0; for (let i = 0; i < g.length; i++) { a += g[i] & t[i]; b += g[i] | t[i]; } if (a / b > (best.get(c) ?? 0)) best.set(c, a / b); }
  const s = [...best].sort((a, b) => b[1] - a[1]); return { ch: s[0][0], fit: s[0][1], lead: s[0][1] - s[1][1] };
}
const NEAR = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2], [0, 3], [0, -3]];
/** Read a row of seven-segment digits. `score` says how strongly a pixel looks lit. */
export function segments(im, score) {
  const { w, h } = im, v = new Uint8Array(w * h), hist = new Float64Array(256); if (w < 40 || h < 15) return [];
  for (let i = 0; i < w * h; i++) hist[v[i] = clampTo(Math.round(score(im.data[i * 4], im.data[i * 4 + 1], im.data[i * 4 + 2])), 0, 255)]++;
  let sum = 0, sb = 0, wb = 0, top = 0, line = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  for (let i = 0; i < 256; i++) { wb += hist[i]; const wf = w * h - wb; if (!wb || wf <= 0) continue; sb += i * hist[i]; const q = wb * wf * (sb / wb - (sum - sb) / wf) ** 2; if (q > top) { top = q; line = i; } }
  const out = [];
  for (const lift of [0, 20, 45]) {
    const id = new Uint8Array(w * h), lim = line + lift, parts = [];
    for (let s = 0; s < w * h; s++) if (v[s] > lim && !id[s]) {
      const q = [s], p = []; let a = w, b = 0, c = h, d = 0; id[s] = 1;
      while (q.length) { const i = q.pop(), x = i % w, y = (i / w) | 0; p.push([x, y]); a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); d = Math.max(d, y); for (const [dx, dy] of NEAR) { const nx = x + dx, ny = y + dy, k = ny * w + nx; if (nx >= 0 && nx < w && ny >= 0 && ny < h && v[k] > lim && !id[k]) { id[k] = 1; q.push(k); } } }
      if (p.length > w * h / 4000) parts.push({ a, b, c, d, p });
    }
    // Bars of one digit overlap from side to side; neighbors don't.
    const glyphs = []; for (const p of parts.sort((x, y) => x.a - y.a)) { const l = glyphs.at(-1); if (l && Math.min(l.b, p.b) - Math.max(l.a, p.a) > 0.35 * Math.min(l.b - l.a, p.b - p.a)) Object.assign(l, { a: Math.min(l.a, p.a), b: Math.max(l.b, p.b), c: Math.min(l.c, p.c), d: Math.max(l.d, p.d), p: l.p.concat(p.p) }); else glyphs.push({ ...p }); }
    const big = Math.max(0, ...glyphs.map(g => g.d - g.c)); if (big <= 8) continue; const row = glyphs.filter(g => g.d - g.c > 0.65 * big && g.b - g.a < big); if (row.length < 4 || row.length > 7) continue;
    const r = row.map(g => match(fit(g.p, 1))); out.push({ text: r.map(x => x.ch).join(''), conf: Math.min(...r.map(x => x.fit)) * (Math.min(...r.map(x => x.lead)) > 0.03 ? 1 : 0.8) });
  }
  return out;
}
const gray = (r, g, b) => (3 * r + 6 * g + b) / 10, LIT = [(r, g, b) => b - Math.max(r, g), gray, (r, g, b) => 255 - gray(r, g, b)];
/** Read the numbers in a photo. `kit` is { ort, det, rec, chars }; `kind` is 'odo' or 'pump'. */
export async function readPhoto(kit, im, kind) {
  const { ort, det, rec, chars } = kit, items = [], boxes = await find(ort, det, im, 960);
  // Big digits set far apart look like separate things up close, and like one number from further away.
  for (const long of kind === 'pump' ? [480, 288] : [480]) for (const b of await find(ort, det, im, long)) if (!boxes.some(o => Math.abs(o.cx - b.cx) < 0.04 * o.w && Math.abs(o.cy - b.cy) < 0.25 * o.h && Math.abs(o.w - b.w) < 0.08 * o.w)) boxes.push(b);
  // A pump's numbers are the biggest things on it, so skip the stickers. The dashboard's are smaller, but wide.
  const tall = Math.max(0, ...boxes.map(b => b.h)), worth = boxes.filter(b => b.h > im.h * 0.008 && (kind === 'pump' ? b.h > 0.17 * tall && b.w < 9 * b.h : b.w > 1.4 * b.h && b.w < 12 * b.h));
  for (const b of worth) {
    const ow = clampTo(Math.round(48 * b.w / b.h / 8) * 8, 48, 640), line = cut(im, b.cx, b.cy, b.w, b.h, b.a, ow, 48), at = { x: b.cx / im.w, y: b.cy / im.h, h: b.h / im.h }, plain = await say(ort, rec, chars, line); items.push({ ...plain, ...at, src: 'p0' });
    if ((plain.text.match(/[\dOIlSBZb|]/g) ?? []).length < (kind === 'odo' ? 4 : 2) && plain.conf > 0.6) continue;
    const g = tint(line, kind === 'odo' ? (r, g, b) => 255 - b : gray), more = kind === 'odo' ? [g, thicken(g, 1), tint(line, (r, g, b) => 255 + 1.2 * r + 1.2 * g - 2 * b)] : [g, thicken(g, 1), tint(line, r => r)];
    for (const [i, l] of more.entries()) items.push({ ...await say(ort, rec, chars, l), ...at, src: `p${i + 1}` });
    if (kind === 'odo' && b.w > 1.5 * b.h) { const k = Math.min(1, 700 / (b.w * 1.3)), wide = cut(im, b.cx, b.cy, b.w * 1.3, b.h * 1.35, b.a, Math.round(b.w * 1.3 * k), Math.round(b.h * 1.35 * k)); for (const f of LIT) for (const s of segments(wide, f)) items.push({ ...s, ...at, src: 'seg' }); }
  }
  return items.sort((a, b) => a.y - b.y);
}
