// Fuel log: reading pump and odometer photos, and miles per gallon from one full tank to the next.
const fix = s => String(s).replace(/(?<=[\d.\s]|^)[OoQD](?=[\d.\s]|$)/g, '0').replace(/(?<=[\d.\s]|^)[Il|](?=[\d.\s]|$)/g, '1');
const OKAY = { price: x => x >= 1.5 && x <= 9, gal: x => x >= 0.5 && x <= 60, total: x => x >= 2 && x <= 400 };
const r2 = x => Math.round(x * 100) / 100, r3 = x => Math.round(x * 1000) / 1000;

/** US gas prices end in nine tenths of a cent. The one that fits these gallons and this total, or null. */
const ninth = (t, g) => { const p = (Math.round((t / g * 1000 - 9) / 10) * 10 + 9) / 1000; return Math.abs(t - g * p) <= 0.0051 + p * 0.0006 ? p : null; };
/** items: [{text, x, y, h, conf, src}], from several readings of one photo. Pumps show dollars above gallons, the dollars bigger in both senses, and
 *  often no price at all, so every way to pair up the numbers is scored and the most believable one wins. */
export function parsePump(items) {
  const two = new Map(), three = new Map(), put = (m, v, w, i) => { const o = m.get(v) ?? { v, w: 0, y: i.y, h: i.h }; o.w += w; m.set(v, o); };
  for (const i of items) {
    if (i.src === 'seg') continue; const s = fix(i.text).replace(/,/g, '.');
    for (const m of s.matchAll(/(?<![\d.])(\d{1,3})\s?\.\s?(\d{2,3})(?![\d.])/g)) put(m[2].length === 2 ? two : three, +`${m[1]}.${m[2]}`, 1, i);
    // Decimal points on these displays are easy to miss.
    for (const m of fix(i.text).matchAll(/(?<![\d.])(\d{4,5})(?![\d.])/g)) { put(three, +m[1] / 1000, 0.6, i); put(two, +m[1] / 100, 0.6, i); }
  }
  const pick = (m, ok) => [...m.values()].filter(x => ok(x.v)), T = pick(two, OKAY.total), P = pick(three, OKAY.price), G = pick(three, OKAY.gal); let best = null;
  // One spot on the display can't be two of the numbers.
  const apart = (a, b) => a.y == null || b.y == null || Math.abs(a.y - b.y) > 0.3 * Math.max(a.h, b.h);
  for (const t of T) for (const p of P) for (const g of G) { const miss = Math.abs(t.v - g.v * p.v); if (g.v !== p.v && apart(g, p) && apart(t, g) && miss <= 0.011 + g.v * 0.0006 && (!best || miss < best.miss)) best = { miss, total: t.v, price: p.v, gal: g.v }; }
  if (best) return { total: best.total, price: best.price, gal: best.gal, sure: true };
  const label = items.find(i => /gall?on/i.test(i.text) && i.y != null), top = Math.max(1, ...[...T, ...G, ...P].map(x => x.w)), w = x => 1.5 * x.w / top, ways = [];
  const order = (big, small) => big.y == null || small.y == null ? 0 : (big.y < small.y ? 0.5 : -0.5) + (big.h > small.h ? 0.5 : -0.3), ends9 = p => Math.round(p * 1000) % 10 === 9 ? 0.6 : -0.6;
  for (const t of T) for (const g of G) if (apart(t, g) && OKAY.price(t.v / g.v)) { const p = ninth(t.v, g.v), near = x => Math.abs(x.y - label.y); ways.push({ total: t.v, gal: g.v, price: p ?? r3(t.v / g.v), worked: 'price', score: w(t) + w(g) + (p ? 0.8 : 0) + order(t, g) + (label && t.y != null && near(g) < near(t) ? 0.4 : 0) }); }
  for (const t of T) for (const p of P) if (apart(t, p) && OKAY.gal(t.v / p.v)) ways.push({ total: t.v, price: p.v, gal: r3(t.v / p.v), worked: 'gal', score: w(t) + w(p) + ends9(p.v) + (t.h > p.h ? 0.3 : 0) });
  for (const p of P) for (const g of G) if (p.v !== g.v && apart(p, g) && OKAY.total(p.v * g.v)) ways.push({ price: p.v, gal: g.v, total: r2(p.v * g.v), worked: 'total', score: w(p) + w(g) + ends9(p.v) - 0.5 });
  const way = ways.sort((a, b) => b.score - a.score)[0]; if (way) { const { score, ...rest } = way; return { ...rest, sure: false }; }
  const one = l => { const k = l.filter(x => x.w >= 1); return k.length === 1 ? k[0].v : null; }, g = one(G); return { total: g ? null : one(T), price: null, gal: g, sure: false }; // only what showed its decimal point
}
/** The odometer. The seven-segment reader (src "seg") counts for more than plain text recognition. `expect` is about where it should be by now. */
export function parseOdo(items, expect = null) {
  const c = new Map(), add = (v, w) => c.set(v, (c.get(v) ?? 0) + w);
  for (const i of items) if (i.src === 'seg') { if (/^\d{4,6}$/.test(i.text) && i.conf >= 0.4) add(+i.text, 2 + i.conf); } else for (const m of fix(i.text).replace(/(?<=\d)[ ,](?=\d{3}(?!\d))/g, '').matchAll(/(?<![\d.])(\d{4,6})(?:\.\d)?(?![\d.])/g)) add(+m[1], i.conf ?? 1);
  if (!c.size) return { odo: null, sure: false };
  const l = [...c].sort((a, b) => b[1] - a[1] || b[0] - a[0]), read = l.filter(x => x[1] > 2), near = v => Math.abs(v - expect) <= 60;
  if (expect) {
    const hit = l.find(x => near(x[0])); if (hit) return { odo: hit[0], sure: Math.abs(hit[0] - expect) <= 20 || hit[1] >= 2 }; // one weak reading that's a bit off gets a second look
    // One digit misread, and the miles driven say which.
    if (!read.length) for (const [v] of l) { const s = String(v), e = String(Math.round(expect)); if (s.length !== e.length) continue; for (let i = 0; i < s.length; i++) { const x = +(s.slice(0, i) + e[i] + s.slice(i + 1)); if (near(x)) return { odo: x, sure: false, mended: true }; } }
    return { odo: read[0]?.[0] ?? l.reduce((a, b) => Math.abs(b[0] - expect) < Math.abs(a[0] - expect) ? b : a)[0], sure: false, far: true };
  }
  return { odo: read[0]?.[0] ?? Math.max(...c.keys()), sure: false };
}
const order = l => [...l].sort((a, b) => a.t - b.t);
/** Each stretch between two full tanks: the gallons put in at the end are what the miles used. `est` when any of it was estimated. */
export function tanks(log) {
  const out = []; let from = null, gal = 0, broken = false, est = false;
  for (const e of order(log)) {
    if (from) { gal += e.gal ?? 0; if (!(e.gal > 0)) broken = true; if (e.est?.gal || e.est?.odo || e.synth) est = true; }
    if (!e.full || !e.odo) continue;
    const miles = from ? e.odo - from.odo : 0; if (from && !broken && miles > 0 && gal > 0) out.push({ id: e.id, from, to: e, miles, gal, mpg: miles / gal, est: est || !!from.est?.odo });
    from = e; gal = 0; broken = false; est = false;
  }
  return out;
}
const mpgOf = seg => { const g = seg.reduce((a, s) => a + s.gal, 0); return g ? seg.reduce((a, s) => a + s.miles, 0) / g : null; }, MILE = 1609.344;
/** Fill in what wasn't written down, from GPS miles, measured mileage and nearby prices. Anything worked out is listed in `est`; real readings are never changed. */
export function fillGaps(log, { tank = 215 } = {}) {
  let l = order(log).map(e => ({ ...e, est: {} })); const has = e => e.odo && !e.est.odo;
  // 1. Odometer from the miles the phone counted, corrected by how the two have compared so far.
  const refs = l.filter(e => has(e) && e.gps), a = refs[0], b = refs.at(-1), dm = refs.length > 1 ? (b.gps.m - a.gps.m) / MILE : 0, k = dm > 50 ? Math.min(1.1, Math.max(0.9, (b.odo - a.odo) / dm)) : 1;
  for (const e of l) if (!e.odo && e.gps && refs.length) { const r = refs.reduce((x, y) => Math.abs(y.gps.m - e.gps.m) < Math.abs(x.gps.m - e.gps.m) ? y : x); e.odo = Math.round(r.odo + (e.gps.m - r.gps.m) / MILE * k); e.est.odo = true; }
  const real = tanks(l).filter(s => !s.est), any = tanks(l), usual = [...(real.length ? real : any)].map(s => s.mpg).sort((x, y) => x - y), median = usual[Math.floor((usual.length - 1) / 2)];
  // A tank that looks far too good is a fill-up nobody wrote down, so it can't set the mileage.
  const odd = s => s.miles > tank * 1.35 || usual.length > 2 && s.mpg > median * 1.5, fair = (real.length ? real : any).filter(s => !odd(s)), mpg = mpgOf(fair);
  // 2. Still no odometer: share known miles out by gallons, or step forward or back from the nearest reading.
  for (let i = 0; i < l.length; i++) {
    if (l[i].odo) continue; const p = i ? l[i - 1] : null; let j = i; while (j < l.length && !l[j].odo) j++; const n = l[j], run = l.slice(i, j + 1), sum = run.reduce((x, e) => x + (e.gal ?? 0), 0);
    if (p?.odo && n && run.every(e => e.gal > 0)) l[i].odo = Math.round(p.odo + (n.odo - p.odo) * l[i].gal / sum);
    else if (p?.odo && n) l[i].odo = Math.round(p.odo + (n.odo - p.odo) / run.length);
    else if (p?.odo && l[i].gal > 0 && l[i].full && mpg) l[i].odo = Math.round(p.odo + l[i].gal * mpg);
    if (l[i].odo) l[i].est.odo = true;
  }
  for (let i = l.length - 2; i >= 0; i--) { const n = l[i + 1]; if (!l[i].odo && n.odo && n.gal > 0 && n.full && mpg) { l[i].odo = Math.round(n.odo - n.gal * mpg); l[i].est.odo = true; } }
  // 3. Gallons. A known total and nearby prices say more than average mileage does.
  const known = l.filter(e => e.price > 0).map(e => ({ t: e.t, price: e.price }));
  for (const e of l) if (!(e.gal > 0) && e.total > 0 && known.length) { const near = [known.filter(p => p.t <= e.t).at(-1), known.find(p => p.t > e.t)].filter(Boolean); e.price = r3(near.reduce((x, p) => x + p.price, 0) / near.length); e.gal = r2(e.total / e.price); e.est.price = e.est.gal = true; }
  // Otherwise, from the miles since the last full tank.
  let last = null, since = 0;
  for (const e of l) { if (!(e.gal > 0) && e.full && last && e.odo && mpg) { const g = (e.odo - last.odo) / mpg - since; if (g > 0.3) { e.gal = r2(g); e.est.gal = true; } } if (e.full && e.odo) { last = e; since = 0; } else since += e.gal ?? 0; }
  // 4. A stop missing altogether: more miles than the gallons can explain.
  if (mpg) for (const s of tanks(l).filter(odd)) { const g = s.miles / mpg - s.gal; if (g > 2) l.push({ id: `gap-${s.id}`, synth: true, full: true, t: s.from.t + (s.to.t - s.from.t) * g / (g + s.gal), odo: Math.round(s.from.odo + g * mpg), gal: r2(g), est: { odo: true, gal: true } }); }
  l = order(l);
  // 5. Price, from the nearest fill-ups on either side.
  const priced = l.filter(e => e.price > 0 && !e.est.price).map(e => ({ t: e.t, price: e.price }));
  for (const e of l) if (!(e.price > 0) && priced.length) { const near = [priced.filter(p => p.t <= e.t).at(-1), priced.find(p => p.t > e.t)].filter(Boolean); e.price = r3(near.reduce((x, p) => x + p.price, 0) / near.length); e.est.price = true; }
  for (const e of l) if (!(e.total > 0) && e.gal > 0 && e.price > 0) { e.total = r2(e.gal * e.price); e.est.total = true; }
  return l;
}
/** Totals for a trip. Pass fillGaps' result to include estimates; mileage comes from measured tanks whenever there are any. */
export function summary(log) {
  const l = order(log).filter(e => e.gal > 0 || e.odo); if (!l.length) return null;
  const all = tanks(l), real = all.filter(s => !s.est), seg = real.length ? real : all, miles = seg.reduce((a, s) => a + s.miles, 0), burned = seg.reduce((a, s) => a + s.gal, 0), paid = l.filter(e => e.total > 0 && e.gal > 0), spent = paid.reduce((a, e) => a + e.total, 0), bought = l.reduce((a, e) => a + (e.gal ?? 0), 0), by = f => seg.length ? seg.reduce(f) : null, priced = l.filter(e => e.price > 0 && !e.est?.price);
  const a = l[0], b = l.at(-1), odo = l.filter(e => e.odo), used = all.filter(s => s.to.total > 0), usedMiles = used.reduce((x, s) => x + s.miles, 0), is = k => l.some(e => e.est?.[k]);
  return { fills: l.length, bought, spent, avg: paid.length ? spent / paid.reduce((x, e) => x + e.gal, 0) : null, miles, burned, mpg: burned ? miles / burned : null, perMile: usedMiles ? used.reduce((x, s) => x + (s.gal > s.to.gal ? s.gal * s.to.price : s.to.total), 0) / usedMiles : null, covered: odo.length > 1 ? odo.at(-1).odo - odo[0].odo : 0, unknown: l.filter(e => !(e.gal > 0)).length,
    est: { mpg: !real.length, bought: is('gal'), spent: is('total') || is('gal') || is('price'), covered: !!(odo[0]?.est?.odo || odo.at(-1)?.est?.odo), fills: l.filter(e => e.est && Object.keys(e.est).length).length },
    from: a.t, to: b.t, driving: a.gps && b.gps && b.gps.s > a.gps.s ? b.gps.s - a.gps.s : null, best: by((x, y) => y.mpg > x.mpg ? y : x), worst: by((x, y) => y.mpg < x.mpg ? y : x), low: priced.length ? priced.reduce((x, y) => y.price < x.price ? y : x) : null, high: priced.length ? priced.reduce((x, y) => y.price > x.price ? y : x) : null };
}
/** Which station this is: {name, town}, or null. A gas station close by comes first, then an end of the trip, since
 *  a day often finishes at the pump. `dist` measures meters between two [lon, lat] points. */
