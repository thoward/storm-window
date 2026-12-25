# Covering the whole country

The goal is that any US drive works: I-90, I-70, Route 66, I-5, US-101, wherever. Checked 2026-12-23.

## Already nationwide, no key
Forecasts (Open-Meteo), warnings and radar (NWS/NOAA), airport weather, maps, routing, places and hours (OpenStreetMap).

## State by state: road conditions, crashes, chain rules
Each state publishes its own. We should have one internal shape (what `parse511` and `parseOregon` return) and one adapter per *kind of feed*, not per state.

| Kind | States | Key |
|---|---|---|
| Shared 511 software (`/developers/doc`) | UT, ID working. Same developer page found in NV, AZ, WI, NY, GA, LA, AK; their field names are not checked | Free, one per state |
| Oregon TripCheck | OR (`lib/oregon.js`), also has crashes and road weather stations | Free |
| Iowa DOT's open map layers (`lib/midwest.js`) | Winter roads: NE, IA, MO, KS, SD, ND, MN, WI, IL. Events: NE (work and incidents), IA and MO (incidents) | None |
| Wyoming web report | WY, I-80 only so far | None |
| Caltrans CWWP2 | CA, chain controls per district | None |
| WSDOT traveler API | WA, mountain passes | Free, terms not checked |
| COtrip | CO | Needs an account, terms not checked |

## Road work
USDOT keeps one directory of the states' WZDx feeds: https://data.transportation.gov/resource/69qe-yiui.json (45 feeds, each marked with whether it needs a key). Read it to replace the hand-written `WORK` list in `server.js`.

## Keys
Keys are per app, not per traveler. On a hosted copy, one set of keys serves everyone, so nobody signs up at each state. Check each state's terms first.

## Order
1. Work zones from the USDOT directory. 2. Caltrans, WSDOT. 3. NV and AZ through the shared adapter. 4. CO, MT, the rest of I-90. 5. Crashes from the feeds we already have keys for.

## Truck stops and gas
Checked 2026-12-24 after the TA at Fort Bridger didn't show up: the map scan missed 21 of 91 chain truck stops in the area we'd read. The map often puts the name on the whole property and leaves the pumps unnamed, and we looked only at named pumps. `lib/chains.json` (TA/Petro, Pilot/Flying J, Love's, Maverik, Road Ranger; nationwide) now fills those in. Rerun `node tools/fetch-chains.mjs` every month or so.

Still missing: ordinary gas stations (Shell, Exxon, Sinclair...) are left out on purpose by the name filter in `scan()`, truck stops outside those five lists rely on the map alone, and there's no way to add a place by hand.

## Speed limit accuracy

Limits come from OpenStreetMap and sometimes disagree with the posted signs (seen on the December 2026 trip). Some stretches have none at all, such as most of I-84 from Ontario to Baker City, Oregon (about 72 miles). Ideas: a one-tap "sign says something else" button that saves your correction with the place, and state DOT speed limit data where it exists.

## Cities, reservations and land

All optional, and off until turned on in Setup. All nationwide.

- **Welcomes** for federal reservations and cities over 150,000 people (suburbs within 25 miles of a city twice their size are skipped): US Census Bureau outlines in `public/lands.json`. Rebuild with `node tools/make-lands.mjs`. State reservations and Honolulu aren't in it.
- **Where am I?** (`lib/here.js`, `/api/where`) asks the Census Bureau, the BLM and the US Forest Service about one point.
- **Land cessions** come from Charles Royce's government maps of 1784 to 1894. They have gaps (St. Louis has no record) and leave out many peoples. Native Land Digital covers homelands better, but needs a free key and restricts storing its data, so for now the app only links to it.
- **Public land on the map** is the BLM's own tile set. It goes no closer than about zoom 13.

## Stories

`public/stories.json` holds short pieces written to be heard, each with a position, its sources and the month it was checked. `public/stories.js` decides when to tell one. The first set covers I-84 from Glenns Ferry to Portland. Each is a rewrite from its sources in new words, except one poem from 1901, which is in the public domain. Review them about once a year, modern topics first.

### Roadside historical markers

Idaho publishes a map layer of its highway history signs, with titles, positions, status and the full wording: `HistoricalMarkerSigns_ViewLayer` on ArcGIS, 317 records, 280 marked active (checked 2026-12). It states no license, so ask the Idaho Transportation Department before copying the wording. OpenStreetMap has some markers with an `inscription` tag, but coverage is thin and many are plaques. No national open set has been found yet. The plan is to use markers as a list of places and subjects, and write a story for each.

Packs from local storytellers: see `story-packs.md`.

### Signed viewpoints and markers (started)

Of 166 viewpoints found along the St. Louis to Portland trip, one scored high enough for an alert, because most have no name in OpenStreetMap. A road sign is good evidence that a place is worth a stop.

- **Oregon** publishes its highway sign inventory with the wording, position, milepost and side of the road: layer 116 (`Signs`) of `gis.odot.state.or.us/arcgis1006/rest/services/transgis/catalog/MapServer`. About 1,550 signs mention a viewpoint, history, scenery or an overlook (checked 2026-12). `RDWY_ID` 2 looks like the decreasing-milepost side, which is westbound on I-84. Three places from it are in `picks.json` by hand.
- **On the map (done):** every viewpoint along the route shows as a blue sign. One you can pull straight into (within 200 m, on the right) is announced up to 4 miles ahead, in daylight, without the detour lookup or the score cutoff other places need. About four or five on the whole St. Louis to Portland trip.
- **Next:** read these signs with a script, group each run ("1 mile", "next right", arrow) into one place, and lift the score of any viewpoint that has a sign. Skip byway shields and business signs.
- **Utah:** `MonumentsAndMarkers` on ArcGIS, statewide, with name, theme and position. **Colorado:** `Scenic_Overlooks` on `maps.codot.gov`. **Wyoming:** the state parks office has a database of over 1,000 markers, download not found. **Idaho:** see above. **Montana:** a marker layer exists but refused a plain request. Check each license before use.
- **National:** no open set of roadside markers found. The Historical Marker Database is broad, so ask them about reuse. The National Park Service has a National Register download and Oregon Trail auto tour guides. Other states may publish sign inventories like Oregon's.

### Later: spoken citations

Sources are listed with each story in the app and aren't read aloud. Worth exploring: how to credit them by ear without breaking the mood. Ideas: one short line at the end ("That's from the Idaho State Historical Society"), only inside "Tell me more", or a "Where's that from?" button. Say the publisher and leave out the link. Stories resting on a single source, such as `boise-name`, should get a second one first.

## Calmer on hard stretches (planned, after the trip)

No road is marked by hand: a hard-coded list is brittle and covers only the places someone thought of. Today a story waits when a turn is less than 45 seconds away or something was just announced, and a story that's interrupted picks up at the start of the sentence it was on.

Later: work out hard stretches automatically, for any road.

- The road: steep grades (elevation data) and sharp curves (the route's shape).
- Conditions: ice and snow reports, strong gusts, heavy rain, road work with lane shifts.
- The driving: a sudden drop well below the speed limit.

When enough of these add up, whatever the app starts by itself waits: stories, places, animations and the jingle. They play afterward if they still make sense, and missed stories stay in the list. Directions and safety warnings always come through, anything tapped still works, and nothing locks. One setting turns it off.

Tune it by replaying the recorded St. Louis to Portland drive and asking whether it went quiet in the right places. Too sensitive would silence half of Wyoming.
