# Changelog

Every change to the code behind the published figures, newest first. Each
pipeline stage stamps its version on the files that it writes
(`events/0.11.0`), so a file can be traced to the entry here that made it.
Changes that moved a published figure are listed under **Fixed**, with the
figures before and after. The reasons for each change are in
[`docs/decisions.md`](docs/decisions.md), and the corrections in
[`docs/corrections.md`](docs/corrections.md).

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The data have their own version: the last archived day, as in
`datapackage.json` (`2026.12.12`).

## 2027-01-01

### Added

- `gate/0.8.0`: I7 also refuses a day file that the manifest of its series does not list, or that holds another day than its name says: on-time, quality, roads, prediction and rider-alert days. The pooled figures read every day file in a folder, so such a file was counted and every rule passed. None was ever published. No figure changed.

## 2026-12-21

### Added

- `views/0.4.0`: Every hour of every service day (`trends/hour-date.json`: scheduled, timed, on time, early and late), and for each day the departures behind those counts (`trends/hours/<date>.json`), so an hour on the Trends page can be followed to its records. The site build checks each hour against `by_hour` in that day's published file and stops if one differs. No figure changed.
- `views/0.3.1`: Each stop of a route's direction (`routes/<route>.json`) also counts its scheduled, timed and on-time departures by day type (`by_day_type`), so the Routes page can show one direction on weekdays, Saturdays or Sundays. Every earlier field is unchanged. No figure changed.

## 2026-12-19

### Added

- `views/0.3.0`: Beside each replay day, a file of its stop records (`replay/<date>.records.json`), named with the replay day by SHA-256 and size in `replay/index.json`. Each stop row of a replay day gets a ninth value, its record's mark. Every other row keeps its eight values, and the replay days are byte for byte as before. The site build checks the records and marks as written (JSON Schemas in `schemas/views/`). No page reads the new files yet. No figure changed.

## 2026-12-16

### Fixed

- `events/0.17.0`: A side trip down a loop's last road is not a skip of the loop. When, after a skip past half a loop, the bus drives at least a quarter of the skipped stretch in order before the trip's scheduled end, the skip is dropped and the trip is tracked again. Over the 25 service days through December 14, 2026, one trip changed (route 6737, November 25): a departure timed 26.6 minutes early is now untimed, and four timepoints are newly timed late. Timed departures 50,222 → 50,225 of 54,008 scheduled; on-time share of timed 74.80% → 74.80%; early 479 → 478; loop trips that lost their run 11 → 10.

### Changed

- `compare/0.3.1`: Each peer's `measured` reads as a phrase ("departures at published timepoints"), with its parts in `measured_moment` and `measured_where`. No figure changed.
- `views/0.2.2`: In the Explore table, `minutes_late` never contradicts `result`: a late departure that would round to 5.00 shows 5.01, and an early one that would round to -1.00 shows -1.01 (26 of 50,226 timed departures). No figure changed.

## 2026-12-15

### Fixed

- `events/0.16.0`: Short false starts and loop steps that the bus does not follow. A bus that comes back to its first stop after less than 1 km starts the trip again there. On a loop, a skip or step past half of it, or a step of more than 1 km after the bus left its path, stands only if the bus's next positions follow it. Over the 24 service days through December 13, 2026: timed departures 47,763 → 47,790 of 51,336 scheduled; on-time share of timed 74.88% → 74.89%; early 469 → 465; loop trips that lost their run 13 → 11.

## 2026-12-14

### Fixed

- `events/0.15.0`: The bus's position just outside a trip's time window. When the first departure or last arrival has no time, the bus's position just before the window (first stop) or just after it (last stop) is added to the 100-meter circle rule, if that position is one of the two that give the time. Over the 24 service days through December 13, 2026: timed departures 47,740 → 47,763 of 51,336 scheduled (20 last arrivals and 3 first departures); on-time share of timed 74.88% → 74.88%; early 469 → 469.
- `events/0.14.0`: Bays at the ends of a trip. A bus that waits at least 60 seconds in a bay 100 to 160 meters from its first or last stop is timed on a 160-meter circle, and at the first stop the bus's place at the next stop's time is read between the positions either side of it. Over the 24 service days through December 13, 2026: timed departures 47,669 → 47,740 of 51,336 scheduled; on-time share of timed 74.85% → 74.88%; early 470 → 469.
- `events/0.13.0`: Loop routes whose first and last stretch share a road. A bus that left the terminal after a long silence could be placed at the end of the loop, and a trip whose first position came after the bus left could start tracking at its return to the terminal. Either way the run was lost. Over the 24 service days through December 13, 2026: timed departures 47,489 → 47,669 of 51,336 scheduled; on-time share of timed 74.77% → 74.85%; loop trips that lost their run 30 → 13.
- `events/0.12.0`: A bus that has not moved has not advanced. After a long silence at a loop's terminal, the next position was matched to the end of the loop, so the trip's run was lost, and its last arrival could be timed at the trip's start and counted on time. Over the 23 service days through December 12, 2026: timed departures 45,946 → 46,325 of 50,074 scheduled; on-time share of timed 74.40% → 74.38%; loop trips that lost their run 57 → 29; false early last arrivals 15 → 2.

