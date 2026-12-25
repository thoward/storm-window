# Hosting on a laptop, on Cloudflare, or both

Status: **planned, nothing built yet** (written 2026-12-23). Only the laptop works today. The next road trip is about late January 2027.

## The goal

You choose where StormWindow runs for each trip: a laptop in the car, or Cloudflare. Both are fully supported, so no feature may depend on only one of them. Later, the app may switch between them by itself.

Decided:
- Both modes stay. Neither replaces the other.
- The backends are peers that stay in sync. Cloudflare is preferred when both are available; either can carry on alone.
- The phone reads the car's OBD-II adapter itself, because the laptop isn't always along.
- Photo reading must not add a paid AI service without asking first.

## Pros and cons

| | Laptop | Cloudflare |
|---|---|---|
| Needs in the car | Laptop, power, phone hotspot, Tailscale | Phone only |
| Before the trip | Laptop must be awake and reachable | Works from anywhere |
| No signal | Can still serve what it saved earlier, if the phone can reach it (untested, see below) | Unreachable; only what the phone saved |
| Privacy | Trips and location stay on your machine, apart from lookups sent to map and weather services | Trips and location are stored in your Cloudflare account |
| Sign-in | The tailnet is the lock | Needs a real login |
| Friends' links | Tailscale Funnel, and the laptop must be up | Always up |
| Photo reading | Free, by the phone and macOS | Free, by the phone |
| If it breaks on the road | You can fix it on the spot | Needs signal to redeploy |

Update this table with what's learned once Cloudflare works.

## How it works today

- `server.js` is one Node program on `127.0.0.1:8787`. `tailscale serve` gives the phone an HTTPS address. **It has no login**; the tailnet is the only protection.
- `lib/share.js` is a second server on port 8790 that serves only friends' `/s/<token>` pages. Tailscale Funnel makes that one public.
- `public/` is the phone app. All its requests are relative paths (`/api/...`), so it talks to whichever address it was opened from.
- State is files in `data/` (git ignores it), plus some values held in memory.

### Already portable

`lib/plan.js`, `lib/outlook.js`, `lib/fuel.js`, `lib/sights.js` and `lib/wydot.js` don't import anything from Node. `lib/roads511.js` doesn't either, but it uses `lib/geo.js`, which does (see the next table). The first three already run in the browser too.

### Tied to the laptop

| Piece | Where | What it needs |
|---|---|---|
| Web server and routes | `handle()` in `server.js` | Split routing from Node's `http` |
| Files on disk | `readFile` / `writeAtomic` in `server.js` | A storage interface |
| Friends' server | `lib/share.js` | Same split; keep it unable to reach private data |
| Town names | `readFileSync` in `lib/geo.js` | Load `towns.tsv` another way |
| Photo reading | `tools/ocr.swift` and `tools/read-photo.mjs`, run by `apiPhoto` | A small container or a Worker with the same models; see Reading photos |
| Memory held between requests | Forecasts, speed limits, request spacing for OSRM | Can't be assumed on Workers |
| Offline map save | `/api/offline` saves to the laptop's disk | A phone-side version |

### What is stored

| File in `data/` | What it is | Must sync? |
|---|---|---|
| `trip.json` | Current trip | Yes |
| `days.json` | The days of the current trip | Yes |
| `passport.json` | Stamps: states, big cities, capitals and reservations visited, across all trips. One person's book; with accounts, one per profile (`lib/passport.js`) | Yes |
| `saved.json` | Saved and recent trips | Yes |
| `fuel.json`, `fuel/*.jpg` | Fuel log and photos | Yes |
| `track.jsonl` | Drive log: location history | Yes |
| `shares.json` | Friends' links and messages (secret tokens) | Yes |
| `keys.json` | Utah and Idaho road report keys (secret) | No; set in each place |
| `forecast.json`, `outlook.json`, `hours.json`, `sights-*.json`, `tile-stops-*.json`, `planet.json`, `tiles/` | Saved copies of public data | No; can be fetched again |

`forecast.json` reached 11 MB in testing. Don't plan to keep it as a single database value.

On the phone: settings and fuel, sleep and meal counters are in `localStorage`; the trip is in the browser's cache storage as a fallback; `public/sw.js` keeps the app's own files so it opens without a server. Fill-ups wait in `fuelQ` until a server answers. That queue is a good pattern for syncing.

## Suggested design

These are recommendations, not decisions.

**One app, two thin shells.** Move the request handling into shared code that takes a request and a small `env` (storage, cache, photo reader, clock). `server.js` becomes the Node shell; a new `worker/` becomes the Cloudflare shell. The same tests run against both.

**Cloudflare pieces**
- A Worker with static assets for the app and API.
- One Durable Object with SQLite for trips, fuel log and friends' links. It handles one change at a time, which suits live sharing and syncing.
- R2 for fuel photos and larger saved data; the Workers cache for map tiles.
- Check current limits, prices and docs before settling on these.

