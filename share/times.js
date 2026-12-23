// Where the trip is at any moment: the math behind the slider on friends' page.
const mix = (a, b, f) => a + (b - a) * f;
/** One entry per day: when it runs, where the car is through it, and what it stops for. */
export function tripDays(line, here, now) {
  const past = (line?.past ?? []).map(([t, lon, lat]) => ({ t, lon, lat })), been = line?.been ?? [], ahead = (line?.path ?? []).filter(p => p.t > now), you = here ? [{ t: now, lon: here.lon, lat: here.lat, icon: here.icon, temp: here.temp, text: here.wx, town: here.town }] : [];
  const halts = l => l.map(s => ({ t0: s.at, t1: s.at + (s.sec ?? 0), name: s.name || s.town, town: s.town, kind: s.night ? 'sleep' : s.kind })).filter(s => s.t0), were = (a, b) => been.filter(s => s.from >= a - 60 && s.from < b).map(s => ({ t0: s.from, t1: s.to, name: s.name || s.town, town: s.town, kind: 'been' }));
  const list = line?.days?.length ? line.days : [{ state: 'now', from: '', to: line?.to ?? '', start: past.find(p => p.t > now - 16 * 3600)?.t ?? now, end: here?.arrive ?? ahead.at(-1)?.t ?? null }];
  return list.map((d, i) => {
    const t0 = d.start, end = d.state === 'now' ? here?.arrive ?? d.end : d.end; if (t0 == null || end == null) return null; const t1 = Math.max(end, t0 + 60), stop = d.state === 'now' ? Math.min(now, t1) : t1;
    let pts = d.state === 'next' ? d.path ?? [] : past.filter(p => p.t >= t0 && p.t <= stop); if (d.state === 'done' && pts.length < 2) pts = been.filter(s => s.from >= t0 - 60 && s.from <= t1).flatMap(s => [{ t: s.from, lon: s.lon, lat: s.lat }, { t: s.to, lon: s.lon, lat: s.lat }]); if (d.state === 'now') pts = [...pts, ...you, ...ahead];
    return { i, state: d.state, from: d.from, to: d.to, t0, t1, pts: [...pts].sort((a, b) => a.t - b.t), stops: d.state === 'next' ? halts(d.stops ?? []) : [...were(t0, stop + 1), ...(d.state === 'now' ? halts(line?.stops ?? []) : [])] };
  }).filter(Boolean);
}
/** Position and weather at time t within a day. */
export function at(day, t) {
  const l = day.pts; if (!l.length) return null; const k = l.findIndex(p => p.t >= t), b = k < 0 ? l.at(-1) : l[k], a = k <= 0 ? b : l[k - 1], f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0, near = f < 0.5 ? a : b;
  return { lon: mix(a.lon, b.lon, f), lat: mix(a.lat, b.lat, f), icon: near.icon, temp: near.temp ?? null, text: near.text, town: near.town, sev: near.sev ?? null, stop: day.stops.find(s => t >= s.t0 && t < s.t1) ?? null };
}
/** A slider over some days, end to end, skipping the nights between them. x runs from 0 to 1. */
export function scale(days) {
  let sum = 0; const parts = days.map(d => { const p = { day: d, x: sum }; sum += d.t1 - d.t0; return p; });
  return { parts: parts.map(p => ({ day: p.day, x0: p.x / sum, x1: (p.x + p.day.t1 - p.day.t0) / sum })),
    when(x) { const s = Math.min(1, Math.max(0, x)) * sum, p = parts.findLast(p => p.x <= s) ?? parts[0]; return { day: p.day, t: Math.min(p.day.t1, p.day.t0 + s - p.x) }; },
    where(t) { const p = parts.findLast(p => p.day.t0 <= t) ?? parts[0]; return Math.min(1, Math.max(0, (p.x + Math.min(p.day.t1, Math.max(p.day.t0, t)) - p.day.t0) / sum)); } };
}
