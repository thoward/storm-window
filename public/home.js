// Between trips: what the sky is doing where you are, and what's about to change.
const HOUR = 3600, wet = w => w && (w.rain > 0.1 || w.snow > 0.05);
/** `at(t)` gives the weather at a time, or null. Returns what to say about now and the next half day, or null without a forecast. */
export function skyNow(at, t, hours = 12) {
  const w = at(t); if (!w) return null; const next = []; for (let h = 1; h <= hours; h++) { const x = at(t + h * HOUR); if (x) next.push({ t: t + h * HOUR, w: x }); }
  const temps = [w, ...next.map(x => x.w)].map(x => x.temp).filter(Number.isFinite), turn = next.find(x => wet(x.w) !== wet(w)), kind = x => x.snow > 0.05 ? 'Snow' : 'Rain';
  return { w, low: Math.min(...temps), high: Math.max(...temps), change: turn ? { t: turn.t, text: wet(w) ? 'Dry' : kind(turn.w) } : null, steady: turn || !next.length ? '' : wet(w) ? `${kind(w)} on and off for the next ${next.length} hours` : `Dry for the next ${next.length} hours` };
}
