// Reads the Wyoming DOT's I-80 road report page (wyoroad.info) into plain data.
const LEVEL = [[/^closed/, 4], [/^high/, 3], [/^(mod|extended)/, 2], [/^low/, 1]];
const text = h => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#x2F;/g, '/').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
// Places the report names without a milepost.
const TOWNS = [[/utah state line/i, 0], [/point of rocks/i, 130], [/wamsutter/i, 173], [/rawlins/i, 211], [/arlington/i, 272], [/laramie/i, 313], [/pine bluffs/i, 401], [/nebraska state line/i, 402.8], [/evanston/i, 5]];
export function milepost(name) {
  const m = name.match(/\b(?:exit|mm|milepost)\s*(\d+(?:\.\d+)?)/i); if (m) return +m[1];
  return TOWNS.find(([re]) => re.test(name))?.[1] ?? null;
}
/** "Dec 22, 2026, 08:55 PM" on a Wyoming clock, as unix time. */
export function mountainTime(s) {
  const wall = Date.parse(`${s.replace(/,\s*(\d+:\d+)/, ' $1')} UTC`) / 1000; if (!wall) return null;
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', timeZoneName: 'shortOffset' }).formatToParts(new Date((wall + 7 * 3600) * 1000)).find(p => p.type === 'timeZoneName').value.match(/-(\d+)/);
  return wall + (hour ? +hour[1] : 7) * 3600;
}
/** [{from, to (mileposts), dir, text, level 0-4, advisory, restriction, at}] */
export function parseReport(html) {
  const out = [];
  for (const [row] of html.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const cells = [...row.matchAll(/<td[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/td>/g)].map(m => [m[1], text(m[2])]), i = cells.findIndex(c => c[0] === 'closurelocation'); if (i < 0) continue;
    const rest = cells.slice(i + 1), k = rest.findIndex(c => c[0] === 'rpttime'), said = rest.slice(0, k < 0 ? rest.length : k); if (!said.length) continue;
    const place = cells[i][1], ends = place.match(/between (.+?) and (.+)$/i); if (!ends) continue;
    // "Exit 111, Airport and Baxter Roads and Point of Rocks" has an "and" of its own, so split at the last one that makes sense.
    let a = milepost(ends[1]), b = milepost(ends[2]);
    for (const m of place.matchAll(/ and /gi)) { const x = milepost(place.slice(0, m.index)), y = milepost(place.slice(m.index + 5)); if (x !== null && y !== null && x !== y) { a = x; b = y; } }
    if (a === null || b === null) continue;
    const none = t => !t || /^none$/i.test(t);
    out.push({ from: Math.min(a, b), to: Math.max(a, b), dir: /^eastbound/i.test(place) ? 'E' : /^westbound/i.test(place) ? 'W' : '', text: said[0][1], advisory: none(said[1]?.[1]) ? '' : said[1][1], restriction: none(said[2]?.[1]) ? '' : said[2][1],
      level: Math.max(...said.map(([c]) => LEVEL.find(([re]) => re.test(c))?.[1] ?? 0)), at: k < 0 ? null : mountainTime(rest[k][1]) });
  }
  return out;
}
