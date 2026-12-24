// Plains and Midwest road reports. Iowa DOT republishes its neighbors' winter road conditions and 511 events as open map layers, no key needed.
import { level } from './roads511.js';
import { laneNote } from './work.js';
const BASE = 'https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/';
/** Winter road conditions: state code, layer and the name the layer files it under. */
export const OPEN = { NE: 'Nebraska DOT', MO: 'Missouri DOT', KS: 'Kansas DOT', SD: 'South Dakota DOT', ND: 'North Dakota DOT', MN: 'Minnesota DOT', WI: 'Wisconsin DOT', IL: 'Illinois DOT', IA: null };
export const openUrl = st => {
  const p = OPEN[st] ? { where: `SOURCE='${OPEN[st]}'`, outFields: 'ROUTE_NAME,DESCRIPTION,HEADLINE,ROAD_CONDITION,REPORT_UPDATED,STATUS' } : { where: '1=1', outFields: 'ROUTE_NAME,NAMEID,HL_PAVEMENT_CONDITION,ROAD_CONDITION,CARS_MSG_UPDATE_DATE' };
  return `${BASE}${OPEN[st] ? 'Midwest_Winter_Road_Conditions_View' : '511_IA_Road_Conditions_View'}/FeatureServer/0/query?${new URLSearchParams({ f: 'json', outSR: '4326', geometryPrecision: '4', maxAllowableOffset: '0.001', resultRecordCount: '2000', ...p })}`;
};
const ROAD = /^(I|US|[A-Z]{2})[- ]?(\d+)\b/i, FINE = /^(seasonal|normal|dry|(mostly )?clear)/i;
/** Same shape as parse511. Reports older than a day don't count as "now". */
export function parseOpen(state, rows, nums, now) {
  if (!Array.isArray(rows)) throw new Error('Not a list of road conditions');
  const out = [];
  for (const { attributes: a, geometry: g } of rows) {
    const m = String(a.ROUTE_NAME ?? '').trim().match(ROAD), line = g?.paths?.filter(l => l.length > 1) ?? []; if (!m || !line.length || (nums && !nums.has(m[2]))) continue;
    const at = Math.round((a.REPORT_UPDATED ?? a.CARS_MSG_UPDATE_DATE ?? 0) / 1000) || null, iowa = a.HL_PAVEMENT_CONDITION;
    // "Partially Covered" on its own leaves out what with; the headline usually says.
    let road = String(iowa ?? a.DESCRIPTION ?? '').trim(); const head = String(a.HEADLINE ?? '').trim(); if (head.length > road.length && !FINE.test(road)) road = head;
    if (!road || (at && now - at > 86400) || /^INACTIVE/.test(a.STATUS ?? '')) road = '';
    const n = +a.ROAD_CONDITION, bad = /completely covered|travel not advised|impassable/i.test(road) ? 3 : /partially covered/i.test(road) ? 2 : 0;
    out.push({ state, road: `${m[1].toUpperCase()}-${m[2]}`, num: m[2], dir: '', text: FINE.test(road) ? 'Normal for the season' : road ? road[0] + road.slice(1).toLowerCase() : 'No current report', level: road ? FINE.test(road) ? 1 : Math.max(level(road), bad, n >= 2 && n <= 3 ? n : 0) : 0, advisory: '', restriction: '', at, line });
  }
  return out;
}

export const OPEN_EVENTS = { NE: 'CARS511_NE_Events_View', IA: 'CARS511_Iowa_View', MO: '511_MO_View' };
export const eventsUrl = st => `${BASE}${OPEN_EVENTS[st]}/FeatureServer/0/query?${new URLSearchParams({ f: 'json', where: "STYLE<>'future_event'", outFields: '*', outSR: '4326', geometryPrecision: '4', resultRecordCount: '2000' })}`;
const DIR = { N: 'northbound', S: 'southbound', E: 'eastbound', W: 'westbound' }, CRASH = /crash|accident|collision|jackknif|overturn/i;
const stamp = (d, t = '000000') => { const m = String(d ?? '').match(/^(\d{4})(\d\d)(\d\d)$/), h = String(t ?? '').match(/^(\d\d)(\d\d)/); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +(h?.[1] ?? 0) + 6, +(h?.[2] ?? 0)) / 1000 : null; }; // Central time, close enough
/** 511 events in the same shape as WZDx road work. Iowa's and Missouri's road work already comes from their own feeds, so only the rest is kept. */
export function parseOpenEvents(st, rows, now) {
  if (!Array.isArray(rows)) throw new Error('Not a list of events');
  const out = [], seen = new Set(), name = { NE: 'Nebraska', IA: 'Iowa', MO: 'Missouri' }[st];
  for (const { attributes: a, geometry: g } of rows) {
    if (!g?.x || !g?.y) continue;
    const mo = st === 'MO', head = String(a.headline ?? a.HEADLINE ?? ''), said = mo ? String(a.MESSAGE ?? '') : '', where = mo ? said.match(/\b(I|US|MO|IS)-?(\d+)[A-Z]? (North|South|East|West)bound/) : String(a.Route ?? '').match(/^(I|US|NE|IA)[- ]?(\d+)(?: ([NSEW])B)?/);
    if (!where) continue;
    const text = (mo ? said.replace(/<[^>]*>/g, ' ').replace(/^.*?\bCounty\)/i, '') : [a.phrase, a.cause, String(a.Desc0 ?? '').split('Web Text:')[0]].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim().slice(0, 300);
    const build = /work zone|construction|road ?work|maintenance|utility|bridge (repair|work)|paving|resurfac/i.test(`${a.STYLE} ${head} ${said} ${text}`), crash = CRASH.test(`${head} ${text}`), closed = a.STYLE === 'closure' && !/ramp/i.test(head);
    // Weight and width limits are for trucks, and shoulder work isn't news.
    if ((build && st !== 'NE') || a.STYLE === 'restriction' || (!build && !crash && !closed && !/stalled|disabled|debris|flood|fire|blocked|delay|incident/i.test(`${head} ${text}`))) continue;
    const seenAt = mo ? said.match(/reported at (\d+):(\d+) ([AP])M on (\d+)\/(\d+)\/(\d{4})/) : null, from = mo ? (seenAt ? Date.UTC(+seenAt[6], seenAt[4] - 1, +seenAt[5], +seenAt[1] % 12 + (seenAt[3] === 'P' ? 12 : 0) + 6, +seenAt[2]) / 1000 : 0) : stamp(a.IssueDate, a.IssueTime) ?? 0, to = mo ? null : stamp(a.ExpireDate, a.ExpireTime);
    if ((to && to < now) || (crash && from && now - from > 86400)) continue; // a crash from days ago was never cleaned up
    const k = `${where[2]}${g.x.toFixed(3)}${g.y.toFixed(3)}${text}`; if (seen.has(k)) continue; seen.add(k);
    out.push({ state: name, roads: [`${where[1] === 'IS' ? 'I' : where[1]}-${where[2]}`], dir: DIR[where[3]?.[0]], text: text || head, closed, lanes: null, from, to, pts: [[g.x, g.y]], kind: build ? 'work' : crash ? 'crash' : 'incident', ...laneNote(`${head} ${text}`) });
  }
  return out;
}
