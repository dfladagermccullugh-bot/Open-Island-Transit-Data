# Every fixed bug as a property test

Part B1 of the plan of December 2, 2026 (`docs/plan-2026-12-02.md`).

An example test checks one case. A property test states a rule that must hold
for every input, and the Hypothesis library tries hundreds of inputs to break
it. The tests live in `tests/properties/`.

To show that a property really guards its bug, `scripts/check_mutants.py` puts
the bug back into the code, one at a time, runs the property, and puts the
code back. A property that still passes with its bug in place proves nothing,
so the script fails.

There are two profiles, chosen with `HYPOTHESIS_PROFILE`:
- `ci`, the default: the same 100 examples on every run, so a CI result never
  depends on luck.
- `deep`: 5,000 random examples, run by the weekly workflow.

```bash
python -m pytest -q tests/properties
python scripts/check_mutants.py
HYPOTHESIS_PROFILE=deep python -m pytest -q tests/properties
```

## The bugs

The 47 bugs come from `docs/decisions.md`, `docs/build-notes.md` and
`docs/corrections.md`. "Mutant" names the entry in `scripts/check_mutants.py`
that puts the bug back.

| # | Bug | Module | Property | Mutant |
|---|---|---|---|---|
| 1 | On loop routes the next trip's id showed early, so tracking anchored on the wrong positions | `events/infer.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 2 | Loop stops placed greedily at the end of the shape | `infer.place_stops` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 3 | 1C shapes drawn three times over | `geometry.drop_retraced` | A shape that never retraces is left as it is; one drawn over and over collapses to one pass; dropping twice changes nothing more (`test_part2.py`) | `3` |
| 4 | Tracking stopped where the bus leaves out part of its shape | `infer` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 5 | Next-day predictions swamped the prediction error | `quality/stops.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 6 | Mean prediction miss swamped by far-off predictions | `quality/stops.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 7 | Field timings taken at the stop scored as departures | `events/field.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 8 | Two visits to a loop terminal confused in the field check | `field.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 9 | Prune checked with HEAD and never pruned | `collect/prune.ts` | Deno test (TypeScript) | |
| 10 | `prune_static` 72-hour rule could never be met | migration `0006` | A zip is cleared only 3 Pacific days on and only with its hash, for any mix of ages and hashes, against a real Postgres (`tests/test_prune_sql.py`, CI job `sql`) | the rule changed to 2 days, checked by hand |
| 11 | Tracking ended short, so the last arrival had no time | `infer` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 12 | An unplaceable stop got the previous stop's time | `infer` | A stop moved 400 m off the route is `unplaced`, with no arrival or departure time, and every other stop keeps its time, on any generated track (`test_tracks.py`) | `12` |
| 13 | One unreadable trip stopped the whole day | `infer` | A second trip that names a stop missing from `stops.txt` gets a `problem` and no events; the first trip's events are unchanged (`test_tracks.py`) | `13` |
| 14 | 411C weekday and Saturday timepoints counted on both | `gtfs/timepoints.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 15 | A trip counted as observed when its id was seen at any hour | `quality/metrics.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 16 | A position counted twice; an empty fetch also counted stale | `quality/metrics.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 17 | Trip gaps mixed vehicles; uptime slots off-phase | `quality/metrics.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 18 | Off-route share had uncompared reports in its denominator | `quality/stops.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 19 | Three different median rules | `stats.py` | `quantile` equals numpy's linear interpolation, the even median is the mean of the middle two, rises with q, ignores order (`test_shared_helpers.py`) | `19` |
| 20 | Thanksgiving would have counted every trip as unobserved | `gtfs/holidays.py` | A day is expected to have service exactly when it is not listed (`test_part2.py`) | `20` |
| 21 | A later download could re-pin a published day | `gtfs/versions.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 22 | A rebuilt table left later stages pointing at a missing file | `gtfs/__main__`, `quality` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 23 | A day permanently pinned to the 2:15 AM download | `versions.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 24 | The 28-day window pooled across timetables | `events/routes.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 25 | The watchdog alarmed on a single empty fetch and on holidays | `scripts/watchdog.py` | The feed is called empty exactly when the last run of answered fetches was all empty, for any mix of failures (`test_part2.py`) | `25` |
| 26 | An oldest-first backlog would have delayed yesterday | `common.run_order` | New days come first, oldest first, then rebuilds newest first; the output is a subset of the input of the right length (`test_shared_helpers.py`) | `26` |
| 27 | A last-bit floating-point tie on trip 1155435 | `events/geometry.py` | The day's summary does not depend on the order of its events (`test_day_accounting.py`); the geometry tie itself in part 2 | |
| 28 | CSV cells written as `True` and `6.3e-05` | `common.csv_cell` | Every cell reads back as the same value, with no exponent and lowercase true and false (`test_shared_helpers.py`) | `28` |
| 29 | Monthly report: missing days, missing `short_name`, dates not spelled out | `monthly.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 30 | The monthly digest hashed timestamps | `monthly.py` | Changing only the stamps leaves what the digest reads unchanged, and no stamp is left at any depth (`test_shared_helpers.py`) | `30` |
| 31 | Replays never byte-equal (clock not fixed) | `common.utcnow` | Golden test (`tests/test_golden.py`) | |
| 32 | Timepoints matched across direction | `timepoints.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 33 | GPS glitches timed stops | `glitch.py` | A bus at road speed loses no report; one far jump is removed and nothing else; one bus never decides what is removed from another (`test_part2.py`) | `33` |
| 34 | Borrowing without a limit timed a trip with the bus's next run | `events/continuity.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 35 | A quality file without stop events counted as processed | `quality`, `catch_up`, `watchdog` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 36 | Canceled trips counted in on-time | `ontime.py` | Canceled trips are left out of every count and counted apart, for any mix of trips (`test_day_accounting.py`) | `36` |
| 37 | The site's light gate failed after every version bump | `invariants` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 38 | The watchdog said "OK" on a day with 67 jumps | `scripts/anomaly.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 39 | An empty schedule fell back to the UTC service date | `compare_sample.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 40 | The `asset` column typed as a number | `datapackage.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 41 | Buses waiting in bays left first and last stops untimed | `infer._terminal` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 42 | Recount from rounded deviations; a sample on the day after Thanksgiving | `compare.py` | The comparisons' 1 and 5 minute window counts exactly what the on-time rule counts, both ends included; a wider window never counts fewer (`test_part2.py`) | `42` |
| 43 | Trips ended before collection entered the stale-id rule | `events/__main__.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 44 | On-request stops counted | `infer._near_checks`, `onrequest.py` | On-request stops are left out of every count and counted apart (`test_day_accounting.py`); the near checks in part 2 | `44` |
| 45 | Site views kept on-request and canceled stops | `scripts/site_views.py` | Example tests and the golden replay. A property here needs realistic bus tracks along a shape; a generator for them is the next step (see below) | |
| 46 | A 404 body left unread hung a page | `site/lib.js` | Browser scenario `before-highlights` | |
| 47 | Compare and validator jobs promoted on code older than the data | workflows | Every writer but the nightly job runs the light gate only when staging is level with `data`, and none calls the full promotion (`test_part2.py`, read from the workflow files) | `47` |

## What is still an example test, and why

Twenty-eight bugs are still guarded by example tests and the golden replay rather
than by a property. Most live in the tracking code (`pipeline/events/infer.py`,
`continuity.py`, `quality/metrics.py`, `gtfs/versions.py`), where a property
needs generated bus tracks that drive along a route's shape, stop, lose
signal and change trip ids the way real buses do. The synthetic archive of
`tests/helpers/synthetic.py` makes three such days by hand; turning it into
a Hypothesis strategy is the next step for these rows. Until then, the
golden replay (`tests/test_golden.py`) fails on any change to their output.

## Generated bus tracks (session 8 of the December 10 plan, December 13, 2026)

`tests/helpers/tracks.py` is that strategy, for one trip at a time. It draws:

- a bent route of 3 to 6 legs, with 4 to 8 stops up to 25 m to either side;
- a bus that starts up to 3 minutes late, drives each stretch at 6 to 15 m/s,
  waits 0 to 45 seconds at each stop, and reports every 10 to 30 seconds
  with up to 8 m of GPS noise;
- maybe a silence of 130 to 400 seconds, and maybe a second bus that takes
  over the trip (a relay).

It also knows the truth: when the bus moved 40 m past each stop. The
properties in `tests/properties/test_tracks.py`:

| Property | Mutant |
|---|---|
| Every timed middle-stop departure is within one report interval plus 5 seconds of the truth | |
| At one steady speed with no waits it is within 5 seconds: the time is interpolated between reports, not taken from one | `tracks-interpolate` |
| A stop passed during a silence longer than `MAX_GAP_S` is never timed | `tracks-gap` |
| With no silence every middle stop is timed, also across a relay that the rule joins | `tracks-relay` |
| Departures are timed in stop order | |
| The first stop's departure and the last stop's arrival are within one report interval plus 5 seconds of the truth (no bays yet) | |
| Bug 12 and bug 13 (rows above) | `12`, `13` |

What the generator found on its first runs: nothing wrong in the pipeline.
Of 1,210 middle-stop departures in 400 tracks, every one not timed was in a
silence or on a relay that the rule does not join (the two buses' reports
more than 5 minutes or 300 m apart), and every timed one was within 13
seconds of the truth.

Not covered yet: buses waiting in bays off the route (the terminal circle, bug 41), loop
routes, trip ids that change early (bug 1), and several trips on one bus.

## Rules of the on-time definition, guarded the same way

These are not bugs but the definition itself, so a change to them must fail a
test.

| Rule | Property | Mutant |
|---|---|---|
| The window is 1 minute early to 5 minutes late, both ends included | Every deviation falls in exactly one class by its value alone; 300 s and −60 s are on time (`test_ontime_and_zip.py`) | `window` |
| An arrival at the last stop is never early (invariant I13) | No deviation makes a last-stop arrival early | `I13` |
| A missing time is never counted as on time, early or late | Not observed exactly when a time is missing | |
| Every day adds up (invariants I2 and I3) | On time, early and late add up to timed; untimed is the rest; every breakdown adds up to the day (`test_day_accounting.py`) | |
| A share lies between 0 and 1 | `share(num, den)` for 0 ≤ num ≤ den, and None for den 0 | `share` |

## The grouped ranges and the reasons by hour (session 4, December 5, 2026)

Each rule has a test and a planted error that the test must catch
(`scripts/check_mutants.py`, names starting `s4-`). Two of the checks are
also run on every published day: the second computation of the ranges
(`tests/reference_ranges.py`) and the SQL recount of the day files from the
stop events (`scripts/recount_day.py`).

| Rule | Test | Mutant |
|---|---|---|
| Saturday and Sunday are weekend days | Weekdays and weekends are resampled apart (`test_periods.py`) | `s4-day-type` |
| Every trip with a timed departure is a block | The two computations agree (`test_reference_ranges.py`) | `s4-drop-block` |
| Day types are kept apart only when each has 2 blocks | A day type with one block is not kept apart | `s4-strata` |
| One bus on one day is one block | A bus late on every trip widens the bus-day range | `s4-bus-block` |
| The design effect is a ratio of variances | The two computations agree | `s4-design-effect` |
| An hour's share counts only its own reason | Untimed reasons by hour reach the quality periods | `s4-hourly-reason` |
| A reason is counted at the hour it was scheduled | Untimed reasons by hour add up to the hour and the day (`test_ontime_summary.py`) | `s4-untimed-hour` |
| A tie between buses goes to the smaller key | A tie goes to the smaller bus key, whatever the order | `s4-bus-tie` |
| The gate counts the blocks again (I8) | I8 recounts the blocks and the day types | `s4-gate-blocks` |
| The gate checks each hour's reasons (I2) | I2 checks the reasons by hour and the buses of a day | `s4-gate-hours` |

Found while writing them: two reasons swapped between two hours keep every
count of the day file right, so no check of the day file alone can see it.
The recount from the stop events (I11) does, and a test shows it.

## Prediction accuracy (session 4 of the December 10 plan)

| Rule | Test | Mutant |
|---|---|---|
| A prediction equal to the actual time misses by 0, and counts as within 1 minute | `test_predictions_props.py` | `s5-prediction-sign` |
| Moving every prediction later by k seconds moves the median error by k the other way | `test_predictions_props.py` | `s5-prediction-sign` |
| The gate finds a histogram that does not hold every scored prediction (I3) | `test_predictions.py` | `s5-prediction-gate` |
| An app time too late counts as "bus early too" only when the bus was also early by the timetable | `test_predictions.py` | `s5-bus-early-too` |
| A bus that waits at its first stop leaves when it last leaves the circle (`events/0.11.0`) | `test_terminals.py` | `s5-first-stop-wait` |

## What the properties found

- **December 2, 2026, the zip reader** (`pipeline/gtfs/zipread.py`). The new
  property found that a zip cut off before its central directory lost every
  file stored without compression and followed by a data descriptor; the
  reader said "cannot size" and stopped. Such an entry can be recovered: the
  descriptor after the data gives its size and checksum, and the reader now
  takes the first descriptor that fits (`_stored_end`). No archived schedule
  file was affected: the old and new readers give the same files and problems
  for all 25 archived zips, so no published file changes (`timepoints`
  recorded with `check_versions.py --update` alone).
