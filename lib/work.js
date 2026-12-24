// Road work and incidents: which lanes are closed, in words short enough to say out loud.
const NUM = { one: 1, two: 2, three: 3, four: 4, a: 1, single: 1 }, WORD = ['', 'one', 'two', 'three', 'four'];
const count = x => NUM[String(x).toLowerCase()] ?? (+x || 1), side = (n, s) => `${n > 1 ? `${WORD[n] ?? n} ${s} lanes` : `${s} lane`} closed`;
const MAYBE = /intermittent|possible|as needed|may be|night|nightly|daytime|day work|\bfrom \d{1,2}(:\d\d)? ?[ap]\.?m/i;
/**
 * {note, keep, maybe, stop}: what's closed, the side to move to ('left' or 'right'), whether it's only some of the time,
 * and whether to expect a stop. `lanes` is a WZDx lane list, numbered from the left in the direction of travel.
 */
export function laneNote(text = '', lanes = [], impact = '') {
  const t = String(text).replace(/\s+/g, ' '), maybe = MAYBE.test(t), out = (note, more) => ({ note, keep: null, maybe, stop: false, ...more });
  const closed = (n, s) => out(side(n, s), { keep: s === 'left' ? 'right' : 'left' });
  if (impact === 'all-lanes-closed') return out('');
  if (/alternating-one-way/.test(impact) || /lanes? alternating|alternating (one.way|direction|traffic)|one.way (alternating )?traffic|flagg(er|ing)|pilot car/i.test(t)) return out('one lane, taking turns', { stop: true });
  const drive = (lanes ?? []).filter(l => l.type === 'general').sort((a, b) => a.order - b.order), shut = drive.map(l => l.status === 'closed'), n = shut.filter(Boolean).length;
  if (n && n < shut.length) {
    if (shut.slice(0, n).every(Boolean)) return closed(n, 'left');
    if (shut.slice(-n).every(Boolean)) return closed(n, 'right');
    return out(n === 1 && shut.length === 3 ? 'center lane closed' : `${WORD[n] ?? n} lane${n > 1 ? 's' : ''} closed`);
  }
  // "Right Lane (of 3 Lanes) Blocked", "2 Left Lanes Closed", "The right lane is closed"
  const said = [...t.matchAll(/(?:\b(\d|one|two|three|four) )?\b(left|right|center|middle) lanes?(?: \(of \d+ lanes?\))? (?:(?:is|are|will be) )?(?:closed|blocked|closure|intermittent)/gi)];
  const sides = new Set(said.map(m => m[2].toLowerCase()));
  if (sides.size === 1) { const s = said[0][2].toLowerCase(); return s === 'left' || s === 'right' ? closed(count(said[0][1] ?? 1), s) : out('center lane closed'); }
  if (sides.size > 1) return out([...sides].join(' and ') + ' lanes closed');
  const open = t.match(/\b(one|two|three|single|\d) lanes? (?:will be |is |are |remains? )?open\b/i) ?? t.match(/(?:reduced|down) to (one|two|three|a single|\d) lanes?/i);
  if (open) { const k = count(open[1].replace(/^a /i, '')); return k === 1 ? out('down to one lane') : out(`${WORD[k] ?? k} lanes open`); }
  if (/\blanes? (?:is |are )?(?:closed|blocked)|\blane\b[^.]{0,30}\bclosures?\b|\blane affected|\blane shift/i.test(t) && !/no lanes blocked/i.test(t)) return /lane shift/i.test(t) && !/clos/i.test(t) ? out('lanes shift') : out(/\b(a|single|one|1) lane\b/i.test(t) || /lane affected/i.test(t) ? 'a lane closed' : 'lane closures', /\b(a|single|one|1) lane\b|lane affected/i.test(t) ? {} : { maybe: true });
  const edge = t.match(/\b(left|right) shoulder (?:is )?(?:closed|blocked)/i); if (edge) return out(`${edge[1].toLowerCase()} shoulder closed`);
  if (n === 0 && drive.length && impact === 'some-lanes-closed') { const s = lanes.findIndex(l => l.type === 'shoulder' && l.status === 'closed'); if (s >= 0) return out('shoulder closed'); }
  return impact === 'some-lanes-closed' ? out('a lane closed') : out('');
}

export const EVENTS = { UT: 'https://www.udottraffic.utah.gov/api/v2/get/event', ID: 'https://511.idaho.gov/api/v2/get/event' };
const DIR = { N: 'northbound', S: 'southbound', E: 'eastbound', W: 'westbound' }, ROAD = /^(?:([NSEW])B )?((?:I|US|SR|SH|UT|ID)[- ]?\d+)\b/i;
/** Utah's and Idaho's event lists, in the same shape as the WZDx road work. `work: false` leaves out road work that another feed already has. */
export function parseEvents(state, rows, now, { work = true } = {}) {
  if (!Array.isArray(rows)) throw new Error('Not a list of events');
  const out = [];
  for (const r of rows) {
    const incident = r.EventType === 'accidentsAndIncidents'; if (!incident && (r.EventType !== 'roadwork' || !work)) continue;
    // Utah's own road name can be blank or honorary, and its direction can disagree with the place, which is right.
    const place = String(r.Location ?? '').trim(), at = place.match(ROAD), own = String(r.RoadwayName ?? '').trim().match(ROAD), road = at?.[2] ?? own?.[2];
    const from = +r.StartDate || 0, to = +r.PlannedEndDate || null, p = [+r.Longitude, +r.Latitude], q = [+r.LongitudeSecondary, +r.LatitudeSecondary];
    if (!road || !p[0] || !p[1] || (to && to < now) || from > now + 4 * 86400) continue;
    const text = String(r.Description ?? '').replace(/\s*(Project |PI )?contact( info)?\s*:[\s\S]*$/i, '').replace(/https?:\S+|\S+@\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const closed = r.IsFullClosure === true, dir = DIR[(at?.[1] ?? String(r.DirectionOfTravel ?? '').match(/^([NSEW])(B|orth|outh|ast|est)$/)?.[1] ?? '').toUpperCase()];
    out.push({ state, roads: [road.toUpperCase().replace(' ', '-')], dir, text, closed, lanes: null, from, to, pts: q[0] && q[1] ? [p, q] : [p], kind: incident ? (/crash|accident|collision/i.test(text) ? 'crash' : 'incident') : 'work', ...laneNote(`${text} ${/no data/i.test(r.LanesAffected ?? '') ? '' : r.LanesAffected ?? ''}`, [], closed ? 'all-lanes-closed' : '') });
  }
  return out;
}