## 2026-12-13

### Changed

- `dictionary/0.2.1`: `datapackage.json` gets the archive's concept DOI on Zenodo as its `id` (10.5281/zenodo.25140926).
- `dictionary/0.2.0`: `datapackage.json` is a standard Frictionless package: every table lists its files; license CC BY 4.0; the data version is the last archived day.
- `gate/0.7.0`: I14, the summary files the site reads match their JSON Schemas.
- `monthly/0.4.0`: Each closed month is also published in the TIDES format (v1.0): stop visits, trips performed and vehicle locations, as gzipped CSV in the month's `parsed-YYYY-MM` Release. Every time in them is inferred from bus positions, not Island Transit's records.

## 2026-12-12

### Changed

- `views/0.2.0`: The Explore table of departures and the query engine that runs in the browser.
- `views/0.2.1`: The Explore page: eight set questions, answered in the reader's browser.

## 2026-12-11

### Fixed

- A bus that waited at its first stop, parked just past the stop's mapped point or in a bay outside the 100-meter (about 330-foot) circle, was timed as leaving when it arrived. Before: On time 74.09%; early 763 (1.9%), 403 of them at first stops; late 9,585 (20 days through December 9). After: On time 74.90%; early 409 (1.0%), 49 at first stops; late 9,614. Timed departures unchanged (39,937). (`events/0.11.0`)

### Changed

- `events/0.11.0`: A bus that waits at its first stop leaves when it drives off.

## 2026-12-10

### Changed

- `gate/0.5.0`, `periods/0.7.0`: The error budget, on Limits.
- `gate/0.6.0`, `predictions/0.1.0`: Scores of the feed's arrival predictions, and the Predictions page.

## 2026-12-09

### Changed

- `dictionary/0.1.11`, `views/0.1.0`: Raw files' address pattern; the version lock also covers reference files and the site views.

## 2026-12-05

### Fixed

- The home page and Methods said that the 95% range for chance came from drawing another set of days. Before: On time 74.28% (14 days through December 3); 95% range 73.17% to 75.38%, described as drawn from days. After: The same figure and range, described as drawn from trips; the Limits page adds the bus-day range 72.37% to 76.20% and the day range 72.31% to 76.50%. (`periods/0.6.0`)

### Changed

- `gate/0.4.0`, `ontime/0.10.0`, `periods/0.6.0`: Reasons by hour, the bus of each trip, clustered ranges.

## 2026-12-04

### Fixed

- Fixes from an outside code review (December 2). Before: November 19 to December 3: positions off the route shape 4.2%, against it 0.46%; 1,221 travel-time segments faster than 35 m/s (about 78 mph); 607 measured across a skipped stretch. After: Off the route shape 3.5%, against it 0.38%; 858 faster segments, 1,511 across a stretch the bus left out; relays on 3 trips removed and 1 shortened; 18 of 74,068 jitter reports and 1 stop timed without the bus coming near it removed. (`events/0.10.0`, `quality/0.13.0`, `validate/0.4.0`, `gaps/0.6.2`)

### Changed

- `agency-alerts/0.1.0`, `dictionary/0.1.9`: Archive and parse Island Transit's own rider alerts.
- `collect/0.5.0`: Prune the fetch log and rider alerts after 7 days (D1).
- `dictionary/0.1.10`, `events/0.10.0`, `gaps/0.6.2`, `gate/0.3.0`, `monthly/0.3.0`, `printed/0.2.0`, `quality/0.13.0`, `validate/0.4.0`: Correctness fixes from the outside review.

## 2026-12-03

### Changed

- `collect/0.4.0`: Collect Island Transit's own rider alerts.
- `dictionary/0.1.8`: Plainer "one row is" wording in datapackage.json.

## 2026-12-02

### Fixed

- The route pages, the stop pages and the Trends hour-by-weekday table counted the last 28 archived days, including Thanksgiving Day, when no buses ran. Before: Route 60: 15% untimed, 666 of 4,477 scheduled (12 service days through December 1, 2026, plus Thanksgiving); Trends table: "from the 13 days with service". After: Route 60: 5.2% untimed, 210 of 4,021; Trends table: 12 days. The pages now count the same days as the route tables and start over with them at a timetable change. (`scripts/site_views.py` (site build, December 2, 2026))

