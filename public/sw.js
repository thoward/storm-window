// Opens the app from a complete copy on the phone, so a weak signal can't break it. A new version downloads
// in the background, all files or none, and takes over on the next reload. `node tools/stamp.mjs` sets SHELL.
const SHELL = 'shell-d1f269ce0c';
const FILES = ['/', '/app.js', '/style.css', '/camera.html', '/camera.js', '/borders.js', '/borders.json', '/lands.js', '/aloud.js', '/stories.js', '/fun.js', '/storytime.mp3', '/stories.json', '/picks.json', '/wildlife.js', '/rain.js', '/here.js', '/finish.js', '/home.js', '/wildlife.json', '/lib/plan.js', '/lib/outlook.js', '/lib/fuel.js', '/lib/days.js', '/lib/places.js', '/vendor/maplibre-gl.mjs', '/vendor/maplibre-gl-worker.mjs', '/vendor/maplibre-gl.css', '/style/positron', '/style/dark', '/icon.svg'];
// Nothing is saved until everything has arrived. A download that hangs is dropped, and the next check starts over.
async function download() {
  const signal = AbortSignal.timeout(90e3), got = await Promise.all(FILES.map(async f => {
    const r = await fetch(f, { cache: 'reload', signal }); if (!r.ok) throw new Error(`${f} ${r.status}`);
    return [f, new Response(await r.arrayBuffer(), { headers: { 'content-type': r.headers.get('content-type') ?? '' } })];
  }));
  const c = await caches.open(SHELL); await Promise.all(got.map(([f, r]) => c.put(f, r)));
}
self.addEventListener('install', e => e.waitUntil(download()));
self.addEventListener('message', e => { if (e.data === 'go') self.skipWaiting(); });
// Older versions go once this one is in charge. Other caches (photos waiting to be read, for one) stay.
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => /^shell-/.test(k) && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !FILES.includes(u.pathname)) return;
  e.respondWith(caches.open(SHELL).then(c => c.match(u.pathname)).then(r => r ?? fetch(e.request)));
});
