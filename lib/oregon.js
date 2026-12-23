// Reads Oregon's official road and weather reports (TripCheck API, free key). Written to their published schema, RWReports.xsd.
import { level } from './roads511.js';
const unesc = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const all = (x, tag) => [...x.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => m[1]);
const one = (x, tag) => unesc(all(x, tag)[0] ?? '');
/** What each code in the reports means, from their metadata feed. */
export function parseMeta(xml) {
  const list = (box, item, id, desc) => Object.fromEntries(all(all(xml, box)[0] ?? '', item).map(c => [one(c, id), one(c, desc)]));
  return { weather: list('weather-condition-list', 'condition', 'weather-id', 'weather-desc'), road: list('road-condition-list', 'condition', 'road-cond-id', 'road-cond-desc'), drive: list('driving-restriction-list', 'restriction', 'restriction-id', 'restriction-desc') };
}
/** Seconds since 1970. A time with no zone is Oregon's own clock. */
export function oregonTime(t) {
  if (!t) return null;
  if (/(Z|[+-]\d\d:?\d\d)$/.test(t)) return Date.parse(t) / 1000 || null;
  const u = Date.parse(`${t}Z`); if (!u) return null;
  const off = at => Date.parse(`${new Date(at).toLocaleString('sv', { timeZone: 'America/Los_Angeles' }).replace(' ', 'T')}Z`) - Math.floor(at / 1000) * 1000;
  return Math.floor((u - off(u - off(u))) / 1000);
}
const nothing = /^<?(none|unknown|n\/?a|no (current )?(report|restrictions?|data).*|not reported)>?$/i;
/** The same shape parse511 gives. Reports carry only their two ends, so `line` is those two points. */
export function parseOregon(xml, meta, nums = null) {
  if (!/<road-weather-reports[\s>/]/.test(xml)) throw new Error('Not an Oregon road report');
  const out = [];
  for (const r of all(xml, 'road-weather-report')) {
    const id = one(r, 'route-id'), num = id.match(/\d+/)?.[0]; if (!num || (nums && !nums.has(num))) continue;
    const p = ['start', 'end'].map(k => [one(r, `${k}-long`), one(r, `${k}-lat`)]); if (p.flat().some(v => v === '' || !Number.isFinite(+v) || +v === 0)) continue;
    const say = (table, code) => { const c = one(r, code), t = table[c] ?? (c && c !== '0' ? `Code ${c}` : ''); return nothing.test(t) ? '' : /^bare pavement$/i.test(t) ? 'Dry' : t; };
    const road = say(meta.road, 'road-cond-id'), weather = say(meta.weather, 'weather-id'), dr = all(r, 'driving-restriction')[0] ?? '', code = one(dr, 'restriction-id');
    const rough = /snow|ice|icy|freez|sleet|fog|blow|wind|vis|blizzard|storm|hail/i.test(weather) ? weather : '', note = one(r, 'comments');
    const rule = code && code !== '0' ? meta.drive[code] || `Chain or traction rule ${code}` : '', from = +one(dr, 'restriction-start-milepost'), to = +one(dr, 'restriction-end-milepost');
    out.push({
      state: 'OR', road: id.replace(/^(I|US|OR|ORE)[- ]?(\d)/i, '$1-$2'), num, dir: `${one(r, 'direction')} ${one(r, 'location-name')}`.match(/\b([NSEW])B\b/)?.[1] ?? '',
      text: road ? `${road}${rough ? ` with ${/^snow$/i.test(rough) ? 'snowfall' : rough.toLowerCase()}` : ''}` : 'No current report',
      level: Math.max(level(road, road ? rough : ''), /\bclosed\b/i.test(rule) ? 4 : 0), advisory: nothing.test(note) ? '' : note.slice(0, 300),
      restriction: rule && `${rule}${to > from ? ` (mile markers ${from} to ${to})` : ''}`, at: oregonTime(one(r, 'entry-time')), line: [p.map(([x, y]) => [+x, +y])],
    });
  }
  return out;
}
