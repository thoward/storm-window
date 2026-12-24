// Adds the truck stop chains' own locations to what the map shows, without listing a place twice.
import { haversine } from './plan.js';
const brand = n => /^(pilot|flying j|one9)/i.test(n) ? 'pilot' : /^(ta\b|travelcenters|petro\b)/i.test(n) ? 'ta' : n.toLowerCase().replace(/[^a-z]/g, '').slice(0, 5);
/** The chain places the map list doesn't already have: nothing of the same brand within a mile, and no truck stop on the same spot. */
export const missingFrom = (seen, chains) => chains.filter(c => !seen.some(s => s.kind === 'truck' && Math.abs(s.lat - c.lat) < 0.02 && (d => d < 150 || d < 1600 && brand(s.name) === brand(c.name))(haversine([s.lon, s.lat], [c.lon, c.lat]))));
