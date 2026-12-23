# Hosting on a laptop, on Cloudflare, or both

Status: **planned, nothing built yet** (written 2026-12-23). Only the laptop works today. The next road trip is about late January 2027.

## The goal

You choose where StormWindow runs for each trip: a laptop in the car, or Cloudflare. Both are fully supported, so no feature may depend on only one of them. Later, the app may switch between them by itself.

Decided:
- Both modes stay. Neither replaces the other.
- Cloudflare would be the main one in a failover setup, with the laptop as the backup.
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
| Photo reading | Free, by macOS | Needs another way |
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
| Photo reading | `tools/ocr.swift`, run by `apiPhoto` | A replacement that works without a Mac |
| Memory held between requests | Forecasts, speed limits, request spacing for OSRM | Can't be assumed on Workers |
| Offline map save | `/api/offline` saves to the laptop's disk | A phone-side version |

### What is stored

| File in `data/` | What it is | Must sync? |
|---|---|---|
| `trip.json` | Current trip | Yes |
| `saved.json` | Saved and recent trips | Yes |
| `fuel.json`, `fuel/*.jpg` | Fuel log and photos | Yes |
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

**Sign-in.** Cloudflare Access in front of everything except `/s/*` is the least work, since there is one user. Check that it behaves with the service worker, with an expired session mid-drive, and later with an Android app.

**Reading photos.** Options, to be tested on real pump photos: Android's on-device text recognition (needs the Android app), or a text reader that runs in the browser. `parsePump` and `parseOdo` in `lib/fuel.js` take plain text lines, so any reader can feed them. Typing the numbers always works.

**Outside services.** Requests would come from Cloudflare's shared addresses. The free routing, weather and map services may limit or refuse those, so test each one early. Keep the OSRM spacing of one request a second.

## Failover

Order: Cloudflare, then the laptop if it's along, then the phone's own saved copy.

Hard parts:
1. **Two addresses are two apps to a browser.** Saved data, permissions and offline files aren't shared between them. An Android app avoids this. A web page would have to call the other address across sites, with sign-in for both.
2. **Sync.** Today, saving a trip replaces the whole thing, last write wins. If a stop is added on the laptop while Cloudflare is out of reach, neither copy may silently erase the other. Start with a version number on each trip and a "which one do you want?" question when both changed. Merge automatically later if that proves annoying.
3. **The laptop has no internet in a dead zone either.** It must copy the trip, forecasts and map from Cloudflare while there is signal.
4. **Flapping.** Weak signal comes and goes. Switch only after several failures, and wait before switching back.
5. **Don't act twice.** Friends' messages and fuel entries need stable ids so a retry can't duplicate them. Fuel entries already have them.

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

**Which side is in charge?** One side is "active" for a trip: the phone sends changes there and the other follows. But both must accept changes, because in a dead zone the laptop can't ask permission to take over. The active side is a preference, and the change list is what keeps data safe.

The laptop should start each sync, since Cloudflare can't reach into the tailnet.

Do the move to SQLite as part of step 1, with a one-time import that leaves the original files in place.

## Build order

1. **Split the server** into shared code and a Node shell. Done when: all tests pass and the laptop app behaves as before.
2. **Cloudflare version with sign-in.** Done when: a full trip can be planned and rehearsed (`?sim=70`) on it, signed-out visitors get nothing but friends' links, and each outside service has been tried from a deployed Worker.
3. **Save for offline on the phone:** map, route, stops, forecast. Done when: a rehearsed drive works in airplane mode after loading once.
4. **Move data across:** export and import of trips, saved trips and fuel log, in both directions. This makes choosing per trip practical.
5. **Sync** between the two.
6. **Automatic failover,** probably with the Android app.

Steps 1–4 are the useful minimum for choosing a mode per trip.

## Still to find out

- **Can the phone reach the laptop over Tailscale when mobile data is fully lost?** Failover to the laptop depends on it. Test: phone hotspot on, turn mobile data off for a minute, reload the app.
- What domain? Probably `thoward37.me`; confirm the spelling and that it's on Cloudflare.
- Is Cloudflare Access fine, or is another sign-in preferred?
- How long should location history and fuel photos be kept on Cloudflare?

## Other planned work

- **Android app** with GPS and voice while in the background. The `background-voice` branch has a web experiment that estimates position; it's paused.
- **OBD-II reader:** Web Bluetooth covers Low Energy adapters in Chrome on Android. Chrome planned Bluetooth Classic support on Android for version 137; confirm on the phone. Needs the adapter's brand and model and the car's make, model and year.
- **Smarter fuel range** from hills, wind, temperature and measured mileage, and gas stops chosen from it.
- **Restart by itself** if the laptop server crashes. Nothing does this today.
- **Oregon road reports** (TripCheck) aren't covered.
