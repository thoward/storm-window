// Reads the official Utah and Idaho road condition feeds. Both run the same software; each needs a free developer key.
import { decode } from './geo.js';
export const FEEDS = {
  UT: 'https://www.udottraffic.utah.gov/api/v3/get/roadconditions',
  ID: 'https://511.idaho.gov/api/v3/get/winterroads',
};
const words = v => (Array.isArray(v) ? v : [v]).filter(x => x != null).map(x => String(x).trim()).filter(x => x && !/^(none|unknown|n\/a|null|no restrictions?|no (current )?report|fair|(partly |mostly )?(clear|cloudy|sunny)|overcast|good)$/i.test(x)).join(', ');
/** 0 no report, 1 fine, 2 watch out, 3 bad, 4 closed: the same scale as Wyoming's. */
export function level(road, weather = '') {
  if (/\bclosed\b|impassable/i.test(road)) return 4;
  if (/(snow|ice|slush)[ -]*(covered|packed)|(covered|packed)\b.*\b(snow|ice)|black ice|drift|difficult|hazard|not advised|no unnecessary|^icy$/i.test(road) && !/partly|partially|patch|spots/i.test(road) || /white ?out|zero vis|blizzard/i.test(`${road} ${weather}`)) return 3;
  if (/\bic[ey]|slick|snow|slush|frost|standing water|flood/i.test(road) || /snow|ice|icy|freez|sleet|fog|blowing|wind|low vis|reduced vis/i.test(weather)) return 2;
  return road ? 1 : 0;
}
/** [{state, road, num, dir, text, level, advisory, restriction, at, line}] for the road numbers asked for. */
export function parse511(state, rows, nums = null) {
  if (!Array.isArray(rows)) throw new Error('Not a list of road conditions');
  const out = [];
  for (const r of rows) {
    const name = String(r.RoadwayName ?? ''), place = r.LocationDescription ?? name, num = name.match(/\b(?:I|US|SR|UT|ID|SH)[- ]?(\d+)/i)?.[1];
    if (!num || (nums && !nums.has(num))) continue;
    const line = [r.EncodedPolyline].flat().filter(Boolean).map(s => decode(s, 1e5)).filter(l => l.length > 1); if (!line.length) continue;
    const road = words(r.RoadCondition ?? r['Overall Status']), weather = words(r.WeatherCondition ?? r['Weather Conditions']), special = words(r['Special Conditions']);
    out.push({
      state, road: name.match(/\b(?:I|US|SR|UT|ID|SH)[- ]?\d+/i)[0].replace(' ', '-'), num, dir: `${place} ${name}`.match(/\(?\b([NSEW])B\b\)?/)?.[1] ?? '',
      text: road ? `${road}${weather ? ` with ${/^snow$/i.test(weather) ? 'snowfall' : weather.toLowerCase()}` : ''}` : 'No current report',
      level: Math.max(level(road, road ? weather : ''), road && special ? level('', special) : 0), advisory: special, restriction: words(r.Restriction), at: +r.LastUpdated || null, line,
    });
  }
  return out;
}