**Sign-in.** One token per device, checked by both backends (see Peers and switching). Cloudflare Access is less work if only one address is ever used, but its cookie sign-in is a poor fit for calls between addresses.

**Reading photos.** The laptop does all of it, with two readers whose findings `parsePump` / `parseOdo` weigh together: Apple's (`tools/ocr.swift`) and PaddleOCR's PP-OCRv5 mobile models plus a seven-segment matcher (`lib/read.js`, run by `tools/read-photo.mjs` in a process of its own). On ten photos from the December 2026 trip, each missed at least one and both together got all ten.

The phone used to run the second reader (26 MB to load). It stopped because memory ran out and Android closed things, Tailscale included. So the camera is `public/camera.html`, a page with no map. Photos wait in the phone's cache until a host has them.

**Memory, measured on a Mac at phone size (2026-12-24).** Graphics about 560 MB with the app driving, about 60 MB on the camera page. Roughly 340 MB of the first number is a fixed pool the Mac's graphics driver keeps while any map is moving, even a bare one, so don't expect the same number on a phone. No difference: the first version against today's, the public land layer, radar, the route line, markers, page effects. About 360 miles at high speed didn't build up either; the map library drops tiles behind the car. Not measured yet: the phone itself.

- Apple's reader needs macOS. The second one runs anywhere Node does, apart from opening the JPEG (`sips`).
- Scores on 5 real photos plus tilted, small and poor-quality copies (35 images, 2026-12-23): phone 34, improved Apple 34, both together 35. The phone's settings were tuned on these same photos, so expect a little less on new pumps.
- On Cloudflare: run `lib/read.js` in a container, or in a Worker if the models fit its memory limit (not tested). Until then, `apiPhoto` can store the photo and answer `{ id, failed: true }`, and the numbers get typed in.
- If a new kind of display defeats it: a Workers AI vision model has a free daily allowance and costs money past it, so ask first.

Typing the numbers always works.

**Outside services.** Requests would come from Cloudflare's shared addresses. The free routing, weather and map services may limit or refuse those, so test each one early. Keep the OSRM spacing of one request a second.

## Peers and switching

The user's idea (2026-12-23): list several backend addresses in the profile, prefer Cloudflare, keep all of them in sync, and switch when one drops. Inspired by how Tailscale clients keep checking their DERP relays. The design below builds on it and isn't built yet.

**The page stays put; only its backend changes.** The app opens from one home address (the Cloudflare one) and its service worker keeps it opening without signal. It calls whichever backend is best, across origins (CORS). Reloading the tab at another address is the last resort: each address has separate saved data and permissions, and a reload interrupts navigation.

**The phone is a peer too.** It keeps its own copy and its own list of changes. Edits are saved on the phone first, then sent to any reachable backend. It can carry changes between the laptop and Cloudflare when those two can't reach each other.

**Choosing a backend**
- Check every backend regularly with a small `/api/health` request.
- Reachable isn't enough. In a dead zone the laptop may answer but have no internet. Health should report whether it has internet, how old its forecasts are, and the last change it has.
- Use the preferred one when it's healthy. Leave it after several failures, and go back only after it has been steady for a while, so weak signal doesn't cause constant switching.
- With none available: "waiting to connect". Keep navigating from the phone's copy, show how old the forecast is, and keep trying.

**To work out**
- **CORS:** each backend allows only the app's own address, never `*`. Map tiles, fonts and photos need the chosen backend's address too, not just `/api`.
- **Browser permission:** Chrome may ask before a public site can reach a private-network address, and may count Tailscale's. Test this first, on the phone; the design depends on it.
- **Sign-in:** cookies are awkward across addresses. A token per device, sent with each request, works the same on both. The laptop then needs to check it too.
- **Same version of the app:** health should report the API version, so an old laptop copy isn't given requests it doesn't understand.
- **Retries** must not act twice, so every change needs a stable id. Fuel entries already have one.

## Storage and sync format

Recommended, not built. Today everything is loose JSON files, each rewritten whole on every save, with photos as separate `.jpg` files.

**Use SQLite in both places, with the same tables.** Node has it built in (`node:sqlite`), and Durable Objects have it too. Sync individual records, never the database file: copying the file would replace one side's changes with the other's.

- **`records`**: `kind` (trip, stop, saved trip, fill-up, friend link, message), `id`, `body` (JSON), `rev`, `deleted`, `changed_at`, `changed_by`.
- **`changes`**: a numbered list of every change made on this side. Each side remembers the last number it has received from the other and asks for everything after it. A sync cut off by lost signal just continues from there.
- **Small records merge cleanly.** Split the trip into settings and one record per stop, so adding a stop on one side and changing the leave time on the other don't collide. The route line is worked out from those, so refetch it instead of merging it.
- **Deletes are marked, not erased,** or a deleted stop would come back from the other side.
- **Conflicts:** each change says which `rev` it was based on. If the same record changed on both sides, keep both versions and ask. Don't settle it by clock time alone; clocks differ.
- **Photos** stay as files (R2 on Cloudflare). They never change once saved, so sync copies whichever ids are missing.
- **Never synced:** road report keys, and saved copies of public data. Friends' link tokens do sync, over an authenticated connection only.

