# Story packs (idea, for after the trip)

Stories come from packs. The app includes a default one, and people add others by interest or place. When you're near something a pack covers, its story plays. Raised by the project's owner on 2026-12-24.

## Examples

- **Tribal histories**, told by tribal members about their own lands, across the whole country. Goes naturally with reservation welcomes.
- **Farm country**: grain elevators, co-ops, irrigation, written by local co-ops or historical societies.
- **Route 66**: roadside attractions and the history of the road, in driving order.
- **A town's own pack** from its chamber of commerce, library or museum.

## Direction

- **A public commons first.** The leaning is open local documentation that the app brings to the surface, more than a store. Paid packs could come later for creators who want them.
- **Text first.** One narrator and one volume keep the sound even across authors. Recordings are optional, and the text stays as the fallback and transcript. Oral history is the strongest case for a recording, because the voice is part of it.
- **Credit by ear.** Each story says who's telling it. Same problem as spoken citations in `coverage.md`.

## What a pack is

Today's `public/stories.json` is almost one: each story has an id, position, lead distance, title, text, sources and the month it was checked. A pack would add:

- id, name, description, version, language, the area it covers
- who made it, how they're connected to the place, and a contact
- license and allowed uses, per pack and per story
- optional recording per story, with length and loudness
- optional season or time of day when a story may be told

A pack is a file at a web address, so anyone can host one. The app keeps a list of known packs. Only stories near the route are downloaded, before the drive, so they work without signal.

## What the app needs

1. Load several packs, each with its own switch, and prefix story ids with the pack's.
2. Choose between packs when two have a story for the same stretch. Take turns, prefer favorites, skip near-duplicates, and cap stories per hour.
3. Treat pack contents as untrusted: plain text only, size limits, no code or markup.
4. A way to write a story: drop a pin, type, and hear it read in the app's voice at driving speed.
5. Review before a pack is listed, a way to report a story, and quick removal.
6. Label sponsored stories. A chamber of commerce has a reason to promote, which is fine when it's stated.

## Tribal and oral histories

Start by asking, before building. Tribes decide what is shared, by whom and how. Some stories are told only by certain people, or only in certain seasons, and some places shouldn't be pointed out at all.

- Work with a tribe's cultural or historic preservation office, and with the storytellers.
- The tribe or teller keeps ownership, and can change or withdraw a story at any time. Withdrawal has to reach phones that already downloaded it.
- No rewriting or summarizing by AI, and no synthetic voice, unless they agree.
- Look at the CARE Principles for Indigenous Data Governance and the Local Contexts labels before choosing license terms.
- Agree on payment, or another benefit they want, from the beginning.

## Open questions

- Who reviews packs, and how are disagreements about history handled?
- Does hosting live with the creators, with the app, or both?
- What would make a small historical society bother? Likely an easy writing tool and a count of how many travelers heard it, collected without tracking anyone.

## A small first step

Turn the current stories into the first pack, and add the switch that turns packs on and off. Then make one themed pack to test choosing between two. Route 66 or grain elevators would work, since both can start from public sources.

Related: each story you drive over could go on a shelf in the Passport, grouped by pack. Packs can also come as part of a published road trip: see `road-trips.md`.
