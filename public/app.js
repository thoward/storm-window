import * as P from '/lib/plan.js';
import * as O from '/lib/outlook.js';
import * as F from '/lib/fuel.js';
import * as Y from '/lib/days.js';
import * as L from '/lib/places.js';
import * as B from '/borders.js';
import { visits as landVisits } from '/lands.js';
import { sentences, voiceChoices } from '/aloud.js';
import * as T from '/stories.js';
import { drift, nextPicture, nextView, show as showFun, sideOf } from '/fun.js';
import * as W from '/wildlife.js';
import * as Rn from '/rain.js';
import * as H from '/here.js';
import * as E from '/finish.js';
import { skyNow } from '/home.js';
import * as maplibregl from '/vendor/maplibre-gl.mjs';
maplibregl.setWorkerUrl('/vendor/maplibre-gl-worker.mjs');

const $ = id => document.getElementById(id);
const { MI } = P;
const qs = new URLSearchParams(location.search);
const now = () => Date.now() / 1000;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---- state ----
const DEFAULTS = { v: 1, lead: 800, freeways: false, pace: 1, tank: 215, chime: 10, voice: true, speaker: '', teller: '', rate: 1, radar: true, theme: 'auto', sights: 5, detour: 20, visit: 60, cats: {}, readMsgs: 1, borders: 1, stampFun: 1, paceSounds: 1, fun: 1, stories: 0, autoplay: 1, limitCalls: 1, game: 1, whereAmI: 0, landMap: 0, goFrom: 4, goTo: 12 };
const S = {
  trip: null, // {from, to, stops:[{name,lon,lat,sec,d,on,kind}], route, departAt, hold:{lon,lat,until}, nav}
  set: { ...DEFAULTS, ...JSON.parse(localStorage.getItem('settings') ?? '{}') },
  samples: [], work: [], workInfo: null, report: [], reportInfo: { states: [], at: {}, needKey: [], failed: [] }, quick: null, alerts: [], wxAt: 0, alertsAt: 0, radar: null,
  gps: null, d: 0, nav: false, view: 'overview', scrub: null, range: 12, tab: null, routes: null,
  plan: null, food: [], spots: [], sights: [], favs: [], sightState: '', sightsFor: null, sightAll: false, pois: [], poisFor: null, poiState: '', kind: 'all', more: 25, open: null, // open: the stop being looked at
};
if (S.set.v < 2) { // travel times used to run 15% long; the learned pace made up for it
  if (localStorage.getItem('settings')) S.set.pace = clamp(S.set.pace / 0.87, 0.7, 1.4);
  S.set.v = 2; localStorage.setItem('settings', JSON.stringify(S.set));
}
// Fuel and sleep already used up, in metres and driving seconds. Counts up as you drive.
const used = { fuel: 0, sleep: 0, meal: 0, odoM: 0, odoS: 0, ...JSON.parse(localStorage.getItem('used') ?? '{}') };
const saveUsed = () => localStorage.setItem('used', JSON.stringify(used));
const route = () => S.trip?.route;

// ---- helpers ----
async function api(path, body, ms = 60000) {
  const r = await fetch(path, { signal: AbortSignal.timeout(ms), ...(body !== undefined && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j;
}
const store = {
  put: (k, v) => caches?.open('state').then(c => c.put('/state/' + k, new Response(JSON.stringify(v)))).catch(() => {}),
  get: k => caches?.open('state').then(c => c.match('/state/' + k)).then(r => r?.json()).catch(() => null),
};
function saveTrip() {
  if (S.editDay) { clearTimeout(editTimer); editTimer = setTimeout(() => flushDay().catch(e => notice(`That change hasn't saved: ${e.message}`)), 800); return; }
  if (qs.has('sim')) return;
  store.put('trip', S.trip); api('/api/trip', S.trip).catch(() => {});
}
function saveSettings() { localStorage.setItem('settings', JSON.stringify(S.set)); }

const offsetAt = d => {
  let best = null;
  for (const s of S.samples) { if (s.wx && (!best || Math.abs(s.d - d) < Math.abs(best.d - d))) best = s; }
  return best?.wx.off ?? -new Date().getTimezoneOffset() * 60;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function clock(t, d = S.d, day = 'auto') {
  const off = offsetAt(d), x = new Date((t + off) * 1000), h = x.getUTCHours(), m = String(x.getUTCMinutes()).padStart(2, '0');
  const s = `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
  const other = Math.floor((t + off) / 86400) !== Math.floor((now() + offsetAt(S.d)) / 86400);
  return day !== 'never' && other ? `${DAYS[x.getUTCDay()]}${Math.abs(t - now()) > 6 * 86400 ? ` ${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}` : ''} ${s}` : s;
}
const span = s => { const m = Math.max(0, Math.round(s / 60)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.round(m / 1440)} days`; };
const miles = m => { const x = m / MI; return x < 0.19 ? `${Math.max(50, Math.round(m * 3.28084 / 50) * 50)} ft` : x < 10 ? `${x.toFixed(1)} mi` : `${Math.round(x)} mi`; };
const tempF = c => `${Math.round(c * 9 / 5 + 32)}°F`;
const mph = k => Math.round(k / 1.609);
const townAt = d => {
  let best = null;
  for (const s of S.samples) if (s.town && (!best || Math.abs(s.d - d) < Math.abs(best.d - d))) best = s;
  return best?.town ?? '';
};
let noticeTimer;
function notice(msg, secs = 6) {
  $('notice').textContent = msg; $('notice').hidden = !msg; $('notice').onclick = null; clearTimeout(noticeTimer);
  if (secs) noticeTimer = setTimeout(() => { $('notice').hidden = true; }, secs * 1000);
}
/** A question that answers itself: buttons, and it goes away if ignored. */
function ask(msg, acts, secs = 20) {
  notice(msg, secs); const pitch = Date.now() - spokenAt < 100 ? spoken : null; // what was just said about this
  for (const [label, fn] of acts) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = () => { $('notice').hidden = true; if (pitch && /^(No thanks|Not today)$/.test(label)) unsay(pitch); fn(); }; $('notice').append(b); }
}
/** Things that are nice to know and nothing to do with driving. They only talk by themselves if that's wanted. */
const talksFirst = () => !!(S.set.autoplay && S.set.voice);
/** Something optional ahead: said and shown, or just shown with a way to hear it. */
function offer(text, msg, acts, secs) {
  if (talksFirst()) { say(text); return ask(msg, acts, secs); }
  if (!window.speechSynthesis) return ask(msg, acts, secs);
  const hear = () => { sayAsked(text); ask(msg, acts, secs); }; ask(msg, [['▶ Hear it', hear], ...acts], secs); $('notice').onclick = e => { if (e.target === $('notice')) hear(); };
}
/** Speaks as the chosen voice. If it's gone, or needs signal and there's none, the phone's usual one steps in. */
function asVoice(u, id = S.set.speaker) {
  const v = id && speechSynthesis.getVoices().find(v => v.voiceURI === id), ok = v && (v.localService !== false || navigator.onLine);
  if (ok) { u.voice = v; u.lang = v.lang.replace(/_/g, '-'); } else u.lang = 'en-US'; u.rate = +S.set.rate || 1; return u;
}
let spoken = '', spokenAt = 0, saidAt = 0; // saidAt: when the last announcement finished
const sayAsked = text => { unlockAudio(); say(text, true); }; // works with Voice off too, since it was asked for
function say(text, asked = false) {
  spoken = text; spokenAt = Date.now(); console.log('[voice]', text);
  if (!(S.set.voice || asked) || !window.speechSynthesis) return;
  endSong(); if (reading?.u) { reading.u = null; speechSynthesis.cancel(); } // directions first; the reading picks up again after
  waiting.push(text); if (waiting.length === 1) soundLead(speakWaiting);
}
const waiting = []; // said during the quiet lead-in, in order
function speakWaiting() {
  for (const text of waiting.splice(0)) {
    const u = new SpeechSynthesisUtterance(text); talking.push({ text, u }); asVoice(u); u.onstart = () => hiss(60); u.onend = u.onerror = () => { const i = talking.findIndex(x => x.u === u); if (i < 0) return; talking.splice(i, 1); soundAt = now(); saidAt = Date.now(); if (!speechSynthesis.pending) hiss(1.5); if (reading) setTimeout(readOn, 700); };
    speechSynthesis.speak(u);
  }
}
const talking = []; // handed to the phone's voice and not finished yet
/** Stops one announcement partway. Anything else in line, like a turn, is still said. */
function unsay(text) {
  const w = waiting.indexOf(text); if (w >= 0) waiting.splice(w, 1);
  if (!talking.some(x => x.text === text)) return;
  const rest = talking.splice(0).map(x => x.text).filter(t => t !== text); speechSynthesis.cancel(); soundAt = now();
  setTimeout(() => { if (rest.length) { waiting.unshift(...rest); speakWaiting(); } else { hiss(1); if (reading) readOn(); } }, 150);
}
const hush = () => { endSong(); waiting.length = 0; talking.length = 0; reading = null; taleCard(null); speechSynthesis?.cancel(); readButton(); };
// ---- reading a panel aloud, when asked. Works with Voice off too, since it was asked for. ----
let reading = null;
const SILENT = new Set(['stories', 'plan', 'settings', 'fuel', 'share']); // mostly forms, and friends' messages have their own setting
function panelText() {
  if (!S.tab || SILENT.has(S.tab) || S.open?.fav) return [];
  const out = [$('sheetTitle').textContent];
  for (const e of $('sheetBody').querySelectorAll('h3, p:not(.dim), .src, .row .grow')) {
    if (!e.offsetParent) continue; const quiet = [...e.querySelectorAll('[data-mute], select, button')]; let t = e.innerText; for (const q of quiet) if (q.innerText) t = t.replace(q.innerText, '');
    out.push(t);
  }
  return out;
}
function readButton() {
  const b = $('sheetRead'), pill = $('readStop'); b.hidden = !window.speechSynthesis || !reading && panelText().slice(1).join('').length < 60;
  b.textContent = reading ? '⏹' : '🔊'; b.setAttribute('aria-label', reading ? 'Stop reading' : 'Read this aloud'); pill.hidden = !reading || !!reading.tale || !$('sheet').hidden;
}
function readAloud() {
  if (reading) return stopReading();
  const parts = sentences(panelText()); if (!parts.length) return;
  const r = reading = { parts, i: 0, u: null }; unlockAudio(); readButton(); soundLead(() => { if (reading === r) readOn(); });
}
function readOn() {
  const r = reading; if (!r || r.u || r.hold || waiting.length || speechSynthesis.speaking || speechSynthesis.pending) return;
  if (r.i >= r.parts.length) { reading = null; hiss(1.5); readButton(); return r.tale && taleDone(r.tale, r.extra); }
  const u = r.u = asVoice(new SpeechSynthesisUtterance(r.parts[r.i]), r.tale ? S.set.teller || S.set.speaker : S.set.speaker); u.onstart = () => hiss(60);
  u.onend = u.onerror = () => { soundAt = now(); if (reading !== r || r.u !== u) return; r.u = null; r.i++; setTimeout(readOn, 60); };
  speechSynthesis.speak(u);
}
function stopReading() { endSong(); taleCard(null); const mid = reading?.u; reading = null; if (mid) speechSynthesis.cancel(); hiss(1); readButton(); }
/** Car Bluetooth drops the first moment of sound after a silence. Play a hiss too faint to hear first, so the words arrive whole. */
let soundAt = 0, hissing = null;
function hiss(secs) {
  if (!audio || audio.state !== 'running') return null;
  const n = audio.createBufferSource(), g = audio.createGain(), b = audio.createBuffer(1, audio.sampleRate, audio.sampleRate), x = b.getChannelData(0);
  for (let i = 0; i < x.length; i++) x[i] = Math.random() * 2 - 1;
  n.buffer = b; n.loop = true; g.gain.value = 0.001; n.connect(g).connect(audio.destination); n.start(); n.stop(audio.currentTime + secs);
  const old = hissing; hissing = n; if (old) try { old.stop(audio.currentTime + 0.05); } catch {}
  return n;
}
function soundLead(then) {
  const ms = +S.set.lead; if (!ms || window.speechSynthesis?.speaking || now() - soundAt < 1) return then();
  let done = false; const go = () => { if (!done) { done = true; clearTimeout(timer); then(); } }, timer = setTimeout(go, ms + 60);
  unlockAudio(); hiss(ms / 1000 + 4);
  // A page in the background has slow timers, but sound keeps time.
  if (audio?.state === 'running') { const c = audio.createConstantSource(); c.offset.value = 0; c.connect(audio.destination); c.onended = go; c.start(); c.stop(audio.currentTime + ms / 1000); }
}

// ---- the plan: recomputed often, needs no network ----
const active = () => S.trip.stops.filter(s => s.on !== false && !s.done);
const stopAt = s => {
  const wake = s.wake != null ? { h: s.wake, off: offsetAt(s.d) } : null, full = wake && s.at ? P.overnight(s.at, wake) : s.sec;
  return { d: Math.max(s.d, s.at ? S.d : 0), sec: s.at ? Math.max(0, s.at + full - now()) : s.sec, ref: s, ...(wake && !s.at && { wake }) };
};
/** Staying put until a later leaving time: long enough to count as sleep? */
const rested = () => !S.nav && !!S.trip?.stayFrom && Math.max(now(), S.trip.departAt ?? 0) - S.trip.stayFrom >= 2.5 * 3600;
/** Set when to leave; null or a past time means now. */
function leaveAt(t) {
  const T = S.trip;
  if (t && t > now() + 30) { T.departAt = Math.round(t); T.stayFrom ??= now(); } else { stayed(); T.departAt = null; }
  saveTrip(); compute();
}
/** The stay is over: if it really lasted long enough, it was sleep. */
function stayed() {
  if (S.trip.stayFrom && now() - S.trip.stayFrom >= 2.5 * 3600) { used.sleep = 0; saveUsed(); }
  S.trip.stayFrom = null;
}
function options(extra = {}) {
  const t = S.trip, r = route();
  const o = {
    start: S.nav ? now() : Math.max(now(), t.departAt ?? 0), d0: S.nav ? S.d : 0,
    pace: S.set.pace,
    stops: active().map(stopAt),
    extra: (sched, d) => W.gameRisk(wild.list, sched, d),
    ...extra,
  };
  if (t.hold && !extra.noHold) {
    const d = t.hold.d;
    if (d >= o.d0 - 3000) {
      const at = Math.max(d, o.d0), sec = t.hold.until - P.schedule(r, o).eta(at);
      if (sec > 60) o.holds = [{ d: at, sec }];
    }
  }
  return o;
}
function compute() {
  if (!route()) { S.plan = null; loadSky(); render(); return; }
  if (!S.nav && S.trip.departAt > now()) S.trip.stayFrom ??= now(); // 0 means: they told us how long since they slept
  const o = options(), sched = P.schedule(route(), o), pts = P.alongRoute(S.samples, sched);
  const advice = S.samples.some(s => s.wx) ? P.holdAdvice(route(), S.samples, options({ noHold: true })) : null;
  const planWith = (pois, food) => P.planStops(route(), S.samples, o, pois, { tank: S.set.tank * MI, sinceFuel: S.editDay ? 0 : used.fuel, sinceSleep: rested() || S.editDay ? 0 : used.sleep, open: suits, sinceMeal: S.editDay ? 0 : used.meal, food }, o.holds ? null : advice);
  let ideas = { stops: [], gaps: [] };
  if (S.samples.some(s => s.wx) && S.pois.length) {
    // Leave out places you don't like, unless that would leave you short of fuel.
    const pois = S.pois.filter(p => !L.dodge(places, p, 'gas')), nice = S.food.filter(p => !L.dodge(places, p, 'food')), food = nice.length ? nice : S.food; ideas = planWith(pois, food);
    const rough = new Set(ideas.stops.filter(x => x.why === 'sleep' && L.dodge(places, x.poi, 'lot')).map(x => x.poi.id)); if (rough.size) ideas = planWith(pois.filter(p => !rough.has(p.id) && !L.dodge(places, p, 'lot')), food);
    if (pois.length < S.pois.length && ideas.gaps.length) { const all = planWith(S.pois, food); if (all.gaps.length < ideas.gaps.length) ideas = all; }
  }
  S.plan = { o, sched, suggested: ideas.stops, gaps: ideas.gaps, pts, zones: P.zones(pts), storm: P.nextStorm(pts, sched), advice };
  checkHours(); mealHours(); render();
}

// ---- data refresh ----
/** Forecasts for points, delivered in parts: onPart runs whenever more has arrived. */
async function forecast(points, onPart, { still = () => true, maxMs = 120e3 } = {}) {
  const t0 = Date.now(); let last = '';
  for (let n = 0; ; n++) {
    const j = await api('/api/forecast', { points, waiting: n > 0 }, 30e3); if (!still()) return j;
    const sig = j.points.map(p => p.at ?? 0).join(); if (sig !== last || !j.pending) { last = sig; onPart(j); }
    if (!j.pending || Date.now() - t0 > maxMs) return j;
    await new Promise(r => setTimeout(r, 2000));
  }
}
let loading = null, misses = 0, retryTimer;
function refresh(force) {
  if (!route()) return;
  if (loading && !force) return loading;
  const r = route();
  clearTimeout(retryTimer);
  const run = (async () => {
    const d0 = S.nav ? S.d : 0, sched = P.schedule(r, options()), old = S.samples;
    const next = P.samplePoints(r, d0).map(s => {
      // Show what we already have for this spot until fresh data arrives.
      const o = old.find(x => x.wx && Math.abs(x.lon - s.lon) < 0.03 && Math.abs(x.lat - s.lat) < 0.03);
      return { ...s, wx: o?.wx, town: o?.town, alerts: o?.alerts };
    });
    S.samples = next;
    const jobs = [
      forecast(next.map(s => ({ lon: s.lon, lat: s.lat, lead: sched.eta(s.d) - now() })), j => {
        if (S.samples !== next) return;
        j.points.forEach((p, i) => { if (p.h) next[i].wx = p; next[i].town = p.town ?? next[i].town; });
        if (j.error) notice('Forecast service is unreachable. Showing the last forecast.');
        S.wxAt = Math.min(now(), ...next.filter(s => s.wx).map(s => s.wx.at)); compute();
      }, { still: () => S.samples === next }),
      api('/api/alerts', { path: next.map(s => [+s.lon.toFixed(4), +s.lat.toFixed(4)]) }).then(j => {
        if (route() !== r) return;
        S.alerts = j.alerts; S.alertsAt = j.at; S.alertsStale = !!j.stale; P.tagAlerts(next, j.alerts); compute();
      }),
      api('/api/radar').then(j => { S.radar = j; showRadar(); }),
    ];
    const bad = (await Promise.allSettled(jobs)).filter(x => x.status === 'rejected');
    if (S.samples !== next) return; // a newer refresh took over
    misses = bad.length ? misses + 1 : 0;
    if (misses) retryTimer = setTimeout(() => { if (!document.hidden) refresh(); }, Math.min(60, 4 * 2 ** (misses - 1)) * 1000);
    if (bad.length === jobs.length) notice('Can\'t reach the laptop. Showing saved data.', 10);
    else if (bad.length) console.warn(bad.map(b => b.reason?.message));
    if (route() === r) store.put('wx', { id: r.id, samples: S.samples, alerts: S.alerts });
    compute();
  })().finally(() => { if (loading === run) loading = null; });
  return loading = run;
}
setInterval(() => { if (!document.hidden) refresh(); }, 300e3);
setInterval(() => { if (!document.hidden && !dragging && !playing) compute(); }, 15e3);
// Coming back to the page, or back into signal: the phone may have paused everything, so restart it all.
let hiddenAt = 0, wokeAt = 0;
function wake() {
  if (document.hidden || Date.now() - wokeAt < 1000) return;
  wokeAt = Date.now();
  const away = hiddenAt ? now() - hiddenAt : 0; hiddenAt = 0;
  compute(); tries.clear(); limits.retry = 0; radarTick(); watchGps();
  if (away > 60 || misses || now() - S.wxAt > 300) { misses = 0; refresh(true); }
  if (S.nav || S.rec) lockScreen();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = now(); else wake(); });
addEventListener('pageshow', e => { if (e.persisted) wake(); });
addEventListener('online', wake);

// ---- map ----
const dark = () => S.set.theme === 'dark' || (S.set.theme === 'auto' && (h => h < 7 || h >= 17)(new Date().getHours()));
let styleName = null, ready = false;
const map = new maplibregl.Map({ container: 'map', center: [-100, 41], zoom: 3.6, attributionControl: false, maxPitch: 60 });
function applyTheme() {
  const name = dark() ? 'dark' : 'positron';
  document.documentElement.dataset.theme = dark() ? 'dark' : 'light';
  COLORS = colors();
  if (name === styleName) return;
  styleName = name; ready = false; frames.clear();
  map.setStyle(`/style/${name}`, { diff: false });
}
setInterval(applyTheme, 60e3);
let labelLayer, roadLayer; // radar goes under the roads, so streets stay readable in the rain
// Android can take the graphics memory back while the page is away. The map then restores a
// copy of its old style, so clear out our own layers and add them fresh.
map.on('webglcontextlost', () => { ready = false; });
map.on('style.load', () => {
  const st = map.getStyle(), ours = id => id === 'route' || id.startsWith('radar:');
  st.layers.filter(l => l.source && ours(l.source)).forEach(l => map.removeLayer(l.id));
  Object.keys(st.sources).filter(ours).forEach(id => map.removeSource(id));
  frames.clear(); failed.clear(); shown = null;
  labelLayer = map.getStyle().layers.find(l => l.type === 'symbol')?.id;
  roadLayer = map.getStyle().layers.find(l => l.type === 'line' && l['source-layer'] === 'transportation')?.id;
  map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const wide = ['interpolate', ['linear'], ['zoom'], 4, 4, 9, 7, 15, 16], casing = ['interpolate', ['linear'], ['zoom'], 4, 7, 9, 12, 15, 23];
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  map.addLayer({ id: 'route-case', type: 'line', source: 'route', layout: round, paint: { 'line-color': dark() ? '#07101a' : '#131c26', 'line-width': casing } }, labelLayer);
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': wide } }, labelLayer);
  ready = true; drawRoute(); showRadar(); showLand();
});
const colors = () => [0, 1, 2, 3, 4].map(i => getComputedStyle(document.documentElement).getPropertyValue(`--s${i}`).trim());
let COLORS = colors();
function slice(r, a, b) {
  const out = [P.pointAt(r, a)];
  for (let i = P.seg(r.cumD, a) + 1; i < r.coords.length && r.cumD[i] < b; i++) if (r.cumD[i] > a) out.push(r.coords[i]);
  out.push(P.pointAt(r, b));
  return out;
}
let markers = [], pins = [];
// The blue roadside sign for a viewpoint: a view opening out from where you stand.
const VIEW_SIGN = '<svg viewBox="0 0 30 30" aria-hidden="true"><rect x="1" y="1" width="28" height="28" rx="5" fill="#0b4ea2" stroke="#fff" stroke-width="2"/><path d="M6 15 24 7v16z" fill="#fff"/></svg>';
// Most important labels win when they would overlap.
function placePins() {
  markers.forEach(m => m.remove()); markers = [];
  const boxes = [];
  for (const { html, cls, at, tap, minZoom, dx = 0 } of pins) {
    if (map.getZoom() < minZoom) continue;
    const p = map.project(at); p.x += dx; if (p.x < -200 || p.y < -200 || p.x > innerWidth + 200 || p.y > innerHeight + 200) continue;
    const w = cls === 'vp' ? 34 : html.replace(/&#\d+;/g, 'x').length * 8 + 26, b = [p.x - w / 2, p.y - 36, p.x + w / 2, p.y - 6];
    if (boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
    boxes.push(b);
    const e = document.createElement(tap ? 'button' : 'div'); e.className = cls; e.innerHTML = html;
    if (cls === 'vp') e.setAttribute('aria-label', 'Viewpoint'); if (tap) e.onclick = ev => { ev.stopPropagation(); tap(); };
    markers.push(new maplibregl.Marker({ element: e, anchor: 'bottom', offset: [dx, -8] }).setLngLat(at).addTo(map));
  }
}
/** How far to nudge a label off the road, toward its side. Only things you drive over belong on the road itself. */
function besideRoad(r, p) {
  const d = p.d; return P.haversine(P.pointAt(r, d), [p.lon, p.lat]) > 400 ? 0 : 36 * (p.kind === 'rest' ? 1 : sideOf(P.pointAt(r, Math.max(0, d - 150)), P.pointAt(r, Math.min(r.dist, d + 150)), [p.lon, p.lat])); // rest areas are often one point for both directions, and yours is on the right
}
let pinAt = 0;
map.on('moveend', () => { if (Date.now() - pinAt > 1500 || !S.nav) { pinAt = Date.now(); placePins(); } });
function drawRoute() {
  if (!ready) return;
  const r = route(), f = [];
  pins = [];
  if (r && S.plan) {
    const { pts, sched, zones } = S.plan, d0 = sched.d0;
    const line = (a, b, color) => { if (b > a) f.push({ type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: slice(r, a, b) } }); };
    line(0, d0, '#8b97a3');
    let a = d0;
    for (let i = 0; i < pts.length; i++) {
      const b = i < pts.length - 1 ? (pts[i].d + pts[i + 1].d) / 2 : r.dist;
      if (i < pts.length - 1 && pts[i + 1].sev === pts[i].sev) continue;
      line(a, b, COLORS[pts[i].sev]); a = b;
    }
    if (!pts.length) line(d0, r.dist, COLORS[0]);
    const pin = (html, cls, at, tap, minZoom = 0, dx = 0) => pins.push({ html, cls, at, tap, minZoom, dx });
    pin('🏁', 'wxm', r.coords.at(-1));
    zones.filter(z => z.sev >= 1).sort((x, y) => y.sev - x.sev || x.from.d - y.from.d).slice(0, 12)
      .forEach(z => pin(`${z.icon} ${esc(clock(z.from.t, z.from.d))}`, `wxm s${z.sev}`, [z.from.lon, z.from.lat]));
    S.work.forEach(w => { if (w.d > d0) pin(w.closed ? '⛔ Closed' : workName(w).split(' ')[0], 'wxm', P.pointAt(r, w.d), () => { S.tab = null; openTab('ahead'); }, w.closed ? 0 : 7); });
    if (S.trip.hold && S.plan.o.holds) pin(`⏸ until ${esc(clock(S.trip.hold.until, S.trip.hold.d))}`, 'wxm', P.pointAt(r, S.plan.o.holds[0].d));
    active().forEach(s => pin(`${stopIcon(s)} ${esc(s.name)}, ${span(s.sec)}`, 'wxm', [s.lon, s.lat], () => openStop(s)));
    S.plan.suggested.forEach(x => pin(`${stopIcon(x.poi)} ${esc(x.poi.name)}?`, 'wxm maybe', [x.poi.lon, x.poi.lat], () => openStop(x.poi, x.min)));
    S.favs.filter(p => p.d > d0 && p.like >= 0 && !favInTrip(p)).forEach(p => pin(`★ ${stopIcon(p)}`, 'wxm', [p.lon, p.lat], () => openStop(p), 6));
    if (S.set.sights && catOf('viewpoint')) S.sights.filter(p => p.type === 'viewpoint' && p.d > d0 && !S.trip.stops.some(s => s.id === p.id)).forEach(p => pins.push({ html: VIEW_SIGN, cls: 'vp', at: [p.lon, p.lat], tap: () => openStop(p, p.min), minZoom: 9, dx: besideRoad(r, p) }));
    S.pois.filter(p => p.d > d0).forEach(p => pin(p.kind === 'rest' ? '🅿️' : '⛽', 'wxm maybe', [p.lon, p.lat], () => openStop(p), 7, besideRoad(r, p)));
  }
  placePins();
  map.getSource('route').setData({ type: 'FeatureCollection', features: f });
}

const el = (cls, html = '') => Object.assign(document.createElement('div'), { className: cls, innerHTML: html });
const me = new maplibregl.Marker({ element: el('me', '<svg viewBox="0 0 30 30"><circle cx="15" cy="15" r="14" fill="#fff"/><path d="M15 4 23 24 15 19.500 7 24z" fill="#0b6b53"/></svg>'), rotationAlignment: 'map', pitchAlignment: 'map' });
const ghost = new maplibregl.Marker({ element: el('ghost') });

// Radar: live NEXRAD for now, HRRR model frames (rain green, snow blue, ice pink) for later.
const frames = new Map(); let shown = null;
function frameFor(t) {
  const lead = t - now();
  if (lead <= 600) { const back = clamp(Math.round(-lead / 300) * 5, 0, 55); return { key: back ? `nexrad-n0q-900913-m${String(back).padStart(2, '0')}m` : 'nexrad-n0q-900913', live: true }; }
  if (!S.radar) return null;
  const min = Math.round((t - S.radar.init) / 900) * 15;
  return min < 0 || min > S.radar.maxMin ? null : { key: `hrrr::REFP-F${String(min).padStart(4, '0')}-${S.radar.stamp}` };
}
// Tiles that fail (dead zone, phone just woke up) are never retried by the map itself, so a
// failed frame is loaded again under a new name, and the last good one stays up meanwhile.
const tries = new Map(), failed = new Map();
map.on('error', e => {
  if (!e.sourceId?.startsWith('radar:')) return console.error(e.error);
  if (!failed.has(e.sourceId)) failed.set(e.sourceId, now());
});
function dropFrame(id) {
  if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id);
  frames.delete(id); failed.delete(id); if (shown === id) shown = null;
}
const frameBase = f => `radar:${f.key}:${f.live ? Math.floor(now() / 300) : ''}`;
function ensureFrame(f) {
  const base = frameBase(f), bust = f.live ? Math.floor(now() / 300) : '', id = `${base}:${tries.get(base) ?? 0}`;
  if (!frames.has(id)) {
    map.addSource(id, { type: 'raster', tileSize: 256, maxzoom: f.live ? 9 : 8, tiles: [`${location.origin}/tiles/radar/${f.key}/{z}/{x}/{y}?v=${bust}`] });
    map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0 } }, roadLayer ?? 'route-case');
    frames.set(id, { live: !!f.live, at: f.live ? now() : 0 });
    if (frames.size > 14) for (const k of frames.keys()) if (k !== id && k !== shown) { dropFrame(k); break; }
  }
  return id;
}
/** Public land under the roads, only while it's turned on. */
function showLand() {
  if (!ready) return; const on = !!map.getLayer('land');
  if (S.set.landMap && !on) { if (!map.getSource('land')) map.addSource('land', { type: 'raster', tileSize: 256, minzoom: 4, maxzoom: 13, tiles: [`${location.origin}/tiles/land/{z}/{x}/{y}`], attribution: 'BLM' }); map.addLayer({ id: 'land', type: 'raster', source: 'land', minzoom: 4, paint: { 'raster-opacity': dark() ? 0.35 : 0.45, 'raster-fade-duration': 0 } }, roadLayer ?? 'route-case'); }
  else if (!S.set.landMap && on) { map.removeLayer('land'); map.removeSource('land'); }
}
function showRadar() {
  if (!ready) return;
  const t = S.scrub ?? now(), f = S.set.radar ? frameFor(t) : null, id = f && ensureFrame(f), old = frames.get(shown);
  const wait = f?.live && S.scrub === null && old?.live && shown !== id && now() - old.at < 1800 && (!map.isSourceLoaded(id) || failed.has(id));
  const top = wait ? shown : id;
  for (const k of frames.keys()) map.setPaintProperty(k, 'raster-opacity', k === top ? (dark() ? 0.55 : 0.68) : 0);
  shown = top;
  // Hidden frames still download tiles as the map moves, so don't keep them while driving.
  if (S.scrub === null && !playing) for (const k of [...frames.keys()]) if (k !== id && k !== top) dropFrame(k);
  const tag = $('radarTag');
  const pos = S.plan ? S.plan.sched.pos(t) : S.d, age = f?.live && top ? now() - frames.get(top).at : 0;
  tag.textContent = !f ? 'No radar forecast this far out. Route colors still apply.' : failed.has(top) && !wait ? 'Some radar didn\'t load. Retrying.'
    : !f.live ? `Radar forecast for ${clock(t, pos)}` : t < now() - 150 ? `Radar at ${clock(t, pos)}` : age > 480 ? `Radar from ${clock(now() - age, pos)}. Updating.` : 'Live radar';
  tag.hidden = !S.set.radar || (S.nav && tag.textContent === 'Live radar');
  return id;
}
/** Reads the live radar along the next hour of road every five minutes. Only ever a quiet line on the top card. */
const rain = { at: 0, tried: 0, id: null, next: null };
async function readRain() {
  const r = route(); if (!r || document.hidden || !S.nav || !S.set.radar || now() - rain.tried < (rain.at === rain.tried ? 300 : 60)) return; rain.tried = now();
  const list = Rn.spots(r, S.d), tiles = new Map(), at = rain.tried;
  try {
    await Promise.all([...new Set(list.map(p => `${p.x}/${p.y}`))].map(async k => {
      const res = await fetch(`/tiles/radar/nexrad-n0q-900913/${Rn.Z}/${k}?v=r${Math.floor(at / 300)}`, { signal: AbortSignal.timeout(20e3) }); if (!res.ok) throw new Error(`radar ${res.status}`);
      const bmp = await createImageBitmap(await res.blob()), c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0); bmp.close(); tiles.set(k, g.getImageData(0, 0, 256, 256).data); c.width = c.height = 0;
    }));
    for (const p of list) { const t = tiles.get(`${p.x}/${p.y}`), i = (p.py * 256 + p.px) * 4; p.v = Rn.strength(t[i], t[i + 1], t[i + 2], t[i + 3]); }
    Object.assign(rain, { at, id: r.id, next: Rn.firstShower(list) }); compute();
  } catch (e) { console.warn('rain', e.message); }
}
/** Runs every few seconds: moves to the newest radar and reloads whatever failed. */
function radarTick() {
  if (document.hidden || !ready || playing || dragging) return;
  const f = S.set.radar ? frameFor(S.scrub ?? now()) : null;
  if (f) {
    const base = frameBase(f), n = tries.get(base) ?? 0, at = failed.get(`${base}:${n}`);
    if (at && now() - at > Math.min(60, 5 * 2 ** n)) { if (tries.size > 50) tries.clear(); tries.set(base, n + 1); }
  }
  showRadar(); readRain();
}
setInterval(radarTick, 4000);

// ---- camera ----
const land = () => innerWidth > innerHeight && innerHeight <= 560 && innerWidth >= 600; // narrower is split screen, not a turned phone
/** Keep the car low in the visible part of the map, between the banner and the dock. */
function drivePad() {
  if (land()) return { top: innerHeight * 0.35, bottom: 0, left: 0, right: innerWidth * 0.54 };
  const dock = $('dock').offsetHeight, top = $('top').offsetHeight + 12, y = top + (innerHeight - dock - top) * 0.76;
  return { top: Math.max(0, 2 * y - (innerHeight - dock)), bottom: dock, left: 0, right: 0 };
}
let fitAt = 0;
function camera(jump) {
  const r = route();
  if (S.view === 'free') return;
  const pad = land() ? { top: 20, bottom: 30, left: Math.min(innerWidth * 0.1, 40), right: innerWidth * 0.5 } : { top: $('top').offsetHeight + 24, bottom: $('dock').offsetHeight + 40, left: 40, right: 50 };
  if (S.scrub !== null && r) {
    return map.easeTo({ center: P.pointAt(r, S.plan.sched.pos(S.scrub)), zoom: S.range <= 3 ? 7.6 : S.range <= 12 ? 6.4 : 5.4, bearing: 0, pitch: 0, padding: pad, duration: jump ? 0 : 350 });
  }
  if (S.nav && S.view === 'drive' && S.gps) return; // follow() has it
  if (r) {
    fitAt = now();
    const t = now(), a = S.nav ? S.d : 0, b = S.range === Infinity ? r.dist : Math.max(a + 30 * MI, S.plan?.sched.pos((S.plan.sched.start ?? t) + S.range * 3600) ?? r.dist);
    const box = new maplibregl.LngLatBounds();
    slice(r, a, Math.min(b, r.dist)).forEach(p => box.extend(p));
    map.fitBounds(box, { padding: pad, bearing: 0, pitch: 0, duration: jump ? 0 : 600, maxZoom: 12 });
  } else if (S.gps) map.easeTo({ center: [S.gps.lon, S.gps.lat], zoom: S.rec ? 11 : 8, padding: pad, duration: jump ? 0 : 600 });
}
// Following the car: GPS reports about once a second, so between reports the car is carried
// forward at its last speed, and the map moves with it. Car and map can't drift apart.
let car = null, touching = false, leftAt = 0, lastTick = 0, drawn = null;
const turn = (a, b) => ((b - a + 540) % 360) - 180;
function follow(ts) {
  requestAnimationFrame(follow);
  if (ts - lastTick < 30) return;
  const dt = Math.min(0.5, (ts - lastTick) / 1000); lastTick = ts;
  const r = route(), g = S.gps; if (!S.nav || !g || !r) { car = null; return; }
  const v = g.speed ?? 0, age = clamp((performance.now() - S.gpsAt) / 1000, 0, 2.5), near = k => 1 - Math.exp(-dt / k);
  let to, heading, d = null;
  if (onRoute) {
    const target = Math.min(r.dist, S.d + v * age);
    d = car?.route === r && car.d !== null && Math.abs(target - car.d) < 250 ? car.d + v * dt : target;
    d += (target - d) * near(0.7);
    to = P.pointAt(r, d); heading = P.bearing(to, P.pointAt(r, Math.min(r.dist, d + 30)));
    if (d + 5 > r.dist) heading = car?.brg ?? g.heading ?? 0;
  } else {
    heading = g.heading ?? car?.brg ?? 0;
    const m = v * age, k = Math.PI / 180, lat = g.lat + m * Math.cos(heading * k) / 110574, lon = g.lon + m * Math.sin(heading * k) / (111320 * Math.cos(g.lat * k));
    to = car && P.haversine(car.at, [lon, lat]) < 250 ? [car.at[0] + (lon - car.at[0]) * near(0.3), car.at[1] + (lat - car.at[1]) * near(0.3)] : [lon, lat];
  }
  const s = nextStep(), left = s && onRoute ? s.d - S.d : 1e9, zoom = left < 500 ? 16.3 : v > 24 ? 14.2 : v > 13 ? 15 : 16;
  const brg = car ? car.brg + turn(car.brg, heading) * near(0.35) : heading;
  car = { route: r, d, at: to, brg, zoom: car ? car.zoom + (zoom - car.zoom) * near(0.9) : zoom };
  me.setLngLat(to).setRotation(brg); if (d !== null) rollGoodies(d);
  // Nobody has touched the map for a bit: go back to following.
  if (S.view !== 'drive' && S.scrub === null && !touching && !S.tab && v > 4 && performance.now() - leftAt > (S.view === 'free' ? 10e3 : 30e3)) { S.view = 'drive'; renderButtons(); }
  if (S.view !== 'drive' || S.scrub !== null || touching) { drawn = null; return; }
  const sig = `${to[0].toFixed(6)},${to[1].toFixed(6)},${brg.toFixed(1)},${car.zoom.toFixed(2)},${$('top').offsetHeight},${$('dock').offsetHeight},${innerWidth}`;
  if (sig === drawn) return; drawn = sig;
  map.jumpTo({ center: to, zoom: car.zoom, bearing: brg, pitch: 50, padding: drivePad() });
}
requestAnimationFrame(follow);
const letGo = e => { if (e.originalEvent) { leftAt = performance.now(); if (S.view !== 'free') { S.view = 'free'; renderButtons(); } } };
['dragstart', 'zoomstart', 'rotatestart', 'dragend', 'zoomend'].forEach(k => map.on(k, letGo));
map.getCanvasContainer().addEventListener('pointerdown', () => { touching = true; }, true);
['pointerup', 'pointercancel'].forEach(k => addEventListener(k, () => { if (touching) leftAt = performance.now(); touching = false; }, true));
$('bView').onclick = () => {
  setScrub(null);
  S.view = S.view === 'free' ? (S.nav ? 'drive' : 'overview') : S.nav && S.view === 'overview' ? 'drive' : 'overview'; leftAt = performance.now();
  camera(); renderButtons();
};

// ---- strip: the trip laid out in time, coloured by what you'll meet ----
const strip = $('strip'); let dragging = false, playing = null;
const stripSpan = () => { const s = S.plan.sched, a = s.start; return [a, S.range === Infinity ? s.arrive : Math.min(s.arrive, a + S.range * 3600)]; };
function drawStrip() {
  const w = strip.clientWidth, h = strip.clientHeight, k = devicePixelRatio || 1, g = strip.getContext('2d');
  if (strip.width !== Math.round(w * k)) strip.width = Math.round(w * k);
  if (strip.height !== Math.round(h * k)) strip.height = Math.round(h * k);
  g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
  if (!S.plan) return;
  const css = getComputedStyle(document.documentElement), ink = css.getPropertyValue('--ink'), dim = css.getPropertyValue('--dim'), rest = css.getPropertyValue('--line');
  const [a, b] = stripSpan(), { sched, pts } = S.plan, X = t => (t - a) / (b - a) * w, top = 22, bot = h - 18;
  let j = 0;
  for (let x = 0; x < w; x++) {
    const t = a + (x + 0.5) / w * (b - a), paused = sched.pausedAt(t), d = sched.pos(t);
    while (j < pts.length - 1 && Math.abs(pts[j + 1].d - d) <= Math.abs(pts[j].d - d)) j++;
    g.fillStyle = paused ? rest : pts[j]?.known ? COLORS[pts[j].sev] : '#8b97a3';
    g.fillRect(x, paused ? top + 12 : top, 1, bot - top - (paused ? 12 : 0));
  }
  g.textAlign = 'center'; g.font = '16px system-ui'; let lastX = -99;
  for (const z of S.plan.zones) {
    const x = clamp((X(z.from.t) + X(z.toT)) / 2, 10, w - 10);
    if (X(z.from.t) > w || x - lastX < 24) continue;
    if (sched.pausedAt((z.from.t + z.toT) / 2) && z.pts.length < 2) continue;
    g.fillText(z.icon, x, 16); lastX = x;
  }
  for (const n of sched.rests) { const x = X((n.from + n.to) / 2); if (x > 0 && x < w && X(n.to) - X(n.from) > 18) g.fillText(n.ref ? stopIcon(n.ref) : '⏸', x, bot - 5); }
  // Time labels in the local time of wherever you'll be.
  g.fillStyle = dim; g.font = '12px system-ui';
  const hrs = (b - a) / 3600, step = [0.5, 1, 2, 3, 6, 12, 24, 48].find(s => hrs / s <= w / 58) ?? 72;
  for (let t = a + step * 1800, lx = -99; t < b; t += 900) {
    const off = offsetAt(sched.pos(t)), loc = Math.round((t + off) / 900) * 900;
    if (loc % (step * 3600)) continue;
    const tt = loc - off, x = X(tt); if (x - lx < 46 || x < 14 || x > w - 14) continue;
    const u = new Date(loc * 1000), H = u.getUTCHours(), M = u.getUTCMinutes();
    g.fillText(step >= 12 && H === 0 ? DAYS[u.getUTCDay()] : `${H % 12 || 12}${M ? ':' + M : ''}${H < 12 ? 'a' : 'p'}`, x, h - 4); lx = x;
  }
  const x = clamp(X(S.scrub ?? a), 2, w - 2);
  g.fillStyle = ink; g.fillRect(x - 2, top - 3, 4, bot - top + 6);
  g.beginPath(); g.arc(x, top - 3, 6, 0, 7); g.fill();
  strip.setAttribute('aria-valuetext', S.scrub ? clock(S.scrub, sched.pos(S.scrub)) : 'Now');
}
function setScrub(t) {
  const was = S.scrub;
  S.scrub = t; clearTimeout(setScrub.idle);
  if (t !== null) {
    if (S.view === 'free') S.view = S.nav ? 'drive' : 'overview';
    // While driving, slip back to live guidance if nobody touches it.
    if (S.nav) setScrub.idle = setTimeout(() => { if (!playing && !dragging) { setScrub(null); camera(); } }, 25e3);
    ghost.setLngLat(P.pointAt(route(), S.plan.sched.pos(t))).addTo(map);
  } else { ghost.remove(); stopPlay(); }
  if (t !== null || was !== null) { drawStrip(); renderCard(); camera(); return showRadar(); }
}
const atX = e => { const r = strip.getBoundingClientRect(), [a, b] = stripSpan(); return a + clamp((e.clientX - r.left) / r.width, 0, 1) * (b - a); };
strip.onpointerdown = e => { if (!S.plan) return; stopPlay(); dragging = true; strip.setPointerCapture(e.pointerId); setScrub(atX(e)); };
strip.onpointermove = e => { if (dragging) setScrub(atX(e)); };
strip.onpointerup = strip.onpointercancel = () => { if (!dragging) return; dragging = false; const [a, b] = stripSpan(); setScrub(S.scrub - a < (b - a) * 0.015 ? null : S.scrub); camera(); };
strip.onkeydown = e => {
  if (!S.plan || !['ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return;
  e.preventDefault(); const [a, b] = stripSpan();
  if (e.key === 'Escape') { setScrub(null); return camera(); }
  setScrub(clamp((S.scrub ?? a) + (e.key === 'ArrowRight' ? 900 : -900), a, b));
};
function stopPlay() { if (playing) { clearTimeout(playing); playing = null; } $('bPlay').textContent = '▶'; }
$('bPlay').onclick = () => {
  if (!S.plan) return;
  if (playing) return stopPlay();
  const [a, b] = stripSpan(); let t = S.scrub !== null && S.scrub < b - 900 ? S.scrub : S.nav || a - now() < 900 ? now() - 2700 : a;
  $('bPlay').textContent = '❚❚';
  const tick = () => {
    const id = setScrub(t);
    const slow = S.range === Infinity ? 1800 : 900, paused = S.plan.sched.pausedAt(t);
    t = t < now() ? Math.min(t + 600, now() + 1) : paused && frameFor(t + slow) === null ? t + 7200 : t + slow;
    const ahead = S.set.radar && ready && frameFor(t); if (ahead) ensureFrame(ahead);
    const t0 = Date.now();
    const wait = () => {
      if (!playing) return;
      if (id && !map.isSourceLoaded(id) && Date.now() - t0 < 2500) { playing = setTimeout(wait, 100); return; }
      if (t > b) return stopPlay();
      playing = setTimeout(tick, Math.max(0, 550 - (Date.now() - t0)));
    };
    playing = setTimeout(wait, 60);
  };
  playing = 1; tick();
};
$('bRange').onclick = () => { S.range = S.range === 3 ? 12 : S.range === 12 ? Infinity : 3; if (S.view === 'free') S.view = S.nav ? 'drive' : 'overview'; render(); camera(); };
addEventListener('resize', () => { drawStrip(); camera(true); });

// ---- cards ----
const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];
function describe(p) {
  const w = p.w; if (!w) return 'Beyond the 7-day forecast';
  return [w.temp != null && tempF(w.temp), w.wind >= 24 && `wind ${mph(w.wind)} mph${w.dir == null ? '' : ` from ${compass(w.dir)}`}`, w.gust >= 40 && `gusts ${mph(w.gust)} mph`, w.vis != null && w.vis < 5000 && `visibility ${(w.vis / MI).toFixed(1)} mi`, w.prob != null && w.prob >= 20 && p.t - now() > 21600 && `${w.prob}% chance of precipitation`].filter(Boolean).join(' · ');
}
const topAlert = p => p.active.reduce((a, b) => !a || P.alertLevel(b) > P.alertLevel(a) ? b : a, null);
const stormName = s => s.worst.sev > (s.worst.w?.sev ?? 0) ? topAlert(s.worst).name : /gusts/i.test(s.worst.w.label) && ['left', 'right'].includes(P.windOnCar(s.worst.w, roadHeading(s.worst.d)).kind) ? s.worst.w.label.replace('gusts', 'crosswind gusts') : s.worst.w.label;
const roadHeading = d => { const r = route(); return P.bearing(P.pointAt(r, Math.max(0, d - 2000)), P.pointAt(r, Math.min(r.dist, d + 2000))); };
/** The next rain or snow and the next rough stretch, soonest first. */
function coming(pts, sched, storm) {
  const out = [], wet = P.nextWet(pts), soon = x => x && x.from.t - sched.start < 24 * 3600, here = x => x.from.d - sched.d0 < 2 * MI;
  if (soon(storm)) { const w = storm.worst; out.push({ ...storm, label: stormName(storm), icon: w.sev > (w.w?.sev ?? 0) ? '⚠️' : w.w.icon, sev: storm.peak, here: here(storm) }); }
  // Skip the rain line when the rough stretch is that same rain.
  // Light rain turning heavy later: name what starts first.
  if (wet && storm && /rain|snow/i.test(out[0]?.label ?? '') && storm.from.d > wet.from.d && storm.from.d < wet.to.d) wet.label = P.wetName(wet.from.w);
  if (soon(wet) && wet.label !== out[0]?.label && !(out[0] && Math.abs(wet.from.d - storm.from.d) < 12 * MI && /rain|snow|storm|ice|winter|blizzard/i.test(out[0].label))) out.push({ ...wet, icon: /snow/i.test(wet.label) ? '🌨️' : /freez/i.test(wet.label) ? '🧊' : '🌧️', sev: Math.max(1, Math.min(wet.worst.w.sev, 2)), here: here(wet) });
  return out.sort((a, b) => a.from.d - b.from.d);
}
const cardNews = new Map();
function renderCard() {
  const c = $('card'); c.hidden = !S.plan;
  if (!S.plan) return;
  const { sched, pts, storm, advice } = S.plan;
  let sev, icon, head, sub;
  if (S.scrub !== null) {
    const d = sched.pos(S.scrub), p = pts.reduce((a, b) => Math.abs(b.d - d) < Math.abs(a.d - d) ? b : a, pts[0]);
    if (!p) return;
    const w = P.weatherAt(p.wx, S.scrub) ?? p.w, paused = sched.pausedAt(S.scrub), q = { ...p, w, t: S.scrub };
    sev = w?.sev ?? 0; icon = w?.icon ?? '❔';
    head = `${clock(S.scrub, d)} · ${paused ? 'Stopped near' : 'Near'} ${esc(p.town ?? '')}`;
    sub = [w?.label, describe(q)].filter(Boolean).join(' · ');
  } else if (!pts.some(p => p.known)) { sev = 0; icon = '⏳'; head = 'Getting the forecast for your route'; sub = ''; }
  else if (coming(pts, sched, storm).length) {
    // In the order you'll meet them: ordinary rain counts, and rough weather later doesn't hide it.
    const [a, b] = coming(pts, sched, storm);
    sev = a.sev; icon = a.icon;
    head = a.here ? `${esc(a.label)} for the next ${miles(a.lengthM)}` : `${esc(a.label)} in ${span(a.from.t - now())}`;
    const tip = S.plan.o.holds ? `Waiting until ${clock(S.trip.hold.until, S.trip.hold.d)}` : advice?.best ? `Waiting ${span(advice.best.min * 60)} avoids the worst` : '';
    sub = [a.here ? '' : [esc(a.from.town ?? ''), `for ${miles(a.lengthM)}`].filter(Boolean).join(', '), b && `then ${esc(b.label.toLowerCase())} at ${clock(b.from.t, b.from.d)}`, tip].filter(Boolean).join(' · ');
  } else {
    const p = pts[0], blind = now() - S.alertsAt > 1800; sev = blind ? 1 : 0; icon = p?.w?.icon ?? '✓';
    head = storm ? 'Nothing hazardous in the next 24 hours' : 'Nothing hazardous on your route';
    // Never call a route clear while part of its forecast is missing.
    const gaps = pts.filter(x => !x.known && x.t - now() < 6 * 86400).length;
    if (gaps) { sev = 1; head = `Nothing hazardous so far, but ${Math.ceil(gaps / pts.length * 100)}% of the forecast hasn't loaded`; }
    if (blind) head = 'Forecast looks OK, but official warnings couldn\'t be checked';
    sub = storm ? `Next: ${esc(stormName(storm))}, ${esc(storm.from.town ?? '')}, ${clock(storm.from.t, storm.from.d)}` : 'As far as the forecast reaches';
    const wetNow = S.scrub === null && !blind && now() - rain.at < 900 && rain.id === route()?.id ? Rn.rainLine(rain.next, S.d, p?.w?.temp) : ''; if (wetNow) sub = wetNow;
  }
  // What the road crews report beats a forecast, except for something worse and sooner.
  const rough = S.scrub === null && roughAhead();
  if (rough && (rough.level >= 4 || sev <= 2)) {
    sub = `${DOT[rough.state]} DOT${rough.at ? `, ${span(now() - rough.at)} ago` : ''}${sev ? ` · forecast: ${head[0].toLowerCase()}${head.slice(1)}` : ''}`;
    sev = rough.level >= 4 ? 4 : Math.max(2, rough.level); icon = reportIcon(rough);
    head = rough.level >= 4 ? `${esc(rough.road)} closed ${rough.d > S.d ? `in ${miles(rough.d - S.d)}` : 'here'}` : `${esc(rough.text)} ${rough.d > S.d + 500 ? `in ${miles(rough.d - S.d)}` : `for ${miles(rough.end - S.d)}`}`;
  }
  // While driving, it shows once when it's news, goes away, and comes back 45 minutes before the trouble (20 for light rain or snow). A closed road stays up.
  if (S.nav && S.view === 'drive' && S.scrub === null) {
    const used = rough && (rough.level >= 4 || head.startsWith(esc(rough.text))), next = coming(pts, sched, storm)[0], wait = Math.min(used ? sched.eta(Math.max(rough.d, sched.d0)) - now() : Infinity, !next || next.sev < 2 && next.here ? Infinity : next.from.t - now() + (next.sev < 2 ? 25 * 60 : 0));
    const key = `${used ? rough.state + rough.text : next?.label ?? head.replace(/\d+/g, '')} ${sev}`; if (!cardNews.has(key)) { cardNews.set(key, now()); setTimeout(renderCard, 46e3); }
    c.hidden = !(used && rough.level >= 4) && wait > 45 * 60 && now() - cardNews.get(key) > 45;
  }
  c.className = `s${sev}`;
  c.innerHTML = `<span class="ic">${icon}</span><span><b>${head}</b><span>${sub}</span></span>`;
}
$('card').onclick = () => { if (S.scrub !== null) { setScrub(null); camera(); } else openTab(S.plan?.advice?.best ? 'stops' : 'ahead'); };

function renderButtons() {
  const idle = !route() && !S.editDay, over = !S.nav && !S.editDay && E.finished(S.days) && !!route(); document.body.classList.toggle('idle', idle); $('bGo').textContent = S.editDay ? '← Back' : over ? '🏁 Finish' : idle ? 'New trip' : 'Start'; $('bRec').innerHTML = S.rec ? '<i class="dot"></i> Finish recording' : '<i class="dot"></i> Record';
  $('bRange').textContent = S.range === Infinity ? 'Trip' : `${S.range} h`;
  $('bView').className = S.nav && S.view !== 'drive' ? 'on' : '';
  document.body.classList.toggle('nav', S.nav); document.body.classList.toggle('look', S.scrub !== null);
  document.querySelectorAll('[data-tab]').forEach(b => { b.setAttribute('aria-expanded', S.tab === b.dataset.tab); });
  $('tabs').hidden = S.nav;
  if (!$('menu').hidden) renderMenu();
}
// ---- one menu for everything that isn't needed all the time ----
let menuTimer;
function showMenu(on) { $('menu').hidden = !on; $('bMenu').setAttribute('aria-expanded', on); clearTimeout(menuTimer); if (on) { if (S.tab) openTab(S.tab); renderMenu(); menuTimer = setTimeout(() => showMenu(false), 15e3); } }
function renderMenu() {
  const ago = t => t ? (now() - t < 90 ? 'just now' : `${span(now() - t)} ago`) : 'not yet', b = (id, icon, label, on) => `<button type="button" data-m="${id}" ${on === undefined ? '' : `aria-pressed="${on}"`}><i>${icon}</i>${label}</button>`;
  $('menu').innerHTML = (S.nav ? `<button type="button" class="fresh find" data-m="find">🔎 Stop somewhere<u>Any place or address</u></button><div class="tiles">${b('gas', '⛽', 'Need gas')}${b('break', '☕', 'Need a break')}${b('food', '🍔', 'Need food')}${S.set.sights ? b('sights', '🔭', 'Sights') : ''}${b('spot', '⭐', 'Save spot')}</div>` : '')
    + `<div class="tiles mid">${S.nav ? b('pause', S.trip.paused ? '▶' : '⏸', S.trip.paused ? 'Resume' : 'Pause') : ''}${b('radar', '📡', 'Radar', S.set.radar)}${b('voice', S.set.voice ? '🔊' : '🔇', 'Voice', S.set.voice)}${S.nav ? '' : b('days', '🛣️', 'Stages')}${S.nav ? '' : b('spot', '⭐', 'Save spot')}${b('fuel', '⛽', 'Fuel')}${b('share', '💬', unread() ? `Friends (${unread()})` : 'Friends')}</div>`
    + (S.nav ? `<div class="tiles small">${b('ahead', '', 'Ahead')}${b('stops', '', 'Stops')}${b('days', '', 'Stages')}${b('routes', '', 'Routes')}${b('settings', '', 'Setup')}${b('end', '', 'End')}</div>` : '')
    + (S.rec ? `<button type="button" class="fresh" data-m="record"><i class="dot"></i> Recording<u>Finish or throw away</u></button>` : '')
    + (S.set.whereAmI ? `<button type="button" class="fresh" data-m="whereami">📍 Where am I?<u>County, land and history</u></button>` : '')
    + (tales.list.length ? `<button type="button" class="fresh" data-m="stories">🎧 Stories<u>${S.set.stories ? 'On' : 'Off'} · ${tales.list.length} on this route</u></button>` : '')
    + `<button type="button" class="fresh" data-m="about">Forecast ${ago(S.wxAt)} · warnings ${ago(S.alertsAt)}<u>About the data</u></button>`;
  $('menu').querySelectorAll('[data-m]').forEach(x => x.onclick = () => {
    const m = x.dataset.m;
    if (m === 'radar') { S.set.radar = !S.set.radar; saveSettings(); showRadar(); return showMenu(true); }
    if (m === 'voice') { S.set.voice = !S.set.voice; if (!S.set.voice) hush(); saveSettings(); return showMenu(true); }
    showMenu(false);
    if (m === 'spot') return saveSpot();
    if (m === 'sights') { S.kind = 'sight'; S.more = 8; openTab('stops'); $('sheetBody').querySelector('[data-kind=sight]')?.closest('.chips').previousElementSibling.scrollIntoView(); } else if (m === 'pause') pause(!S.trip.paused); else if (m === 'end') endNav(); else if (m === 'find') { S.find = null; openTab('find'); } else if (TITLES[m]) openTab(m); else quick(m);
  });
}
$('bMenu').onclick = () => showMenu($('menu').hidden);
map.on('click', () => showMenu(false));
new ResizeObserver(() => document.documentElement.style.setProperty('--dock', `${$('dock').offsetHeight}px`)).observe($('dock'));
new ResizeObserver(() => document.documentElement.style.setProperty('--ban', `${$('banner').offsetHeight}px`)).observe($('banner'));
/** How far to the next truck stop, rest area and road work. */
function renderNear() {
  const n = $('near'), r = route(); n.hidden = !S.nav || !r; if (n.hidden) return;
  const ahead = k => S.pois.find(p => p.kind === k && p.d > S.d + 300 && (!S.plan || hoursAt(p, S.plan.sched.eta(p.d)).open !== false)), mine = active().filter(s => !s.at && s.d > S.d).sort((a, b) => a.d - b.d)[0], work = S.work.find(w => w.end > S.d && w.d - S.d < 30 * MI);
  const items = [mine && [mine, stopIcon(mine), `${mine.name}`, 1], ...[['truck', 'Truck stop'], ['rest', 'Rest area']].map(([k, l]) => { const p = ahead(k); return p && p.id !== mine?.id ? [p, stopIcon(p), l] : null; })].filter(Boolean).slice(0, 2);
  const html = items.map(([p, i, l, own], k) => `<button type="button" data-n="${k}"${own ? ' class="own"' : ''}><span>${i} ${esc(l)}</span><b>${miles(p.d - S.d)}</b></button>`).join('') + (work ? `<button type="button" data-n="w"><span>${work.closed ? '⛔ Closure' : work.keep && !work.maybe ? `🚧 ${work.keep === 'left' ? 'Right' : 'Left'} lane closed` : workName(work)}</span><b>${work.d <= S.d ? 'now' : miles(work.d - S.d)}</b></button>` : '')
    || `<span class="dim">${esc(S.poiState ? 'Looking for stops ahead…' : 'No truck stops or rest areas listed ahead')}</span>`;
  if (renderNear.was === html) { renderNear.items = items; return; } renderNear.was = html; renderNear.items = items; n.innerHTML = html;
  n.querySelectorAll('[data-n]').forEach(b => b.onclick = () => b.dataset.n === 'w' ? openTab('ahead') : openStop(renderNear.items[+b.dataset.n][0]));
}
function render() {
  renderButtons();
  const r = route(), w = $('where');
  w.hidden = S.nav;
  const dn = S.days?.days.findIndex(d => d.id === S.trip?.day) ?? -1;
  w.innerHTML = r ? `${esc(S.trip.to.name)}<small>${dn >= 0 && S.days.days.length > 1 ? `${S.editDay ? 'Planning stage' : 'Stage'} ${dn + 1} of ${S.days.days.length} · ` : ''}${esc(r.label)} · ${miles(r.dist)} · tap to change</small>` : skyHtml();
  if (S.plan) {
    const s = S.plan.sched, left = r.dist - s.d0;
    $('eta').innerHTML = `<b>Arrive ${clock(s.arrive, r.dist)}</b><span>${!S.nav && S.trip.departAt > now() ? `Leave ${clock(S.trip.departAt, 0)} · ` : ''}${miles(left)}${s.rests.length && !S.nav ? ` · ${s.rests.length} stop${s.rests.length > 1 ? 's' : ''}` : ''}${P.longestDrive(s) > 10.6 * 3600 ? ` · <em>${Math.round(P.longestDrive(s) / 3600)} h no sleep</em>` : ''}${S.wxAt && now() - S.wxAt > 3 * 3600 + 900 ? ` · forecast ${span(now() - S.wxAt)} old` : ''}</span>`;
  } else $('eta').innerHTML = '<span>Plan a trip to see the weather on arrival</span>';
  renderCard(); renderNear(); drawStrip(); drawRoute(); renderBanner(); if (S.tab && !$('sheetBody').contains(document.activeElement)) renderTab();
}

// ---- sheets ----
/** Two taps, since it changes what the app opens to. */
function putAway() {
  const b = document.createElement('button'), driven = S.days?.days.some(d => d.state === 'done' || d.start && d.start < now() - 60 && d.state === 'now' && S.trip?.kept); b.className = 'wide'; b.textContent = 'Put this trip away';
  b.onclick = () => { if (b.dataset.sure) { b.disabled = true; return fileTrip(); } b.dataset.sure = 1; b.textContent = driven ? 'Move it to Past trips?' : 'Clear it? The route stays under Saved trips, Recent.'; }; return b;
}
const TITLES = { plan: 'Plan a trip', ahead: 'What you\'ll drive into', stops: 'Stops along the way', depart: 'When to leave', routes: 'Compare routes', settings: 'Setup', quick: 'Add a stop', about: 'About the data', share: 'Friends', saved: 'Saved trips', whereami: 'Where am I?', passport: 'Passport', stories: 'Stories', fuel: 'Fuel log', days: 'Stages', home: 'New trip', review: 'Stops you made', find: 'Stop somewhere', past: 'Past trips', record: 'Recording' };
function openTab(t) { if (S.tab !== t) { showMenu(false); S.shareView = 'chat'; } S.open = null; S.tab = S.tab === t ? null : t; $('sheet').hidden = !S.tab; if (S.tab) { document.activeElement?.blur(); renderTab(); $('sheet').scrollTop = 0; } renderButtons(); }
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => openTab(route() || ['settings', 'past'].includes(b.dataset.tab) ? b.dataset.tab : 'home'));
$('sheetClose').onclick = () => openTab(S.tab);
$('where').onclick = () => { if (S.rec && !route()) return openTab('record'); draft = null; openTab(route() ? 'plan' : 'home'); };
function renderTab() { $('sheetTitle').textContent = TITLES[S.tab]; TABS[S.tab]($('sheetBody')); readButton(); }
$('sheetRead').onclick = readAloud; $('readStop').onclick = stopReading;
new MutationObserver(readButton).observe($('sheet'), { attributes: true, attributeFilter: ['hidden'] });

let draft = null;
const TABS = {
  plan(box) {
    draft ??= S.trip ? { from: null, to: S.trip.to, stops: S.trip.stops.filter(s => !s.done && !s.kind).map(s => ({ ...s })) } : { from: null, to: null, stops: [] };
    const row = (label, p, key) => `<button class="row" data-pick="${key}"><span class="grow"><small>${label}</small><b>${esc(p?.name ?? (key === 'from' ? 'My location' : 'Choose'))}</b></span></button>`;
    box.innerHTML = row('From', draft.from, 'from')
      + (draft.from ? '<button class="wide" id="here">Start from my location instead</button>' : S.gps ? '' : `<p class="dim" id="gpsNote">${esc(gpsProblem || 'Finding you…')}</p><button class="wide" id="here">Try location again</button>`)
      + draft.stops.map((s, i) => `<div class="row"><span class="grow"><small>Stop ${i + 1}</small><b>${esc(s.name)}</b></span><select data-dwell="${i}" aria-label="Time at ${esc(s.name)}">${[[900, '15 min'], [1800, '30 min'], [3600, '1 hour'], [7200, '2 hours'], [14400, '4 hours'], [36000, '10 hours'], [86400, '1 day']].map(([v, l]) => `<option value="${v}" ${v === s.sec ? 'selected' : ''}>${l}</option>`).join('')}</select><button data-drop="${i}" aria-label="Remove ${esc(s.name)}">✕</button></div>`).join('')
      + row('To', draft.to, 'to')
      + '<button class="wide" data-pick="stop">Add a stop</button><button class="primary" id="go">Find routes</button>' + (route() ? `<h3>Keep going</h3><p class="dim"><small>Adds another stage, starting where the trip ends now. You\'d leave at 7 AM, which you can change.</small></p><button class="wide" data-pick="leg">Add a stage after ${esc(S.days?.days.at(-1)?.toName ?? S.trip.to.name)}</button><button class="wide" data-goto="days">See all stages</button>` : '') + '<button class="wide" id="saved">Saved trips</button>';
    if (route() && !S.nav && !S.editDay) box.append(putAway());
    const gd = box.querySelector('[data-goto]'); if (gd) gd.onclick = () => openTab('days');
    box.querySelector('#saved').onclick = () => { S.look = null; openTab('saved'); };
    box.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => search(box, b.dataset.pick));
    box.querySelectorAll('[data-drop]').forEach(b => b.onclick = () => { draft.stops.splice(+b.dataset.drop, 1); renderTab(); });
    box.querySelectorAll('[data-dwell]').forEach(b => b.onchange = () => { draft.stops[+b.dataset.dwell].sec = +b.value; });
    const here = box.querySelector('#here'); if (here) here.onclick = () => { draft.from = null; gpsProblem = ''; renderTab(); locate(); };
    const go = box.querySelector('#go');
    go.disabled = !draft.to || !(draft.from || S.gps);
    go.onclick = () => compare(draft.from ?? hereOr(null), draft.to, draft.stops, draft.leg);
  },
  ahead(box) {
    if (!S.plan) return void (box.innerHTML = '<p>Plan a trip first.</p>');
    const { zones, sched, pts } = S.plan, items = zones.map(z => ({ t: z.from.t, z }));
    sched.rests.forEach(n => items.push({ t: n.from + 0.5, n }));
    wild.list.forEach(g => { if (g.end > sched.d0) { const t = sched.eta(Math.max(g.d, sched.d0)); if (W.score(g, t) >= W.ALERT) items.push({ t, g }); } });
    items.sort((a, b) => a.t - b.t);
    const seen = new Map(); pts.forEach(p => p.active.forEach(a => { const o = seen.get(a.name) ?? { a, first: p, n: 0 }; o.last = p; o.n++; seen.set(a.name, o); }));
    box.innerHTML = (seen.size ? '<h3>National Weather Service alerts when you arrive</h3>' + [...seen.values()].map(({ a, first, last }) => `<div class="row s${P.alertLevel(a)}"><span class="bar"></span><span class="grow"><b>${esc(a.name)}</b><small>${esc(first.town ?? '')}${last.town !== first.town ? ` to ${esc(last.town ?? '')}` : ''}, from ${clock(first.t, first.d)}</small></span></div>`).join('') + '<h3>Along the way</h3>' : '')
      + items.map(({ z, n, g, t }) => g
        ? `<div class="row s1"><span class="bar"></span><span class="ic">🦌</span><span class="grow"><b>Watch for animals</b><small>${esc(townAt((g.d + g.end) / 2))} · ${miles(g.end - Math.max(g.d, sched.d0))} where they're often hit · ${W.why(g, t).replace('this is ', '')}</small></span><span class="t">${clock(t, g.d)}</span></div>`
        : n
        ? `<div class="row"><span class="bar"></span><span class="ic">${n.ref ? stopIcon(n.ref) : '⏸'}</span><span class="grow"><b>${esc(n.ref?.name ?? 'Wait')}</b><small>${esc(townAt(n.d))} · stopped ${span(n.sec)}</small></span><span class="t">${clock(n.from, n.d)}<small>to ${clock(n.to, n.d)}</small></span></div>`
        : `<button class="row s${z.sev}" data-t="${z.from.t}"><span class="bar"></span><span class="ic">${z.icon}</span><span class="grow"><b>${esc(z.label)}</b><small>${esc(z.from.town ?? '')} · ${miles(z.toD - z.from.d)}${describe(z.from) ? ' · ' + describe(z.from) : ''}${z.from.w?.also.length ? ' · ' + esc(z.from.w.also.join(', ').toLowerCase()) : ''}</small></span><span class="t">${clock(z.from.t, z.from.d)}</span></button>`).join('')
      + reportList() + workList() + '<p class="dim"><small>Times are local to each place. Up to about 18 hours out, storm timing comes from a 3 km model. After that, treat it as an outlook that sharpens as you get closer.</small></p>';
    box.querySelectorAll('[data-avoid]').forEach(b => b.onclick = () => { const w = S.work[+b.dataset.avoid], [lon, lat] = P.pointAt(route(), (w.d + w.end) / 2); (S.trip.avoid ??= []).push({ lon, lat }); openTab(S.tab); notice('Finding a way around it…'); applyStops(); });
    box.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { const t = +b.dataset.t; openTab(S.tab); if (t > stripSpan()[1]) S.range = t - S.plan.sched.start < 12 * 3600 ? 12 : Infinity; renderButtons(); setScrub(t); });
  },
  stops(box) {
    if (S.open?.fav) return favForm(box, S.open);
    if (!S.plan) return;
    if (S.open?.spot) return foodList(box, S.open);
    if (S.open) return stopDetail(box, S.open);
    const { sched, advice: a, storm, suggested } = S.plan, on = new Set(S.trip.stops.map(s => s.id));
    const al = storm && storm.from.t - now() < 8 * 3600 && topAlert(storm.worst);
    const mine = S.trip.stops.filter(s => !s.done), WHY = { storm: '⏳ Wait out the storm', fuel: 'Fuel up', sleep: '😴 Sleep', meal: '🍔 Meal' }, opt = (v, l, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`;
    const fm = Math.round(used.fuel / MI / 20) * 20, sh = rested() ? 0 : Math.round(used.sleep / 3600), em = Math.round(used.meal / 3600);
    const list = S.pois.filter(p => p.d > sched.d0 && !on.has(p.id) && (S.kind === 'all' || p.kind === S.kind) && hoursAt(p, sched.eta(p.d)).open !== false).sort((x, y) => L.rank(places, y) - L.rank(places, x)), hrs = p => hoursAt(p, sched.eta(p.d)).text;
    const row = (p, i, attr, right, sub) => `<button class="row" ${attr}="${i}"><span class="ic">${stopIcon(p)}</span><span class="grow"><b>${p.name && p.lon ? mark(p) : ''}${esc(p.name)}</b><small>${sub}</small></span><span class="t">${right}</span></button>`;
    const spots = S.kind === 'food' ? S.spots.filter(s => s.d > sched.d0).map(s => Object.assign(s, { n: eats(s).length })).filter(s => s.n) : [];
    const mealBy = p => { const x = [...mine.filter(s => s.on !== false), ...suggested.map(s => s.poi)].find(s => s.kind !== 'food' && Math.abs(s.d - p.d) < 2.5 * MI); return x ? `by your ${esc(x.name)} stop` : ''; };
    const wx = (p, t) => { const w = nearest(p.d)?.wx, x = P.weatherAt(w, t); return x ? `${x.icon} ${tempF(x.temp)}` : ''; };
    const good = list.filter(p => L.rank(places, p) >= 0).length, poiRow = (p, i) => row(p, i, 'data-poi', `${miles(p.d - sched.d0)}<small>${clock(sched.eta(p.d), p.d)}</small>`, [esc(p.town ?? ''), p.kind === 'rest' ? (p.noToilets ? 'parking only' : 'rest area') : '', p.mile && p.mile !== 'NA' && esc(/^\d/.test(p.mile) ? `mile ${p.mile}` : p.mile), p.unsure && 'check which side', hrs(p), wx(p, sched.eta(p.d))].filter(Boolean).join(' · '));
    box.innerHTML = (al ? `<p><b>${esc(al.name)}</b> near ${esc(storm.worst.town ?? '')} until ${clock(al.ends, storm.worst.d)}.</p>` : '')
      + (a?.storm ? `<p><b>${esc(a.storm.worst.w?.label ?? 'Severe weather')}</b> near ${esc(a.storm.from.town ?? '')} at ${clock(a.storm.from.t, a.storm.from.d)}. ${a.best ? `Stopping about ${span(a.best.min * 60)} before it avoids the worst.` : a.worsens ? 'Waiting makes it worse.' : 'A wait of up to 5 hours doesn\'t clear it; try a longer stop below.'}</p>` : '')
      + (S.trip.hold && S.plan.o.holds ? '<button class="wide" id="unhold">Cancel the planned wait</button>' : '')
      + '<button class="wide" id="sFind">🔎 Search for a place to stop</button><h3>In your trip</h3>' + (mine.length ? mine.map((s, i) => `<div class="row"><input type="checkbox" data-on="${i}" ${s.on === false ? '' : 'checked'} aria-label="Include ${esc(s.name)}"><button class="bare grow" data-mine="${i}"><b>${esc(s.name)}</b><small>${esc(s.town ?? '')}${s.town ? ' · ' : ''}${s.on === false ? `Skipped · ${span(s.sec)} if included` : `${clock(sched.eta(s.d), s.d)}, ${s.wake != null ? `sleep, leave ${clock(sched.rests.find(x => x.ref === s)?.to ?? 0, s.d)}` : `stay ${span(s.sec)}`}${s.kind && hoursAt(s, sched.eta(s.d)).open === false ? ` · ⚠️ ${hrs(s)}` : ''}`}</small></button><span class="t">${s.on === false ? '' : wx(s, sched.eta(s.d))}</span></div>`).join('') : '<p class="dim">No stops. Your arrival time is driving time only.</p>')
      + `<h3>Suggested</h3><div class="pair" ${S.editDay ? 'hidden' : ''}><label>Since fill-up<select id="uf">${[...new Set([0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200, fm])].sort((x, y) => x - y).map(v => opt(v, v ? `${v} mi` : 'Just filled', fm)).join('')}</select></label><label>Driving since sleep<select id="us">${[...new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, sh])].sort((x, y) => x - y).map(v => opt(v, v ? `${v} h` : 'Just slept', sh)).join('')}</select></label><label>Driving since a meal<select id="um">${[...new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, em])].sort((x, y) => x - y).map(v => opt(v, v ? `${v} h` : 'Just ate', em)).join('')}</select></label></div>`
      + (S.poisFor === route().id ? S.plan.gaps : []).map(g => `<p class="warn">⛽ ${gapText(g, sched.d0)}</p>`).join('')
      + (suggested.length ? suggested.map((x, i) => row(x.why === 'meal' ? { kind: 'food', name: `Meal in ${x.poi.town || townAt(x.poi.d)}` } : x.poi, i, 'data-sug', `${span(x.min * 60)}<small>${clock(x.at, x.poi.d)}</small>`, (x.why === 'meal' ? [miles(x.poi.d - sched.d0), `${eats(spotOf(x.poi)).length} places likely open`, mealBy(x.poi), `top pick: ${esc(x.poi.name)}`] : [WHY[x.why], esc(x.poi.town ?? ''), miles(x.poi.d - sched.d0), hoursAt(x.poi, x.at).text]).filter(Boolean).join(' · '))).join('') + `<button class="primary" id="addAll">Add all ${suggested.length}</button><p class="dim"><small>You can change or skip each one afterwards.</small></p>` : '<p class="dim">Nothing more needed for fuel or sleep.</p>')
      + `<h3>All stops ahead</h3><div class="chips">${[['all', 'All'], ['fav', '★ Favorites'], ['truck', 'Truck stops'], ['rest', 'Rest areas'], ['food', 'Food'], ['sight', '🔭 Sights']].map(([k, l]) => `<button data-kind="${k}" aria-pressed="${S.kind === k}">${l}</button>`).join('')}</div>`
      + (S.poiState ? `<p class="dim">${esc(S.poiState)}</p>` : '')
      + (S.kind === 'food' ? spots.map((s, i) => row({ kind: 'food', name: s.town || townAt(s.d) }, i, 'data-spot', `${miles(s.d - sched.d0)}<small>${clock(sched.eta(s.d), s.d)}</small>`, `${s.n} place${s.n > 1 ? 's' : ''} likely open`)).join('') : '')
      + (S.kind === 'fav' ? favRows(sched, row) : '') + (S.kind === 'sight' ? sightRows(sched, on, row) : '')
      + list.slice(0, Math.min(S.more, good)).map((p, i) => poiRow(p, i)).join('')
      + (good > S.more ? '<button class="wide" id="more">Show more</button>' : !list.length && !spots.length && !S.poiState && !['sight', 'fav'].includes(S.kind) ? '<p class="dim">None found.</p>' : '')
      // Never hidden: a place you don't like still beats running out of gas.
      + (list.length > good ? `<h3>If you need one: places you don't like</h3>${list.slice(good, good + 15).map((p, k) => poiRow(p, good + k)).join('')}` : '')
      + `<p class="dim"><small>Places that will be closed when you arrive are left out${holidayAt(now()) ? ', but holiday hours can differ, so call ahead' : ''}. Rest areas on the other side of the highway are left out. Closures and time limits for overnight parking aren't shown, so check the signs.</small></p>`;
    box.querySelectorAll('[data-on]').forEach(c => c.onchange = () => { mine[+c.dataset.on].on = c.checked; c.blur(); applyStops(); });
    box.querySelector('#sFind').onclick = () => { S.find = null; openTab('find'); };
    box.querySelectorAll('[data-mine]').forEach(b => b.onclick = () => openStop(mine[+b.dataset.mine]));
    box.querySelectorAll('[data-sug]').forEach(b => b.onclick = () => { const x = suggested[+b.dataset.sug]; if (x.why === 'meal') openFood(spotOf(x.poi)); else openStop(x.poi, x.min); });
    box.querySelectorAll('[data-spot]').forEach(b => b.onclick = () => openFood(spots[+b.dataset.spot]));
    box.querySelectorAll('[data-poi]').forEach(b => b.onclick = () => openStop(list[+b.dataset.poi]));
    box.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { S.kind = b.dataset.kind; S.more = S.kind === 'sight' ? 8 : 25; renderTab(); });
    box.querySelectorAll('[data-sight]').forEach(b => b.onclick = () => { const p = sightRows.list[+b.dataset.sight]; openStop(p, p.min); });
    wireFavs(box); const sx = box.querySelector('#sightSet'); if (sx) sx.onclick = () => { openTab('settings'); $('cats')?.scrollIntoView({ block: 'center' }); };
    const ms = box.querySelector('#moreSights'), as = box.querySelector('#allSights'); if (ms) ms.onclick = () => { S.more += 12; renderTab(); }; if (as) as.onclick = () => { S.sightAll = !S.sightAll; S.more = 8; renderTab(); };
    box.querySelector('#uf').onchange = e => { used.fuel = +e.target.value * MI; saveUsed(); e.target.blur(); compute(); };
    box.querySelector('#us').onchange = e => { used.sleep = +e.target.value * 3600; S.trip.stayFrom = 0; saveUsed(); saveTrip(); e.target.blur(); compute(); };
    box.querySelector('#um').onchange = e => { used.meal = +e.target.value * 3600; saveUsed(); e.target.blur(); compute(); };
    const aa = box.querySelector('#addAll'); if (aa) aa.onclick = () => { suggested.forEach(x => addStop(x.poi, x.min, x.why)); applyStops(); };
    const m = box.querySelector('#more'); if (m) m.onclick = () => { S.more += 40; renderTab(); };
    const u = box.querySelector('#unhold'); if (u) u.onclick = () => { S.trip.hold = null; saveTrip(); compute(); };
  },
  depart(box) {
    if (!S.plan) return;
    const r = route(), t0 = now(), later = S.trip.departAt > t0, cur = later ? S.trip.departAt : t0, off = offsetAt(0), [lon, lat] = P.pointAt(r, 0);
    const list = P.departures(r, S.samples, options({ noHold: true }), t0), max = Math.max(...list.map(x => x.sum), 0.1);
    const good = list.filter(x => x.unknown < 1), best = (good.length ? good : list).reduce((a, b) => b.sum + (b.start - t0) / 3600 * 0.05 < a.sum + (a.start - t0) / 3600 * 0.05 ? b : a);
    const sched = P.schedule(r, options({ noHold: true })), pts = P.alongRoute(S.samples, sched), mine = { start: cur, arrive: sched.arrive, ...P.risk(pts, sched, Infinity, 'sev'), game: W.gameRisk(wild.list, sched).sec };
    const sel = list.reduce((a, b) => Math.abs(b.start - cur) < Math.abs(a.start - cur) ? b : a);
    const worst = x => x.unknown >= 1 ? 'Too far ahead for a forecast' : `Worst: ${P.SEV[x.peak].toLowerCase()}${x.bad > 0.1 ? `, about ${span(x.bad * 3600)} of it slow or hazardous` : ''}${x.game > 300 ? `. 🦌 About ${span(x.game)} where animals are often hit, at a bad time` : ''}`;
    const line = x => `${x === list[0] ? 'Leave now' : `Leave ${clock(x.start, 0)}`}, arrive ${clock(x.arrive, r.dist)}. ${worst(x)}.`;
    const sun = [['First light', P.nextSunUp(lat, lon, t0, -6)], ['Sunrise', P.nextSunUp(lat, lon, t0)]].filter(x => x[1]);
    const local = t => new Date((t + off) * 1000).toISOString().slice(0, 16), on = t => Math.abs(cur - t) < 90;
    box.innerHTML = `<h3>Stay here for</h3><div class="dwell"><button id="less" type="button" aria-label="Leave 30 minutes earlier" ${later ? '' : 'disabled'}>−</button><b>${later ? span(cur - t0) : 'Leaving now'}</b><button id="more" type="button" aria-label="Leave 30 minutes later">+</button></div>
      <div class="chips"><button data-stay="0" aria-pressed="${!later}">Now</button>${[1, 3, 5, 8].map(h => `<button data-stay="${h}" aria-pressed="${later && on(t0 + h * 3600)}">${h} h</button>`).join('')}</div>
      <h3>Or leave at</h3><input type="datetime-local" id="at" aria-label="Leave at" value="${local(cur)}" min="${local(t0)}" max="${local(t0 + 15 * 86400)}"><button class="wide" id="far">Compare days, up to two weeks out</button>
      <div class="chips">${sun.map(([l, t]) => `<button data-at="${t}" aria-pressed="${later && on(t)}">${l} ${clock(t, 0)}</button>`).join('')}</div>
      <p><b>Leave ${later ? clock(cur, 0) : 'now'}, arrive ${clock(mine.arrive, r.dist)}</b><br>${worst(mine)}.${later && rested() ? '<br>😴 A stay this long counts as your sleep, so suggested stops start fresh from here.' : ''}</p>
      <h3>Risk by leaving time</h3><p>${best === list[0] ? 'Leaving now has the least risk in the next two days, counting weather and wildlife.' : `Least risk, counting weather and wildlife: ${line(best)}`}</p>
      <div class="bars">${list.map((x, i) => `<button data-i="${i}" class="s${x.peak}" aria-pressed="${x === sel}" aria-label="${esc(line(x))}"><i style="height:${Math.max(6, x.sum / max * 100)}%"></i></button>`).join('')}</div>
      <div class="axis"><span>Now</span><span>Weather and wildlife risk</span><span>+48 h</span></div>
      ${best !== sel ? '<button class="wide" id="best">Use the least risky time</button>' : ''}${departSights(sched)}`;
    box.querySelectorAll('[data-sight]').forEach(b => b.onclick = () => { const p = S.sights.find(x => x.id === b.dataset.sight); S.kind = 'sight'; openStop(p, p.min); });
    const set = t => { leaveAt(t); renderTab(); };
    box.querySelector('#far').onclick = () => { saveTrip(); openLook({ id: null, name: `${S.trip.from?.name ?? 'Here'} to ${S.trip.to.name}` }); };
    box.querySelector('#less').onclick = () => set(Math.ceil(cur / 1800 - 1) * 1800);
    box.querySelector('#more').onclick = () => set(Math.floor(cur / 1800 + 1) * 1800);
    box.querySelectorAll('[data-stay]').forEach(b => b.onclick = () => set(+b.dataset.stay ? now() + b.dataset.stay * 3600 : null));
    box.querySelectorAll('[data-at]').forEach(b => b.onclick = () => set(+b.dataset.at));
    // The phone's picker can report half-finished choices, so wait until it closes.
    const at = box.querySelector('#at'); at.onchange = () => { const t = Date.parse(`${at.value}Z`) / 1000 - off; if (!t) return; leaveAt(t); if (t <= now()) notice('That time has passed, so the plan leaves now.'); };
    at.onblur = () => setTimeout(() => { if (S.tab === 'depart') renderTab(); }, 0);
    box.querySelectorAll('[data-i]').forEach(b => b.onclick = () => set(+b.dataset.i ? list[+b.dataset.i].start : null));
    const bb = box.querySelector('#best'); if (bb) bb.onclick = () => set(best === list[0] ? null : best.start);
  },
  routes(box) {
    if (!S.routes) {
      box.innerHTML = `<p>Looks for different highways to ${esc(S.trip?.to.name ?? 'your destination')} and scores each on the weather you'd meet. Takes about 10 seconds.</p><button class="primary" id="cmp">Compare from here</button>`;
      box.querySelector('#cmp').onclick = () => compare(hereOr(S.trip.from), S.trip.to, active().filter(s => !s.kind));
      return;
    }
    if (S.routes.busy) return void (box.innerHTML = '<p>Finding routes and checking the weather on each…</p>');
    const fast = Math.min(...S.routes.list.map(x => x.route.dur)), safe = S.routes.list.filter(x => x.risk).reduce((a, b) => !a || b.risk.sum < a.risk.sum ? b : a, null);
    box.innerHTML = S.routes.list.map((x, i) => `<button class="row s${x.risk?.peak ?? 0}" data-i="${i}"><span class="bar"></span><span class="grow"><b>${esc(x.route.label)}</b><small>${[x.route.dur === fast && 'Fastest', x === safe && S.routes.list.length > 1 && 'Best weather', !x.risk ? 'Weather unavailable' : x.risk.peak < 2 ? 'Nothing hazardous' : `${esc(x.worst)}, about ${span(x.risk.bad * 3600)} slow or hazardous`].filter(Boolean).join(' · ')}</small></span><span class="t">${clock(x.sched.arrive, x.route.dist)}<small>${miles(x.route.dist)}</small><small>${x.route.dur - fast < 60 ? span(x.route.dur * S.set.pace) : `+${span((x.route.dur - fast) * S.set.pace)}`}</small></span></button>`).join('') + '<button class="wide" id="again">Check again</button>';
    box.querySelectorAll('[data-i]').forEach(b => b.onclick = () => choose(S.routes.list[+b.dataset.i].route));
    box.querySelector('#again').onclick = () => compare(hereOr(S.trip?.from ?? S.routes.from), S.routes.to, S.routes.stops, S.routes.leg);
  },
  find(box) {
    const x = S.find ??= { q: '', hits: null }, p = x.pick, from = S.gps ?? S.trip.from, away = q => P.haversine([from.lon, from.lat], [q.lon, q.lat]), T = (t, d) => clock(t, d);
    if (p) {
      box.innerHTML = `<p><b>${esc(p.name)}</b>${p.detail ? `<br>${esc(p.detail)}` : ''}</p>${x.error ? `<p class="warn">${esc(x.error)}</p>` : x.got ? `<p><b>Adds ${x.extra < 90 ? 'almost no time' : `about ${span(x.extra)}`} of driving.</b><br>${span(x.there)} away, there about ${T(now() + x.there, p.d)}. On to ${esc(S.trip.to.name)} about ${T(now() + x.total + 1200, route().dist)}, with 20 minutes there.</p>` : '<p>Checking the way…</p>'}<button class="primary" id="fdGo" ${x.got ? '' : 'disabled'}>Stop here, then on to ${esc(S.trip.to.name)}</button><button class="wide" id="fdBack">Pick another place</button>`;
      box.querySelector('#fdGo').onclick = () => takeFound(x); box.querySelector('#fdBack').onclick = () => { S.find = { q: x.q, hits: x.hits }; renderTab(); }; return;
    }
    const mine = places.filter(f => f.like > 0 && away(f) > 400).sort((a, b) => away(a) - away(b)).slice(0, 5);
    box.innerHTML = '<input type="search" id="fdQ" placeholder="Place, business or address" autocomplete="off" enterkeyhint="search" aria-label="Search for a place to stop"><div id="fdHits"></div>'; const q = box.querySelector('#fdQ'), out = box.querySelector('#fdHits'); q.value = x.q; let timer, seq = 0;
    const list = (l, head) => { out.innerHTML = l.length ? (head ? `<h3>${head}</h3>` : '') + l.map((h, i) => `<button class="big" data-hit="${i}"><span><b>${esc(h.name)}</b><small>${esc(h.detail ?? h.town ?? '')}</small></span><em>${miles(away(h))}</em></button>`).join('') : head ? '' : '<p>No matches. Try adding the town.</p>'; out.querySelectorAll('[data-hit]').forEach(b => b.onclick = () => { q.blur(); tryPlace(l[+b.dataset.hit]); }); };
    const look = async () => { if (q.value.trim().length < 3) return; const n = ++seq; try { const j = await api(`/api/search?q=${encodeURIComponent(q.value)}&lat=${from.lat.toFixed(1)}&lon=${from.lon.toFixed(1)}`, undefined, 15e3); if (n !== seq || S.tab !== 'find') return; x.hits = j.results; list(j.results); } catch (e) { if (n === seq) out.textContent = `Can't search right now: ${e.message}`; } };
    if (x.hits) list(x.hits); else list(mine, 'Places you like'); q.oninput = () => { x.q = q.value; clearTimeout(timer); timer = setTimeout(look, 350); }; q.onkeydown = e => { if (e.key === 'Enter') { clearTimeout(timer); look(); q.blur(); } }; if (!x.hits) q.focus();
  },
  quick(box) {
    const q = S.quick; if (!q) return;
    $('sheetTitle').textContent = { gas: 'Gas ahead', break: 'Places to stop ahead', food: 'Food ahead' }[q.kind];
    box.innerHTML = q.list.map((p, i) => `<button class="big" data-q="${i}"><i>${stopIcon(p)}</i><span><b>${mark(p)}${esc(p.name)}</b><small>${esc(p.town ?? '')}${p.off > 500 ? ` · ${(p.off / MI).toFixed(1)} mi off the road` : ''}${p.kind === 'rest' ? '' : `<br>${esc(hoursAt(p, S.plan.sched.eta(p.d)).text)}`}</small></span><em>${miles(p.d - S.d)}</em></button>`).join('')
      + (q.busy ? '<p class="dim">Looking for more…</p>' : q.list.length ? '' : `<p>${esc(q.error ?? 'Nothing listed as open in the next 60 miles.')}</p>`);
    box.querySelectorAll('[data-q]').forEach(b => b.onclick = () => takeStop(q.list[+b.dataset.q], q.kind));
  },
  home(box) {
    const near = p => S.gps ? P.haversine([S.gps.lon, S.gps.lat], [p.lon, p.lat]) : 0, spots = places.filter(p => p.like > 0 && near(p) > 800).sort((a, b) => near(a) - near(b)).slice(0, 6), v = S.past, last = v?.list[0];
    const big = (k, icon, t, sub) => `<button class="row" data-h="${k}"><span class="ic">${icon}</span><span class="grow"><b>${t}</b><small>${sub}</small></span><span class="t">›</span></button>`;
    box.innerHTML = (S.days?.days.length ? big('days', '🛣️', 'Your trip', `${esc(S.days.name || 'In progress')} · pick a stage to drive`) : '') + big('to', '🔎', 'Where to?', 'Search, and compare the weather each way')
      + (spots.length ? `<div class="chips">${spots.map((p, i) => `<button data-spot="${i}">${esc(p.name)}</button>`).join('')}</div>` : '')
      + big('rec', '<i class="dot"></i>', S.rec ? 'Finish recording' : 'Record as you go', S.rec ? 'Turn what you\'ve driven into a trip' : 'No plan needed. Just drive, and it becomes a trip')
      + (last ? big('back', '↩️', `Drive back: ${esc(last.name)}`, 'The same roads the other way, with your stops') : '') + big('past', '🗂️', 'Past trips', v ? (v.list.length ? `${v.list.length} to look back on, or drive again` : 'They\'ll show up here when you finish one') : 'Loading…') + big('saved', '⭐', 'Saved routes', 'See which day has the best weather for one');
    const go = { days: () => openTab('days'), to: () => { draft = { from: null, to: null, stops: [] }; openTab('plan'); search($('sheetBody'), 'to'); }, rec: () => record(!S.rec), back: () => { openTab('home'); copyTrip(last, true); }, past: () => openTab('past'), saved: () => { S.look = null; openTab('saved'); } };
    box.querySelectorAll('[data-h]').forEach(b => b.onclick = () => go[b.dataset.h]()); if (!v) loadPast();
    box.querySelectorAll('[data-spot]').forEach(b => b.onclick = () => { const { name, lon, lat } = spots[+b.dataset.spot]; draft = { from: null, to: { name, lon, lat }, stops: [] }; if (S.gps) compare(hereOr(null), draft.to, []); else openTab('plan'); });
  },
  review(box) {
    if (S.open?.fav) return favForm(box, S.open); const x = S.review; if (!x) return; const when = t => new Date(t * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }), all = x.days.flatMap(d => d.stops.map(s => ({ d, s }))), maybe = all.filter(a => a.s.maybe).length, favs = all.map(a => L.favOf(places, a.s));
    const row = ({ d, s }, i) => `<div class="row"><input type="checkbox" data-keep="${i}" ${s.on ? 'checked' : ''} aria-label="Keep ${esc(s.name)}"><button class="bare grow" data-stop="${i}" aria-expanded="${x.open === s.id}"><b>${esc(s.name)}</b><small>${[s.missed ? 'Planned, but you drove past' : s.maybe && (s.sec >= 480 ? 'Wasn\'t in your plan' : s.aside ? 'Pulled off briefly' : 'Short, maybe traffic'), s.town && !s.name.includes(s.town.split(',')[0]) && esc(s.town), s.t && when(s.t), s.t && span(Math.max(60, s.sec))].filter(Boolean).join(' · ')}</small></button><button class="star" data-star="${i}" aria-label="${favs[i] ? 'Your notes on' : 'Save'} ${esc(s.name)}" aria-pressed="${!!favs[i]}">${favs[i] ? (favs[i].like < 0 ? '👎' : '★') : '☆'}</button></div>${x.open === s.id ? `<div class="edit"><input id="rvName" maxlength="60" aria-label="Name" value="${esc(s.name)}"><div class="chips"><button id="rvSave">Save name</button><button id="rvNear">${x.near ? 'Nearby:' : 'What\'s here?'}</button>${(x.near ?? []).map((n, k) => `<button data-near="${k}">${esc(n.name)}</button>`).join('')}</div></div>` : ''}`;
    let i = 0; box.innerHTML = `<p>${maybe ? `Checked ones are part of the trip if you drive it again. The rest are just remembered. Star a place to keep it for any trip.` : 'Checked ones are part of the trip if you drive it again. Star a place to keep it for any trip.'}</p>` + x.days.map(d => `<h3>${esc(d.from)} → ${esc(d.to)}</h3>${d.stops.map(s => row({ d, s }, i++)).join('') || '<p class="dim">No stops found.</p>'}`).join('') + '<button class="primary" id="rvDone">Done</button>';
    const send = (a, b) => api('/api/past', { do: 'mark', id: x.id, day: a.d.id, stop: a.s.id, ...b }, 12e3).then(() => { Object.assign(a.s, b); renderTab(); }, e => { notice(`That didn't save: ${e.message}`); renderTab(); });
    box.querySelectorAll('[data-keep]').forEach(c => c.onchange = () => { c.blur(); send(all[+c.dataset.keep], { on: c.checked }); }); box.querySelectorAll('[data-stop]').forEach(b => b.onclick = () => { const s = all[+b.dataset.stop].s; x.open = x.open === s.id ? null : s.id; x.near = null; renderTab(); });
    box.querySelectorAll('[data-star]').forEach(b => b.onclick = () => { const k = +b.dataset.star; x.at = $('sheet').scrollTop; S.open = { fav: favs[k] ?? newPlace(all[k].s), isNew: !favs[k] }; renderTab(); $('sheet').scrollTop = 0; }); if (x.at) { const y = x.at; x.at = 0; requestAnimationFrame(() => { $('sheet').scrollTop = y; }); }
    box.querySelector('#rvDone').onclick = () => openTab('review'); const cur = all.find(a => a.s.id === x.open), q = box.querySelector('#rvName'); if (!cur || !q) return; const name = n => { if (!n.trim()) return; document.activeElement?.blur(); x.open = null; send(cur, { name: n.trim() }); };
    box.querySelector('#rvSave').onclick = () => name(q.value); box.querySelectorAll('[data-near]').forEach(b => b.onclick = () => name(x.near[+b.dataset.near].name));
    box.querySelector('#rvNear').onclick = async e => { e.target.textContent = 'Looking…'; try { x.near = (await api('/api/around', { lon: cur.s.lon, lat: cur.s.lat }, 12e3)).results; if (!x.near.length) notice('Nothing named within a few hundred yards.'); } catch { notice('Can\'t look that up right now.'); } if (S.tab === 'review') renderTab(); };
  },
  past(box) {
    const v = S.past; if (!v) { box.innerHTML = '<p>Loading…</p>'; loadPast(); return; }
    box.innerHTML = v.list.map(x => `<button class="row" data-past="${x.id}"><span class="ic">${x.recorded ? '<i class="dot"></i>' : '🏁'}</span><span class="grow"><b>${esc(x.name)}</b><small>${new Date(x.start * 1000).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} · ${miles(x.dist)}${x.days > 1 ? ` · ${x.days} stages` : ''}</small></span><span class="t">›</span></button>`).join('') || '<p>Nothing here yet. A trip moves here when you finish it.</p>';
    const p = document.createElement('button'); p.className = 'wide'; p.textContent = '🛂 Passport: places you\'ve been'; p.onclick = () => openTab('passport'); box.append(p); box.querySelectorAll('[data-past]').forEach(b => b.onclick = () => showPast(b.dataset.past));
  },
  record(box) {
    if (!S.rec) { box.innerHTML = '<p>Drive without a plan. When you finish, the app works out your route, your stops and your days, and keeps it as a trip you can drive again.</p><button class="primary" id="rGo">Start recording</button>'; box.querySelector('#rGo').onclick = () => record(true); return; }
    box.innerHTML = `<p><b>${miles(Math.max(0, used.odoM - (S.rec.odo ?? used.odoM)))}</b> in ${span(now() - S.rec.start)}. Keep the screen open while you drive.</p><button class="primary" id="rStop">Finish and save</button><button class="wide" id="rTo">Get directions somewhere</button><button class="wide" id="rNo">Throw it away</button>`;
    box.querySelector('#rStop').onclick = () => record(false); box.querySelector('#rTo').onclick = () => { draft = { from: null, to: null, stops: [] }; openTab('plan'); search($('sheetBody'), 'to'); };
    box.querySelector('#rNo').onclick = e => { const b = e.currentTarget; if (b.dataset.sure) pastDo({ do: 'discard' }).then(() => { if (!S.nav) lock?.release().catch(() => {}); openTab('record'); }, x => notice(x.message)); else { b.dataset.sure = 1; b.textContent = 'Throw away this recording?'; } };
  },
  saved(box) {
    if (S.look) return lookDetail(box, S.look);
    const v = S.savedList; if (!v) { box.innerHTML = '<p>Loading…</p>'; api('/api/saved', undefined, 10e3).then(j => { S.savedList = j; if (S.tab === 'saved') renderTab(); }, () => { box.innerHTML = '<p>Can\'t reach the laptop right now.</p>'; }); return; }
    const row = x => `<button class="row" data-look="${x.id}"><span class="grow"><b>${esc(x.name)}</b><small>${miles(x.dist)} · ${span(x.dur)} driving · ${x.stops} stop${x.stops === 1 ? '' : 's'}</small></span><span class="t">›</span></button>`;
    // Once driving has started the route gets trimmed, so it can't be written over the original.
    const orig = route() && !S.trip.kept && v.trips.find(x => x.id === S.trip.tpl);
    box.innerHTML = '<p>Keep a trip\'s route and stops, then see which day looks best for driving it again.</p>' + (v.trips.map(row).join('') || '<p class="dim">Nothing saved yet.</p>')
      + (orig ? `<h3>Changes to the current trip</h3><p class="dim"><small>This is a copy of ${esc(orig.name)}. The original stays as it was unless you save over it.</small></p><button class="wide" id="sOver">Save changes to ${esc(orig.name)}</button>` : '')
      + (route() ? `<h3>${orig ? 'Or save it as a new trip' : 'Save the current trip'}</h3><input id="sName" maxlength="60" aria-label="Name for this trip" value="${esc(`${S.trip.from?.name ?? 'Start'} to ${S.trip.to.name}`)}"><button class="primary" id="sSave">Save this trip</button>${S.nav && S.d > 5000 ? '<p class="dim"><small>If you\'ve changed course since starting, the full trip as you began it is under Recent.</small></p>' : ''}` : '')
      + (v.recent.length ? `<details><summary>Recent (${v.recent.length})</summary><p class="dim"><small>Trips you drove or replaced without saving. The last 20 always stay. Older ones go away after 6 months.</small></p>${v.recent.map(row).join('')}</details>` : '');
    const ov = box.querySelector('#sOver'); if (ov) ov.onclick = () => { if (!ov.dataset.sure) { ov.dataset.sure = 1; ov.textContent = `Replace the saved ${orig.name}?`; return; } api('/api/saved', { do: 'save', over: orig.id, trip: S.trip }, 15e3).then(j => { S.savedList = j; notice(`${orig.name} updated.`); renderTab(); }, e => notice(`That didn't save: ${e.message}`)); };
    box.querySelectorAll('[data-look]').forEach(b => b.onclick = () => openLook([...v.trips, ...v.recent].find(x => x.id === b.dataset.look)));
    const s = box.querySelector('#sSave'); if (s) s.onclick = () => api('/api/saved', { do: 'save', name: box.querySelector('#sName').value, trip: S.trip }, 15e3).then(j => { S.savedList = j; notice('Trip saved.'); document.activeElement?.blur(); renderTab(); }, e => notice(`That didn't save: ${e.message}`));
  },
  days(box) {
    const v = S.days; if (!v) { box.innerHTML = '<p>Loading…</p>'; loadDays().then(() => { if (!S.days && S.tab === 'days') box.innerHTML = '<p>Can\'t reach the laptop right now.</p>'; }); return; }
    const T = (t, off) => t ? new Date((t + (off ?? -new Date().getTimezoneOffset() * 60)) * 1000).toLocaleString([], { timeZone: 'UTC', weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '?', end = v.days.at(-1), hours = d => [...new Set([5, 6, 7, 8, 9, 10, 11, 12, d.wake])].sort((a, b) => a - b).map(h => `<option value="${h}" ${h === d.wake ? 'selected' : ''}>${Math.floor((h + 11) % 12) + 1}${h % 1 ? `:${String(Math.round(h % 1 * 60)).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}</option>`).join('');
    const total = v.days.reduce((a, d) => a + d.dist, 0), dayRow = (d, i) => `<div class="day ${d.state} s${d.sev ?? 0}"><span class="ic">${DAY_ICON[d.state]}</span><div class="grow"><b>${esc(d.from)} → ${esc(d.to)}</b><small>Stage ${i + 1}${d.state === 'now' ? ' · now' : ''}</small><small>${[miles(d.dist), d.state === 'done' ? d.end && `arrived ${T(d.end)}` : d.state === 'now' ? `arrive about ${T(d.end)}` : `${T(d.start, d.off)} to ${T(d.end, d.endOff)}`, d.stops && `${d.stops} stop${d.stops === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</small>${d.state === 'next' ? `<small>${d.sev === null ? 'No forecast yet' : d.sev < 1 ? 'Clear road expected' : `${d.worst.icon} ${esc(d.worst.text)}${d.worst.town ? ` near ${esc(d.worst.town)}` : ''}`}</small>` : ''}${d.gap ? `<small>Starts ${miles(d.gap)} from where stage ${i} ends</small>` : ''}
      ${d.state === 'next' ? `<label class="f">Leave at<select data-wake="${d.id}">${hours(d)}</select></label><div class="chips"><button data-work="${d.id}">Plan this stage</button>${i === v.cur + 1 && !S.nav && !S.editDay ? `<button data-start="${d.id}">Drive this next</button>` : ''}<button data-drop="${d.id}" aria-label="Remove stage ${i + 1}">Remove</button></div>` : ''}${d.state === 'now' && !d.end ? '' : ''}</div></div>`;
    box.innerHTML = (S.editDay ? `<p>You're planning ${esc(S.editDay.label)}.</p><button class="primary" id="dBack">Back to the current stage</button>` : '') + (v.days.length ? `<p><b>Stage ${v.cur + 1} of ${v.days.length}</b> · ${miles(total)} in all${end.end ? ` · ${esc(end.to)} about ${T(end.end, end.endOff)}` : ''}</p>${v.days.map(dayRow).join('')}` : '<p>Split a long trip into stages. The route you have now becomes stage 1.</p>')
      + (route() && !S.editDay ? `<h3>Add a stage</h3><button class="wide" id="dAdd">Choose where to go next</button>${S.savedList?.trips.length ? `<label class="f">Or a saved route<select id="dSaved"><option value="">Choose</option>${S.savedList.trips.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>` : ''}${v.days.length && v.days[v.cur]?.state === 'now' && !S.nav ? '<button class="wide" id="dDone">I\'m done with this stage</button>' : ''}` : '');
    if (E.finished(v)) { const p = document.createElement('button'); p.className = 'wide'; p.textContent = '🏁 See how the trip added up'; p.onclick = () => { openTab('days'); finishLine(); }; box.prepend(p); }
    if (v.days.length && !S.nav && !S.editDay) box.append(putAway());
    { const p = document.createElement('button'); p.className = 'wide'; p.textContent = '🛂 Passport: places you\'ve been'; p.onclick = () => openTab('passport'); box.append(p); }
    const q = s => box.querySelector(s), all = (s, f) => box.querySelectorAll(s).forEach(f), n = id => `stage ${v.days.findIndex(d => d.id === id) + 1}`, go = b => daySend(b).then(() => { if (S.tab === 'days') renderTab(); }, e => notice(`That didn't work: ${e.message}`));
    all('[data-wake]', s => s.onchange = () => { s.blur(); go({ do: 'wake', id: s.dataset.wake, wake: +s.value }); }); all('[data-work]', b => b.onclick = () => workOn(b.dataset.work, n(b.dataset.work))); all('[data-start]', b => b.onclick = () => startDay(b.dataset.start, n(b.dataset.start).replace('s', 'S')));
    all('[data-drop]', b => b.onclick = () => { if (b.dataset.sure) go({ do: 'drop', id: b.dataset.drop }); else { b.dataset.sure = 1; b.textContent = 'Remove it?'; } });
    if (q('#dBack')) q('#dBack').onclick = backToToday; if (q('#dDone')) q('#dDone').onclick = () => go({ do: 'done', id: v.days[v.cur].id }); if (q('#dAdd')) q('#dAdd').onclick = () => { S.tab = null; openTab('plan'); $('sheetBody').querySelector('[data-pick=leg]')?.click(); };
    if (q('#dSaved')) q('#dSaved').onchange = e => { if (e.target.value) { e.target.blur(); go({ do: 'add', saved: e.target.value }); } }; if (!S.savedList) api('/api/saved', undefined, 10e3).then(j => { S.savedList = j; if (S.tab === 'days') renderTab(); }, () => {});
  },
  fuel(box) {
    const v = S.fuel, f = S.fill ??= savedFill() ?? newFill(); if (!v) { box.innerHTML = '<p>Loading…</p>'; loadFuel().then(ok => { if (S.tab === 'fuel') ok ? renderTab() : box.innerHTML = '<p>Can\'t reach the laptop right now.</p>'; }); return; }
    const all = v.list.concat(fuelQ.filter(q => !v.list.some(x => x.id === q.id))), names = [...new Set([...all].sort((a, b) => b.t - a.t).map(e => e.trip))], cur = S.fuelTrip ?? v.trip, log = F.fillGaps(all.filter(e => e.trip === cur), { tank: S.set.tank }).sort((a, b) => b.t - a.t), s = F.summary(log), ab = (on, x) => x && (on ? `≈ ${x}` : x), seg = new Map(F.tanks(log).map(x => [x.id, x]));
    const money = x => `$${x.toFixed(2)}`, when = t => new Date(t * 1000).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), num = (k, l, step) => `<label class="f">${l}<input data-f="${k}" type="number" inputmode="decimal" step="${step}" value="${f[k] ?? ''}"></label>`, at = e => e.town || e.name || when(e.t), localTime = t => { const d = new Date(t * 1000); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
    box.innerHTML = `<p class="dim">Fill the tank each time, then snap the pump and the odometer. The second fill-up gives your first mileage.</p>
      <div class="snap">${[['pump', 'Pump', f.pump], ['odo', 'Odometer', f.odoPic]].map(([k, l, ok]) => `<div><button type="button" class="wide" data-shoot="${k}" aria-label="Take a photo of the ${l.toLowerCase()}">📷 ${l}${ok ? ' ✓' : ''}</button><label class="wide pick">Choose a photo<input type="file" accept="image/*" data-snap="${k}" aria-label="Choose a saved photo of the ${l.toLowerCase()}"></label></div>`).join('')}</div>
      <p id="snapNote" role="status">${esc(f.note ?? '')}</p>
      ${f.photos?.length ? `<div class="pics">${f.photos.map(p => `<a href="/photo/${p}.jpg" target="_blank" rel="noopener"><img src="/photo/${p}.jpg" alt="${/odo$/.test(p) ? 'Odometer' : 'Pump'} photo, opens full size" loading="lazy"></a>`).join('')}</div><p class="dim"><small>Compare these with the numbers below. Tap a photo to zoom in.</small></p>` : ''}
      ${num('gal', 'Gallons', '0.001')}${num('price', 'Price per gallon', '0.001')}${num('total', 'Total paid', '0.01')}${num('odo', 'Odometer', '1')}
      <label class="f">Where<input id="fWhere" maxlength="60" placeholder="${f.t || f.edit ? 'Town' : 'Filled in when driving'}" value="${esc(f.town ?? '')}"></label><label class="f">When<input type="datetime-local" id="fWhen" value="${localTime(f.t ?? now())}"></label><label class="f">Tank<select id="fFull"><option value="1" ${f.full ? 'selected' : ''}>Filled up</option><option value="0" ${f.full ? '' : 'selected'}>Only part way</option></select></label>
      <button class="primary" id="fSave">${f.edit ? (f.check ? 'Numbers are right, save' : 'Save changes') : 'Add to log'}</button>${!f.edit && f.photos?.length ? '<button class="wide" id="fLater">Save now, check later</button>' : ''}${f.edit ? '<button class="wide" id="fDrop">Delete this fill-up</button><button class="wide" id="fNew">Cancel</button>' : ''}
      <h3>${esc(cur || 'This trip')}</h3>${s ? `<div class="stats">${[[ab(s.est.mpg, s.mpg && s.mpg.toFixed(1)), 'miles per gallon'], [ab(s.est.covered, s.covered && Math.round(s.covered).toLocaleString()), 'miles'], [ab(s.est.bought, s.bought && s.bought.toFixed(1)), 'gallons bought'], [ab(s.est.spent, s.spent && money(s.spent)), 'spent on gas'], [ab(s.est.spent, s.avg && money(s.avg)), 'average a gallon'], [ab(s.est.spent || s.est.mpg, s.perMile && `${(s.perMile * 100).toFixed(1)}¢`), 'a mile'], [s.driving && span(s.driving), 'driving'], [s.to > s.from && span(s.to - s.from), 'first to last fill-up']].filter(x => x[0]).map(([a, b]) => `<div><b>${a}</b><small>${b}</small></div>`).join('')}</div>
      ${s.est.fills ? `<p class="dim"><small>≈ means estimated: ${s.est.fills} of ${s.fills} fill-ups had something missing. ${s.est.mpg ? 'Mileage gets solid once two fill-ups in a row have both photos.' : `Mileage is measured, over ${Math.round(s.miles).toLocaleString()} miles.`}</small></p>` : ''}${s.unknown ? `<p class="dim"><small>${s.unknown} fill-up${s.unknown > 1 ? 's don\'t' : ' doesn\'t'} have enough to estimate gallons yet, so the totals are low.</small></p>` : ''}
      ${s.low && s.low !== s.high ? `<p>Cheapest gas: ${money(s.low.price)} (${esc(at(s.low))}). Most expensive: ${money(s.high.price)} (${esc(at(s.high))}).</p>` : ''}${s.best && s.best !== s.worst ? `<p>Best tank: ${s.best.mpg.toFixed(1)} mpg, into ${esc(at(s.best.to))}. Worst: ${s.worst.mpg.toFixed(1)}, into ${esc(at(s.worst.to))}.</p>` : ''}` : '<p class="dim">No fill-ups yet.</p>'}
      ${log.map(e => { const x = seg.get(e.id); return `<button class="row" data-fill="${e.id}"><span class="grow"><b>${esc(e.synth ? 'Probably a missed fill-up' : e.town || e.name || when(e.t))}</b><small>${[ab(e.synth, when(e.t)), ab(e.est.gal, e.gal && `${e.gal.toFixed(e.est.gal ? 1 : 2)} gal`), ab(e.est.price, e.price && `${money(e.price)}/gal`), ab(e.est.odo, e.odo && `${e.odo.toLocaleString()} mi`), !e.full && 'part fill', e.check && '👀 check the numbers', fuelQ.some(q => q.id === e.id) && 'waiting to send'].filter(Boolean).join(' · ')}</small></span><span class="t">${x && !e.est.gal ? `${ab(x.est, x.mpg.toFixed(1))}<small>mpg</small>` : ''}</span></button>`; }).join('')}
      ${names.length > 1 ? `<h3>Other trips</h3><div class="chips">${names.map(n => `<button data-ft="${esc(n)}" aria-pressed="${n === cur}">${esc(n || 'First log')}</button>`).join('')}</div>` : ''}
      <h3>Start a new log</h3><input id="fTrip" maxlength="60" placeholder="Name, like Westbound December" aria-label="Name for the new log"><button class="wide" id="fStart">Start new log</button><p class="dim"><small>Photos are read on your laptop and kept there. Check the numbers before saving: glare and digital displays can fool it. Missed one? Save what you have, and the rest is estimated.</small></p>`;
    const q = x => box.querySelector(x), set = (k, val) => { f[k] = val === '' ? null : +val; };
    box.querySelectorAll('[data-f]').forEach(i => { i.oninput = () => set(i.dataset.f, i.value); i.onchange = () => { const c = F.cleanFill(f); if (c) for (const k of ['gal', 'price', 'total']) if (!f[k] && c[k]) { f[k] = c[k]; q(`[data-f=${k}]`).value = c[k]; } }; });
    box.oninput = box.onchange = box.onclick = () => { if (S.tab === 'fuel') setTimeout(keepDraft); };
    box.querySelectorAll('[data-snap]').forEach(i => { i.onclick = () => keepDraft(true); i.onchange = () => i.files[0] && snap(f, i.dataset.snap, i.files[0]); }); box.querySelectorAll('[data-shoot]').forEach(b => b.onclick = () => shoot(f, b.dataset.shoot));
    q('#fWhere').oninput = e => { f.town = e.target.value; };
    q('#fWhen').onchange = e => { const t = new Date(e.target.value) / 1000; if (t) f.t = t; }; q('#fFull').onchange = e => { f.full = e.target.value === '1'; };
    q('#fSave').onclick = () => { f.check = false; saveFill(f); }; const lt = q('#fLater'); if (lt) lt.onclick = () => { f.check = true; saveFill(f); }; if (f.edit) { q('#fNew').onclick = () => { S.fill = null; keepDraft(); renderTab(); }; q('#fDrop').onclick = e => { const b = e.currentTarget; if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Delete it?'; return; } fuelQ = fuelQ.filter(x => x.id !== f.id); keepQ(); api('/api/fuel', { do: 'drop', id: f.id }, 15e3).then(j => { S.fuel = j; S.fill = null; keepDraft(); renderTab(); }, () => notice('Can\'t reach the laptop. Try again.')); }; }
    box.querySelectorAll('[data-fill]').forEach(b => b.onclick = () => { const e = all.find(e => e.id === b.dataset.fill), g = log.find(e => e.id === b.dataset.fill); S.fill = e ? { ...e, edit: true } : { ...newFill(), t: g.t, trip: cur, note: 'Fill in what you remember. Anything left blank is estimated.' }; renderTab(); $('sheet').scrollTop = 0; });
    box.querySelectorAll('[data-ft]').forEach(b => b.onclick = () => { S.fuelTrip = b.dataset.ft; renderTab(); });
    q('#fStart').onclick = () => { const name = q('#fTrip').value.trim(); if (!name) return q('#fTrip').focus(); api('/api/fuel', { do: 'trip', name }, 15e3).then(j => { S.fuel = j; S.fuelTrip = null; document.activeElement?.blur(); renderTab(); }, () => notice('Can\'t reach the laptop. Try again.')); };
  },
  share(box) {
    const v = S.share, to = S.shareTo && (S.shareTo === 'all' || v?.list.some(s => s.id === S.shareTo)) ? S.shareTo : v?.list.length === 1 ? v.list[0].id : 'all';
    if (!v) { box.innerHTML = '<p>Can\'t reach the laptop right now.</p>'; loadShares().then(() => S.share && renderTab()); return; }
    const who = id => v.list.find(s => s.id === id)?.who ?? '', till = s => `ends ${new Date(s.until * 1000).toLocaleString([], s.until - now() > 6 * 86400 ? { month: 'short', day: 'numeric' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
    const tipButtons = m => { if (m.status) return `<small>${m.status === 'added' ? '✅ Added to the trip' : 'Turned down (they aren\'t told)'}</small>`; const w = tipPlace(m).where; return w === 'near' ? `<span class="chips"><button data-tip="${m.id}">See detour</button><button data-no="${m.id}">No thanks</button></span>` : `<small>${w === 'away' ? 'Not on this route. Saved for later.' : 'Already passed on this route.'}</small>`; };
    const msgs = v.msgs.filter(m => to === 'all' || m.share === to).slice(-30);
    const chat = v.list.length > 0 && S.shareView !== 'links', left = v.list.filter(s => s.on).length;
    box.innerHTML = (v.list.length ? `<div class="seg"><button data-view="chat" aria-pressed="${chat}">💬 Chat${!chat && unread() ? ` · ${unread()} new` : ''}</button><button data-view="links" aria-pressed="${!chat}">${linksLabel(left)}</button></div>` : '')
      + (chat ? `${v.list.length > 1 ? `<div class="chips">${[['all', 'Everyone'], ...v.list.map(s => [s.id, s.who])].map(([id, l]) => `<button data-to="${id}" aria-pressed="${to === id}">${esc(l)}</button>`).join('')}</div>` : ''}
      <div class="msgs">${msgs.map(m => `<p class="${m.me ? 'mine' : ''}"><small>${esc(m.me ? `You to ${who(m.share)}` : who(m.share))} · ${clock(m.t, S.nav ? S.d : 0)}</small>${esc(m.text)}${m.tip ? tipButtons(m) : ''}</p>`).join('') || '<p class="dim">Nothing yet.</p>'}</div>
      <div class="chips">${['❤️', '👍', '😂', 'Thanks!', 'Driving, talk later', 'Stopped for a bit'].map(t => `<button data-say="${t}">${t}</button>`).join('')}</div>
      <input id="sayText" maxlength="280" placeholder="Message ${to === 'all' ? 'everyone' : esc(who(to))}" aria-label="Message" value="${esc(S.sayDraft ?? '')}"><button class="wide" id="sayGo">Send</button>` : (v.list.length ? '' : '<p>Send friends a link to follow your trip. They see where you are, where you\'ve been, your route and stops, and the weather and hazards ahead. They can send you messages. They don\'t need an account, and can\'t change anything.</p>')
      + `${v.list.map(s => `<div class="row"><span class="grow"><button class="who" data-who="${s.id}" aria-label="Rename ${esc(s.who)}"><b>${esc(s.who)}</b> ✏️</button><small>${till(s)} · ${s.on ? '<span class="on-now">● watching now</span>' : s.seen ? now() - s.seen < 90 ? 'just left' : `last looked ${span(now() - s.seen)} ago` : 'not opened yet'}</small></span><button data-link="${s.id}">Send link</button><button data-stop="${s.id}" aria-label="Stop sharing with ${esc(s.who)}">Stop</button></div><div class="chips"><button data-show="exact" data-for="${s.id}" aria-pressed="${s.exact}">${s.exact ? '✓ ' : ''}Exact spot</button><button data-show="speed" data-for="${s.id}" aria-pressed="${s.speed}">${s.speed ? '✓ ' : ''}Speed</button></div>`).join('') || ''}
      <h3>New link</h3><label class="f">For<input id="newWho" maxlength="30" placeholder="Friend's name" value="${esc(S.whoDraft ?? '')}"></label><label class="f">Lasts<select id="newFor">${[[24, '1 day'], [72, '3 days'], [168, '1 week'], [0, '2 months']].map(([h, l]) => `<option value="${h}" ${h === (S.linkDraft?.hours ?? 72) ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="f">When I'm parked<select id="newExact"><option value="1" ${(S.linkDraft ?? v.picks).exact ? 'selected' : ''}>Show the exact spot</option><option value="0" ${(S.linkDraft ?? v.picks).exact ? '' : 'selected'}>Show only the area</option></select></label><label class="f">My speed<select id="newSpeed"><option value="1" ${(S.linkDraft ?? v.picks).speed ? 'selected' : ''}>Show it</option><option value="0" ${(S.linkDraft ?? v.picks).speed ? '' : 'selected'}>Don't show it</option></select></label><button class="primary" id="newLink">Make a link</button>
      <h3>What friends see</h3><label class="f">Your name<input id="myName" maxlength="30" value="${esc(v.name)}" placeholder="Your friend"></label>
      ${v.been ? '<button class="wide" id="forget">Clear where I\'ve been</button>' : ''}
      <p class="dim"><small>Friends see your whole route, your stops and where you've been. Without "Exact spot", they only see the area once you've been parked 10 minutes, and overnight stops show just the town. Anyone with a link can use it, so make one per person. "Stop" ends a link at once and deletes its messages.</small></p>`);
    box.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { S.shareView = b.dataset.view; renderTab(); $('sheet').scrollTop = 0; });
    const act = async (b, then) => { try { gotShares(await api('/api/shares', b, 15e3)); document.activeElement?.blur(); then?.(); renderTab(); } catch (e) { notice(`That didn't go through: ${e.message}`); } };
    const q = s => box.querySelector(s), all = (s, f) => box.querySelectorAll(s).forEach(f), put = (text, then) => act({ do: 'say', id: to, text }, then);
    all('[data-to]', b => b.onclick = () => { S.shareTo = b.dataset.to; renderTab(); }); all('[data-say]', b => b.onclick = () => put(b.dataset.say)); all('[data-link]', b => b.onclick = () => sendLink(v.list.find(s => s.id === b.dataset.link)));
    all('[data-stop]', b => b.onclick = () => { if (b.dataset.sure) act({ do: 'stop', id: b.dataset.stop }); else { b.dataset.sure = 1; b.textContent = 'Sure?'; } });
    all('[data-tip]', b => b.onclick = () => { const x = tipPlace(v.msgs.find(m => m.id === +b.dataset.tip)); if (x.where === 'near') { loadHours([x.p]); openStop(x.p, x.p.min); } }); all('[data-no]', b => b.onclick = () => tipStatus(+b.dataset.no, 'no').then(() => renderTab()));
    if (q('#sayGo')) { q('#sayText').oninput = e => { S.sayDraft = e.target.value; }; q('#sayGo').onclick = () => S.sayDraft?.trim() && put(S.sayDraft, () => { S.sayDraft = ''; }); }
    all('[data-show]', b => b.onclick = () => act({ do: 'show', id: b.dataset.for, [b.dataset.show]: b.getAttribute('aria-pressed') !== 'true' }));
    all('[data-who]', b => b.onclick = () => { const i = document.createElement('input'), s = v.list.find(s => s.id === b.dataset.who); i.maxLength = 30; i.value = s.who; i.setAttribute('aria-label', 'Friend\'s name'); i.onkeydown = e => { if (e.key === 'Enter') i.blur(); }; i.onblur = () => { const who = i.value.trim(); if (who && who !== s.who) act({ do: 'rename', id: s.id, who }); else i.replaceWith(b); }; b.replaceWith(i); i.focus(); i.select(); });
    // Saved without redrawing: a redraw here would wipe a half-typed name, or swallow the tap on "Make a link".
    const quiet = b => api('/api/shares', { do: 'set', ...b }, 15e3).then(gotShares).catch(e => notice(`That didn't go through: ${e.message}`));
    if (q('#newLink')) { all('#newFor, #newExact, #newSpeed', s => s.onchange = () => { S.linkDraft = { hours: +q('#newFor').value, exact: q('#newExact').value === '1', speed: q('#newSpeed').value === '1' }; }); q('#newWho').oninput = e => { S.whoDraft = e.target.value; }; q('#newLink').onclick = () => { const who = q('#newWho').value.trim(); if (!who) { q('#newWho').focus(); return notice('Add your friend\'s name first.'); } act({ do: 'add', who, hours: +q('#newFor').value, exact: q('#newExact').value === '1', speed: q('#newSpeed').value === '1' }, () => { S.whoDraft = ''; S.linkDraft = null; sendLink(S.share.list.at(-1)); }); }; q('#myName').onchange = e => quiet({ name: e.target.value }); const fg = q('#forget'); if (fg) fg.onclick = () => { if (fg.dataset.sure) act({ do: 'forget' }); else { fg.dataset.sure = 1; fg.textContent = 'Clear the trail and past stops?'; } }; }
    if (chat || !v.list.length) { msgSeen = Math.max(msgSeen, v.msgs.at(-1)?.id ?? 0); localStorage.setItem('msgSeen', msgSeen); $('bMenu').classList.toggle('dot', unread() > 0); }
    const m = q('.msgs'); if (m) m.scrollTop = 1e9;
  },
  stories(box) {
    const left = tales.list.filter(x => x.d > S.d || !S.nav), gone = tales.list.filter(x => S.nav && x.d <= S.d), row = x => `<details class="story"><summary><b>${esc(x.s.title)}</b><small>${esc(x.s.place)} · ${S.nav && x.d > S.d ? `${miles(x.d - S.d)} ahead · ` : ''}${Math.max(1, Math.round(T.length(x.s) / 60))} min${tales.told.has(x.s.id) ? ' · told' : ''}</small></summary>${[...x.s.text, ...(x.s.more ?? [])].map(t => `<p data-mute>${esc(t)}</p>`).join('')}<small>Sources: ${x.s.src.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join(', ')}. Checked ${esc(x.s.checked)}.</small></details><div class="chips"><button type="button" data-tell="${esc(x.s.id)}">▶ Play</button>${x.s.stop && x.d > S.d ? `<button type="button" data-halt="${esc(x.s.id)}">Stop at ${esc(x.s.stop.name)}</button>` : ''}</div>`;
    const opened = new Set([...box.querySelectorAll('details[open]')].map(d => d.dataset.id)); 
    box.innerHTML = `<button class="wide" id="talesOn" aria-pressed="${!!S.set.stories}">${S.set.stories ? '🎧 Stories are on. Turn off' : '🎧 Turn stories on'}</button><p>Short stories about the places you pass. Directions and alerts always come first. ${talksFirst() ? 'Each story plays by itself just once.' : 'When one comes up, tap it to hear it.'}</p>${S.set.stories ? `<button class="wide" id="talesAuto">${S.set.autoplay ? 'Playing by themselves. Ask me first' : 'Asking first. Play by themselves'}</button>` : ''}${tales.quiet > now() ? `<button class="wide" id="talesBack">Quiet for ${span(tales.quiet - now())} more. Start again now</button>` : ''}`
      + (left.length ? `<h3>Coming up</h3>${left.map(row).join('')}` : '') + (gone.length ? `<h3>Behind you</h3>${gone.reverse().map(row).join('')}` : '') + (tales.list.length ? '' : '<p>No stories on this route yet.</p>');
    box.querySelectorAll('.story').forEach((d, i) => { d.dataset.id = String(i); d.open = opened.has(String(i)); });
    box.querySelector('#talesOn').onclick = () => { S.set.stories = S.set.stories ? 0 : 1; if (!S.set.stories && reading?.tale) stopReading(); unlockAudio(); saveSettings(); renderTab(); }; const au = box.querySelector('#talesAuto'); if (au) au.onclick = () => { S.set.autoplay = S.set.autoplay ? 0 : 1; saveSettings(); renderTab(); }; const b = box.querySelector('#talesBack'); if (b) b.onclick = () => { tales.quiet = 0; renderTab(); };
    const by = id => tales.list.find(x => x.s.id === id).s; box.querySelectorAll('[data-tell]').forEach(b => b.onclick = () => { openTab('stories'); tellTale(by(b.dataset.tell)); }); box.querySelectorAll('[data-halt]').forEach(b => b.onclick = () => stopAtTale(by(b.dataset.halt)));
  },
  passport(box) {
    const v = S.pass; if (!v || now() - v.at > 60 && !v.busy) { if (v) v.busy = true; api('/api/passport', undefined, 15e3).then(j => { S.pass = { ...j, at: now() }; }, () => { S.pass = { ...(v ?? {}), at: now(), busy: false, bad: true }; }).finally(() => { if (S.tab === 'passport') renderTab(); }); }
    if (!v?.trip) { box.innerHTML = v?.bad ? '<p>Can\'t reach the laptop right now.</p>' : '<p>Loading…</p>'; return; }
    const date = t => new Date(t * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' }), stamp = (x, on, under) => `<div class="stamp ${x.k}${on ? '' : ' ahead'}"><i>${x.icon}</i><b>${esc(x.n.replace(/ Reservation$/, ''))}</b><small>${under}</small></div>`;
    const count = l => { const n = k => l.filter(x => x.k === k).length, w = (c, one, many) => c ? `${c} ${c === 1 ? one : many}` : ''; return [w(n('state'), 'state', 'states'), w(n('city'), 'city', 'cities'), w(n('res'), 'reservation', 'reservations')].filter(Boolean).join(', '); };
    const { got, ahead } = v.trip, before = v.all.filter(x => !got.some(g => g.k === x.k && g.n === x.n && g.s === x.s) || x.times > 1);
    box.innerHTML = `<h3>This trip</h3><p><b>${got.length ? `So far: ${count(got)}.` : 'No stamps yet. A place counts after about a mile inside it.'}</b></p><div class="stamps">${got.map(x => stamp(x, 1, x.here ? 'here now' : date(x.t))).join('')}</div>`
      + (ahead.length ? `<h3>Still to come</h3><p>${count(ahead)}.</p><div class="stamps">${ahead.map(x => stamp(x, 0, 'to come')).join('')}</div>` : '')
      + `<h3>All trips</h3><p>${v.all.length ? `${count(v.all)}.${before.length ? '' : ' All of them from this trip, so far.'}` : 'Your collection starts with your first drive.'}</p>${before.length ? `<div class="stamps">${v.all.map(x => stamp(x, 1, x.times > 1 ? `${x.times} visits` : date(x.t))).join('')}</div>` : ''}<p class="dim"><small>States, state capitals, cities over 150,000 people, and reservations.</small></p>`;
  },
  whereami(box) {
    // The sheet redraws often while driving, so look again only when asked or after 2 miles.
    const g = S.gps, w = S.whereNow; if (!g) { box.innerHTML = '<p>Waiting for your location.</p>'; return; }
    const stale = !w || (!w.busy && P.haversine([w.lon, w.lat], [g.lon, g.lat]) > 2 * MI);
    if (stale) { const q = S.whereNow = { lon: g.lon, lat: g.lat, busy: true, v: w?.v }; api('/api/where', { lon: g.lon, lat: g.lat }, 30e3).then(v => { q.v = v; q.bad = false; }, () => { q.bad = true; }).finally(() => { q.busy = false; if (S.tab === 'whereami') renderTab(); }); }
    const c = S.whereNow, v = c.v, row = (n, t, d = '') => `<div class="src"><b>${n}</b><em>${t}</em>${d ? `<small>${d}</small>` : ''}</div>`, a = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>`, miss = k => v.failed.includes(k);
    if (!v) { box.innerHTML = c.bad ? '<p>Can\'t look this up right now.</p><button class="wide" id="whereAgain">Try again</button>' : '<p>Looking…</p>'; }
    else {
      const camp = { BLM: `Most BLM land allows free car camping, usually up to 14 days, unless it's posted closed. ${a('https://www.blm.gov/programs/recreation/camping', 'BLM camping rules')}`, USFS: 'Many national forests allow free car camping on certain roads. Check the forest\'s own rules.', BIA: 'Ask the tribe before camping or leaving the main road.', PVT: 'You need the owner\'s permission to camp.' }; camp.FS = camp.USFS; camp.UND = camp.PVT;
      box.innerHTML = [
        row('Place', v.city ? `${esc(v.city)}, ${esc(v.state ?? '')}` : `${v.state ? `${esc(v.state)}, ` : ''}outside city limits`, [v.county && esc(v.county), !v.city && v.town && `near ${esc(v.town)}`, v.state && 'United States'].filter(Boolean).join(' · ')),
        row('Reservation', v.reservation ? esc(v.reservation) : miss('reservation') ? 'Couldn\'t check' : 'Not on one', v.reservation ? 'Tribal law applies here. Rules on camping, fishing, alcohol, cannabis and photos can differ from the state\'s, so check with the tribe.' : ''),
        row('Who manages this land', v.land ? esc(v.land.name) : miss('land') ? 'Couldn\'t check' : 'Unknown', v.land ? camp[v.land.code] ?? 'Check the rules before camping.' : ''),
        row('Tribes who ceded this land', v.history.length ? v.history.map(h => `${h.tribes.map(t => a(`https://en.wikipedia.org/w/index.php?${new URLSearchParams({ search: t.replace(/,.*$/, '') })}`, esc(t))).join('; ')}`).join('<br>') : miss('history') ? 'Couldn\'t check' : 'No treaty record for this spot',
          `${v.history.map(h => h.link || h.year ? `Ceded${h.year ? ` in ${h.year}` : ''}. ${h.link ? `<span data-mute>${a(h.link, 'Read the treaty record')}</span>` : ''}` : '').filter(Boolean).join('<br>')}${v.history.length ? '<br>' : ''}From US government records of land cessions, which leave out many peoples. ${a('https://native-land.ca/', 'Native Land')} maps whose homelands overlap here.`),
      ].join('') + `${c.bad ? '<p class="dim"><small>Can\'t refresh right now, so this is from your last lookup.</small></p>' : ''}<button class="wide" id="whereLand" aria-pressed="${!!S.set.landMap}">${S.set.landMap ? 'Hide' : 'Show'} public land on the map</button>${S.set.landMap ? '<p class="dim"><small>Yellow is BLM, green is national forest, and orange is tribal land. The map can be off by a little, so signs and fences win.</small></p>' : ''}<button class="wide" id="whereAgain">${c.busy ? 'Looking…' : 'Look again'}</button>`;
    }
    if (v) { const p = document.createElement('button'); p.className = 'wide'; p.textContent = '🛂 Passport'; p.onclick = () => openTab('passport'); box.append(p); }
    const l = box.querySelector('#whereLand'), n = box.querySelector('#whereAgain'); if (l) l.onclick = () => { S.set.landMap = S.set.landMap ? 0 : 1; saveSettings(); showLand(); renderTab(); }; if (n) n.onclick = () => { if (!S.whereNow?.busy) { S.whereNow = { ...S.whereNow, lon: 0, lat: 0, busy: false }; renderTab(); } };
  },
  about(box) {
    const ago = t => !t ? 'Not loaded yet' : now() - t < 90 ? 'Updated just now' : `Updated ${span(now() - t)} ago`, link = (u, t) => `<a href="https://${u}" target="_blank" rel="noopener">${t}</a>`;
    const st = S.gps && P.nearestWind(air.list, S.gps, now()), eng = route()?.engine, w = S.workInfo, radar = frames.get(shown);
    const rows = [
      ['Map', '', `${link('openfreemap.org', 'OpenFreeMap')} © ${link('openmaptiles.org', 'OpenMapTiles')}, data from ${link('www.openstreetmap.org/copyright', 'OpenStreetMap')}. Drawn with ${link('maplibre.org', 'MapLibre')}.`],
      ['Forecast', ago(S.wxAt), `${link('open-meteo.com', 'Open-Meteo')}. Nearby stretches refresh about every 10 minutes, distant ones less often. The time shown is for the oldest part.`],
      ['Radar', !S.set.radar ? 'Turned off' : radar?.live ? ago(radar.at) : radar ? 'Showing a forecast' : 'Not loaded yet', `NOAA, by way of ${link('mesonet.agron.iastate.edu', 'Iowa State University')}. New images about every 5 minutes; future radar comes from NOAA's HRRR model.`],
      ['Official warnings', S.alertsStale ? 'Couldn\'t refresh. Showing the last known' : ago(S.alertsAt), `${link('www.weather.gov', 'National Weather Service')}.`],
      ['Wind now', st ? `Measured ${span(now() - st.t)} ago at ${esc(st.name)}` : 'No fresh station nearby, so using the forecast', `Weather stations, from the ${link('aviationweather.gov', 'Aviation Weather Center')}.`],
      ['Routes', eng ? `Current route: ${eng === 'valhalla' ? 'Valhalla' : 'OSRM (backup; may miss newer roads)'}` : '', `${link('valhalla.openstreetmap.de', 'Valhalla')} and ${link('project-osrm.org', 'OSRM')}, using OpenStreetMap roads. No live traffic.`],
      ['Speed limits', '', 'OpenStreetMap. Some are missing or out of date, so posted signs win.'],
      ['Road work', !w ? 'Not loaded yet' : `${ago(w.at)}${w.failed.length ? `. Not answering: ${esc(w.failed.join(', '))}` : ''}`, w?.states.length ? `State transportation departments. On this route: ${esc(w.states.join(', '))} only.` : 'State transportation departments. None on this route publish an open feed.'],
      ['Stops and opening hours', '', 'Rest areas: US Department of Transportation. Truck stops, gas, food and hours: OpenStreetMap, saved for up to two weeks. Holiday hours aren\'t known.'],
      ...Object.keys(DOT).map(st => [`${DOT[st]} road report`, S.reportInfo.at[st] ? ago(S.reportInfo.at[st]) : S.reportInfo.needKey.includes(st) ? 'Needs a free key (see Setup)' : S.reportInfo.states.includes(st) ? 'Not loaded yet' : 'Not on this route', `${link(new URL(DOT_LINK[st]).host, `${DOT[st]} DOT`)}. ${st === 'WY' ? 'I-80 only. ' : ''}Checked about every 7 minutes. Each section shows its own report time.`]),
      ['Interesting places', S.sightState || (S.sights.length ? `${S.sights.length} along this route` : ''), `OpenStreetMap, ${link('www.wikidata.org', 'Wikidata')} and Wikipedia (text under CC BY-SA). Atlas Obscura places are recognized through Wikidata, which links to them.`],
      ['Cities, reservations and land', '', `Boundaries: ${link('www.census.gov', 'US Census Bureau')}. Public land: ${link('www.blm.gov', 'Bureau of Land Management')}. Land cessions: ${link('www.fs.usda.gov', 'US Forest Service')}, from Charles Royce's maps of 1784 to 1894.`],
      ['Elevation', '', `${link('registry.opendata.aws/terrain-tiles', 'Terrain Tiles')} on AWS, built from USGS and other public surveys.`],
      ['Place search', '', `${link('photon.komoot.io', 'Photon')}, ${link('nominatim.org', 'Nominatim')} and ${link('www.geonames.org', 'GeoNames')}.`],
    ];
    box.innerHTML = rows.map(([n, t, d]) => `<div class="src"><b>${n}</b>${t ? `<em>${t}</em>` : ''}<small>${d}</small></div>`).join('');
  },
  settings(box) {
    box.innerHTML = `
      <label class="f">Miles on a full tank<select data-s="tank">${[150, 180, 200, 215, 230, 260, 300, 350, 400].map(v => `<option ${v === S.set.tank ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="f">Speed limit changes<select data-s="limitCalls">${[[1, 'Announce big changes'], [2, 'Only when it drops'], [0, 'Off']].map(([v, l]) => `<option value="${v}" ${v === S.set.limitCalls ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Animal alerts<select data-s="game">${[[1, 'At the worst places and times'], [0, 'Off']].map(([v, l]) => `<option value="${v}" ${v === S.set.game ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">State lines and welcomes<select data-s="borders">${[[1, 'Announce and celebrate'], [2, 'Also big cities and reservations'], [0, 'Off']].map(([v, l]) => `<option value="${v}" ${v === S.set.borders ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Stories and places ahead<select data-s="autoplay">${[[1, 'Play by themselves'], [0, 'Show them, tap to hear']].map(([v, l]) => `<option value="${v}" ${v === +S.set.autoplay ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Alert animations<select data-s="fun">${[[1, 'On'], [0, 'Off']].map(([v, l]) => `<option value="${v}" ${v === +S.set.fun ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">New passport stamps<select data-s="stampFun">${[[1, 'Star and coin sound'], [0, 'Off']].map(([v, l]) => `<option value="${v}" ${v === S.set.stampFun ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">“Where am I?” in the menu<select data-s="whereAmI">${[[0, 'Off'], [1, 'On']].map(([v, l]) => `<option value="${v}" ${v === S.set.whereAmI ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Public land on the map<select data-s="landMap">${[[0, 'Off'], [1, 'On']].map(([v, l]) => `<option value="${v}" ${v === S.set.landMap ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Speeding chime<select data-s="chime">${[[0, 'Off'], [5, '5 mph over'], [10, '10 mph over'], [15, '15 mph over']].map(([v, l]) => `<option value="${v}" ${v === S.set.chime ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Soft speed sounds<select data-s="paceSounds">${[[1, 'On the limit, and when you slip under'], [0, 'Off']].map(([v, l]) => `<option value="${v}" ${v === +S.set.paceSounds ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div id="voices"></div>
      <label class="f">Talking speed<select data-s="rate">${[[0.85, 'Slower'], [1, 'Normal'], [1.15, 'A little faster'], [1.3, 'Faster']].map(([v, l]) => `<option value="${v}" ${v === +S.set.rate ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Quiet lead-in for Bluetooth<select data-s="lead">${[[0, 'Off'], [500, '0.5 seconds'], [800, '0.8 seconds'], [1200, '1.2 seconds'], [1800, '1.8 seconds'], [2500, '2.5 seconds']].map(([v, l]) => `<option value="${v}" ${v === +S.set.lead ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="dim"><small>If your car cuts off the first word, make this longer.</small></p><button class="wide" id="tryVoice">Test the voice</button>
      <label class="f">Roads<select data-s="freeways">${[[0, 'Fastest'], [1, 'Prefer freeways']].map(([v, l]) => `<option value="${v}" ${v === +S.set.freeways ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Pace<select data-s="pace">${[...new Set([0.92, 1, 1.1, 1.2, +S.set.pace.toFixed(2)])].sort().map(v => `<option value="${v}" ${v === +S.set.pace.toFixed(2) ? 'selected' : ''}>${v < 0.96 ? 'Fast' : v <= 1.04 ? 'Typical' : v <= 1.12 ? 'Relaxed' : 'Slow'} (${v})</option>`).join('')}</select></label>
      <p class="dim"><small>Pace adjusts itself to how you drive.</small></p>
      <label class="f">Read friends' messages aloud<select data-s="readMsgs">${[[1, 'On'], [0, 'Off']].map(([v, l]) => `<option value="${v}" ${v === +S.set.readMsgs ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Interesting places<select data-s="sights">${[[0, 'Off'], [5, 'Only the best'], [2.6, 'More of them']].map(([v, l]) => `<option value="${v}" ${v === +S.set.sights ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Longest detour to mention<select data-s="detour">${[10, 15, 20, 30, 45, 60].map(v => `<option value="${v}" ${v === +S.set.detour ? 'selected' : ''}>${v} min</option>`).join('')}</select></label>
      <label class="f">Longest visit<select data-s="visit">${[[15, '15 min'], [30, '30 min'], [60, '1 hour'], [90, '1.5 hours'], [999, 'Any length']].map(([v, l]) => `<option value="${v}" ${v === +S.set.visit ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="dim"><small>Tap a kind to turn it on, make it a ★ favorite, or turn it off. Favorites, and places near stops you're already making, come up more.</small></p>
      <div class="chips" id="cats">${Object.entries(CATS).map(([k, l]) => `<button type="button" data-cat="${k}" aria-pressed="${catOf(k) > 0}">${catOf(k) === 2 ? '★ ' : ''}${l}</button>`).join('')}</div>
      <label class="f">Colors<select data-s="theme">${['auto', 'light', 'dark'].map(v => `<option ${v === S.set.theme ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <h3>Road report keys</h3><p>Utah, Idaho and Oregon share live road reports with a free key. Make an account on each site, get a developer key, then paste it here. Wyoming and nine Plains and Midwest states need no key.</p>${[['UT', 'www.udottraffic.utah.gov/developers/doc'], ['ID', '511.idaho.gov/developers/doc'], ['OR', 'apiportal.odot.state.or.us/product/tripcheck-data-api']].map(([st, h]) => `<label class="f">${DOT[st]}<input type="text" data-key="${st}" placeholder="Paste key" autocomplete="off" autocapitalize="off" spellcheck="false"></label><p class="dim"><small><span id="key${st}"></span> <a href="https://${h}" target="_blank" rel="noopener">Get a key</a></small></p>`).join('')}
      <h3>No signal</h3><p>Save the map along your route to the laptop, so it still draws in dead zones. Uses roughly 100 MB of data for a cross-country trip.</p><button class="wide" id="save" ${route() ? '' : 'disabled'}>Save map for this route</button><p id="saveState" class="dim"></p>
      <button class="wide" id="about">About the data</button>`;
    box.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { const k = b.dataset.cat, v = (catOf(k) + 1) % 3; S.set.cats = { ...S.set.cats, [k]: v }; saveSettings(); b.setAttribute('aria-pressed', v > 0); b.textContent = `${v === 2 ? '★ ' : ''}${CATS[k]}`; });
    api('/api/keys').then(k => ['UT', 'ID', 'OR'].forEach(st => { const e = $(`key${st}`); if (e && k[st] && !e.textContent) e.textContent = 'Connected.'; })).catch(() => {});
    box.querySelectorAll('[data-key]').forEach(i => i.onchange = async () => {
      const st = i.dataset.key, key = i.value.trim(), e = $(`key${st}`); if (!key) return;
      e.textContent = 'Checking…';
      try { await api('/api/key', { state: st, key }, 30e3); i.value = ''; e.textContent = 'Connected.'; loadReport(true); } catch (x) { e.textContent = `${x.message}`; }
    });
    box.querySelector('#about').onclick = () => openTab('about');
    $('tryVoice').onclick = () => { if (!S.set.voice) return notice('Voice is off. Turn it on in the menu.'); say('Alpha, bravo, charlie. If you heard alpha, the lead-in is long enough.'); };
    box.querySelectorAll('[data-s]').forEach(i => i.onchange = () => { const k = i.dataset.s; S.set[k] = i.type === 'checkbox' ? i.checked : k === 'theme' ? i.value : +i.value; saveSettings(); applyTheme(); if (k === 'sights' && S.set.sights) loadSights(); if (k === 'borders') placeLands(); if (k === 'landMap') showLand(); compute(); });
    const voices = () => {
      const e = box.querySelector('#voices'); if (!e || !window.speechSynthesis) return; const list = voiceChoices(speechSynthesis.getVoices()), pick = (k, l, none) => `<label class="f">${l}<select data-v="${k}"><option value="">${none}</option>${list.map(x => `<option value="${esc(x.id)}" ${x.id === S.set[k] ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>`;
      e.innerHTML = list.length > 1 ? `${pick('speaker', 'Voice', 'Phone\'s usual voice')}${pick('teller', 'Voice for stories', 'Same as above')}<p class="dim"><small>Pick one to hear it. These come from your phone. More can be added in its text-to-speech settings.</small></p>` : '<p class="dim"><small>Your phone offers one English voice here. More can be added in its text-to-speech settings.</small></p>';
      e.querySelectorAll('select').forEach(i => i.onchange = () => {
        const k = i.dataset.v; S.set[k] = i.value; saveSettings(); const text = k === 'teller' ? 'This is how your stories will sound.' : 'In two miles, take exit 71 toward the mountains.'; if (reading) stopReading();
        unlockAudio(); const u = asVoice(new SpeechSynthesisUtterance(text), S.set[k] || S.set.speaker); u.onend = u.onerror = () => { soundAt = now(); }; soundLead(() => speechSynthesis.speak(u));
      });
    };
    voices(); if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => { if (S.tab === 'settings' && !box.contains(document.activeElement)) voices(); };
    const poll = async () => {
      const o = await api('/api/offline').catch(() => null), p = $('saveState'); if (!p || !o || o.state === 'idle') return;
      p.textContent = o.state === 'done' ? `Saved ${o.done - o.failed} of ${o.total} map tiles${o.failed ? '. Tap again to retry the rest.' : '.'}` : `Saving: ${Math.round(o.done / o.total * 100)}%, ${(o.bytes / 1e6).toFixed(0)} MB`;
      if (o.state === 'running') setTimeout(poll, 1500);
    };
    box.querySelector('#save').onclick = () => api('/api/offline', {}).then(poll, e => notice(e.message)); poll();
  },
};
const hereOr = p => S.gps ? { name: 'My location', lon: S.gps.lon, lat: S.gps.lat } : p;

function search(box, key) {
  box.innerHTML = '<input type="search" id="q" placeholder="City, address or place" autocomplete="off" enterkeyhint="search" aria-label="Search for a place"><div id="hits"></div>';
  const q = box.querySelector('#q'), hits = box.querySelector('#hits'); let timer, seq = 0;
  const use = p => {
    if (key === 'leg') { q.blur(); return void addDay(p); }
    if (key === 'stop') draft.stops.push({ ...p, sec: 1800 }); else draft[key] = p;
    q.blur(); renderTab();
  };
  if (key === 'from') { hits.innerHTML = '<button class="row"><b>My location</b></button>'; hits.firstChild.onclick = () => { use(null); if (!S.gps) locate(); }; }
  q.oninput = () => {
    clearTimeout(timer); if (q.value.trim().length < 3) return;
    timer = setTimeout(async () => {
      const n = ++seq, near = S.gps ? `&lat=${S.gps.lat.toFixed(1)}&lon=${S.gps.lon.toFixed(1)}` : '';
      try {
        const j = await api(`/api/search?q=${encodeURIComponent(q.value)}${near}`); if (n !== seq) return;
        hits.innerHTML = j.results.length ? '' : '<p>No matches. Try adding the state.</p>';
        j.results.forEach(p => { const b = document.createElement('button'); b.className = 'row'; b.innerHTML = `<span class="grow"><b>${esc(p.name)}</b><small>${esc(p.detail)}</small></span>`; b.onclick = () => use({ name: p.name, lon: p.lon, lat: p.lat }); hits.append(b); });
      } catch (e) { hits.textContent = e.message; }
    }, 350);
  };
  q.focus();
}

// ---- optional stops ----
const holidayAt = t => { const d = new Date(t * 1000); return /^(12-2[2-5]|12-31|1-1)$/.test(`${d.getMonth() + 1}-${d.getDate()}`); };
const stopIcon = p => p.night ? '😴' : p.fid && p.uses?.length ? L.USES[p.uses[0]][0] : ({ rest: '🅿️', truck: '⛽', gas: '⛽', food: '🍔', sight: '🔭' })[p.kind] ?? '📍';
const nearest = d => S.samples.reduce((a, b) => b.wx && (!a || Math.abs(b.d - d) < Math.abs(a.d - d)) ? b : a, null);
let rawPois = [];
/** Put places on the current route: distance along it, right side of the road, duplicates merged. */
function placePois() {
  const r = route(), out = [];
  const food = new Map();
  for (const p of rawPois) {
    const j = P.project(r, [p.lon, p.lat]);
    if (p.kind === 'food') { if (j.off <= 2500 && j.d > 0 && j.d < r.dist) food.set(`${p.name}${Math.round(p.lon * 300)},${Math.round(p.lat * 300)}`, { ...p, d: j.d, off: j.off, osms: p.osm ? [p.osm] : [] }); continue; }
    if (j.off > (p.kind === 'rest' ? 1000 : 2500)) continue;
    let unsure = false;
    if (p.kind === 'rest') {
      const dir = `${p.name} ${p.road ?? ''}`.match(/\b(north|south|east|west)(?:bound| ?bound)\b|\b([NSEW])B\b|\d ?([NSEW])\b/i), c = dir && (dir[1]?.[0] ?? dir[2] ?? dir[3]).toUpperCase();
      if (c) {
        const h = P.bearing(P.pointAt(r, Math.max(0, j.d - 8000)), P.pointAt(r, Math.min(r.dist, j.d + 8000)));
        if (Math.cos((h - { N: 0, E: 90, S: 180, W: 270 }[c]) * Math.PI / 180) < -0.2) continue;
      } else if (p.exact) { if (j.left) continue; } else unsure = true;
    }
    out.push({ ...p, d: j.d, off: j.off, unsure });
  }
  // A truck stop is often mapped twice: the site and its pumps. Keep the site.
  out.sort((a, b) => (b.area ? 1 : 0) - (a.area ? 1 : 0) || a.off - b.off);
  const kept = [];
  for (const p of out) {
    const k = kept.find(k => k.kind === p.kind && P.haversine([k.lon, k.lat], [p.lon, p.lat]) < (p.kind === 'rest' ? 900 : 350) && (p.kind === 'rest' || k.name.slice(0, 4) === p.name.slice(0, 4)));
    if (k) { if (p.osm) k.osms.push(p.osm); } else kept.push({ ...p, osms: p.osm ? [p.osm] : [] });
  }
  S.pois = kept.sort((a, b) => a.d - b.d); S.food = [...food.values()].sort((a, b) => a.d - b.d); S.spots = P.foodSpots(S.food); foodOpen.clear();
  loadHours(S.pois);
}
/** Why to fill up early, in words. */
function gapText(g, d0) {
  const town = esc(townAt(g.from)), next = g.next ? `the next truck stop, ${esc(g.next.name)}${g.next.town ? ` in ${esc(g.next.town)}` : ''}, is ${miles(g.to - g.from)} further` : `no truck stop is listed in the last ${miles(g.to - g.from)}`;
  if (g.from > d0 + 1000 || !g.used) return `Fill up around ${town}: ${next}.`;
  return `You've gone about ${miles(g.used)} since your last fill-up. Fill up ${S.nav ? 'soon' : 'before you leave'}: ${next}. The stops below assume you do. Already filled up? Set “Since fill-up” to “Just filled”.`;
}
// ---- opening hours ----
let hoursOf = {};
store.get('hours').then(h => { hoursOf = { ...h, ...hoursOf }; });
/** Look up hours for these places. Never throws: without an answer they count as unknown. */
async function loadHours(places) {
  const ids = [...new Set(places.flatMap(p => p.osms ?? []))].filter(i => !(i in hoursOf)); if (!ids.length) return;
  try { const j = await api('/api/hours', { ids: ids.slice(0, 400) }, 25e3); Object.assign(hoursOf, j.hours); foodOpen.clear(); store.put('hours', hoursOf); compute(); }
  catch (e) { console.warn('hours', e.message); }
}
/** Open on arrival? open is true, false, or null when nobody has listed the hours. */
function hoursAt(p, t) {
  if (p.kind === 'rest') return { open: true, text: '' };
  if (p.kind === 'sight' && OUTSIDE.has(p.type) && !(p.osms ?? []).some(i => hoursOf[i])) return { open: null, text: '' };
  const h = (p.osms ?? []).map(i => hoursOf[i]).find(Boolean), off = offsetAt(p.d), a = h && P.openAt(h, t, off);
  if (a) {
    // Ten minutes is the least that's any use.
    const open = a.open && !(a.change && a.change - t < 600);
    return { open, text: open ? (a.change ? `open until ${clock(a.change, p.d)}` : 'open 24 hours') : a.change && !a.open ? `closed until ${clock(a.change, p.d)}` : 'closing as you arrive' };
  }
  return p.major ? { open: true, text: 'usually open 24 hours' } : { open: null, text: 'hours not listed' };
}
const atNight = (t, d) => { const h = new Date((t + offsetAt(d)) * 1000).getUTCHours(); return h >= 21 || h < 6; };
/** Good enough to suggest: open, or unlisted but at an hour when most places are. Sit-down restaurants keep shorter hours. */
const foodOpen = new Map(); // there are hundreds of these, so remember the answers
function suits(p, t) {
  if (p.kind !== 'food') return hoursAt(p, t).open ?? !atNight(t, p.d);
  const k = `${p.id}@${Math.floor(t / 300)}`; if (foodOpen.has(k)) return foodOpen.get(k);
  const h = new Date((t + offsetAt(p.d)) * 1000).getUTCHours(), ok = hoursAt(p, t).open ?? (p.eat === 'restaurant' ? h >= 11 && h < 21 : p.eat === 'cafe' ? h >= 7 && h < 16 : h >= 7 && h < 22);
  if (foodOpen.size > 20000) foodOpen.clear();
  foodOpen.set(k, ok); return ok;
}
/** Places in a town you could sit down at on arrival: known hours first, then closest to the road, each name once. */
function eats(spot) {
  const t = S.plan.sched.eta(spot.d), names = new Set(), sure = p => (hoursAt(p, t).open ? 0 : 1);
  return spot.places.filter(p => suits(p, t) && suits(p, t + 1800)).sort((a, b) => sure(a) - sure(b) || a.off - b.off).filter(p => !names.has(p.name) && names.add(p.name));
}
const spotOf = p => S.spots.find(s => s.places.some(x => x.id === p.id));
/** Hours are looked up only for towns that are actually being suggested or looked at. */
let hoursAsked = 0;
function mealHours() {
  const want = S.plan.suggested.filter(x => x.why === 'meal').flatMap(x => (spotOf(x.poi)?.places ?? []).slice().sort((a, b) => a.off - b.off).slice(0, 60));
  if (Date.now() - hoursAsked < 30e3 || !want.some(p => p.osms.some(i => !(i in hoursOf)))) return;
  hoursAsked = Date.now(); loadHours(want).then(() => { hoursAsked = Date.now() - 27e3; });
}
/** Speak up once when a stop already in the plan will be closed by the time you get there. */
function checkHours() {
  for (const s of active()) {
    if (s.at || !s.kind || s.d < S.d) continue;
    const h = hoursAt(s, S.plan.sched.eta(s.d));
    if (h.open !== false) s.shut = false;
    else if (!s.shut) { s.shut = true; ask(`${s.name} will be closed when you get there (${h.text}).`, s.kind === 'sight' ? [['Drop it', () => { S.trip.stops = S.trip.stops.filter(x => x !== s); applyStops(); }]] : [['Find another', () => { S.trip.stops = S.trip.stops.filter(x => x !== s); applyStops(); quick(s.kind === 'food' ? 'food' : s.why === 'sleep' ? 'break' : 'gas'); }]], 25); }
  }
}
async function loadStops(waiting = false) {
  const r = route(); if (!r || S.poisFor === r.id) return;
  let again = 0;
  try {
    const j = await api('/api/stops', { path: r.coords, waiting }, 30e3); if (route() !== r) return;
    const same = waiting && j.places.length === rawPois.length; rawPois = j.places;
    if (!j.left) { S.poisFor = r.id; S.poiState = ''; store.put('stops', rawPois); }
    else { again = j.searching ? 2500 : 60e3; S.poiState = j.searching ? `Checking the route for truck stops: ${Math.floor((1 - j.left / j.total) * 100)}%. Suggestions fill in as it goes.` : 'Some stretches couldn\'t be checked. Trying again in a minute.'; }
    clearTimeout(loadStops.t); if (again) loadStops.t = setTimeout(loadStops, again, j.searching);
    if (same && again) return;
  } catch {
    if (route() !== r) return;
    if (!rawPois.length) rawPois = await store.get('stops') ?? [];
    S.poiState = 'Can\'t reach the laptop for the stop list. Trying again in a minute.';
    clearTimeout(loadStops.t); loadStops.t = setTimeout(loadStops, 60e3);
  }
  placePois(); compute();
}
/** One town's places to eat. */
// ---- drive log: a point every kilometer, kept on the phone until the laptop has it ----
let crumbs = JSON.parse(localStorage.getItem('crumbs') ?? '[]'), crumbAt = null;
function dropCrumb(g, sure = false) {
  if (!sure && crumbAt !== null && used.odoM - crumbAt < 1000) return; crumbAt = used.odoM;
  const w = S.plan && P.weatherAt(nearest(S.d)?.wx, now()), seen = P.nearestWind(air.list, g, now()), x = seen ?? w;
  crumbs.push({ t: Math.round(g.t), lon: g.lon, lat: g.lat, odoM: used.odoM, mps: g.speed, ele: elevation(g.lon, g.lat), brg: g.heading, temp: w?.temp, wind: x?.wind, gust: x?.gust, dir: x?.dir, seen: !!seen });
  crumbs = crumbs.slice(-4000); try { localStorage.setItem('crumbs', JSON.stringify(crumbs)); } catch {}
}
let seenQ = JSON.parse(localStorage.getItem('seenQ') ?? '[]');
const keepSeen = v => { seenQ.push(v); localStorage.setItem('seenQ', JSON.stringify(seenQ.slice(-200))); };
async function sendCrumbs(must = false) {
  if (seenQ.length) try { const n = seenQ.length; await api('/api/past', { do: 'here', list: seenQ.slice(0, 50) }, 12e3); seenQ = seenQ.slice(Math.min(n, 50)); localStorage.setItem('seenQ', JSON.stringify(seenQ)); } catch (e) { if (must) throw e; }
  if (!crumbs.length) return; const sent = crumbs.slice(), end = sent.at(-1);
  try { const got = await api('/api/track', { points: sent }, 12e3); if (got.stamps?.length) { newStamps.push(...got.stamps); S.pass = null; } crumbs = crumbs.slice(crumbs.indexOf(end) + 1); localStorage.setItem('crumbs', JSON.stringify(crumbs)); } catch (e) { if (must) throw e; }
}
setInterval(sendCrumbs, 60e3);
/** A first-ever stamp: a star and a coin sound, once the road is quiet and any welcome has gone. */
const newStamps = [];
setInterval(() => {
  if (!newStamps.length || document.hidden) return; if (!S.set.stampFun) return void (newStamps.length = 0);
  const step = S.nav && nextStep(), v = S.gps?.speed ?? 0; if (step && v > 3 && step.d - S.d < v * 15 || document.querySelector('.welcome, .newstamp') || waiting.length || window.speechSynthesis?.speaking) return;
  const l = newStamps.splice(0), e = document.createElement('div'); e.className = 'newstamp'; e.setAttribute('role', 'status');
  e.innerHTML = `<span class="star">⭐</span><span><small>New stamp${l.length > 1 ? 's' : ''}!</small><b>${l.slice(0, 3).map(x => `${x.icon} ${esc(x.n)}`).join('<br>')}${l.length > 3 ? `<br>and ${l.length - 3} more` : ''}</b></span>`;
  document.body.append(e); setTimeout(() => e.remove(), 5000); if (S.set.voice) coin();
}, 1000);
/** A little shower of bells that says a story's coming. Soft and high, so it can't be mistaken for the speeding chime. Returns how long to wait before talking. */
function twinkle() {
  if (!audio || audio.state !== 'running') return 0; soundAt = now();
  const t0 = audio.currentTime + 0.03, bell = (hz, at, vol, len) => [[1, 1], [2.76, 0.25]].forEach(([k, v]) => { const o = audio.createOscillator(), g = audio.createGain(), t = t0 + at; o.frequency.value = hz * k; o.connect(g).connect(audio.destination); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * v, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0005, t + len / k); o.start(t); o.stop(t + len + 0.05); });
  // Up a five-note scale, a few drops back down, and one last high one.
  [1046.5, 1174.7, 1318.5, 1568, 1760, 2093].forEach((hz, i) => bell(hz, i * 0.075, 0.09, 0.7)); [2637, 2349.3, 3136].forEach((hz, i) => bell(hz, 0.56 + i * 0.13, 0.05, 0.6)); bell(2093, 1, 0.07, 1.1);
  // Two bubbles underneath.
  [[0.2, 420], [0.68, 560]].forEach(([at, hz]) => { const o = audio.createOscillator(), g = audio.createGain(), t = t0 + at; o.frequency.setValueAtTime(hz, t); o.frequency.exponentialRampToValueAtTime(hz * 2.2, t + 0.11); o.connect(g).connect(audio.destination); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.13); o.start(t); o.stop(t + 0.16); });
  return 1500;
}
/** Two unhurried taps on a wooden box, quiet ones: the pause before the rest of a story. Returns how long they take. */
function knock(ctx = audio) {
  if (!ctx || ctx === audio && ctx.state !== 'running') return 0; if (ctx === audio) soundAt = now();
  const thud = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.02), ctx.sampleRate), x = thud.getChannelData(0); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * (1 - i / x.length) ** 3;
  [[0, 392, 1], [0.42, 330, 0.8]].forEach(([at, hz, v]) => {
    const t = ctx.currentTime + 0.03 + at, soft = ctx.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 1500; soft.connect(ctx.destination);
    // Wood rings briefly at uneven steps above its main note.
    [[1, 0.16, 0.13], [2.57, 0.05, 0.06], [4.2, 0.02, 0.035]].forEach(([k, vol, len]) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(hz * k * 1.04, t); o.frequency.exponentialRampToValueAtTime(hz * k, t + 0.03); o.connect(g).connect(soft); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0004, t + len); o.start(t); o.stop(t + len + 0.02); });
    const n = ctx.createBufferSource(), g = ctx.createGain(); n.buffer = thud; g.gain.value = 0.06 * v; n.connect(g).connect(soft); n.start(t);
  });
  return 700;
}
// Three voices singing "Story time!" in harmony, made by tools/storytime.py. If it can't load, the narrator says the words.
let singers = null, singing = null;
const loadSingers = async () => { try { singers ??= await audio.decodeAudioData(await (await fetch('/storytime.mp3')).arrayBuffer()); } catch {} };
function endSong() { try { singing?.stop(); } catch {} singing = null; if (reading) reading.hold = false; }
/** Starts as the bells are finishing. Returns how long until it's done, or 0 if it didn't play. */
function sing() {
  endSong(); if (!singers || audio?.state !== 'running') return 0; const n = singing = audio.createBufferSource(), g = audio.createGain(); n.buffer = singers; g.gain.value = 0.5;
  n.connect(g).connect(audio.destination); n.onended = () => { soundAt = now(); if (singing === n) singing = null; }; n.start(audio.currentTime + 1.15); return 1150 + singers.duration * 1000 - 250;
}
function coin() {
  if (!audio || audio.state !== 'running') return; soundAt = now();
  [[1318.5, 0, 0.12], [1760, 0.09, 0.55], [2637, 0.13, 0.4]].forEach(([hz, at, len], i) => {
    const t = audio.currentTime + at, o = audio.createOscillator(), g = audio.createGain(); o.type = 'triangle'; o.frequency.value = hz; o.connect(g).connect(audio.destination);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(i === 2 ? 0.07 : 0.2, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + len); o.start(t); o.stop(t + len + 0.05);
  });
}
// ---- fuel log ----
let fuelQ = JSON.parse(localStorage.getItem('fuelQ') ?? '[]');
const keepQ = () => localStorage.setItem('fuelQ', JSON.stringify(fuelQ)), newFill = () => ({ id: Math.random().toString(36).slice(2, 12), full: true, photos: [] });
/** Fetch the log, first handing over anything saved while the laptop was out of reach. */
async function loadFuel() {
  try { for (const e of [...fuelQ]) { S.fuel = await api('/api/fuel', { do: 'save', entry: e }, 12e3); fuelQ = fuelQ.filter(x => x.id !== e.id); keepQ(); } S.fuel = await api('/api/fuel', undefined, 12e3); return true; } catch { return !!S.fuel; }
}
setInterval(() => { if (fuelQ.length) loadFuel(); }, 60e3);
/** What the odometer should say now, from the last logged reading plus the miles driven since. */
const expectOdo = () => { const e = S.fuel?.list.filter(x => x.odo && x.gps).sort((a, b) => b.t - a.t)[0], m = e && used.odoM - e.gps.m; return e && m >= 0 ? Math.round(e.odo + m / MI) : null; };
// What's been filled in so far, kept in case the phone closes the page while a camera or photo picker is open.
function keepDraft(away = false) { try { S.fill ? localStorage.setItem('fuelDraft', JSON.stringify({ t: now(), away, f: S.fill })) : localStorage.removeItem('fuelDraft'); } catch {} }
function savedFill(away = false) { try { const x = JSON.parse(localStorage.getItem('fuelDraft')); return x && now() - x.t < (away ? 600 : 7200) && (!away || x.away) ? { photos: [], ...x.f } : null; } catch { return null; } }
/** Opens the camera page. The map is taken down first, because the two together can use up a phone's memory. Everything comes back after. */
function shoot(f, kind) {
  f.id ??= newFill().id; keepDraft(); const q = new URLSearchParams({ kind, fill: f.id, back: location.search, had: [f.pump && 'pump', f.odoPic && 'odo'].filter(Boolean).join() }), ex = f.t && now() - f.t > 1800 ? null : expectOdo(); if (ex) q.set('ex', ex);
  localStorage.setItem('fuelBack', now()); try { map.remove(); } catch {} location.replace(`/camera.html?${q}`);
}
/** Puts what the laptop read into the form. */
function useRead(f, kind, j) {
  f.photos.push(j.id); f[kind === 'odo' ? 'odoPic' : 'pump'] = true; for (const x of kind === 'odo' ? ['odo'] : ['gal', 'price', 'total']) if (j[x]) f[x] = j[x];
  f.note = j.failed ? 'Photo kept, but it couldn\'t be read. Type the numbers in.' : kind === 'odo' ? !j.odo ? 'Couldn\'t find the odometer in that photo. Type it in, or try closer.' : j.far ? 'That odometer reading is far from what I expected. Please check it.' : j.mended ? 'One digit was unclear, so I went by the miles you\'ve driven. Please check it.' : j.sure ? `Read ${j.odo.toLocaleString()}, which fits the miles you've driven.` : 'Check the odometer against the photo.'
    : j.sure ? 'Read all three, and the math adds up.' : j.worked ? `Worked out the ${{ gal: 'gallons', price: 'price', total: 'total' }[j.worked]} from the other two. Please check.` : 'Couldn\'t read it all. Fill in what\'s missing, or try closer.';
}
const shots = () => { try { return JSON.parse(localStorage.getItem('fuelShots')) ?? []; } catch { return []; } };
let shotsBusy = false;
/** Photos from the camera page: use the ones already read, and send any that are still waiting on this phone. */
async function takeShots() {
  if (shotsBusy || !shots().length) return; shotsBusy = true;
  try {
    for (const x of shots()) {
      if (!x.j) {
        const c = await caches.open('state'), b = await c.match(x.key).then(r => r?.blob()); if (!b) { localStorage.setItem('fuelShots', JSON.stringify(shots().filter(y => y.key !== x.key))); continue; }
        try { const r = await fetch(`/api/photo?kind=${x.kind}${x.ex ? `&expect=${x.ex}` : ''}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: b, signal: AbortSignal.timeout(45e3) }), j = await r.json(); if (!r.ok) throw new Error(j.error); x.j = j; }
        catch { if (S.fill?.id === x.fill) S.fill.note = 'A photo is waiting on this phone. It will be sent when the laptop can be reached. If that takes a while, check that Tailscale is on.'; break; }
      }
      if (S.fill?.id === x.fill) { useRead(S.fill, x.kind, x.j); keepDraft(); }
      else { // that fill-up is already in the log: add the photo, and only fill in what's blank
        if (!S.fuel) await loadFuel(); const e = S.fuel?.list.find(e => e.id === x.fill); if (!S.fuel) break;
        if (e) { const keep = { ...e }; useRead(keep, x.kind, x.j); for (const k of ['odo', 'gal', 'price', 'total']) if (e[k]) keep[k] = e[k]; S.fuel = await api('/api/fuel', { do: 'save', entry: keep }, 15e3); }
      }
      localStorage.setItem('fuelShots', JSON.stringify(shots().filter(y => y.key !== x.key))); caches.open('state').then(c => c.delete(x.key));
    }
  } catch (e) { console.warn('photos', e.message); } finally { shotsBusy = false; }
  if (S.tab === 'fuel' && !document.activeElement?.matches('#sheet input, #sheet select')) renderTab();
}
setInterval(takeShots, 30e3); addEventListener('online', takeShots);
/** A phone photo can be 50 megapixels, 200 MB once opened. Ask for a small copy from the start. */
async function shrunk(file) { try { const b = await createImageBitmap(file, { resizeWidth: 1500, resizeQuality: 'high' }); if (b.height <= 3000) return b; b.close(); } catch {} return createImageBitmap(file); }
async function snap(f, kind, file) {
  const say2 = t => { f.note = t; const n = $('snapNote'); if (n) n.textContent = t; }, old = now() - file.lastModified / 1000 > 1800; say2('Reading the photo…');
  // Never pull the keyboard away from someone typing: just update the other boxes.
  const redraw = () => { if (S.tab !== 'fuel' || S.fill !== f) return; const on = document.activeElement; if (!on?.matches('#sheet input, #sheet select')) return renderTab(); say2(f.note); document.querySelectorAll('#sheet [data-f]').forEach(i => { if (i !== on) i.value = f[i.dataset.f] ?? ''; }); };
  if (old) f.t = file.lastModified / 1000;
  try {
    const bmp = await shrunk(file), k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = bmp.width * k; c.height = bmp.height * k; c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)); c.width = c.height = 0;
    const ex = old ? null : expectOdo(), r = await fetch(`/api/photo?kind=${kind}${ex ? `&expect=${ex}` : ''}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob, signal: AbortSignal.timeout(60e3) }), j = await r.json(); if (!r.ok) throw new Error(j.error);
    useRead(f, kind, j);
  } catch (e) { f.note = `Couldn't read that photo: ${e.message}. You can type the numbers in.`; }
  keepDraft(); redraw();
}
/** Stopped for gas and nothing logged: note the stop, so its gallons and cost can be estimated. */
function noteFill(at, sec) {
  if (qs.has('sim') || !S.fuel?.list.length || S.fuel.list.concat(fuelQ).some(e => now() - e.t < sec + 900)) return null;
  const e = F.cleanFill({ ...newFill(), auto: true, t: now() - sec / 2, trip: S.fuel.trip, ...stationHere(at), gps: { m: used.odoM, s: used.odoS } }); fuelQ.push(e); keepQ(); loadFuel(); return e.id;
}
const dropFill = id => { fuelQ = fuelQ.filter(x => x.id !== id); keepQ(); return api('/api/fuel', { do: 'drop', id }, 15e3).then(j => { S.fuel = j; }).catch(() => {}); };
async function saveFill(f) {
  const fresh = !f.edit && (!f.t || now() - f.t < 1800), g = S.gps && now() - S.gps.t < 300 ? S.gps : null, stop = active().find(s => s.at && !s.done), here = g && stationHere(g);
  const e = F.cleanFill({ ...f, trip: f.trip ?? S.fuel?.trip ?? '', ...(fresh && { name: stop?.name ?? here?.name ?? '', town: f.town || (stop?.town ?? here?.town ?? ''), gps: { m: used.odoM, s: used.odoS } }) });
  if (!e) return notice('Add at least one number, or where it was.');
  // The app may already have noted this stop on its own.
  const noted = fresh && S.fuel?.list.find(x => x.auto && e.t - x.t < 5400 && x.gps && Math.abs(used.odoM - x.gps.m) < 3000); if (noted) { e.id = noted.id; e.gps = noted.gps; }
  if (fresh && e.full && e.gal) { used.fuel = 0; saveUsed(); compute(); }
  fuelQ = [...fuelQ.filter(x => x.id !== e.id), e]; keepQ(); S.fill = null; keepDraft(); document.activeElement?.blur(); await loadFuel();
  const x = S.fuel && F.tanks(S.fuel.list.filter(y => y.trip === e.trip)).find(y => y.id === e.id); notice(`${fuelQ.length ? 'Saved on the phone until the laptop\'s back.' : 'Saved.'}${x ? ` ${x.mpg.toFixed(1)} mpg over ${Math.round(x.miles)} miles.` : ''}`, 10); if (S.tab === 'fuel') renderTab();
}
// ---- saved trips, and which day to go ----
/** Use a route whose stops already know their place along it. */
function putRoute(r, stops) { S.trip.stops = stops; r.legEnds = [...stops.map(s => s.d), r.dist]; setRoute(r, [...stops]); }
// ---- the days of a trip: today is what you drive, the others can be changed any time. Planning one takes over the screen, so it waits until the car stops ----
const DAY_ICON = { done: '✓', now: '🚗', next: '📅' }, daySend = (b, ms = 30e3) => api('/api/days', b, ms).then(j => { S.days = j; render(); return j; });
async function loadDays() {
  try { S.days = await api('/api/days', undefined, 20e3); } catch { return; }
  if (!S.days.days.length && S.trip?.day && !S.nav && !S.editDay && !carry) return void goIdle(); // finished from another screen
  const d = S.days.days[S.days.cur]; if (d && !S.editDay && route() && !S.trip.day && d.loaded) { S.trip.day = d.id; saveTrip(); } if (S.tab === 'days' && !document.activeElement?.matches('#sheet input, #sheet select')) renderTab(); render(); finishMissed();
}
setTimeout(loadDays, 3000); setInterval(() => { if (!document.hidden) loadDays(); }, 180e3);
/** A new day, from where the trip ends now. */
async function addDay(to) {
  const last = S.days?.days.at(-1); notice(`Finding the way to ${to.name}…`, 30);
  try {
    const from = last && last.id !== S.trip?.day ? await api('/api/days', { do: 'load', id: last.id }, 15e3).then(j => j.trip.to) : S.trip.to, start = { name: from.name, lon: from.lon, lat: from.lat };
    const j = await api('/api/route', { from: start, to, freeways: !!S.set.freeways }, 60e3); await daySend({ do: 'add', trip: { from: start, to, stops: [], route: j.routes[0] } }); draft = null; S.tab = null; openTab('days'); notice(`Added: ${start.name} to ${to.name}, ${miles(j.routes[0].dist)}.`, 8);
  } catch (e) { notice(`Can't add that stage: ${e.message}`); }
}
let editTimer = null;
async function flushDay() { clearTimeout(editTimer); editTimer = null; const t = S.trip, h = t.departAt ? ((t.departAt + offsetAt(0)) % 86400 + 86400) % 86400 / 3600 : undefined; await api('/api/days', { do: 'save', id: S.editDay.id, trip: t, ...(Math.abs(t.departAt - S.editDay.start) > 60 && { wake: h }) }, 20e3); }
/** Open another day in the planner. Today's route stays on the laptop untouched, and comes back with a reload. */
async function workOn(id, label) {
  if ((S.gps?.speed ?? 0) > 2.5) return notice('Planning a stage replaces your directions, so it opens once you\'re stopped.', 8);
  try {
    if (S.editDay) await flushDay(); const { trip, start } = await api('/api/days', { do: 'load', id }, 20e3), at = Math.round(start ?? now()); S.nav = false; lock?.release().catch(() => {});
    S.editDay = { id, label, start: at }; S.trip = { from: trip.from, to: trip.to, stops: trip.stops, avoid: trip.avoid, departAt: at, stayFrom: null, hold: null, day: id };
    S.samples = []; S.look = null; S.range = Infinity; S.view = 'overview'; draft = null; putRoute(trip.route, trip.stops); S.tab = null; openTab('stops'); camera(); notice(`Planning ${label}. Changes save by themselves.`, 8);
  } catch (e) { notice(`Can't open that stage: ${e.message}`); }
}
async function backToToday() { try { if (editTimer) await flushDay(); } catch (e) { if (!backToToday.sure) { backToToday.sure = true; return notice(`Your last change didn't save: ${e.message}. Tap again to go back without it.`, 10); } } location.reload(); }
/** Make another day the one to drive. */
async function startDay(id, label) {
  if (S.nav) return notice('End the drive you\'re on first.');
  try {
    const { trip, start } = await api('/api/days', { do: 'load', id }, 20e3); if (route() && !qs.has('sim')) await keepRecent(); await daySend({ do: 'start', id });
    S.trip = { from: trip.from, to: trip.to, stops: trip.stops, avoid: trip.avoid, departAt: start > now() ? Math.round(start) : null, stayFrom: null, hold: null, day: id };
    S.samples = []; S.range = Infinity; S.view = 'overview'; draft = null; putRoute(trip.route, trip.stops); S.tab = null; openTab('depart'); camera(); notice(`${label} is ready. Tap Start when you leave.`, 8); loadDays();
  } catch (e) { notice(`Can't set up that stage: ${e.message}`); }
}
/** Arrived: close the day and mark it. The last one gets the finish line. */
function dayDone() {
  const v = S.days, i = v?.days.findIndex(d => d.id === S.trip.day) ?? -1, sim = qs.has('sim'); if (i < 0) { afterTalk(() => { flourish(true); splash('🏁', S.rec ? 'Still recording' : 'You made it', S.trip.to.name, ''); }); if (!sim && !S.days?.days.length) clearAfter(S.trip); return; }
  const mark = () => { const d = S.days.days[i], n = S.days.days[i + 1]; if (!n && S.days.open) return afterTalk(() => { flourish(true); splash('🏁', S.days.days.length > 1 ? `Stage ${i + 1} done` : 'You made it', miles(d.dist), S.trip.to.name); }); if (!n) return finishLine(true); if (d) afterTalk(() => { flourish(true); splash('🏁', `Stage ${i + 1} done`, miles(d.dist), `Next: ${n.to}`); say(`That's stage ${i + 1} done, ${Math.round(d.dist / MI)} miles.`); }); };
  if (sim) return; api('/api/days', { do: 'done', id: S.trip.day }, 12e3).then(j => { S.days = j; render(); }, () => { const d = S.days?.days[i]; if (d) Object.assign(d, { state: 'done', end: now() }); }).then(mark);
}
/** Once the voice is finished, or after 20 seconds. */
function afterTalk(then, since = now()) { if (hushed() || now() - since > 20) then(); else setTimeout(() => afterTalk(then, since), 400); }
/** Wooden bars, warm and unhurried: a climb that lands on the home chord. A day's end gets only the landing. Returns how long it takes. */
function flourish(short = false, ctx = audio) {
  if (!ctx || ctx === audio && ctx.state !== 'running') return 0; if (ctx === audio) soundAt = now(); const t0 = ctx.currentTime + 0.04, warm = ctx.createBiquadFilter(); warm.type = 'lowpass'; warm.frequency.value = 1800; warm.connect(ctx.destination);
  const bar = (hz, at, vol, len) => [[1, 1, 1], [3.93, 0.16, 0.3], [9.2, 0.04, 0.1]].forEach(([k, v, l]) => { const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + at; o.frequency.value = hz * k; o.connect(g).connect(warm); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * v, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0004, t + len * l); o.start(t); o.stop(t + len * l + 0.02); });
  const land = short ? 0.36 : 1.32; (short ? [[196, 0], [261.6, 0.18]] : [[196, 0], [261.6, 0.2], [329.6, 0.4], [392, 0.6], [329.6, 0.84], [392, 1.04]]).forEach(([hz, at]) => bar(hz, at, 0.13, 0.6));
  [[130.8, 0.12], [261.6, 0.1], [329.6, 0.08], [392, 0.08], [523.3, 0.1]].forEach(([hz, vol], i) => bar(hz, land + i * 0.028, vol, 1.5)); return (land + 1.5) * 1000;
}
/** The whole trip on one card. It opens by itself once, on arriving or the next time the app is opened, and any time from Days. Only arriving makes a sound. */
async function finishLine(arrived = false, old = null) {
  const v = old ?? S.days; if (!E.finished(v) || document.querySelector('.finish')) return; const id = v.days.at(-1).id; if (!old) try { localStorage.setItem('finished', id); } catch {}
  const [fuel, pass] = await Promise.all([api('/api/fuel', undefined, 8e3).catch(() => S.fuel), old ? { all: old.stamps } : api('/api/passport', undefined, 8e3).catch(() => null)]); if (document.querySelector('.finish')) return;
  const r = E.recap({ name: v.name, days: v.days, fills: fuel?.list, stamps: pass?.all, tank: S.set.tank }), tile = (n, l) => n ? `<div><b>${n}</b><small>${l}</small></div>` : '', num = n => n.toLocaleString('en-US'), last = document.activeElement;
  const e = el('finish', `<div class="fin" role="dialog" aria-modal="true" aria-label="Trip finished"><i aria-hidden="true">🏁</i><h2>${!old || old.fresh ? 'You made it!' : new Date(v.days[0].start * 1000).toLocaleDateString([], { month: 'long', year: 'numeric' })}</h2><p>${esc(r.name)}</p><div class="big"><b>${num(r.miles)}</b> miles</div>
    <div class="nums">${tile(r.days, r.days === 1 ? 'day' : 'days')}${tile(r.road && `${r.road} h`, 'on the road, stops included')}${tile(r.longest && num(r.longest), 'miles in the longest stage')}${tile(r.mpg && r.mpg.toFixed(1), 'miles per gallon')}${tile(r.spent && `${r.about ? '≈ ' : ''}$${Math.round(r.spent)}`, 'in gas')}${tile(r.states.length, r.states.length === 1 ? 'state' : 'states')}</div>
    ${r.states.length ? `<div class="sts">${r.states.map((x, i) => `<span style="--i:${i}">${x.icon} ${esc(x.n)}</span>`).join('')}</div>` : ''}${r.legs.length > 1 ? `<ol>${r.legs.map(l => `<li><span>${esc(l.from)} → ${esc(l.to)}</span><b>${num(l.miles)}</b></li>`).join('')}</ol>` : ''}
    <div class="acts">${old ? `<button class="wide" data-f="stops">📍 Stops (${v.days.reduce((a, d) => a + (d.stops?.filter(s => s.on).length ?? 0), 0)})${v.days.some(d => d.stops?.some(s => s.maybe)) ? ' · some to look over' : ''}</button>` : ''}${old && !old.fresh ? '<button data-f="again">Drive it again</button><button data-f="back">Drive it back</button><button data-f="name">Rename</button><button data-f="drop">Delete</button>' : `${old ? '' : '<button data-f="next">Keep going somewhere</button>'}<button data-f="play">🔊 Play the finish</button>${old ? '<button data-f="name">Name it</button>' : '<button data-f="passport">🛂 Passport</button>'}`}<button class="primary" data-f="done">${old ? 'Done' : 'Done, keep it in Past trips'}</button></div></div>`);
  const party = () => { if (S.set.fun) r.states.forEach((x, i) => setTimeout(() => e.isConnected && floatUp(x.icon), i * 350)); unlockAudio(); const ms = flourish(); setTimeout(() => e.isConnected && say(E.words(r)), ms * 0.75); }, close = () => { e.remove(); removeEventListener('keydown', esq); last?.focus?.(); }, esq = k => { if (k.key === 'Escape') close(); };
  e.onclick = ev => { const f = ev.target.dataset?.f; if (f === 'play') party(); else if (f === 'next') { close(); whereNext(); } else if (f === 'stops') { close(); S.review = old; S.tab = null; openTab('review'); } else if (f === 'done') { close(); if (!old) fileTrip(); } else if (ev.target === e) close(); else if (f === 'again' || f === 'back') { close(); S.tab = null; $('sheet').hidden = true; copyTrip(old, f === 'back'); }
    else if (f === 'drop') { const b = ev.target; if (b.dataset.sure) pastDo({ do: 'drop', id: old.id }).then(() => { close(); if (S.tab) renderTab(); }, x => notice(x.message)); else { b.dataset.sure = 1; b.textContent = 'Delete for good?'; } }
    else if (f === 'name') { const p = e.querySelector('p'), q = document.createElement('input'); if (e.querySelector('p input')) return; q.maxLength = 60; q.value = old.name; q.setAttribute('aria-label', 'Name for this trip'); p.replaceChildren(q); q.focus(); q.select(); ev.target.textContent = 'Save name'; ev.target.dataset.f = 'saveName'; }
    else if (f === 'saveName') { const q = e.querySelector('p input'), n = q.value.trim(); if (n) pastDo({ do: 'rename', id: old.id, name: n }).then(() => { old.name = n; q.parentElement.textContent = n; ev.target.textContent = 'Rename'; ev.target.dataset.f = 'name'; if (S.tab === 'past') renderTab(); }, x => notice(x.message)); } else if (f === 'passport') { close(); if (S.tab !== 'passport') openTab('passport'); } };
  addEventListener('keydown', esq); document.body.append(e); e.querySelector('[data-f=done]').focus({ preventScroll: true }); if (arrived) afterTalk(party);
}
/** Missed it? A trip that ended in the last day and a half shows its card the next time the app is opened. */
function finishMissed() {
  if (S.nav || S.editDay || S.tab || document.hidden || qs.has('sim') || !E.finished(S.days) || now() - S.days.days.at(-1).end > 36 * 3600 || S.days.open && (visit || now() - S.days.days.at(-1).end < 2 * 3600)) return; let seen; try { seen = localStorage.getItem('finished'); } catch { return; }
  if (seen !== S.days.days.at(-1).id) finishLine();
}
// ---- between trips: the map, the sky where you are, and ways to begin ----
const sky = { at: 0, pt: null, alerts: [], busy: false };
async function loadSky() {
  const g = S.gps; if (route() || !g || sky.busy || sky.at && now() - sky.at < 600 && P.haversine([g.lon, g.lat], sky.where) < 8000) return; sky.busy = true;
  try {
    const at = { lon: +g.lon.toFixed(2), lat: +g.lat.toFixed(2) }, j = await forecast([{ ...at, lead: 0 }], () => {}, { maxMs: 40e3 }), pt = j.points[0]; if (!pt?.h) throw new Error('no forecast yet');
    Object.assign(sky, { pt, at: now(), where: [g.lon, g.lat] }); if (!route()) render();
    const a = await api('/api/alerts', { path: [[at.lon, at.lat], [at.lon + 0.001, at.lat]] }, 20e3); sky.alerts = P.activeAlerts(P.tagAlerts([{ ...at }], a.alerts)[0], now()); if (!route()) render();
  } catch (e) { sky.at = now() - 540; console.warn('sky', e.message); } finally { sky.busy = false; }
}
function skyHtml() {
  const x = sky.pt && skyNow(t => P.weatherAt(sky.pt, t), now()), hour = t => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric' }), rec = S.rec ? `<small class="rec"><i class="dot"></i> Recording · ${miles(Math.max(0, used.odoM - (S.rec.odo ?? used.odoM)))} · ${span(now() - S.rec.start)}</small>` : '';
  if (!x) return `${S.gps ? 'Checking the sky…' : esc(gpsProblem || 'Finding you…')}${rec || '<small>Tap to start a trip</small>'}`;
  const bad = sky.alerts[0], town = sky.pt.town?.split(',')[0];
  return `<span class="sky"><i>${x.w.icon ?? '🌡️'}</i><span><b>${tempF(x.w.temp)} · ${esc(x.w.label ?? 'Fair')}</b>${town ? `<small>${esc(town)} · wind ${mph(x.w.wind ?? 0)} mph${x.w.gust > 40 ? `, gusts ${mph(x.w.gust)}` : ''}</small>` : ''}<small>${x.change ? `${x.change.text} from about ${hour(x.change.t)}` : x.steady} · low ${tempF(x.low)}</small></span></span>${bad ? `<small class="warn">⚠️ ${esc(bad.name)}</small>` : ''}${rec}`;
}
setInterval(() => { if (!route() && !document.hidden) { loadSky(); render(); } }, 60e3);
try { S.rec = JSON.parse(localStorage.getItem('rec')); } catch {} // still recording after a reload, even before the laptop answers
const pastGot = j => { S.past = j; const old = S.rec; S.rec = j.rec ? { odo: used.odoM, ...JSON.parse(localStorage.getItem('rec') ?? '{}'), ...j.rec } : null; localStorage.setItem('rec', JSON.stringify(S.rec)); if (!old !== !S.rec) render(); return j; };
const loadPast = () => api('/api/past', undefined, 12e3).then(pastGot).then(() => { if (['past', 'home'].includes(S.tab)) renderTab(); }, () => {}), pastDo = (b, ms = 30e3) => api('/api/past', b, ms).then(pastGot);
/** Leave the trip behind: this phone forgets it, and the app opens on the map. */
async function goIdle() { S.nav = false; S.trip = null; sessionStorage.removeItem('carry'); clearTimeout(editTimer); await (await caches?.open('state'))?.put('/state/trip', new Response('null')).catch(() => {}); location.reload(); }
/** File the driven days under Past trips. Anything planned but not driven stays under Recent. */
async function fileTrip() { try { await sendCrumbs(true); const j = await pastDo({ do: 'finish' }); if (j.id) sessionStorage.setItem('filed', j.id); } catch (e) { return notice(`Can't put the trip away right now: ${e.message}`, 10); } await goIdle(); }
/** An errand just clears itself once you're done looking at the screen. */
/** From here to somewhere new, as the next stage of the same trip. */
function whereNext() {
  const g = S.gps ?? visit; if (!g) return notice('No location yet. Try again in a moment.'); if (S.tab) openTab(S.tab);
  draft = { from: { name: visit?.name ?? S.trip.to.name, lon: g.lon, lat: g.lat }, to: null, stops: [], leg: S.rec ? null : { base: S.trip, end: Math.floor(visit?.t ?? now()) } }; openTab('plan'); search($('sheetBody'), 'to');
}
async function addLeg({ base, end }) {
  const t = S.trip; try {
    if (!S.days?.days.length) { const j = await api('/api/days', { do: 'solo', trip: { ...base, route: base.full ?? base.route }, left: base.leftAt }, 15e3); await api('/api/days', { do: 'done', id: j.id, end: Math.max(end, (base.leftAt ?? 0) + 60) }, 15e3); }
    const j = await api('/api/days', { do: 'add', trip: t }, 20e3), k = await api('/api/days', { do: 'start', id: j.id }, 20e3); S.days = k; if (S.trip === t) { t.day = j.id; saveTrip(); render(); } notice(`Next: ${t.to.name}, stage ${k.days.length} of this trip. Tap Start when you leave.`, 8);
  } catch (e) { notice(`Directions are ready, but this stage isn't part of your trip yet: ${e.message}`, 12); }
}
/** Stopping short of where the leg was going. The rest of it becomes the next leg. */
async function stopHere() {
  const v = visit; try {
    if (!S.trip.day) { const j = await api('/api/days', { do: 'solo', trip: { ...S.trip, route: S.trip.full ?? route() }, left: S.trip.leftAt }, 15e3); S.trip.day = j.id; }
    const id = S.trip.day, to = S.trip.to.name, j = await api('/api/days', { do: 'split', id, at: { name: v.name, lon: v.lon, lat: v.lat } }, 20e3), { trip } = await api('/api/days', { do: 'load', id }, 15e3); S.days = j;
    endNav(); S.trip = { ...S.trip, from: trip.from, to: trip.to, stops: [], departAt: null }; putRoute(trip.route, []); camera(); hereCard(); say(`Stopping here for now. ${to} is next, whenever you're ready.`);
  } catch (e) { notice(`Can't end the stage here: ${e.message}`, 10); }
}
function clearAfter(trip) { setTimeout(() => { if (S.nav || S.trip !== trip) return; if (S.tab || S.fill || visit || S.routes || document.hidden || !hushed()) return clearAfter(trip); fileTrip(); }, 15e3); }
async function copyTrip(x, reverse) {
  if (route()) return notice('Put away the trip you have now first. It\'s in Stages.', 8); notice(reverse ? 'Working out the way back. This can take half a minute…' : 'Setting it up…', 90);
  try { const j = await api('/api/past', { do: 'copy', id: x.id, reverse, freeways: !!S.set.freeways }, 170e3); S.days = j; await startDay(j.days[0].id, `${j.name}, stage 1,`); } catch (e) { notice(`Couldn't set that up: ${e.message}`, 10); }
}
async function record(on) {
  if (on) { try { localStorage.setItem('rec', JSON.stringify({ odo: used.odoM })); await pastDo({ do: 'record', at: Math.floor(now()) - 1 }); } catch (e) { return notice(`Can't start recording: ${e.message}`); } if (S.gps) dropCrumb({ ...S.gps, t: now() }, true); lockScreen(); if (S.tab) openTab(S.tab); camera(); render(); return notice('Recording. Just drive, and keep this screen open.', 8); }
  notice('Putting your trip together…', 90); if (S.gps) dropCrumb({ ...S.gps, t: now() }, true);
  try { await sendCrumbs(true); const j = await pastDo({ do: 'stop' }, 170e3); if (!S.nav) lock?.release().catch(() => {}); $('notice').hidden = true; S.tab = null; $('sheet').hidden = true; render(); showPast(j.id, true); } catch (e) { notice(`Not saved yet, still recording: ${e.message}`, 12); }
}
/** Log exactly where and when the car stood, so stops can be found later. */
function markHalt(g) {
  const m = markHalt; if ((g.speed ?? 0) < 1) { m.at ??= g; if (g.t - m.at.t > 90 && !m.told) { m.told = true; dropCrumb({ ...g, t: m.at.t }, true); } } else if (g.speed > 4) { if (m.told) dropCrumb(g, true); m.at = null; m.told = false; }
}
/** While recording without directions: count the miles and mark where you've stood a while. */
function recordFix(g, prev) {
  const dt = prev ? g.t - prev.t : 0, m = prev ? P.haversine([prev.lon, prev.lat], [g.lon, g.lat]) : 0; if (dt > 0 && m < 70 * dt && (g.speed ?? m / dt) > 1) { used.fuel += m; used.odoM += m; if (dt < 20) { used.odoS += dt; used.sleep += dt; used.meal += dt; } if (now() - (onFix.saved ?? 0) > 30) { onFix.saved = now(); saveUsed(); } }
  markHalt(g); dropCrumb(g); if (S.view !== 'free' && now() - (recordFix.cam ?? 0) > 10) { recordFix.cam = now(); camera(); render(); }
}
async function showPast(id, fresh = false) { try { const x = await api('/api/past', { do: 'load', id }, 15e3); finishLine(false, { ...x, fresh }); } catch (e) { notice(`Can't open that trip: ${e.message}`); } }
const keepRecent = () => api('/api/saved', { do: 'recent', trip: S.trip }, 15e3).then(j => { S.savedList = j; }).catch(() => {});
function openLook(x) { S.look = { ...x }; S.tab = 'saved'; $('sheet').hidden = false; renderTab(); $('sheet').scrollTop = 0; renderButtons(); loadLook(S.look); }
async function loadLook(k) {
  k.error = null; k.busy = true;
  try { k.data = await api('/api/outlook', { id: k.id, pace: S.set.pace }, 60e3); } catch (e) { k.error = e.message; }
  k.busy = false; if (S.look === k && S.tab === 'saved') renderTab();
}
const localDay = (t, off) => { const x = new Date((t + off) * 1000), h = x.getUTCHours(); return { date: `${DAYS[x.getUTCDay()]}, ${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}`, time: `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`, h }; };
const hourName = h => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`;
function lookDetail(box, k) {
  const j = k.data, listed = S.savedList?.trips.some(x => x.id === k.id), recent = S.savedList?.recent.some(x => x.id === k.id), next = (S.savedList?.trips ?? []).filter(x => x.id !== k.id);
  $('sheetTitle').textContent = k.name;
  const foot = `${k.id ? `<h3>This trip</h3><input id="kName" maxlength="60" aria-label="Trip name" value="${esc(k.name)}"><button class="wide" id="kKeep">${recent ? 'Keep in saved trips' : 'Rename'}</button><button class="wide" id="kDrop">Delete</button>${next.length ? `<h3>Join with another trip</h3><p class="dim"><small>Makes a new saved trip: this one, then the next. Both originals stay.</small></p><select id="kNext" aria-label="Next trip">${next.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><select id="kWake" aria-label="Between them"><option value="">Keep driving, no overnight</option>${[4, 5, 6, 7, 8, 9, 10].map(h => `<option value="${h}" ${h === 7 ? 'selected' : ''}>Sleep there, leave at ${hourName(h)}</option>`).join('')}</select><button class="wide" id="kJoin">Join after this one</button>` : ''}` : ''}`, back = '<button class="wide" id="back">← Saved trips</button>';
  if (!j) box.innerHTML = `${back}<p>${k.busy ? 'Checking the next two weeks in four weather models…' : esc(k.error ?? '')}</p>${k.busy ? '' : '<button class="wide" id="again">Try again</button>'}${foot}`;
  else {
    const a = S.set.goFrom, b = Math.max(a, S.set.goTo), days = O.byDay(j.slots, j.off, a, b), max = Math.max(6, ...days.map(d => d.best.sum)), T = t => localDay(t, j.off);
    // A lone model two weeks out can't win: headline only days with some agreement behind them.
    const firm = days.filter(d => O.trust(d.best, j.now) !== 'rough'), field = firm.length ? firm : days;
    const best = field.length ? field.reduce((x, y) => y.best.score < x.best.score - 0.05 ? y : x) : null, near = best ? field.filter(d => d !== best && d.best.score < best.best.score * 1.15 + 0.4) : [];
    const mood = s => s.peak >= 3 ? 'Hazardous' : s.peak === 2 ? 'Slow going' : s.haz ? 'Some risk' : s.peak === 1 ? 'Minor weather' : 'Clear';
    const TRUST = { good: 'models agree', fair: 'models mostly agree', split: 'models disagree', rough: 'rough guess this far out' };
    const why = s => s.why && s.why.sev >= 2 ? `${s.why.icon} ${s.why.label.toLowerCase()} ${s.why.town ? `near ${s.why.town}` : 'on the way'}${s.arrive - s.t > 86400 ? ` ${T(s.why.at).date.slice(0, 3)}` : ''} (${s.why.n} of ${s.n} model${s.n > 1 ? 's' : ''})` : 'nothing notable';
    const sel = days.find(d => d.day === k.day), hrs = o => [...Array(24)].map((_, h) => `<option value="${h}" ${h === o ? 'selected' : ''}>${hourName(h)}</option>`).join('');
    box.innerHTML = `${back}${best ? `<p><b>Best day: ${T(best.best.t).date}, leaving about ${T(best.best.t).time}.</b><br>${mood(best.best)}: ${esc(why(best.best))}; ${TRUST[O.trust(best.best, j.now)]}.${near.length ? ` About as good: ${near.slice(0, 4).map(d => T(d.best.t).date).join('; ')}${near.length > 4 ? `, and ${near.length - 4} more` : ''}.` : ''}</p>` : '<p>No leaving times to show. Try a wider range of hours.</p>'}
      <div class="go">Leave between <select id="goFrom" aria-label="Earliest leaving time">${hrs(a)}</select> and <select id="goTo" aria-label="Latest leaving time">${hrs(b)}</select></div>
      ${days.map(d => { const s = d.best; return `<button class="row s${s.peak}" data-day="${d.day}" aria-expanded="${d === sel}"><span class="bar"></span><span class="grow"><b>${T(s.t).date}${d === best ? ' ★' : ''}</b><small>${mood(s)}, leaving ${T(s.t).time}: ${esc(why(s))}<br>${TRUST[O.trust(s, j.now)]}</small><i class="meter"><i style="width:${Math.max(2, s.sum / max * 100)}%"></i></i></span></button>${d === sel ? dayHours(d) : ''}`; }).join('')}
      <p class="dim"><small>Counts wind, snow, rain, ice, visibility and wildlife where you'd be each hour, stops included. Longer bars mean more risk. Past about 5 days, trust the overall pattern more than the details, and check again closer to the day. Weather Service alerts and road closures aren't in this.${j.error ? ` ${esc(j.error)}, so this is from ${span(now() - j.at)} ago.` : ''}</small></p>${foot}`;
    function dayHours(d) {
      const pick = d.slots.find(s => s.t === k.t) ?? d.best, top = Math.max(6, ...d.slots.map(s => s.sum));
      return `<div class="day"><div class="bars">${d.slots.map(s => `<button data-t="${s.t}" class="s${s.peak}" aria-pressed="${s === pick}" aria-label="Leave ${T(s.t).time}: ${mood(s)}"><i style="height:${Math.max(6, s.sum / top * 100)}%"></i></button>`).join('')}</div><div class="axis"><span>${T(d.slots[0].t).time}</span><span>Risk by leaving time</span><span>${T(d.slots.at(-1).t).time}</span></div>
        <p><b>Leave ${T(pick.t).time}, arrive ${localDay(pick.arrive, j.arriveOff).date} about ${localDay(pick.arrive, j.arriveOff).time}</b><br>${mood(pick)}: ${esc(why(pick))}.${pick.bad > 0.1 ? ` About ${span(pick.bad * 3600)} slow or hazardous.` : ''}${pick.game > 300 ? ` 🦌 About ${span(pick.game)} where animals are often hit, at a bad time.` : ''}</p><button class="primary" id="use">Plan this trip for ${T(pick.t).date}, ${T(pick.t).time}</button></div>`;
    }
    box.querySelectorAll('[data-day]').forEach(x => x.onclick = () => { k.day = k.day === +x.dataset.day ? null : +x.dataset.day; k.t = null; renderTab(); });
    box.querySelectorAll('[data-t]').forEach(x => x.onclick = () => { k.t = +x.dataset.t; renderTab(); });
    for (const n of ['goFrom', 'goTo']) box.querySelector(`#${n}`).onchange = e => { S.set[n] = +e.target.value; if (S.set.goTo < S.set.goFrom) S.set[n === 'goFrom' ? 'goTo' : 'goFrom'] = S.set[n]; saveSettings(); e.target.blur(); renderTab(); };
    const u = box.querySelector('#use'); if (u) u.onclick = () => useSaved(k, (sel.slots.find(s => s.t === k.t) ?? sel.best).t);
  }
  const on = (id, f) => { const e = box.querySelector(id); if (e) e.onclick = f; }, change = b => api('/api/saved', b, 15e3).then(v => { S.savedList = v; S.look = null; document.activeElement?.blur(); renderTab(); }, e => notice(`That didn't work: ${e.message}`));
  on('#back', () => { S.look = null; renderTab(); }); on('#again', () => { loadLook(k); renderTab(); });
  on('#kKeep', () => change({ do: recent ? 'keep' : 'rename', id: k.id, name: box.querySelector('#kName').value }));
  on('#kJoin', () => { notice('Joining…', 20); change({ do: 'join', id: k.id, next: box.querySelector('#kNext').value, wake: box.querySelector('#kWake').value === '' ? null : +box.querySelector('#kWake').value }).then(() => { $('notice').hidden = true; }); });
  on('#kDrop', e => { const b = e.currentTarget; if (b.dataset.sure) change({ do: 'drop', id: k.id }); else { b.dataset.sure = 1; b.textContent = 'Delete this saved trip?'; } });
}
/** Load a saved trip as the current plan, leaving at time t. What was planned before goes to Recent. */
async function useSaved(k, t) {
  if (S.editDay) return notice('Go back to the current stage first.');
  if (S.nav) return notice('End the trip you\'re driving first. It\'ll be kept under Recent.');
  if (!k.id) { openTab('depart'); leaveAt(t); renderTab(); return; }
  try {
    const { trip } = await api('/api/saved', { do: 'load', id: k.id }, 15e3); if (route() && !qs.has('sim')) await keepRecent();
    S.trip = { from: trip.from, to: trip.to, stops: trip.stops, avoid: trip.avoid, departAt: Math.round(t), stayFrom: null, hold: null, tpl: S.savedList?.trips.some(x => x.id === k.id) ? k.id : null };
    S.samples = []; S.look = null; S.range = Infinity; S.view = 'overview'; draft = null; putRoute(trip.route, trip.stops); S.tab = null; openTab('depart'); camera(); notice(`Planned: ${k.name}, leaving ${clock(t, 0)}.`);
  } catch (e) { notice(`Can't load that trip: ${e.message}`); }
}
// ---- friends following along ----
let msgSeen = +localStorage.getItem('msgSeen') || 0, msgTold = msgSeen; const msgQueue = [];
const openChat = id => { S.shareTo = id; if (S.tab === 'share') { S.shareView = 'chat'; renderTab(); $('sheet').scrollTop = 0; } else openTab('share'); };
const unread = () => (S.share?.msgs ?? []).filter(m => !m.me && m.id > msgSeen).length;
// ---- who's watching ----
const watch = new Map(), comings = []; let onlineWas = '';
function watchers(list) {
  const on = list.filter(s => s.on), key = on.map(s => s.id).join(), b = $('bWatch'), first = !watchers.ran; watchers.ran = true;
  b.hidden = !on.length; b.textContent = on.length; b.setAttribute('aria-label', `${on.map(s => s.who).join(', ')} watching. Open friends`);
  for (const id of watch.keys()) if (!list.some(s => s.id === id)) watch.delete(id);
  for (const s of list) {
    const w = watch.get(s.id) ?? { told: first && s.on, off: null }; watch.set(s.id, w);
    // A minute's grace before "stopped": people flip between apps.
    if (s.on) { w.off = null; if (!w.told) { w.told = true; comings.push({ id: s.id, who: s.who, on: true }); } } else if (w.told && now() - (w.off ??= now()) >= 60) { w.told = false; comings.push({ id: s.id, who: s.who, on: false }); }
  }
  if (key !== onlineWas) { onlineWas = key; if (S.tab === 'share') { if (S.shareView === 'links' && !document.activeElement?.matches('#sheet input, #sheet select')) renderTab(); else { const l = document.querySelector('[data-view=links]'); if (l) l.innerHTML = linksLabel(on.length); } } }
}
const linksLabel = n => `🔗 Links${n ? ` <i class="dot-n">${n}</i>` : ''}`, names = l => l.length < 3 ? l.join(' and ') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`;
$('bWatch').onclick = () => { if (S.tab !== 'share') openTab('share'); S.shareView = 'links'; renderTab(); };
function gotShares(v) {
  const newest = v.msgs.at(-1)?.id ?? 0; if (newest < msgTold && !v.msgs.length) msgTold = Math.min(msgTold, newest);
  S.share = v; for (const m of v.msgs) if (m.id > msgTold) { msgTold = m.id; if (!m.me) msgQueue.push({ ...m, who: v.list.find(s => s.id === m.share)?.who ?? 'A friend' }); }
  $('bMenu').classList.toggle('dot', unread() > 0); watchers(v.list);
}
async function loadShares() { try { gotShares(await api('/api/shares', undefined, 10e3)); } catch { /* the next try will do */ } }
async function sendLink(s) {
  const url = `${S.share.base ?? `https://${location.hostname}:8443`}/s/${s.token}`;
  try { if (navigator.share) return await navigator.share({ title: 'Follow my road trip', url }); await navigator.clipboard.writeText(url); notice('Link copied.'); }
  catch (e) { if (e.name !== 'AbortError') notice(url, 30); }
}
/** What friends get: only what's listed here, and only while someone has a link. */
let aheadAt = 0;
/** The whole road ahead for friends' map: colors, weather, trouble, road reports and stops. */
function roadAhead() {
  const r = route(); if (!S.nav || !r || !S.plan) return undefined; const { pts, sched } = S.plan;
  return Y.roadAhead({ route: r, pts, sched, from: Math.max(sched.d0, S.d), stops: active().filter(s => !s.at), townAt, roads: S.report.filter(s => s.serious && s.end > S.d).slice(0, 15).map(s => ({ sev: s.level, text: s.text, road: s.road, town: townAt(s.d) })) });
}
async function tellFriends() {
  if (!S.share || S.editDay) return loadShares(); if (!S.share.list.length || document.hidden || qs.has('sim') && !window.simShare) return;
  const g = S.gps, r = route(); if (!g || now() - g.t > 60) return loadShares();
  const w = S.plan && P.weatherAt(nearest(S.nav ? S.d : 0)?.wx, now()), x = S.plan?.sched, m = elevation(g.lon, g.lat), z = S.nav && S.plan?.storm, rough = S.nav && r && roughAhead();
  const next = S.nav && x ? active().filter(s => !s.at && s.d > S.d).sort((a, b) => a.d - b.d).slice(0, 4).map(s => ({ kind: s.kind ?? '', town: (s.town ?? townAt(s.d) ?? '').split(',')[0], at: x.eta(s.d) })) : [];
  const full = now() - aheadAt > 55 ? roadAhead() : undefined; if (full) aheadAt = now();
  try { gotShares(await api('/api/here', { ahead: full, pace: S.set.pace, at: active().find(s => s.at)?.name, mph: g.speed == null ? null : g.speed * 2.23694, limit: S.set.detour, tale: reading?.tale?.id ?? null, t: g.t, lon: g.lon, lat: g.lat, moving: (g.speed ?? 0) > 2.2, brg: car?.brg ?? g.heading, nav: S.nav, paused: !!S.trip?.paused, temp: w ? w.temp * 9 / 5 + 32 : null, wx: w?.label, icon: w?.icon, elev: m === null ? null : m * 3.28084, arrive: S.nav ? x?.arrive : null, left: S.nav && r ? r.dist - S.d : null, hazard: rough ? `${rough.text} ahead` : z ? `${stormName(z)} ahead` : '', sev: rough ? rough.level : z ? z.peak : 0, next }, 12e3)); } catch { /* no signal: friends see how old the last one is */ }
}
setInterval(tellFriends, 15e3); setTimeout(loadShares, 2500); setTimeout(() => loadFuel(), 3500);
// ---- places friends suggest ----
const openTips = () => (S.share?.msgs ?? []).filter(m => m.tip && !m.status);
/** A suggestion as a stop on this route, or why it can't be one yet. */
function tipPlace(m) {
  const r = route(), t = m.tip, who = S.share?.list.find(s => s.id === m.share)?.who ?? 'A friend'; if (!r) return { where: 'away' };
  const j = P.project(r, [t.lon, t.lat]);
  const p = { id: `tip-${m.id}`, kind: 'sight', type: 'tip', label: `Suggested by ${who}`, name: t.name, town: t.town || undefined, text: `${who} suggested this${t.note ? `: "${t.note}"` : '.'}`, lon: t.lon, lat: t.lat, osms: t.osm ? [t.osm] : [], min: t.food ? 45 : 20, score: 9, d: j.d, off: j.off };
  return { p, where: j.off > 40e3 ? 'away' : j.d < (S.nav ? S.d : 0) + 500 ? 'passed' : 'near' };
}
const tipStatus = (id, status) => { const m = S.share?.msgs.find(m => m.id === id); if (m) m.status = status; return api('/api/shares', { do: 'tip', id, status }, 15e3).then(gotShares).catch(() => {}); };
let tipAway = new Set(JSON.parse(localStorage.getItem('tipAway') ?? '[]')), tipBusy = false;
const keepAway = () => localStorage.setItem('tipAway', JSON.stringify([...tipAway].slice(-200)));
/** Suggestions for a later leg come up again once the route goes near them. */
function wakeTips() { for (const m of openTips()) if (tipAway.has(m.id) && tipPlace(m).where === 'near') { tipAway.delete(m.id); keepAway(); msgQueue.push({ ...m, who: S.share.list.find(s => s.id === m.share)?.who ?? 'A friend' }); } }
async function tellTip(m) {
  let { p, where } = tipPlace(m); const at = m.tip.town ? ` near ${m.tip.town}` : '', talk = t => { if (S.set.readMsgs) say(t); };
  if (where !== 'near') {
    if (where === 'away') { tipAway.add(m.id); keepAway(); }
    talk(`${m.who} suggests ${m.tip.name}${at}. ${where === 'away' ? 'It isn\'t on this route, so it\'s saved for later.' : 'You\'ve already passed it.'}`);
    return ask(`💡 ${m.who}: ${m.tip.name}${at} · ${where === 'away' ? 'saved for a later stage' : 'already passed'}`, [['❤️', () => reply(m, '❤️')], ['Open', () => openChat(m.share)]], 20);
  }
  tipBusy = true;
  try {
    const [x] = await Promise.all([loadDetour(p), loadHours([p])]); ({ p, where } = tipPlace(m)); if (where !== 'near' || !S.plan) return;
    const t = S.plan.sched.eta(p.d) + detourSec(p) / 2, shut = visitable(p, t) === false, extra = Math.max(1, Math.round(detourSec(p) / 60));
    talk(`${m.who} suggests ${p.name}${at}. ${m.tip.note ? `${m.tip.note.replace(/[.!?]?$/, '.')} ` : ''}It adds about ${extra} minute${extra > 1 ? 's' : ''} of driving. ${shut ? 'It may be closed when you get there.' : ''}`);
    ask(`💡 ${m.who}: ${p.name}${at} · +${x?.route ? '' : '~'}${span(extra * 60)} · ${clock(t, p.d)}${shut ? ' · may be closed' : ''}`, [['Add stop', () => { addStop(p, p.min, 'sight'); say(`Added ${p.name}.`); applyStops(); }], ['More', () => openStop(p, p.min)], ['No thanks', () => tipStatus(m.id, 'no')]], 45);
  } finally { tipBusy = false; }
}
const pictures = t => /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u.test(t) && !/^[\d\s#*]+$/.test(t);
function floatUp(t) { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; for (let i = 0; i < 4; i++) { const e = document.createElement('span'); e.className = 'floaty'; e.textContent = t.slice(0, 12); e.style.left = `${12 + Math.random() * 70}%`; e.style.animationDelay = `${i * 0.15}s`; document.body.append(e); setTimeout(() => e.remove(), 3500); } }
/** One message at a time, never over a turn that's coming up or another question on screen. */
setInterval(() => {
  if (S.share && S.plan) wakeTips();
  if (!msgQueue.length && !comings.length || tipBusy || document.hidden) return; const step = S.nav && nextStep(), v = S.gps?.speed ?? 0;
  if (step && v > 3 && step.d - S.d < v * 40 || !$('notice').hidden || waiting.length || window.speechSynthesis?.speaking) return;
  if (comings.length) { const on = comings[0].on, l = [...new Set(comings.filter(c => c.on === on).map(c => c.who))]; comings.splice(0, comings.length, ...comings.filter(c => c.on !== on)); return notice(on ? `👀 ${names(l)} ${l.length > 1 ? 'are' : 'is'} watching` : `${names(l)} stopped watching`, 4); }
  if (msgQueue[0].tip && !S.plan) return; const reading = S.tab === 'share' && S.shareView !== 'links', typing = reading && document.activeElement?.id === 'sayText'; if (typing && msgQueue[0].tip) return;
  const m = msgQueue.shift();
  if (typing) { // add it without a redraw, which would cut off dictation
    const to = S.shareTo ?? 'all', l = document.querySelector('#sheet .msgs'); if (l && (to === 'all' || to === m.share || S.share.list.length === 1)) { const p = document.createElement('p'), n = document.createElement('small'); n.textContent = `${m.who} · ${clock(m.t, S.nav ? S.d : 0)}`; p.append(n, m.text); l.querySelector('.dim')?.remove(); l.append(p); l.scrollTop = 1e9; msgSeen = Math.max(msgSeen, m.id); localStorage.setItem('msgSeen', msgSeen); }
    return;
  }
  if (reading) return renderTab();
  if (m.tip) return void tellTip(m);
  const pic = pictures(m.text); if (pic) floatUp(m.text); if (S.set.readMsgs) say(pic ? `${m.who} sent you some love.` : `${m.who} says: ${m.text.slice(0, 200)}`);
  ask(`💬 ${m.who}: ${m.text}`, [['❤️', () => reply(m, '❤️')], ['👍', () => reply(m, '👍')], ['Open', () => openChat(m.share)]], 20);
}, 3000);
const reply = (m, text) => api('/api/shares', { do: 'say', id: m.share, text }, 15e3).then(gotShares).catch(() => notice('That didn\'t send.'));
// ---- interesting places near the road ----
let rawSights = []; const detours = new Map(), sightTold = new Map(JSON.parse(localStorage.getItem('sightTold') ?? '[]'));
const OUTSIDE = new Set(['viewpoint', 'nature', 'ghost', 'art', 'history', 'mine', 'drive', 'building']);
const CATS = { sight: 'Curiosities', viewpoint: 'Viewpoints', nature: 'Natural wonders', ghost: 'Ghost towns', history: 'Monuments & ruins', museum: 'Museums & tours', drive: 'Scenic drives', building: 'Historic buildings', art: 'Statues & art', mine: 'Old mines' };
/** 0 off, 1 on, 2 favorite. The last three are off until asked for: there are a lot of them. */
const catOf = t => S.set.cats?.[t] ?? (['building', 'art', 'mine'].includes(t) ? 0 : 1);
/** A stop you're making anyway, close to this place. */
const besideStop = p => active().find(s => s !== p && s.kind !== 'sight' && !s.at && P.haversine([s.lon, s.lat], [p.lon, p.lat]) < 6500);
const rankOf = p => p.score + (catOf(p.type) === 2 ? 3 : 0) + (besideStop(p) ? 2 : 0);
/** Within your limits for kind, detour and time there. */
const fits = p => catOf(p.type) > 0 && detourSec(p) <= S.set.detour * (detours.get(p.id)?.route ? 60 : 90) && p.min <= S.set.visit;
const tellSight = (p, how) => { sightTold.set(p.id, how); localStorage.setItem('sightTold', JSON.stringify([...sightTold].slice(-300))); };
let picks = null; // added by hand, in picks.json
async function loadSights() {
  const r = route(); if (!r || !S.set.sights || S.sightsFor === r.id) return;
  try { picks ??= (await (await fetch('/picks.json')).json()).places; } catch {}
  clearTimeout(loadSights.t); let again = 0;
  try {
    const from = S.nav ? r.cumD.findIndex(d => d > S.d - 5000) : 0, j = await api('/api/sights', { path: r.coords.slice(Math.max(0, Math.min(from, r.coords.length - 2))) }, 30e3); if (route() !== r) return;
    rawSights = j.places; store.put('sights', rawSights); if (j.left) again = j.searching ? 8000 : 90e3; else S.sightsFor = r.id;
    S.sightState = j.left ? 'Still looking. More places will fill in.' : '';
  } catch { if (route() !== r) return; if (!rawSights.length) rawSights = await store.get('sights') ?? []; S.sightState = 'Can\'t look up more places right now.'; again = 90e3; }
  if (again) loadSights.t = setTimeout(loadSights, again);
  placeSights(); if (S.tab === 'stops' && S.kind === 'sight' && !S.open) renderTab();
}
function placeSights() {
  const r = route(); if (!r) return; placeFavs(); placeBorders(); placeLands(); placeTales(); placeWild();
  const mine = (picks ?? []).filter(p => P.reachable(r, p)), named = p => p.plain && mine.some(o => o.type === p.type && P.haversine([o.lon, o.lat], [p.lon, p.lat]) < 500); // the same viewpoint, with a name
  S.sights = [...rawSights.filter(p => !named(p)), ...mine].map(p => { const j = P.project(r, [p.lon, p.lat]), side = p.type === 'viewpoint' ? sideOf(P.pointAt(r, Math.max(0, j.d - 150)), P.pointAt(r, Math.min(r.dist, j.d + 150)), [p.lon, p.lat]) : undefined; if (p.hours && p.osm) hoursOf[p.osm] = p.hours; return { ...p, kind: 'sight', osms: p.osm ? [p.osm] : [], d: j.d, off: j.off, side }; })
    // The better it is, the farther off the road it may be.
    .filter(p => p.off < (p.score >= 5 ? 20e3 : p.score >= 3 ? 9e3 : 4e3) && p.d > 1000 && p.d < r.dist - 1000 && !(p.off > 4000 && p.d < 3000)).sort((a, b) => a.d - b.d);
}
/** Worth arriving at time t? Listed hours, and daylight for anything outdoors. null when hours aren't listed. */
function visitable(p, t) {
  const h = hoursAt(p, t).open; if (h === false) return false;
  if (OUTSIDE.has(p.type) && P.sunAltitude(p.lat, p.lon, t) < -3) return false;
  return h ?? (OUTSIDE.has(p.type) ? true : atNight(t, p.d) ? false : null);
}
const guessDetour = p => p.off * 1.35 * 2 / 15; // seconds, at about 35 mph on side roads
const detourSec = p => detours.get(p.id)?.sec ?? guessDetour(p);
/** Ask the router for the real detour: from the highway before it, in, and back onto the highway after. */
async function loadDetour(p) {
  const had = detours.get(p.id), r = route(); if (had && had.route === r.id && !had.bad || had?.busy) return had;
  detours.set(p.id, { ...had, busy: true });
  try {
    const pad = Math.max(12 * MI, p.off * 1.6), ai = Math.max(0, r.cumD.findLastIndex(d => d <= Math.max(S.nav ? S.d : 0, p.d - pad))), bi = Math.min(r.coords.length - 2, r.cumD.findIndex(d => d >= Math.min(r.dist, p.d + pad)) < 0 ? r.coords.length - 2 : r.cumD.findIndex(d => d >= Math.min(r.dist, p.d + pad)));
    const at = i => ({ lon: r.coords[i][0], lat: r.coords[i][1] }), brg = i => P.bearing(r.coords[i], r.coords[i + 1]);
    const j = await api('/api/route', { from: at(ai), heading: brg(ai), to: at(bi + 1), mid: [...P.keepStops(active().filter(s => s.d > (S.nav ? S.d : 0)), r.cumD[ai], r.cumD[bi], p), { ...at(bi), via: true, bearing: brg(bi), range: 60 }] }, 25e3);
    const x = P.detourOf(r, j.routes[0], r.cumD[ai], r.cumD[bi + 1]); detours.set(p.id, { ...x, route: r.id });
  } catch (e) { detours.set(p.id, { sec: had?.sec, bad: true, at: now() }); }
  if (S.open?.p?.id === p.id) renderTab();
  return detours.get(p.id);
}
/** Fuller descriptions, fetched only for places being looked at or about to be mentioned. */
async function about(list) {
  const ids = list.filter(p => p.wiki && !p.long && !p.asked).map(p => { p.asked = true; return p.id; }); if (!ids.length) return;
  try { const j = await api('/api/about', { ids }, 15e3); for (const p of [...S.sights, ...rawSights]) if (j.places[p.id]) Object.assign(p, j.places[p.id]); if (S.tab === 'stops' && (S.kind === 'sight' || S.open?.p?.kind === 'sight') && !$('sheetBody').contains(document.activeElement)) renderTab(); }
  catch (e) { console.warn('about', e.message); }
}
/** What stopping there does to the plan: new arrival, and planned stops that would be closed because of it. */
function sightEffect(p, min) {
  const o = options(), plain = P.schedule(route(), o), w = P.schedule(route(), { ...o, stops: [...o.stops, { d: p.d, sec: min * 60 + detourSec(p), ref: p }] });
  const misses = active().filter(s => s !== p && s.d > p.d && !s.at && hoursAt(s, plain.eta(s.d)).open !== false && (s.kind === 'sight' ? visitable(s, w.eta(s.d)) : hoursAt(s, w.eta(s.d)).open) === false);
  return { later: w.arrive - plain.arrive, arrive: w.arrive, misses };
}
/** Leave earlier or later to catch it? */
function sightTiming(p) {
  const t = S.plan.sched.eta(p.d), start = S.plan.sched.start ?? now(), c = P.catchIt(x => { const a = visitable(p, x); return a === false ? false : visitable(p, x + 1200) === false ? false : a; }, t, { earliest: S.nav ? 0 : Math.max(-6 * 3600, now() - start) });
  const dark = OUTSIDE.has(p.type) && P.sunAltitude(p.lat, p.lon, t) < -3, why = dark ? 'dark' : 'closed', at = s => clock(start + s, 0);
  if (c.ok) return !c.latest || c.latest > 3 * 3600 ? '' : S.nav ? `You have about ${span(c.latest)} to spare before it's too late to visit.` : `To catch it, leave by about ${at(c.latest)}.`;
  if (c.shift === null) return `It'll likely be ${why} when you get there.`;
  return c.shift < 0 ? `It'll likely be ${why} when you get there. <b>Leave by about ${at(c.shift)} to catch it.</b>` : S.nav ? `It'll likely be ${why} when you get there, until about ${span(c.shift)} later.` : `It'll likely be ${why} when you get there. Leaving at about ${at(c.shift)} or later would work.`;
}
const firstLine = p => { const m = (p.text ?? '').match(/^.{30,}?[.!?](?= [A-Z]|$)/); return (m ? m[0] : p.text ?? '').slice(0, 220); };
function sightInfo(p, min) {
  if (S.trip.stops.includes(p)) { const m = visitable(p, S.plan.sched.eta(p.d)) === false; return `<p>${esc(p.text ?? '')}</p>${m ? '<p class="warn">It may be closed or dark when you get there.</p>' : ''}`; }
  const x = detours.get(p.id), e = sightEffect(p, min), q = encodeURIComponent(`${p.name} ${p.town ?? ''}`), link = (u, l) => `<a href="${esc(u)}" target="_blank" rel="noopener">${l}</a>`, tm = sightTiming(p), cold = [10, 11, 0, 1, 2, 3].includes(new Date().getMonth());
  return `<p>${esc(p.text || `${p.label}. No description listed.`)}</p><p><b>${x?.route ? `About ${span(x.sec)} of extra driving` : `Roughly ${span(guessDetour(p))} of extra driving${x?.bad ? '' : ' (checking…)'}`}</b>, plus time there: people might spend about ${span(p.min * 60)}, but that's a guess from the kind of place it is. With ${span(min * 60)} there, you'd arrive ${clock(e.arrive, route().dist)}.${x?.step?.exits ? ` Exit ${esc(x.step.exits.split(';')[0])}.` : ''}${p.fee ? ' Charges admission.' : ''}</p>`
    + (tm ? `<p class="warn">${tm}</p>` : '') + (e.misses.length ? `<p class="warn">You'd miss ${esc(e.misses.map(s => s.name).join(', '))}: closed by the time you got there.</p>` : '')
    + (cold ? '<p class="dim"><small>Side roads and viewpoints can be closed or unplowed in winter. Look before you turn off.</small></p>' : '')
    + `<p><small>${[p.ao && link(`https://www.atlasobscura.com/places/${encodeURIComponent(p.ao)}`, 'Atlas Obscura'), p.wiki && link(`https://en.wikipedia.org/wiki/${encodeURIComponent(p.wiki)}`, 'Wikipedia'), p.site && link(p.site, 'Website'), link(`https://www.google.com/maps/search/?api=1&query=${q}`, 'Google Maps'), link(`https://duckduckgo.com/?q=${q}`, 'Search')].filter(Boolean).join(' · ')}</small></p>`;
}
let sightAt = 0, sightTrying = false;
/** While driving: speak up about one good place at a time, early enough to decide and still make the exit. */
async function watchSights() {
  if (!S.nav || !S.plan || S.trip.paused || !onRoute || (!S.set.sights && !S.favs.length) || sightTrying || document.hidden || !S.gps || S.gps.speed < 8 || now() - sightAt < 240) return;
  const step = nextStep(), v = S.gps.speed; if (step && step.d - S.d < v * 75) return; // not while a turn is coming up
  const tips = openTips().map(tipPlace).filter(x => x.where === 'near').map(x => x.p).filter(p => p.d > S.d + v * 300 && p.d < S.d + v * 2100 && !sightTold.has(p.id));
  const favs = S.favs.filter(p => p.tell && p.like > 0 && p.d > S.d + v * 300 && p.d < S.d + v * 2100 && !sightTold.has(favKey(p)) && !favInTrip(p) && favTimely(p, S.plan.sched.eta(p.d))).sort((a, b) => b.uses.length - a.uses.length || a.d - b.d);
  const quiet = !S.set.sights || now() - sightAt < 600, near = quiet ? [] : S.sights.filter(p => fits(p) && rankOf(p) >= S.set.sights && p.d > S.d + v * 300 && p.d < S.d + v * 2100 && !sightTold.has(p.id) && !S.trip.stops.some(s => s.id === p.id)).sort((a, b) => rankOf(b) - rankOf(a)).slice(0, 4);
  sightTrying = true;
  try {
    for (const p of favs) {
      const x = await loadDetour(p); if (!x?.route || x.route !== route()?.id || !S.nav) continue;
      if (x.sec > Math.max(S.set.detour, 20) * 60) { tellSight({ id: favKey(p) }, 'far'); continue; }
      const lead = (x.exit - S.d) / v; if (lead < 240 || lead > 1200) continue;
      const s2 = nextStep(); if (s2 && s2.d - S.d < v * 45) return;
      sightAt = now(); tellSight({ id: favKey(p) }, 'told');
      const exit = x.step?.exits ? `exit ${x.step.exits.split(';')[0]}` : 'the turn', extra = Math.round(x.sec / 60), hr = hoursAt(p, S.plan.sched.eta(p.d)), min = L.usualMinutes(p.uses);
      roadside(p, '⭐', () => offer(`One of your favorites is ahead: ${p.name}. ${p.note ? `${p.note.replace(/[.!?]*$/, '')}. ` : ''}${hr.open === null && p.uses.includes('food') ? 'Its hours aren\'t listed. ' : ''}${exit[0].toUpperCase()}${exit.slice(1)}, in ${spokenMiles(x.exit - S.d)}${extra > 2 ? `, about ${extra} extra minutes of driving` : ''}.`,
        `★ ${p.name} · ${exit} in ${miles(x.exit - S.d)} · +${span(x.sec)}`, [['Add stop', () => { addStop(p, min); say(`Added ${p.name}.`); applyStops(); }], ['More', () => openStop(p, min)], ['Not today', () => {}]], 60));
      return;
    }
    for (const p of quiet ? [] : [...tips, ...near]) {
      if (visitable(p, S.plan.sched.eta(p.d) + guessDetour(p) / 2) === false) continue;
      const [x] = await Promise.all([loadDetour(p), about([p])]); if (!x?.route || x.route !== route()?.id || !S.nav) continue;
      if (x.sec > S.set.detour * 60) { tellSight(p, 'far'); continue; }
      const lead = (x.exit - S.d) / v; if (lead < 240 || lead > 1200) continue; // 4 to 20 minutes before the exit
      if (visitable(p, S.plan.sched.eta(p.d) + x.sec / 2) === false || sightEffect(p, p.min).misses.length) continue;
      const s2 = nextStep(); if (s2 && s2.d - S.d < v * 45) return;
      sightAt = now(); tellSight(p, 'told');
      const beside = besideStop(p), exit = x.step?.exits ? `exit ${x.step.exits.split(';')[0]}` : 'the turn', extra = Math.max(1, Math.round(x.sec / 60));
      roadside(p, '🔭', () => offer(`Possible stop: ${p.name}. ${firstLine(p)} ${beside ? `It's close to your stop at ${beside.name}. ` : ''}It adds about ${extra} minute${extra > 1 ? 's' : ''} of driving, and maybe ${spokenSpan(p.min * 60)} there. ${exit[0].toUpperCase()}${exit.slice(1)}, in ${spokenMiles(x.exit - S.d)}.`,
        `🔭 ${p.name} · ${exit} in ${miles(x.exit - S.d)} · +${span(x.sec)}`, [['Add stop', () => { addStop(p, p.min, 'sight'); say(`Added ${p.name}.`); applyStops(); }], ['More', () => openStop(p, p.min)], ['No thanks', () => { tellSight(p, 'no'); if (p.type === 'tip') tipStatus(+p.id.slice(4), 'no'); }]], 60));
      return;
    }
  } finally { sightTrying = false; }
}
setInterval(watchSights, 10e3);
// ---- viewpoints right beside the road: a few miles' notice, since the sign itself comes too late to decide ----
const viewSaid = new Set();
function watchViews() {
  if (!S.set.sights || !catOf('viewpoint') || S.trip.paused || !onRoute || !S.plan || (S.gps?.speed ?? 0) < 8) return;
  const p = nextView(S.sights, S.d, x => viewSaid.has(x.id) || sightTold.get(x.id) === 'no' || S.trip.stops.some(s => s.id === x.id)); if (!p) return;
  const left = p.d - S.d, step = nextStep(); if (left > 1.8 * MI && (!hushed() || step && step.d - S.d < S.gps.speed * 30)) return; // waits for a quiet moment, but not past two miles
  viewSaid.add(p.id); if (visitable(p, S.plan.sched.eta(p.d)) === false) return; tellSight(p, 'told'); const name = p.plain ? 'Viewpoint' : p.name;
  offer(`${name} coming up on the right, in ${spokenMiles(left)}.`, `${name} · on the right in ${miles(left)}`, [['Add stop', () => { addStop(p, p.min, 'sight'); say(`Added ${name}.`); applyStops(); }], ['More', () => openStop(p, p.min)], ['No thanks', () => tellSight(p, 'no')]], 60);
}
/** Parked by a place you marked bad for something: say so before anyone gets out. Once per visit. */
const warned = new Map();
setInterval(() => {
  const g = S.gps; if (!g || now() - g.t > 30 || (g.speed ?? 0) > 2) return;
  for (const f of places) { const text = P.haversine([f.lon, f.lat], [g.lon, g.lat]) < 250 && now() - (warned.get(f.id) ?? 0) > 3 * 3600 && L.caution(f); if (text) { warned.set(f.id, now()); say(text); notice(`⚠️ ${text}`, 60); return; } }
}, 3000);
// ---- favorite places: kept on the laptop, with a copy on the phone. Saving works without a signal and catches up later ----
let places = JSON.parse(localStorage.getItem('places') ?? '[]'), placeQ = JSON.parse(localStorage.getItem('placeQ') ?? '[]');
const keepPlaces = () => { localStorage.setItem('places', JSON.stringify(places)); localStorage.setItem('placeQ', JSON.stringify(placeQ)); };
const favKey = p => `${p.fid}@${S.trip.day ?? S.trip.to.name}`, favInTrip = p => S.trip.stops.some(s => s.fid === p.fid || L.samePlace(p, s) || P.haversine([s.lon, s.lat], [p.lon, p.lat]) < 150);
/** Worth bringing up at time t: right time of day for what it's for, and not known to be closed. */
function favTimely(p, t) { const h = hoursAt(p, t).open, hour = new Date((t + offsetAt(p.d)) * 1000).getUTCHours(); return h !== false && L.suitsNow(p.uses, { hour, dark: P.sunAltitude(p.lat, p.lon, t) < -3 }).length > 0; }
function placeFavs() {
  const r = route(); if (!r) { S.favs = []; return; }
  S.favs = places.map(f => { const j = P.project(r, [f.lon, f.lat]); return { ...f, fid: f.id, id: f.src ?? `fav-${f.id}`, d: j.d, off: j.off }; }).filter(p => p.off < 24e3 && p.d > 500 && p.d < r.dist - 500).sort((a, b) => a.d - b.d);
}
function placesChanged() { keepPlaces(); placeFavs(); if (route()) drawRoute(); }
let placesBusy = false;
async function loadPlaces() {
  if (placesBusy) return; placesBusy = true;
  try {
    while (placeQ.length) { const x = placeQ[0]; try { await api('/api/places', x, 12e3); } catch (e) { if (!/can't be saved/.test(e.message)) throw e; } placeQ = placeQ.filter(y => y !== x); keepPlaces(); }
    const j = await api('/api/places', undefined, 12e3), was = JSON.stringify(places); if (!placeQ.length) places = j.list; if (JSON.stringify(places) !== was) placesChanged();
  } catch { /* the queue waits for the laptop */ } finally { placesBusy = false; }
}
setTimeout(loadPlaces, 2500); setInterval(() => { if (placeQ.length || !document.hidden) loadPlaces(); }, 60e3);
const newPlace = p => ({ id: Math.random().toString(36).slice(2, 12).padEnd(8, '0'), src: p.id ?? null, osms: p.osms ?? [], kind: p.kind ?? 'place', major: p.major, like: 1, bad: [], info: null, name: p.name, town: p.town ?? (p.d != null ? townAt(p.d) ?? '' : ''), lon: p.lon, lat: p.lat, uses: { truck: ['gas'], gas: ['gas'], food: ['food'], sight: ['fun'] }[p.kind] ?? [], note: '', tell: true, added: Math.floor(now()) });
function keepPlace(f) { const c = L.cleanPlace(f); if (!c) return false; places = [...places.filter(x => x.id !== c.id), c]; placeQ = [...placeQ.filter(x => x.place?.id !== c.id), { do: 'save', place: c }]; placesChanged(); loadPlaces(); return true; }
function dropPlace(id) { places = places.filter(x => x.id !== id); placeQ = [...placeQ.filter(x => x.place?.id !== id), { do: 'drop', id }]; placesChanged(); loadPlaces(); }
/** Keep where the car is right now, before asking anything: these spots have no name and often no signal. */
function saveSpot() {
  const g = S.gps; if (!g || now() - g.t > 120) return notice('No fresh location yet. Try again in a moment.');
  const town = route() && onRoute ? (townAt(S.d) ?? '') : '', f = newPlace({ name: town ? `Spot near ${town.split(',')[0]}` : `Spot saved ${new Date().toLocaleDateString()}`, town, lon: g.lon, lat: g.lat, kind: 'place' });
  if (!keepPlace(f)) return notice('That spot couldn\'t be saved.');
  notice('Spot saved. Add what it\'s good for, if you like.', 6); S.open = { fav: L.favOf(places, { ...f, fid: f.id }) }; S.tab = 'stops'; $('sheet').hidden = false; renderTab(); $('sheet').scrollTop = 0; renderButtons();
}
/** Favorites a short walk from this stop: gas here, and a place for the dog across the road. */
const nextDoorText = p => { const l = L.nextDoor(places, p); return l.length ? `<p><b>A short walk away</b>${l.map(f => `<br>★ ${esc(f.name)}${f.uses.length ? `, ${esc(f.uses.map(u => L.USES[u][1].toLowerCase()).join(' and '))}` : ''} <small>(${miles(P.haversine([f.lon, f.lat], [p.lon, p.lat]))})</small>`).join('')}</p>` : ''; };
const mark = p => ({ 1: '★ ', '-1': '👎 ' })[L.favOf(places, p)?.like] ?? '';
const useText = p => [p.uses.length && `Good: ${p.uses.map(u => L.USES[u][1].toLowerCase()).join(', ')}`, p.bad.length && `Bad: ${p.bad.map(u => L.USES[u][1].toLowerCase()).join(', ')}`].filter(Boolean).join('. ');
const infoLines = i => !i ? '' : [i.address && esc(i.address), i.phone && `<a href="tel:${esc(i.phone.replace(/[^+\d]/g, ''))}">${esc(i.phone)}</a>`, i.website && `<a href="${esc(i.website)}" target="_blank" rel="noopener">Website</a>`, i.dogs && esc(i.dogs), i.fee && esc(i.fee)].filter(Boolean).join(' · ');
function favInfo(p, mine) {
  const f = L.favOf(places, p), x = p.fid && !mine && detours.get(p.id); if (!f) return '';
  return `<p>${[useText(f) && `<b>${esc(useText(f))}</b>`, esc(f.note), infoLines(f.info)].filter(Boolean).join('<br>')}</p>${x ? `<p>${x.route ? `About ${span(Math.max(60, x.sec))} of extra driving` : `Roughly ${span(Math.max(60, guessDetour(p)))} of extra driving`}</p>` : ''}`;
}
function favRows(sched, row) {
  const use = S.favUse ?? 'all', of = p => use === 'all' || p.uses.includes(use), ahead = S.favs.filter(p => p.d > sched.d0 && p.like >= 0 && of(p) && !favInTrip(p)), have = Object.keys(L.USES).filter(u => places.some(p => p.uses.includes(u))), here = S.gps ? [S.gps.lon, S.gps.lat] : P.pointAt(route(), sched.d0), far = p => P.haversine(here, [p.lon, p.lat]);
  const rest = S.favAll ? places.filter(p => of(p) && !ahead.some(a => a.fid === p.id)).sort((a, b) => far(a) - far(b)) : []; favRows.ahead = ahead; favRows.rest = rest;
  return (have.length > 1 ? `<div class="chips">${[['all', 'All'], ...have.map(u => [u, `${L.USES[u][0]} ${L.USES[u][1]}`])].map(([k, l]) => `<button data-use="${k}" aria-pressed="${use === k}">${l}</button>`).join('')}</div>` : '')
    + (ahead.map((p, i) => { const t = sched.eta(p.d), h = hoursAt(p, t); return row(p, i, 'data-fav', `${miles(p.d - sched.d0)}<small>${clock(t, p.d)}</small>`, [esc(p.town), esc(useText(p)), `+${span(Math.max(60, detourSec(p)))} drive`, h.open === false ? `⚠️ ${h.text}` : p.uses.some(u => ['food', 'gas'].includes(u)) ? h.text : ''].filter(Boolean).join(' · ') + (p.note ? `<br>${esc(p.note.slice(0, 110))}` : '')); }).join('') || `<p class="dim">${places.length ? 'None of your favorites are ahead on this route.' : 'No favorites yet. Open any stop and tap ☆, or tap "Save spot" in the menu.'}</p>`)
    + (S.favAll ? `<h3>Everywhere else</h3>${rest.map((p, i) => row({ ...p, fid: p.id }, i, 'data-rest', miles(far(p)), [esc(p.town), esc(useText(p))].filter(Boolean).join(' · '))).join('') || '<p class="dim">No others.</p>'}` : places.length > ahead.length ? '<button class="wide" id="favAll">Show all my favorites</button>' : '');
}
function wireFavs(box) {
  box.querySelectorAll('[data-use]').forEach(b => b.onclick = () => { S.favUse = b.dataset.use; renderTab(); });
  box.querySelectorAll('[data-fav]').forEach(b => b.onclick = () => { const p = favRows.ahead[+b.dataset.fav]; openStop(p, L.usualMinutes(p.uses)); });
  box.querySelectorAll('[data-rest]').forEach(b => b.onclick = () => { S.open = { fav: favRows.rest[+b.dataset.rest] }; renderTab(); });
  const a = box.querySelector('#favAll'); if (a) a.onclick = () => { S.favAll = true; renderTab(); };
}
/** Known places by a saved pin, so a stop at a business gets the business and not a bare point. */
const nearPin = f => { const seen = new Set(); return [...S.pois, ...S.food].map(p => ({ p, m: P.haversine([p.lon, p.lat], [f.lon, f.lat]) })).filter(x => x.m < 300 && !seen.has(x.p.name) && seen.add(x.p.name)).sort((a, b) => a.m - b.m).slice(0, 6).map(x => x.p); };
async function attach(o, p) {
  const f = o.fav; Object.assign(f, { name: p.name, src: p.id ?? null, osms: p.osms ?? (p.osm ? [p.osm] : []), kind: p.kind ?? 'place', major: !!p.major, lon: p.lon, lat: p.lat, town: p.town ?? f.town }); renderTab(); await lookUp(o);
}
/** Fill in address, phone, website and hours for a real business. */
async function lookUp(o) {
  const f = o.fav, osm = f.osms?.[0]; if (!osm || f.info || o.asked === osm) return; o.asked = osm;
  try { const { place: b } = await api('/api/business', { osm }, 20e3); if (!b || S.open?.fav?.id !== f.id) return; const g = S.open.fav; g.info = b.info; g.town ||= b.town; if (b.info.hours) hoursOf[osm] = b.info.hours; if (places.some(x => x.id === g.id)) { const kept = places.find(x => x.id === g.id); if (kept.osms[0] === osm) keepPlace({ ...kept, info: b.info }); } if (!document.activeElement?.matches('#sheet input')) renderTab(); } catch { o.asked = null; }
}
function favForm(box, o) {
  const f = o.fav = { ...o.fav, uses: [...o.fav.uses], bad: [...o.fav.bad] }, back = () => { S.open = o.back ?? null; if (!o.back) S.kind = 'fav'; document.activeElement?.blur(); renderTab(); }; const near = [...nearPin(f), ...(o.around ?? [])].filter((p, i, a) => a.findIndex(x => x.name === p.name) === i).slice(0, 10);
  const tag = k => f.uses.includes(k) ? 'aria-pressed="true" class="good"' : f.bad.includes(k) ? 'aria-pressed="true" class="bad"' : 'aria-pressed="false"'; $('sheetTitle').textContent = o.isNew ? 'Rate or save' : 'Your place'; lookUp(o);
  box.innerHTML = `<button class="wide" id="back">← Back</button><label class="f">Name<input id="pName" maxlength="80" value="${esc(f.name)}"></label>${infoLines(f.info) ? `<p>${infoLines(f.info)}</p>` : ''}
    ${f.osms.length ? '' : `<h3>Is it one of these?</h3><div class="chips">${near.map((p, i) => `<button data-near="${i}">${esc(p.name)}</button>`).join('')}${o.around ? '' : '<button id="pAround">Look up businesses here</button>'}</div>${o.around && !near.length ? '<p class="dim">No businesses listed here.</p>' : ''}<p class="dim"><small>If not, keep it as a pin with your own name. Looking up sends this location to a public map service.</small></p>`}
    <h3>Overall</h3><div class="chips"><button data-like="1" aria-pressed="${f.like === 1}">👍 I like it</button><button data-like="-1" aria-pressed="${f.like === -1}">👎 I don't</button></div>
    <h3>Good or bad for</h3><div class="chips">${Object.entries(L.USES).map(([k, [i, l]]) => `<button data-u="${k}" ${tag(k)}>${i} ${l}</button>`).join('')}</div><p class="dim"><small>Tap once for good, again for bad, a third time to clear.</small></p>
    <label class="f">Note<input id="pNote" maxlength="300" placeholder="What to remember about it" value="${esc(f.note)}"></label>
    <label class="f"><input type="checkbox" id="pTell" ${f.tell ? 'checked' : ''}> Tell me when I'm coming up on it</label>
    <button class="primary" id="pSave">Save</button><p class="dim"><small>${[esc(f.town), `${f.lat.toFixed(5)}, ${f.lon.toFixed(5)}`].filter(Boolean).join(' · ')} · <a href="https://www.google.com/maps/search/?api=1&query=${f.lat},${f.lon}" target="_blank" rel="noopener">Google Maps</a><br>Favorites are yours alone. Friends only see one if you add it to a trip, and overnight stops follow your friends setting.</small></p>
    ${o.isNew ? '' : '<button class="wide" id="pDrop">Forget this place</button>'}`;
  const q = s => box.querySelector(s); q('#back').onclick = back; q('#pName').oninput = e => { f.name = e.target.value; }; q('#pNote').oninput = e => { f.note = e.target.value; }; q('#pTell').onchange = e => { f.tell = e.target.checked; };
  box.querySelectorAll('[data-u]').forEach(b => b.onclick = () => { const u = b.dataset.u, was = f.uses.includes(u) ? 'good' : f.bad.includes(u) ? 'bad' : ''; f.uses = f.uses.filter(x => x !== u); f.bad = f.bad.filter(x => x !== u); if (!was) f.uses.push(u); else if (was === 'good') f.bad.push(u); renderTab(); });
  box.querySelectorAll('[data-like]').forEach(b => b.onclick = () => { const v = +b.dataset.like; f.like = f.like === v ? 0 : v; renderTab(); });
  box.querySelectorAll('[data-near]').forEach(b => b.onclick = () => attach(o, near[+b.dataset.near]));
  const ar = q('#pAround'); if (ar) ar.onclick = async () => { ar.textContent = 'Looking…'; try { o.around = (await api('/api/around', { lon: f.lon, lat: f.lat }, 12e3)).results; } catch { notice('Can\'t look that up right now.'); } if (S.open === o) renderTab(); };
  q('#pSave').onclick = () => { if (!keepPlace(f)) return notice('That place couldn\'t be saved.'); notice(f.like < 0 ? 'Saved. It won\'t be suggested.' : 'Saved.'); back(); };
  const d = q('#pDrop'); if (d) d.onclick = () => { if (!d.dataset.sure) { d.dataset.sure = 1; d.textContent = 'Tap again to remove it'; return; } dropPlace(f.id); notice('Removed.'); S.open = null; S.kind = 'fav'; renderTab(); };
}
function openFood(spot) {
  S.open = { spot, type: 'all', more: 8 }; S.tab = 'stops'; $('sheet').hidden = false; renderTab(); $('sheet').scrollTop = 0; renderButtons();
  loadHours(spot.places.slice().sort((a, b) => a.off - b.off).slice(0, 100));
}
function foodList(box, o) {
  const all = eats(o.spot), t = S.plan.sched.eta(o.spot.d), list = all.filter(p => o.type === 'all' || p.eat === o.type).sort((x, y) => L.rank(places, y) - L.rank(places, x)), has = k => all.some(p => p.eat === k);
  $('sheetTitle').textContent = `Food in ${o.spot.town || townAt(o.spot.d)}`;
  box.innerHTML = `<button class="wide" id="back">← All stops</button><p>${miles(o.spot.d - S.plan.sched.d0)} ahead · arrive ${clock(t, o.spot.d)}</p>
    <div class="chips">${[['all', 'All'], ['fast_food', 'Fast food'], ['restaurant', 'Sit-down'], ['cafe', 'Coffee']].filter(([k]) => k === 'all' || has(k)).map(([k, l]) => `<button data-type="${k}" aria-pressed="${o.type === k}">${l}</button>`).join('')}</div>`
    + (list.slice(0, o.more).map((p, i) => `<button class="row" data-eat="${i}"><span class="grow"><b>${mark(p)}${esc(p.name)}</b><small>${[{ fast_food: 'Fast food', restaurant: 'Sit-down', cafe: 'Coffee' }[p.eat], p.off > 500 ? `${(p.off / MI).toFixed(1)} mi off the road` : 'by the road', esc(hoursAt(p, t).text)].join(' · ')}</small></span></button>`).join('') || '<p class="dim">Nothing here looks open when you arrive.</p>')
    + (list.length > o.more ? `<button class="wide" id="more">Show ${Math.min(12, list.length - o.more)} more</button>` : '')
    + '<p class="dim"><small>Places listed as closed when you arrive are left out. If hours aren\'t listed, it goes by usual mealtimes, so call ahead.</small></p>';
  box.querySelector('#back').onclick = () => { S.open = null; renderTab(); };
  box.querySelectorAll('[data-type]').forEach(b => b.onclick = () => { o.type = b.dataset.type; o.more = 8; renderTab(); });
  box.querySelectorAll('[data-eat]').forEach(b => b.onclick = () => { openStop(list[+b.dataset.eat], 45, o); });
  const m = box.querySelector('#more'); if (m) m.onclick = () => { o.more += 12; renderTab(); };
}
function openStop(p, min, back) {
  const have = S.trip.stops.find(s => s === p || (p.id && s.id === p.id && !s.done));
  if (p.kind === 'sight') { p = S.sights.find(x => x.id === p.id) ?? p; loadDetour(p); about([p]); } else if (p.fid && !have) loadDetour(p);
  S.open = { p: have ?? p, min: have ? Math.round(have.sec / 60) : min ?? (p.kind === 'rest' ? 15 : p.min ?? 20), back };
  S.tab = 'stops'; $('sheet').hidden = false; renderTab(); $('sheet').scrollTop = 0; renderButtons();
}
const worstText = c => !c.worst || c.peak < 1 ? 'nothing notable ahead' : `worst is ${esc((c.worst.sev > (c.worst.w?.sev ?? 0) ? topAlert(c.worst).name : c.worst.w.label).toLowerCase())} near ${esc(c.worst.town ?? '')}, ${clock(c.worst.t, c.worst.d)}`;
function sightRows(sched, on, row) {
  if (!S.set.sights) return '<p class="dim">Interesting places are turned off in Setup.</p>';
  const all = S.sights.filter(p => p.d > sched.d0 + 1000 && !on.has(p.id) && fits(p) && (S.sightAll || rankOf(p) >= S.set.sights)), show = all.slice(0, S.more); sightRows.list = show; about(show);
  return (S.sightState ? `<p class="dim">${esc(S.sightState)}</p>` : '') + (show.map((p, i) => { const t = sched.eta(p.d), v = visitable(p, t), dark = OUTSIDE.has(p.type) && P.sunAltitude(p.lat, p.lon, t) < -3; return row(p, i, 'data-sight', `${miles(p.d - sched.d0)}<small>${clock(t, p.d)}</small>`, [esc(p.label), esc(p.town ?? ''), `+${span(Math.max(60, detourSec(p)))} drive, ~${span(p.min * 60)} there`, besideStop(p) && `by your ${esc(besideStop(p).name)} stop`, v === false ? `⚠️ ${dark ? 'dark' : 'closed'} when you arrive` : hoursAt(p, t).text].filter(Boolean).join(' · ') + (p.text ? `<br>${esc(firstLine(p).slice(0, 110))}${firstLine(p).length > 110 ? '…' : ''}` : '')); }).join('') || (S.sightState ? '' : '<p class="dim">Nothing that stands out ahead.</p>'))
    + (all.length > S.more ? '<button class="wide" id="moreSights">Show more</button>' : '') + `<button class="wide" id="allSights">${S.sightAll ? 'Only the best' : 'Include smaller places'}</button><button class="wide" id="sightSet">Change limits and categories</button>`;
}
/** The best places on the way, and whether this leaving time catches them. */
function departSights(sched) {
  const top = S.set.sights ? S.sights.filter(p => fits(p) && rankOf(p) >= 5).sort((a, b) => rankOf(b) - rankOf(a)).slice(0, 6).sort((a, b) => a.d - b.d) : []; if (!top.length) return '';
  return '<h3>Interesting places at this leaving time</h3>' + top.map(p => { const t = sched.eta(p.d), v = visitable(p, t); return `<button class="row" data-sight="${esc(p.id)}"><span class="ic">${v === false ? '⚠️' : '🔭'}</span><span class="grow"><b>${esc(p.name)}</b><small>${sightTiming(p) || (v === null ? 'Hours not listed' : 'You\'d get there in time.')}</small></span><span class="t">${clock(t, p.d)}</span></button>`; }).join('');
}
function stopDetail(box, o) {
  const p = o.p, mine = S.trip.stops.includes(p), opts = options(), arrive = P.schedule(route(), { ...opts, stops: opts.stops.filter(s => s.ref !== p) }).eta(p.d);
  opts.stops = opts.stops.filter(s => s.ref !== p);
  const max = Math.max(12, Math.ceil(o.min / 60)), curve = P.dwellCurve(route(), S.samples, opts, p.d, { maxHours: max }), top = Math.max(...curve.map(c => c.sum), 0.1);
  const exact = P.dwellCurve(route(), S.samples, opts, p.d, { maxHours: o.min / 60, step: Math.max(1, o.min) }).at(-1), none = curve[0], best = P.bestDwell(curve, 0, max * 60);
  const slow = c => c.bad > 0.1 ? `${span(c.bad * 3600)} slow or hazardous` : 'no hazardous stretches';
  const here = P.weatherAt(nearest(p.d)?.wx, arrive);
  const change = o.min === 0 ? '' : exact.unknown > none.unknown + 0.5 ? 'Part of the later drive would fall beyond the forecast.' : exact.sum < none.sum * 0.85 ? 'Better weather than driving straight through.' : exact.sum > none.sum * 1.15 ? 'Worse weather than driving straight through.' : 'About the same weather as driving straight through.';
  $('sheetTitle').textContent = p.name;
  box.innerHTML = `<button class="wide" id="back">← ${o.back ? 'More places here' : 'All stops'}</button>
    <p>${esc(p.town ?? townAt(p.d))} · ${miles(p.d - S.plan.sched.d0)} ahead · arrive ${clock(arrive, p.d)}${here ? `<br>${here.icon} ${esc(here.label)}, ${tempF(here.temp)} when you get there` : ''}${p.noToilets ? '<br>Parking only, no restrooms listed' : ''}${hoursAt(p, arrive).text ? `<br>${esc(hoursAt(p, arrive).text.replace(/^./, c => c.toUpperCase()))}` : ''}${p.unsure ? '<br>May be on the other side of the highway; check the signs' : ''}</p>${p.kind === 'sight' ? sightInfo(p, o.min) : favInfo(p, mine)}${nextDoorText(p)}<button class="wide" id="star">${{ 1: '★ You like this. Change or add notes', '-1': '👎 You don\'t like this. Change it', 0: '📝 You have notes on this' }[L.favOf(places, p)?.like] ?? '☆ Rate or save this place'}</button>${mine && p.night ? `<label class="f">Leave in the morning at<select id="wake"><option value="">Set length instead</option>${[...Array(24)].map((_, h) => `<option value="${h}" ${h === p.wake ? 'selected' : ''}>${hourName(h)}</option>`).join('')}</select></label>` : ''}
    <div class="dwell"><button id="less" aria-label="Shorter stay">−</button><b aria-live="polite">${o.min ? span(o.min * 60) : 'No stop'}</b><button id="longer" aria-label="Longer stay">+</button></div>
    <div class="chips">${(p.kind === 'sight' ? [10, 20, 30, 60, 90] : p.kind === 'food' ? [20, 30, 45, 60, 90] : [15, 30, 60, 180, 240, 360]).map(m => `<button data-m="${m}" aria-pressed="${m === o.min}">${span(m * 60)}</button>`).join('')}</div>
    <h3>What that does to the rest of the drive</h3>
    <div class="bars">${curve.map(c => `<button data-m="${c.min}" class="s${c.peak}" aria-pressed="${Math.abs(c.min - o.min) < 15}" aria-label="Stay ${c.min} minutes: ${P.SEV[c.peak]}"><i style="height:${Math.max(6, c.sum / top * 100)}%"></i></button>`).join('')}</div>
    <div class="axis"><span>No stop</span><span>Weather risk by length of stay</span><span>${max} h</span></div>
    <p><b>${o.min ? `Leave ${clock(exact.leave, p.d)}, arrive ${clock(exact.arrive, route().dist)}` : `Drive through, arrive ${clock(none.arrive, route().dist)}`}</b><br>${slow(exact)}; ${worstText(exact)}. ${change}</p>
    ${o.min ? `<p class="dim">Without this stop: ${slow(none)}; ${worstText(none)}.</p>` : ''}
    ${best.min && best.min !== o.min && best.sum < exact.sum * 0.8 ? `<button class="wide" data-m="${best.min}">Best for weather: ${span(best.min * 60)}</button>` : ''}
    ${mine ? `<button class="wide" id="remove">Remove from trip</button>` : `<button class="primary" id="add" ${o.min ? '' : 'disabled'}>Add this stop</button>`}`;
  const set = m => {
    o.min = clamp(m, mine ? 5 : 0, 48 * 60);
    if (mine) { p.sec = o.min * 60; delete p.wake; clearTimeout(set.t); set.t = setTimeout(saveTrip, 800); compute(); }
    document.activeElement?.blur(); renderTab();
  };
  box.querySelectorAll('[data-m]').forEach(b => b.onclick = () => set(+b.dataset.m));
  const step = o.min < 60 ? 5 : o.min < 180 ? 15 : 30;
  box.querySelector('#less').onclick = () => set(o.min - (o.min <= 60 ? 5 : o.min <= 180 ? 15 : 30));
  box.querySelector('#longer').onclick = () => set(o.min + step);
  box.querySelector('#back').onclick = () => { S.open = o.back ?? null; renderTab(); };
  const wk = box.querySelector('#wake'); if (wk) wk.onchange = () => { if (wk.value === '') delete p.wake; else p.wake = +wk.value; wk.blur(); saveTrip(); compute(); renderTab(); };
  box.querySelector('#star').onclick = () => { S.open = { fav: L.favOf(places, p) ?? newPlace(p), isNew: !L.favOf(places, p), back: o }; renderTab(); };
  const add = box.querySelector('#add'), rm = box.querySelector('#remove');
  if (add) add.onclick = () => { addStop(p, o.min); S.open = null; applyStops(); };
  if (rm) rm.onclick = () => { S.trip.stops = S.trip.stops.filter(s => s !== p); S.open = null; applyStops(); };
}
function addStop(p, min, why) {
  if (String(p.id).startsWith('tip-')) tipStatus(+p.id.slice(4), 'added');
  S.trip.stops.push({ id: p.id, osms: p.osms, major: p.major, kind: p.kind, name: p.name, town: p.town, lon: p.lon, lat: p.lat, d: p.d, sec: min * 60, on: true, why, ...(p.fid && { fid: p.fid, uses: p.uses }), ...(p.uses?.includes('camp') && { camp: true }), ...(p.kind === 'sight' && { checked: true, type: p.type, label: p.label, score: p.score, text: p.text, min: p.min, ao: p.ao, wiki: p.wiki, site: p.site, off: p.off }) });
  S.trip.stops.sort((a, b) => a.d - b.d);
}
/** Route from where you are (or the start) through the stops that are switched on. */
async function fetchRoute(also = null) {
  const r = route(), g = S.nav ? S.gps : null, d0 = S.nav ? S.d : 0;
  const routed = [...active().filter(s => !s.at && !s.noRoute && s.d > d0), ...(also ? [also] : [])];
  const mid = [...routed, ...(r.vias ?? []).filter(v => v.d > d0 + 3000)].sort((a, b) => a.d - b.d).map(({ lon, lat, name, via, bearing, range }) => ({ lon, lat, name, via, bearing, range }));
  const from = g ?? S.trip.from;
  const j = await api('/api/route', { from: { lon: from.lon, lat: from.lat }, to: S.trip.to, mid, freeways: !!S.set.freeways, avoid: S.trip.avoid, heading: g?.speed > 4 ? g.heading ?? undefined : undefined });
  return { r: j.routes[0], routed: routed.sort((a, b) => a.d - b.d) };
}
let stopSeq = 0;
/** Stops changed: show the effect at once, then fetch exact directions in and out of them. */
async function applyStops() {
  const n = ++stopSeq; saveTrip(); compute(); if (S.tab) renderTab();
  if (S.nav && !S.gps) return;
  const old = route();
  try {
    const got = await fetchRoute(); if (n !== stopSeq || route() !== old) return;
    // If the mapped spot snaps to some back road, stay on the highway and just count the time.
    // Compare only the miles around the stop: small timing differences add up over a whole trip.
    const extra = s => {
      const a = Math.max(S.nav ? S.d : 0, s.d - 12 * MI), b = Math.min(old.dist, s.d + 12 * MI), [x, y] = [a, b].map(d => P.project(got.r, P.pointAt(old, d)));
      return x.off > 500 || y.off > 500 ? 0 : P.modelTime(got.r, y.d) - P.modelTime(got.r, x.d) - (P.modelTime(old, b) - P.modelTime(old, a));
    };
    const odd = got.routed.filter(s => s.kind && !s.checked && extra(s) > 600);
    got.routed.forEach(s => { s.checked = true; });
    if (odd.length) { odd.forEach(s => { s.noRoute = true; }); return applyStops(); }
    setRoute(got.r, got.routed);
  } catch (e) { if (n === stopSeq) notice(`Stop times are updated, but directions into the stop aren't yet: ${e.message}`, 8); }
}

// ---- need something now ----
/** What a stop at this place would do to the drive, before saying yes to it. */
async function tryPlace(h) {
  const old = route(), d0 = S.nav ? S.d : 0, s = { id: h.id ?? `find-${Math.random().toString(36).slice(2, 9)}`, osms: h.osms ?? (h.osm ? [h.osm] : []), kind: 'place', name: h.name, town: h.town ?? townNear(h) ?? '', detail: h.detail ?? h.town ?? '', lon: h.lon, lat: h.lat, sec: 1200, on: true, checked: true, d: Math.max(P.project(old, [h.lon, h.lat]).d, d0 + 200) };
  const x = S.find = { ...S.find, pick: s, got: null, error: '' }; renderTab();
  try { const got = await fetchRoute(s), i = got.routed.indexOf(s), end = got.r.legEnds[i], time = (r, a, b) => (P.modelTime(r, b) - P.modelTime(r, a)) * S.set.pace; if (S.find !== x) return; Object.assign(x, { got, at: now(), old, there: time(got.r, 0, end), total: time(got.r, 0, got.r.dist), extra: Math.max(0, time(got.r, 0, got.r.dist) - time(old, d0, old.dist)) }); }
  catch (e) { x.error = `Can't find a way there: ${e.message}`; } if (S.find === x && S.tab === 'find') renderTab();
}
const townNear = h => h.detail?.split(', ').slice(-3, -1)[0] ?? null;
function takeFound(x) {
  const { detail, ...s } = x.pick, far = x.there; S.trip.stops.push(s); S.trip.stops.sort((a, b) => a.d - b.d); S.find = null; if (S.tab) openTab(S.tab);
  // The route shown is still good if it's fresh; otherwise work it out again from here.
  if (x.old === route() && now() - x.at < 25) setRoute(x.got.r, x.got.routed.map(p => p === x.pick ? s : p)); else applyStops();
  if (S.nav) say(`Heading to ${s.name}, about ${spokenSpan(far)} away.`); else notice(`Added ${s.name}.`);
}
async function quick(kind) {
  const r = route(), q = S.quick = { kind, list: [], busy: kind !== 'break' }, from = S.d + Math.max(600, (S.gps?.speed ?? 0) * 40); // enough room to take the exit
  const eta = p => S.plan.sched.eta(p.d), rank = p => hoursAt(p, eta(p)).open === null && atNight(eta(p), p.d) ? 1 : 0; // unlisted hours go last at night
  const pois = S.pois.filter(p => p.d > from && hoursAt(p, eta(p)).open !== false), first = (k, n) => pois.filter(p => p.kind === k).slice(0, n);
  q.list = (kind === 'break' ? [...first('rest', 2), ...first('truck', 2)] : kind === 'gas' ? [...new Set([...first('truck', 2), ...pois.filter(p => p.kind === 'truck' && !L.dodge(places, p, 'gas')).slice(0, 1)])] : []).sort((a, b) => a.d - b.d);
  S.open = null; S.tab = 'quick'; $('sheet').hidden = false; renderTab(); renderButtons();
  if (!q.busy) return;
  try {
    const j = await api('/api/nearby', { kind, path: slice(r, S.d, Math.min(r.dist, S.d + 60 * MI)) }, 25e3); if (S.quick !== q || route() !== r) return;
    const found = j.places.map(p => { const x = P.project(r, [p.lon, p.lat], S.d, S.d + 65 * MI); return { ...p, osms: p.osm ? [p.osm] : [], d: x.d, off: x.off }; }).filter(p => p.d > from && p.off < 1300 && !q.list.some(o => P.haversine([o.lon, o.lat], [p.lon, p.lat]) < 300)).sort((a, b) => a.d + a.off * 4 - b.d - b.off * 4);
    await loadHours(found.slice(0, 100)); if (S.quick !== q || route() !== r) return;
    const names = new Set(), pick = found.filter(p => hoursAt(p, eta(p)).open !== false).sort((a, b) => rank(a) - rank(b)).filter(p => !names.has(p.name) && names.add(p.name)).slice(0, kind === 'gas' ? 2 : 5);
    q.list = [...q.list, ...pick].sort((a, b) => rank(a) - rank(b) || a.d - b.d);
  } catch { q.error = 'Can\'t look for places right now.'; }
  q.busy = false; if (S.tab === 'quick') renderTab();
}
function takeStop(p, kind) {
  const min = { gas: 10, break: 15, food: 45 }[kind]; S.quick = null; openTab(S.tab);
  if (!S.trip.stops.some(s => s.id === p.id && !s.done)) addStop(p, min, kind);
  say(`${p.name}, ${spokenMiles(p.d - S.d)} ahead.`); applyStops();
}

// ---- road work ----
const workSaid = new Set(), workName = w => w.kind === 'crash' ? '💥 Crash' : w.kind === 'incident' ? '⚠️ Incident' : '🚧 Road work';
async function loadWork() {
  const r = route(); if (!r) return;
  try {
    const j = await api('/api/roadwork', { path: r.coords }, 40e3); if (route() !== r) return;
    const digits = x => (String(x).match(/\d+/g) ?? []).map(Number), out = [];
    for (const w of j.work) {
      // Ramps ("MO163 TO IS70W") and frontage roads ("I-70 DRIVE") get listed under the highway's number.
      const plain = /^[A-Z]{0,3}[\s-]*0*\d+[A-Z]?$/i.test((w.roads[0] ?? '').trim()), ramp = w.roads.some(n => /\bto\b|ramp/i.test(n)) || /\bramp\b/i.test(w.text);
      if (!plain && !ramp) continue; if (ramp) { w.closed = false; w.ramp = true; }
      const at = w.pts.map(p => P.project(r, p)); if (at.some(x => x.off > 90)) continue;
      const a = Math.min(...at.map(x => x.d)), b = Math.max(...at.map(x => x.d)); if (b - a > 80 * MI) continue;
      // The work has to be on the road you're on, so jobs on overpasses don't count.
      const s = r.steps.findLast(s => s.d <= (a + b) / 2), nums = w.roads.flatMap(digits); if (!nums.length || !digits(s?.ref ?? '').some(n => nums.includes(n))) continue;
      const c = { northbound: 0, eastbound: 90, southbound: 180, westbound: 270 }[w.dir]; if (c !== undefined && Math.cos((P.bearing(P.pointAt(r, Math.max(0, a - 3000)), P.pointAt(r, Math.min(r.dist, b + 3000))) - c) * Math.PI / 180) < -0.2) continue;
      const [lon, lat] = P.pointAt(r, a), item = { ...w, d: a, end: Math.max(b, a + 400), lon, lat }, same = out.findIndex(o => Math.abs(o.d - a) < 1500 && o.closed === w.closed && o.kind === w.kind);
      if (same < 0) out.push(item); else if ((item.keep && !out[same].keep) || (item.note && !out[same].note)) out[same] = item; // of two reports on one spot, keep the one that names the lane
    }
    S.work = out.sort((a, b) => a.d - b.d); S.workInfo = { at: now(), states: j.states, failed: j.failed }; compute();
  } catch (e) { console.warn('road work', e.message); }
}
setInterval(() => { if (!document.hidden || S.nav) loadWork(); }, 900e3);
function workList() {
  const i = S.workInfo, list = S.work.map((w, k) => [w, k]).filter(([w]) => w.end > S.d && (!w.to || w.to > S.plan.sched.eta(w.d)) && w.from < S.plan.sched.eta(w.d));
  return (list.length ? '<h3>Road work</h3>' + list.map(([w, k]) => `<div class="row"><span class="ic">${w.closed ? '⛔' : workName(w).split(' ')[0]}</span><span class="grow"><b>${esc(w.roads[0])}${w.closed ? ': all lanes closed' : w.ramp ? ': ramp work' : w.note ? `: ${w.maybe ? 'possible ' : ''}${w.note}` : ''}</b><small>${miles(w.d - S.d)} ahead · ${esc(townAt(w.d))}<br>${esc(w.text)}</small>${w.closed ? `<button class="wide" data-avoid="${k}">Route around it</button>` : ''}</span></div>`).join('') : '')
    + `<p class="dim"><small>${i?.states.length ? `Road work covers ${esc(i.states.join(', '))} only${i.failed.length ? ` (${esc(i.failed.join(', '))} isn't answering)` : ''}.` : 'The states on this route don\'t publish open road work data.'}</small></p>`;
}

// ---- road reports from Wyoming, Utah and Idaho ----
let wydotList = [], list511 = [], reportTried = 0;
const reportSaid = new Set(), DOT = { WY: 'Wyoming', UT: 'Utah', ID: 'Idaho', OR: 'Oregon', NE: 'Nebraska', IA: 'Iowa', MO: 'Missouri', KS: 'Kansas', SD: 'South Dakota', ND: 'North Dakota', MN: 'Minnesota', WI: 'Wisconsin', IL: 'Illinois' };
const DOT_LINK = { WY: 'https://www.wyoroad.info/pls/Browse/WRR.RoutesResults?SelectedRoute=I80', UT: 'https://www.udottraffic.utah.gov/', ID: 'https://511.idaho.gov/', OR: 'https://tripcheck.com/', NE: 'https://new.511.nebraska.gov/', IA: 'https://511ia.org/', MO: 'https://traveler.modot.org/map/', KS: 'https://www.kandrive.gov/', SD: 'https://sd511.org/', ND: 'https://travel.dot.nd.gov/', MN: 'https://511mn.org/', WI: 'https://511wi.gov/', IL: 'https://www.gettingaroundillinois.com/' };
const WY_PARTS = Array.from({ length: 40 }, (_, i) => ({ from: i * 10, to: i * 10 + 10, dir: '', text: `${i}`, level: 0 }));
const inWyoming = r => P.placeReport(r, WY_PARTS).length > 0;
const placeReports = r => [...P.placeReport(r, wydotList).map(s => ({ ...s, state: 'WY', road: 'I-80' })), ...P.place511(r, list511)].sort((a, b) => a.d - b.d);
/** Only asks for states on the route, and not more than every few minutes. */
async function loadReport(force) {
  const r = route(); if (!r) return;
  const wy = inWyoming(r), others = P.reportStates(r), want = `${wy}${others}`; if (!force && Date.now() - reportTried < 60e3 && want === loadReport.want) return; loadReport.want = want; S.reportInfo.states = [...(wy ? ['WY'] : []), ...others]; if (!wy && !others.length) return;
  reportTried = Date.now();
  await Promise.all([
    wy && api('/api/roadreport', undefined, 20e3).then(j => { wydotList = j.list; S.reportInfo.at.WY = j.at; }).catch(e => console.warn('road report', e.message)),
    others.length && api(`/api/roads511?states=${others}&roads=${P.routeRoads(r)}`, undefined, 25e3).then(j => { list511 = j.list; Object.assign(S.reportInfo.at, j.at); S.reportInfo.needKey = j.needKey; S.reportInfo.failed = j.failed; }).catch(e => console.warn('road report', e.message)),
  ]);
  if (route()) { S.report = placeReports(route()); compute(); }
}
setInterval(() => { if (!document.hidden) loadReport(); }, 420e3);
const reportIcon = s => s.level >= 4 ? '⛔' : s.serious ? '⚠️' : /slick|ic[ey]|snow|slush|frost/i.test(s.text) ? '🧊' : '💨';
/** Rough sections you'd reach within three hours: past that, the report is old news by the time you arrive. A closure always counts. */
const roughAhead = () => S.report.find(s => s.serious && s.end > S.d + 500 && (s.level >= 4 || S.plan.sched.eta(Math.max(s.d, S.plan.sched.d0)) - now() < 3 * 3600));
function reportList() {
  const I = S.reportInfo; if (!I.states.length) return '';
  const row = s => `<div class="row s${Math.min(4, s.level)}"><span class="bar"></span><span class="ic">${s.level ? reportIcon(s) : '❔'}</span><span class="grow"><b>${esc(s.text)}</b><small>${esc(s.road)} · ${esc(townAt(s.d))} · ${miles(s.end - Math.max(s.d, S.d))}${s.at ? ` · oldest report ${span(now() - s.at)} ago` : ''}${[s.advisory, s.restriction].filter(Boolean).map(x => `<br>${esc(x)}`).join('')}</small></span><span class="t">${s.d <= S.d ? 'here' : miles(s.d - S.plan.sched.d0)}</span></div>`;
  return I.states.map(st => {
    const all = S.report.filter(s => s.state === st && s.end > S.d), list = all.filter(s => !/^(dry|normal for the season)$/i.test(s.text) || s.advisory || s.restriction), link = `<a href="${DOT_LINK[st]}" target="_blank" rel="noopener">Full report and cameras</a>`;
    if (I.needKey.includes(st)) return `<h3>${DOT[st]} roads</h3><p>Not connected yet. Add ${DOT[st]}'s free key in Setup. ${link}</p>`;
    if (!I.at[st]) return `<h3>${DOT[st]} roads</h3><p>The road report hasn't loaded. ${link}</p>`;
    if (!all.length) return !['UT', 'ID', 'OR', 'WY'].includes(st) || S.report.some(s => s.state === st) ? '' : `<h3>${DOT[st]} roads</h3><p>No reports for the roads on this route. ${link}</p>`;
    return `<h3>${DOT[st]} roads right now</h3>${list.map(row).join('') || `<p>Every reported section is ${all.some(s => /normal/i.test(s.text)) ? 'normal for the season' : 'dry'}.</p>`}<p class="dim"><small>From the ${DOT[st]} DOT, checked ${span(now() - I.at[st])} ago${I.failed.includes(st) ? ', not answering since' : ''}. This is the road now, and may change before you get there. ${link}</small></p>`;
  }).join('');
}

// ---- choosing routes ----
async function compare(from, to, stops, leg = null) {
  S.routes = { busy: true, from, to, stops, leg };
  if (S.tab !== 'routes') openTab('routes'); else renderTab();
  try {
    const { routes } = await api('/api/compare', { from, to, stops }, 120e3);
    const start = Math.max(now(), S.nav ? 0 : S.trip?.departAt ?? 0);
    // Rest and truck stops belong to one highway; give every route the same time stopped, at the same point in the trip.
    const cur = route(), d0 = S.nav ? S.d : 0, rests = cur && S.trip.to.lon === to.lon && S.trip.to.lat === to.lat ? active().filter(s => s.kind).map(s => ({ at: clamp((s.d - d0) / (cur.dist - d0), 0, 1), sec: s.sec })) : [];
    const list = await Promise.all(routes.map(async r => {
      const o = { ...DEFAULTS, start, pace: S.set.pace, stops: [...stops.map((s, i) => ({ d: r.legEnds[i], sec: s.sec })), ...rests.map(x => ({ d: x.at * r.dist, sec: x.sec }))] };
      const pts = P.samplePoints(r, 0, true);
      try {
        const j = await forecast(pts.map(s => ({ lon: s.lon, lat: s.lat, lead: r.dur * s.d / r.dist })), () => {}, { maxMs: 45e3 });
        pts.forEach((s, i) => { if (j.points[i].h) s.wx = j.points[i]; s.town = j.points[i].town; });
        o.offsetAt = d => pts.reduce((a, b) => Math.abs(b.d - d) < Math.abs(a.d - d) ? b : a).wx?.off ?? 0;
        await api('/api/alerts', { path: pts.map(s => [+s.lon.toFixed(4), +s.lat.toFixed(4)]) }).then(j => P.tagAlerts(pts, j.alerts)).catch(() => {});
        const sched = P.schedule(r, o), p = P.alongRoute(pts, sched), w = p.reduce((a, b) => b.sev > a.sev ? b : a);
        return { route: r, sched, risk: p.some(x => x.known) ? P.risk(p, sched, Infinity, 'sev') : null, worst: w.sev > (w.w?.sev ?? 0) ? topAlert(w).name : w.w?.label, pts };
      } catch { return { route: r, sched: P.schedule(r, o), risk: null, pts: [] }; }
    }));
    S.routes = { list, from, to, stops, leg };
  } catch (e) { S.routes = null; notice(`Couldn't find routes: ${e.message}`, 10); }
  if (S.tab === 'routes') renderTab();
}
function choose(r) {
  const { from, to, stops, list, leg } = S.routes, old = leg ? null : S.trip;
  // Keep chosen rest and truck stops that this highway also passes.
  const kept = (old?.stops ?? []).filter(s => s.kind && !s.done && P.project(r, [s.lon, s.lat]).off < 2500);
  S.trip = { from, to, stops: [...stops.map(({ name, lon, lat, sec }, i) => ({ name, lon, lat, sec, d: r.legEnds[i] })), ...kept], departAt: S.nav ? null : old?.departAt ?? null, stayFrom: S.nav ? null : old?.stayFrom ?? null, hold: null, tpl: old && old.to.lon === to.lon && old.to.lat === to.lat ? old.tpl : null };
  S.samples = list.find(x => x.route === r)?.pts ?? [];
  setRoute(r, S.trip.stops.filter(s => !s.kind));
  if (kept.length) applyStops();
  S.routes = null; draft = null; S.range = S.nav ? S.range : Infinity; openTab(S.tab); if (leg) addLeg(leg);
  if (!S.nav) S.view = 'overview';
  camera();
}
function setRoute(r, routed = []) {
  routed.forEach((s, i) => { s.d = r.legEnds[i]; });
  S.trip.stops.forEach(s => { if (!routed.includes(s)) s.d = s.at ? 0 : P.project(r, [s.lon, s.lat]).d; });
  S.trip.stops.sort((a, b) => a.d - b.d);
  S.trip.route = r; S.d = 0; lastD = 0; onRoute = true; offCount = 0; said.clear(); stormSaid = null;
  if (S.trip.hold) { const p = P.project(r, [S.trip.hold.lon, S.trip.hold.lat]); if (p.off < 5000) S.trip.hold.d = p.d; else S.trip.hold = null; }
  if (S.gps) match(true);
  placeSights(); detours.clear(); setTimeout(loadSights, 1500); S.work = []; S.report = placeReports(r); placePois(); saveTrip(); setScrub(null); compute(); refresh(true); loadStops(); loadWork(); loadReport();
}

// ---- speed, limit and temperature ----
const limits = { id: null, spans: [], upto: 0, busy: false, retry: 0 }, speeding = {}, pacing = {};
const STRETCH = 60 * MI;
/** Keep limits loaded for at least the next 25 miles, so they survive dead zones. */
async function loadLimits() {
  const r = route(); if (!S.nav || !r || !onRoute || limits.busy || now() < limits.retry) return;
  if (limits.id !== r.id) Object.assign(limits, { id: r.id, spans: [], upto: S.d });
  if (limits.upto < S.d) limits.upto = S.d;
  if (limits.upto - S.d > 25 * MI || r.dist - limits.upto < 100) return;
  const a = limits.upto, b = Math.min(r.dist, a + STRETCH); limits.busy = true;
  try {
    const j = await api('/api/limits', { path: slice(r, a, b) }, 30e3); if (limits.id !== r.id) return;
    const k = (b - a) / j.spans.at(-1).to;
    limits.spans = limits.spans.filter(s => s.b > S.d - 2000).concat(j.spans.map(s => ({ a: a + s.from * k, b: a + s.to * k, mph: s.mph }))); limits.upto = b;
  } catch (e) { limits.retry = now() + 30; console.warn('limits', e.message); if (/line up/.test(e.message)) limits.upto = Math.min(b, a + 5 * MI); }
  finally { limits.busy = false; }
}
const limitHere = () => S.nav && onRoute && limits.id === route()?.id ? limits.spans.find(s => S.d >= s.a && S.d < s.b)?.mph ?? null : null;
let audio = null;
function unlockAudio() {
  try { audio ??= new (window.AudioContext ?? window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch {}
}
// Browsers allow sound only after a touch, so any touch will do.
addEventListener('pointerdown', unlockAudio);
function chime() {
  console.log('[chime]'); unlockAudio(); if (audio) soundLead(() => ding());
}
/** Two notes: up for too fast, down and softer for slower than you were going. */
function ding(down = false) {
  soundAt = now();
  (down ? [[1174.7, 0], [880, 0.16]] : [[880, 0], [1174.7, 0.16]]).forEach(([hz, at]) => {
    const t = audio.currentTime + at, o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.value = hz; o.connect(g).connect(audio.destination);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(down ? 0.2 : 0.35, t + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.start(t); o.stop(t + 0.55);
  });
}
/** A dry, woody pluck, quiet: you're right on the limit. The pitch holds still, and the low end is trimmed so it doesn't boom in a car. */
function twang(ctx = audio) {
  if (ctx === audio) soundAt = now(); const t = ctx.currentTime + 0.02, warm = ctx.createBiquadFilter(), trim = ctx.createBiquadFilter(); warm.type = 'lowpass'; warm.frequency.value = 900; trim.type = 'highpass'; trim.frequency.value = 95; const level = ctx.createGain(); level.gain.value = 0.5; warm.connect(trim).connect(level).connect(ctx.destination);
  [[135, 0.125, 0.48], [270, 0.085, 0.3], [407, 0.03, 0.16], [560, 0.014, 0.09]].forEach(([hz, vol, len]) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz; o.connect(g).connect(warm); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0004, t + len); o.start(t); o.stop(t + len + 0.02); });
  // The thud of the thumb itself.
  const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.04), ctx.sampleRate), x = b.getChannelData(0), n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); for (let k = 0; k < x.length; k++) x[k] = (Math.random() * 2 - 1) * (1 - k / x.length) ** 2;
  n.buffer = b; f.type = 'bandpass'; f.frequency.value = 360; f.Q.value = 0.8; g.gain.value = 0.14; n.connect(f).connect(g).connect(trim); n.start(t);
}
// Ground height comes from terrain tiles: steadier than phone GPS altitude, and it can load ahead.
const ELEV_Z = 11, terrain = new Map();
function terrainTile(x, y) {
  const k = `${x}/${y}`, had = terrain.get(k); if (had && (had.px || had.busy || now() < had.retry)) return had;
  const t = { px: null, busy: true }; terrain.set(k, t);
  if (terrain.size > 40) terrain.delete(terrain.keys().next().value);
  (async () => {
    const r = await fetch(`/tiles/elev/${ELEV_Z}/${k}`, { signal: AbortSignal.timeout(20e3) }); if (!r.ok) throw new Error(`elevation ${r.status}`);
    const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = Object.assign(document.createElement('canvas'), { width: 256, height: 256 }).getContext('2d', { willReadFrequently: true });
    c.drawImage(bmp, 0, 0); t.px = c.getImageData(0, 0, 256, 256).data; renderGauge();
  })().catch(e => { t.retry = now() + 20; console.warn(e.message); }).finally(() => { t.busy = false; });
  return t;
}
function elevation(lon, lat) {
  const p = P.terrainPixel(lon, lat, ELEV_Z), t = terrainTile(p.x, p.y);
  return t.px ? P.terrainMeters(t.px, p.i) : null;
}
function terrainAhead() {
  const r = route(); if (!S.nav || !r || !onRoute) return;
  for (let d = S.d; d < Math.min(r.dist, S.d + 60 * MI); d += 3 * MI) elevation(...P.pointAt(r, d));
}
setInterval(() => { if (!document.hidden) terrainAhead(); }, 30e3);
/** 5,010 ft, or 5K ft in split screen. */
const feet = f => innerWidth < 600 && innerHeight <= 560 && f >= 1000 ? `${+(f / 1000).toFixed(1)}K ft` : `${(Math.round(f / 10) * 10).toLocaleString('en-US')} ft`;
function renderGauge() {
  const g = S.gps, v = S.nav && g?.speed != null && now() - g.t < 8 ? Math.round(g.speed * 2.23694) : null, lim = limitHere();
  const s = nearest(S.nav ? S.d : 0), close = s && (S.nav || (g && P.haversine([g.lon, g.lat], [s.lon, s.lat]) < 30000)), w = close && P.weatherAt(s.wx, now());
  const lv = P.speedLevel(v, lim);
  $('speed').hidden = v === null && lim === null;
  $('speed').className = { 2: 'bad', 1: 'warn', '-1': 'warn', '-2': 'bad' }[lv] ?? '';
  $('sLimit').textContent = lim ?? '–'; $('sNow').textContent = v ?? '–'; $('sTag').textContent = lv > 0 ? 'over' : lv < 0 ? 'slow' : 'mph';
  const m = g && now() - g.t < 120 ? elevation(g.lon, g.lat) : null, temp = w && w.temp != null;
  $('elev').textContent = m === null ? '' : feet(m * 3.28084);
  if (!temp) $('temp').textContent = '';
  $('here').hidden = !temp && m === null;
  renderWind(w);
  $('gauge').hidden = v === null && lim === null && $('here').hidden && $('wind').hidden;
  if (temp) { $('temp').textContent = tempF(w.temp); $('temp').className = w.temp <= 1 ? 'icy' : ''; }
}
setInterval(renderGauge, 2000);
// ---- wind on the car right now ----
const air = { list: [], at: 0, pos: null, busy: false }; let windSaid = 0;
async function loadWind() {
  const g = S.gps; if (!g || air.busy || document.hidden) return;
  if (now() - air.at < 300 && P.haversine(air.pos, [g.lon, g.lat]) < 20e3) return;
  air.busy = true;
  try { air.list = (await api(`/api/wind?lat=${g.lat.toFixed(1)}&lon=${g.lon.toFixed(1)}`, undefined, 15e3)).stations; air.at = now(); air.pos = [g.lon, g.lat]; renderGauge(); }
  catch (e) { console.warn('wind', e.message); } finally { air.busy = false; }
}
setInterval(loadWind, 20e3);
/** Measured nearby if there's a fresh station, otherwise the forecast (w) for this spot. */
function renderWind(w) {
  const g = S.gps, box = $('wind'), moving = S.nav && g ? car?.brg ?? g.heading : null, guess = w?.wind != null ? w : null; let seen = g && P.nearestWind(air.list, g, now());
  // A calm reading miles away or an hour old shouldn't hide a forecast of dangerous wind right here.
  if (seen && guess && P.windOnCar(guess, moving).level > P.windOnCar(seen, moving).level) seen = null;
  const x = seen ?? guess; box.hidden = !x; if (!x) return;
  const on = P.windOnCar(x, moving), gusty = x.gust != null && x.gust - x.wind >= 8, calm = Math.max(x.wind, x.gust ?? 0) < 16;
  box.className = `w${on.level}`;
  // The arrow shows where the air is going on the map as you see it, so it points across the car in a crosswind.
  box.firstChild.style.display = x.dir == null || calm ? 'none' : ''; if (x.dir != null) box.firstChild.style.transform = `rotate(${x.dir + 180 - map.getBearing()}deg)`;
  box.querySelector('b').textContent = calm ? 'Light wind' : `${mph(x.wind)}${gusty ? `–${mph(x.gust)} mph` : ' mph'}`;
  box.querySelector('small').textContent = calm ? '' : { left: 'from left', right: 'from right', head: 'headwind', tail: 'tailwind' }[on.kind] ?? (x.dir == null ? '' : `from ${compass(x.dir)}`);
  box.title = seen ? `Measured at ${seen.name}, ${span(now() - seen.t)} ago` : 'Forecast';
  if (S.nav && !S.trip.paused && on.level === 2 && g.speed > 13 && now() - windSaid > 1800) {
    windSaid = now(); picture('wind', on.kind === 'right' ? 'right' : 'left'); say(`Caution, ${['left', 'right'].includes(on.kind) ? `strong crosswind from the ${on.kind}` : 'very strong wind'}, ${gusty ? 'gusting' : 'around'} ${mph(gusty ? x.gust : x.wind)} miles an hour.`);
  }
}

// ---- driving ----
let lastD = 0, onRoute = true, offCount = 0, rerouting = false, lastReroute = 0, paceAcc = { model: 0, real: 0 };
const said = new Set(); let stormSaid = null;
const QUIET = s => s.type === 'depart' || s.type === 'new name' || ((s.type === 'continue' || s.type === 'notification') && (!s.mod || s.mod === 'straight'));
const nextStep = () => route()?.steps.find(s => s.d > S.d + 8 && !QUIET(s));
function instruction(s) {
  const road = s.ref?.split(';')[0].trim() || s.name, onto = road ? ` onto ${road}` : '', to = s.dest ? ` toward ${s.dest.split(/[,;:]/).slice(0, 2).join(',').trim()}` : onto;
  const side = /left/.test(s.mod) ? 'left' : 'right', turn = s.mod === 'uturn' ? 'Make a U-turn' : s.mod === 'straight' ? 'Continue' : `Turn ${s.mod ?? side}`;
  switch (s.type) {
    case 'arrive': return 'Arrive at your destination';
    case 'on ramp': return `Take the ramp on the ${side}${to}`;
    case 'off ramp': return `Take ${s.exits ? `exit ${s.exits.split(';')[0]}` : `the exit on the ${side}`}${to}`;
    case 'fork': return s.mod === 'straight' ? `Stay straight${to}` : `Keep ${side}${to}`;
    case 'merge': return `Merge${onto}`;
    case 'roundabout': case 'rotary': return `At the roundabout, take exit ${s.exit ?? 1}${onto}`;
    default: return `${turn}${onto}`;
  }
}
const ANGLE = { straight: 0, 'slight right': 40, right: 90, 'sharp right': 135, uturn: 180, 'sharp left': 225, left: 270, 'slight left': 320 };
function renderBanner() {
  const b = $('banner'), s = S.nav && nextStep(); b.hidden = !S.nav;
  if (!S.nav) return;
  b.classList.toggle('paused', !!S.trip.paused);
  if (S.trip.paused) {
    const off = S.gps ? P.project(route(), [S.gps.lon, S.gps.lat]).off : 0;
    $('bdist').textContent = 'Paused'; $('btext').textContent = `Tap here to resume${off > 400 ? ` · ${miles(off)} from your route` : ''}`; $('lanes').textContent = ''; return;
  }
  if (visit) { $('arrow').style.visibility = 'hidden'; $('bdist').textContent = `At ${visit.name}`; $('btext').textContent = 'Directions come back when you leave'; $('lanes').textContent = ''; return; }
  $('arrow').style.visibility = !onRoute || !S.gps ? 'hidden' : '';
  if (!onRoute || !S.gps) { $('bdist').textContent = S.gps ? (rerouting ? 'Rerouting…' : 'Off route') : 'Waiting for GPS'; $('btext').textContent = S.gps ? 'Follow the road while I find a new route' : 'Allow location access if asked'; $('lanes').textContent = ''; return; }
  if (!s) return;
  const d = s.d - S.d;
  $('arrow').style.transform = `rotate(${ANGLE[s.mod] ?? 0}deg)`;
  $('bdist').textContent = miles(d);
  const stop = s.type === 'arrive' && active().find(x => Math.abs(x.d - s.d) < 50);
  $('btext').textContent = stop ? `Arrive at ${stop.name}` : instruction(s);
  const A = { left: '↰', right: '↱', straight: '↑', none: '↑', uturn: '⟲', 'slight left': '↖', 'slight right': '↗', 'sharp left': '↰', 'sharp right': '↱' };
  $('lanes').innerHTML = d < 3200 && s.lanes?.some(l => !l.ok) ? s.lanes.map(l => `<span class="${l.ok ? 'ok' : ''}">${A[l.dir?.[0]] ?? '↑'}</span>`).join('') : '';
}
$('banner').onclick = () => { if (S.trip?.paused) pause(false); };
function match(global) {
  const g = S.gps, r = route(); if (!g || !r) return;
  let p = global ? { off: Infinity } : P.project(r, [g.lon, g.lat], Math.max(0, S.d - 400), S.d + 6000);
  if (p.off > 150) { const w = P.project(r, [g.lon, g.lat]); if (w.off < Math.min(p.off, 150) || global) p = w; }
  const near = p.off < Math.max(60, Math.min(200, (g.acc ?? 20) * 1.5));
  if (near) { onRoute = true; offCount = 0; S.d = p.d; } else { offCount++; if (offCount >= 4) onRoute = false; }
}
function speakGuidance() {
  const s = nextStep(), v = Math.max(S.gps.speed ?? 0, 5); if (!s) return;
  const left = s.d - S.d, t = left / v, i = route().steps.indexOf(s), text = instruction(s);
  const at = (k, cond, msg) => { if (cond && !said.has(i + k)) { said.add(i + k); if (k === 'near') said.add(i + 'mid').add(i + 'far'); if (k === 'mid') said.add(i + 'far'); say(msg); } };
  at('near', t < 9 || left < 60, text);
  at('mid', t < 35 && left > 150, `In ${left > 0.4 * MI ? spokenMiles(left) : `${Math.round(left * 3.28084 / 100) * 100} feet`}, ${text[0].toLowerCase()}${text.slice(1)}`);
  at('far', v > 20 && left < 2.1 * MI && left > MI, `In ${spokenMiles(left)}, ${text[0].toLowerCase()}${text.slice(1)}`);
}
const spokenMiles = m => { const q = Math.round(m / MI * 2) / 2; return q <= 0.5 ? 'half a mile' : q === 1 ? 'one mile' : `${q} miles`; };
// ---- animals: where they're often hit, at the hours they're active ----
const wild = { id: null, data: null, list: [], said: new Set() };
async function placeWild() {
  const r = route(), t = S.plan?.sched.start ?? now(), id = `${r?.id} ${new Date(t * 1000).getUTCMonth()}`; if (!r || wild.id === id) return; wild.id = id; wild.list = [];
  try {
    // The laptop's copy is refreshed over time; the one that ships with the app is the fallback.
    wild.data ??= await fetch('/api/wildlife').then(x => { if (!x.ok) throw new Error(x.status); return x.json(); }).catch(() => fetch('/wildlife.json').then(x => x.json()));
    if (wild.id === id) { wild.list = W.hotStretches(r, wild.data, t); if (['ahead', 'depart'].includes(S.tab)) renderTab(); }
  } catch (e) { wild.id = null; console.warn('wildlife', e.message); }
}
function watchWild() {
  if (!S.set.game || S.trip.paused || !onRoute) return;
  for (const s of wild.list) { const line = W.gameCall(s, S.d, now(), wild.said); if (line) { say(line); notice(`🦌 ${line}`, 12); picture('deer'); return; } }
}
/** A small picture to go with an alert, right where the road is ahead of the car. */
function picture(kind, from) {
  if (!S.set.fun || !kind || document.hidden || !$('sheet').hidden) return; const at = me.getLngLat() && map.project(me.getLngLat());
  showFun(kind, { from, y: at ? clamp(map.getContainer().getBoundingClientRect().top + at.y - 42, 160, innerHeight - 160) : innerHeight * 0.46 });
}
/** Weather and road reports are spoken well ahead. Their picture waits until they're about a mile off. */
const pictured = []; let worksite = null; // the last road work announced
function watchPictures() {
  if (!S.set.fun || !onRoute || S.trip.paused || !S.plan) return; const { storm, pts } = S.plan, wet = P.nextWet(pts);
  const near = nextPicture([worksite, storm && { d: storm.from.d, text: stormName(storm), sev: storm.peak }, wet && { d: wet.from.d, text: wet.label, sev: 1 }, ...S.report.filter(x => x.serious).map(x => ({ d: x.d, text: x.text, sev: x.level }))].filter(Boolean), S.d, pictured);
  if (near) { pictured.push(near); picture(near.kind); }
}
// ---- speed limit changes: a mile's notice of a big drop, and a word when it goes back up ----
const limitSaid = [], TURNS = s => !['depart', 'arrive', 'continue', 'new name', 'notification'].includes(s.type);
function watchLimits() {
  const box = $('sNext'), r = route(); box.hidden = true; if (!S.set.limitCalls || !onRoute || S.trip.paused || limits.id !== r.id) return;
  const fresh = x => { const [lon, lat] = P.pointAt(r, x.d); if (limitSaid.some(o => o.to === x.to && now() - o.t < 1200 && P.haversine([lon, lat], [o.lon, o.lat]) < 800)) return false; limitSaid.push({ lon, lat, to: x.to, t: now() }); return true; };
  for (const x of P.limitChanges(limits.spans)) {
    const left = x.d - S.d;
    if (x.to > x.from) { if (S.set.limitCalls === 1 && left <= 0 && left > -0.3 * MI && fresh(x)) say(`The speed limit is now ${x.to}.`); continue; }
    // Past a turn or an exit a lower limit is expected, and the turn itself needs the attention.
    if (left <= 0 || left > 1.1 * MI || r.steps.some(s => TURNS(s) && s.d > S.d && s.d < x.d + 50)) continue;
    if (box.hidden) { box.hidden = false; $('sNextMph').textContent = x.to; $('sNextIn').textContent = `in ${miles(left)}`; }
    if (left > 0.15 * MI && fresh(x)) say(x.steps ? `The speed limit starts dropping in ${spokenMiles(left)}, down to ${x.to}.` : `The speed limit drops to ${x.to} in ${spokenMiles(left)}.`);
  }
}
// ---- state lines: a mile's notice, then a welcome ----
let borderGrid = null, borderList = [], borderD = null; const borderSaid = new Map();
async function placeBorders() {
  const r = route(); if (!r || placeBorders.id === r.id) return; placeBorders.id = r.id; borderList = []; borderD = null;
  try { borderGrid ??= B.index(await (await fetch('/borders.json')).json()); if (route() === r) borderList = B.crossings(r, borderGrid); }
  catch (e) { placeBorders.id = null; console.warn('state lines', e.message); }
}
function watchBorders() {
  const was = borderD, once = k => { if (now() - (borderSaid.get(k) ?? 0) < 1200) return false; borderSaid.set(k, now()); return true; }; borderD = S.d; if (!S.set.borders) return;
  for (const x of borderList) {
    const left = x.d - S.d, name = B.STATES[x.into]?.[0]; if (!name) continue;
    if (left > 0.4 * MI && left < 1.1 * MI && once(`${x.into} soon`)) {
      say(`You'll cross into ${name} in ${spokenMiles(left)}.`);
    } else if (was !== null && was < x.d && S.d >= x.d && S.d - was < 5 * MI && once(x.into)) welcome(x.into);
  }
}
function welcome(code) {
  const [name, nick, icon] = B.STATES[code]; say(`Welcome to ${name}!`); splash(icon, 'Welcome to', name, nick); if (S.set.fun) { floatUp(icon); setTimeout(() => floatUp(icon), 900); }
}
function splash(icon, top, name, under) {
  document.querySelector('.welcome')?.remove(); const e = document.createElement('div'); e.className = 'welcome'; e.setAttribute('aria-hidden', 'true'); e.innerHTML = `<i>${icon}</i><small>${top}</small><b>${esc(name)}</b><span>${esc(under)}</span>`; document.body.append(e); setTimeout(() => e.remove(), 7000);
}
// Big cities and reservations, for people who turn them on.
let landMap = null, landList = [], landD = null;
async function placeLands() {
  const r = route(); if (!r || S.set.borders !== 2 || placeLands.id === r.id) return; placeLands.id = r.id; landList = []; landD = null;
  try { landMap ??= await (await fetch('/lands.json')).json(); if (route() === r) landList = landVisits(r, landMap); }
  catch (e) { placeLands.id = null; console.warn('cities and reservations', e.message); }
}
function watchLands() {
  const was = landD; landD = S.d; if (S.set.borders !== 2 || was === null || S.d - was > 5 * MI) return;
  for (const x of landList) {
    if (x.small) continue; // small capitals are for the passport only
    const passed = d => was < d && S.d >= d, once = k => { if (now() - (borderSaid.get(k) ?? 0) < 1200) return false; borderSaid.set(k, now()); return true; }, res = x.kind === 'res', name = res ? `the ${x.name}` : x.name;
    if (x.d > 0 && passed(x.d) && once(`in ${x.name}`)) { say(res ? `You're entering ${name}.` : `Welcome to ${name}!`); splash(res ? '🪶' : '🏙️', res ? 'Entering' : 'Welcome to', x.name, res ? 'Tribal law applies here' : ''); }
    else if (x.end < route().dist - MI && passed(x.end) && once(`out ${x.name}`)) { say(`You're leaving ${name}.`); splash(res ? '🪶' : '👋', 'Now leaving', x.name, ''); }
  }
}
// ---- stories: told near the places they're about, only when turned on ----
const tales = { id: null, data: null, list: [], quiet: 0, last: 0, offer: null, passed: new Set(), told: new Set(JSON.parse(localStorage.getItem('talesTold') ?? '[]')) };
async function placeTales() {
  const r = route(); if (!r || tales.id === r.id) return; tales.id = r.id;
  try { tales.data ??= await (await fetch('/stories.json')).json(); if (route() === r) tales.list = T.onRoute(r, tales.data.stories); }
  catch (e) { tales.id = null; console.warn('stories', e.message); }
}
/** Starts one when its place is near and nothing else needs your ears. */
function watchTales() {
  if (!S.set.stories || S.trip.paused || reading || now() < tales.quiet || now() - tales.last < 60 || (S.gps?.speed ?? 0) < 8) return dropGoodie('story');
  const done = new Set([...tales.told, ...tales.passed]), x = T.pick(tales.list, S.d, done) ?? T.pick(tales.list, S.d + 1.2 * MI, done); if (!x) return dropGoodie('story');
  const ready = () => { const step = nextStep(); return hushed() && !(step && step.d - S.d < S.gps.speed * 45); };
  if (goodiesOn()) return putGoodie({ id: 'story', key: x.s.id, icon: '📖', d: x.start, ready, hit: () => startTale(x.s) });
  if (S.d >= x.start && ready()) startTale(x.s);
}
function startTale(s) {
  if (talksFirst()) return tellTale(s); tales.passed.add(s.id); tales.last = now(); taleCard(s, false, false, true); tales.offer = setTimeout(() => taleCard(null), 90e3); // shown once; still in the list if it's ignored
}
// ---- goodies: something on the road ahead that you drive over, and that's what sets it off ----
const goodies = new Map(), goodiesOn = () => !!S.set.fun && !document.hidden && onRoute;
/** Nobody's talking, and nobody just was. */
const hushed = () => !waiting.length && !talking.length && !window.speechSynthesis?.speaking && Date.now() - saidAt >= 3000;
/** g: {id, key, icon, d, side, ready(), hit()}. Always appears a few seconds ahead, so it can be seen coming. */
function putGoodie(g) {
  if (goodies.get(g.id)?.key === g.key) return; dropGoodie(g.id); const e = el('goodie', `<b>${g.icon}</b>`); e.setAttribute('aria-hidden', 'true');
  g.route = route(); g.d = Math.max(g.d, S.d + S.gps.speed * 8); g.until = now() + 90; g.mark = new maplibregl.Marker({ element: e, offset: [(g.side ?? 0) * 58, 0] }).setLngLat(P.pointAt(route(), g.d)).addTo(map); goodies.set(g.id, g); if (g.id === 'story') loadSingers();
}
function dropGoodie(id) { const g = goodies.get(id); if (g) { g.mark.remove(); goodies.delete(id); } }
function rollGoodies(d) {
  if (!goodies.size) return; const r = route(); if (!r || !S.nav || !S.gps || S.trip.paused || !onRoute) return [...goodies.keys()].forEach(dropGoodie);
  for (const g of [...goodies.values()]) {
    const v = S.gps.speed ?? 0, ok = g.side && now() > g.until || g.ready(); // a place can't wait forever: its exit is coming
    if (g.route !== r) { g.route = r; g.d = d + v * 8; g.mark.setLngLat(P.pointAt(r, Math.min(g.d, r.dist))); } // rerouted
    const at = drift(g.d, d, v, ok);
    if (at !== g.d) { g.d = at; g.mark.setLngLat(P.pointAt(r, Math.min(at, r.dist))); }
    g.mark.getElement().style.visibility = map.getZoom() < 11.5 ? 'hidden' : '';
    if (!g.woke && g.d - d < v * (+S.set.lead / 1000 + 0.3)) { g.woke = true; if (S.set.voice && g.ready()) soundLead(() => { soundAt = now(); }); } // speakers are awake by the time you reach it
    if (d < g.d || !ok) continue;
    goodies.delete(g.id); if (g.side) { g.mark.getElement().classList.add('got'); setTimeout(() => g.mark.remove(), 700); } else g.mark.remove(); g.hit();
  }
}
/** Says something about a place as you pass a marker on its side of the road, or right away without the map. */
function roadside(p, icon, tell) {
  if (!goodiesOn()) return tell(); const r = route(), d = S.d + S.gps.speed * 20;
  putGoodie({ id: 'place', key: p.id ?? p.name, icon, d, side: sideOf(P.pointAt(r, d), P.pointAt(r, Math.min(r.dist, d + 200)), [p.lon, p.lat]), ready: hushed, hit: () => { if (S.nav) tell(); } });
}
function tellTale(s, extra = false) {
  if (!window.speechSynthesis) return; stopReading(); tales.told.add(s.id); try { localStorage.setItem('talesTold', JSON.stringify([...tales.told].slice(-500))); } catch {}
  const r = reading = { parts: sentences(extra ? s.more : [`Story time. ${s.title}`, ...s.text]), i: 0, u: null, tale: s, extra, hold: !extra }; // held until the opening has played
  unlockAudio(); readButton(); taleCard(s, extra); tellFriends(); const begin = () => soundLead(() => {
    if (reading !== r) return; if (extra) return readOn(); picture('story'); const bells = twinkle(), sung = sing(); if (sung) r.parts = sentences([s.title, ...s.text]);
    r.hold = true; setTimeout(() => { r.hold = false; if (reading === r) readOn(); }, sung || bells);
  });
  if (extra || singers) begin(); else Promise.race([loadSingers(), new Promise(ok => setTimeout(ok, 1500))]).then(() => reading === r && begin());
}
function taleDone(s, extra) {
  tales.last = now(); if (extra || !s.more) return taleCard(null);
  if (talksFirst()) { // hands off all the way: a breath, a soft knock on wood, and on with the rest. Skip still works, and directions go first
    taleCard(s); const on = () => hushed() ? tellTale(s, true) : (tales.offer = setTimeout(on, 1000)); tales.offer = setTimeout(() => { const ms = knock(); tales.offer = setTimeout(on, ms + 1300); }, 1400); return;
  }
  taleCard(s, false, true); clearTimeout(tales.offer); tales.offer = setTimeout(() => { if (!reading) taleCard(null); }, 20000);
}
function taleCard(s, extra, over, ask = false) {
  clearTimeout(tales.offer); document.querySelector('.tale:not(.visit)')?.remove(); if (!s) return;
  const e = document.createElement('div'); e.className = 'tale'; e.setAttribute('role', 'region'); e.setAttribute('aria-label', 'Story');
  e.innerHTML = `<div><small>🎧 ${esc(s.place)}</small><b>${esc(s.title)}</b></div><div class="acts">${ask ? '<button type="button" data-a="play">▶ Play</button>' : ''}${over ? '' : `<button type="button" data-a="skip">${ask ? 'No thanks' : 'Skip'}</button>`}${s.more && !extra && !ask ? '<button type="button" data-a="more">Tell me more</button>' : ''}<button type="button" data-a="quiet">Quiet for 30 min</button></div>`;
  e.onclick = ev => { const a = ev.target.dataset?.a ?? (ask ? 'play' : null); if (!a) return; if (a === 'play') return tellTale(s); if (a === 'more') return tellTale(s, true); if (a === 'quiet') { tales.quiet = now() + 1800; notice('No stories for 30 minutes.'); } tales.last = now(); stopReading(); }; $('top').append(e);
}
/** Adds the place in a story as a stop. */
function stopAtTale(s) {
  const [lon, lat] = s.stop.at, id = `story-${s.id}`; if (S.trip.stops.some(x => x.id === id)) return notice('That stop is already on your trip.');
  addStop({ id, kind: 'sight', name: s.stop.name, town: s.place, lon, lat, d: P.project(route(), [lon, lat]).d, type: 'history', label: 'From a story' }, s.stop.min); S.open = null; applyStops(); notice(`${s.stop.name} added. Check that it's open.`);
}
let wetSaid = null;
function speakWeather() {
  if (S.trip.paused) return;
  const st = S.plan?.storm, wet = S.plan && P.nextWet(S.plan.pts), dist = route().dist, town = p => (p.town ?? '').split(',')[0];
  if (st && !S.plan.o.holds) {
    const lead = st.from.t - now(), stage = lead < 1200 ? 2 : lead < 4500 ? 1 : 0;
    // One warning about an hour out, one at 20 minutes, unless it gets worse.
    const same = stormSaid && Math.abs(stormSaid.togo - (dist - st.from.d)) < 40 * MI;
    if (stage && lead >= 60 && !(same && stormSaid.stage >= stage && stormSaid.peak >= st.peak)) {
      stormSaid = { togo: dist - st.from.d, stage, peak: st.peak };
      const a = S.plan.advice;
      return say(`${stormName(st)} ahead in ${Math.round(lead / 60)} minutes, near ${town(st.from)}.${a?.best ? ` Waiting ${a.best.min >= 60 ? `${+(a.best.min / 60).toFixed(2)} hours` : `${a.best.min} minutes`} would avoid the worst of it.` : ''}`);
    }
  }
  // Ordinary rain gets one mention, about 20 minutes ahead.
  if (!wet) return;
  const lead = wet.from.t - now(), togo = dist - wet.from.d;
  if (lead < 120 || lead > 1200 || (wetSaid !== null && Math.abs(wetSaid - togo) < 40 * MI) || (st && Math.abs(st.from.d - wet.from.d) < 12 * MI)) return;
  wetSaid = togo; say(`${wet.label} in ${Math.round(lead / 60)} minutes, near ${town(wet.from)}, for about ${Math.max(5, Math.round(wet.lengthM / MI / 5) * 5)} miles.`);
}
const pumps = () => [...(S.trip?.stops ?? []).filter(x => x.kind === 'gas' || x.kind === 'truck'), ...S.pois.filter(x => x.kind === 'truck'), ...places.filter(x => x.uses.includes('gas'))];
const truckNear = p => pumps().some(x => P.haversine([x.lon, x.lat], [p.lon, p.lat]) < 500);
/** The station you're at, with its town. The day may already be over, or the next one loaded. */
function stationHere(p) {
  const s = F.stationAt(p, pumps(), S.trip ? [S.trip.to, S.trip.from] : [], P.haversine), r = route(), j = r && P.project(r, [p.lon, p.lat]);
  return { name: s?.name ?? '', town: s?.town || (j && j.off < 3000 ? townAt(j.d) : '') };
}
/** You stood still somewhere and have moved on. Work out what that did for fuel and sleep, planned or not. */
function stoodStill(at, sec) {
  if (sec >= 2.5 * 3600) used.sleep = 0;
  const was = { ...used }, undo = (k, l) => [l, () => { used[k] += was[k]; saveUsed(); compute(); }], did = [], acts = [];
  if (sec >= 180 && used.fuel > 25 * MI && truckNear(at)) { used.fuel = 0; did.push('a fill-up'); const id = noteFill(at, sec), [l, f] = undo('fuel', 'Didn\'t fill up'); acts.push([l, () => { f(); if (id) dropFill(id); }]); }
  // Half an hour next to a place to eat, unless it was a night's sleep.
  if (sec >= 1500 && sec < 2.5 * 3600 && used.meal > 3600 && [...S.food, ...S.trip.stops.filter(x => x.kind === 'food')].some(x => P.haversine([x.lon, x.lat], [at.lon, at.lat]) < 250)) { used.meal = 0; did.push('a meal'); acts.push(undo('meal', 'Didn\'t eat')); }
  if (did.length) ask(`Counted that stop as ${did.join(' and ')}.`, acts);
  saveUsed(); compute();
}
// ---- at a place: one card that stays while you do ----
let visit = null, leaving = null, stood = null, almost = null, visitSmall = false; // leaving: just told us, still in the lot
try { visit = JSON.parse(localStorage.getItem('visit')); } catch {}
const setVisit = v => { visit = v; almost = null; localStorage.setItem('visit', JSON.stringify(v)); hereCard(); };
const whereabouts = () => ({ stops: route() ? active() : [], known: [...pumps(), ...places], end: S.nav ? S.trip.to : null });
function hereFix(g, prev) {
  stood = H.dwell(stood, g, prev);
  if (visit) return H.gone(visit, g) ? leave(false) : hereCard();
  if (leaving && P.haversine([leaving.lon, leaving.lat], [g.lon, g.lat]) > 500) leaving = null;
  if (!route() && !S.rec || S.trip?.paused || S.editDay || leaving) { almost = null; return hereCard(); }
  const w = whereabouts(), x = H.placeAt(g, w); if (H.parked(stood, x, g.t)) return arrive(x);
  almost = H.nearly(g, w, g.speed ?? 0, stood, g.t); hereCard();
}
/** You're here, whether you said so or the car stopped. x: {p, stop, end} */
function arrive(x) {
  const g = S.gps ?? x.p, p = x.p, t = stood?.t ?? now(); if (x.stop && !x.stop.at) { x.stop.at = t; saveTrip(); }
  const near = route() ? townAt(S.d) : sky.pt?.town, name = p.name ?? (near ? `Stop near ${near.split(',')[0]}` : 'This stop'), town = p.town ?? (onRoute ? townAt(S.d) : '') ?? '';
  visitSmall = false; setVisit({ t, lon: g.lon, lat: g.lat, name, town, place: { id: p.src ?? p.id ?? null, osms: p.osms ?? [], kind: p.kind ?? 'place', major: !!p.major, name, town, lon: p.lon ?? g.lon, lat: p.lat ?? g.lat } });
  if (!qs.has('sim')) keepSeen({ lon: g.lon, lat: g.lat, t, name: p.name ?? '', town, kind: p.kind ?? 'place' });
  if (x.end) { say(`You have arrived at ${S.trip.to.name}`); dayDone(); endNav(); } else { hush(); renderBanner(); }
}
/** The drive that comes after this place, if the trip has one. */
function nextLeg() {
  const v = S.days, c = v?.days[v.cur]; if (S.nav || !c) return null;
  if (c.state !== 'done' && c.id === S.trip.day) return { ...c, n: v.cur + 1, ready: true };
  const d = v.days[v.cur + 1]; return d ? { ...d, n: v.cur + 2 } : null;
}
async function driveNext() { const n = nextLeg(); if (!n) return; if (!n.ready) await startDay(n.id, `Stage ${n.n}`); if (S.trip.day === n.id) startNav(); }
/** Off again. Told: start directions now. Noticed: pick them back up, or offer the next day. */
function leave(told) {
  const v = visit, n = nextLeg(); setVisit(null);
  if (S.nav) {
    if (told && S.gps) { leaving = { lon: S.gps.lon, lat: S.gps.lat }; for (const s of active()) if (s.at) s.done = true; }
    saveTrip(); said.clear(); match(true); if (offCount) { onRoute = false; if (!told) { lastReroute = 0; reroute(); } } compute(); renderBanner(); renderNear();
  } else if (told) { if (n) driveNext(); } else if (n) ask(`Leaving ${v.name}. Start stage ${n.n} to ${n.to}?`, [['Start', driveNext], ['Not yet', () => {}]], 900);
}
function hereCard() {
  const old = document.querySelector('.visit'), n = visit && nextLeg(), gas = visit && S.fuel?.list.concat(fuelQ).some(e => !e.auto && e.t > visit.t - 300), f = visit && L.favOf(places, visit.place), b = (a, l, on) => `<button type="button" data-v="${a}"${{ like: ' aria-label="I like it"', avoid: ' aria-label="I don\'t like it"', note: ' aria-label="Notes and tags"' }[a] ?? ''}${on == null ? '' : ` aria-pressed="${!!on}"`}>${l}</button>`;
  const html = visit ? `<div data-v="fold"><b>📍 ${esc(visit.name)}</b><small>Here ${span(Math.max(60, now() - visit.t))}${f && useText(f) ? ` · ${esc(useText(f))}` : ''}</small></div>`
      + `<div class="acts">${visitSmall ? '' : b('fuel', gas ? '⛽ Logged ✓' : '⛽ Log fuel') + b('like', '👍', f?.like === 1) + b('avoid', '👎', f?.like === -1) + b('note', '✏️')}${S.nav || n ? b('go', n ? `Start stage ${n.n}` : 'Leaving now') : ''}${S.nav ? (visitSmall ? '' : b('short', 'Stop for now')) : `${route() ? b('next', 'Where next?') : ''}${n ? '' : b('close', 'Close')}`}</div>`
    : almost ? `<div class="acts">${b('here', `📍 ${almost.name ? `I'm at ${esc(almost.name)}` : 'I\'m stopping here'}`)}</div>` : '';
  if (hereCard.was === html && (!html || old)) return; hereCard.was = html; if (!html) return old?.remove();
  const e = old ?? document.createElement('div'); e.className = 'tale visit'; e.setAttribute('role', 'region'); e.setAttribute('aria-label', 'This place'); e.innerHTML = html; if (!old) $('top').append(e);
  e.onclick = ev => {
    const a = ev.target.closest('[data-v]')?.dataset.v; if (!a) return;
    if (a === 'here') return arrive(H.placeAt(S.gps, whereabouts()) ?? { p: almost, stop: route() && active().includes(almost) ? almost : null, end: !!S.trip && almost === S.trip.to });
    if (a === 'fold') { visitSmall = !visitSmall; return hereCard(); } if (a === 'go') return leave(true); if (a === 'close') { leaving = { lon: visit.lon, lat: visit.lat }; return setVisit(null); }
    if (a === 'next') return whereNext(); if (a === 'short') return stopHere();
    if (a === 'fuel') { if (S.tab !== 'fuel') openTab('fuel'); return; }
    const have = L.favOf(places, visit.place), fav = have ?? newPlace(visit.place);
    if (a === 'note') { S.open = { fav, isNew: !have }; S.tab = 'stops'; $('sheet').hidden = false; renderTab(); $('sheet').scrollTop = 0; return renderButtons(); }
    const like = a === 'like' ? 1 : -1; if (!keepPlace({ ...fav, like: have?.like === like ? 0 : like })) notice('That place couldn\'t be saved.'); hereCard();
  };
}
setInterval(() => { if (!document.hidden) hereCard(); }, 10e3); setTimeout(hereCard, 1500);
let halt = null;
function trackHalt(g, prev) {
  const here = [g.lon, g.lat];
  // The page may have been asleep the whole time: a long gap with little distance is a stop too.
  if (prev && !halt && g.t - prev.t > 240 && P.haversine([prev.lon, prev.lat], here) / (g.t - prev.t) < 2) halt = { t: prev.t, lon: prev.lon, lat: prev.lat };
  if (g.speed < 1.5) halt ??= { t: g.t, lon: g.lon, lat: g.lat };
  else if (halt && P.haversine([halt.lon, halt.lat], here) > 200) { const h = halt; halt = null; if (g.t - h.t > 120) stoodStill(h, g.t - h.t); }
}
/** Match the planned stops to what you really did: arrived, left, or drove past. */
function trackStops(g) {
  let missed = false;
  for (const s of active()) {
    const far = P.haversine([s.lon, s.lat], [g.lon, g.lat]), left = s.d - S.d; s.min = Math.min(s.min ?? Infinity, far);
    if (onRoute && !S.trip.paused && s.kind && !s.said && left < 2.2 * MI && left > 0.3 * MI) { s.said = true; say(`${s.name} in ${spokenMiles(left)}. You planned to stop for ${spokenSpan(s.sec)}.`); }
    if (!s.at && g.speed < 3 && far < (s.kind ? 600 : 300)) { s.at = now(); saveTrip(); }
    else if (s.at && far > 900) { s.done = true; saveTrip(); }
    else if (!s.at && ((onRoute && left < -800) || (s.kind && s.kind !== 'sight' && s.min < 2500 && far > s.min + 1600 && g.speed > 18))) { s.done = true; missed = true; notice(`Passed ${s.name}. It's out of the plan.`, 8); }
  }
  if (missed) { saveTrip(); if (!onRoute) lastReroute = 0; compute(); }
}
/** Pause: leave me alone while I wander off. The map still follows; no directions, no rerouting. */
function pause(on) {
  S.trip.paused = on ? { at: now(), off: false, back: 0 } : null; hush(); saveTrip();
  if (!on) { said.clear(); match(true); if (offCount) { onRoute = false; lastReroute = 0; if (S.gps?.speed > 4) reroute(); } refresh(true); }
  compute();
}
const spokenSpan = s => { const m = Math.round(s / 60); return m < 60 ? `${m} minutes` : `${+(m / 60).toFixed(1)} hour${m === 60 ? '' : 's'}`; };
async function reroute() {
  if (rerouting || now() - lastReroute < 20) return;
  rerouting = true; lastReroute = now(); renderBanner();
  try {
    const got = await fetchRoute();
    if (S.nav && got && !S.trip.paused) { S.trip.stops = S.trip.stops.filter(s => !s.done); setRoute(got.r, got.routed); if (now() - (reroute.said ?? 0) > 180) say('New route.'); reroute.said = now(); }
  } catch (e) { notice(`Can't reroute yet: ${e.message}. Rejoin the marked route if you can.`, 15); }
  finally { rerouting = false; renderBanner(); }
}
function onFix(g) {
  const prev = S.gps;
  if (prev && g.heading == null) { const m = P.haversine([prev.lon, prev.lat], [g.lon, g.lat]); g.heading = m > 8 ? P.bearing([prev.lon, prev.lat], [g.lon, g.lat]) : prev.heading; if (g.speed == null) g.speed = m / Math.max(0.5, g.t - prev.t); }
  if (S.editDay && g.speed > 7) return void backToToday(); // driving again: today's directions matter more
  S.gps = g; S.gpsAt = performance.now(); if (!prev) loadWind();
  hereFix(g, prev);
  if (!S.nav || !route()) me.setLngLat([g.lon, g.lat]).setRotation(g.heading ?? 0); me.addTo(map);
  if (S.rec && !(S.nav && route())) recordFix(g, prev); if (!route() && now() - (sky.at ?? 0) > 900) loadSky();
  if (!prev) { if (!route()) camera(); if (S.tab === 'plan' && !$('q')) renderTab(); }
  if (!S.nav || !route()) return;
  const before = S.d, dt = prev ? g.t - prev.t : 0, moved = prev ? P.haversine([prev.lon, prev.lat], [g.lon, g.lat]) : 0; match();
  // Every mile counts toward fuel and sleep: on the route, on a detour, or while the page was asleep.
  if (dt > 0 && dt < 20) { if (g.speed > 1 && moved < 70 * dt) { used.fuel += moved; used.odoM += moved; used.odoS += dt; used.sleep += dt; used.meal += dt; } }
  else if (prev && onRoute && S.d > before && S.d - before < 45 * dt) { used.fuel += S.d - before; used.odoM += S.d - before; const h = Math.min(dt, (P.modelTime(route(), S.d) - P.modelTime(route(), before)) * S.set.pace); used.sleep += h; used.odoS += h; used.meal += h; }
  if (now() - (onFix.saved ?? 0) > 30) { onFix.saved = now(); if (!qs.has('sim')) saveUsed(); }
  if (!qs.has('sim')) { markHalt(g); dropCrumb(g); } trackHalt(g, prev); trackStops(g);
  if (visit) { renderGauge(); renderBanner(); renderNear(); return; } // parked: no turns, no rerouting
  const p = S.trip.paused;
  if (p) {
    // Back on the route and rolling for 20 seconds after a detour: pick up again.
    if (!onRoute) p.off = true;
    p.back = p.off && onRoute && g.speed > 12 ? p.back + 1 : 0;
    if (p.back > 20) { pause(false); say('Back on your route.'); }
  } else if (onRoute) {
    // Learn how your pace compares with the router's estimate while on the move.
    if (g.speed > 11 && dt > 0 && dt < 20 && S.d > before && S.d - before < 60 * dt) { paceAcc.real += dt; paceAcc.model += P.modelTime(route(), S.d) - P.modelTime(route(), before); }
    if (paceAcc.real > 300) { S.set.pace = clamp(S.set.pace * 0.7 + 0.3 * paceAcc.real / Math.max(1, paceAcc.model), 0.7, 1.4); paceAcc = { model: 0, real: 0 }; saveSettings(); }
    if (route().dist - S.d < 60) { return arrive(H.placeAt(g, whereabouts()) ?? { p: { ...S.trip.to }, end: true }); }
    speakGuidance(); watchBorders(); watchLands(); watchTales(); rollGoodies(S.d); watchViews(); watchLimits(); watchWild(); watchPictures();
    const x = roughAhead(), k = x && `${x.state}${x.text}@${x.from ?? Math.round((route().dist - x.end) / 5000)}`; if (x && !reportSaid.has(k) && x.d - S.d < 10 * MI && g.speed > 13) { reportSaid.add(k); say(x.level >= 4 ? `${DOT[x.state]} reports the road closed ${x.d > S.d ? `in ${spokenMiles(x.d - S.d)}` : 'here'}.` : `${DOT[x.state]} reports: ${x.text.toLowerCase().replace(/ *\/ */g, ' or ')}, ${x.d > S.d + 500 ? `starting in ${spokenMiles(x.d - S.d)}` : 'on this stretch'}.`); }
    if (g.speed > 13) for (const w of S.work) {
      if (w.d <= S.d || w.d - S.d > 5 * MI || (w.to && w.to < now()) || w.from > now()) continue;
      const line = P.workCall(w, S.d, workSaid, { turnBefore: route().steps.some(s => s.d > S.d && s.d < w.d + MI) }); if (line) { if (!w.closed && !['crash', 'incident'].includes(w.kind)) worksite = { d: w.d, kind: 'work' }; say(line); break; }
    }
  } else if (g.speed > 4 && !active().some(s => s.at) && !(leaving && g.speed < 9 && P.haversine([leaving.lon, leaving.lat], [g.lon, g.lat]) < 300)) reroute(); // creeping around a parking lot isn't a new route
  if (P.speedAlert(speeding, { mph: g.speed == null ? null : g.speed * 2.23694, limit: limitHere(), t: g.t, margin: S.set.chime })) chime();
  if (S.set.paceSounds) { const step = nextStep(), k = P.paceSound(pacing, { mph: g.speed == null ? null : g.speed * 2.23694, limit: limitHere(), t: g.t, busy: !!reading || !hushed() || !!step && step.d - S.d < g.speed * 40 }); if (k) { console.log('[pace]', k); unlockAudio(); if (audio) soundLead(k === 'slow' ? () => ding(true) : twang); } }
  loadLimits(); renderGauge(); renderBanner(); renderNear();
  if (S.scrub === null && S.view === 'overview' && now() - fitAt > 10) camera();
  if (now() - (onFix.last ?? 0) > 5) { onFix.last = now(); if (!dragging && !playing && S.scrub === null) compute(); speakWeather(); }
}
let lock = null;
async function lockScreen() { try { lock = await navigator.wakeLock?.request('screen'); } catch {} }
function startNav(quietly = false, resumed = false) {
  if (!S.trip.kept && !qs.has('sim')) { S.trip.kept = true; keepRecent(); }
  if (!quietly && S.trip.day && !qs.has('sim')) api('/api/days', { do: 'left', id: S.trip.day }, 15e3).catch(() => {});
  if (!resumed) { if (visit || S.gps) leaving = { lon: (S.gps ?? visit).lon, lat: (S.gps ?? visit).lat }; setVisit(null); } // a reload while parked is still parked
  if (!quietly && !resumed && !S.trip.day && !S.rec && !qs.has('sim') && S.days && !S.days.days.length && route().dist > 80e3) { const t = S.trip; api('/api/days', { do: 'solo', trip: t }, 15e3).then(j => { S.days = j; if (S.trip === t) { t.day = j.id; saveTrip(); } }).catch(() => {}); } // long enough to be a trip
  if (!S.trip.day && !resumed) { S.trip.full = route(); S.trip.leftAt = Math.floor(now()); }
  stayed(); S.nav = true; S.trip.nav = true; S.trip.departAt = null; S.view = 'drive'; if (S.range === Infinity) S.range = 12; S.tab = null; $('sheet').hidden = true; said.clear(); halt = null; paceAcc = { model: 0, real: 0 };
  lockScreen(); saveTrip(); if (!quietly) say('Starting.');
  if (S.gps) { match(true); if (offCount) { onRoute = false; reroute(); } }
  compute(); refresh(true); camera();
}
function endNav() { S.nav = false; [...goodies.keys()].forEach(dropGoodie); if (S.trip) { S.trip.nav = false; S.trip.paused = null; } showMenu(false); S.view = 'overview'; S.d = 0; speeding.over = false; renderGauge(); lock?.release().catch(() => {}); saveTrip(); setScrub(null); compute(); camera(); }
// ---- swapping in a new version without anyone noticing: what's been said and shown carries over ----
const HEARD = { said, viewSaid, reportSaid, workSaid, wildSaid: wild.said, talesPassed: tales.passed }, HEARD_AT = { borderSaid, warned }, LISTS = { limitSaid, pictured };
function packUp() {
  const pick = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
  sessionStorage.setItem('carry', JSON.stringify({ at: now(), nav: S.nav, view: S.view, range: S.range, gps: S.gps, wx: { wxAt: S.wxAt, alertsAt: S.alertsAt, alertsStale: S.alertsStale }, limits: { id: limits.id, spans: limits.spans, upto: limits.upto }, worksite, stormSaid, wetSaid, sightAt, last: tales.last, quiet: tales.quiet, heard: pick(HEARD, v => [...v]), heardAt: pick(HEARD_AT, v => [...v]), lists: LISTS }));
}
function unpack() {
  let c = null; try { c = JSON.parse(sessionStorage.getItem('carry')); } catch {} sessionStorage.removeItem('carry'); return c && now() - c.at < 20 ? c : null;
}
function putBack(c) {
  for (const [k, v] of Object.entries(HEARD)) c.heard[k]?.forEach(x => v.add(x)); for (const [k, v] of Object.entries(HEARD_AT)) c.heardAt[k]?.forEach(([a, b]) => v.set(a, b)); for (const [k, v] of Object.entries(LISTS)) v.push(...c.lists[k] ?? []);
  ({ worksite, stormSaid, wetSaid, sightAt } = c); tales.last = c.last; tales.quiet = c.quiet; Object.assign(S, c.wx); if (c.limits?.id === route()?.id) Object.assign(limits, c.limits); if (c.range) S.range = c.range; if (c.nav) S.view = c.view;
}
/** Nothing to interrupt. While driving, only if this phone has shown it can speak after a reload without being touched. */
let touchedAt = 0; addEventListener('pointerdown', () => { touchedAt = now(); }, true);
function lull() {
  if (reading || document.querySelector('.tale:not(.visit)') || !hushed() || goodies.size || !$('notice').hidden || !$('sheet').hidden || !$('menu').hidden || S.scrub !== null || playing || dragging || touching || now() - touchedAt < 15 || S.fill || rerouting || editTimer) return false;
  if (!S.nav) return true; const step = nextStep(); return localStorage.getItem('soundFree') === '1' && !!S.gps && now() - S.gps.t < 5 && onRoute && !(step && step.d - S.d < Math.max(S.gps.speed ?? 0, 8) * 60);
}
/** After the app reloads itself, before any touch: is sound allowed? The browser's own refresh button is stricter, so it doesn't count. */
function testSound() { const t = touchedAt; unlockAudio(); setTimeout(() => { if (touchedAt === t && audio) localStorage.setItem('soundFree', audio.state === 'running' ? '1' : '0'); if (audio?.state !== 'running' && S.nav && S.set.voice) notice('Tap anywhere to turn the sound on.', 30); }, 1500); }
$('bRec').onclick = () => openTab('record');
$('bGo').onclick = () => S.editDay ? backToToday() : !route() ? openTab('home') : !S.nav && E.finished(S.days) ? finishLine() : S.nav ? endNav() : startNav();

let gpsProblem = '';
const gotFix = ({ coords: c, timestamp }) => {
  gpsProblem = ''; if (S.gps && timestamp / 1000 < S.gps.t) return;
  onFix({ lon: c.longitude, lat: c.latitude, speed: c.speed, heading: Number.isFinite(c.heading) ? c.heading : null, acc: c.accuracy, t: timestamp / 1000 });
};
function gpsFail(e) {
  if (S.gps && e.code !== 1) return;
  gpsProblem = e.code === 1 ? 'Location is blocked. In Chrome, tap the icon left of the address, then Permissions, and allow Location. Also check that Location is on for the phone.' : 'No GPS signal yet. Still trying.';
  notice(gpsProblem, e.code === 1 ? 20 : 8); if ($('gpsNote')) $('gpsNote').textContent = gpsProblem;
}
// A quick rough fix from cell and Wi-Fi, while GPS warms up.
const locate = () => navigator.geolocation && !qs.has('sim') && navigator.geolocation.getCurrentPosition(gotFix, gpsFail, { enableHighAccuracy: false, maximumAge: 60000, timeout: 15000 });

// ---- location: real GPS, or ?sim=<mph> to rehearse the drive ----
function startGps() {
  if (qs.has('sim')) {
    const v = (+qs.get('sim') || 70) * 0.44704; let d = (+qs.get('at') || 0) * MI, last = now();
    setInterval(() => {
      if (!route() || window.simHold) return;
      const t = now(); if (S.nav && !rerouting) d = (onRoute ? S.d : d) + v * (t - last); last = t;
      const p = P.pointAt(route(), Math.min(d, route().dist)), q = P.pointAt(route(), Math.min(d + 30, route().dist)), off = window.simOffset ?? 0;
      onFix({ lon: p[0] + off, lat: p[1] + off, speed: S.nav ? v : 0, heading: P.bearing(p, q), acc: 8, t });
    }, 1000);
    return;
  }
  if (!navigator.geolocation || !isSecureContext) { gpsProblem = 'Location only works on the https:// address from Tailscale.'; return notice(gpsProblem, 0); }
  locate(); watchGps();
  // A watch can go quiet after the phone sleeps. Start it again if fixes stop.
  setInterval(() => { if (!document.hidden && (S.nav || S.rec) && now() - Math.max(S.gps?.t ?? 0, watchedAt) > 30) watchGps(); }, 5000);
}
let gpsWatch = null, watchedAt = 0;
function watchGps() {
  if (qs.has('sim') || !navigator.geolocation || !isSecureContext) return;
  if (gpsWatch !== null) navigator.geolocation.clearWatch(gpsWatch);
  watchedAt = now(); gpsWatch = navigator.geolocation.watchPosition(gotFix, gpsFail, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

// ---- boot ----
window.app = { sky, finishLine, choose, compare, openTab, flourish, twang, limits, knock, stopReading, S, P, map, openStop, onFix, used, air, hoursAt, compute, picture, tellTale, say };
if (S.set.game === 2) { S.set.game = 1; S.set.fun = 0; saveSettings(); } // from when only the deer had a switch // handy in the console
applyTheme(); render(); startGps();
// New versions download in the background (sw.js). A finished one swaps itself in at a quiet moment, or when you tap Reload.
async function watchVersion() {
  const sw = navigator.serviceWorker; let going = false, changed = false, told = null, since = 0; const load = () => { going = false; packUp(); location.reload(); };
  sw.addEventListener('controllerchange', () => { if (going) load(); else if (since) changed = true; });
  // Refreshing by hand asks for the newest version, so don't make anyone do it twice.
  const opened = now(), asked = () => !carry && performance.getEntriesByType('navigation')[0]?.type === 'reload' && now() - opened < 100 && !((S.gps?.speed ?? 0) > 3) && !S.fill && $('sheet').hidden;
  const reg = await sw.register('/sw.js'), ready = () => changed || reg.waiting && sw.controller;
  const go = () => { if (changed) return load(); going = true; const end = Date.now() + 5000, send = () => { if (!going) return; if (Date.now() > end) { going = false; return; } reg.waiting?.postMessage('go'); setTimeout(send, 1000); }; send(); }; // asked while the old version is busy, Chrome forgets, so keep asking for a bit
  setInterval(() => {
    if (!ready() || going) return; since ||= now(); if (lull() || asked()) return go();
    if (now() - since > (localStorage.getItem('soundFree') === '1' ? 1200 : 20) && told !== (reg.waiting ?? true) && $('notice').hidden) { told = reg.waiting ?? true; ask('A new version is ready.', [['Reload', go], ['Later', () => {}]], 60); } // no quiet moment came
  }, 3000);
  const check = () => reg.update().catch(() => {}); setInterval(check, 300e3); addEventListener('online', check);
  if (ready()) { since = now(); go(); }
}
if ('serviceWorker' in navigator && isSecureContext) watchVersion().catch(() => {});
const carry = unpack(); if (carry) testSound();
if (carry?.gps && !S.gps) { S.gps = carry.gps; S.gpsAt = performance.now(); }
S.trip = (carry && await store.get('trip')) || await api('/api/trip', undefined, 8000).catch(() => store.get('trip')) || null; // the laptop saying there's no trip is an answer too
if (route()) {
  S.trip.stops.forEach((s, i) => { s.d ??= route().legEnds[i]; });
  if (!route().v) { const r = route(); r.cumT = r.cumT.map(t => t * 0.87); r.dur *= 0.87; r.v = 2; }
  const wx = await store.get('wx'); if (wx?.id === route().id) { S.samples = wx.samples; S.alerts = wx.alerts; }
  S.range = Infinity;
  if (carry ? carry.nav : S.trip.nav && !qs.has('sim')) startNav(!!carry, true); else compute(); if (carry) { putBack(carry); compute(); }
  camera(true); refresh(); loadStops(); placeSights(); setTimeout(loadSights, 3000); loadWork(); loadReport();
} else { S.trip = null; S.set.radar = true; loadSky(); render(); }
loadPast(); if (S.rec) lockScreen();
{ const id = sessionStorage.getItem('filed'); sessionStorage.removeItem('filed'); if (id && !route()) api('/api/past', { do: 'load', id }, 15e3).then(x => notice(`${x.name} is in Past trips.`, 8)).catch(() => {}); }
if (now() - +localStorage.getItem('fuelBack') < 1800) { localStorage.removeItem('fuelBack'); S.fill = savedFill() ?? newFill(); openTab('fuel'); takeShots(); }
else if (savedFill(true)) { S.fill = savedFill(true); keepDraft(); openTab('fuel'); notice('Your phone closed the page during the photo. What you\'d filled in is still here.', 10); }
