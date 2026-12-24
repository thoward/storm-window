// Stories told near the places they're about. The words live in stories.json; this decides which one, and when.
import { MI, project } from '../lib/plan.js';
/** Stories on this route in driving order. `d` is where the place is, `start` is where to begin telling it. */
export function onRoute(route, list) {
  return list.map(s => { const { d, off } = project(route, s.at); return { s, d, off, start: Math.max(0, d - (s.lead ?? 4) * MI) }; }).filter(x => x.off < (x.s.near ?? 5) * MI).sort((a, b) => a.start - b.start);
}
export const words = s => s.text.join(' ').split(/\s+/).length;
/** Seconds it takes to tell, at an ordinary speaking pace. */
export const length = s => Math.round(words(s) / 2.6);
/** The story to begin now, or null. */
export const pick = (found, d, told) => found.find(x => !told.has(x.s.id) && d >= x.start && d < x.d + 2 * MI) ?? null;
