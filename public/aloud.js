// Turns what's written on a panel into sentences that sound right read aloud.
const UNITS = [[/(\d)\s*°F/g, '$1 degrees'], [/\b1 mi\b/g, '1 mile'], [/(\d)\s*mi\b/g, '$1 miles'], [/\b1 h\b/g, '1 hour'], [/(\d)\s*h\b/g, '$1 hours'], [/\b1 min\b/g, '1 minute'], [/(\d)\s*min\b/g, '$1 minutes'], [/(\d)\s*ft\b/g, '$1 feet'], [/\bmph\b/g, 'miles an hour'], [/(\d)\s*[–-]\s*(?=\d+ (?:miles|degrees|minutes|hours|feet))/g, '$1 to ']];
export function speakable(text) {
  let s = String(text ?? '').replace(/https?:\/\/\S+/g, '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}★☆←→↑↓✕]/gu, ' ').replace(/\s*[·•]\s*/g, ', ');
  for (const [a, b] of UNITS) s = s.replace(a, b);
  return s.replace(/\s+/g, ' ').replace(/ ([,.;:!?])/g, '$1').replace(/^[\s,;:.]+/, '').trim();
}
/** Short pieces, so a turn can interrupt and the reading can pick up close to where it was. Some phones also stop partway through very long ones. */
export function sentences(blocks) {
  const out = [];
  for (const b of blocks) for (const line of String(b ?? '').split('\n')) {
    const s = speakable(line); if (!/[\p{L}\d]/u.test(s)) continue;
    for (let part of (/[.!?:;]$/.test(s) ? s : s + '.').split(/(?<=[a-z0-9)”"]{2}[.!?])\s+(?=["“(]?\p{Lu})/u)) {
      while (part.length > 240) { const cut = Math.max(part.lastIndexOf(', ', 220), part.lastIndexOf('; ', 220)), at = cut > 60 ? cut + 1 : part.lastIndexOf(' ', 220) > 0 ? part.lastIndexOf(' ', 220) : 220; out.push(part.slice(0, at).trim()); part = part.slice(at).trim(); }
      if (part) out.push(part);
    }
  }
  return out;
}
const PLACES = { US: 'American', GB: 'British', AU: 'Australian', IN: 'Indian', IE: 'Irish', ZA: 'South African', NZ: 'New Zealand', CA: 'Canadian', NG: 'Nigerian', KE: 'Kenyan', SG: 'Singaporean', PH: 'Filipino', TZ: 'Tanzanian', HK: 'Hong Kong', SCOTLAND: 'Scottish' };
/** The phone's English voices with names a person can choose from. Ones that need the internet are marked, since they go quiet in a dead zone. */
export function voiceChoices(voices) {
  const seen = new Set(), n = new Map(), out = [];
  for (const v of voices) {
    const lang = String(v.lang ?? '').replace(/_/g, '-'); if (!/^en\b/i.test(lang) || seen.has(v.voiceURI)) continue; seen.add(v.voiceURI);
    const code = lang.split('-').slice(1).find(x => PLACES[x.toUpperCase()])?.toUpperCase(), kind = PLACES[code] ?? (lang.split('-')[1] || 'English');
    // Many phones name a voice only by its language or an internal code, which says nothing useful.
    const own = String(v.name ?? '').replace(/\s*\(.*$/, '').trim(), plain = !own || /^english\b|^en[-_]/i.test(own);
    out.push({ id: v.voiceURI, kind, own: plain ? '' : own, net: v.localService === false, us: code === 'US' });
  }
  out.sort((a, b) => b.us - a.us || a.net - b.net || a.kind.localeCompare(b.kind) || a.own.localeCompare(b.own));
  for (const x of out) if (!x.own) n.set(x.kind, (n.get(x.kind) ?? 0) + 1); const at = new Map();
  return out.map(x => { let label = x.kind; if (x.own) label += `: ${x.own}`; else if (n.get(x.kind) > 1) { at.set(x.kind, (at.get(x.kind) ?? 0) + 1); label += ` ${at.get(x.kind)}`; } return { id: x.id, label: `${label}${x.net ? ' (needs signal)' : ''}` }; });
}
