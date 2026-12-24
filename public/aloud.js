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
