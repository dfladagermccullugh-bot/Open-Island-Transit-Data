# Service Atlas

The Service Atlas is a redesign of the site around a 3D model of the islands.
A reference prototype and 20 design frames set its look and its interactions.
The work is split into phases P0 to P10. This file records what is built and
how to check it. The plan, the design review matrix and the review notes are
in the project's private handoff.

**State on December 18, 2026:** P0 is accepted. P1 (the 3D view) was approved
at commit `11b90ad` after three independent reviews. P2 is under way: its
commits A to D are built on the working branch (budget room, the flat relief
pictures, the flat map with the whole trip story, the story on a phone), and
were corrected after an independent review. After the second review (handoff
section 14) a trip story now opens on a short opening screen, built after the
design frames; the detailed view of A to D is the expanded view behind it.
That work waits for an independent review and for Davin's decision on the
look. Commits E and F of P2 (a stop-record file beside each replay day, and
links from a stop record to its bus) are not started: their data contract is
a proposal in the handoff, and the views schema is unchanged (`views/0.2.2`).
Nothing is pushed, merged or deployed.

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
| `site/vendor/dm-sans-variable-5.3.1/`, `ibm-plex-mono-5.3.2/`, `instrument-serif-5.3.1/` | The three typefaces: DM Sans is one variable file (`scripts/make_atlas_font.py`, since the opening screen's third review); the other two are copied by `make-three.mjs` |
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
  means the bus is held at its last GPS report. **Delay marks:** one for each stop, its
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

## P2: a trip story's opening screen

The second independent review of commits A to D (handoff section 14,
December 18, 2026) changed the design priority. Davin rejected the density
of the story's first screen, which had drifted from the design frames. The
front-end design direction is now Codex's: the Figma frames and Codex's
working sample (`Replay.html` of the review package) are the visual
authority. This section says what was built from them and where the build
differs.

### What a reader sees first

A plain story address opens a short screen: which trip this is, the time,
where the bus was and how far behind it was.

| | Desk (design frame 4:5, 1440 by 960) | Phone (design frame 4:19, 390 by 844) |
|---|---|---|
| Header | The wordmark, the seven sections, "WA / USA" | The wordmark and "Overview" |
| Story | "The 8:35 from Clinton", the trip line, "9:22 am", the stop, one delay line | The title, "9:22 am", the stop with its delay |
| Chart | Six named stops, scheduled and estimated lines, pale nearby trips, a cursor | None |
| Map | The design's base map, one orange route, plain stop marks, four names, the bus | The same map, three names |
| Controls | Next chapter, three places, Trip evidence | One slider, "Open full replay" |

Everything else is on request, in the expanded view: the exact second
beside the time, the distance to the limit, all six chapters, Play, the map
tools, the layers, the fleet, the 3D model and the caveats. Nothing of it
was removed.

### One view, three things a canvas can show

The opening screen is not a second view. It is a third thing the one view
can show, beside the flat map and the 3D model (`setKind` in
`site/atlas/atlas.js`: `"summary"`, `"flat"`, `"3d"`). It has no clock, no
address and no record of its own. Expanding, collapsing, Back, Forward and
Cancel therefore go through the same tested change of the way to draw.

| Address | Opens |
|---|---|
| `replay.html?story=<id>` | The opening screen, at the design's own first moment (Coupeville) |
| `replay.html?story=<id>&t=<second>` | The opening screen at that second |
| `...&view=flat` | The expanded view on the flat map |
| `...&view=3d` | The expanded view in the 3D model |
| `...&view=summary` | The opening screen. Written only on a device that starts stories in 3D |

- **The same second everywhere.** The second and the stop stay the same
  through expanding, collapsing, Back, Forward, a reload and a copy of the
  address in a clean tab. A second between two stops is kept as it is.
- **Expanding is one step** of the browser's history, and so is going back
  to the opening screen. A change of time is not a step, as before.
- **The screen shows hours and minutes.** The exact second is in the
  clock's own name for a screen reader ("9:22:49 AM, estimated from GPS"),
  in the trip evidence, in the address and in the expanded view.
- **The delay is said once.** No badge, headline, chapter or paragraph
  repeats it on this screen.
- **A switch.** `window.OITD_ATLAS_SUMMARY = false` in `site/replay.qmd`:
  a story opens on the expanded flat map, as before this screen.

### What each control does

The design frames link some places to other pages. Codex's sample replaced
those links with changes in place. The build follows the sample, except
where noted.

| Control | Design frame | This build |
|---|---|---|
| Next chapter | Goes to the Oak Harbor frame, then "Start again" | Goes to the next of the story's three named places, then "Start again" at the first |
| Clinton, Coupeville, Oak Harbor | Go to that frame | Go to that stop, in place |
| A row of the chart | No link | Goes to that stop (as the sample) |
| A name on the map | Goes to Routes or Stops | Goes to that stop, in place (as the sample) |
| The route's number on the map | Goes to Routes | A link to Route 1 on the Routes page (the sample goes to Coupeville) |
| The time | No link | Opens the trip evidence (as the sample) |
| Trip evidence | Goes to Stops | Opens the trip evidence, which has "Full replay" and "3D model" |
| Slider (phone) | Illustrative | The view's own time, to the second; keys as in the expanded view |
| Open full replay (phone) | Goes to the desk frame | The expanded flat map at the same second |

The six chapters of the story are in the expanded view. "Next chapter" on
the opening screen moves between the design's three places only.

### One new control in the expanded view (approved)

Davin approved this control on December 18, 2026, with the opening screen's
composition. The expanded story has one new button, "← Summary", at the start of the
group "What to replay" (on a phone: "←" alone, named "Summary: back to the
short view of this trip"). It goes back to the opening screen at the second
the reader is at. Without it a reader who came by a direct link to the
expanded view could reach the opening screen only by editing the address.
It is the only control added outside the design, and it can be taken out
without any other change. Since the third review it stops the clock first
("After the third review", below).

### Differences from the design frames, on purpose

Each was measured at the design's own size. The tests hold every other
anchor within 2 pixels.

| Difference | Reason |
|---|---|
| The 12 pixel labels are 13 pixels, and the 10 pixel credit line is 13 pixels | The site's rule: no text under 13 pixels |
| The chart shows six pale nearby trips, the frame three | The build draws every nearby trip that the story file holds (the sample's instruction) |
| "Northbound" is worked out, not read | The feed sends no direction. The word is the compass from the first timed stop to the last |
| The phone's slider stands at the elapsed time, and the bus mark has a light center | As the sample: "intentional differences for data fidelity" |
| A late delay line is darker red than in the frame | Contrast (the sample's color) |
| Between 761 and 1,065 pixels the eyebrow is the short one, and the chart's times stand 7 units lower | The long line and the times do not fit at 13 pixels |
| In a window that is wide and low (for example 720 by 480) the phone's map is taller than the sample's | With the sample's rule the route's south end and "Clinton" fell outside the map |

### Files

| Path | What |
|---|---|
| `site/atlas/summary.js` | The opening screen: its parts, the chart, the names on the map, and its pure rules (`heading`, `chartSpan`, `nextPlace`, `windowIn`) |
| `site/atlas/summary.css` | Its styles, in units of the design frame (`--r`) |
| `site/atlas/relief.js` | `front`: the opening screen's picture; `state.quiet`: the quiet way to draw |
| `site/atlas/atlas.js` | `"summary"` in `setKind`, `expand`, `collapse`, `address(as)`, `summaryApi` |
| `site/vendor/atlas-relief-1/front-1260.webp` | The design's own base map, 146 KB (`scripts/atlas_relief.py`, from `tests/site/build/atlas-front-relief.jpg`) |
| `site/vendor/atlas-relief-1/front-1008.webp` | The same picture at 88 KB, for the Overview on a phone only |
| `tests/site/atlas-summary.spec.mjs` | The opening screen in a browser: 20 tests, with two kept pictures of the first screen |
| `tests/site/atlas-unit.spec.mjs` | Its pure rules |

Nothing of the sample itself is in the site: no example data, no picture of
an interface, no second store of the time, no font inside a page.

### What the first opening loads

Measured by "the first opening of a story: what it loads, by kind" in
`atlas-summary.spec.mjs`. The limits are the flat story's, unchanged.

| | Desk | Phone | Limit |
|---|---|---|---|
| JavaScript | 52 KB | 52 KB | 60 KB |
| The map's picture | 146 KB | 146 KB | 300 KB, 160 KB |
| Story file and `relief.json` | 31 KB | 31 KB | — |
| Fonts | 71 KB | 50 KB | 100 KB |
| Styles | 13 KB | 13 KB | 14 KB |
| All | 314 KB | 293 KB | 500 KB, 350 KB |

(With the four static DM Sans files, before the third review: fonts 92 and
70 KB, all 335 and 313 KB.)

Before this screen a story's first opening loaded 464 KB at a desk and 312
KB on a phone. The step from the opening screen to the full replay adds 288
KB at a desk and 158 KB on a phone (the expanded map's picture and the
index of the live stop tables), and no code. The expanded view opened by
its own address loads what it did before (464 KB, 312 KB). The 3D model's
first opening is unchanged: it loads neither `summary.js` nor `summary.css`.

### The hint's OK button (handoff section 14, "one unresolved touch interaction")

**What was seen.** On a phone, a tap on "OK" sometimes left the two-finger
hint on the screen.

**Cause.** The hint appears because of a sideways drag with one finger. A
drag that lifts while the finger still moves leaves the browser counting
the page as coasting for a moment. The coasting moves nothing, because the
map takes no sideways scroll. A tap that lands in that moment stops the
coasting and is, by the browser's own rule, not made into a click:
`pointerdown` and `pointerup` reach the button, and no `click` follows. The
moment is longer after a faster lift (about 40 to 170 ms here). A finger
that stands still before it lifts leaves no such moment. So this was a
fault of the page that an automated tap met often and a person seldom.

**Rule now.** By touch, the hint goes when the finger lifts on the button
(`touchend`), and the click that might follow is not made, so nothing under
the line is pressed in its place. By keyboard and by mouse it is the
button's click, as before.

**Tests** (`atlas-nav.spec.mjs`): a tap at eight gaps from 0 to 220 ms after
a quick drag, each of which must dismiss the hint and press nothing else;
Enter and Space. The first test fails on the earlier code.

### The build step has a parser as its judge

The view's files are served without their comments
(`scripts/atlas_scripts.py`). The step counted backticks to know a template
literal. A quoted backtick before a multiline string made it take a line of
the string for a comment and drop it without a word (the review's case).

- `served()` now reads each line as a scanner does: a quoted string, a
  template literal with its `${...}` parts, a line comment and a block
  comment. The review's case comes out unchanged. So does a line that ends
  a block comment, which the earlier code took out.
- **The guard.** `tests/site/atlas-equal.mjs` reads the repository's file
  and the served file with esbuild (the pinned version). Both are printed
  again without comments and white space, and the two must be equal. It
  fails on a lost line of a string, a lost line of code, a lost style rule
  and a file that does not parse. A notice (a license, a copyright) must
  be in the served file word for word.
- `scripts/test_site.sh` runs the guard after `check_site.py` in every
  mode. The Pages job runs that script's `smoke` mode before a deploy, so
  both paths have it. No workflow file changed.
- The byte limits and the comments in the repository are kept.

### Changed tests of earlier commits

The expanded view's tests open it by its own address now. Their
assertions on behavior are unchanged.

- `atlas-flat.spec.mjs` and `atlas-nav.spec.mjs`: `openStory` adds
  `view=flat`, and the expected addresses of the flat story have it.
- "a plain story link opens the flat map" is now "the story's address for
  the flat map opens the flat map". The plain link has its own test in
  `atlas-summary.spec.mjs`.
- "the first opening of a story on the flat map" opens the expanded story
  by its address, with the same limits. A new test measures the step from
  the opening screen.
- "Cancel while the map's picture is on its way" ends on the opening
  screen. "start in 3D on this device" ends on the opening screen when the
  choice is taken back.
- `tests/test_atlas_scripts.py`: one expectation changed. A line that ends
  a block comment now stays. The check "no backtick inside a plain string"
  is gone: the scanner reads such a string, and the parser guard judges
  the result.
- `atlas.spec.mjs` (the approved P1 tests) is unchanged.

### Open choices

| Choice made | Other way |
|---|---|
| The opening screen's map is the design's own picture, kept as a build input | Draw it from the 3D view's terrain in the design's colors (not the same picture) |
| A plain story address with no time opens at Coupeville, as the sample and frame 4:5 | Open at the first chapter, Clinton |
| "← Summary" in the expanded view (approved by Davin, December 18) | No control: Back and the address only |
| The route's number links to the Routes page | A label only, or the sample's jump to Coupeville |
| Text of 12 and 10 pixels in the frame is 13 pixels | The frame's sizes, against the site's rule |
| One variable DM Sans file, narrowed to weights 400 to 700 (approved by Davin, December 18, as Codex supplied it) | The four static files (fixed optical size 14): the title 40 pixels and the time 16 pixels wider than in the frame |
| A device that starts stories in 3D keeps that choice for a plain address | The opening screen always comes first |

### Not verified

- A physical phone, Safari, Firefox, a real graphics card, GitHub's runners.
- The kept pictures of the first screen were made here, on Linux, with the
  test browser. They have not run on GitHub.
- How the opening screen reads at a browser's text-only zoom. Sizes are in
  units of the design frame; the tests cover the window at half its size
  (720 by 480), which is what 200 percent page zoom gives.
- The dark theme has no design frame. It uses the view's dark colors and
  passes the contrast scan.

## P2: the opening screen after its third review

The third independent review (handoff section 15, December 18, 2026)
accepted the opening screen's composition and held commits A to D for one
playback fault. Davin approved the composition, the "← Summary" control and
Codex's variable font the same day, and asked for the fault to be
reproduced and corrected, the type refined with Codex's files, and the
remaining corrections finished. No E or F, no schema change, no push,
merge or deploy.

### Play, then "← Summary": the clock ran on (the blocking fault)

- **Reproduced first.** The reviewer's probe (`c3focus.spec.mjs`), run on a
  clean render of `dbe6fb3`: the four "Play, then Summary" cases failed
  (flat and 3D, desk and phone); the opening screen kept playing at 60
  times with no Pause, while its address kept the second of the press.
  Back and the failed-picture case passed, as the reviewer found.
- **Cause 1.** The opening screen has no clock controls, but changing to it
  never stopped the clock. `setKind("summary")` now stops it first, before
  the step being left keeps its moment and before the screen is asked for
  (the reviewer's line).
- **Cause 2, found by a new test.** The expanded view stays on screen while
  the opening screen's picture loads. A Play pressed in that time started
  the clock again, and the opening screen then opened with it running. The
  reviewer's line alone fails this case on all four window types. The
  clock now also stops where the opening screen is put on screen, before
  its address is written. So the opening screen never shows a running
  clock, whichever way it is reached (the button, Back, Forward, a retry).
- **A failed opening screen** said "The flat map could not be loaded". It
  now says "The trip summary couldn't load." with a "Try again" button in
  the same line, as the 3D model's failure has. The expanded view stays,
  stopped at the second of the press, and its address says so. "Try again"
  asks again as the same kind of step. The flat map's own failure line is
  unchanged. The button is new and is written down here for review; it
  appears only in that failure line, never on the opening screen.
- **Found on the way.** At a desk in the 3D model the line at the foot of
  the map lay under the caveat chip ("Times are estimates…"), which took
  its clicks. That was also true of the older "The flat map could not be
  loaded" line. The line now stands over the caveat (`placeNote`,
  `--a-caveat` in `atlas.css`, only where the caveat shows). The caveat
  stays.
- **Tests** (`atlas-summary.spec.mjs`, "Play, then the short screen"; 28
  runs on four window types, 26 passed, 2 skipped where there is no caveat):
  Play then "← Summary" from the flat map and from the 3D model, by mouse,
  keys (with the focus ring shown) and touch; the second of the press is
  then the screen's, the clock's, the address's and a clean tab's; Back,
  Forward, a reload and three quick Back and Forward each way keep it, and
  the clock never runs; a press two seconds before a timed stop; a slow
  picture with a Play pressed while it loads; a failed picture, its line,
  "Try again" and Back, from both ways to draw; the line over the caveat.
  On `dbe6fb3` all 24 of the playback runs fail and the caveat test fails;
  with the reviewer's line alone, 12 fail.

### The type: one variable DM Sans file

- **The file.** `site/vendor/dm-sans-variable-5.3.1/dm-sans-latin-opsz-wght400-700-normal.woff2`,
  36,004 bytes, made by `scripts/make_atlas_font.py` from
  `@fontsource-variable/dm-sans` 5.3.1 (pinned in `tests/site/package.json`;
  source SHA-256 `ca72d2bc…f890`, the reviewer's). The weight axis is cut to
  400–700, the weights the Atlas uses; the 222 characters and the optical
  size axis 9–40 are the source's. Pinned with its license in
  `check_site.VENDORED`. `pip install -r scripts/font-requirements.txt`
  (fontTools 4.63.0, Brotli 1.2.1), then `--check`, rebuilds it byte for
  byte.
- **Reproducible bytes.** The file keeps the source's own date. The
  reviewer's file (36,052 bytes) carries the date it was made; every table
  of the two files is the same except that date and its checksum (compared
  table by table with fontTools).
- **The four static files are gone** (`site/vendor/dm-sans-5.3.1/`, the
  `@fontsource/dm-sans` package, their pins). Nothing else used them.
- **Optical size.** The whole view is held at optical size 14, as the
  static files were (`.atlas-root`). Only the opening screen's title and
  clock use the optical size of their own text (`summary.css`), as the
  frames do. No word is squeezed and no size is smaller.
- **Found on the way.** The CSS `font` shorthand resets the optical size.
  Three rules of `atlas.css` set DM Sans with it (the bus badge, the pins,
  a group's count). In the reviewer's trial they therefore took the
  optical size of their own text. They are now written as single
  properties, so they keep size 14 and draw as before.
- **Measured** (Chromium, the design's sizes, the reviewer's threshold of
  48 grey levels):

| | Before | After | Frame |
|---|---|---|---|
| Desk title, text box | 399 px | 356 px | 358 |
| Desk clock, text box | 224 px | 203 px | 208 |
| Ink of title and clock, desk | — | 356 and 200 px | 356 and 200 |
| Ink of title and clock, phone | 265 and 181 px | 259 and 166 px | 259 and 166 |
| Pixels unlike Figma 4:5, whole frame | 1.84% | 1.25% | |
| The same, title and clock | 8.98% | 1.32% | |
| Pixels unlike Figma 4:19, whole frame | 3.01% | 1.79% | |
| The same, title and clock | 10.73% | 2.17% | |
| Clinton (4:20), Oak Harbor (4:21) | 1.85%, 1.89% | 1.26%, 1.29% | |

- **Nothing else moved.** Before and after, at a desk and on a phone, light
  and dark: the expanded flat map and 3D model differ in 0.01% to 0.02% of
  their pixels (edges of glyphs); the opening screen outside its title and
  clock in 0.007%.
- **Kept pictures.** The two kept pictures of the first screen were made
  again, on purpose, after they were looked at against the frame. (The
  1% allowance of that test let the old pictures pass.) A new test holds
  the type itself: the one variable file, the optical size rules, and the
  title and clock widths within 4 to 6 pixels of the frame's. On `dbe6fb3`
  it fails.
- **First opening:** fonts 92 to 71 KB at a desk and 70 to 50 KB on a
  phone; the whole opening 335 to 314 KB and 313 to 293 KB. No limit
  changed.

### Tracked, not changed

- The render warns that three links of the fixture's November report
  (`data/reports/limits.qmd`, `glossary.qmd`, `codebook.qmd`) do not
  resolve. Their inputs (`scripts/site_reports.py`, the fixture's report)
  are the same as on `main`; a render of `main` was not made to compare.
  The reviewer asked for them to be tracked separately.

### Approved

Davin approved P2 commits A to D at `884de7e` on December 18, 2026, after
Codex's review (handoff section 16), with "Try again", the stopped clock on
the opening screen, the typography and the opening composition. E and F are
not started in the repository.

## P2 commit E: the replay's stop records (`views/0.3.0`)

Davin approved E on December 19, 2026, after Codex's review of the record
reader's revision 5 (handoff Section 18), as one local commit on the work
branch. E changes the published files only. No page reads them yet, and no
page, switch or test of A to D changed. F1 (the reader), F2 (the Replay
view, with Section 18's navigation corrections) and F3 (Stops) come later,
each after its own review.

### What E publishes

| File | Change |
|---|---|
| `data/views/replay/<day>.json` | None. Byte for byte as `views/0.2.2` writes it |
| `data/views/replay/<day>.records.json` | New. The day's stop records (`replay-records/1`): one row for each departure the on-time day file counts, the excluded ones apart, a mark for each record |
| `data/views/replay/index.json` | `days` unchanged; `records` names both files of each day by SHA-256 and size, with the day's counts |
| `data/views/stops/<stop>.json` | Rows of a day in both the replay and the stop tables get a ninth value, the record's mark. Every row keeps its eight values in order |
| `data/views/stops/index.json` | `columns` ends with `mark`; `mark` gives the version (`s1`), the length (8) and the marked days |

The codebook describes each field ("Replay records and stop-row marks").
The JSON Schemas are `schemas/views/*.schema.json`, and the version lock
hashes them with `scripts/site_views.py`.

### The build check

`check_publication` reads the files as written and stops the build on any
problem. Beside Revision 5's checks, it has Codex's five of Section 18:

| # | Codex's finding | The check | Test | Mutant |
|---|---|---|---|---|
| 1 | A stop row's clock time could change with the same mark | The row's `scheduled` against its record's, as a Pacific clock | `E1 scheduled minute` | `E-minute`, `E-clock` |
| 2 | The stop id inside a stop file was not compared | Against its file name and the index | `E2 stop id inside the file` | `E-stop-id` |
| 3 | A duplicate trip and stop position, with a valid file digest | Refused by the builder before a mark can be overwritten, and by the check before a record is kept | `E3 …`, `the builder refuses a duplicate…` | `E-duplicate`, `E-duplicate-build` |
| 4 | Sizes were not read from the files | Both files' sizes, and the replay size in the record file's pair | `E4a`, `E4b`, `E4c` | `E-bytes`, `E-pair-bytes` |
| 5 | The record file's name was not tied to its date | `<day>.records.json` only; a file the index does not name is refused | `E5 …` | `E-filename` |

One change from Codex's scratch fix: the clock time is worked out from the
real seconds after Pacific midnight, as the replay day counts them. The
scratch fix took `(scheduled_s // 60) % 1440`, which is an hour off after
2 AM on the two days a year when the clocks change, so it would refuse every
such row. The test checks every minute of November 1, 2026 and March 14,
2027, and a time after midnight.

### Measured on published data

Two data branch states, as in Section 16: `4525d5c` (replay December 3 to 16)
and `db3a95a` (December 4 to 17), with the 58 Release files they name, each
at the SHA-256 of `files.csv`.

| Check | `4525d5c` | `db3a95a` |
|---|---|---|
| Replay days byte-identical to `views/0.2.2` | 14 of 14 | 14 of 14, and to the live site |
| Stop rows with their eight values unchanged | 59,349 of 59,349 | 60,837 of 60,837 |
| Stop rows with a mark | 31,752 | 31,750 |
| Record files byte-identical to the scratch build Codex reviewed | 14 of 14 | 14 of 14 |
| Stop files byte-identical to that build | 119 of 119 | 119 of 119 |
| Routes, trends, trips, Explore CSV files | identical | identical |
| Build check | 0 problems | 0 problems |

### Not done in E

- No page reads the record files or the marks. `site/stops.qmd` names each
  value by the index's columns, so the ninth value is read only when a page
  asks for `mark`; a test reads every row both ways.
- No live deployment, no push. Safari, a physical phone and GitHub Pages
  serving these files are not verified.

## P2 F1: the stop-record reader

Davin approved E at `a65c386` and F1 alone on December 19, 2026, after
Codex's review of E (handoff section 19). F1 moves the record reader that the
reviews of sections 13 to 18 settled (revision 5) into the site. No page
loads it: the Replay view uses it from F2 and the Stops page from F3. No
schema, page, switch or published file changed.

### Files

| File | What it is |
|---|---|
| `site/atlas/record-reader.js` | Revision 5's reader: the address of a record, its binding to a Stops row, the pair of files checked by SHA-256, the memory of pairs (G1 to G4), the record, its bus and the two labels, and the card when nothing can be shown |
| `site/atlas/record-io.js` | Revision 5's browser adapter, unchanged: the requests, their cache modes, and the lifetime of an index after RFC 9111 |
| `site/atlas/pacific.js` | New: the Pacific wall clock of a replay second (moved to `site/pacific.js` in F2, beside `replay-clock.js`: the 2D page reads it too) |

The three are served without their comments like the view's other files
(`scripts/atlas_scripts.py`, `scripts/check_site.py`).

### Two changes from revision 5

| | Revision 5 | F1 |
|---|---|---|
| C1. Clock labels | Elapsed seconds read as hours. On November 1, 2026 and March 14, 2027 every label after 2 AM was an hour off; the next midnight read 24:00; a wrong row time made a changed record say that its Stops row changed | The scheduled time of the Stops row a record makes, the record's time and the other trip's last timed stop are Pacific clock times of the service date (`pacific.js`). Elapsed seconds stay the axis for sampling, playback and identity. In the hour that happens twice in the fall, a label adds PDT or PST; a Stops row stays HH:MM |
| C2. No service | An untimed record on Thanksgiving read like any untimed record; nothing told the reader that the day had no service | A day without service is said only from the explicit list that the Replay page already reads (`days_without_service` of the headline and the route tables), passed as `noService`. A missing time alone never says it, and a timed record is never hidden by it (result `no_service`, status "No service", the record's own reason kept) |

### Tests

| Where | What |
|---|---|
| `tests/reader/*.test.mjs` (Node's test runner, run by `tests/test_record_reader_js.py`) | 59 tests (56 in F1, 3 in its correction): links and bindings, records and pairs, memory G1 to G4 and Codex's M1 to M8, the HTTP model H1 to H9, the clock (C1) and no service (C2) |
| `tests/site/record-cache.spec.mjs` | Codex's 14 cases of section 17 in Chromium's own HTTP cache, with a loopback server that sets the headers; the clock in three viewer time zones |
| `tests/site/fixture-records/` | Four states written by E's build from the golden world (`tests/record_fixture.py`); `tests/test_record_fixture.py` builds them again and wants every byte |
| `scripts/check_mutants.py` | 25 faults `F1-*` (21 in F1, 4 in its correction), each caught |

On revision 5's reader the 56 tests give 50 passes and 6 failures: the three
clock cases of section 19, and the three tests of F1's other changes.

### The correction after review: what timed a stop

Codex's review of F1 (handoff section 20) found that the reader knew only the
source `own`. Every other `report_source` read "reports made under a
neighboring trip ID", and a record without a time still got a source line. On
the December 4 to 17 build, 1,328 records of the trip's own reports
(`terminal_own` 1,101, `nearest_own` 227) were called a neighboring trip's,
3,436 records had the general words, and 44 untimed records had a source line.

| | Before | After |
|---|---|---|
| A base source (`own`, `borrowed_before`, `borrowed_after`, `borrowed_within`, `relay`, `stale_trip_id`) | Only `own` had words | Each has the Codebook's meaning |
| A method prefix (`terminal_`, `nearest_`) | Read as another trip | Says how the time was found ("end-stop circle", "nearest pass") after the base's words; whose reports found it does not change |
| An untimed record, a missing source, an unknown or malformed code | General words, or a source line with no time | No words (`timed_from` is null). The raw code stays in `source` |

`timingSource` in `record-reader.js` holds the rule. The record, its mark,
its bus, its elapsed seconds and its result do not change. On the real build
Codex's `sources.mjs` now finds 0 problems in 31,750 records, with the same
outcomes (29,562 drawn, 2,182 untimed, 6 not drawn). Three tests in
`tests/reader/records.test.mjs` hold the six bases with both prefixes, the
untimed, absent, unknown and malformed cases, and every record of the four
fixture states; they fail on the reader before the correction. Four faults
(`F1-source-*`) are each caught.

### Found on the way, not changed

The live Replay page and the approved Atlas view write clock labels from
elapsed seconds too (`site/replay.qmd`, `site/atlas/atlas.js`, `host.js`,
`timeline.js`). On March 14, 2027 their labels after 2 AM would be an hour off.
That code is A to D and live, so F1 leaves it; F2 can use `pacific.js` there.

## P2 F2: the Pacific clock everywhere, and stop records in Replay

Davin authorized F2 on December 19, 2026 (handoff section 20), after the F1
correction passed its checks: the shared Pacific clock throughout Replay and
the Atlas, the 3D model included, with the 8 AM start corrected; and stop
records in the Replay view behind a switch that stays off. No schema, data,
switch or Stops page changed.

### The clock

| | Before F2 | F2 |
|---|---|---|
| A label | Elapsed seconds read as hours | The Pacific wall clock of the label's own service date (`pacific.js`: `clockFace`, `clockShort`, `clockExact`, `isPM`, `zoneMark`) |
| The hour that happens twice (November 1, 2026) | Both 1:30 AMs read "1:30 AM" | A precise label adds its zone: "1:30 AM PDT", "1:30 AM PST" |
| The 8 AM start (2D page, fleet) | 28,800 elapsed seconds | 8 AM on the wall clock (`elapsedAt`): 32,400 on November 1, 25,200 on March 14, 28,800 on any other day; an address's own second and a hand-over come first; a day that starts after 8 AM starts at its first second, as before |
| Chart ticks | Every 600, 1,200, 7,200 or 14,400 elapsed seconds | Where the wall clock reads a whole step (`wallTicks`) |
| A message with two moments | One clock for both | Each moment on its own date (`host.js`, `report`) |

Where: `site/pacific.js` (moved from `site/atlas/` in F2: the 2D page reads it, and the approved P1 test holds that the plain Replay page asks for nothing under `atlas/`; the reader's import is the only change in F1's files), `site/replay.qmd` (the slider's words, its value text, the list of
buses and its caption, the tooltips), `site/atlas/atlas.js` (`time`, `period`,
`fmt` read `S.day`), `host.js`, `timeline.js` (story chart, phone strip, fleet
chart), `summary.js` ("am" and "pm"). Seconds in the address, the slider, the
sampling of a bus and every duration are unchanged. The labels use one change
of offset per date, found once (`shiftOf`), so a label costs no call to Intl;
a test holds every minute of five clock-change days to F1's `localHMS`.

### Stop records in Replay (switch `window.OITD_ATLAS_LINKS`, off)

| Part | What it is |
|---|---|
| `site/atlas/record-nav.js` | The navigation owner: revision 5's navigator with Codex's section 18 corrections. One read for a pending record, whose latest time and way to draw win (N1, N3); a failed read keeps the newest address for Try again (N4); leaving gives a pending read up (N2, `leave`); the record on screen stays while another is read (V4); `no_service` is among the results that show a record |
| `site/atlas/record-view.js`, `record.css` | The record's column, after Figma 4:5 and 4:19: the stop, the selected time, one status line, and the map beside it. Under them, one quiet line for each difference between the record and its bus (another trip, no recent report, a copy shown offline), and the record's two times and their difference. At the foot, the time and two actions: Record evidence and Whole day |
| `atlas.js` | A third mode beside story and fleet (`S.mode = "record"`, layout `record`); `showRecord`, `useRecord`, `frameRecord`, `wholeDay`, `openRecordEvidence`; the day's buses come from the pair that the reader checked, so a record costs no second read of its replay day |
| `relief.js`, `scene.js` | The record's stop on the map: a wide ring that a bus can stand on, with the record's result on it; the record's bus in plain ink (`plain`), never in the color of the trip it was reporting |

| Address | Opens |
|---|---|
| `replay.html?rec=<date>~<trip>~<stop position>&stop=…&fp=…&rv=…` (a Stops link) | The record, checked against the row it came from, on the flat map |
| `…&view=3d` | The same in the 3D model; without WebGL, the flat map and a line that says why |
| `replay.html?rec=<date>~<trip>~<stop position>` | The record as it is now |
| A damaged or partial link | A card that says what is wrong, and the ordinary Replay page; never another record |

Off (the state of this commit), an address with any of the four record keys is
the ordinary Replay page, as before: nothing of the record view
is asked for (a test holds it).

### Changes from the design frames, on purpose

| Change | Reason |
|---|---|
| No frame exists for a record. The column is the Replay frame's, with the stop as the title (as the Stops frame has it) | Section 20: the stop, the time, one status line, the map first |
| The chart of the story frame is the record's two times and their difference | A record has one stop; a stop-and-time chart would have one point |
| "Street map" stands where the frame has "WA / USA" | It is the way back to the ordinary Replay page, which a record view needs and the story screen does not |
| On a phone, the legend and the scale bar are not on the small map | The status line above the map names what they would; the map keeps its height |
| ~~In the 3D model the legend's white dot stands for a bus model~~ (changed in the correction round: the 3D legend shows a small bus model) | One legend for both ways to draw |

### Tests

| Where | What |
|---|---|
| `tests/reader/labels.test.mjs` (7) | Every minute of five clock-change days against F1's clock; the 8 AM instants; both 1:30 AMs; ticks; five viewer time zones; the navigation owner's N1 to N5 and `no_service` |
| `tests/site/atlas-pacific.spec.mjs` (5) | The 2D page and the view on made-up replay days of November 1, March 14 and an ordinary day: the 8 AM start, both 1:30 AMs, noon, midnight, keys, Back, a change of drawing, lost graphics, Street map; chart ticks and two-date messages; the frozen story at 9:22:49 |
| `tests/site/atlas-record.spec.mjs` (13) | The switch off; the first screen; view=3d and its fallback; a bus reporting another trip; untimed, no service, no recent report; offline; changed; expired; damaged; section 18's navigation cases on the page; Back, Forward, Whole day, Street map; Cancel; nothing of it on a plain Replay page or a story |
| `scripts/check_mutants.py` | 7 faults `F2-*`, each caught |
| `tests/site/atlas-unit.spec.mjs` | Two expectations changed: `clockExact` takes the date first; and November 1, 2026 at 33,769 seconds is 8:22:49 AM, not 9:22:49 (the defect F2 fixes) |

### Known limits

- While the view is still starting, a second address restarts the opening (as Back does then). The latest second and way to draw still win; the first read is cancelled, so there are two index requests, not one.
- The record evidence is not a step of the browser's history: Close and Escape close it, and its address does not name it.
- Safari, Firefox, a physical phone, GitHub's runners and a deployment of the switch on are not verified.

## P2 F2: the correction round after the independent review (handoff section 21)

Davin approved the F1 correction at `36e2532` on December 19, 2026, and
authorized one focused F2 correction round on `9ea8694`, then a stop for
independent review. No F3 or F4, switch activation, schema change,
production data change, push, merge or deployment. The approved story's
composition, the Pacific clock, the data contract and the data checks are
unchanged.

### Reproduced first

On the submitted preview, rebuilt here from `9ea8694` byte for byte: Codex's
gate (`run.cjs gate`) failed the same 8 of 9 checks in Chromium, with the
same values as Codex's log. Firefox is not installed here, and its download
host is refused by this environment's network. Codex's GPS audit gave the
same counts: 1,356 held samples, 106 of them at age zero, one older than
120 seconds. The Windows failure was reproduced as Node's own error for a
drive-letter path given to `import()` (`ERR_UNSUPPORTED_ESM_URL_SCHEME`).

### The six findings

| Finding | Cause | Correction | Held by |
|---|---|---|---|
| 1. Back left the evidence of the other record open | The record evidence is not a step of the history, and nothing closed it when the address changed | `closeRecordEvidence()` at the start of every reading of an address, every record navigation, a changed record, and leaving records; the dialog gives the focus back where it was. The story's evidence keeps its own history | browser test "finding 1": Back and Forward across two days, a slow next record, a failed one, the ordinary page |
| 2. A plain link kept another second | The navigation owner kept the previous `t` and `view` for the record on screen | An address with no second is the record's own second (`ownSecond`: its time, or its scheduled time), and one with no view is the plain way to draw, in a tab as in a fresh one | Node test; browser test "finding 2" (no request on the way); faults `F2C-own-second`, `F2C-plain-kind` |
| 3. "No time, so no source" beside `own` | The evidence row was written for every record | No "Timed from" row for a record with no time; its source stays in the record as published | Node test; browser test "finding 3" (an untimed record given the source `own`); fault `F2C-untimed-source` |
| 4. "7:00 am" for 7:00:51, and the column followed the slider | The large time was the map's, rounded to the minute | The large time is the record's own, to the second, under a small label ("LEFT · GPS ESTIMATE"; "ARRIVED"; "SCHEDULED · NOT TIMED"), and stands still. The slider has its own readout ("MAP 7:15:51 am"), with "Back to record" beside Play, kept in its place so the slider never moves under a finger. The status reads "Late · 5 min 51 sec behind schedule"; the published difference (+5.85 min) stays in the facts at a desk and in the evidence. The line about another trip names the record's second | Node tests; browser test "finding 4" on four window types; faults `F2C-limit`, `F2C-anchored` |
| 5. A held position had no explanation | No line said it | One line under the slider, for the map's time: "Bus 267: last GPS report 4 min 19 sec earlier", or "Bus 433: no GPS report in the 5 minutes before". Nothing for a report made that second (a fresh fix), nor between two reports. The flat map's dashed ring follows the same rule. It is also in the slider's spoken value | Node test; browser test "finding 5" (a held report 244 s old, then a fresh fix); fault `F2C-fresh-fix` |
| 6. One Node test failed on Windows | `import()` was given a path | A file URL (`new URL(..., import.meta.url).href`) | `tests/reader/portable.test.mjs` scans every computed `import()` of the reader tests; it fails on the old file |

**The minutes and seconds.** Published times are whole seconds, and the
result was worked out before they were rounded. So in 11 of 29,568 timed
records of December 4 to 17 the whole seconds would say less than the
result: late at exactly 5 min 0 sec (10), early at exactly 1 min 0 sec (1).
Those say "just over 5 min" and "just over 1 min", as the reader's words do.
The status is never in conflict with the published result (`deltaWords`).

### Design

| Point of the review | Done |
|---|---|
| Tablet, 768 × 1024: Overview touched the wordmark; the map was 486 px high | From 761 to 1,065 px every section link stays in the header, at least 12 px apart at 761 px and 18 px from the wordmark and "Street map" (a plain word there, as on a phone). The map takes the window's height: 887 px at 768 × 1024, 1,041 px at 820 × 1180, 622 px at 1024 × 768, with nothing below the fold. Under 761 px the phone header is unchanged |
| Play 36 px | 44 px |
| Flat relief softer than the approved story | Every record opens at the map's largest scale (3.2 px a scene unit), where the 1,920 px picture is enlarged 2.4 times (4.7 at twice the density; the phone's 1,280 px picture about 10 times on a 3× phone). The record's map now draws the source relief (`earth.jpg`, 2,560 px) at its own resolution, in 256 px tiles near the record, over the picture. Its coast is drawn again along a smooth edge from the height field's land mask, so the enlarged tile shows no pixel steps and no outline. Measured in Chromium at twice the density, on land away from the route at Bayview: the brightness gradient's 99th percentile 16.4 before, 19.2 after; its mean 2.24 and 2.54 (+13%). What shows is the contour lines and ridges that the 1,920 px picture had lost, and a coast that is sharp without steps. It stays softer than the story's opening screen, whose own picture is drawn near its native scale |
| 3D legend: a white dot for a bus model | In the 3D model the legend shows a small bus in the model's colors (ivory, orange-red, dark glass); the flat map keeps the dot |
| Keep the bus clear of the stop label and the Flat/3D switch | The record is framed in the room that the switch, the zoom, the chip and the legend leave; the stop's name passes over a place that would cover the bus; the chip and legend are obstacles for every tag |

What was tried and not kept, for the relief: a relief shaded again from the
height field (`earth.png` clips 36% of the land at its top value, which would
flatten the high ground); a crisp coast drawn toward one water color (a dark
outline); and only a wider first framing (sharper, but the stop and its bus
lose the close view that Section 20 asked for; the reader can still zoom out).

### Found on the way

The new accessibility scan of the record view (`atlas-record.spec.mjs`, every
state above and a card, four window types) found the record evidence's two
small headings at 4.39 to 1 in the light theme: the site's theme draws
headings at 90% opacity. They are now drawn whole (`record.css`). This was
already so in `9ea8694`.

### What it costs

| | Before | After |
|---|---|---|
| Story, fleet, opening screen | — | No tile, and `relief.json` byte for byte the same (the tile list is its own file). The story's opening screen: 1,168 to 1,169 KB at a desk, 1,146 to 1,148 KB on a phone (the view's script, +1 KB) |
| The plain Replay page | 850 KB | 850 KB |
| A record's flat map, 1440 × 960 | 1,491 KB in all (pictures 284 KB) | 1,577 KB (pictures 364 KB): `detail.json` and 9 tiles, 84 KB together |
| A record's flat map, 390 × 844 | 1,361 KB (pictures 154 KB) | 1,403 KB (pictures 189 KB): 4 tiles and the list, 40 KB |
| A record in the 3D model | 4,395 KB | 4,397 KB (no tile) |
| The repository | — | 84 tiles, 900 KB, from `scripts/atlas_relief.py` (about 7 seconds, `--check` byte for byte) |

Measured on the preview of the real December 4 to 17 data, as sent (text gzip
level 5, pictures and fonts as they are), at Bayview, December 10.

### Tests

| Where | What |
|---|---|
| `tests/reader/view.test.mjs` (5, new) | The status and its limits, the label over the time, the evidence of a record with no time, the map line, the column's lines anchored to the record's second |
| `tests/reader/labels.test.mjs` (+1) | Finding 2 on the navigation owner |
| `tests/reader/portable.test.mjs` (2, new) | Finding 6 |
| `tests/site/atlas-record.spec.mjs` (+10) | Findings 1 to 5, the detail tiles (at most 12, never while scrubbing or playing), the 3D legend, the stop's name clear of the bus and plates, the tablet header from 761 to 1,065 px, and an accessibility scan of the record view with the Tab order around "Back to record" |
| `tests/test_atlas_relief.py` (+3) | The tiles are the source where there is land; pixels away from the coast are the source's; the site check holds each tile to `detail.json` |
| `scripts/check_mutants.py` (+6) | `F2C-*`, each caught |

Earlier expectations changed in `atlas-record.spec.mjs`, each for a change of
wording or place made on purpose: the status ("On time · 1 sec behind
schedule"), the line about another trip (names the record's second), the
bus with no recent report (now the map line), and the untimed evidence (no
row, where the old assertion required the misleading phrase).

On the reviewed code (`9ea8694`, its served files written with
`atlas_scripts.as_served`), the new browser tests fail 20 times; two pass
there too (the stop's name in the fixture did not cover its bus before).

### Not verified

Firefox and Safari, a physical phone, a real graphics card, GitHub's runners
and a deployment with the switch on. The detail tiles were looked at in
Chromium at 1× and 2× density only.


## P2 F3: a departure's record, from the Stops page (handoff section 22)

Davin approved F2 at `79ea717` on December 19, 2026, with Codex's six layout
choices of handoff section 22, and authorized F3 only: one local commit on that
tip, then a stop for independent review. No F4, switch activation, schema
change, production data change, push, merge or deployment.

### What a reader sees (switch on)

The Stops page keeps its layout. Under "Follow a trip", the departure that is
picked has one link: **View record in Replay →**. It is an ordinary link: it
can be copied, and opened in a new tab. The departures table gets no new
column and no new button. The record opens on the flat map at its own second;
the 3D model is one press away there, as for any record. Back returns to the
same departure, at the same place on the page, with the keyboard on the link.

This follows the Stops frame (Figma 4:6): one selected departure, one action
for it, no control on every row. The page itself is still the site's current
Stops page; its redesign after 4:6 is a later phase.

| Address | Opens |
|---|---|
| `stops.html#<stop>` (every old link) | The stop, as before; the newest departure is picked |
| `stops.html?dep=<day>~<trip>~<stop position>#<stop>` | That departure, when the stop has it |
| `…&route=<route ID>` | The route chip, when the stop has that route |
| A route that the stop does not have, or a damaged value | The page's own choice, and the address says it |
| A departure that the list does not have (since the correction round) | Nothing picked; the line says so; the address keeps it |
| `#%` or another part after `#` that cannot be decoded | The first stop (before F3 the page failed to run) |

### What decides a link

- The switch `window.OITD_ATLAS_LINKS` in `site/stops.qmd`, the same switch as
  on the Replay page, off. Off, the page is as it was: the picker names a trip
  (`day|trip`), the address keeps only the stop, and nothing under `atlas/`
  is asked for.
- On, the picker names one departure (`day|trip|stop position`): a loop can
  pass a stop twice (2,919 such day-and-trip pairs in the stop files
  published through December 17, which cover November 20 to December 17). It lists the departures of the trip window (the last 7 days, as
  before) and those of the days that have records (the replay's 14 days).
- A row has a link only when the index has the columns and the mark of
  `views/0.3.0` (`s1`, 8 hex digits), the index marks its day, the row has its
  ninth value as 8 hex digits, and the stop file is this stop's. The link is
  made by the reader's own `stopsLink` from the row as published and the
  stop's ID, then read back with `parseRecordLink`: a link that does not name
  this row's day, trip, stop position and stop is not offered. A legacy row
  (no stop position, no mark) never gets a link.
- Nothing of the replay is read to draw the Stops page: no replay index or day
  file, no record file, no terrain, no 3D model. The Replay page checks the
  record against its own files when it opens it (F1, F2): an expired day or a
  changed record is said there, and Back comes to the departure again.
- The trip action keeps its own window. A departure older than the trip
  tables can be picked for its record; its trip table is not published, and
  the page says "Stop-by-stop trip tables cover the last 7 days." in its
  place. The table's trip buttons are unchanged (the last 7 days).
- An untimed departure has its link. Its name says "untimed", and Replay shows
  the record as scheduled, not timed.

### One change to the Replay page, behind the same switch

Measured on the preview: after a Stops link, the ordinary Replay page showed
for 12 to 14 frames (200 to 440 ms on a local server; longer on a phone
network) before the record view covered it. For a record's address with the
switch on, `site/replay.qmd` now keeps the page body out of sight
(`html.atlas-record-pending`; the navbar stays) from the first paint until
the view is open, or has said that it cannot open; ten seconds at most, so
that a page whose data never comes is not left blank. Nothing changes with
the switch off, or for a trip story's address or the fleet: those are
approved and live as they are, and their own short wait is not changed
here. A test holds that no frame of the ordinary page is drawn before the
view, and that a view whose code cannot load shows the page again with its
line.

### The address and the return

Each pick replaces the step it is on, so the departures picked are not steps
of Back. A new stop is a new step (as before), and it leaves the route and the
departure of the stop before it. The page marks each step it writes
(`history.state.oitdStops`), so Back to such a step keeps its route and
departure. A followed link (not a new tab) records the departure and the
page's place (`history.state.oitdStopsReturn`). Back or Forward to that step
(`back_forward`) picks the departure again, puts the keyboard on the link,
and scrolls to the same place once the page is tall enough (at most about two
seconds), or brings the link into view. A page that the browser kept whole
(back-forward cache) gets the keyboard back on the link. A reload is not a
return: it keeps the departure, not the focus.

### Changes from the design frame, on purpose

| Change | Reason, or the other way |
|---|---|
| The link is under the picker, not an arrow in a table row | The page's selected departure is the picker's; a row's arrow would be a column of controls (section 22: "avoid a column of repeated buttons"). The other way: mark the picked row in the departures table too |
| The link keeps the site's link style (teal, underlined), not the frame's "See the route →" ink | The page is not yet on the Atlas look; one link style on the page |
| "Follow a trip" keeps its label, though with the switch on it also lists departures that only have a record | Decided in handoff section 23: "Pick a departure" with the switch on (the correction round) |
| The address names the page's own departure even before the reader picks one | Simple and exact: a copied address shows what the copier saw. The other way: write `dep` only after a pick |
| No "back to Stops" control in Replay | Back is the way home; a new control in the approved Replay view needs a review of its own |
| The trip story's and the fleet's own short wait before the view is not changed | They are approved and live; the same rule could cover them in a later step |

### Found on the way

- In an Observable cell, a bare global such as `scrollY` or `innerHeight` is
  read once, when the cell is defined. The first build saved the page's place
  as 0 every time. The code uses `window.scrollY` and `window.innerHeight`.
- Back between two steps of the page whose query strings differ is a
  `popstate` with no `hashchange` in Chromium. With the switch on, the stop
  picker follows `popstate` too.
- `#%` made the stop picker throw, and every cell under it failed. Fixed in
  both paths (the only change to the page with the switch off).

### Tests

| Where | What |
|---|---|
| `tests/site/atlas-stops.spec.mjs` (14 tests; 40 runs on four window types, each test where it applies) | The switch off; legacy files; one ordinary link from `stopsLink`, 44 px, a new tab, nothing of the replay read; no link for a missing mark, an unmarked day, a mark that is not 8 hex, another version, another stop's file, another column shape; the trip window (a bad mark on an older day is not offered); the address through a deep link, a reload, Back and Forward, and a new stop (its route filter not carried over); damaged addresses; the round trip by keyboard and touch (place, focus, Forward, reload); untimed; an expired day and a changed record; a stop passed twice; the keyboard path, the focus ring and the accessibility scan; Replay: no frame of the ordinary page before a record's view, the switch off and a story unchanged, a view whose code cannot load |
| Fault runs (scratch, `faults.py` in the evidence) | 14 faults in `site/stops.qmd`, each put back the wrong way, rendered, and caught by these tests |

### Not verified

Firefox, Safari, a physical phone, GitHub's runners, and a deployment with the
switch on. The tests serve the fixture states that E's build wrote; the real
December 4 to 17 data was checked in the preview (every link of 1,858
departures at all 119 stops, and the round trip at four window types).

## P2 F3 correction round (handoff section 23)

Codex's review of `d32b276` (handoff section 23) held F3 for one focused
correction: three selection errors, each reproduced in Chrome and Firefox on
Windows. Davin approved the design decisions of section 23 ("Pick a
departure", the visible service date, the refined Replay transition) and
authorized the correction round only: no F4, feature activation, schema
change, production data change, push, merge or deployment.

### Reproduced first

Codex's kit (`P2-F3-review-d32b276.zip`) on the untouched F3 preview, rebuilt
here byte for byte from `d32b276`, in Chromium (Firefox cannot be installed
here): `paths` 4 of 7, with the three failures and the same values as Codex's
logs; `pick` opened Clinton Ferry Terminal after Bayview was picked, and the
December 9 and 10 options read the same; `paint` showed no status line and a
late record over the page after the ten-second release; `verified` 9 of 9;
the data sweep 31,750 links.

### The three failures: causes and corrections

| Failure | Cause | Correction |
|---|---|---|
| 1. A stale action while the stop changes | The page keeps a cell's old output until its new value arrives, so the picker and link of the stop before stayed while the new stop's file was read. Found here as well: the stop picker's own `input` event, sent just before `change`, reached the Observable view as the old stop picked again, and the old stop was drawn once more a frame after the new one was asked for, with its link and its address writer | On a new stop, `retireDeparture()` disables the departure picker and takes the link out of the page at once ("Loading departures…"), so a press, a copy or a new tab cannot open it. The select's own `input` stops at the select (switch on). A drawing for a stop that is no longer the picked one is drawn retired, writes no address, and its link, if pressed, is taken away instead of followed (`stopStill`). A stop file that cannot be read says so, with Try again |
| 2. Back to a step that began without a stop | The address writer left the default stop unnamed, and the stop picker ignored an address with no stop | The writer always names the stop with the departure, also for an address with no stop or a damaged one; an address that names no stop that the list has shows the first stop, as a fresh opening does, so Back, Forward and a reload agree (switch on) |
| 3. A failed reader load changed a dated request | The picker listed a departure older than the trip window only once the reader had loaded; without it, the asked departure was missing and the newest was written in its place | Which rows are listed is decided by the stop file alone (day and mark). A reader that cannot be loaded withholds the link: "The link to this record could not be loaded. Check your connection, then Try again." (a reload, which keeps the departure). A departure that the address names but the list does not have is not replaced: nothing is picked ("No departure picked"), the line says "The departure in this address is not in this list.", and the address keeps it until the reader picks one. A date that is not a real calendar date is a damaged value, as before |

### Design decisions of section 23

- **"Pick a departure"** is the picker's label with the switch on, and the
  instruction under the departures table names it.
- **The service day beside the action:** "View record in Replay · Dec 10 →".
  The short month keeps the line on one line at 320 pixels with any month
  (measured on the real preview: the long form "December 10" wraps at 320 and
  360 pixels; "Sep 30", the widest short form, takes 266 of 269 pixels). The
  accessible name starts with the same words, then gives the whole date: "View
  record in Replay · Dec 10: the 6:55 AM departure on December 10, 2026, Route
  60, trip 1155532".
- **The initial selection is shareable with its stop**, and Back stays the way
  home; the story and fleet openings are unchanged.
- **The record opening:** the page body stays out of sight for a record's
  address (switch on). After 300 ms a status line says "Opening stop record…"
  until the view's own loading screen is up. Ten seconds at most: if the view
  has not put its loading screen up by then, the opening is given up, as Back
  gives it up, so nothing that arrives later takes the page over. The address
  becomes the page's own, and the line under the 3D button says "The stop
  record did not open within 10 seconds. Check your connection, then Try
  again." (Try again opens the record's address once more). A view whose
  loading screen is up has its own Cancel and is left to finish.

### Found on the way

- **The stop select's own `input` event** (failure 1 above): it reached the
  Observable view as the old stop picked again, so the old stop was drawn
  once more, a frame after the new one was asked for. This was a second way
  for the stale link to come back, and the reason the guards for a stale
  drawing exist.
- **A dark-on-dark Try again.** Quarto adds `btn-quarto` (which gives the
  button its readable fill) only to buttons in the rendered page and in cells.
  The Replay line's Try again is made by the page's plain script, after that
  step, so in the dark theme its text was 1.5 to 1 against the page. It now
  has the class, as every other Try again; a test checks 4.5 to 1 in the dark
  theme (it fails without the class).
- **Not changed, for review:** while a new stop's file is read, the rest of
  the page under the stop picker (chart, summary, trip table) still shows the
  stop before, as it always has. It offers no record action. Dimming it would
  be a new visible state, so it is left for Codex's design review.

### Changes from the scratch trial, on purpose

| Trial | Here | Reason |
|---|---|---|
| "View record in Replay · December 10" | "· Dec 10" | One line at 320 px with any month |
| "Replay couldn't load. Reload this page to try again." | The site's failure sentence with a Try again button | One wording for a failed load across the site (`lib.errorNote`) |
| No change for an unlisted departure | Nothing picked, said, the address kept | Section 23: "Avoid silently substituting another record" |
| Release at ten seconds only | The opening is given up at ten seconds, with Try again | Section 23: "guard against a late result overriding newer intent" |

### Earlier expectations changed

Each changed on purpose, in `tests/site/atlas-stops.spec.mjs`: the link's text
and accessible name (the day); a departure that is not a row is no longer
replaced by the newest (two tests); an address with no stop now names the
first stop.

### Tests

| Where | What |
|---|---|
| `tests/site/atlas-stops.spec.mjs`, 7 new tests (and three earlier tests changed, above) | A new stop on its way: no link of the stop before anywhere, the picker disabled, a press where the link stood opens nothing, rapid changes end on the last stop, a late file changes nothing, a link drawn for a stop no longer picked is not followed; Back before the new stop arrives; a stop file that cannot be read, then Try again. An address with no stop, a damaged one, and one that loses its stop: Back, Forward and a reload. A reader that cannot be loaded, then Try again; an unlisted departure. The link at 320 px. Replay: the status line, a slow opening, Back while it opens, the time limit with Try again and a late answer, a view still loading its code given up, a view whose loading screen is up left to finish |
| The same file on `d32b276` | Every new test fails in each window type where it runs, at its own assertion: the old link still in the page, the stop not written, the departure asked for replaced, no status line (23 failed runs) |
| Fault runs (scratch, `faults.py` in the evidence) | 39 faults in `site/stops.qmd` and `site/replay.qmd` (F3's 14 and 25 new), each rendered and run: all caught. Two guards are second layers behind the select fix (a stale drawing drawn retired, and writing no address): alone they cannot be reached, so they were run as pairs with the select fault on a phone, and each pair was caught. The first run left 5 faults uncaught; each was a gap in the tests, closed before the final runs (the old stop drawn again, read as a second request for its file; the history record of a stop written once; the visible "No departure picked"; a view that has read the record address and waits for its stylesheet) |

### Not verified

Firefox and Safari, a physical phone, GitHub's runners, and a deployment with
the switch on. The tests run in Chromium on the fixture states; the real
December 4 to 17 data was checked in the preview with Codex's kit.

## P2 F3 follow-up (handoff section 24)

Codex's review of `cf4deba` (handoff section 24) accepted the F3 corrections
and asked for one bounded follow-up before F4, with the switch on:

- **A stop file that cannot be read.** The page kept nothing of the
  selection: the address lost its route, the chart said that no departure
  had been timed, and Try again showed all routes. Now a failed read
  (`stopFailed` in `site/stops.qmd`: no file came and the read failed) writes
  nothing to the address and makes no claim from the missing rows. The
  departure picker's failure line with Try again is the one message. After
  Try again the address, route, departure, link and figures equal a clean
  opening.
- **A new stop on its way.** The stop before's summary, chart with its route
  chips, trip table and departures table stay in place (no layout shift) but
  are hidden and inert (`data-stop-wait`, `aria-busy`), with one "Loading
  departures…" status. The stop picker and the directory stay usable. The
  parts are shown again on the picked stop's file, on its failure, and on Back.

Tests: two in `tests/site/atlas-stops.spec.mjs` ("a stop file that cannot be
read keeps the route…", "a new stop on its way: the stop before's figures…"),
each failing on `cf4deba`. Codex's probe on the preview: A to D pass.

## P2 A1: one status by the stop control (handoff sections 25 and 26)

With record links on, a stop change leaves nothing of the stop before
readable: the departure picker is disabled and names no departure
(`clearDeparture` in `site/stops.qmd`), and its link line is empty. One
status line, `#stop-status` (`role="status"`), sits by the stop control: over
the hidden summary while the stop loads ("Loading departures…"), and in the
summary's empty place, with Try again, when the stop's file cannot be read
(`stopStatus`). It is the only loading or failure message for the stop. Focus
stays on the stop control; the address keeps the stop, the route and the
departure. Test: "A1: while a stop loads…" in `tests/site/atlas-stops.spec.mjs`.


## P4, P5 and P8: one second, the routes' own failure, and the way back (December 26)

- **A camera changes the view only** (Figma 40:114, 39:38 to 39:43). "Ride
  along" no longer starts the clock. Overview, Follow and Ride keep the bus,
  the stop, the second, the pause and the address's time; Play moves the time.
  This replaces P1's rule that a ride starts on its own when motion is welcome.
  A ride still holds the speed at 30x or less.
- **Trip evidence opens with the picked stop** (55:1334 to 55:1426): its exact
  time and result, then how the delay changed since the timetable stop before
  it. Both ends are the story's published stop records. If either time is
  missing the change is "unknown". The time past the 5-minute limit is a
  separate figure. No cause is given, nor a place where the limit was passed.
  The title and Close stay in reach, and the dialog no longer scrolls sideways
  on a phone (the table does, in its own box).
- **The Overview's route lines wait, fail and come back on their own** (48:950
  to 48:1449). The relief, the figure, its counts and the page's layout stay.
  One plate at the top of the map says "Loading the routes…" or "No route
  lines · Explore routes →". "Try again" (not in the frames) asks only for the
  parts that did not come, and so does a connection that is back. A screen
  reader hears each state once. Before the picture is there, "Loading the
  island map…" stands in its place (31:1043).
- **Compare keeps the reader's place** when the tracking page is left by Back
  or by its own link: the tab, the link at the same height, and the focus on
  it. The place is kept in the history entry, and for the link in the tab's
  session storage, used once.

Not in the frames, so extrapolated: the map's plate at 320 and 1440 pixels,
"Try again", and the evidence card inside the dialog. The dialog writes "AM" as
the rest of the evidence does (the frames: "am").

## P7 and P8: the days in view on a phone, and a reader who moves first (December 27)

- **Trends follows its phone and tablet frames more closely** (Figma 20:40,
  20:347, 20:576, 20:1140 dark; 4:8 at a desk). The two views are words over a
  line, as Compare's tabs are. The way to the hour with the most late
  departures is one line, in ink, and says that it counts departures. Below a
  desk the bars are low, an hour's cell is 42 pixels high, and the rate stands
  on a line of its own.
- **The days in view** name a month once: "Dec 17 – 21", and "Nov 28 – Dec 3"
  over two. An arrow never leaves its word. Below 360 pixels the dates stand
  over the two buttons, as the creative brief of December 26 asks; frame 20:347
  has them between the buttons.
- **Kept from before, unlike the frames:** both arrows also at an end, the
  lines at 75, 50 and 25% at a desk, "All day" in place of 0%, the longer
  wording of the counts, and no month in the first column.
- **Compare does not pull a reader back.** On the way back from the tracking
  page a load that ended after the reader had scrolled still put the link in
  its old place (300 pixels in the measured case). The reader's move now ends
  it. Test: "a reader who scrolls before Compare has loaded again".


## P2: a stop record survives a part that does not load (December 29)

DUE-136 and DUE-135. A stop record's address names one record. Until now two
failures lost it: without the record's code the view showed an empty fleet and
offered another day, and without the map the view closed and took the record out
of the address.

- **The record's code does not load** (`drawLost` in `atlas.js`; Figma 71:4204
  to 71:4318). The view shows what the link names (trip, stop position, stop ID,
  date), read from the address and shown as the request, not as a checked record.
  Try again asks for the same record without a reload. The one other link is the
  replay of the same day, and only while the replay holds it. Its styles are in
  `lost.css`, asked for with the record: `record.css` may be what is missing.
- **The map does not load** (`noWorld`, `drawMapless`; Figma 70:6434 to
  70:6701). The record is still read and checked. Its times and its evidence
  stay, and "Try the map again" asks for the map only. When it comes, the bus
  and the stop are placed again by its projection, at the same second. The
  slider and "Whole day" wait for a map.
- **A 3D model that does not load** gives way to the flat map, with Try again.
- **A failure that a browser remembers.** An import that failed inside another
  one can stay failed for the life of the page, so the record reader is fetched
  before anything imports it. After three failed tries the button loads the page
  again at the same address.
- **Back from a departure to its hour on Trends** (Figma 63:1643 to 63:1768).
  The departure's link comes back at the same height with the focus, not the
  hour's heading. A reader who moves first keeps their place.
- **The view's own code does not load** (`host.js`, `replay.qmd`): the page
  under it offers the same record again. This one is a new load of the page.
- **The flat map does not load beside a 3D model**: the note has Try again.
- **Words.** A bus is held as soon as it cannot be placed between two reports,
  not after 2 minutes, so the legend now says "held at the last GPS report".
  About shows both cases (`about.js`, Figma 72:4304 to 72:4493): reports up to 2 minutes
  apart on the same trip, and removal after 5 minutes. The 3D model is 3.27 MB
  as sent (text compressed), so both pages say "about 3.3 MB". "Data & docs"
  opens `docs.html`, as on every other page.

Tests: `tests/site/atlas-recovery.spec.mjs`. The words are checked against the
clock's own limits, the files' sizes and the site's menu, so they cannot drift
apart again. No timing rule, published figure or address changed.

## P7: Trends and its hour, closer to the frames, and at twice the text size (December 29)

Figma 4:8 at a desk; 20:40, 20:347, 20:576 and 20:1140 for the hours; 63:1643 to
63:1768 and 78:4570, 78:4709 for the hour; 74:4364 to 74:4439 and 75:4413,
75:4545 for large text.

- **The bars** are taller at a desk and stand on a scale from 0 to 100%. A day
  without service is an empty column with its words, no longer hatched. The month
  of the first day in view stands beside the dates, so a phone always shows it.
  The good band has the teal of the bars. Under a rule: what a number means, the
  legend, and "Compare routes".
- **The hour** leads with its late departures out of those timed, then one bar and
  its four parts. A picked stop has its own heading and its own count ("4 of 16
  timed departures ran late"), never the hour's. Its departures follow the list
  at once; on a phone the map comes after them.
- **Columns that have no room give their words to the line under the time**: the
  stop on a phone, and the route too when a phone's text is much larger.
- **Large text.** Quarto's page grid keeps 500 pixels for the text and side
  columns that grow with it, which widened the page by 69 pixels at 768. Below
  992 pixels Trends now uses the grid's own phone form. The stop list's counts go
  under a name that needs the width. The day columns are at least 2.1 times the
  text size wide, so fewer days show. The tests use twice the page's root size,
  which stands in for a reader's own setting and is not a browser's zoom.
- **Hover and focus.** Quarto's hover color for buttons left the two views' words
  at a low contrast. They now stay ink.

### Davin's seven decisions on Trends (December 29)

- **The daily bars lead at a desk.** They are close to 400 pixels tall, as in 4:8,
  with the months by name under the dates. "Every hour of each day" opens the
  hours under them, in the same columns. `?hours=open` or an address with an hour
  opens them too, and Back keeps them as they were. A phone still opens on the
  hours (20:40).
- **The later charts are three closed lines**: "Which hours repeat each week?", "Is
  it getting better or worse?" and "Which routes run best?". Each keeps its old
  address and its buttons. An address with its name or a period opens it.
- **Short words stay in view**: the result and its counts, the key and the note
  that these are estimates. The longer rules are in "How to read these numbers".
- **A phone 390 pixels wide shows seven days.** With text at twice its size, 320
  pixels shows three. A day's target never gets smaller to fit more days.
- **An hour leads with late out of timed.** The next line gives timed out of
  scheduled, and untimed. An hour with nothing timed says so and has no share.
- **Shares keep one decimal.** Exact seconds stay in the departures and records.
- **The keyboard follows the eye.** From 992 pixels the map comes before the
  departures in both orders, and below that after them. No `tabindex` is
  positive. The order of the page itself changes at that width.
- **"Sort by" replaces the hidden column headers.** It appears only where columns
  have given way, so a list can be sorted by route at any text size.

Late counts have their own scale, in round numbers, and say that busier days can
have more late departures.

Changes from the frames: the closed lines and "Every hour of each day" have a
border, so they read as controls, and the desk keeps "Hour with the most late
departures" as a quiet link.

## P5: Routes, closer to the frames, and an honest choice of days (December 29)

Figma 4:4 and 4:7 at a desk; 32:606, 32:962 and 32:1041 below it; 65:1952 and
65:2358 for one Sunday; 65:2863, 67:2786 and 68:3122 for what is missing; 79:4688,
79:4751, 79:4824 and 79:4906 for large text.

- **All routes** is the two-column index of 4:7 at a desk, with the network under
  it. The lowest share comes first, as in 32:606 and 68:3122. Each row gives timed
  departures out of scheduled. A phone and a tablet open on six routes, then "Show
  all 17 routes".
- **One route** has two parts under separate rules. The first counts the whole
  route. The second counts the stops of one direction, and each stop gives its own
  timed departures. Below a desk the map stands between the two, in the keyboard's
  order too.
- **Days.** When one Sunday is the whole period, "Sundays" lists the same stops as
  "All days", also when a file has no counts by day. A period without weekdays says
  so, and "Show all days" returns to the same direction. Where other days are mixed
  in and a stop has no counts by day, the page says that it cannot separate them.
- **Small samples.** A stop with fewer than 10 timed departures has no share. Ten
  blocks show how many it has.
- **An empty filter** takes the accent off the map, gives the range of the rated
  routes, and offers all of them.
- **Menus** replace the rows of buttons for days and groups.

Changes from the frames: the map stays on the all-routes page at a desk (4:7 has
none), because each of its lines is a link. The place among the other routes stays
under the stops. A direction has the names of its first and last stops, since the
feed gives no "northbound". The dot chart of 65:2863 is not built.

`lib.js` and `routes-screen.js` are now served without their comment lines, like
`map.js`, so that the page stays inside its recorded size.

## P3: the shared header, finished (December 29)

Figma 87:5462, 87:5472, 87:5509, 87:5546, 87:5636 and 87:5687, the controls of
27:173, and 79:4688 for large text.

- **The controls are words**: "Theme", and "Menu" or "Close". Each is at least 44
  pixels in both directions. Each has a name that holds its word, and says its
  state to a screen reader ("Dark theme", on or off; "Menu", expanded or not).
- **The open menu** has a row of 54 pixels for each section. The open page has a
  band, an accent line and the word "Current". The collector's state and "Data
  quality" close the list. Escape closes it and returns the keyboard to "Menu".
- **One row at every width**, also at 320 pixels with text at twice its size. The
  header's own words stop growing at a share of the window's width, as in 79:4688.
  A browser's zoom still enlarges them. Where the row has no room, Replay stays in
  the menu and Theme becomes its last row.
- **At a desk** the sections spread out as in 87:5690, over a 4-pixel accent line.
  The collector's state is a plain link beside its dot.

Changes from the frames: the collector's words stay ("Collecting", the last day of
the figures), where the frames have only "Collector". The header is 75 pixels
high, not 76, for an older limit in the tests. Pages that have the Replay link in
the header keep it beside Theme on a phone.

Tests: `tests/site/header.spec.mjs`.

## P6: Stops, closer to the frames (December 29)

Figma 4:6 and 69:3512 at a desk; 25:115 and 25:207 below it; 68:4076, 75:4492 and
94:5848 for the ways on and for large text.

- **At a desk** the stop, its share, its counts and its hours stand on the left.
  "Pick a departure", its one link and the board stand on the right (69:3512).
  Below a desk the same parts follow each other in the page's own order.
- **The figure** has its counts under it, then one bar with the share of early, on
  time and late at its own end. The colors are those of Trends and Routes.
- **The board** writes a late result in the accent. The picked row stays in view
  when the rows change their height.
- **Large text.** The 69-pixel overflow at 768 is gone. On a narrow board the
  difference, and the route where a stop has several, stand under the time.
- **The ways on**: the route shown, and every stop. "Browse all stops" keeps the
  address, so the stop and the departure stay picked.

What a pick does has not changed: the stop, the route, the departure, the record
link, the address, Back and Try again are the code of F3 and F4.

Changes from the frames: the board keeps its two arrows and its "Timed from"
column. The picked row has a line at its left and no arrow, because its link is
under the picker. The routes stay as buttons. The hours are not in the frames.

## P4: the Overview's opening, what was missing (December 29)

Figma 4:3, 4:18, 31:975 and 31:1211; 65:3490, 65:3680 and 65:3840 for two schedules.

- **Two schedules.** When the days of the figure have more than one timetable, a line
  beside it says so. It opens to the first day of the newest schedule and the figure
  of its own days. The two periods differ in length and in days of the week, so the
  page never sets one against the other.
- **The way into the story** has one sentence with its date: "On December 14, 2026,
  one Route 1 bus left Coupeville with eleven seconds to spare."
- **At a desk** a last line gives the on-time window and the way to the methods (4:3).
- **Large text.** The 69-pixel overflow at 768 is gone. At 320 the figure, its parts
  and the button are whole.

The composition, the figure, its counts and its days have not changed.
`scripts/prerender.py` prints the same lines, so nothing moves when the page runs.

## P8: Compare, the tabs and the two route screens (December 29)

Figma 4:9, 69:4647, 69:4957 and 24:687 for the routes; 24:210 and 24:388 for two
routes; 16:39, 16:106, 62:2108, 62:2140, 62:2148 and 80:4916 for other agencies.

- **Tabs.** All three are whole at 320 pixels. With text at twice its size they are
  a list, and the up and down arrows move in it too.
- **Our routes** and **Two routes** have a line over the title with the days that
  they cover. The other agencies keep "Same weekdays / Same hours", since each
  agency has its own samples.
- **Our routes**: a short sentence, the chart, then "How to read this chart". On a
  phone the share of the picked route leads its panel.
- **Two routes** stand side by side on a phone too. The hours have the page's
  width. A route with too few timed departures has no share, and then the two are
  not compared.
- **The tracking check** is one bordered link (62:2108). It gives no result.

The screen of the other agencies already followed 16:39 and 16:106: its figures,
ranges, scale and order have not changed.

Changes from the frames: marks keep the shape of their on-time band, as in 24:687.
The second chart, by service day, the map of both routes and the ranking stay.

## P2: from one map of the story to the next (December 30)

Figma 4:5, 4:19, 39:38 to 39:43 and the interaction study 40:114: "Fly down only on
request. Preserve the selected second. With reduced motion, cut straight to the new
view." Follow bus, Next stop and Ride along already eased. Two changes of the map
were cuts, and the bus jumped to another place of the window:

- **The opening screen to the full replay.** The full map now starts at the opening
  screen's scale, with the bus at the same place of the window. The camera then
  moves to the whole route in 0.8 seconds. At a desk the two maps have nearly one
  scale, so the bus hardly moves.
- **The flat map to the 3D model.** The model starts from above, at the flat map's
  scale and with the bus at the same place. It then tilts and goes down to the view
  that was asked for in 1.6 seconds. When the reader followed the bus, that is the bus.

What holds:

- Only the camera moves. The second, the pause, the stop and the address stay.
- With reduced motion the new map is simply there. So it is for Back, Forward, a
  reload, an address, and the flat map that takes over when the 3D model stops.
- The wheel, a finger, the arrow keys or another camera ends the move, and the reader has
  the map from where it is.
- The 3D model still loads only when a reader asks. Without WebGL the flat map says
  so and keeps working.
- On a phone the full map had one frame in the wrong size before its own. It is now
  drawn again before the browser shows it.
- No file is added, and the full replay still asks for no code of its own. The first
  opening of a story stays inside its 60 KB of script, with almost nothing to spare. The
  room came from two unused functions, one repeated rule, and a rule of the 3D camera
  that now loads with the 3D model.

**On a tablet** (761 to 1,050 pixels wide) the full replay's controls lay over each other:
the date under the map's type, Follow bus under the legend, and "Oak Harbor" cut at
the rail. The legend and the scale now stand over the camera buttons, and the notes at
the foot have the window's width. Up to 980 pixels the controls along the top stand in
two rows, with the view's own messages under them.

**From the 3D model back to the flat map** (EXTRA-V13). The camera first rises until it
looks straight down, at about the flat map's scale. The flat map then takes over with
the bus at the same place of the window, and moves to its own view.

- The rise is in `site/atlas/scene.js`, which loads only with the 3D model. The first
  opening of a story did not grow.
- A hand on the map ends the rise, and the flat map comes at once. The 3D model asked
  for again keeps it, and the camera goes back.
- A flat map that cannot be loaded leaves the 3D model as it was. With reduced motion, by
  Back, by an address, or when the 3D model stops, the flat map is simply there.
- On a phone the map's box takes its size a moment after the change. A move on its
  way is worked out again for the new box, so the bus does not step back.

Not changed: "Full replay" back to the opening screen is a cut. The opening screen has
one framing, and nothing in it eases. The tests are `tests/site/atlas-motion.spec.mjs`.

## P9: the hub and the first four research pages, under the first screen (December 30)

Figma 4:10, 4:11, 4:13 to 4:15; 28:173 to 28:538 and 30:335 to 30:384. The first
screens already followed the frames. The parts under them had no frame and had not
been finished:

- **Hub on a phone** (30:335): the names lead, without numbers, and a last line says
  the day that the data runs through.
- **Tables of long text.** On a phone a file's name broke letter by letter, and an
  alert's text one word to a line. Each row is now a short block
  (`charts.table({stack: true})`). The headers stay, and still sort.
- **Charts.** The six labels under each prediction chart no longer run into each other.
- **The SQL example** is whole on a phone.
- **Data quality** opens its report with the day's grades. The checks of our own work
  follow them.
- **The catalog** on Download data is a ledger: the table at the left, its file at
  the right. A month on a phone follows 28:503.
- **Folded sections** have their mark at the right end. It hung over the rule at the left.
- **Text at twice its size** at 320 pixels fits on these pages. Download data was 213
  pixels too wide.

Every address, heading, link, file and note is still there. One word changed: the note
under the checks says "The grades above", since the grades now come first.

The phone's section list became one closed menu later the same day (below).

## P9: the long pages (December 30)

Figma 4:12, 4:16, 4:17 and 4:22, and 29:263 to 29:628. The first screens followed the
frames. The bodies under them have no frame. They are up to 117,000 pixels long on a
phone, and their text is unchanged:

- **The list of sections** stays at the top of the window on a phone and a tablet. A
  choice closes it, and the part stands under it. Methods lists the parts of its
  sections too.
- **The correction log** gives each change its date and version at the left, the
  problem across, and the figures before and after side by side. In five equal
  columns, a sentence had stood one word to a line.
- **The tables** of Methods and the Codebook give a name its own width and the
  meaning the rest. On a phone each row is a name over its meaning.
- **The glossary** at a desk has the term at the left and its meaning beside it.
- **Text at twice its size** at 320 pixels fits on all of these pages and on the
  monthly report.

The tables keep their headers and their roles for a screen reader.

## P9: what changed in tracking, and what can be checked (December 30)

Figma 65:3840, and 65:3974 to 65:4271 (the first day of a new schedule); 42:384 and
42:354 (the comparison that is not shown yet).

- **"What changed in tracking?"** is in the Overview's line about two schedules, as in
  65:3840. It opens "When the schedule changes" on Data quality. The brief calls it
  content for an existing page, not a page of its own. Back finds the line open, with
  the keyboard on the link.
- **The figures** are for the newest schedule's first day: the share timed, the
  matched stop names, and the reasons for each missing time. They come from
  `ontime/daily.csv`, `quality/daily.csv` and `ontime/headline.json`. The reasons are
  drawn only when they add up to the departures without a time.
- **No cause is given.** The page says that we do not know whether the schedule
  changed how many departures we could time.
- **"How accurate is our tracking?"** still shows no comparison with Island Transit's
  log. The first screen of 42:39 has figures from a match that is not verified, so it is
  not built. A new part, "What can we check today?", leads to the checks, the share
  timed, the schedule change and the correction log.

- **An address that names a part** now opens at it on every research page. The charts
  above had taken their size after the browser went there. The correction log had
  opened 749 pixels too low at a desk. The page lets go when the reader does anything.

One difference from 65:4271: "Usually 92.9% over five similar days" is not shown. No
published file keeps that figure once the day has passed. The page gives the share for
the days of the Overview's figure instead.

## P9: the section menu on a phone and a tablet (December 30)

Figma 27:173, 28:173, 28:200, 28:227 and 30:531. Davin approved it, with new tests in
place of the two that held the row of links.

- **One closed menu** names the open page. It opens to all eight pages, and the open
  page says "Current". On a tablet it stands beside the search.
- **Keyboard.** Enter and Space open it, and the links follow it. Escape closes it and gives
  the focus back. Back from a page that the menu opened finds it closed, with the
  keyboard on it.
- **One list of links.** The desk's list, the menu and the row are the same links. A
  small script beside them makes the menu before the page is drawn, so nothing moves.
  Without scripts the row of links stays.
- **A named part** stands clear of the site's header and the list of sections, by a new
  address and by a jump inside the page. The header had covered the start of a part on
  Predictions.

## Errors, empty states and old controls on the rider pages (December 30)

Overview, Routes, Stops, Trends, Compare and Replay were opened at 390 and 1440
pixels, once with their files and once with every data file refused. Only the
gaps found that way were changed. Frames: 65:3108, 65:3162 and 66:2911.

- **A part that did not load** is a plain sentence with "Try again →" on its own
  line, 44 pixels high (`lib.errorNote`). It was slanted gray text with a small
  dark button inside the sentence. Where a sentence goes on after the button, as
  in the Stops status line, the button reads as a link and the words are as before.
- **Routes:** the network's message has its Try again. The button was missing
  before. The message keeps the page's margin on a phone.
- **Stops:** when the list of stops does not come, the page says so once, where a
  stop is picked. The two parts about one stop are left out. The page no longer
  says "No trip from the last 7 days to follow" when files failed.
- **Compare:** an empty route list is not shown.
- **Controls:** corners are 3 pixels, a folded section has its + or – at the right
  on every page, and chips, period buttons and the search box are 44 pixels high
  for a finger. Before, folds had the browser's triangle outside the research pages.

The site says "couldn't load", as the frames do, and no longer tells the reader to
check the connection: a page cannot know that the connection was the cause.

**From Stops to Replay and back** (EXTRA-V16):

- Every failure on the way has the same line and "Try again →" button.
- Try again on Stops loads the page anew. The keyboard then comes back to the stop
  picker, to the record's link, or to Try again if it failed once more.
- When a record takes over 10 seconds, the page comes to the message and the keyboard
  is on Try again. On a phone the message was below the first screen.
- In Replay, a card and a notice together made the record's column longer than its row,
  and Play lay over the foot. The row now grows and the map keeps its size.
- A stop whose departures did not come leaves no blank area and no empty heading.

On a slow phone Compare and Stops moved while they loaded (layout shift 0.10 and
0.07), because the space held for the chart and for the stop list was not their
real size. Both are now 0.01, and a test loads them on a processor six times slower.

**A stop that waits or fails** (EXTRA-V17; 25:299, 25:314): "Loading departures…" and
the failure stand in the same box at the same place. Under the failure come what is
still selected, a full-width Try again, and Browse all stops. The frame's "Check your
connection" is left out, and a departure is named only when the address holds one.

**The plain Replay page's controls** (EXTRA-V18): replaced later that day by the page's
own frames, below.

## Chart text, map names and widths between the frames (December 30)

The frames draw 390, 768 and 1440 pixels. The pages were measured at widths from
480 to 1280 and at 200% zoom on a 1440-pixel window (720 pixels at two device
pixels each). Frames: 4:3, 4:13 and 65:3420.

- **Typeface.** Every chart drawn by Plot used the device's own font. They now use
  DM Sans, as the frames do (`svg[class^="plot-"]` in `_components.scss`).
- **Place names on the island maps** are 15 pixels on the frame's 840-pixel map.
  From 992 to about 1280 pixels the map is narrower, and they shrank to 8 pixels.
  `network.js` now measures the map and keeps them at 12 pixels or more (`--ov-n`).
  At 992 to 1159 pixels the map's key is smaller, so that it leaves Freeland free.
- **Compare** names every route from 480 pixels of chart up. At 1024 pixels only the
  picked route had its name.
- **Axis titles** stand clear of the top number on Compare, Predictions, Stops and
  Trends. Each of these charts is 12 pixels taller, so the bars keep their height.

## P2: the plain Replay page's first screen, and map tips (December 30, PM)

**The clock, the buses and the map come first** (Figma 111:6196, 111:6575, 111:6457,
111:6339; 108:6133 to 108:6233 with large text; states 118:6709 to 119:6810). The long
text before the controls moved under the list, to "About this replay".

- Three layouts by the page's width in its text's size (a container query in rem), so
  that doubled text takes the narrower one: `desk`, `side` (a tablet) and `stack`.
  `--layout` names the one in use. `tabOrder` in `replay.qmd` then puts the parts in the
  same order in the page, so that the Tab key follows the picture: at a desk the day,
  the speed, the slider, Play, the map; on a phone the map, Play, the slider, the day,
  the speed.
- The four counts are also the map's key. They, the map and the table read one list.
- The speed is a control of its own now, so another day keeps it.
- No positions at a time is said as that, not as "no bus was out". One bus is named.
- A day that takes over 0.3 seconds says that it is loading. A day that does not come
  leaves its date, the sentence and Try again over the day's box, without an empty map
  on a phone. An address with a day that has left the replay says so at the top.
- The day select's own "input" event drew the old day once more before the new one
  (as on Stops); it no longer does.

Not as the frames draw it: the clock says "8:00 AM", as everywhere on the site; early
buses keep their shape at zero; the street tiles, their credits, the zoom buttons and
the line on the 3D view's size stay; the map has no caption of its own; with large text
the map stands before the controls, as at the usual size.

**A map tip can be reached** (DUE-104, `holdTip` in `map.js`): a tip stays while the
pointer crosses onto it, and goes 0.3 seconds after the pointer has left both. A route's
tip waits where the pointer met the line, and moves when the pointer is 140 pixels
along. Escape closes it, and no other tip opens until the pointer moves. Picking another
route closes it. On a touch screen nothing changed.

The home page's list of routes moved from `map.js` to `scorecard.js`, so that Routes and
Replay no longer load it. Routes is smaller than before the change by about 650 bytes.

Tests: `tests/site/replay-screen.spec.mjs`.

## P2 and P6: what is picked, whole, and two audit findings (December 30)

**A select box shows the whole of what is picked** (Figma 105:5842, 105:5875, 105:5908,
106:5887, 106:5971, 107:5969, 108:5977, 108:6029, 112:6449, 115:6528; EXTRA-V20,
DUE-137). `wholeSelect` (`site/select.js`) measures whether the picked words fit. When
they do not, or the text is 125% or larger, the box draws them once, on as many lines as
they need, over the native select.

- The first version (this morning) moved the native words 200% of the window aside. A
  longer name came back into view under the drawn one. They now move 1,000 letters
  aside, and a test reads the box's pixels.
- It is on the boxes that were measured to cut a value: Stops (stop, departure), Routes
  (route, days, direction, the list's filter), Compare (all three), Replay (day, speed),
  Predictions, Download data and Explore. Trends' and the stop list's sort boxes are
  native: their words fit, but for one pixel at 320 with text at 200%.
- A route's box says "Route 411W", and the destination stands in the heading (Routes) or
  under the box (Compare). A departure's day and trip stand under its box.
- In the route list with large text on a phone, the share stands beside the route's
  number, over the name (107:5969, 107:6016). The ferry mark stays after the name.
- Large text has the frames' look: the tinted ground, a line at the foot, bold words.
- The select keeps its full options, name, keys and value. The drawn words are hidden
  from screen readers.
- The Replay bar puts one control on a line by the text's size.
- Not tried in Safari, on a phone, or with real browser zoom.

**Found by the review of December 30, checked against the code, and fixed:**

- DUE-118: the Routes bars say what the first and last hold, and that a departure exactly
  5 minutes late is on time but counts in the next bar. The counts did not change.
- DUE-119: "Below the 50% line" ignored ties. The line is gone and the note says what the
  rest were. The last stop is scored by its arrival, and the pages now say so.
- DUE-122: the Overview's line speaks of "our daily checks" (`quality/notes.json`), not
  of the publishing gate's consistency checks.
- DUE-120: `scroll-padding-top` keeps the focus clear of the fixed header.
- DUE-121: Tab leaves the search box, and its list closes.
- DUE-90: an address that cannot be read no longer breaks Predictions and Compare.
  Compare's arrow keys write the tab into the address. Predictions follows a route typed
  after the "#". (Replay already reads its address safely; it does not follow a new one.)
- DUE-103: the route lines on the street maps are no longer 17 unnamed stops of the Tab
  key. DUE-104 (in part): Escape puts a map's tip away.

**The audit of `e8cdb39`:**

- When the view's own code failed, Try again was offered only for an address with
  a lowercase `rec`. It now stands for any of the record's keys, in any letters,
  and asks for the address as it was written.
- The camera's rise to the flat map waited for the camera without an end. The wait now
  ends after 2 seconds of the view's own easing time (at most 0.09 s a frame), so a slow
  device has its whole rise in about 25 frames. A first limit of 240 frames took over 90
  seconds on a slow CI machine. The endless wait was only seen with the easing stopped by
  the test.
- A flat map given up before it arrives does not move the camera: `makeWorld`
  already refused it. A test now holds that.

**Every page on a tablet with large text.** At 768 pixels with text at 200%, plain
Replay was 21 pixels too wide, and the research pages, the monthly report and the 404
page 69. Quarto's grid kept 500 pixels for the text while its other columns grew. That
column now gives way. At the usual size nothing moved: on 18 pages at 768, 820, 900 and
991 pixels, every element had the same place and size before and after.

## P6 and P9: what is picked is seen once (December 30, evening)

Figma 4:6, 105:5842, 115:6528, 115:6562, 115:6597, 82:5265, 4:14 and 28:416 (brief of December
30, item 3). The picked stop stood in its box and again as a heading, and so did Explore's
question.

- **Stops: the picker is the title.** At the usual size the stop's name has a heading's type,
  with a rule and the arrow. With large text it is the tinted box of the frames. It is still
  the native select (`wholeSelect(..., {lead: true})`), with its keys and its full option.
- **The heading stays** for a screen reader (`h2.stop-name`, `h2.explore-title`).
- The number of routes is in the title only with large text, as in 105:5842. "Served by" says
  the routes at every size.
- With large text the route and the days have the frames' look at a stop of one or two routes.
- A departure drawn in its box says its day under it, so the link says "View record in Replay"
  alone. Its accessible name keeps the day.
- The chart of departures was titled with the stop's name alone. It now says what it shows.
- Only a short count in brackets is kept on one line. A long list of routes broke in the
  middle of a word.
- One line of the title is held while the list of stops loads. A long name moved the page by
  0.77 on a phone before, and 0.07 now.

**Different from older frames.** 25:115 to 25:253 have a small box and a large name at the
usual size. The brief asks for one, as 4:6 has.

## P2: every bus at this time, in a narrow list (December 30, night)

Figma 109:6076, 109:6134 and 109:6192. The list under Replay has five columns that need
about 30 letters' width. A phone has 9 to 20 and a tablet with large text 22, so the
result and the day's routes were cut off, and long days left empty rows.

- Where the columns do not fit (under 34em, a container query), each bus is a block: "Bus
  132 · Route 411W", its last timed stop with the result, and "Routes that day".
- It is the same table (`charts.table({live: true, stack: true})`): its roles, its headers
  that sort, "Show all" and the focus stay as the clock moves.
- An arrow starts a line rather than ends one, and "NAS PM" is not broken, at every width.

**Different from the frames.** The result stands beside the minutes ("3.2 min late · On
time"), because up to 5 minutes late is on time. A bus without a timed stop says "Not timed
yet" once. A bus with one route all day has it beside the label. The counts stay in the
sentence over the list, since the page's key has them in rows already. The headers stay as
"Sort by". The usual size on a phone has the blocks too; no frame draws it.

## P5 and P8: what is picked on Routes and Compare, and the way back (December 30, late)

Figma 106:5929, 108:6081, 109:6250, 109:6286, 109:6322, 112:6488, 112:6527, 113:6486,
113:6518, 113:6550, 116:6652 and 116:6742. Every picked value was already whole and shown
once at 320, 390 and 768 pixels with doubled text. These points were not as they should be:

- **Compare, the ring of the focus** was cut off at the left and right of each picker, by a
  scrolling box around it.
- **Compare, one route picked twice.** The request to pick another stood in gray against the
  destination over it. It now stands under a rule and in bold, as in the frames.
- **Compare, the first route by the keyboard.** An arrow key drew the picker again, and the
  focus fell to the page. The picker is now built once and follows the first tab's.
- **Compare, a reload or Back from another page** opened the second and third tab at the
  top. The place is kept in the history entry and held while the charts arrive.
- **Routes, the ferry mark** did not grow with the text and could take a line of its own. It
  stands beside the route's number at every size.
- **Routes, Back from a route** lost the list's filter. The filter is kept in the history
  entry, not in the address. The route that was opened takes the focus back.

**Different from the frames.** Page titles keep the site's light weight. The number and its
mark keep the link color on a phone and a tablet. "Show all days" is one line high.

**P7, Back after a reload of the fleet's 3D model** (`atlas-nav`, "a story opened over ...",
which sometimes failed on GitHub at this step). The 3D model draws its water all the time. It
did so also while Back loaded the flat map that replaces it, and held that load up. It now
rests during such a load. With the processor slowed six times, Back took 2.1 to 2.8 seconds
before and 0.8 to 1.2 after. The test itself is unchanged.

## P5 and P9: what is picked, and the place, on Routes and Predictions (December 31)

No change of look. Figma 4:4, 32:962, 106:5887, 4:13 and 28:362 were opened to check that.

- **Routes, a reload or Back from another page** landed up to 700 pixels from where the reader
  was, on a phone and at a desk. The page is short until its data comes, so the browser's own
  way back missed. `keepPlace` (`site/routes-screen.js`) keeps the place in the history entry,
  as Compare does, and holds it until the page is still, for at most 5 seconds after it has
  loaded, or until the reader moves. Back between two routes stays the browser's own.
- **Routes, the direction in its drawn box** missed "(none on Saturdays)" after a change of
  days, though the select under it had it. The box now follows an option that changes its words.
- **Predictions, Back to the address without a route** kept the old route's figures. It is
  "All routes" again. An address that names a part of the page still changes nothing.

## P5 and P9: each figure names what it counts (December 31)

Figma 4:11; 4:4, 32:962, 106:5887, 67:2656 and 113:6486. Words only: the layout is
the same.

- **Data quality**, the day's grades. The line with the date also says how many
  timetable departures were timed that day and how many were not. The card on
  scheduled trips says how many did not appear in the feed, and that a trip we did
  not see may still have run. Trips and departures are two counts with two rules, so
  each has its own total.
- **Routes**, the card beside the street map. "251 of 589 departures timed" read as if
  251 departures had been timed. It now says "251 on time out of 589 timed, all
  directions together". With fewer than 10 timed departures it gives the counts and no
  share, bar or median, as the figure at the top of the page does.

## P5: room for the stops of a long route (December 31, night)

Figma 4:4, 106:5887 to 106:5971, 32:962 to 32:1199, and the other frames of one
route (65:x, 67:x, 68:3325 to 68:3718, 79:x, 112:x, 113:x). At 1440 by 960 pixels,
Route 411W showed one of its seven stops, and its two links onward began 560 pixels
below the window. It now shows five stops and both links. Route 1 went from two
stops to seven.

- **At a desk** the day menu stands beside the route menu, over the name. The counts
  take two lines. A stop's name has more of its row, and the bar less.
- **The two links onward** stand under the map at a desk, where nothing is covered.
  In 4:4 they are under the list, which has seven short rows there. Ours has up to
  eleven. On a phone and a tablet they follow the stops, as before.
- **The word "Direction"** over that menu is now for screen readers only, as in
  32:962 and 65:1952. The heading over it says the same.
- **On a phone** "on time" stands beside the number, as in 32:962.
- **Text at twice its size** on a small phone: a stop's name has the whole line, with
  its count and share under it. Words had been cut in two ("Whisperi-ng").
- **Data quality**, the day's grades: one column where two do not fit. The second had
  been cut off at 320 pixels with text at twice its size.

The keyboard goes from the route to the days, the direction and the stops. When the
window changes width, the menu in use keeps the keyboard. Every count is still there.

## P9: an unknown count is not a missing trip (January 1)

Figma 4:11 and 65:3974 to 65:4271. Words only: the layout is the same.

- **Data quality**, the day's grades. When the day's file gave no count of the trips
  seen or the departures timed, the page took it as zero and called every trip and
  departure missing. It now says that the count is not available. The published files
  have both counts, so no reader is known to have seen this.
- The share of trips, its total and the number not seen now come from one file, the
  day's own. The total had come from the daily table.
- None missing and one missing have their own words.
- **When the schedule changes** treats a first day without a timed count as
  unavailable, in place of "missing times" for every departure.

## P4 and P5: the map's key is never covered (January 1)

Figma 4:3, 4:4, 65:1952, 65:2358, 65:3490, 65:3840 and 67:2786. In each of them the key
stands whole in the map's lower left corner. None of them has our readout, the line that
gives the name and the figure of the route pointed at.

- **The fault.** The readout was drawn over the key. With text at twice its size, the
  prompt covered up to 374 pixels of the key at a desk, and a route's figure covered all
  of it. At 1240 pixels a route's figure covered part of it at the usual size too.
- **Now** the two share a row, and the readout breaks its lines beside the key. Where the
  room is too narrow for that, the readout stands under the map. A space is held there for
  its longest words, so that the page does not move while routes are pointed at.
- **Unchanged** at the usual size: the readout's place at 1440 pixels, and the map on a
  tablet and a phone.
- **Then open, now fixed:** with text at twice its size the key itself covered place names
  near the map's lower edge (next section).

## P4 and P5: a route on the map says which days it covers (January 1)

Figma 122:7392, 122:7504, 122:7586, 122:7668 and 122:7743 (a study, with the component
122:7497), beside 4:3, 4:4, 4:18, 31:975, 32:962, 65:1952, 65:2358, 65:3490, 65:3840 and
67:2786.

- **The fault.** The headline and the routes can cover different days: on December 21 the
  headline had 28 service days and the routes 27. The readout gave only the count, and a
  screen reader heard the figure with no days at all.
- **Now** the readout says "27 service days, Nov 24 – Dec 21, 2026", or "December 27, 2026
  only". For a screen reader the same words are the link's description
  (`aria-describedby`), so the name keeps the figure alone. Nothing is a live region.
  The map is shared, so Trends and Compare say it too.
- **With text at twice its size** the key had also covered places and the end of Route 1:
  Clinton and Freeland at 1280 pixels, Camano on 411W. There the key now stands under the
  map, above the readout. At the usual size it keeps its corner.
- **The page's weight.** The first build put Routes 84 bytes over its recorded figure.
  `charts.js` is now served without its comments too (`scripts/atlas_scripts.py`). The
  recorded figures are unchanged.
- **Not taken from the study:** its counts, its arrow and its large number.

### Below 1240 pixels (January 1, second pass)

Figma 122:7586, 122:7743, 122:7504 and 122:7668. The map has no readout there at rest, so a
route reached by keyboard showed neither its figure nor its days.

- **Now** a card shows both while a route has the focus, on Overview and Routes. It hangs from
  the map's lower edge, or from the window's where that edge is out of sight. It takes no
  room, so nothing moves and no empty band is left. Escape puts it away.
- **One tap** still opens the route. A mouse below 1240 pixels gets no card.
- **The focused route stays in sight.** The browser leaves room for the card when it scrolls
  to a route (`scroll-padding-bottom`). Without it the card covered all of Route 58 on a phone.
- **A limit:** from 992 to 1,239 pixels the key is in the map's lower corner. Where the page is
  scrolled so that the map's lower edge is out of sight, the card can lie over the key.
- **Unknown days:** the card and the description say "Days not available".
- **Not as in the study:** there the panel stands in the page at all times and pushes the
  rest down. Codex asked for no permanent panel.

## P8 to P10: the tracking comparison

Private work in progress. This section holds the method and the open
questions. The agency's records, and every count or result from them, stay
out of this repository until the comparison is reviewed.

### The two clocks

- **Ours.** The moment the bus is last near the stop, so a departure. At a
  trip's last stop it is the arrival (`docs/methods.md`, section 3).
- **Island Transit's log.** One row for each stop activity, with a start time
  and a duration. The export does not label either as an arrival or a
  departure, and it has no trip, stop or direction id. The agency has not yet
  confirmed what the start time means.

If the start is when the bus stops, a bus that waits has an early start and a
late departure. The two clocks then differ by the wait, with no error in
either. A first stop is where a bus is most likely to wait. Testing the start alone and
the start plus the duration, for each stop position, separates a wait from a
timing error.

### Selection at first stops

Records are matched by date, route, stop name and a window around the
scheduled time, one candidate in both directions. That selects:

- a bus that pulled in well before its departure starts its activity outside
  a narrow window, so the longest waits drop out, and a wider window lets
  them in, so the measured gap can depend on the window;
- a very late bus falls outside the window too;
- a terminal shared by many trips gives several candidates, which are left
  out, so busy terminals count for less than they should.

So a first-stop figure describes the pairs that a window allows, not first
stops in general. It is never shown without its window and its coverage.

### Before a figure is shown (P8)

1. Match by vehicle as well, from the published stop events, and report how
   often the matched record belongs to another bus.
2. Rebuild our times from the raw archive and compare them with the extract.
3. Report signed and absolute gaps by stop position, route, day and window,
   with every excluded group counted.
4. Read the largest first-stop gaps against the raw positions.
5. Have the agency confirm the start time, the time zone and whether both
   systems read the same GPS. Shared GPS would make this a check of method,
   not of accuracy.

### What readers are told (P9)

`site/tracking.qmd` shows the explanation only. With reviewed figures it gains
the frames' other states: the position filter, the chart, and coverage. Dates
stay fixed to the study week and never roll forward.

### Evidence for acceptance (P10)

The tested commit; the aggregate tables and the commands that make them; the
coverage groups adding up to every scheduled row; the page at 320, 390, 768
and 1440 pixels in both themes, by keyboard, with reduced motion and with no
data; and the open questions above, answered or listed as limits.
