// The finish line: what a whole trip adds up to, once its last day is done.
import { fillGaps, summary } from '../lib/fuel.js';

const MI = 1609.344, HOUR = 3600;
/** Is the trip over? Every day driven, and the last one has an arrival time. */
export const finished = v => !!v?.days?.length && v.days.every(d => d.state === 'done') && !!v.days.at(-1).end;
/** Totals for a finished trip. `dayOf(t)` names the calendar day of a time. Anything unknown is left null, never guessed. */
export function recap({ name, days, fills = [], stamps = [], tank, dayOf = t => new Date(t * 1000).toDateString() }) {
  const a = days[0].start, b = days.at(-1).end, during = l => l.filter(x => (!a || x.t >= a - 6 * HOUR) && x.t <= b + 6 * HOUR), timed = days.every(d => d.start && d.end), gas = summary(fillGaps(during(fills), { tank }));
  let n = null; if (a && b) { const seen = new Set(); for (let t = a; t < b; t += 6 * HOUR) seen.add(dayOf(t)); seen.add(dayOf(b)); n = seen.size; }
  return { id: days.at(-1).id, name: name || `${days[0].from} to ${days.at(-1).to}`, miles: Math.round(days.reduce((s, d) => s + d.dist, 0) / MI), days: n, road: timed ? Math.round(days.reduce((s, d) => s + d.end - d.start, 0) / HOUR) : null,
    longest: days.length > 1 ? Math.round(Math.max(...days.map(d => d.dist)) / MI) : null, legs: days.map(d => ({ from: d.from, to: d.to, miles: Math.round(d.dist / MI) })),
    mpg: gas?.mpg ?? null, spent: gas?.spent || null, about: !!gas && (gas.est.spent || gas.unknown > 0), states: during(stamps).filter(s => s.k === 'state').sort((x, y) => x.t - y.t).map(({ n, s, icon }) => ({ n, s, icon })) };
}
const some = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** What the voice says about it. */
export const words = r => `You made it! ${r.miles.toLocaleString('en-US')} miles${r.days ? ` in ${some(r.days, 'day')}` : ''}${r.states.length > 1 ? `, through ${some(r.states.length, 'state')}` : ''}. Nicely done.`;