**Which side is in charge?** None. The laptop, Cloudflare and the phone are peers: all accept changes and all use the same change list. Preferring Cloudflare only decides which one the phone talks to first.

The laptop should start each sync, since Cloudflare can't reach into the tailnet.

Do the move to SQLite as part of step 1, with a one-time import that leaves the original files in place.

## Build order

1. **Split the server** into shared code and a Node shell. Done when: all tests pass and the laptop app behaves as before.
2. **Cloudflare version with sign-in.** Done when: a full trip can be planned and rehearsed (`?sim=70`) on it, signed-out visitors get nothing but friends' links, and each outside service has been tried from a deployed Worker.
3. **Save for offline on the phone:** map, route, stops, forecast. Done when: a rehearsed drive works in airplane mode after loading once.
4. **Move data across:** export and import of trips, saved trips and fuel log, in both directions. This makes choosing per trip practical.
5. **Sync** between the peers, the phone included.
6. **Backend list and automatic switching.** Done when: a rehearsed drive keeps going while each backend is stopped and restarted in turn, and an edit made while both are down reaches both.

Before step 2, spend an hour on a test page: can a public HTTPS page on the phone call the laptop's Tailscale address? If not, switching needs the Android app or a tab reload.

Steps 1–4 are the useful minimum for choosing a mode per trip.

## Still to find out

- **Can the phone reach the laptop over Tailscale when mobile data is fully lost?** Failover to the laptop depends on it. Test: phone hotspot on, turn mobile data off for a minute, reload the app.
- What domain? Probably `thoward37.me`; confirm the spelling and that it's on Cloudflare.
- How long should location history and fuel photos be kept on Cloudflare?

## Other planned work

- **Android app** with GPS and voice while in the background. The `background-voice` branch has a web experiment that estimates position; it's paused.
- **OBD-II reader:** Web Bluetooth covers Low Energy adapters in Chrome on Android. Chrome planned Bluetooth Classic support on Android for version 137; confirm on the phone. Needs the adapter's brand and model and the car's make, model and year.
- **Mileage map in the trip report:** the route colored by mpg. `data/track.jsonl` has a point per kilometer (place, speed, height, wind, temperature, miles counted). Fill-ups only give an average per tank, so color by tank first. Then fit a simple model (climb, headwind, speed, cold) to those averages to estimate shorter stretches, marked as estimates. An OBD-II reader would measure it directly. Uses: compare routes by gas as well as time, and pick fuel stops. The drive log must sync like the trip does.
- **Smarter fuel range** from hills, wind, temperature and measured mileage, and gas stops chosen from it.
- **Restart by itself** if the laptop server crashes. Nothing does this today.
- **Oregon road reports** (TripCheck) aren't covered.
- **Repeat the last announcement:** a big "Say it again" button, showing the words too. `say()` in `public/app.js` already keeps the last text in `spoken`; store when and where it was said as well, so distances can be corrected ("in 2 miles" may be half a mile by the time it's repeated), and keep the last few for looking back.

## Updating the app on a weak signal

The phone opens the app from a complete saved copy. A new version downloads in the background, all files or none. Then the app swaps itself in at a quiet moment: nobody talking, no story on the road, nothing open or touched for 15 seconds, and no turn within a minute. What's already been said, the position, the forecast and the speed limits carry over (`packUp`, `putBack`). It is still a page reload underneath, about a tenth of a second of blank screen in a desktop test. While driving, it does this only on a phone that has shown sound still works after such a reload (`soundFree`). Otherwise it offers **Reload**. Workbox does the download part too, but also ends in a reload; carrying the drive over is the app's job either way. Until 2026-12-24 each file was fetched on every load with a 6 second limit, which could cut a file off partway or mix two versions, and the app then failed to open. After changing any file listed in `public/sw.js`, run `node tools/stamp.mjs`; a test fails if you forget.

## Later: talking with friends out loud

- **Voice notes.** A friend records from their link and the driver hears their own voice, in line with directions and alerts. Speech at 24 kbit/s is about 90 KB for 30 seconds. Cap the length, and delete each note soon after it's heard unless it's kept.
- **A live audio room.** WebRTC sends sound straight between people, so there's nothing to store. One-on-one can be direct; a group needs a relay (an SFU), which suits the Cloudflare version. Open questions: phone browsers drop the microphone in the background, a car's Bluetooth switches to call quality while its mic is on, directions have to duck the room, and it has to rejoin by itself after dead spots.
