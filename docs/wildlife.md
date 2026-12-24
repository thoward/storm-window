# Wildlife alerts (built December 24, 2026)

**Idea:** warn about deer, elk and pronghorn only where they are often hit, and only at the hours and in the season when that happens.

## Where: recorded collisions and carcasses

| State | Source | Records | Notes |
|---|---|---|---|
| Oregon | ODOT `transgis/catalog/MapServer/193` | 104,528 | 2009 to 2025, added to about once a year. Paging is broken, so fetch it a year at a time. |
| Idaho | Fish and Game `Roadkill_Observations` (layer 1) | 70,874 | Species, date, location; about 2,200 new a year, newest November 2026. Goes back to the 1970s, and some dates are wrong. |
| Montana | MDT `Animal_Carcass` | 62,422 | Updated daily; about 90 new a week. |
| Wyoming | WYDOT `Roadkill_Reports` | 6,813 | From 511 reports; nothing since July 2025. |

Missouri, Illinois and Tennessee also have public layers. USGS and Utah publish migration corridors. No license is stated on the Oregon, Idaho, Wyoming or Montana layers: check before sharing the app.

OpenStreetMap has about 23,000 animal crossing tags worldwide, but none in a box around I-84 from Snowville to Boardman. No source found for cattle or open range.

## When

The records carry dates but rarely a usable time. Time of day comes from research: a study of about 1 million collisions in 23 states found them 14 times more frequent two hours after sunset than two hours before (Cunningham et al. 2022, Current Biology). Month comes from each state's own records: on I-84, Oregon peaks in June and November, Idaho in December and January.

## How it works

1. `tools/make-wildlife.mjs` boils the last ten years down to small map squares in `public/wildlife.json`, which ships with the app and works offline.
2. The server checks each state's record count once a month and downloads again only what changed, into `data/wildlife.json`.
3. `public/wildlife.js` matches squares to the route. A stretch counts when its pace for this time of year reaches the state's own busiest tenth.
4. One spoken call per stretch, from sunset to 3 hours after and in the 1.5 hours before sunrise. The Ahead list shows them at the time you'd arrive.
5. Leaving times, stop lengths and the two-week comparison add this risk to the weather's.

Not yet: comparing routes by wildlife, the multi-day planner, cattle and open range, more states.

Limits: counts depend on who reports, busy roads collect more, and a quiet stretch isn't proof of safety.
