# Wildlife alerts (built December 24, 2026)

**Idea:** warn about deer, elk and pronghorn only where they are often hit, and only at the hours and in the season when that happens.

## Where: recorded collisions and carcasses

| State | Source | Records | Notes |
|---|---|---|---|
| Oregon | ODOT `transgis/catalog/MapServer/193` | 104,528 | 2009 to 2025, added to about once a year. Paging is broken, so fetch it a year at a time. |
| Idaho | Fish and Game `Roadkill_Observations` (layer 1) | 70,874 | Species, date, location; about 2,200 new a year, newest November 2026. Goes back to the 1970s, and some dates are wrong. |
| Montana | MDT `Animal_Carcass` | 62,422 | Updated daily; about 90 new a week. |
| Wyoming | WYDOT `Roadkill_Reports` | 6,813 | From 511 reports; nothing since July 2025. |
| Missouri | `Hotspot_Base_Data` layer 2, from MoDOT's wildlife study | 33,306 | Police crash reports with exact times, 2014 to 2023; not expected to update. |
| Iowa | Iowa DOT `Crash_Data`, cause 1 (animal) | 92,113 | Police crash reports with exact times, updated through this week. The species isn't given; shown as deer. |
| Nebraska | none found | | Only county totals in PDFs, 2008 to 2020. Their safety office may share records: ndot.hso@nebraska.gov |

Missouri, Illinois and Tennessee also have public layers. USGS and Utah publish migration corridors. No license is stated on the Oregon, Idaho, Wyoming or Montana layers: check before sharing the app.

OpenStreetMap has about 23,000 animal crossing tags worldwide, but none in a box around I-84 from Snowville to Boardman. No source found for cattle or open range.

## When

Missouri and Iowa record exact times, so we measured 57,289 crashes against sunset and sunrise, divided by a typical share of traffic for each hour (an assumption, not a count). Compared with daytime, per car:

| Time | Missouri | Iowa |
|---|---|---|
| Hour before sunset | 2x | 2x |
| First hour after sunset | 14x | 18x |
| Second and third hours | 10 to 12x | 11 to 16x |
| Middle of the night | 15x | 11x |
| 1.5 hours before sunrise | 12x | 14x |
| Hour after sunrise | 4x | 4x |

So the whole night counts, not only dusk and dawn. This agrees with a national study of about 1 million collisions: 14 times more two hours after sunset than two hours before (Cunningham et al. 2022, Current Biology). Month comes from each state's own records.

## How it works

1. `tools/make-wildlife.mjs` boils the last ten years down to small map squares in `public/wildlife.json`, which ships with the app and works offline.
2. The server checks each state's record count once a month and downloads again only what changed, into `data/wildlife.json`.
3. `public/wildlife.js` matches squares to the route. A stretch counts when its pace for this time of year reaches the state's own busiest tenth.
4. One spoken call per stretch, between sunset and sunrise. The Ahead list shows them at the time you'd arrive.
5. Leaving times, stop lengths and the two-week comparison add this risk to the weather's.

Not yet: comparing routes by wildlife, the multi-day planner, cattle and open range, more states.

Limits: counts depend on who reports, busy roads collect more, and a quiet stretch isn't proof of safety.