### Changed

- `collect/0.3.1`, `reproduce/0.1.1`, `standby-prune/0.1.1`: Fixes from the outside review that change no figure.
- `gaps/0.6.1`: Hold back the gaps model.

## 2026-11-29

### Fixed

- On-request stops that nobody asked for counted as untimed scheduled departures. Before: 17,389 scheduled, 15,648 timed (89.99%), 11,746 on time (75.06%); weighted 74.51%; hard limits 67.55% to 77.56% (8 days through November 27). After: 17,056 scheduled (333 on-request excluded), 15,704 timed (92.07%), 11,801 on time (75.15%); weighted 74.62%; hard limits 69.19% to 77.12%. (`events/0.9.0`, `ontime/0.9.0`)
- A trip that no location named counted as "the trip sent nothing", even when the bus named in the feed's predictions drove the trip under another trip's ID. Before: 15,490 of 17,389 timed (89.08%), 11,647 on time (75.19%); "the trip sent nothing" 434 (8 days through November 27). After: 15,648 timed (89.99%), 11,746 on time (75.06%); "the trip sent nothing" 239; 28 of the 64 trips that sent nothing timed from their named bus. (`events/0.7.0`)

### Changed

- `dictionary/0.1.6`, `events/0.8.0`, `gaps/0.5.0`, `quality/0.10.0`: Where and why the feed goes quiet.
- `dictionary/0.1.7`, `events/0.9.0`, `gate/0.2.0`, `ontime/0.9.0`, `periods/0.5.0`, `quality/0.12.0`: On-request stops nobody asked for are excluded; a stop the bus never came near gets no time; passed stops are timed at the nearest pass.
- `events/0.7.0`: Time trips run under a stale trip id.
- `gaps/0.6.0`, `quality/0.11.0`: Stops buses leave out and roads driven.

## 2026-11-28

### Fixed

- The Limits page compared the printed timetable with the feed's schedule from a one-off check of November 27, 2026. Before: 3,015 printed times; 96.7% matched to the minute, 99.3% within a minute. After: 3,665 printed times, copied into `reference/` and compared every night: 4,638 comparisons (a weekend time is checked against Saturday and Sunday); 96.8% to the minute, 99.2% within a minute. (`printed/0.1.0`)
- Compare recounted our figure under our own rule from deviations rounded to the second, which moved departures a fraction of a second outside a limit inside it. Before: Recount under our rule 70.1% (November 19 to 25); from one sample each: Intercity 83.6%, Skagit 69.1%, BC Transit (Victoria) 72.3%, Halifax 70.0%. After: 70.0% (74.2% on the home page less 556 early arrivals at last stops, of 13,095); two agencies, Skagit and Intercity, with no pooled figure until the samples of December 1, 2026. (`compare/0.3.0`)
- The headline's range covered chance only. Before: On time 74.22%; 95% range 72.6% to 75.8% from chance (November 19 to 25). After: The same, plus 1,569 of 14,664 departures untimed (feed went quiet 506, part of route skipped 393, trip sent nothing 385, bus stopped reporting first 224, already past 61); hard limits 66.3% to 77.0% of scheduled departures; weighted for untimed departures 73.7% (72.0% to 75.2%). (`periods/0.3.0`)
- Buses wait in bays up to 160 meters (about 520 feet) from the scheduled first or last stop, so many of those stops were untimed. Before: Timepoint departures timed 85.9%, on time 73.85% (November 19 to 25); last stops timed 73.3%, first stops 77.6% (November 20 to 25). After: 89.3%, 74.22%; 90.0%, 88.0%. (`events/0.6.0`)

### Changed

- `compare-sample/0.3.0`, `compare/0.3.0`, `ontime/0.8.0`: Compare cut to Washington, like for like.
- `dictionary/0.1.4`, `gate/0.1.0`: Gated data branch and content-addressed Release files.
- `dictionary/0.1.5`, `quality/0.9.0`, `standby-prune/0.1.0`, `tables/0.2.0`: Standby collector and nightly gap filler.
- `events/0.6.0`, `ontime/0.6.0`, `quality/0.8.0`: Time first and last stops at layover bays; relays; deadhead.
- `ontime/0.7.0`, `periods/0.3.0`, `quality/0.8.1`: The honest headline (how sure we are, three ways).
- `periods/0.4.0`: Route search box, running-late figures, a ferry tag, and the totals since collection began.
- `prerender/0.1.0`: Figures before JavaScript, preview card with the figure, layout fixes, feedback link.
- `printed/0.1.0`: Printed timetable times checked nightly, December 27 rehearsal.
- `reproduce/0.1.0`: Weekly rebuild from raw on a fresh machine.

