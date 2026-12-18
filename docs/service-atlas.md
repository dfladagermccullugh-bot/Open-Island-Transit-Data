# Service Atlas

The Service Atlas is a redesign of the site around a 3D model of the islands.
A reference prototype and 20 design frames set its look and its interactions.
The work is split into phases P0 to P10. This file records what is built and
how to check it. The plan, the design review matrix and the review notes are
in the project's private handoff.

**State on December 18, 2026:** P0 is accepted. P1 (the 3D view) was approved
at commit `11b90ad` after three independent reviews. P2 is under way: its
commits A to D are built on the working branch (budget room, the flat relief
pictures, the flat map with the whole trip story, the story on a phone) and
wait for an independent review. Commits E and F of P2 (a stop-record file
beside each replay day, and links from a stop record to its bus) are not
started: their data contract is a proposal in the handoff, and the views
schema is unchanged (`views/0.2.2`). Nothing is pushed, merged or deployed.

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

The rules for the address and the browser's history:

- **The view changes first, then the address.** Nothing writes the address
  as a side effect of something else. Back and Forward only read the address:
  showing what an entry asks for never rewrites that entry with what was on
  screen before.
- **"Show on the map" in the trip evidence is one step.** The evidence closes,
  the story goes to that stop, and the address gets one new step. Back from
  there returns to the evidence, and Back again to the story where it was.
  An evidence view opened by its address takes the same path.
- **Close, Escape and Back leave the evidence the same way:** the story at the
  same moment. Close and Escape take one step back when opening the evidence
  made one. That step is the only place where the view asks the browser to
  move. Until the browser has moved, the view writes nothing to the address,
  and whatever the reader does meanwhile is kept and written afterwards.
- **An opening can be given up.** While the view loads, its loading screen
  has a Cancel button (also the Escape key), and Back does the same. From the
  first download on, a given-up opening takes away everything it made, gives
  the graphics context back, and writes nothing to the address or the page.
  A file that arrives later is dropped. Forward opens the view again.
- **A step that is left keeps its latest moment.** Leaving the view, changing
  between story and fleet, and opening the evidence each write the current
  second to the entry being left first, so Back returns to where the reader
  was, also when Play was running.

A day named after `#` is taken as asked. When the replay does not have that
day, the view shows no buses under that day's name and says why. The address
keeps the day, the time and the bus that were asked for, so a reload, Back,
Forward and a shared link all show the same thing. Another day comes only
when the reader asks for it. An address with no day gets the page's own day.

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
- **One whole second, rounded down, in every place.** A stop's result can
  turn on one second (bus 127 is on time at 9:39:44 and late at 9:39:45).
  Play moves the 3D clock in fractions of a second, so that buses move
  smoothly. Everything read off the clock is read at its whole second,
  rounded down (`wholeSecond` in `site/replay-clock.js`): a stop's result,
  the chapter, the slider's value and its words for a screen reader, the
  address, and the time handed to the 2D page. At 9:39:44.96 every place says
  9:39:44 and on time. A time in an address with a fraction is read down the
  same way. The 2D clock holds any whole second; a drag, an arrow key and
  Play move it in steps of 20 seconds, and Page Up and Page Down move 5
  minutes. "Next stop" and "Previous stop" go by the whole second too: from
  one second before a stop, the next stop is that stop.
- **One clock at a time.** Play on the 2D page stops when the 3D view is
  asked for, and the view starts from the second the page then shows. The
  2D clock does not move under the view. When the view goes, the page takes
  the view's day and second through the page's `handoff` object
  (`site/replay.qmd`). The time is bound to its day: a clock that is on the
  page is moved there, and a clock whose day file is still on its way is made
  at that second, however late the file arrives. A day or a time that the
  reader picks meanwhile comes first.
- **One read of a day's file.** The 2D page and the 3D view share each day's
  file (`dayFile` in `site/replay-clock.js`; the last three days are kept, and
  a failed read is asked for again). Opening the view on the page's day, and
  a change of day in the view, each read the file once.
