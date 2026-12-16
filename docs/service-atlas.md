# Service Atlas

The Service Atlas is a redesign of the site around a 3D model of the islands.
A reference prototype and 20 design frames set its look and its interactions.
The work is split into phases P0 to P10. This file records what is built and
how to check it. The plan, the design review matrix and the review notes are
in the project's private handoff.

**State on December 16, 2026:** P0 and P1 are built on the working branch.
They are not pushed, merged or deployed. They wait for an independent review.

## P1: the 3D view of the Replay page

The Replay page gains a 3D view that opens over the page when a reader asks
for it. It shows two things:

- **The fleet** of any day the replay holds, on a model of Whidbey and Camano
  Islands.
- **A trip story:** Route 1, trip 1155179, December 14, 2026 (bus 127, the 8:35
  AM from Clinton). Six chapters follow the trip stop by stop. "Trip evidence"
  shows the published record behind every figure.

The page under it does not change. "2D view" returns to it at the same day and
time.

### How it opens

| Way in | Address |
|---|---|
| The "3D view" button on the Replay page | `replay.html?view=3d&t=<seconds>#<day>` |
| The story link on the Replay page | `replay.html?story=2026-12-14-1155179` |
| Any address with `?view=3d` or `?story=<id>` | the same |

The view keeps its state in the address: `t` (seconds after midnight, Pacific),
`bus`, `cam` (`follow`, `ride`, `overview`, `columns`), and `evidence` with
`etrip` while the evidence table is open. The part after `#` stays the replay
day, as before. A change of view (story, fleet, evidence) is one step of the
browser's Back button. A change of time replaces the address and makes no
step.

One line of `site/replay.qmd` switches the view off: `window.OITD_ATLAS =
false`. The page is then the page of before, and the two addresses above are
ignored.

### Data rules

- **One clock.** `site/replay-clock.js` holds the rule for where a bus is
  drawn. The 2D map and the 3D view both read it. A bus is at its last GPS
  report. Between two reports at most 120 seconds apart in the same trip, it
  moves on a straight line. After a longer gap it stays put, and after 300
  seconds it is not drawn.
- **In a trip story** the story's bus moves along its route shape between the
  same reports. It never passes its next report, and it stands still across a
  gap. The view's "About this map" text says so.
- **Results are the published ones.** Each stop record of the story carries the
  result that `pipeline.events.ontime.classify` gives it. The view never
  derives a result from rounded minutes.
- **A stop is placed by its stop id.** The story chart puts every trip's point
  at that stop's distance along the story trip. Three nearby trips run another
  branch of Route 1; their branch stop has its own mark between its two
  neighbors. A stop with no estimate keeps its scheduled point, and no
  estimated line starts there.
- **A day is never shown under another day's date.** When the replay no longer
  holds the story's day, the story still opens (it reads only its own file),
  the fleet of that day is said to be unavailable, and the newest day is
  offered under its own date.

### The story file

`site/atlas/stories/2026-12-14-1155179.json` is built by
`scripts/atlas_story.py` (`atlas-story/0.1.0`) from two published Release
files of that day (stop events and bus positions; their SHA-256 are in the
file) and the route map on the `data` branch. It is not a pipeline stage, and
it changes no published figure.

The file holds the story trip's stop records, the stop records of the six
Route 1 trips that start within 95 minutes of it on the same path, the route
shape, and the GPS reports of every bus of the day while the story runs (20
buses; 115 KB, 32 KB as sent). The other buses are drawn pale around the
story's bus, by the same clock rule.

```bash
# <data> is a copy of the data branch; <releases>/<tag>/<file> holds the two Release files
python scripts/atlas_story.py <data> --releases <releases>            # write the file
python scripts/atlas_story.py <data> --releases <releases> --check    # compare with the committed file
OITD_STORY_DATA=<data> OITD_STORY_RELEASES=<releases> pytest -q tests/test_atlas_story.py
```

The build stops when a chapter's sentence is no longer true in the data (for
example, when the stop it calls "the first late stop" is not the first late
one).

### Files

| Path | What |
|---|---|
| `site/replay-clock.js` | The clock: `locate`, `decodeDay`, `sampleBus`, `lastTimed` |
| `site/replay.qmd` | The entry block, the switch, and the cell that opens the view |
| `site/atlas/atlas.js` | The view: frame, panel, dock, address, evidence, fleet and story |
| `site/atlas/scene.js` | The 3D scene (three.js): terrain, water, roads, routes, buses, columns |
| `site/atlas/timeline.js` | The story chart and the fleet chart (SVG) |
| `site/atlas/labels.js` | Tags over the map, kept clear of the panel and the controls |
| `site/atlas/project.js` | The scene's map projection |
| `site/atlas/atlas.css` | The view's styles, all under `.atlas-root`, light and dark |
| `site/atlas/stories/` | The story file and its index |
| `site/vendor/three-0.187.0/` | The parts of three.js the scene uses (`node tests/site/make-three.mjs`) |
| `site/vendor/atlas-geo-1/` | Terrain picture, height field, roads, trees, buildings (`node tests/site/make-atlas-geo.mjs <reference source folder>`; sources in `CREDITS.txt`) |
| `site/vendor/dm-sans-5.3.1/`, `ibm-plex-mono-5.3.2/`, `instrument-serif-5.3.1/` | The three typefaces (copied by `make-three.mjs`) |
| `scripts/atlas_story.py`, `tests/test_atlas_story.py` | The story builder and its tests |
| `tests/site/atlas-unit.spec.mjs` | The clock, the story chart's model and the projection, with no browser |
| `tests/site/atlas.spec.mjs` | The view in a browser, on all four test projects |

