// Small pictures that go with an alert, so a glance says what's coming. Closed roads and severe weather never get one.
/** Which picture suits these words, or null. */
export function pictureFor(text) {
  const t = String(text ?? '').toLowerCase();
  return /closed|tornado|blizzard|hurricane/.test(t) ? null : /\bic[ey]\b|freez|slick|sleet|frost/.test(t) ? 'ice' : /snow|flurr|winter|slush/.test(t) ? 'snow' : /rain|shower|drizzle|thunder/.test(t) ? 'rain' : /wind|gust/.test(t) ? 'wind' : null;
}
const MILE = 1609.344;
/** The picture for whatever starts within about a mile, unless the same kind just played nearby. items: [{d, text, sev}] or [{d, kind}], `done`: [{kind, d}]. */
export function nextPicture(items, d, done) {
  for (const x of [...items].sort((a, b) => a.d - b.d)) {
    const kind = x.kind ?? (x.sev >= 4 ? null : pictureFor(x.text)); if (kind && x.d > d && x.d - d < 1.1 * MILE && !done.some(o => o.kind === kind && Math.abs(o.d - x.d) < 10 * MILE)) return { kind, d: x.d };
  }
  return null;
}
/** Something to drive over waits where it was put. While it isn't a good time, it keeps `gap` seconds ahead of the car instead. */
export const drift = (at, d, speed, ready, gap = 6) => ready ? at : Math.max(at, d + speed * gap);
/** Which side of the road a place is on: 1 is right, -1 is left. a and b are two points along the road. */
export const sideOf = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0 ? -1 : 1;
/** The next viewpoint you can pull straight into: close by, on the right, and 1 to 4 miles ahead. */
export const nextView = (places, d, skip) => places.find(p => p.type === 'viewpoint' && p.off < 200 && (p.side > 0 || p.way !== undefined) && p.d - d > MILE && p.d - d < 4 * MILE && !skip(p)) ?? null;
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join(''), rnd = (a, b) => (a + Math.random() * (b - a)).toFixed(2);
const ART = {
  // The deer emoji faces left, so it crosses from the right.
  deer: () => '<span><i>🦌</i></span><span class="fawn"><i>🦌</i></span>',
  snow: () => many(16, i => `<span style="left:${(i * 6.2 + +rnd(0, 4)).toFixed(1)}%;font-size:${rnd(18, 38)}px;animation-delay:${rnd(0, 1.6)}s;animation-duration:${rnd(3, 4.2)}s"><i>❄️</i></span>`),
  rain: () => many(18, i => `<span style="left:${(i * 5.6 + +rnd(0, 4)).toFixed(1)}%;font-size:${rnd(16, 26)}px;animation-delay:${rnd(0, 2.4)}s"><i>💧</i></span>`),
  ice: () => '<span><i>🧊</i></span><span class="two"><i>🧊</i></span>',
  wind: () => many(9, i => `<span style="top:${rnd(24, 64)}%;font-size:${rnd(24, 40)}px;animation-delay:${(i * 0.24).toFixed(2)}s"><i>${i % 3 ? '🍃' : '🍂'}</i></span>`),
  work: () => many(3, i => `<span style="animation-delay:${i * 0.22}s"><i>🚧</i></span>`),
  story: () => many(12, i => `<span style="left:${rnd(8, 88)}%;top:${rnd(34, 62)}%;font-size:${rnd(18, 36)}px;animation-delay:${(i * 0.13).toFixed(2)}s"><i>✨</i></span>`) + '<b>📖</b>',
};
let last = null;
/** Plays one for a few seconds. `y` is where the road just ahead of the car is on the screen; `from` is the side the wind comes from. */
export function show(kind, { y = null, from = 'left' } = {}) {
  if (!ART[kind]) return; last?.remove(); const e = last = document.createElement('div'); e.className = `fun ${kind}${kind === 'wind' && from === 'right' ? ' flip' : ''}`; e.setAttribute('aria-hidden', 'true'); e.innerHTML = ART[kind]();
  if (y !== null) e.style.setProperty('--y', `${Math.round(y)}px`); document.body.append(e); setTimeout(() => e.remove(), 6500);
}
