# StormWindow

Road-trip navigation that shows the weather you will meet when you get there.

- Start: `./start.sh` (needs Node 22+ and Tailscale). It prints the address for your phone.
- Rehearse a drive: `http://localhost:8787/?sim=70&at=215` drives the saved trip at 70 mph from mile 215.
- Tests: `npm test`
- Planned: running on Cloudflare as well as a laptop, and what's next: [docs/hosting.md](docs/hosting.md)

`lib/plan.js` holds the arrival-time, risk and waiting maths. `server.js` fetches data and caches map tiles in `data/`. `public/` is the phone app.

Stops: official rest areas come from `lib/stops.json` (US DOT; refresh with `node tools/fetch-stops.mjs`). Truck stops are read from the map tiles along your route and remembered in `data/`. Fuel and sleep habits are `HABITS` in `lib/plan.js`.

Data: OSRM (routes), Valhalla (speed limits), Open-Meteo (forecast), NOAA/NWS (alerts), Iowa State Mesonet (NEXRAD and HRRR radar), OpenStreetMap via OpenFreeMap, Photon and Nominatim (map, search), GeoNames (town names). Your location and route are sent to these services to get answers.

## Driving screen notes
- **Routing:** Valhalla (FOSSGIS) picks the roads. Trips over about 750 km get their corridor from OSRM, then Valhalla redoes them in sections. OSRM alone is the fallback; it lacks some newer highways.
- **Menu (☰):** need gas, a break or food; sights; save spot; pause; radar and voice; fuel; friends; Ahead, Stops, Days, Routes, Setup, End.
- **Split screen:** windows under 600 px wide and 560 px tall get a compact layout (end of `style.css`): turn, hazard, speed, arrival, next stop.
- **Pause** stops directions and rerouting. It resumes with a tap on the banner, or by itself after 20 seconds back on the route.
- **Wyoming I-80 report:** read from wyoroad.info by `lib/wydot.js`, laid along the route by `placeReport`. Rough sections show on the card and are spoken only when under 3 hours away.
- **Utah and Idaho road reports:** official feeds read by `lib/roads511.js` and laid along the route by `place511`. Each needs a free key, entered in Setup and kept in `data/keys.json`. The states' websites ask automated tools to stay off their list pages, so only the feeds are used.
- **Interesting places:** `lib/sights.js` ranks places from Wikidata (including which ones Atlas Obscura covers) and OpenStreetMap, looked up in half-degree squares and kept 30 days in `data/`. Text comes from Wikipedia on demand. `watchSights` speaks up 4–20 minutes before the exit. Visit times are guesses by kind of place. Atlas Obscura blocks automated reading, so it's only linked.
- **Saved trips:** `lib/outlook.js` keeps trips (`data/saved.json`), joins legs end to end, and scores leaving at every hour for two weeks in four weather models. Overnight stops have a morning hour (`wake`), so each day starts when you would. Days only one model reaches never win the headline.
- **Fuel log:** `lib/fuel.js` works out mileage between full tanks. Photos are read by macOS text recognition (`tools/ocr.swift`, compiled into `data/ocr` on first use) and kept in `data/fuel/`; nothing is sent anywhere. Total = gallons x price checks the reading.
- **Drive log:** while navigating, `dropCrumb` keeps a point per kilometer and sends it to `data/track.jsonl`, for the planned mileage map. Rehearsals aren't recorded.
- **Days:** a trip is a list of days (`data/days.json`, `lib/days.js`). Today's route is in `trip.json`, where the phone drives from; the others wait in `days.json` and can be planned while parked (`workOn`), which never touches today's. Each day starts at its hour the morning after the last one ends, so times shift along with today's arrival. Friends see every day, with a slider (`share/times.js`) that moves through one day or the whole trip.
- **Friends:** `lib/share.js` runs a second server on port 8790 that serves only `/s/<token>` pages from `share/`, so it can be made public (`tailscale funnel --bg --https=8443 8790`) while the app stays on the tailnet. The phone sends its position every 15 s while a link is active. Friends see speed (can be turned off), the whole route colored by weather, hazards, road reports, radar, planned stops and past stops. Once a minute the phone also sends the road ahead (`roadAhead`). The server keeps the trail and any stop of 5+ minutes (`wander`). Fields are listed by name in `cleanHere` and `cleanAhead`. Exact spot and speed are choices on each link; without exact spot, overnight stops show only the town and the trail stops 5 miles short of a parked car; stopped over 10 minutes shows only the area. Links and messages are in `data/shares.json`. Friends can suggest places (`tip` on a message): the phone offers them with the detour, holds ones that aren't on this route for a later leg, and friends get a heads-up when a place is well past the detour limit.
- **Stops:** 3+ minutes stopped at a truck stop counts as a fill-up; 2.5+ hours stopped anywhere counts as sleep. 25+ minutes stopped next to a place to eat counts as a meal (due every 4–6 hours of driving).
- **Road work** comes from open WZDx feeds: IA, MO, KS, SD, ID, WA, and OR with its key. Utah's road work, and crashes in Utah and Idaho, come through their 511 keys. When a state says which lanes are closed, the voice says so at 5 miles and again at 1. Other states need a key or publish nothing.
- **Rehearse:** open `/?sim=70&at=240` (mph, starting mile).
- **Wind:** measured at the nearest airport or roadside station (within 30 mi, under 80 min old, via aviationweather.gov), otherwise the forecast. If the forecast is worse, that shows instead. Yellow from 25 mph of sideways gust, red from 40.
- **Opening hours** come from OpenStreetMap (via Nominatim, cached 14 days) and are judged at arrival, in local time, counting earlier stops. Known-closed places are never suggested. Big truck stop chains are assumed open 24 hours; other places without hours aren't suggested between 9 PM and 6 AM. Holiday hours aren't known.

## License
All rights reserved. The code is here to read; see [LICENSE](LICENSE). Third-party data and libraries keep their own terms.
