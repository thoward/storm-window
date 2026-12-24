# Favorite places

Started Dec 24, 2026, from how Troy travels.

**Built:** rate any stop or save a pin (works without a signal), good-for and bad-for tags, notes, business details from OpenStreetMap, a Favorites filter in Stops, liked and multi-use places first, disliked ones left out of suggestions, a heads-up when one is ahead, and a warning when you park at a place marked bad for something.

**Not built:** preferring favorites in automatic suggestions, hotel and campground search with pet policy, Google import, friends' picks, seasons and favorite roads, avoiding a whole town or area.

## What it's for
Places you've been and liked, or that a friend recommended, should be part of planning. Today they sit on a Google map, where they're easy to drive past without noticing.

## How it should work
1. **Save a place.** A star on every stop, food place, sight and search result, plus "Save where I am." Each favorite has a kind (food, gas, sleep, sight, other), a short note, and optional months ("summer only").
2. **Rank them first.** In Stops, a Favorites tab lists the ones along the route in driving order, with the detour and whether they're open when you'd arrive. In the other lists they come first, with a star.
3. **Fit them in only when it makes sense.** When the app needs a gas, meal or sleep stop, a favorite wins if the tank reaches it, it's open on arrival (holiday hours included, or marked "hours not confirmed"), and the detour is under a limit you choose. A favorite is offered, never added silently.
4. **Tell you when one is coming.** For a favorite that isn't in the plan: "Turtle Rock is 12 miles ahead. You liked it. Open until 2." Once per trip, early enough to take the exit, and only if it's open. Can be turned off per place.
5. **Friends' picks.** A friend's recommendation goes in the same list, marked with who suggested it. Accepting it makes it a favorite.
6. **Places to avoid.** The opposite mark, for a place or a whole town. Suggestions skip it unless fuel leaves no other choice, and then say so.
7. **Favorite roads.** Logan Canyon and Bear Lake in summer is a route and not a stop: a saved via point with months, offered as "longer by 40 minutes, but you like it."

## Importing from Google Maps
Google Takeout, "Saved" only: one CSV per list (title, note, URL), and starred places as GeoJSON. The CSVs seem to have no coordinates, so each name has to be looked up and confirmed by the user before it's kept. No tidying needed first: import by list, pick a kind for each list, skip what doesn't match. Not yet tried with a real export.

## Data
`data/places.json`, in the sync format from hosting.md: `{ id, name, kind, lon, lat, osm, note, months, mark: 'like' | 'avoid', from, added, visited: [] }`. Personal, so git-ignored and never on friends' pages.

## Kinds of places
Tags, not lists: one place can be good for some things and bad for others (gas yes, dog no). Tags: food, gas, car camping (free-form pins, often no signal), overnight parking (truck stops, rest areas, Walmart, Planet Fitness: tolerated more than allowed), hotel or campground (paid), dog run or walk (off leash, away from people), something to do.
- Best is one stop that covers several needs at once. Rank by how many it covers.
- Hotels matter on trips with other people. Search and basic facts only, no booking. Pet policy and pet fees are the fact that decides it; OpenStreetMap rarely has them, so show "not listed" and the phone number.
- Goatheads (burrs) around Rupert and Burley, and southern Idaho in general, hurt the dog's paws and can't be seen from the car. A regional warning for dog stops would help.

## Order of work
1. Save, list and rank (1, 2). 2. Alert (4). 3. Fit into suggestions, and avoid (3, 6). 4. Google import. 5. Friends' picks, favorite roads (5, 7).

## First entries
| Place | Where | Why |
|---|---|---|
| Turtle Rock | Laramie, WY | good food, good vibe |
| Pilot | Evanston, WY | friendly crew, clean, Cinnabon |
| Travelers Oasis / Garden of Eden | Eden, ID, I-84 Exit 182 | gas |
| Boise Stage Stop | I-84 Exit 71 | last stop before Baker City |
| Veg Out (name to confirm) | Hermiston, OR | handmade salads and wraps |
| Robert Henri Museum (to confirm) | Cozad, NE | stop if open |
| Bear Lake by Logan Canyon | UT | summer, dog swims |
| Emigrant Springs / Deadman Pass (to confirm) | Blue Mountains, OR, I-84 Exits 234 and 228 | short dog walk |
| A cafe in Logan (name needed) | Logan, UT | |

Avoid: Rupert and nearby, most of Boise, the town at the Idaho/Oregon border (name needed).
