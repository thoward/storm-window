import * as maplibregl from '/maplibre-gl.mjs';
maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');
const $ = id => document.getElementById(id), base = location.pathname.replace(/\/$/, ''), now = () => Date.now() / 1000;
const span = s => s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`, mi = m => `${Math.round(m / 1609.344).toLocaleString()} mi`;
const clock = t => new Date(t * 1000).toLocaleTimeString([], { weekday: Math.abs(t - now()) > 64800 ? 'short' : undefined, hour: 'numeric', minute: '2-digit' });
const dark = matchMedia('(prefers-color-scheme: dark)').matches;
const map = new maplibregl.Map({ container: 'map', style: `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'positron'}`, center: [-100, 41], zoom: 4, attributionControl: { compact: true } });
let ready = false, line = null, routeAt = 0, last = 0, here = null, follow = true, mark = null, first = true;
map.on('load', () => { map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }); map.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2f80ed', 'line-width': 5, 'line-opacity': 0.8 } }); ready = true; draw(); });
map.on('dragstart', () => { follow = false; });
$('center').onclick = () => { follow = true; go(true); };
function go(near) { if (here && follow) map.easeTo({ center: [here.lon, here.lat], zoom: near || first ? (here.area ? 8.5 : 10) : map.getZoom(), duration: first ? 0 : 900 }); if (here) first = false; }
function draw() { if (ready && line) map.getSource('route').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.line } }); }
function car() {
  if (!here) return; const kind = here.area ? 'area' : 'car';
  if (mark?.kind !== kind) { mark?.m.remove(); const e = document.createElement('div'); e.className = kind; if (kind === 'car') e.innerHTML = '<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#fff"/><path d="M17 5 26 27 17 22 8 27z" fill="#0b6b53"/></svg>'; mark = { kind, m: new maplibregl.Marker({ element: e, rotationAlignment: 'map' }).setLngLat([here.lon, here.lat]).addTo(map) }; }
  mark.m.setLngLat([here.lon, here.lat]).setRotation(here.area ? 0 : here.brg ?? 0);
}
const only = t => /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u.test(t) && !/^[\d\s#*]+$/.test(t) && t.length < 24;
function fly(t) { for (let i = 0; i < 5; i++) { const s = document.createElement('span'); s.textContent = t; s.style.left = `${10 + Math.random() * 75}%`; s.style.animationDelay = `${i * 0.15}s`; $('fly').append(s); setTimeout(() => s.remove(), 3500); } }
function text(s) {
  const h = s.here, k = { fuel: '⛽', truck: '⛽', gas: '⛽', food: '🍔', meal: '🍔', sleep: '😴', rest: '🅿️', sight: '🔭' };
  document.title = `${s.name}'s road trip`;
  if (!h) { $('who').textContent = `${s.name} hasn't started sharing a position yet`; $('where').textContent = 'This page updates by itself.'; return; }
  const old = now() - h.t > 300;
  $('who').textContent = h.area ? `${s.name} is stopped${h.town ? ` near ${h.town}` : ''}` : h.moving ? `${s.name} is on the road` : `${s.name} is stopped`;
  $('where').textContent = `${[h.temp !== null && `${h.icon} ${Math.round(h.temp)}°F${h.wx ? `, ${h.wx.toLowerCase()}` : ''}`, h.elev && `${Math.round(h.elev / 10) * 10} ft up`].filter(Boolean).join(' · ')}${old ? ` · last heard from ${span(now() - h.t)}, probably no signal or the app is closed` : ` · updated ${span(now() - h.t)}`}`;
  $('hazard').hidden = !h.hazard || h.sev < 2; $('hazard').textContent = h.hazard;
  $('facts').innerHTML = '<b></b> <span></span>'; $('facts').firstChild.textContent = h.arrive ? `Arriving ${line?.to ? `in ${line.to} ` : ''}about ${clock(h.arrive)}` : ''; $('facts').lastChild.textContent = h.left ? `${mi(h.left)} to go · your local time` : '';
  $('stops').textContent = h.next.length ? `Next: ${h.next.slice(0, 3).map(n => `${k[n.kind] ?? '📍'} ${n.town}${n.at ? ` ${clock(n.at)}` : ''}`).join(' · ')}` : '';
}
function show(list, quiet) { for (const m of list) { if (m.id <= last) continue; last = m.id; const p = document.createElement('p'); p.textContent = m.text; if (!m.me) p.className = 'mine'; if (only(m.text)) { p.classList.add('big'); if (!quiet) fly(m.text); } p.title = clock(m.t); $('msgs').append(p); } if (list.length) $('msgs').scrollTop = 1e9; }
let busy = false, started = false;
async function tick() {
  if (busy || document.hidden) return; busy = true;
  try {
    if (now() - routeAt > 180) { const r = await fetch(`${base}/route`); if (r.ok) { line = await r.json(); routeAt = now(); draw(); } }
    const r = await fetch(`${base}/state?after=${last}`); if (r.status === 404) { $('who').textContent = 'This link has ended'; $('where').textContent = ''; clearInterval(timer); return; }
    const s = await r.json(); here = s.here; text(s); car(); go(); show(s.msgs, !started); started = true; $('note').textContent = '';
    if (!$('emoji').childElementCount) for (const e of s.emoji) { const b = document.createElement('button'); b.type = 'button'; b.textContent = e; b.setAttribute('aria-label', `Send ${e}`); b.onclick = () => send(e); $('emoji').append(b); }
  } catch { $('note').textContent = 'Can\'t connect right now. Still trying.'; } finally { busy = false; }
}
async function send(t) {
  try { const r = await fetch(`${base}/say`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t }) }); if (!r.ok) { $('note').textContent = (await r.json()).error; return false; } $('note').textContent = ''; await tick(); return true; }
  catch { $('note').textContent = 'That didn\'t send. Try again.'; return false; }
}
$('say').onsubmit = async e => { e.preventDefault(); const t = $('text').value.trim(); if (t && await send(t)) $('text').value = ''; };
const timer = setInterval(tick, 10e3); document.addEventListener('visibilitychange', tick); tick();