export function stationAt(at, stations, ends, dist) {
  const closest = (list, within) => list.filter(x => x?.name).map(x => ({ x, m: dist([x.lon, x.lat], [at.lon, at.lat]) })).filter(x => x.m < within).sort((a, b) => a.m - b.m)[0]?.x;
  const s = closest(stations, 500); if (s) return { name: s.name, town: s.town ?? '' };
  const e = closest(ends, 300); if (!e) return null;
  const [name, ...town] = e.name.split(', '); return { name, town: e.town ?? town.join(', ') };
}
/** Keep only numbers that make sense, and fill in the third of gallons, price and total. */
export function cleanFill(e) {
  const n = (v, lo, hi) => { const x = v === '' || v == null ? NaN : +v; return x >= lo && x <= hi ? x : null; }; let gal = n(e.gal, 0.1, 100), price = n(e.price, 0.5, 15), total = n(e.total, 0.1, 1000);
  if (!gal && price && total) gal = r3(total / price); if (!price && gal && total) price = r3(total / gal); if (!total && gal && price) total = r2(gal * price);
  const s = v => String(v ?? '').slice(0, 80); if (!gal && !price && !total && !n(e.odo, 1, 2e6) && !s(e.town).trim() && !e.gps) return null;
  return { id: /^[a-z0-9]{4,20}$/.test(e.id) ? e.id : Math.random().toString(36).slice(2, 12), t: n(e.t, 1e9, 4e9) ?? Date.now() / 1000, gal, price, total, odo: n(e.odo, 1, 2e6), full: e.full !== false, ...(e.check === true && { check: true }), ...(e.auto && !gal && !n(e.odo, 1, 2e6) && { auto: true }), name: s(e.name), town: s(e.town), trip: s(e.trip), gps: e.gps && Number.isFinite(e.gps.m) && Number.isFinite(e.gps.s) ? { m: Math.round(e.gps.m), s: Math.round(e.gps.s) } : null, photos: (Array.isArray(e.photos) ? e.photos : []).filter(p => /^[a-z0-9-]{4,40}$/.test(p)).slice(0, 4) };
}
/** One point of the drive log: where, how fast, how high and what the weather was doing. Null if it makes no sense. */
export function cleanPoint(p) {
  const n = (v, lo, hi, dp = 1) => typeof v === 'number' && v >= lo && v <= hi ? +v.toFixed(dp) : null, t = n(p?.t, 1e9, 4e9, 0), lon = n(p?.lon, -180, 180, 5), lat = n(p?.lat, -90, 90, 5); if (t == null || lon == null || lat == null) return null;
  return { t, lon, lat, odoM: n(p.odoM, 0, 1e10, 0), mps: n(p.mps, 0, 90), ele: n(p.ele, -500, 9000, 0), brg: n(p.brg, 0, 360, 0), temp: n(p.temp, -70, 70), wind: n(p.wind, 0, 100), gust: n(p.gust, 0, 150), dir: n(p.dir, 0, 360, 0), seen: p.seen === true };
}
