// Favorite places: what they're good for, and when one is worth mentioning.
import { haversine } from './plan.js';
/** icon, name, usual minutes there. One place can have several uses: gas and sleep, say. */
export const USES = {
  food: ['🍔', 'Food', 45], gas: ['⛽', 'Gas', 20], camp: ['🌙', 'Car camping', 480], lot: ['😴', 'Overnight parking', 480],
  lodge: ['🏨', 'Hotel or campground', 600], dog: ['🐕', 'Dog run or walk', 15], fun: ['🎡', 'Something to do', 45],
};
const INFO = ['address', 'phone', 'website', 'hours', 'dogs', 'fee'];
const text = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/** Only what we know, in the shape we keep. null when there's no usable position. */
export function cleanPlace(b) {
  const lon = +b?.lon, lat = +b?.lat; if (b?.lon == null || b?.lat == null || !(Math.abs(lon) <= 180 && Math.abs(lat) <= 90) || !/^[a-z0-9]{6,20}$/.test(b.id ?? '')) return null;
  return {
    id: b.id, src: text(b.src, 60) || null, osms: (Array.isArray(b.osms) ? b.osms : []).filter(x => /^[NWR]\d+$/.test(x)).slice(0, 5), kind: ['truck', 'rest', 'gas', 'food'].includes(b.kind) ? b.kind : 'place', major: !!b.major,
    name: text(b.name, 80) || 'Saved spot', town: text(b.town, 60), lon: +lon.toFixed(6), lat: +lat.toFixed(6), 
    // What it's good for, what it's bad for, and overall: 1 liked, -1 disliked, 0 neither.
    uses: Object.keys(USES).filter(k => b.uses?.includes?.(k)), bad: Object.keys(USES).filter(k => b.bad?.includes?.(k) && !b.uses?.includes?.(k)), like: b.like === -1 || b.like === 0 ? b.like : 1, info: b.info ? Object.fromEntries(INFO.map(k => [k, text(b.info[k], 200)]).filter(x => x[1])) : null,
    note: text(b.note, 300), tell: b.tell !== false, added: +b.added || Math.floor(Date.now() / 1000),
  };
}
/** Is this the same place? Ids change when map data does, so the same name close by counts too. */
export const samePlace = (f, p) => (!!p.id && (f.src === p.id || f.id === p.fid)) || (f.name === p.name && haversine([f.lon, f.lat], [p.lon, p.lat]) < 250);
export const favOf = (list, p) => list.find(f => samePlace(f, p)) ?? null;
/** Other places you like within a short walk, closest first. */
export const nextDoor = (list, p) => list.map(f => [f, haversine([f.lon, f.lat], [p.lon, p.lat])]).filter(([f, m]) => m < 500 && f.like > 0 && !samePlace(f, p)).sort((a, b) => a[1] - b[1]).map(x => x[0]);
/** Liked places first, and higher the more they're good for, counting what's a short walk away: one stop that does it all beats two. Disliked ones go last. */
export const rank = (list, p) => { const f = favOf(list, p); return f?.like < 0 ? -1 : (f?.like > 0 ? 1 : 0) + new Set([...f?.uses ?? [], ...nextDoor(list, p).flatMap(x => x.uses)]).size; };
/** What to say when you park by a place with a bad side, or null. */
export const caution = f => f.bad.length || f.like < 0 ? `Careful at ${f.name}: ${f.bad.length ? `you marked it bad for ${f.bad.map(u => USES[u][1].toLowerCase()).join(' and ')}` : 'you marked it as one you don\'t like'}.${f.note ? ` ${f.note.replace(/[.!?]*$/, '')}.` : ''}` : null;
/** Leave this place out when suggesting a stop for `use`? */
export const dodge = (list, p, use) => { const f = list.length && favOf(list, p); return !!f && (f.like < 0 || f.bad.includes(use)); };
/** A business, from OpenStreetMap's own record of it. */
export function business(x) {
  const t = x?.extratags ?? {}, a = x?.address ?? {}, dog = t.dog ?? t.pets ?? t.pets_allowed;
  return { name: text(x?.name || x?.display_name?.split(',')[0], 80), town: (t => t ? [t, a['ISO3166-2-lvl4']?.split('-')[1]].filter(Boolean).join(', ') : '')(a.city ?? a.town ?? a.village ?? a.hamlet),
    info: { address: [a.house_number, a.road].filter(Boolean).join(' '), phone: text(t.phone ?? t['contact:phone'], 40), website: /^https?:\/\//.test(t.website ?? t['contact:website'] ?? '') ? text(t.website ?? t['contact:website'], 200) : '', hours: text(t.opening_hours, 200), dogs: dog ? ({ yes: 'Dogs allowed', no: 'No dogs', leashed: 'Dogs on a leash' })[dog] ?? `Dogs: ${text(dog, 60)}` : '', fee: t.fee === 'yes' ? 'Charges a fee' : '' } };
}
/** The uses that suit this hour: nowhere to sleep at noon, no dog runs in the dark. A place with no uses chosen counts by day. */
export function suitsNow(uses, { hour, dark }) {
  const ok = { food: hour >= 6 && hour < 21, gas: true, camp: hour >= 18 || hour < 4, lot: hour >= 18 || hour < 4, lodge: hour >= 16 || hour < 2, dog: !dark, fun: !dark };
  return uses.length ? uses.filter(u => ok[u]) : dark ? [] : ['any'];
}
export const usualMinutes = uses => uses.length ? USES[uses[0]][2] : 20;
