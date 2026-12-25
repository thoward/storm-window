import * as maplibregl from '/maplibre-gl.mjs';
import { at, scale, tripDays } from '/times.js?7';
import { sentences } from '/aloud.js?1';
maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');
const $ = id => document.getElementById(id), base = location.pathname.replace(/\/$/, ''), now = () => Date.now() / 1000;
const span = s => s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`, mi = m => `${Math.round(m / 1609.344).toLocaleString()} mi`;
const clock = t => new Date(t * 1000).toLocaleTimeString([], { weekday: Math.abs(t - now()) > 64800 ? 'short' : undefined, hour: 'numeric', minute: '2-digit' });
const dark = matchMedia('(prefers-color-scheme: dark)').matches;
const map = new maplibregl.Map({ container: 'map', style: `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'positron'}`, center: [-100, 41], zoom: 4, attributionControl: { compact: true } });
const COLOR = ['#2f80ed', '#e0b400', '#f08a24', '#e5484d', '#b5179e'], GRAY = '#8b97a3', ICON = { fuel: '⛽', truck: '⛽', gas: '⛽', food: '🍔', meal: '🍔', sleep: '😴', rest: '🅿️', sight: '🔭' };
let ready = false, line = null, tag = '', routeAt = 0, last = 0, here = null, follow = true, mark = null, first = true;
map.on('load', () => { map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }); map.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5, 'line-opacity': 0.9 } }); ready = true; radar(); draw(); });
map.on('dragstart', () => { follow = framed = false; }); map.on('resize', () => { if (framed) setTimeout(() => framed && show1(), 60); });
$('center').onclick = () => { live(); follow = true; go(true); };
function go(near) { if (here && follow && when === null) map.easeTo({ center: [here.lon, here.lat], zoom: near || first ? (here.area ? 8.5 : 10) : map.getZoom(), duration: first ? 0 : 900 }); if (here) first = false; }
function draw() {
  if (!line) return; const f = (l, color) => ({ type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: l } });
  if (ready) map.getSource('route').setData({ type: 'FeatureCollection', features: [line.trail?.length > 1 && f(line.trail, GRAY), line.line?.length > 1 && f(line.line, GRAY), ...[...(line.days ?? []).flatMap(d => d.road ?? []), ...(line.road ?? [])].map(s => f(s.line, s.sev === null ? '#7aa7e0' : COLOR[s.sev]))].filter(Boolean) });
  tags(); trip(); slider();
}
// ---- rain and snow, from the same radar the driver sees ----
let rain = true, rainAt = 0;
function radar() {
  if (!ready) return; const had = map.getSource('radar'); $('radar').setAttribute('aria-pressed', rain);
  if (had) { map.removeLayer('radar'); map.removeSource('radar'); } if (!rain) return; rainAt = now();
  map.addSource('radar', { type: 'raster', tileSize: 256, minzoom: 3, maxzoom: 8, tiles: [`${location.origin}${base}/radar/{z}/{x}/{y}?v=${Math.floor(rainAt / 300)}`], attribution: 'Radar: NWS via Iowa State' }); map.addLayer({ id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': 0.55 } }, 'route');
}
$('radar').onclick = () => { rain = !rain; radar(); };
// ---- labels: stops first, then trouble, then ordinary weather, wherever there's room ----
let marks = [];
const deg = t => t === null ? '' : `${Math.round(t)}°`, icon = k => ICON[k] ?? '📍';
function tags() {
  marks.forEach(m => m.remove()); marks = []; if (!line) return; const used = [], box = map.getContainer().getBoundingClientRect();
  const add = (p, text, cls = '') => {
    const at = map.project([p.lon, p.lat]), w = text.length * 7.5 + 20; if (at.x < -40 || at.y < -20 || at.x > box.width + 40 || at.y > box.height + 20 || used.some(u => Math.abs(u.x - at.x) < (u.w + w) / 2 && Math.abs(u.y - at.y) < 28)) return; used.push({ x: at.x, y: at.y, w });
    const e = document.createElement('div'); e.className = `tag ${cls}`; e.textContent = text; marks.push(new maplibregl.Marker({ element: e, anchor: 'bottom', offset: [0, -6] }).setLngLat([p.lon, p.lat]).addTo(map));
  };
  const later = (line.days ?? []).filter(d => d.state === 'next'), every = k => [...(line[k] ?? []), ...later.flatMap(d => d[k] ?? [])];
  for (const d of later) { const p = d.road?.[0]?.line[0]; if (p) add({ lon: p[0], lat: p[1] }, `🌙 ${d.from}`); } const last = later.at(-1)?.road?.at(-1)?.line.at(-1) ?? line.line?.at(-1); if (last) add({ lon: last[0], lat: last[1] }, `🏁 ${later.at(-1)?.to ?? line.to}`);
  for (const s of every('stops')) add(s, `${s.night ? '😴' : icon(s.kind)} ${s.name || s.town}${s.at ? ` ${clock(s.at)}` : ''}`);
  for (const r of every('risks')) add(r, `${r.icon} ${r.text}`, `r${r.sev}`);
  for (const b of line.been ?? []) add(b, `✓ ${b.name || b.town}`, 'past');
  for (const w of every('wx')) add(w, `${w.icon} ${deg(w.temp)}`);
}
map.on('moveend', tags);
// ---- the whole trip as a list ----
const long = s => s < 5400 ? `${Math.max(1, Math.round(s / 60))} min` : `${+(s / 3600).toFixed(1)} h`;
const opened = new Map();
function trip() {
  const out = [], head = t => { const h = document.createElement('h3'); h.textContent = t; out.push(h); };
  const row = (ic, title, sub, p) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'item'; const i = document.createElement('span'), t = document.createElement('span'), n = document.createElement('b'), s = document.createElement('span'); i.className = 'ic'; i.textContent = ic; n.textContent = title; s.textContent = sub; t.append(n, s); b.append(i, t); if (p) b.onclick = () => { follow = false; map.easeTo({ center: [p.lon, p.lat], zoom: 9 }); }; else b.disabled = true; out.push(b); };
  const days = line.days ?? [], cur = days.findIndex(d => d.state === 'now'), day = t => t ? new Date(t * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : '', gone = l => { for (const b of l) row('✓', b.name || b.town, [b.name && b.town, clock(b.from), b.to - b.from >= 300 && `stopped ${long(b.to - b.from)}`].filter(Boolean).join(' · '), b); };
  const plan = x => {
    [...(x.stops ?? []).map(s => ({ t: s.at ?? 0, go: () => row(s.night ? '😴' : icon(s.kind), s.name || (s.night ? `Overnight near ${s.town}` : s.town), [s.name && s.town, s.at && clock(s.at), s.sec && `for ${long(s.sec)}`].filter(Boolean).join(' · '), s) })), ...(x.risks ?? []).map(r => ({ t: r.at ?? 0, go: () => row(r.icon, r.text, [r.town, r.at && clock(r.at), r.len > 1600 && `for ${mi(r.len)}`].filter(Boolean).join(' · '), r) }))].sort((a, b) => a.t - b.t).forEach(n => n.go());
  };
  const weather = x => { if (x.wx?.length) { head('Weather when they get there'); for (const w of x.wx) row(w.icon, `${w.town || 'On the road'}${w.temp === null ? '' : `, ${deg(w.temp)}F`}`, [w.text, w.at && clock(w.at)].filter(Boolean).join(' · '), w); } };
  const today = () => { plan(line); if (here?.arrive && line.to) row('🏁', line.to, `about ${clock(here.arrive)}`); if (line.roads?.length) { head('What road crews report'); for (const r of line.roads) row(r.sev >= 4 ? '⛔' : '⚠️', r.text, [r.road, r.town].filter(Boolean).join(' · ')); } weather(line); };
  if (days.length > 1 && !whole) {
    const d = days[pick ?? cur] ?? days[0], i = days.indexOf(d), l = (line.been ?? []).filter(b => b.from >= (d.start ?? 0) - 60 && b.from < (d.state === 'done' ? (d.end ?? 0) + 1 : Infinity)); if (d.state !== 'next') { if (l.length) head(i === cur ? 'So far on this stage' : 'Stops'); gone(l); } if (i === cur) { head('Coming up'); today(); } if (d.state === 'next') { head('The plan'); if (d.stops?.length || d.risks?.length) plan(d); else row('🚗', 'No stops planned yet', ''); if (d.sev === null) head('No forecast yet'); weather(d); }
  } else if (days.length > 1) {
    const cut = i => days[i]?.start ?? Infinity; let from = 0;
    days.forEach((d, i) => {
      const upto = i <= cur || d.state === 'done' ? cut(i + 1) : 0, end = d.state === 'done' && d.end ? d.end + 1 : upto, l = (line.been ?? []).filter(b => b.from >= from && b.from < Math.max(end, from)); if (d.state !== 'next') from = Math.max(end, from);
      const box = document.createElement('details'), sum = document.createElement('summary'), t = document.createElement('b'), n = document.createElement('span'); box.open = opened.has(i) ? opened.get(i) : d.state === 'now'; box.ontoggle = () => opened.set(i, box.open);
      t.textContent = `Stage ${i + 1}${d.state === 'now' ? ' · now' : d.state === 'done' ? ' ✓' : ''}: ${d.from} → ${d.to}`; n.textContent = [day(d.start ?? d.end), mi(d.dist), d.state === 'done' ? d.end && `arrived ${clock(d.end)}` : d.end && `arriving about ${clock(d.state === 'now' && here?.arrive ? here.arrive : d.end)}`].filter(Boolean).join(' · '); sum.append(t, n); box.append(sum);
      const keep = out.length; if (d.state !== 'next') gone(l); if (d.state === 'now') { if (l.length) head('Coming up'); today(); } if (d.state === 'next') { plan(d); if (d.sev === null) head('No forecast yet'); weather(d); } const mine = out.splice(keep); if (!mine.length) { const p = document.createElement('p'); p.textContent = 'No stops noted.'; mine.push(p); } box.append(...mine); out.push(box);
    });
  } else {
    if (line.been?.length) { head('Where they\'ve been'); gone(line.been); }
    const k = out.length; head('Coming up'); today(); if (out.length === k + 1) out.pop();
  }
  if (!out.length) head('Details show up once they start driving.');
  const st = line.stamps; if (st?.got.length || st?.ahead.length) {
    head(`Passport: ${st.got.length} stamp${st.got.length === 1 ? '' : 's'} so far`); const g = document.createElement('div'); g.className = 'stamps';
    for (const [l, on] of [[st.got, 1], [st.ahead, 0]]) for (const x of l) { const e = document.createElement('div'), i = document.createElement('i'), b = document.createElement('b'), n = document.createElement('small'); e.className = `stamp ${x.k}${on ? '' : ' ahead'}`; i.textContent = x.icon; b.textContent = x.n.replace(/ Reservation$/, ''); n.textContent = on ? new Date(x.t * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'to come'; e.append(i, b, n); g.append(e); }
    out.push(g);
  }
  const top = $('trip').scrollTop; $('list').replaceChildren(...out); $('trip').scrollTop = top;
}
$('key').append('Road colors:', ...[['clear', COLOR[0]], ['minor', COLOR[1]], ['slow down', COLOR[2]], ['hazardous', COLOR[3]], ['severe', COLOR[4]], ['driven', GRAY]].flatMap(([t, c]) => { const i = document.createElement('i'); i.style.background = c; return [i, t]; }), '. Times are in your time zone.');
const tab = t => { for (const [sec, btn] of [['chat', 'tChat'], ['trip', 'tTrip'], ['place', 'tPlace'], ['tales', 'tTales']]) { $(sec).hidden = sec !== t; $(btn).setAttribute('aria-pressed', sec === t); } if (t === 'chat') $('msgs').scrollTop = 1e9; if (t === 'place') lookAround(); if (t === 'tales') loadTales(); };
$('tTrip').onclick = () => tab('trip'); $('tChat').onclick = () => tab('chat'); $('tPlace').onclick = () => tab('place'); $('again').onclick = () => lookAround(); $('tTales').onclick = () => tab('tales');
/** County, land and history where they are now. Everything is put in as text, never as markup. */
let looking = false;
async function lookAround() {
  if (looking) return; looking = true; const box = $('about'), put = (n, big, ...small) => { const d = document.createElement('div'), b = document.createElement('small'), e = document.createElement('b'); b.textContent = n; e.append(...[big].flat()); d.append(b, e); for (const s of small.filter(Boolean)) { const p = document.createElement('p'); p.append(...[s].flat()); d.append(p); } box.append(d); };
  const link = (u, t) => { const a = document.createElement('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = t; return a; }, wiki = t => link(`https://en.wikipedia.org/w/index.php?${new URLSearchParams({ search: t.replace(/,.*$/, '') })}`, t);
  if (!box.firstChild) box.textContent = 'Looking…'; $('again').textContent = 'Looking…';
  try {
    const r = await fetch(`${base}/where`), v = await r.json(); if (!r.ok) throw new Error(v.error); box.textContent = '';
    if (v.area) put('Roughly where they are', v.town ? `Near ${v.town}` : v.state ?? 'Somewhere along the way', 'They\'re stopped, and this link shows only the general area.');
    else {
      put('Where they are', v.city ? `${v.city}, ${v.state ?? ''}` : v.town ? `Near ${v.town}` : v.state ?? 'Somewhere along the way', [v.county, v.state, 'United States'].filter(Boolean).join(', '));
      if (v.reservation) put('Reservation', v.reservation, 'This land is governed by a tribal nation, with its own laws.');
      if (v.land && !['UND', 'PVT', 'BIA'].includes(v.land.code)) put('Public land', v.land.name);
    }
    const names = [...new Set(v.history.flatMap(h => h.tribes))];
    if (names.length) put('Tribes who ceded this land', names.flatMap((t, i) => i ? ['; ', wiki(t)] : [wiki(t)]), ...v.history.filter(h => h.year || h.link).map(h => [h.year ? `Ceded in ${h.year}. ` : '', ...(/^https:\/\//.test(h.link ?? '') ? [link(h.link, 'Read the treaty record')] : [])]), ['These are US government records, which leave out many peoples. ', link('https://native-land.ca/', 'Native Land'), ' maps whose homelands overlap here.']);
    else put('Native history', ['See whose homelands these are at ', link('https://native-land.ca/', 'Native Land')], v.failed?.includes('history') ? 'The government records didn\'t answer just now.' : 'Government treaty records don\'t cover this spot.');
    if (now() - v.t > 600) put('Last seen', clock(v.t));
  } catch (e) { box.textContent = e.message && !/fetch|JSON/i.test(e.message) ? `${e.message}.` : 'Can\'t look this up right now.'; }
  finally { looking = false; $('again').textContent = 'Look again'; }
}
function car() {
  if (!here) return; const kind = here.area ? 'area' : 'car';
  if (mark?.kind !== kind) { mark?.m.remove(); const e = document.createElement('div'); e.className = kind; if (kind === 'car') e.innerHTML = '<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#fff"/><path d="M17 5 26 27 17 22 8 27z" fill="#0b6b53"/></svg>'; mark = { kind, m: new maplibregl.Marker({ element: e, rotationAlignment: 'map' }).setLngLat([here.lon, here.lat]).addTo(map) }; }
  mark.m.setLngLat([here.lon, here.lat]).setRotation(here.area ? 0 : here.brg ?? 0);
}
const only = t => /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u.test(t) && !/^[\d\s#*]+$/.test(t) && t.length < 24;
function fly(t) { for (let i = 0; i < 5; i++) { const s = document.createElement('span'); s.textContent = t; s.style.left = `${10 + Math.random() * 75}%`; s.style.animationDelay = `${i * 0.15}s`; $('fly').append(s); setTimeout(() => s.remove(), 3500); } }
function text(s) {
  const h = s.here, k = ICON;
  document.title = `${s.name}'s road trip`;
  if (!h) { $('who').textContent = `${s.name} hasn't started sharing a position yet`; $('where').textContent = 'This page updates by itself.'; return; }
  const old = now() - h.t > 300;
  $('who').textContent = h.area ? `${s.name} is stopped${h.town ? ` near ${h.town}` : ''}` : h.moving ? `${s.name} is on the road` : `${s.name} is stopped`;
  $('where').textContent = `${[h.moving && !old && h.mph !== null && `${Math.round(h.mph)} mph`, h.temp !== null && `${h.icon} ${Math.round(h.temp)}°F${h.wx ? `, ${h.wx.toLowerCase()}` : ''}`, h.elev && `${Math.round(h.elev / 10) * 10} ft up`].filter(Boolean).join(' · ')}${old ? ` · last heard from ${span(now() - h.t)}, probably no signal or the app is closed` : ` · updated ${span(now() - h.t)}`}`;
  $('hazard').hidden = !h.hazard || h.sev < 2; $('hazard').textContent = h.hazard;
  $('facts').innerHTML = '<b></b> <span></span>'; $('facts').firstChild.textContent = h.arrive ? `Arriving ${line?.to ? `in ${line.to} ` : ''}about ${clock(h.arrive)}` : ''; $('facts').lastChild.textContent = h.left ? `${mi(h.left)} to go · your local time` : '';
  $('stops').textContent = h.next.length ? `Next: ${h.next.slice(0, 3).map(n => `${k[n.kind] ?? '📍'} ${n.town}${n.at ? ` ${clock(n.at)}` : ''}`).join(' · ')}` : '';
}
function show(list, quiet) { for (const m of list) { if (m.id <= last) continue; last = m.id; const p = document.createElement('p'); p.textContent = m.text; if (!m.me) p.className = 'mine'; if (only(m.text)) { p.classList.add('big'); if (!quiet) fly(m.text); } if (m.tip) p.dataset.tip = m.id; p.title = clock(m.t); $('msgs').append(p); } if (list.length) $('msgs').scrollTop = 1e9; }
let busy = false, started = false;
async function tick() {
  if (busy || document.hidden) return; busy = true;
  try {
    if (now() - routeAt > 55) { const r = await fetch(`${base}/route?have=${tag}`); if (r.ok) { const j = await r.json(); routeAt = now(); if (!j.same) { line = j; tag = j.tag; draw(); } } } if (rain && now() - rainAt > 300) radar();
    const r = await fetch(`${base}/state?after=${last}`); if (r.status === 404) { $('who').textContent = 'This link has ended'; $('where').textContent = ''; clearInterval(timer); return; }
    const s = await r.json(); here = s.here; limit = s.limit; who = s.name; text(s); inCar(s.tale); car(); go(); slider(); show(s.msgs, !started); for (const id of s.added) { const p = $('msgs').querySelector(`[data-tip="${id}"]`); if (p && !p.querySelector('small')) { const e = document.createElement('small'); e.textContent = `✅ ${s.name} added this to the trip!`; p.append(e); if (started) fly('🎉'); } } started = true; $('note').textContent = '';
    if (!$('emoji').childElementCount) for (const e of s.emoji) { const b = document.createElement('button'); b.type = 'button'; b.textContent = e; b.setAttribute('aria-label', `Send ${e}`); b.onclick = () => send(e); $('emoji').append(b); }
  } catch { $('note').textContent = 'Can\'t connect right now. Still trying.'; } finally { busy = false; }
}
async function send(t, tip) {
  try { const r = await fetch(`${base}/say`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(tip ? { tip } : { text: t }) }); if (!r.ok) { $('note').textContent = (await r.json()).error; return false; } $('note').textContent = ''; await tick(); return true; }
  catch { $('note').textContent = 'That didn\'t send. Try again.'; return false; }
}
$('say').onsubmit = async e => { e.preventDefault(); const t = $('text').value.trim(); if (t && await send(t)) $('text').value = ''; };
// ---- stories: the one playing in the car, and the rest of the trip's ----
const tales = { list: [], at: 0, now: null, along: false, playing: null, shut: null }, hears = 'speechSynthesis' in window, el = (n, t, c) => { const e = document.createElement(n); if (t) e.textContent = t; if (c) e.className = c; return e; }, btn = (t, fn) => { const b = el('button', t); b.type = 'button'; b.onclick = fn; return b; };
async function loadTales() { try { const r = await fetch(`${base}/stories`); if (r.ok) { tales.list = (await r.json()).stories; tales.at = now(); } } catch { /* the next look will do */ } showTales(); }
/** The driver's phone says which story it's telling. Anyone listening along hears it from the start. */
async function inCar(t) {
  const id = t?.id ?? null; if (id === tales.now) return; if (!id) { tales.now = null; return showNow(); }
  if (!tales.list.some(x => x.id === id && x.told)) await loadTales(); const x = tales.list.find(x => x.id === id); if (!x) return;
  tales.now = id; tales.shut = null; if (tales.along && !tales.playing) play(x); showNow(); showTales();
}
function play(x) {
  hush(); if (!hears) return; const parts = sentences([x.title, ...x.text, ...x.more]), me = tales.playing = { x }; let i = 0;
  // One sentence at a time: some browsers go silent partway through long ones.
  const next = () => { if (tales.playing !== me) return; if (i >= parts.length) { tales.playing = null; showNow(); return showTales(); } const u = me.u = new SpeechSynthesisUtterance(parts[i++]); u.onend = next; u.onerror = () => { if (tales.playing === me) { tales.playing = null; showNow(); showTales(); } }; speechSynthesis.speak(u); };
  next(); showNow(); showTales();
}
function hush() { tales.playing = null; if (hears) speechSynthesis.cancel(); }
const stop = () => { hush(); showNow(); showTales(); };
/** Stays up after the story ends in the car, so there's time to say something about it. */
function showNow() {
  const x = tales.playing?.x ?? tales.list.find(x => x.id === tales.now) ?? tales.last, box = $('now'); tales.last = x; box.hidden = !x || tales.shut === x.id; if (box.hidden) return;
  const on = tales.playing?.x === x, top = el('div', '', 'top'), t = el('div'), row = el('div', '', 'chips'); t.append(el('small', `🎧 ${x.id === tales.now ? 'Playing in the car' : on ? 'Playing here' : 'Story'} · ${x.place}`), el('b', x.title)); const c = btn('✕', () => { tales.shut = x.id; stop(); }); c.setAttribute('aria-label', 'Close'); top.append(t, c);
  if (hears) row.append(on ? btn('⏹ Stop', stop) : btn('▶ Listen', () => play(x)));
  for (const [r, words] of [['❤️ Loved it', 'Loved this one'], ['🤯 Wow', 'I never knew that']]) row.append(btn(r, async e => { const b = e.currentTarget; b.disabled = true; if (await send(`${words}: “${x.title}”`)) b.textContent = 'Sent ✓'; else b.disabled = false; }));
  box.replaceChildren(top, row);
}
function showTales() {
  $('along').hidden = !hears; $('along').setAttribute('aria-pressed', tales.along); $('along').textContent = tales.along ? '🎧 Listening along. Turn off' : '🎧 Listen along'; $('alongNote').textContent = !hears ? 'This browser can\'t read aloud, but you can read them all here.' : tales.along ? 'When a story starts in the car, it starts here too. Keep this page open.' : `Hear each story as it plays in ${who || 'the driver'}'s car.`;
  const open = new Set([...document.querySelectorAll('#taleList details[open]')].map(d => d.dataset.id)), out = [], told = tales.list.filter(x => x.told).sort((a, b) => b.told - a.told), left = tales.list.filter(x => !x.told);
  const item = x => { const d = el('details'), s = el('summary'); d.dataset.id = x.id; d.open = open.has(x.id); s.append(el('b', x.title), el('span', [x.place, x.told && `played ${clock(x.told)}`].filter(Boolean).join(' · '))); d.append(s); for (const p of [...x.text, ...x.more]) d.append(el('p', p)); if (hears) d.append(tales.playing?.x.id === x.id ? btn('⏹ Stop', stop) : btn('▶ Listen', () => play(x))); const src = el('small', 'Sources: '); x.src.forEach(([n, u], i) => { if (i) src.append(', '); if (!/^https:/.test(u)) return src.append(n); const a = el('a', n); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; src.append(a); }); d.append(src); return d; };
  if (told.length) out.push(el('h3', 'Played so far'), ...told.map(item)); let day; if (left.length) { const all = el('details', '', 'all'); all.dataset.id = '*'; all.open = open.has('*') || !told.length && left.length < 6; all.append(el('summary', `More along this trip (${left.length})`)); for (const x of left) { if (x.day && x.day !== day) all.append(el('h3', `Stage ${day = x.day}`)); all.append(item(x)); } out.push(all); }
  if (!out.length) out.push(el('p', tales.at ? 'No stories on this trip yet.' : 'Looking…')); const y = $('tales').scrollTop; $('taleList').replaceChildren(...out); $('tales').scrollTop = y;
}
$('along').onclick = () => { tales.along = !tales.along; if (!tales.along) return stop(); const x = tales.list.find(x => x.id === tales.now); if (x) play(x); else { speechSynthesis.speak(new SpeechSynthesisUtterance('Listening along.')); showTales(); } };
addEventListener('pagehide', hush);
// ---- suggesting a stop ----
const mins = m => m < 1 ? 'a minute' : m < 90 ? `${m} min` : `${Math.round(m / 6) / 10} hours`;
let limit = null, who = '', picked = null, pin = null, before = true;
function choose(p) {
  picked = p; pin?.remove(); pin = null; $('sure').hidden = true; $('pick').hidden = !p; if (!p) return;
  const e = document.createElement('div'); e.className = 'pin'; e.textContent = '📍'; pin = new maplibregl.Marker({ element: e, anchor: 'bottom' }).setLngLat([p.lon, p.lat]).addTo(map);
  $('pName').value = p.name ?? ''; $('found').replaceChildren(); $('tipNote').textContent = '';
  // How far out of the way is it? Checked now so the answer's ready by the time they send.
  p.check = fetch(`${base}/detour?${new URLSearchParams({ lat: p.lat, lon: p.lon })}`).then(r => r.ok ? r.json() : null).catch(() => null).then(j => {
    p.extra = j?.min ?? null; if (picked === p) $('pOff').textContent = !j || j.off === null ? '' : j.min === null ? 'Not near the current route. It\'ll be saved for a later stage.' : `Adds about ${mins(j.min)} of driving.`;
  });
  $('pOff').textContent = 'Checking the drive…';
}
function panel(open) { if (open) before = follow; follow = open ? false : before; $('tip').hidden = !open; $('tabs').hidden = open; tab('chat'); $('chat').hidden = open; choose(null); $('found').replaceChildren(); $('q').value = $('pNote').value = ''; $('tipNote').textContent = 'Search, or tap a spot on the map.'; }
$('suggest').onclick = () => panel(true); $('tipX').onclick = () => panel(false);
map.on('click', e => { if ($('tip').hidden) return; const c = e.lngLat.wrap(); choose({ lon: c.lng, lat: c.lat }); $('pName').focus(); });
$('find').onsubmit = async e => {
  e.preventDefault(); const q = $('q').value.trim(); if (q.length < 2) return; choose(null); $('found').replaceChildren(); $('tipNote').textContent = 'Searching…'; const c = map.getCenter().wrap();
  try {
    const r = await fetch(`${base}/find?${new URLSearchParams({ q, lat: c.lat.toFixed(1), lon: c.lng.toFixed(1) })}`), j = await r.json(); if (!r.ok) { $('tipNote').textContent = j.error; return; }
    $('tipNote').textContent = j.results.length ? '' : 'Nothing found. Add the town, or tap the map.';
    for (const p of j.results) { const b = document.createElement('button'); b.type = 'button'; b.textContent = p.name; const s = document.createElement('small'); s.textContent = [p.detail, p.off != null && (p.off < 40e3 ? `${p.off < 1600 ? 'by' : `${mi(p.off)} from`} the route` : 'not on this route')].filter(Boolean).join(' · '); b.append(s); b.onclick = () => { choose(p); map.easeTo({ center: [p.lon, p.lat], zoom: 12 }); }; $('found').append(b); }
  } catch { $('tipNote').textContent = 'Can\'t search right now.'; }
};
async function sendTip() { const { lon, lat, osm, food } = picked; if (await send(null, { name: $('pName').value.trim(), note: $('pNote').value, lon, lat, osm, food })) panel(false); else { $('sure').hidden = true; $('pick').hidden = false; $('tipNote').textContent = $('note').textContent; } }
$('pick').onsubmit = async e => {
  e.preventDefault(); const p = picked; if (!$('pName').value.trim()) return $('pName').focus(); if ($('pSend').disabled) return;
  $('pSend').disabled = true; await Promise.race([p.check, new Promise(r => setTimeout(r, 12e3))]); $('pSend').disabled = false; if (picked !== p) return;
  // Only a heads-up: it's always theirs to send.
  if (limit && p.extra > limit + Math.max(3, limit * 0.2)) { $('sureText').textContent = `Heads up: this adds about ${mins(p.extra)} of driving, and ${who} is looking for detours of ${mins(limit)} or less. Send it anyway?`; $('pick').hidden = true; $('sure').hidden = false; $('sureYes').focus(); return; }
  sendTip();
};
$('sureYes').onclick = sendTip; $('sureNo').onclick = () => { $('sure').hidden = true; $('pick').hidden = false; };
// ---- the slider: one day at a time, or the whole trip ----
let whole = false, pick = null, when = null, track = [], ruler = null, ghost = null;
const T = (t, o) => new Date(t * 1000).toLocaleString([], o), fit = l => { if (l.length < 2) return; const xs = l.map(p => p.lon), ys = l.map(p => p.lat), wide = innerWidth >= 800; map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: wide ? { top: 120, bottom: 50, left: 60, right: 80 } : { top: 125, bottom: 25, left: 45, right: 70 }, maxZoom: 10 }); };
const today = () => track.find(d => d.state === 'now') ?? track.findLast(d => d.state === 'done') ?? track[0], shown = () => whole ? track : [track.find(d => d.i === pick) ?? today()].filter(Boolean);
let framed = false; const show1 = () => { follow = false; framed = true; fit(shown().flatMap(d => d.pts)); };
function slider() {
  track = tripDays(line, here, now()); const list = shown(), many = track.length > 1; $('days').hidden = !many; $('time').hidden = !list.length; if (!list.length) return;
  const d = list[0], n = track.indexOf(d); $('prev').disabled = whole || n <= 0; $('next').disabled = whole || n >= track.length - 1; $('whole').setAttribute('aria-pressed', whole);
  $('leg').textContent = whole ? `${track[0].from.split(',')[0]} to ${track.at(-1).to.split(',')[0]}` : `Stage ${d.i + 1} of ${track.length}${d.state === 'now' ? ' · now' : ` · ${T(d.t0, { weekday: 'short' })}`}`;
  ruler = scale(list); if (when !== null && !list.some(d => when >= d.t0 && when <= d.t1)) when = null; const t = when ?? rest(list);
  if (document.activeElement !== $('slide') || when === null) $('slide').value = Math.round(ruler.where(t) * 1000); paint(); say(t);
}
const rest = list => { const n = list.find(d => d.state === 'now'); return n ? Math.min(Math.max(now(), n.t0), n.t1) : whole ? list.findLast(d => d.state === 'done')?.t1 ?? list[0].t0 : list[0].t0; };
function paint() {
  const c = $('bar'), k = devicePixelRatio || 1, w = c.clientWidth, g = c.getContext('2d'), css = getComputedStyle(document.documentElement), dim = css.getPropertyValue('--dim'); if (!w) return; c.width = w * k; c.height = 62 * k; g.scale(k, k); g.clearRect(0, 0, w, 62); g.textAlign = 'center';
  for (const { day, x0, x1 } of ruler.parts) {
    const a = x0 * w, b = x1 * w, X = t => a + (t - day.t0) / (day.t1 - day.t0) * (b - a), n = day.state === 'now' ? now() : day.state === 'done' ? day.t1 : day.t0;
    for (let x = Math.floor(a); x < b - (whole ? 2 : 0); x++) { const t = day.t0 + (x + 0.5 - a) / (b - a) * (day.t1 - day.t0), p = at(day, t); g.fillStyle = t < n ? GRAY : p?.sev == null ? '#7aa7e0' : COLOR[p.sev]; g.globalAlpha = p?.stop ? 0.35 : 1; g.fillRect(x, 20, 1, 20); } g.globalAlpha = 1;
    g.font = '14px system-ui'; let lx = -99; for (const s of day.stops) { const x = X((s.t0 + s.t1) / 2); if (x - lx < 20 || x < 8 || x > w - 8) continue; g.fillText(s.kind === 'been' ? '✓' : icon(s.kind), x, 15); lx = x; }
    g.fillStyle = dim; g.font = '13px system-ui'; if (whole) { if (b - a > 34) g.fillText(T(day.t0, { weekday: 'short' }), (a + b) / 2, 56); continue; }
    const every = [1, 2, 3, 4, 6].find(h => (b - a) * h * 3600 / (day.t1 - day.t0) > 52) ?? 6, h0 = new Date(day.t0 * 1000); h0.setMinutes(0, 0, 0); for (let i = 1; i < 40; i++) { const h = new Date(+h0); h.setHours(h0.getHours() + i); const x = X(h / 1000); if (x > w - 14) break; if (x > 14 && h.getHours() % every === 0) g.fillText(h.toLocaleTimeString([], { hour: 'numeric' }).replace(/\s?([AP])M/i, (_, m) => m.toLowerCase()), x, 56); }
  }
}
/** What's happening at that moment, in words and on the map. */
function say(t) {
  const on = when !== null, other = !whole && shown()[0]?.state !== 'now'; $('then').classList.toggle('on', on || other || whole); $('live').hidden = !on && !other; if (!(on || other || whole)) { ghost?.remove(); ghost = null; dim(); return; }
  const day = track.find(d => t >= d.t0 && t <= d.t1) ?? shown()[0], p = at(day, t), s = p?.stop, gone = t < now();
  if (!on) $('thenText').textContent = whole ? `Slide to see where ${who || 'they'}'ll be and when. ${track.at(-1).to} about ${T(track.at(-1).t1, { weekday: 'short', hour: 'numeric' })}.` : day.state === 'done' ? `${day.from} to ${day.to}, arrived ${T(day.t1, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : `Leaves ${T(day.t0, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}, reaches ${day.to} about ${T(day.t1, { hour: 'numeric', minute: '2-digit' })}.`;
  else $('thenText').textContent = [T(t, { weekday: 'short', hour: 'numeric', minute: '2-digit' }), s ? `${gone ? 'stopped' : 'stop'} at ${s.name}${s.town && s.town !== s.name ? `, ${s.town.split(',')[0]}` : ''}` : t >= day.t1 - 60 ? `in ${day.to}` : p?.town ? `near ${p.town}` : 'on the road', !gone && p?.icon && `${p.icon} ${p.text ?? ''}${p.temp === null ? '' : ` ${deg(p.temp)}F`}`].filter(Boolean).join(' · ');
  $('slide').setAttribute('aria-valuetext', $('thenText').textContent);
  if (on && p) { if (!ghost) { const e = document.createElement('div'); e.className = 'ghost'; ghost = new maplibregl.Marker({ element: e }).setLngLat([p.lon, p.lat]).addTo(map); } ghost.setLngLat([p.lon, p.lat]); const q = map.project([p.lon, p.lat]), r = map.getContainer().getBoundingClientRect(); if (q.x < 30 || q.y < 110 || q.x > r.width - 60 || q.y > r.height - 20) map.easeTo({ center: [p.lon, p.lat], duration: 300 }); } else { ghost?.remove(); ghost = null; }
  dim();
}
// The radar only shows this moment, so it steps back while looking at another one.
const dim = () => { if (ready && map.getLayer('radar')) map.setPaintProperty('radar', 'raster-opacity', when !== null && Math.abs(when - now()) > 1800 ? 0 : 0.55); };
function live() { framed = false; when = null; pick = null; whole = false; slider(); trip(); }
const day1 = n => { const i = track.indexOf(shown()[0]) + n; if (!track[i]) return; when = null; pick = track[i].state === 'now' ? null : track[i].i; slider(); show1(); trip(); };
$('prev').onclick = () => day1(-1); $('next').onclick = () => day1(1); $('whole').onclick = () => { whole = !whole; when = null; pick = null; slider(); show1(); trip(); };
$('live').onclick = () => { const back = pick !== null || whole; live(); if (back) show1(); else { follow = true; go(true); } };
$('slide').oninput = e => { if (!ruler) return; follow = framed = false; when = ruler.when(e.target.value / 1000).t; say(when); };
new ResizeObserver(() => ruler && paint()).observe($('bar'));
const timer = setInterval(tick, 10e3); document.addEventListener('visibilitychange', tick); tick();
// Say when nobody's looking, so the driver's count of watchers is right.
const bye = () => navigator.sendBeacon(`${base}/bye`); document.addEventListener('visibilitychange', () => { if (document.hidden) bye(); }); addEventListener('pagehide', bye); addEventListener('pageshow', e => { if (e.persisted) tick(); });
