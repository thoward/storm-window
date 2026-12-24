// Fuel photos, on a page of their own. The map takes most of a gigabyte on some phones, and a camera on top of that made Android close things,
// Tailscale included. So the map is gone while this is open. Each photo is kept on the phone until the laptop has it, and the laptop does the reading.
const $ = id => document.getElementById(id), qs = new URLSearchParams(location.search), v = document.querySelector('video'), still = $('still'), NAMES = { pump: 'pump', odo: 'odometer' };
let kind = qs.get('kind') === 'odo' ? 'odo' : 'pump', cam = null, track = null, caps = {}, zoom = 1, crop = 1, busy = false, want = null, shot = null, url = null;
const read = () => { try { return JSON.parse(localStorage.getItem('fuelShots')) ?? []; } catch { return []; } }, write = l => localStorage.setItem('fuelShots', JSON.stringify(l));
const stop = () => { cam?.getTracks().forEach(t => t.stop()); cam = track = v.srcObject = null; }, back = () => { stop(); location.replace(`/${qs.get('back') ?? ''}`); };
const show = id => { for (const x of ['take', 'keep', 'next']) $(x).hidden = x !== id; $('zoom').hidden = id !== 'take'; v.hidden = id !== 'take'; still.hidden = id === 'take'; };
/** The camera's own zoom where the phone offers it, and a crop for the rest. What's on screen is what gets saved. */
async function setZoom(z) {
  zoom = Math.min(8, Math.max(1, z)); for (const b of $('zoom').children) b.setAttribute('aria-pressed', Math.abs(+b.dataset.z - zoom) < 0.15); want = zoom; if (busy) return; busy = true;
  while (want !== null) { const x = want; want = null; let hw = 1; if (caps.zoom) { hw = Math.min(caps.zoom.max, Math.max(caps.zoom.min, x)); try { await track.applyConstraints({ advanced: [{ zoom: hw }] }); } catch { hw = track?.getSettings?.().zoom ?? 1; } } crop = Math.max(1, x / hw); v.style.transform = `scale(${crop})`; }
  busy = false; try { localStorage.setItem(`zoom-${kind}`, zoom); } catch {}
}
$('zoom').innerHTML = [1, 2, 3, 5].map(z => `<button type="button" data-z="${z}">${z}×</button>`).join(''); $('zoom').onclick = e => e.target.dataset.z && setZoom(+e.target.dataset.z);
let pinch = null; const gap = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), view = $('view');
view.addEventListener('touchstart', t => { if (t.touches.length === 2) pinch = { gap: gap(t.touches), zoom }; }, { passive: true }); view.addEventListener('touchmove', t => { if (pinch && t.touches.length === 2) { t.preventDefault(); setZoom(pinch.zoom * gap(t.touches) / pinch.gap); } }, { passive: false }); view.addEventListener('touchend', () => { pinch = null; });
async function open() {
  shot = null; show('take'); $('go').disabled = true; $('light').style.visibility = 'hidden'; $('note').textContent = kind === 'odo' ? 'Get the whole odometer number in the frame' : 'Get the dollars and gallons in the frame';
  try {
    cam = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 15, max: 30 } } });
    v.srcObject = cam; v.play().catch(() => {}); track = cam.getVideoTracks()[0]; caps = track.getCapabilities?.() ?? {}; $('light').setAttribute('aria-pressed', false); $('light').style.visibility = caps.torch ? '' : 'hidden';
    if (caps.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {}); setZoom(+localStorage.getItem(`zoom-${kind}`) || 1);
  } catch (e) { $('note').textContent = e.name === 'NotAllowedError' ? 'The camera is blocked for this page. Allow it in the browser\'s site settings, or go back and choose a photo.' : 'Can\'t open the camera. Go back and choose a photo, or type the numbers in.'; }
}
v.onloadeddata = () => { $('go').disabled = false; };
$('light').onclick = async () => { const on = $('light').getAttribute('aria-pressed') !== 'true'; try { await track.applyConstraints({ advanced: [{ torch: on }] }); $('light').setAttribute('aria-pressed', on); } catch {} };
$('go').onclick = async () => {
  $('go').disabled = true; const w = Math.round(v.videoWidth / crop), h = Math.round(v.videoHeight / crop), c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(v, (v.videoWidth - w) / 2, (v.videoHeight - h) / 2, w, h, 0, 0, w, h);
  shot = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9)); c.width = c.height = 0; if (!shot) { $('go').disabled = false; return; } if (url) URL.revokeObjectURL(url); still.src = url = URL.createObjectURL(shot); show('keep'); stop();
};
$('again').onclick = open; $('x').onclick = $('done').onclick = back;
$('use').onclick = async () => {
  show('next'); const me = { key: `/state/shot-${Date.now().toString(36)}`, kind, t: Date.now() / 1000, fill: qs.get('fill'), ex: kind === 'odo' && +qs.get('ex') || null }, other = kind === 'odo' ? 'pump' : 'odo', had = (qs.get('had') ?? '').split(',').concat(read().map(x => x.kind));
  $('other').hidden = had.includes(other); $('other').textContent = `Next: ${NAMES[other]}`; $('other').onclick = () => { kind = other; open(); };
  const mine = () => kind === me.kind && !$('next').hidden, note = t => { if (mine()) $('note').textContent = t; }; note('Saving…');
  // Kept on the phone first. Whatever happens next, the picture is safe.
  try { await (await caches.open('state')).put(me.key, new Response(shot, { headers: { 'content-type': 'image/jpeg' } })); write([...read(), me]); } catch { note('Your phone is out of space, so this photo couldn\'t be kept. Type the numbers in.'); return; }
  note('Reading the numbers on your laptop…');
  try {
    const r = await fetch(`/api/photo?kind=${me.kind}${me.ex ? `&expect=${me.ex}` : ''}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: shot, signal: AbortSignal.timeout(45e3) }), j = await r.json(); if (!r.ok) throw new Error(j.error); delete j.items;
    write(read().map(x => x.key === me.key ? { ...x, j } : x)); (await caches.open('state')).delete(me.key);
    const got = me.kind === 'odo' ? j.odo && `Odometer ${j.odo.toLocaleString()}` : [j.total && `$${j.total.toFixed(2)}`, j.gal && `${j.gal} gallons`, j.price && `$${j.price} a gallon`].filter(Boolean).join(', '); note(got ? `${got}. You can fix anything on the next screen.` : 'The photo is saved, but it couldn\'t be read. Type the numbers in on the next screen.');
  } catch { note('Can\'t reach the laptop. The photo is safe on this phone and will be sent when the connection is back. If that takes a while, check that Tailscale is on.'); }
};
addEventListener('pagehide', stop); document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('take').hidden && (!cam || track?.readyState === 'ended')) open(); });
open();