- **"The same day and time" is said only when it is true.** When the view
  closes or fails (no WebGL 2, a lost graphics context, a download that does
  not arrive), the line under the button names the day and time the view had
  and the day and time the page shows, with their years. It says they are
  the same only after the page is in fact at that day and second. The
  sentence about where the replay stands "now" is true when it is written.
  The page takes it away when the reader presses Play, moves the clock or
  picks another day; the rest of the line stays.
- **Only the latest request is shown.** A change of story or day takes a
  ticket. Its file is read into a value of its own and is shown only if no
  later change, and no closing, came in between. A late answer, or a late
  failure, changes nothing.
- **A failed download is asked for again.** The stylesheet, the view's code,
  the drawing library and the terrain are each requested again on the next
  try, with no page reload. A failure puts the address and the focus back.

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
| `site/replay-clock.js` | The clock: `locate`, `decodeDay`, `sampleBus`, `lastTimed`, `wholeSecond`, and `dayFile` (one read of a day's file for both views) |
| `site/replay.qmd` | The entry block, the switch, the short starter of the view (in the page's plain script: a cell's code is written into the page three times), and `handoff`, the clock's hand-over |
| `site/atlas/host.js` | The page's side of the view, loaded with it: one session for each opening (with a signal that gives it up), the hand-back of the day and whole second, and what the line under the button says afterwards (`report`) |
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
| `tests/site/atlas-unit.spec.mjs` | The clock, the whole second, the shared day file, the line under the button, the story chart's model and the projection, with no browser |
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

Findings of the independent review of P1 (handoff section 09), and the tests
in `atlas.spec.mjs` that hold each one:

| Finding | Tests |
|---|---|
| R1. Switching views reversed the result (the time was rounded to 20 seconds) | "R1: the exact second goes from 3D to 2D and back": one second before Arnold Road (34784), at Arnold Road (34785), at Coupeville (33769), at the arrival at Harbor Station (35627); and "the 2D clock holds any second" |
| R2. A lost context could name the wrong day as "the same moment" | "R2: when the view fails, the page says which day and time it shows" (lost context, no WebGL twice, the view's code not arriving); "a lost graphics context" |
| R3. An expired link could follow another day's bus | "R3: an address with a day that has left the replay keeps that day" (four tests: reload, Back, Forward, a second tab, the explicit step to another day, the 2D page's own notice) |
| R4. A slow request undid a later choice | "R4: only the latest request is shown" (a late answer, a late failure, a change to the story, a closed view, a failed latest request with Try again). The tests wait on `atlas.idle()`, not on a fixed time |
| R5. A retry never asked for the stylesheet again | "R5: after a failed download, the next try asks the server again" (the stylesheet, the view's code, the drawing library, the roads and scenery file, the terrain picture) |
| "Estimated from GPS" beside the time | "the estimate is named beside the time" |

Findings of the second independent review (handoff section 10), and the
tests in `atlas.spec.mjs` that hold each one. The review's seven probes are
kept as project tests (N2 and N7 were its controls). Every test waits for a
named signal (a request that was seen, the view gone, `state().stepping`
false, the page's clock at a value), never for a fixed time:

| Finding | Tests |
|---|---|
| N1. Back during the opening was undone when the file arrived | "N1: an opening that is given up leaves nothing behind": Back, then Forward, while each of seven files is held (the page's side, the view's code, the stylesheet, the drawing library, the roads and scenery, the terrain picture, the trip story); Back then Forward before the file arrives; the button again while the first file is still held; the Cancel button and Escape on the loading screen, with an accessibility scan of that screen |
| N3. A late 2D request put the clock back to 8:00 | "N3: the page takes the view's second only for the day it is about": one read of the day's file for both views; the view closed before the page has drawn the day (the page's frames held by the test); a day the reader picks meanwhile; the review's own case |
| N4. The 2D clock kept running under the view | "N4: one clock": Play then the 3D view; Play, the story, then a lost graphics context, with the line checked before and after the reader presses Play, moves the clock or picks another day; Play, the button, then Back while it loads |
| N5. "Show on the map" could leave two answers | "N5: one navigation at a time in the trip evidence": the clock, chapter, result, address and a reload agree; Back and Forward through the evidence; the same from an evidence address; Close, Escape and Back end in the same place; a choice made, and the 2D button pressed, while Close's step back is on its way; Forward and Back in one turn; an address for a stop the trip does not have; Back and Forward do not rewrite an entry; leaving while Play runs |
| N6. A fraction of a second flipped the result | "N6: one whole second, rounded down, in every place": one controlled frame to 9:39:44.96 (the view, the address, the evidence, the 2D page, Back and a reload), one frame past 9:39:45, the same in the fleet, an address with a fraction, the stop buttons and arrow keys one second on either side of a stop; `atlas-unit.spec.mjs` "one whole second" |
| The camera button measured 3.94 to 1 during a 160 ms fade | "a pressed control is readable in every frame": every frame for half a second after each press, with the pointer on the button, then the contrast scan right after a press and when settled |

### What the first opening loads

Measured by the test "the first opening: what it loads, by kind" (text as a
server sends it with gzip; pictures and typefaces as they are):

| Kind | Size | Limit in the test |
|---|---:|---:|
| JavaScript (the view 45 KB, three.js 135 KB) | 180 KB | 200 KB |
| Styles | 7 KB | 12 KB |
| Terrain (picture 1,699 KB, height field 880 KB, roads and scenery 471 KB) | 3,051 KB | 3,200 KB |
| Typefaces (five files) | 70 KB | 150 KB |
| Data (the day's file is the page's own: not read again) | 0 KB | 400 KB |
| The page's own icon (full Chrome only, see below) | 0 to 1 KB | 4 KB, 2 requests |
| **All** | **3,308 KB** | |

Before the view is opened, the Replay page loads none of this. The view
uses the day's file that the page has read, so the fleet opens without
another request for it (170 KB of the kept test data, which the view asked
for a second time before the second review). The trip story's own file (32
KB) is read when a story opens.

The full Chrome build asks for the page's icon (`favicon.svg`) again after an
address change made with the History API when the server does not let the
icon be kept. The test server sends `no-store`, so each change is a request
there; the headless shell that the tests use by default never asks for
icons. The view writes its address twice when it opens (the button's step,
then its own address), and the test counts icon requests as their own kind
(`PW_CHROMIUM=<full Chrome> npx playwright test atlas.spec.mjs -g "first
opening"` shows them). Anything else the opening asks for fails the test.

The Replay page itself loads 449 KB of JavaScript against its limit of 450 KB.
Of that, `replay-clock.js` is 2.2 KB as sent; the code it replaced was inline
in the page and did not count. The corrections after the second review added
0.3 KB to it (`wholeSecond` and `dayFile`). The Routes page is at 446 KB. The
next addition to either page needs room made first.

Code written into the page itself is not counted by that limit, so it is
counted here, as the built page (`replay.html`) is sent:

| Commit | `replay.html` as sent |
|---|---:|
| `main` (`63c9844`) | 33.8 KB |
| After the first review (`1f3bf56`) | 38.5 KB |
| After the second review | 37.2 KB |

Quarto writes the code of a page cell into the page three times (as text, as
highlighted text, and encoded), comments included. The starter of the 3D view
is therefore in the page's plain script, which is written once, and the
cells' comments are short. The page's own side of the 3D view
(`site/atlas/host.js`, 4 KB as sent) loads with the view, not with the page.
The earlier figure in this file ("1.6 KB more than before P1") was the size
of the page's source file, not of the built page, and understated the cost.

### Changed from the reference design, on purpose

- The published position rule (120 seconds in the same trip, held 300 seconds)
  in place of the prototype's rule (60 seconds, no trip check).
- Results from the published records, not from rounded minutes.
- The replay clock follows real time: at "60×" each frame adds 60 times the
  real time since the frame before it. One frame never adds more than 1
  second of real time, so a stall longer than that (a tab out of sight, a
  blocked browser) is not played back as a jump. The clock keeps its labeled
  rate down to one frame a second and runs slow below that. The prototype's
  cap is 0.09 seconds, so its clock slows below about 11 frames a second.
- A press on a camera, columns or scenery button changes its text and its
  fill at once. The prototype fades them through each other in 160 ms, and
  in the middle of that fade the text cannot be read (3.94 to 1). The focus
  ring still eases.
- The loading screen has a Cancel button. The prototype has none (it loads
  from one file).
- "Estimated from GPS" stands beside every estimated time, in the open panel
  and in the folded phone panel. The full sentence ("Times are estimates from
  GPS reports. The map shows when the delay changed, not why.") is on the map
  where there is room and opens under the label everywhere.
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
  short screen the folded panel is two short lines.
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
- The new tests have not run on GitHub, because the branch is not pushed. The
  site test jobs take 3.1 to 4.4 minutes there (three runs of December 16,
  2026, four workers). The 3D tests take about 3.5 minutes for each project
  here with two workers, so the 15-minute limit of the job is kept.
- The reviewer's environment (Windows, Chrome 158, Quarto 1.10.18).
- How long the browser takes over the view's own step back on a slow phone.
  The view allows 1.5 seconds before it writes its address without it; the
  tests cover a step that lands, not one that never does.

## P2, commits A to D: the flat relief map

P2 adds a second way to draw the same view. The 3D model stays. A trip story
now opens on a flat relief map that needs no WebGL and loads about a seventh
of what the model loads.

### The switches

| Switch (in `site/replay.qmd`) | Off means |
|---|---|
| `window.OITD_ATLAS` | No view at all: the page of before P1 |
| `window.OITD_ATLAS_FLAT` | The view of P1: a story opens in the 3D model, `view=flat` asks for nothing, and none of the flat map's pictures is fetched |
| `PHONE_STORY` (a constant in `site/atlas/atlas.js`, commit D) | On a phone the story on the flat map keeps the panel over the map |

`tests/site/atlas.spec.mjs` holds the approved tests of P1. They run with
`OITD_ATLAS_FLAT` off, unchanged, and fail if a file of the flat map is
asked for. That is the rehearsal of the rollback.

### A. Room in the page budget

- Replay draws no chart, so it loads no chart library: 459,181 to 351,396
  bytes of initial script (gzip).
- Each page with cells defines a plain `md`. Quarto's runtime draws a hidden
  note for every import with `md`, and the built-in one loads two libraries
  from another server. No page asks another server for a script now.
  `tests/test_site_md.py` fails if a cell ever writes real Markdown.
- Quarto's hover code for footnotes, citations and cross-references is off.
  `code-annotations: none` is not set: Quarto 1.11.9 then writes a resize
  handler that fails on every page.
- `tests/site/budget.json` records the initial script of each of the 15
  pages. A page that grows more than 4 KiB past its figure fails until the
  figure is changed on purpose (`UPDATE_BUDGET=1`). Replay must stay under
  360 KiB. The 450 KB cap stays.
- The two tooltip scripts that Quarto adds are still loaded (decision 5 is
  deferred).

### B. The flat pictures

`site/vendor/atlas-relief-1/` holds two smaller copies of the 3D view's own
shaded surface (`earth.jpg`, unchanged): 1,920 pixels wide for a desk (291
KB) and 1,280 for a phone (158 KB), WebP at quality 82. `relief.json` holds
the projection and the extent, copied from the 3D scene, so a place is the
same place in both. `scripts/atlas_relief.py` makes them; `--check` compares
(pictures by their pixels). All are pinned in `check_site.VENDORED`.

### C. The flat map and the story beside it

| Path | What |
|---|---|
| `site/atlas/relief.js` | The flat map: the picture, route lines, stops, buses, the two evidence layers; `spread` (targets for stops that are close together) and `scaleLength` |
| `site/atlas/atlas.js` | One view for both: `makeWorld`, `setKind` (the switch), `place` (where the clock, transport and chart sit), `drawRail` (the story beside the map), the stop targets, the legend and the scale |
| `site/atlas/scene.js` | Loaded only for the 3D model now (a dynamic import); `relief.js` only for the flat map |
| `site/atlas/timeline.js` | The taller chart of the rail, and `drawStoryStrip` (a phone's slider) |
| `tests/site/atlas-flat.spec.mjs` | The flat map, the story, the phone, and the 3D model beside them |

**Which way to draw.** An address that names one (`view=3d`, `view=flat`) is
taken as asked. A plain story address opens the flat map. A reader may ask,
in "About this map", that stories start in the 3D model on that device; the
choice stays on the device, and the address then names the way to draw. Back
and Forward take it from each address. The 3D model's button says that it
loads about 3.3 MB, shows that it is loading, and can be canceled; the flat
map stays in use meanwhile.

**Without WebGL 2.** A story opens on the flat map, also from an address
that names the 3D model, and a line says why. The 3D button stays, marked as
not available, and says why when pressed. For the fleet's 3D address the
street map is shown, as in P1. When the browser takes the 3D model's
graphics away, the view goes on with the flat map at the same second.

**The story's layout** follows the reference design's Replay frame: a rail
at the left (title, the clock to the second, the stop and what happened
there, the chapter, the stop and time chart, Next chapter and the three
places) and the map at the right. At 1440 by 960 the map is 840 pixels wide
from x = 600, one pixel for one unit of the projection's window, and each
stop is within 2 pixels of where the projection puts it.

**What the rail says** comes from the story file's records. The status has
its distance from the limit beside it ("11 seconds inside the 5-minute
limit", "2 min 45 sec past the 5-minute limit"). The story file holds whole
seconds, so a stop less than a second over a limit reads "just past": the
published result is never worked out again. The next timed stop is named
with its scheduled time and without its result.

**On the map.**

- Every timed stop has a target of its own (28 pixels at a desk). Where two
  stops are a few pixels apart (7.8 at Clinton, 11.3 at Oak Harbor), their
  targets move apart along the line between them, and a line leads back to
  each stop. The stop's own mark is never moved. A name is never drawn over
  a target or a control, and the stop the clock is at is always named.
- A stop that the bus has passed shows its result (circle, square). The stop
  the clock is at has a second ring. The chart's cursor, this ring and the
  status change in the same frame.
- Two layers are on request. **GPS reports:** each dot is one report of the
  story's bus, where the bus said it was; the bus mark is a place on the
  route line worked out from them, and the legend says so; a dashed ring
  means no new report for 2 minutes. **Delay marks:** one for each stop, its
  length by the minutes behind schedule, orange past 5.
- A scale bar (true: the map is to scale) and a north mark.
- The flat map is drawn again only when something changed. While the clock
  stands still, nothing moves.
- The picture is enlarged to at most 3.2 pixels a unit: beyond that it is
  too soft to help.

### D. The story on a phone

One page, in the order of the reference design's phone frame: title, clock,
the stop with its delay and status, the map, then one slider with a tick for
each timed stop in the shape of its result.

- A bar with the slider, Play, the two stop steps and the chapter's name
  stays in reach while the story under the map is read.
- The small map shows the story's route from end to end. One finger scrolls
  the page; two fingers move the map.
- Stops that a finger cannot tell apart share one target, which says how
  many they are and lists them when pressed (also by keyboard).
- Under the map: the chapter, Next chapter, the three places, all ten stops,
  the trip evidence, and "Open the 3D model · about 3.3 MB".
- Back from the evidence, the map and the stop are in view again.
- Once open, the story needs no network.

### What the first opening of the flat story loads

Measured by "the first opening of a story on the flat map: what it loads, by
kind" in `atlas-flat.spec.mjs` (text as a server sends it, gzip; pictures
and fonts as they are).

| | Desk | Phone | Limit |
|---|---|---|---|
| JavaScript | 57 KB | 57 KB | 60 KB |
| Relief picture | 284 KB | 154 KB | 300 KB, 160 KB |
| Story file and `relief.json` | 31 KB | 31 KB | — |
| Fonts | 92 KB | 92 KB | 100 KB |
| Styles | 11 KB | 11 KB | 14 KB |
| All | 475 KB | 345 KB | 500 KB, 350 KB |

The 3D model's first opening loads what it loaded before (about 3.3 MB). Its
JavaScript is 194 KB against a limit of 200 KB: the view's code grew by 12
KB for the flat map, the rail and the phone, so `relief.js` is a dynamic
import, as `scene.js` is, and neither way to draw loads the other's code. A
reader who opens the page by a story address also loads the page itself;
that is counted in `tests/site/budget.json`, not here.

The phone total is 5 KB under its limit. A change that adds to the view's
code or styles must take as much away, or the limit fails.

### Checks

```bash
cd tests/site && npx playwright test atlas-flat.spec.mjs atlas-unit.spec.mjs   # the flat map
cd tests/site && npx playwright test atlas.spec.mjs                            # P1's tests, with the flat switch off
pytest -q tests/test_site_md.py tests/test_atlas_relief.py
python scripts/atlas_relief.py --check
UPDATE_BUDGET=1 npx playwright test behavior.spec.mjs -g "loads at most" --project=desktop-light --workers=1   # record new page figures, on purpose
```

Section 12 of the handoff (the independent review of the P2 plan), and the
tests in `atlas-flat.spec.mjs` that hold each point:

| Point | Tests |
|---|---|
| Flat by default; an explicit link wins over a stored preference; a plain story link incurs no 3D download; explicit 3D links work | "a plain story link opens the flat map, and nothing of the 3D model is asked for"; "start in 3D on this device"; "to the 3D model and back"; "Back and Forward take the way to draw from each address" |
| The whole site after the budget change; no silent empty Markdown | `behavior.spec.mjs` "weight" (15 pages, no script from another server); `tests/test_site_md.py`; the smoke tests of every page |
| Stops 7.81 and 11.25 pixels apart keep their place and each has a target, by keyboard and by touch | "stops that are a few pixels apart each have a target"; on a phone "stops too close for a finger share one target that lists them"; `atlas-unit.spec.mjs` "the flat map's pure parts" |
| A quiet opening; "11 seconds inside the limit" beside the status; the next stop as the next discovery | "Coupeville: the status says how close it was, and the next stop is named without its result" |
| The cursor, the map highlight and the status move together | "picking Arnold Road on the map moves the chart's cursor, the map's mark and the status in one step" |
| GPS dots and delay marks are deliberate layers; a dot is a report; the bus mark is labeled as placed on the route; held positions are distinct | "the GPS reports are a layer"; "Follow, Overview and the delay marks work" |
| On a phone the stop and the map are in view after the evidence | "trip evidence from the story" (phone part) |
| Separate pictures for a desk and a phone; a cold story measured with all assets; no eager 3D | "the first opening of a story on the flat map: what it loads, by kind" |
| Fallback, Cancel, history, contrast and data tests of both earlier reviews stay | `atlas.spec.mjs` unchanged, with the switch off; in the flat map: "Cancel while the relief picture is on its way", "a browser without WebGL 2 gets the whole story", "the 3D model's graphics fail", "while the 3D model loads", "the route line stands out", "the rail says what the records say at each of the ten timed stops" |
| Switches in supported combinations | "with the flat map switched off, a story opens in the 3D model and the page is the page of before"; `atlas.spec.mjs` "with its switch off, the page is the page of before" |

### Changed from the reference design in P2, on purpose

- The clock shows the second ("9:22:49 am"), small beside the minutes. The
  frame shows "9:22 am". A result can turn on one second.
- "Route 1 story" and the date where the frame says "Northbound" (as in P1).
- The rail has the chapter's title and text, Play with the two stop steps
  and a speed, and the next timed stop. The frame has only "Next chapter".
- The story's short title ("Eleven seconds to spare.") stands under the
  heading in the display typeface, where the window is tall enough.
- The map has controls that the frame does not draw: the choice of story,
  fleet and day; flat map or 3D model; zoom; the two layers; Follow and
  Overview. "Ride along" stays as a button that says it needs the 3D model.
- Stops the bus has passed show their result. The frame draws every stop the
  same.
- At a desk, stop names are the stops' own short names ("Coupeville P&R",
  "Harbor Station"), not town names: both ends of the trip always, the stop
  the clock is at always, and the others where they cover no target. On a
  phone, where close stops share a target, the map names the story's three
  places as the frame does ("Clinton", "Coupeville", "Oak Harbor").
- The header is the view's own (74 pixels), not the frame's 88, and the
  strip under the map is one line. The map is therefore taller than 760
  pixels, with the projection's window centered in it.
- The flat map has no ride camera, no heights, and no trees or buildings.
- On a phone: the whole story, not only a slider and "Open full replay". The
  3D model is one labeled press under the story. The plan's sheet with three
  heights became one page that scrolls, with a bar that stays in reach: it
  needs no drag and no sheet states.
- Direction arrows along the line, which the plan named, are not drawn: the
  bus mark has a nose that points the way it goes, and the legend names both
  ends. Arrows on a 4-pixel line cluttered the quiet opening.
- The dark theme maps the same picture to a night palette on the canvas.

### Not in A to D

- The stop-record file, record links from the Stops page, the record card
  and stop lists for fleet trips: commits E and F, after the data contract's
  review.
- The site-wide look and search: phase P3.

### Not verified in A to D

- A physical phone, and Safari on iPhone or Mac. The phone tests use
  Chromium with an iPhone 13's screen and touch settings.
- How the flat map feels under a real finger: the two-finger move, and the
  scroll of the page past the map.
- Frame time and memory on a phone. The flat map is a 2D canvas, drawn only
  on change, at no more than twice the screen's own pixels.
- Firefox. The test browser is Chromium.
- The new tests on GitHub: the branch is not pushed.

## P2, commits A to D: corrections after the independent review

The independent review of commits A to D (handoff section 13, December 18,
2026) accepted the flat story, the look, the relief pictures and the budget
work, and found five faults (A1 to A5) and four things to tighten on a
phone. This section says what each was, its cause, and what holds it now.
The tests are in `tests/site/atlas-nav.spec.mjs`. Each one fails on the
reviewed commit (`aade6a4`) by what a reader can see.

### The address is read, never written, while it is being shown (A1, A2)

**What a reader saw.** After Back and then Forward, the view showed Arnold
Road while the address still named Coupeville and its evidence. A reload
went to Coupeville, 16 minutes 56 seconds away. A story opened over
`#2026-11-20` came back from the fleet with `#2026-12-14`.

**Cause.** Showing what an entry asks for is several steps, and some of them
wait (the 3D model, a story, a day's file). Parts of the view wrote "what is
on screen now" to the address in the middle of those steps. The browser had
already moved to the new entry, so the old state was written into it. The
day after `#` had a second cause: the 2D page writes its day to the address
when its day changes, and the view changes the page's day for the fleet,
before the fleet's own step exists.

**Rule now.** `restore()` reads and never writes. From its start to its end
no part of the view writes to the address (`reading` in `saveAddress`), and
the page changes its day without a write (`ctx.setDay(day, {quiet: true})`;
`handoff.quiet` in `site/replay.qmd`). Each reading has a number (`asked`):
a later one, or a choice of the reader that shows something else, takes its
place. One thing is written afterwards: a way to draw that the reader chose
while the address was being shown (Cancel on the 3D model's loading line).

**The day under a story.** The part after `#` names the 2D page's day. A
story keeps what its entry has. A new step to the story from the fleet
names the day that the page then shows. Back or Forward to a story puts the
page under it on that entry's day (or on the page's newest day when the
replay does not hold it), as a fresh opening of the address does. "Street
map" names the day that the page will show.

Also found here: a part after `#` that cannot be decoded (`#%`) threw an
error in `atlas.js`, `host.js` and twice in `site/replay.qmd`. It now names
no day. The same pattern is in `compare.qmd`, `predictions.qmd` and
`stops.qmd`, which this work does not change.

### One way to draw on its way at a time (A3)

**What a reader saw.** The 3D model was asked for and was slow. The reader
went Back to the flat story. When the model arrived, it replaced the flat
story and rewrote its address. The "Flat" button did not stop it either.

**Cause.** A change of the way to draw was only given up by another change
to a *different* way. A request for the way already on screen returned at
once and left the old request alive.

**Rule now.** `setKind()` gives up the change that is on its way every time
it is called, also for the way to draw now on screen, and so does every
reading of an address (`dropSwap`). The change has its own abort signal:
its hidden canvas goes at once, the terrain is not asked for when nobody
waits for it, and whatever arrives later is freed where it arrives.
Whoever asked does not wait for a download that nobody wants.

### Two fingers on a phone's flat map (A4)

**What a reader saw.** Two fingers that moved together did not move the
map. Only the distance between them did anything.

**Rule now.** Two contacts are one gesture, read from where it began and
not from the step before, so nothing adds up to a drift. The midpoint moves
the map: the place under it stays under it. The distance zooms about that
place once it has changed by more than 12 pixels. Two fingers on the map
never scroll the page; one finger still does. In the 3D model the midpoint
slides the model and the distance zooms.

A gesture with two fingers is never the only way. The zoom buttons are
there. "Show the whole route" is now on a phone too. After a zoom, a tap on
the map brings that place to the middle. The first time one finger tries
to drag the map sideways, a line says: "Use two fingers to move the map..."

### Loading, Cancel, a failure and "Try again" are where the reader is (A5)

**What a reader saw.** On a phone the 3D model is asked for under the story.
"Loading" and Cancel were on the map, 300 to 450 pixels above the screen. A
failed download said so there too, out of sight.

**Rule now.** On a phone's story the view's line (`.atlas-note`,
`role="status"`) is at the bar that stays in reach: over the bar while it
is at the foot of the screen, under it once it is at the top
(`placeNote`). Nothing on the page moves to make room, and nothing scrolls.
The button that asked says the same in its own place: a row "Loading the 3D
model…" with Cancel, at the height of the button it stands in for. After a
failure the line has "Try again", and the button reads "Try the 3D model
again" with the reason under it. Cancel gives the focus back to the button
without a scroll. Every target is at least 44 pixels.

At a desk the same line was under the legend and over the camera buttons.
Beside the rail it is now under the row of controls along the top.

### The small frame

| What | Before | Now |
|---|---|---|
| The brand at 390 pixels | "Island Tra…" | The mark alone under 480 pixels; the link is still named "Island Transit Data, home" |
| The chapter in the bar | "Just inside the…" | "Chapter 03 / 06" over the whole title, on two lines where one is too short |
| A count badge | Could lie over the stop the clock is at | Never: it stands over the other stops of its group, clear of that stop's ring |
| The name of the stop the clock is at | Shown only for a stop with a target of its own | Shown first, also for a stop in a group |
| A short screen (640 pixels high or less) | A row of controls over the route: at 320 by 568 the route was 45 pixels high | The controls stand at the two sides of the map; the route is about 150 pixels high |
| The slider's two times | Under the line | At the two ends of the line, as in the Figma phone frame; the bar is 14 pixels lower |
| North | A round mark in the row of controls | "N ↑" beside the scale at the foot of the map |
| What the bar's chapter button and "All 10 stops" scroll to | Could start behind the bar | Starts under it (`scroll-padding-top` is the bar's height) |
| The scale on a short screen | Under the bar | Clear of it (`--a-cover`) |

### The view's files are served without their comments

The corrections added about 3 KB of code and 3 KB of comment to `atlas.js`
(gzip). The flat story's first opening has 60 KB for script and had 57.
About a third of the view's code is comment, so the built site now serves
`site/atlas/*.js` without comment-only lines and `atlas.css` without
comments (`scripts/atlas_scripts.py`, run after every render by
`scripts/test_site.sh` and `.github/workflows/pages.yml`). Every other line
is byte for byte the repository's. `scripts/check_site.py` fails a site
whose files are not exactly that, and `tests/test_atlas_scripts.py` holds
the rule. All browser tests run on the files as served.

| First opening | Desk | Phone | Limit |
|---|---|---|---|
| Flat story, JavaScript | 45 KB | 45 KB | 60 KB |
| Flat story, styles | 10 KB | 10 KB | 14 KB |
| Flat story, all | 462 KB | 310 KB (332 KB with the italic typeface) | 500 KB, 350 KB |
| 3D model, JavaScript | 182 KB | 182 KB | 200 KB |

### Changed tests of earlier commits

Three expectations in `atlas-flat.spec.mjs` changed, each because the thing
it measured changed on purpose:

- "the 3D model cannot be loaded": the line now ends before its own "Try
  again" button. The test checks the sentence, the whole line and the
  button.
- "small phones": a route end must not be under a control. The test
  measured a row 52 pixels high along the top. It now reads the controls'
  own boxes, wherever they stand.
- Nothing else. `atlas.spec.mjs` (the approved P1 tests) is unchanged.

### Not verified after the corrections

- A physical phone, Safari, a real graphics card, and GitHub's runners.
  The touch tests send real touch events through Chromium's own input
  path, at an iPhone 13's screen size.
- How two fingers feel on a real screen, and whether iOS Safari lets a
  page keep a two-finger move for itself in every case.
