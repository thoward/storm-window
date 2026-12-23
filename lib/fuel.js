// Fuel log: reading pump and odometer photos, and miles per gallon from one full tank to the next.
const fix = s => String(s).replace(/(?<=[\d.\s]|^)[OoQD](?=[\d.\s]|$)/g, '0').replace(/(?<=[\d.\s]|^)[Il|](?=[\d.\s]|$)/g, '1');
const OKAY = { price: x => x >= 1.5 && x <= 9, gal: x => x >= 0.5 && x <= 60, total: x => x >= 2 && x <= 400 };
const r2 = x => Math.round(x * 100) / 100, r3 = x => Math.round(x * 1000) / 1000;

/** items: [{text, conf}]. The pump's own math (total = gallons x price) picks out the right numbers and fills in a missing one. */
export function parsePump(items) {
  const two = new Set(), three = new Set();
  for (const { text } of items) for (const m of fix(text).replace(/,/g, '.').matchAll(/(?<![\d.])(\d{1,3})\s?\.\s?(\d{2,3})(?![\d.])/g)) (m[2].length === 2 ? two : three).add(+`${m[1]}.${m[2]}`);
  // Decimal points on these displays are easy to miss.
  for (const { text } of items) for (const m of fix(text).matchAll(/(?<![\d.])(\d{4,5})(?![\d.])/g)) { three.add(+m[1] / 1000); two.add(+m[1] / 100); }
  const price = [...three].filter(OKAY.price), gal = [...three].filter(OKAY.gal), total = [...two].filter(OKAY.total); let best = null;
  for (const t of total) for (const p of price) for (const g of gal) { const miss = Math.abs(t - g * p); if (g !== p && miss <= 0.011 + g * 0.0006 && (!best || miss < best.miss)) best = { miss, total: t, price: p, gal: g }; }
  if (best) return { total: best.total, price: best.price, gal: best.gal, sure: true };
  const firm = (set, ok) => [...set].filter(ok), seen = new Set(items.map(i => fix(i.text)).join(' ').replace(/,/g, '.').match(/\d+\.\d+/g)?.map(Number)), t = firm(two, x => OKAY.total(x) && seen.has(x)), p = price.length === 1 ? price : price.filter(x => seen.has(x)), g = gal.filter(x => seen.has(x) && !p.includes(x));
  if (t.length === 1 && p.length === 1 && OKAY.gal(t[0] / p[0])) return { total: t[0], price: p[0], gal: r3(t[0] / p[0]), sure: false, worked: 'gal' };
  // Often seen on real pumps: no price on the display, and the total's decimal point missed (2704 for 27.04). Gas prices end in 9 tenths of a cent, which settles it.
  if (!t.length && g.length === 1) { const c = total.filter(x => { const e = x / g[0]; return OKAY.price(e) && Math.abs(e * 1000 - (Math.round((e * 1000 - 9) / 10) * 10 + 9)) <= 5 / g[0] + 0.5; }); if (c.length === 1) return { total: c[0], gal: g[0], price: r3(c[0] / g[0]), sure: false, worked: 'price' }; }
  if (t.length === 1 && g.length === 1 && OKAY.price(t[0] / g[0])) return { total: t[0], gal: g[0], price: r3(t[0] / g[0]), sure: false, worked: 'price' };
  if (p.length === 1 && g.length === 1) return { price: p[0], gal: g[0], total: r2(p[0] * g[0]), sure: false, worked: 'total' };
  return { total: t.length === 1 ? t[0] : null, price: p.length === 1 ? p[0] : null, gal: null, sure: false };
}
/** The odometer: near where it should be by now if that's known, otherwise the biggest plausible number. */
export function parseOdo(items, expect = null) {
  const c = []; for (const { text } of items) for (const m of fix(text).replace(/(?<=\d)[ ,](?=\d{3}(?!\d))/g, '').matchAll(/(?<![\d.])(\d{4,6})(?:\.\d)?(?![\d.])/g)) c.push(+m[1]);
  if (!c.length) return { odo: null, sure: false };
  if (expect) { const near = c.reduce((a, b) => Math.abs(b - expect) < Math.abs(a - expect) ? b : a); if (Math.abs(near - expect) <= 60) return { odo: near, sure: true }; return { odo: near, sure: false, far: true }; }
  return { odo: Math.max(...c), sure: false };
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
