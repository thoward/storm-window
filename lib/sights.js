// Interesting places near the road: OpenStreetMap for what and where, Wikidata and Wikipedia for what's notable.
// Atlas Obscura doesn't allow automated reading, but Wikidata records which places it covers, so that counts as a vote and gives a link.
export const CELL = 0.5; // degrees; each square is looked up once and kept
export const cellOf = (lon, lat) => `${Math.floor(lon / CELL)},${Math.floor(lat / CELL)}`;
export const boxOf = key => { const [x, y] = key.split(',').map(Number); return { w: x * CELL, s: y * CELL, e: (x + 1) * CELL, n: (y + 1) * CELL }; };
export function osmQuery({ w, s, e, n }) {
  return `[out:json][timeout:40][bbox:${s},${w},${n},${e}];(nwr[tourism~"^(attraction|museum|theme_park|zoo|aquarium)$"][name];nwr[tourism=viewpoint];nwr[tourism=artwork][name];`
    + 'nwr[historic~"^(castle|fort|monument|memorial|ruins|archaeological_site|ship|aircraft|locomotive|battlefield|wreck|ghost_town|pillory|rock_art|tower|lighthouse|bridge|building|yes)$"][name][~"^(wikidata|wikipedia)$"~"."];'
    + 'nwr[natural~"^(arch|cave_entrance|hot_spring|geyser|rock|stone)$"][name];nwr[waterway=waterfall][name];nwr["abandoned:place"][name];nwr[historic=mine][name];nwr[name~"wild horse|scenic (loop|drive)|driving tour|auto tour",i][~"^(tourism|leisure|highway|type|information)$"~"."];);out center tags 1500;';
}
export function wikidataQuery({ w, s, e, n }) {
  return `SELECT ?i ?iLabel ?c ?iDescription ?ao ?ghost ?kind ?links ?page WHERE { SERVICE wikibase:box { ?i wdt:P625 ?c. bd:serviceParam wikibase:cornerWest "Point(${w} ${s})"^^geo:wktLiteral; wikibase:cornerEast "Point(${e} ${n})"^^geo:wktLiteral. } { ?i wdt:P7772 ?ao } UNION { ?i wdt:P31 wd:Q74047. BIND(1 AS ?ghost) } UNION { VALUES ?kind { wd:Q33506 wd:Q4989906 wd:Q34038 wd:Q177380 wd:Q35509 wd:Q570116 } ?i wdt:P31 ?kind } ?i wikibase:sitelinks ?links. OPTIONAL { ?art schema:about ?i; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?page } FILTER NOT EXISTS { ?i wdt:P576 ?gone } SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } } LIMIT 300`;
}
const ODD = /world'?s (largest|biggest|tallest|smallest)|\bgiant\b|\blargest\b|dinosaur|ghost town|petroglyph|pictograph|\bufo\b|crater|natural bridge/i;
const DRIVE = /scenic (loop|drive)|(driving|auto) tour|wild horse/i;
const TYPES = [
  ['drive', t => DRIVE.test(t.name ?? '') && t.tourism !== 'information', 2.4, 90, 'Scenic drive'],
  ['viewpoint', t => t.tourism === 'viewpoint', 2.2, 15, 'Viewpoint'],
  ['nature', t => /^(arch|cave_entrance|hot_spring|geyser|rock|stone)$/.test(t.natural ?? '') || t.waterway === 'waterfall', 2.6, 30, 'Natural feature'],
  ['museum', t => /^(museum|zoo|aquarium|theme_park)$/.test(t.tourism ?? ''), 1.8, 60, 'Museum'],
  ['ghost', t => t['abandoned:place'] || t.historic === 'ghost_town', 2.4, 25, 'Ghost town'],
  ['art', t => t.tourism === 'artwork', 0.6, 10, 'Statue or art'],
  ['mine', t => t.historic === 'mine', 0.6, 15, 'Old mine'],
  ['history', t => /^(monument|fort|ruins|castle|battlefield|wreck|ship|lighthouse|rock_art|pillory)$/.test(t.historic ?? '') || t.historic && /\bmonument\b/i.test(t.name ?? ''), 2.4, 20, 'Historic site'],
  ['building', t => !!t.historic, 0.7, 15, 'Historic building'],
  ['sight', () => true, 2, 25, 'Attraction'],
];
export const kindOf = tags => { const [type, , base, min, label] = TYPES.find(x => x[1](tags)); return { type, base, min, label: tags.tourism === 'zoo' ? 'Zoo' : tags.tourism === 'aquarium' ? 'Aquarium' : tags.tourism === 'theme_park' ? 'Theme park' : tags.waterway ? 'Waterfall' : label }; };
/** How much a place deserves a mention. About 5 and up is worth speaking up for; under 2 isn't worth listing. */
export function score(p) {
  let s = p.base + (p.ao ? 4 : 0) + Math.min(3, Math.log2(1 + (p.links ?? 0)) * 0.9) + (p.type !== 'ghost' && ODD.test(`${p.name} ${p.text ?? ''}`) ? 1.8 : 0);
  if (/\b(demolished|destroyed|burned down|no longer (exists|standing|open)|permanently closed|collapsed)\b/i.test(p.text ?? '')) s -= 3;
  else if (/^.{0,80}\bwas an? /i.test(p.text ?? '')) s -= 1.5;
  return Math.round(s * 10) / 10;
}
const words = s => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter(w => w.length > 3));
const alike = (a, b) => { const x = words(a), y = words(b); return [...x].some(w => y.has(w)); };
/** Rough minutes to enjoy a place once you're there. Nobody publishes this, so it goes by what kind of place it is. */
export function visitTime(p) {
  const s = `${p.name} ${(p.text ?? '').slice(0, 250)}`;
  if (p.type === 'drive') return 90;
  if (/^(Zoo|Theme park)$/.test(p.label)) return 150;
  if (/\b(prison|penitentiary)\b/i.test(s) && !/\b(demolished|former site)\b/i.test(s)) return 75;
  if (/\b(dinosaur|water|animal|wildlife) park\b/i.test(p.name)) return 75;
  if (/\bcave(rn)?s?\b/i.test(p.name) || p.label === 'Aquarium') return 75;
  if (/\bhot springs?\b/i.test(p.name)) return 45;
  if (/\b(national (monument|historic site|park)|state (park|historic site)|fort)\b/i.test(p.name)) return 60;
  if (p.type !== 'museum' && /\bmuseum\b/i.test(p.name)) return 60;
  return p.min;
}
const WD = Object.fromEntries([['Q33506', 'museum', 'Museum', 1.8, 60], ['Q4989906', 'history', 'Monument', 2.2, 15], ['Q34038', 'nature', 'Waterfall', 2.6, 30], ['Q177380', 'nature', 'Hot spring', 2.6, 45], ['Q35509', 'nature', 'Cave', 2.4, 60], ['Q570116', 'sight', 'Attraction', 2, 25]].map(([q, type, label, base, min]) => [q, { type, label, base, min }]));
/** Turn both answers into one list without doubles. */
export function merge(osm, wd, far) {
  const out = [];
  for (const e of osm) {
    const t = e.tags ?? {}, lon = e.lon ?? e.center?.lon, lat = e.lat ?? e.center?.lat; if (lon == null || /^(private|no)$/.test(t.access ?? '') || t.disused === 'yes' || t.demolished) continue;
    if (/\b(cemetery|elementary|high school|parking)\b/i.test(t.name ?? '')) continue;
    const k = kindOf(t);
    // Things like "F-86L Sabre" carry the aircraft model's Wikidata entry, which says nothing about this one.
    const wdId = k.type === 'art' || /aircraft|locomotive/.test(t.historic ?? '') ? null : /^Q\d+$/.test(t.wikidata ?? '') ? t.wikidata : null;
    const p = { id: `s${e.type[0]}${e.id}`, osm: e.type[0].toUpperCase() + e.id, wd: wdId, name: t.name ?? 'Viewpoint', plain: !t.name || undefined, type: k.type, label: k.label, base: k.base, min: k.min, lon: +lon.toFixed(5), lat: +lat.toFixed(5), hours: t.opening_hours?.slice(0, 300), fee: t.fee === 'yes' || undefined, text: t.description?.slice(0, 300), site: /^https?:\/\//.test(t.website ?? '') ? t.website : undefined };
    if (!out.some(o => (p.wd && o.wd === p.wd) || (o.name === p.name && far([o.lon, o.lat], [p.lon, p.lat]) < (p.plain ? 300 : 1500)))) out.push(p);
  }
  for (const b of wd) {
    const m = b.c?.value.match(/Point\(([-\d.]+) ([-\d.]+)\)/), q = b.i.value.split('/').pop(), name = b.iLabel?.value; if (!m || !name || /^Q\d+$/.test(name)) continue;
    const at = [+m[1], +m[2]], had = out.find(o => o.wd === q) ?? out.find(o => far([o.lon, o.lat], at) < (o.name === name ? 3000 : 400) && alike(o.name, name));
    const about = { links: +(b.links?.value ?? 0), wiki: b.page?.value, text: b.iDescription?.value, known: true };
    if (had) { had.ao ??= b.ao?.value; had.wd = q; Object.assign(had, about, { text: had.text ?? about.text }); if (b.ghost) Object.assign(had, { type: 'ghost', label: 'Ghost town', base: 2.4 }); else if (b.ao && /^(building|art|mine)$/.test(had.type)) Object.assign(had, { type: 'sight', label: 'Curiosity', base: 1.5 }); } else out.push({ id: `s${q}`, wd: q, name, ...(b.ghost ? { type: 'ghost', label: 'Ghost town', base: 2.4, min: 25 } : WD[b.kind?.value.split('/').pop()] ?? { type: 'sight', label: 'Curiosity', base: 1.5, min: 20 }), lon: +at[0].toFixed(5), lat: +at[1].toFixed(5), ao: b.ao?.value, ...about });
  }
  return out;
}
