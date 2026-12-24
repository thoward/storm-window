// Builds lib/states.json (state outlines, for the passport) and public/lands.json: outlines of federal reservations and of cities over 150,000 people, for "you're entering" messages.
// Source: US Census Bureau (public domain). Outlines are simplified to about 200 m.
import { readFile, writeFile } from 'node:fs/promises';
const BASE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/', FIPS = 'AL01AK02AZ04AR05CA06CO08CT09DE10DC11FL12GA13HI15ID16IL17IN18IA19KS20KY21LA22ME23MD24MA25MI26MN27MS28MO29MT30NE31NV32NH33NJ34NM35NY36NC37ND38OH39OK40OR41PA42RI44SC45SD46TN47TX48UT49VT50VA51WA53WV54WI55WY56'.match(/[A-Z]{2}\d\d/g).map(x => [x.slice(0, 2), x.slice(2)]);
const ask = async (layer, p) => { const r = await fetch(BASE + layer + '/query', { method: 'POST', body: new URLSearchParams({ f: 'json', outSR: '4326', geometryPrecision: '4', maxAllowableOffset: '0.002', ...p }), signal: AbortSignal.timeout(40000) }), j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.features; };
const shape = f => (f.geometry?.rings ?? []).filter(r => r.length > 3).map(r => r.flat());
const pool = async (list, n, fn) => { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]); } })); return out; };

const ids = Array.from({ length: 7 }, (_, i) => i * 50), res = (await pool(ids, 4, o => ask('AIANNHA/MapServer/2', { where: '1=1', outFields: 'NAME,BASENAME', orderByFields: 'GEOID', resultOffset: String(o), resultRecordCount: '50' }))).flat();
const plain = s => s.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/^saint /, 'st ').replace(/ (city|town)$/, '').trim();
const big = (await readFile(new URL('../lib/towns.tsv', import.meta.url), 'utf8')).trim().split('\n').map(l => l.split('\t')).filter(t => /^[A-Z]{2}$/.test(t[1]) && FIPS.some(f => f[0] === t[1]) && +t[4] >= 150000)
  // Suburbs stay quiet: skip a city within 25 miles of one at least twice its size.
  .filter((t, _, all) => !all.some(o => +o[4] >= 2 * t[4] && Math.hypot((o[3] - t[3]) * Math.cos(t[2] * Math.PI / 180), o[2] - t[2]) * 69 < 25));
const CAPITALS = 'Montgomery AL,Juneau AK,Phoenix AZ,Little Rock AR,Sacramento CA,Denver CO,Hartford CT,Dover DE,Tallahassee FL,Atlanta GA,Boise ID,Springfield IL,Indianapolis IN,Des Moines IA,Topeka KS,Frankfort KY,Baton Rouge LA,Augusta ME,Annapolis MD,Boston MA,Lansing MI,Saint Paul MN,Jackson MS,Jefferson City MO,Helena MT,Lincoln NE,Carson City NV,Concord NH,Trenton NJ,Santa Fe NM,Albany NY,Raleigh NC,Bismarck ND,Columbus OH,Oklahoma City OK,Salem OR,Harrisburg PA,Providence RI,Columbia SC,Pierre SD,Nashville TN,Austin TX,Salt Lake City UT,Montpelier VT,Richmond VA,Olympia WA,Charleston WV,Madison WI,Cheyenne WY'.split(',').map(x => [x.slice(0, -3), x.slice(-2)]);
// Smaller capitals get a passport stamp but no welcome.
for (const [n, s] of CAPITALS) if (!big.some(t => t[0] === n && t[1] === s)) big.push([n, s, 0, 0, 0]);
const want = Map.groupBy(big, t => t[1]), missing = [], cities = (await pool([...want], 4, async ([st, list]) => {
  // City names differ a little ("Boise" is "Boise City"), so compare them without the endings and take the largest match.
  const rows = await ask('Places_CouSub_ConCity_SubMCD/MapServer/4', { where: `STATE='${FIPS.find(f => f[0] === st)[1]}' AND (${list.map(t => `BASENAME LIKE '${t[0].replace(/^Saint /, 'St. ').split(/[ -]/)[0].replace(/'/g, "''")}%'`).join(' OR ')})`, outFields: 'BASENAME,AREALAND' });
  return list.flatMap(t => { const m = rows.filter(r => plain(r.attributes.BASENAME) === plain(t[0]) || (/balance|-/.test(r.attributes.BASENAME) && r.attributes.BASENAME.startsWith(t[0]))).sort((a, b) => b.attributes.AREALAND - a.attributes.AREALAND)[0]; if (!m) { missing.push(`${t[0]}, ${st}`); return []; } return [{ n: t[0], s: st, k: 'city', ...(+t[4] ? {} : { small: 1 }), ...(CAPITALS.some(c => c[0] === t[0] && c[1] === st) ? { cap: 1 } : {}), r: shape(m) }]; });
})).flat();
const out = [...res.map(f => ({ n: f.attributes.NAME, k: 'res', r: shape(f) })), ...cities].filter(x => x.r.length);
await writeFile(new URL('../public/lands.json', import.meta.url), JSON.stringify(out)); console.log(res.length, 'reservations,', cities.length, 'cities; not matched:', missing.join('; ') || 'none');
const states = (await pool(FIPS, 4, async ([code, id]) => (await ask('State_County/MapServer/0', { where: `GEOID='${id}'`, outFields: 'NAME', maxAllowableOffset: '0.003', geometryPrecision: '3' })).map(f => ({ n: f.attributes.NAME, s: code, k: 'state', r: shape(f) })))).flat();
await writeFile(new URL('../lib/states.json', import.meta.url), JSON.stringify(states)); console.log(states.length, 'states');
