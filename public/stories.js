// Stories told near the places they're about. The words live in stories.json; this decides which one, and when.
import { MI, project } from '../lib/plan.js';
/** Stories on this route in driving order. `d` is where the place is, `start` is where to begin telling it. */
export function onRoute(route, list) {
  return list.map(s => { const { d, off } = project(route, s.at); return { s, d, off, start: Math.max(0, d - (s.lead ?? 4) * MI) }; }).filter(x => x.off < (x.s.near ?? 5) * MI).sort((a, b) => a.start - b.start);
}
/** Stretches of road that want all of your attention. */
export const quietOn = (route, zones) => zones.map(z => { const a = project(route, z.from), b = project(route, z.to); return { a: Math.min(a.d, b.d), b: Math.max(a.d, b.d), ok: a.off < 3 * MI && b.off < 3 * MI }; }).filter(z => z.ok);
export const words = s => s.text.join(' ').split(/\s+/).length;
/** Seconds it takes to tell, at an ordinary speaking pace. */
export const length = s => Math.round(words(s) / 2.6);
/** The story to begin now, or null. A story that couldn't finish before a quiet stretch waits for the list instead. */
export function pick(found, zones, d, told, speed = 30) {
  if (zones.some(z => d >= z.a && d < z.b)) return null;
  const x = found.find(x => !told.has(x.s.id) && d >= x.start && d < x.d + 2 * MI); if (!x) return null;
  const end = d + length(x.s) * speed; return zones.some(z => end > z.a && d < z.a) ? null : x;
}
