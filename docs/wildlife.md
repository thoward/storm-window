# Wildlife alerts (researched December 24, 2026; not built)

**Idea:** warn about deer, elk and pronghorn only where they are often hit, and only at the hours and in the season when that happens.

## Where: recorded collisions and carcasses

| State | Source | Records | Notes |
|---|---|---|---|
| Oregon | ODOT `WildlifeCollisions_Statewide_2015_2019` (ArcGIS) | 32,796 | Point, date, animal. Also a density line layer. A 2019-2023 map exists as a PDF. |
| Idaho | Fish and Game `Roadkill_Observations` (layer 1) | 70,874 | Species, date, location; still updated. Goes back to the 1970s, and some dates are wrong. |
| Montana | MDT `Animal_Carcass` | 62,422 | Date, animal, location. |
| Wyoming | WYDOT `Roadkill_Reports` | 6,813 | From 511 reports. |

Missouri, Illinois and Tennessee also have public layers. USGS and Utah publish migration corridors. No license is stated on the Oregon, Idaho, Wyoming or Montana layers: check before sharing the app.

OpenStreetMap has about 23,000 animal crossing tags worldwide, but none in a box around I-84 from Snowville to Boardman. No source found for cattle or open range.

## When

The records carry dates but rarely a usable time. Time of day comes from research: a study of about 1 million collisions in 23 states found them 14 times more frequent two hours after sunset than two hours before (Cunningham et al. 2022, Current Biology). Month comes from each state's own records: on I-84, Oregon peaks in June and November, Idaho in December and January.

## Plan

1. Build a small file of hot stretches per state (like `borders.json`), so it works offline.
2. Score each stretch by collisions per mile in that season; alert only on the worst ones.
3. Speak only from about sunset to 3 hours after, and from 1.5 hours before sunrise to sunrise. Use the time you will arrive there.
4. One call per stretch, naming the animal and how long it lasts. Off in Setup.

Limits: counts depend on who reports, busy roads collect more, and a quiet stretch isn't proof of safety.
