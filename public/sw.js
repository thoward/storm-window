// Keeps the app opening when the laptop is unreachable. Always prefers fresh files.
const SHELL = 'shell-37';
const FILES = ['/', '/app.js', '/style.css', '/camera.html', '/camera.js', '/borders.js', '/borders.json', '/lands.js', '/aloud.js', '/stories.js', '/fun.js', '/storytime.mp3', '/stories.json', '/picks.json', '/wildlife.js', '/wildlife.json', '/lib/plan.js', '/lib/outlook.js', '/lib/fuel.js', '/lib/days.js', '/lib/places.js', '/vendor/maplibre-gl.mjs', '/vendor/maplibre-gl-worker.mjs', '/vendor/maplibre-gl.css', '/style/positron', '/style/dark', '/icon.svg'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !FILES.includes(u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    try {
      const r = await fetch(e.request, { signal: AbortSignal.timeout(6000) });
      if (r.ok) c.put(u.pathname, r.clone());
      return r;
    } catch { return (await c.match(u.pathname)) ?? Response.error(); }
  })());
});