## 2026-11-27

### Fixed

- A trip was followed only while its bus showed the trip's ID. Before: Timepoint departures timed 79.5%; last stops 37%, first stops 55% (November 19 to 25). After: 85.9%; last stops 66%, first stops 70%. (`events/0.5.0`)
- GPS glitches, positions that a bus could not have reached, could time a stop. Before: 22 glitch positions used on November 24. After: Removed; 2 stop times changed. (`events/0.4.0`)
- Printed timepoints were matched to stops without regard to direction, so eight pointed at the stop across the road, where those buses never stop. Before: Route 60 on time 53.8%; all routes 73.4% (November 19 to 25). After: 59.8%; 73.8%. (`timepoints/0.2.0`)

### Changed

- `compare-sample/0.1.0`: Sample peers' live feeds with our own method.
- `compare-sample/0.2.0`: Check a peer's schedule before sampling; record its clock and trip matches.
- `compare/0.1.0`: Compare with other bus systems, adjusted for their rules.
- `compare/0.2.0`: Class A comparisons: each peer's latest live-feed sample.
- `dictionary/0.1.1`, `events/0.3.2`, `timepoints/0.2.0`: Match printed timepoints per direction.
- `dictionary/0.1.2`, `events/0.5.0`, `ontime/0.4.0`, `quality/0.6.1`, `validate/0.3.0`: Follow the physical bus across trip ids.
- `dictionary/0.1.3`: Move the site to islandtransitdata.org.
- `events/0.4.0`, `quality/0.6.0`: Leave GPS glitches out before tracking.
- `feedcheck/0.1.0`: Official GTFS validators.
- `ontime/0.4.1`, `periods/0.1.0`: Period files: a 28-day headline and hour, day, week, month views.
- `ontime/0.5.0`, `periods/0.2.0`, `quality/0.7.0`: Headline range, prediction dot chart, per-trip counts.

## 2026-11-22

### Changed

- `crosswalk/0.2.0`, `format/0.2.0`, `gaps/0.4.0`, `monthly/0.2.0`, `validate/0.2.0`: Format day: lowercase booleans, plain numbers, American spelling, steadier reports.
- `dictionary/0.1.0`: A data dictionary and a file index, generated from the code.

## 2026-11-21

### Changed

- `collect/0.3.0`: Prune check that works against GitHub, prune log.
- `crosswalk/0.1.0`, `events/0.3.0`, `field/0.3.0`, `gaps/0.2.0`, `ontime/0.3.0`, `quality/0.4.0`: Accuracy pass on stop times, on-time counts and quality figures.
- `events/0.2.1`, `ontime/0.1.1`: Remove the experimental label; plain note on what was checked.
- `events/0.3.1`: Equally near shape segments resolve the same way on every machine.
- `field/0.2.0`: Field check: first observations and a 'level with the stop' moment.
- `gaps/0.3.0`, `quality/0.5.0`: Count trips the feed marks as canceled; measure how often trip updates change.
- `map/0.1.0`, `ontime/0.2.0`: Route map file, per-stop on-time breakdown and 28-day route summary.
- `monthly/0.1.0`: Monthly reports and release checksums for closed months.
- `pin/0.2.0`: Pin a changed day to the schedule the live feed ran on; pin overrides.
- `routes/0.2.0`: 28-day route tables start over at a new timetable.

## 2026-11-20

### Changed

- `events/0.1.0`, `ontime/0.1.0`: Infer stop arrival and departure times and an on-time summary.
- `events/0.2.0`: Fix route 1C and loop routes.
- `field/0.1.0`: Field check tooling: sheets, observations file, nightly scoring.
- `gaps/0.1.0`, `quality/0.3.0`: Randomness of gaps: trip-level coverage rows and a Firth logistic model.
- `quality/0.2.0`: Quality metrics from stop events: stop coverage, off-shape, prediction error, jitter.
- `timepoints/0.1.0`: Take true timepoints from the printed timetables.
- `validate/0.1.0`: Nightly validation checks of inferred stop events.

## 2026-11-19

### Changed

- `collect/0.1.0`: Add collector, feed check, parser and project docs.
- `collect/0.1.1`: Deploy the collector; collection started November 19, 2026, 21:24 UTC.
- `collect/0.2.0`: Add nightly archive, safe prune and watchdog.
- `quality/0.1.0`: Add daily quality metrics to the nightly job.
- `tables/0.1.0`: Add parsed daily tables to the nightly job.