Every vendored file is pinned by SHA-256 in `scripts/check_site.py`.

### Checks

```bash
scripts/test_site.sh                                  # render from the kept test data, then every browser test
cd tests/site && npx playwright test atlas.spec.mjs atlas-unit.spec.mjs
pytest -q tests/test_atlas_story.py tests/test_site_tokens.py
node <handoff>/checks/clock.mjs tests/site/atlas-clock-adapter.mjs   # the handoff's ten clock cases on the site's own clock
```

The test browser draws WebGL in software. Its timings say nothing about a
graphics card or a phone.

Regression cases of the handoff's independent review, and the tests that hold
them:

| Case | Tests |
|---|---|
| The missing Clinton departure (trip 1155124, 8:05, untimed) | `atlas-unit.spec.mjs` "case 1" (two tests); `atlas.spec.mjs` "the chart keeps every stop where it is"; `test_atlas_story.py` `test_the_missing_clinton_departure_stays_a_scheduled_point`, `test_nearby_trips_keep_their_own_stops` |
| The archive rolls forward | `atlas.spec.mjs` "after its day has left the replay" and "while its day is still in the replay" |
| A real evidence path | `atlas.spec.mjs` "trip evidence opens at each named place", "trip evidence: the nearby trips, Back, and an address that opens it", "from the Replay page on a phone or a desk" |
| Test 3D explicitly | `behavior.spec.mjs` "replay loads at most 450 KB of JavaScript" (unchanged); `atlas.spec.mjs` "nothing of it loads until a reader asks", "the first opening: what it loads, by kind", "on and off four times", "a lost graphics context", "a browser without WebGL" |

### What the first opening loads

Measured by the test "the first opening: what it loads, by kind" (text as a
server sends it with gzip; pictures and typefaces as they are):

| Kind | Size | Limit in the test |
|---|---:|---:|
| JavaScript (the view 35 KB, three.js 135 KB) | 170 KB | 200 KB |
| Styles | 7 KB | 12 KB |
| Terrain (picture 1,699 KB, height field 880 KB, roads and scenery 471 KB) | 3,051 KB | 3,200 KB |
| Typefaces (five files) | 70 KB | 150 KB |
| Data (one replay day, kept test data) | 170 KB | 400 KB |
| **All** | **3,467 KB** | |

Before the view is opened, the Replay page loads none of this. The replay day
is asked for a second time when the fleet opens; a browser's cache answers it
on the published site.

The Replay page itself loads 448 KB of JavaScript against its limit of 450 KB.
Of that, `replay-clock.js` is 2 KB as sent; the code it replaced was inline in
the page and did not count. The Routes page is at 446 KB. The next addition to
either page needs room made first.

### Changed from the reference design, on purpose

- The published position rule (120 seconds in the same trip, held 300 seconds)
  in place of the prototype's rule (60 seconds, no trip check).
- Results from the published records, not from rounded minutes.
- The replay clock follows real time: "60×" is 60 seconds of the day each
  second at any frame rate. The prototype's clock slows when a frame takes
  more than 0.09 seconds.
- Six measured chapters and the three named places of the design frames
  (Clinton, Coupeville, Oak Harbor), with pale nearby trips on the chart.
- During a story the other buses are pale and have no tag, so the story's bus
  stands out. The prototype draws them at full strength.
- The site's words for a result and for the source of a time.
- "Route 1 / Dec 14, 2026" where the prototype says "Northbound": the feed
  sends no direction, and the date is what the reader must not lose.
- Light and dark themes; no text under 13 px; a focus ring in two tones; 44 px
  controls on a phone; a shape and a word with every status; a visible time
  slider with keys; keys that work only inside the view; zoom allowed.
- With reduced motion: still water, no camera easing, and "Ride along" does
  not start the clock on its own.
- On a phone: "Frame the whole route" and "Full screen" leave the tool column
  (the camera buttons do the first; a phone browser has no second), and on a
  short screen the folded panel is one line.
- Tags over the map are at least 24 px, not 44 px, on a phone. Each does what
  a full-size control also does (Follow bus, the bus list, the stop list).

### Not in P1, by plan

- Search ("Find") in the header and the site-wide look: phase P3. In P1 the
  view's header links to the existing pages.
- A flat relief map, and a trip story for a browser without WebGL: phase P2.
  Without WebGL 2 the 2D replay stays and says why.
- Links from any stop record to its bus in the replay: phase P2. P1 has the
  evidence table for the frozen trip and its six nearby trips.
- Stop lists for fleet trips: phase P2 (the replay view carries no stop ids).

### Not verified

- Speed on a graphics card and on a physical phone. Every run so far used
  software WebGL in a headless browser.
- Safari and Firefox. The test browser is Chromium.
- The CI time limit for the site tests (raised from 15 to 25 minutes) has not
  run on GitHub, because the branch is not pushed.
