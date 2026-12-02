# Codebook

This page describes every file we publish and every column inside it.

## Where the files are

The big files live in GitHub Releases, one release per month. The raw
archive goes in `raw-YYYY-MM` and the parsed tables go in `parsed-YYYY-MM`,
and each service day adds the files described below. Once a month is over,
its releases also get a checksum file, `SHA256SUMS-<release>.txt`, so you can
check your downloads (see `reports/`).

The smaller files live on the `data` branch of the repository. There,
`manifest/raw.json` and `manifest/parsed.json` list every archived day with
its row counts and the size and SHA-256 fingerprint of each file, and
`manifest/events.json` does the same for the stop-event files.
`manifest/static.json` lists the versions of the static schedule and which
one applied to each service day. The `crosswalk/` folder links the Passio and
Trillium schedule files, `timepoints/` holds the true timepoints taken from
the printed timetables, `quality/` holds the daily feed-quality figures,
`ontime/` holds the daily on-time summaries, `maps/` holds the route lines
the site draws, and `reports/` holds one report for each complete month.

Two files at the top of the `data` branch help a program find its way.
`files.csv` lists every file in the Releases, one row each, with its service
day, the kind of table it holds, its release, its plain name, its name in
the Release (`asset`), size, SHA-256 and the address to download it from.
Parsed tables and stop-event files uploaded since November 28, 2026 are
named in the Release by their plain name with the first 8 characters of
their SHA-256 before the extension (`stop-events-2026-11-27-1a2b3c4d.parquet`),
so a rebuilt file is added beside the old one; the manifests record that
name as `asset`. Older files and the raw archive, which is never rebuilt,
keep their plain names. Every program here saves a download under its
plain name.

`checks/gate.json` is the report of the publishing gate the branch's figures
passed: `passed` (always true on `data`), `mode` (`full`), `rules` and
`rules_count`, `problems` (empty), `notes`, `latest_service_date`,
`checked_commit` (the `data-staging` commit that was checked), `ran_at`, the
`workflow` and its `run_url`. `checks/gate-light.json` is the same for the
light gate (rules I1 to I8 and I13) that the comparison and validator jobs run when
they add files during the day. On `data-staging`, either file can also hold a
failed run, with its problems listed.

`checks/reproduce.json` is the last weekly rebuild of published days from
their raw files (`scripts/reproduce.py`): `ran_at`, the `machine`, the
`code_commit`, `days_compared`, `all_identical`, and for each day every
Release file with its published and rebuilt SHA-256 (`same`), the day files
compared without their time stamps, and the day's main figures, published
and rebuilt. `skipped` lists days made by an older version of a stage, which
cannot be compared; `command` is how to run the same check. `datapackage.json` is this codebook in a form a
program can read: every table with its columns, their types and units, in
the Data Package format. Both are written by `pipeline/datapackage.py`.

`reference/no-service-days.csv`, in the main branch, lists the holidays on
which Island Transit runs no service. On those days the day files carry
`service_expected: false`, and every figure that pools several days leaves
them out.

A service day is a calendar date in Pacific time (`America/Los_Angeles`).
Each row belongs to the day in which it was logged, and every timestamp is
in UTC. Three things are in Pacific time instead, because they describe the
schedule as riders see it: hours of the day (every `by_hour` section and
`start_hour`), the kind of day (`day_type`), and scheduled clock times
copied from the schedule files (`passio_time`).

In the CSV files on the `data` branch, a missing value is an empty cell,
true and false are written `true` and `false`, and no number is written in
scientific notation (`0.000063`, not `6.3e-05`). The files written before
November 22, 2026 had Python's `True`, `False` and `6.3e-05`; the values are
the same, and the files were rewritten in the new form that night
(`format/0.2.0`, `pipeline/common.py`).

## `raw-YYYY-MM-DD.parquet`

This file has one row for every time the collector asked the feed for
data, including the times it failed. It is the source of truth, and every
other file can be rebuilt from it.

| Column | Type | Meaning |
|---|---|---|
| `fetch_id` | integer | Unique, increasing id of the attempt |
| `feed` | text | `vehiclePositions`, `tripUpdates` or `serviceAlerts` |
| `scheduled_at` | timestamp | When the scheduler fired |
| `requested_at` | timestamp | When the request was sent. Empty for ticks skipped during backoff |
| `responded_at` | timestamp | When the whole response had arrived. Empty if there was none |
| `latency_ms` | integer | `responded_at` minus `requested_at` |
| `http_status` | integer | HTTP status. Empty if no response arrived |
| `bytes` | integer | Size of the response body |
| `sha256` | text | SHA-256 of the response body |
| `header_ts` | timestamp | The feed's own header timestamp. In practice this equals the request time, so it does not show whether the data is fresh |
| `entity_count` | integer | Number of entities in the feed message (vehicles, trip updates or alerts) |
| `newest_entity_ts` | timestamp | Latest vehicle or trip-update timestamp in the message |
| `error_class` | text | Empty for success. `timeout`, `network` (no response), `http` (status other than 200), `decode` (body is not a feed message), `backoff_skip` (tick skipped after repeated failures) |
| `error_msg` | text | Detail for the error |
| `collector_version` | text | Version of the collector code that made the attempt |
| `logged_at` | timestamp | When the row was written |
| `body` | bytes | The response body exactly as received (a GTFS-Realtime protobuf message when the fetch succeeded). Empty when there was no response |

To decode a body, you can use any GTFS-Realtime library or
`pipeline/parse/realtime.py` in this repository.

## `fetch-log-YYYY-MM-DD.csv`

This file has the same rows and columns as the Parquet file, minus the
`body` column.

## `standby-fetch-log-YYYY-MM-DD.csv` and `standby-YYYY-MM-DD.parquet`

Since November 28, 2026 a second collector, the standby, asks the same two
feeds (`vehiclePositions` and `tripUpdates`) for data once a minute. It runs
in a separate free Supabase project in another region (us-east-2), so an
outage of the main collector does not stop it. The standby fetch log has one
row for every attempt the standby made that day, in the columns of the fetch
log above; its `fetch_id` is the standby's own count and has nothing to do
with the main collector's.

The standby file holds only the standby's good responses (HTTP 200, no error)
from minutes in which the main collector stored no good response of the same
feed. A minute here is a clock minute in UTC, judged by `requested_at`. Its
columns are those of the raw file, and its `fetch_id` is again the standby's.
A day the main collector never missed has no standby file. Both files sit in
the same `raw-YYYY-MM` release as the day's raw file, and the `standby`
block of `manifest/raw.json` describes them.

The parsed tables read the standby file beside the raw file, so a bus seen
only by the standby still appears in them, with its standby fetch id made
negative (see Parsed tables).

## `static-YYYY-MM-DD-<source>-<id>.zip`

Each of these is a schedule download saved exactly as it arrived. The
`source` is either `passio`, which we download twice a day, or `trillium`,
which we download weekly. The Passio zip sometimes arrives without its
calendar files and its central directory (the index a zip file normally ends
with). We archive those files as they came, and `pipeline/gtfs/zipread.py`
can still read them.

## Parsed tables

Each night, `pipeline/tables/build.py` reads `raw-YYYY-MM-DD.parquet` and
writes one Parquet file per table per service day into the `parsed-YYYY-MM`
release. Every field the feed is able to send gets its own column. When the
feed didn't send a field, that cell is left empty (null), and we never fill
it in.

We fetch the feeds every 20 seconds, but most values change less often than
that, so each row is a run. A run is a stretch of successful fetches in a row
in which one item, such as a vehicle, a trip, a stop prediction or an alert,
reported exactly the same values. The run ends when any value changes, when
the item drops out of a fetch, or when a fetch of that feed fails. Every
table ends with these columns:

| Column | Type | Meaning |
|---|---|---|
| `first_fetch_id`, `last_fetch_id` | integer | First and last fetch of the run; join to the fetch log. A negative id is a standby fetch: `-1234` is fetch 1234 of the standby fetch log |
| `first_requested_at`, `last_requested_at` | timestamp | When those fetches were requested |
| `times_seen` | integer | Number of fetches in the run |

Since `tables/0.2.0` (November 28, 2026), a day with a standby file also
reads it. Its responses join the day's fetches in time order, each one
placed before the first main fetch that was requested after it, and a run
can then span main and standby fetches. Rows are written in the order their
runs started. On days without a standby file the tables are exactly what
`tables/0.1.0` wrote, apart from the version in the file's metadata.

We convert the times the feed sends (`vehicle_ts`, `trip_update_ts`,
`arrival_time`, `departure_time` and alert periods) from Unix seconds to UTC
timestamps. We don't keep the feed's entity ids, because they only number
the items within each message and shift whenever vehicles come and go.

### `vehicles-YYYY-MM-DD.parquet`

This table has one row per vehicle per run. In practice that comes to
one row for each position report a vehicle sends (`vehicle_ts`).

| Column | Meaning |
|---|---|
| `vehicle_key` | `vehicle_id`, or `entity:<id>` if the feed sent no vehicle id |
| `vehicle_id`, `vehicle_label` | Vehicle id and the label shown on the bus |
| `vehicle_ts` | Time of the position report, as sent by the vehicle |
| `trip_id`, `route_id`, `direction_id`, `start_date`, `start_time`, `trip_schedule_relationship` | The trip the vehicle reports. `direction_id`, `start_date` and `start_time` have not been sent so far |
| `lat`, `lon`, `bearing`, `speed`, `odometer` | Position; speed in meters per second |
| `current_stop_sequence`, `stop_id`, `current_status` | The stop the vehicle reports. `current_status` has not been sent so far |
| `congestion_level`, `occupancy_status`, `occupancy_percentage` | As sent |

### `trip-updates-YYYY-MM-DD.parquet`

This table has one row per trip per run.

| Column | Meaning |
|---|---|
| `trip_key` | `trip_id`, or `entity:<id>` if the feed sent no trip id |
| trip columns | As in `vehicles` |
| `vehicle_id` | Vehicle assigned to the trip. The feed also lists upcoming trips that have no vehicle yet |
| `trip_update_ts` | Time of the update |
| `trip_delay` | Trip-level delay in seconds, if sent |
| `stop_time_update_count` | Number of stops with a prediction |

### `trip-update-stops-YYYY-MM-DD.parquet`

This table has one row per predicted stop per run. Each row is the
prediction for one stop on one trip, for as long as that prediction stayed
the same.

| Column | Meaning |
|---|---|
| `trip_key`, trip columns, `vehicle_id`, `trip_update_ts`, `trip_delay` | As in `trip-updates` |
| `stop_sequence`, `stop_id` | The stop |
| `arrival_time`, `departure_time` | Predicted times |
| `arrival_delay`, `departure_delay`, `arrival_uncertainty`, `departure_uncertainty` | In seconds, if sent |
| `stop_schedule_relationship` | As sent |

### `alerts-YYYY-MM-DD.parquet`

This table has one row per alert per run, identified by the alert's
`entity_id`.

| Column | Meaning |
|---|---|
| `entity_id` | The alert's id in the feed |
| `active_periods` | List of start and end times |
| `cause`, `effect` | As sent |
| `header`, `description`, `url` | English text (or the first translation) |
| `route_ids`, `stop_ids`, `trip_ids` | What the alert applies to |

## `timepoints/<passio version>__timetable-<date>-<hash>/`

`pipeline/gtfs/timepoints.py` builds one of these folders for each pairing of
a Passio version with the printed timetable in effect. In the folder name,
`<date>` is the date the timetable took effect, and `<hash>` is a fingerprint
of the reference files and the matching code, so a change to either one
produces a new folder.

The printed timetables are Island Transit's service guides, and the stops
they print times for are the published timepoints. We keep them in
`reference/` (its README explains how). Our code matches each printed stop
name to a Passio stop on the same route, either because the names are
similar or because a person reviewed the match and wrote it down as an
override. When a name fits more than one stop, or none at all, we leave it
unresolved instead of guessing.

| File | Contents |
|---|---|
| `timepoints.csv` | One row per printed stop and matched Passio stop: route, day type, direction, printed order and name, `passio_route_id`, `passio_direction_id`, `passio_stop_id`, `passio_stop_name`, and `match` (`name <score>`, `override`, or the reason it is unresolved) |
| `summary.json` | Reference date, printed names, resolved names, the unresolved names with reasons, the number of timepoint route-stop pairs, and (since `timepoints/0.2.0`) the number of route, direction and stop triples |

| `timepoints.csv` column | Meaning |
|---|---|
| `route_short_name` | The route number as printed in the guide |
| `day_type` | The kind of day the printed timetable is for: `weekday`, `weekday AM`, `weekday PM`, `weekday AM and PM`, `saturday` or `weekend` |
| `direction` | The direction as printed, such as `northbound` or `loop` |
| `order` | Position of the stop in the printed timetable, counting from 1 |
| `printed_stop` | The stop's name as printed |
| `passio_route_id`, `passio_stop_id`, `passio_stop_name` | The Passio route and stop the printed stop was matched to. The stop id and name are empty when the printed name is not a stop |
| `passio_direction_id` | The Passio direction (`direction_id` in Passio's `trips.txt`) whose trips run the way the printed timetable reads. The stop counts as a timepoint only for trips going that direction. Since `timepoints/0.2.0`; lists made before have no such column |
| `match` | How the match was made: `name` and a similarity score from 0 to 1, `override` for a match a person reviewed, or the reason there is none |

Where a route prints separate timetables for different kinds of day (the
`day_type` column: weekday, Saturday and so on), a service day uses only the
rows for its own kind of day. A route that prints nothing for that kind of
day uses all of its rows.

## `timepoints/printed-check.json`

Since `printed/0.1.0` (November 28, 2026), written by the static stage
(`write_printed_check` in `pipeline/gtfs/__main__.py`, with
`pipeline/gtfs/printed.py`) every night. It compares the times Island Transit
prints in its service guides, kept in `reference/timetable-times-<date>.csv`,
with the times in the Passio schedule the feed follows. It carries no time
stamp, so it changes only when a result does.

`current` is the date the printed timetable in effect on the latest archived
day took effect. `exact_note_below` (0.95) is the share of exact times below
which `scripts/anomaly.py` writes a note. `references` has one entry for
each times file:

| Field | Meaning |
|---|---|
| `reference`, `times_file`, `times_sha256` | The timetable's date, its times file in `reference/` and that file's SHA-256 |
| `in_effect` | True when the timetable was in effect on an archived day. It is then compared with the Passio version of the latest such day; a timetable not yet in effect is compared, as a preview, with the version of the latest archived day |
| `passio_version`, `passio_version_of` | The Passio version compared and the day it was taken from |
| `compared_on` | For each kind of day (`weekday`, `saturday`, `sunday`), the date whose Passio calendar gave the trips: the first such date on or after the later of `reference` and `passio_version_of` |
| `printed_times` | Times in the times file |
| `comparisons` | Printed times times the kinds of day they cover: a weekend time is compared with the Saturday and with the Sunday trips |
| `printed_rows`, `printed_rows_tied_to_a_trip` | Rows of printed tables, each a trip, for every kind of day compared, and those tied to a Passio trip |
| `compared`, `exact`, `within_1_min` | Comparisons with a Passio time, those equal to the minute, and those at most one minute apart |
| `exact_share`, `within_1_min_share` | `exact` and `within_1_min` divided by `compared`, to four decimals |
| `not_compared` | Comparisons without a Passio time, by reason: `no matching trip` (the printed row was tied to no trip that day, such as a trip run only on request) or `stop not on the trip` |
| `by_route` | For each route and kind of day: `printed`, `compared`, `exact`, `within_1_min` |
| `worst` | Up to 20 comparisons that differ, largest difference first: `route`, `day_type`, `direction`, `trip` (row in the printed table), `printed_stop`, `printed` and `passio` (24-hour clock), `diff_min` (Passio minus printed, minutes), `passio_trip_id`, `compared_on`, `status` |

The times files in `reference/` have one row per printed time:

| `timetable-times-<date>.csv` column | Meaning |
|---|---|
| `route_short_name`, `day_type`, `direction` | The printed timetable, as in `timepoints.csv`; `day_type` is the kind of day the table is printed for (`weekday`, `weekend`, `saturday`, `sunday`, or the NAS Whidbey labels) |
| `trip` | The trip's row in the printed table, counting from 1 |
| `column` | The time's column among the table's timepoints, counting from 1 |
| `printed_stop` | The printed stop, spelled as in `timetable-timepoints-<date>.csv` |
| `time` | The printed time on a 24-hour clock, `HH:MM` |
| `note` | A note letter printed beside the time (such as `N`, `H` or `R`), or `*` for a stop served on request |
| `source_pdf` | The guide the time was read from |

## Stop events

Each night `pipeline/events/infer.py` builds these files, using the method
in `docs/methods.md`, section 3, and stores them in the `parsed-YYYY-MM`
release.

### `stop-events-YYYY-MM-DD.parquet`

This table has one row for every scheduled stop of every trip in that day's
Passio schedule, whether or not we observed it.

| Column | Meaning |
|---|---|
| `trip_id`, `route_id`, `stop_sequence`, `stop_id` | Passio ids |
| `vehicle_key` | The vehicle whose reports were used; empty if none carried the trip id |
| `is_first_stop`, `is_last_stop` | Position in the trip |
| `is_timepoint` | A true timepoint (`timepoints/`): the stop is printed in Island Transit's timetable for this route and, since `events/0.3.2`, for this trip's direction |
| `stop_distance_m` | The stop's distance along the trip's shape; empty if the stop is `unplaced`. Where two points on one stretch of the shape are equally near the stop, the earlier one (since `events/0.3.1`) |
| `stop_offset_m` | How far the stop sits from the shape at that point, in meters (since `events/0.3.0`) |
| `scheduled_arrival`, `scheduled_departure` | Passio schedule, as UTC timestamps |
| `arrival_time` | When the bus first came within 40 meters (about 130 feet) of the stop along the shape. At a trip's last stop, if that was not seen, since `events/0.6.0`: when the bus came inside a circle of 100 meters (about 330 feet) around the stop, after the trip's other timed stops (`report_source` starts with `terminal_`) |
| `departure_time` | When it moved more than 40 meters past the stop. At a trip's first stop, if that was not seen, since `events/0.6.0`: when the bus last left the 100-meter circle around the stop before its other timed stops (`report_source` starts with `terminal_`) |
| `arrival_gap_s`, `departure_gap_s` | Seconds between the two position reports the time was interpolated from |
| `arrival_status`, `departure_status` | `observed`; `gap` (reports more than 120 s apart, no time given); `not_reached` (tracking ended before the stop); `past_when_first_seen`; `skipped` (the bus left out the part of the shape the stop is on); `no_shape` (the trip has no shape); `unplaced` (the stop could not be placed on the shape in stop order within 150 m of it); `no_reports` (no vehicle carried the trip id); `not_applicable` (no arrival at the first stop, no departure at the last); since `events/0.9.0` `not_near` (tracking along the shape gave a time, but the bus never came within 100 m of the stop's place on the shape, so the time is dropped) and `on_request` (a timepoint whose printed time the guide marks `*`, served on request, that the bus never came within 100 m of: nobody asked for it, so it is not a scheduled departure; `pipeline/events/onrequest.py`) |
| `report_source` | Where the two position reports that timed this stop came from (the least direct of them if the arrival and departure differ): `own` (the trip's own id), `borrowed_before` (the same bus before its first report under this trip's id, often still showing the previous trip's id at the first stop), `borrowed_after` (the same bus after its last report under this trip's id, often already showing the next trip's id), `borrowed_within` (the same bus between them, with no trip id or another one); since `events/0.6.0` also `relay` (a second bus that took the trip over, or handed it over, on the way); since `events/0.7.0` also `stale_trip_id` (no report named the trip; a bus the trip updates named for it drove it while showing another trip's id, `stale_trip_id_check` in the trip tracks) and, at a first or last stop timed by the 100-meter circle, `terminal_` followed by one of the others (`terminal_borrowed_after`: the bus already showed its next trip); since `events/0.9.0`, at a stop tracking called `skipped` that the bus passed within 100 m of, `nearest_` followed by one of the others (timed at the bus's nearest pass of the point 40 m past the stop, or before it for an arrival). Empty when the stop was not observed. Since `events/0.5.0` (`docs/methods.md`, section 3) |
| `report_before`, `report_after` | Only for a departure we could not time (the arrival at a trip's last stop) whose status is `gap`, `not_reached` or `past_when_first_seen`: when the two tracked position reports either side of the stop were sent, UTC. A `gap` has both; `not_reached` has only `report_before`, the last report tracked; `past_when_first_seen` only `report_after`, the first. Empty otherwise, and when the 100-meter circle timed the stop. The quality stage reads them to find out why the feed went quiet (`events.quiet`). Since `events/0.8.0` |

### `trip-tracks-YYYY-MM-DD.parquet`

This table has one row per scheduled trip. It shows which vehicles carried
the trip's id and how many of their position reports we used. It also shows
why we set the rest aside: they came before the trip started
(`reports_before_start`) or after it ended (`reports_after_end`), they were
more than 100 meters (about 330 feet) from the route's shape (`off_shape_reports`), or the bus was
moving the wrong way (`wrong_direction_reports`). Finally, it shows how far
along the shape we followed the bus and which parts of the shape it left out
(`shape_skips`, `skipped_m`). We measure `shape_length_m` after collapsing
retraced segments (`docs/methods.md`, section 3).

| Column | Meaning |
|---|---|
| `trip_id`, `route_id` | Passio ids |
| `scheduled_start`, `scheduled_end` | First scheduled departure and last scheduled arrival, UTC |
| `vehicles_with_trip_id` | Vehicles that carried the trip's id within 30 minutes of its schedule |
| `vehicle_key` | The one whose reports were used (the one with the most) |
| `position_reports` | That vehicle's reports in the window |
| `glitch_reports` | That vehicle's reports in the window that were left out as GPS glitches (`pipeline/glitch.py`, `docs/methods.md` section 3). `position_reports` does not include them. Since `events/0.4.0` |
| `reports_borrowed_before`, `reports_borrowed_after`, `reports_borrowed_within` | Reports of the same bus under another trip id or none that the trip also used: before its first own report (from 30 minutes before its start, or the end of the bus's previous trip if later), after its last own report (up to 30 minutes after its end, but not past the moment the bus left its next trip's first stop), and in between. `position_reports` counts only its own. Since `events/0.5.0` |
| `relay_vehicle_key` | A second vehicle that ran part of the trip under its id, right before or right after the chosen one: its reports end at most 5 minutes before the other's begin and within 300 meters (about 1,000 feet) of that place. Empty if none. Since `events/0.6.0` |
| `reports_relay` | The relay vehicle's reports the trip used; 0 if none |
| `relay_from`, `relay_to` | The relay vehicle's first and last report used, UTC; empty if none |
| `reports_stale_trip_id` | For a trip no report named, the reports of a bus the trip updates named for it, sent under another trip's id or none and used by no other trip, that timed this trip (the stale trip id rule, `docs/methods.md` section 3); 0 otherwise. `vehicle_key` is then that bus and `position_reports` is 0. Since `events/0.7.0` |
| `stale_trip_id_check` | For a trip no report named that the trip updates named a bus for (and the feed did not mark canceled): `timed`, or the check the best bus failed: `not_reporting` (no free report in the window), `few_stops` (under 60% of stops timed, or less than 90% of the shape followed), `off_shape` (over 20% of the reports off the shape or going the other way), `off_schedule` (median departure more than 10 minutes early or 30 minutes late), `rival_trip` (another scheduled trip fits the same reports about as well), `overlap` (the stretch encloses another trip's reports). Empty for every other trip. Since `events/0.7.0` |
| `reports_used` | Reports placed on the shape |
| `first_report_used`, `last_report_used` | The first and last report the trip used, on the shape or for the 100-meter circle at its first and last stop, UTC. The quality stage counts the reports outside every trip's span (`between_trips`). Since `events/0.6.0` |
| `reports_before_start`, `reports_after_end` | Reports from before tracking began or after the bus reached the end; never compared with the shape |
| `off_shape_reports`, `wrong_direction_reports` | Reports set aside while tracking. Since `events/0.3.1`, a report equally near two segments of the shape is measured on the earlier one, and one nearest a corner has its direction checked against the segment leaving the corner, so the counts are the same on any computer (`docs/methods.md`, section 3) |
| `shape_id`, `shape_length_m` | The trip's shape and its length |
| `max_distance_m` | How far along the shape the bus was followed |
| `shape_skips`, `skipped_m` | Stretches of the shape the bus left out, and their total length |
| `problem` | Empty, or why the trip could not be read from the schedule files (since `events/0.3.0`); such a trip has no stop events |

## `ontime/`

`pipeline/events/ontime.py` writes `ontime/days/YYYY-MM-DD.json` and
`ontime/daily.csv`, following `docs/methods.md`, section 4. The counts are
of scheduled timepoint events, meaning a trip's scheduled time at one of its
true timepoints. We always report `observed_share` next to the on-time
share, and we never count an event as late just because we have no time for
it. Events scheduled before collection began are left out.

Each day file breaks the counts down by route and by hour in Pacific time.
Since `ontime/0.2.0` it also breaks them down by route and timepoint stop
(`by_route_stop`), with the stop's name, its median stop sequence and every
deviation in whole seconds (`deviations_s`). Since `ontime/0.5.0`,
`by_trip` gives, for each trip with any timed timepoint, the number of its
timepoint departures we timed and the number on time, as a pair
`[observed, on_time]`; the headline's range resamples these. Since
`ontime/0.6.0`, each stop in `by_route_stop` has its `position` in the trips
that serve it (`first`, `middle` or `last`, whichever most of its events are;
`middle` on a tie), and `by_position` gives the same counts as the day's
totals for the events at a trip's first stop, its middle stops and its last
stop, so the gap between them can be seen. Since `ontime/0.7.0`, `untimed`
says why departures have no time: `departures` (scheduled minus observed),
`by_reason` (every reason, zero or not) and `by_position` (the same for a
trip's first, middle and last stops). The reasons come from the event's
status in the stop-event file: `gap` (the feed went quiet around the stop),
`skipped` (the bus left out that part of the route), `not_reached` (the bus
stopped reporting before it got there), `no_reports` (the trip sent
nothing), `past_when_first_seen` (the bus was already past the stop when
it first reported) and, since `ontime/0.9.0`, `not_near` (the bus never came
within 100 meters of the stop). `by_cell` counts the day's events in cells of route,
hour band of the scheduled time (Pacific: `early` before 7 AM, `morning`
7 to 9, `midday` 9 to 3 PM, `afternoon` 3 to 6, `evening` from 6) and
position, keyed `route|band|position`, each as `[scheduled, observed,
on_time]`, and `by_trip_cell` gives the same for each trip, so the headline
can weight timed departures and resample whole trips. Since `ontime/0.8.0`,
`last_stop_early_arrivals` counts the arrivals at a trip's last stop more
than a minute early, which `on_time` includes; the comparisons count them as
early (`compare/summary.json`). The `validation` section holds
the automatic checks of the method (`pipeline/events/validate.py`,
`docs/methods.md`, section 5). It shows how often our departures agree with
the feed's `current_stop_sequence`, overall and by route, and how many
travel times between stops run backwards or go faster than 35 m/s (about 78
mph), with the fastest listed. Each of those gives the distance in `meters`
(named `metres` in files written before `validate/0.2.0`, November 22,
2026). `daily.csv` carries the agreement share as `feed_agreement_share`. Since `validate/0.3.0` it also has
`trip_offsets`: for each route, how many measured trips ran a steady few
minutes off the schedule (spread under 60 seconds, median beyond 4 minutes),
and `flagged_routes`, the routes where half or more did, which is what a
wrong schedule would look like. Since `ontime/0.4.0` the day file has
`canceled`, the trips the feed said were canceled (`trip_ids`) and how many
of their timepoint events were left out of every count
(`timepoint_events_left_out`). Since `ontime/0.9.0` it also has
`on_request`: timepoint events with status `on_request` (served on request,
and nobody asked for it), left out of every count the same way, with
`timepoint_events_left_out` and `by_route`. It has `continuity` (since `events/0.5.0`):
how many buses ran trips, how many ran two or more routes, how many pairs of
trips one bus ran one after the other, how many of those pairs Passio's
schedule puts in different blocks (`block_disagreements`; the feed shows
what the bus did, so these are reported, not corrected), and how many trips
used reports their bus sent under another trip id or none. Since
`events/0.6.0`, `continuity.relays` counts the trips a second bus took over
or handed over on the way (`relay_vehicle_key` in the trip tracks).

| `daily.csv` column | Meaning |
|---|---|
| `service_date` | The service day |
| `scheduled` | Scheduled timepoint events |
| `observed`, `observed_share` | Those we could put a time on, and their share of `scheduled` |
| `on_time`, `early`, `late` | Observed events from 1 minute early to 5 minutes late, earlier, and later |
| `on_time_share_of_observed` | `on_time` divided by `observed` |
| `deviation_s_median` | Median of measured minus scheduled time, seconds; positive is late |
| `feed_agreement_share` | Share of inferred departures that agree with the feed's change of stop (check 2) |
| `service_expected` | False on a holiday with no service (`reference/no-service-days.csv`) |
| `ontime_version` | Version of the on-time code |

Every median here is the middle value, or the average of the two middle
values when the count is even (since `ontime/0.3.0`; before that it was the
upper of the two).

`ontime/field-check.json`, written by `pipeline/events/field.py`, holds the
field check (`docs/methods.md`, section 5, check 1). Its `overall`,
`arrival`, `departure`, `pass` and `by_stop` sections each give the number
of timed moments scored, the bias, and the median and mean absolute
difference, all as our time minus the timed one in seconds, along with the
shares within 30 and 60 seconds. The `pass` section covers moments when the
bus was level with the stop, compared with the midpoint of our arrival and
departure. `meets_target` compares the mean absolute difference with 30
seconds once at least `target_min_n` moments (five) have been timed, and is
empty before that. `pairs` lists every comparison. We count separately any rows
whose day hasn't been processed yet, that match no scheduled event, or whose
moment has no inferred time.

`ontime/routes.csv`, from `pipeline/events/routes.py`, has one row per
service day and route.

| `routes.csv` column | Meaning |
|---|---|
| `service_date` | The service day |
| `route_id` | Passio's id for the route |
| `route_name` | The route's number, or its name when it has no number |
| `scheduled`, `observed`, `on_time`, `early`, `late` | Counts of the route's timepoint events that day, as in `daily.csv` |
| `observed_share`, `on_time_share_of_observed` | `observed` divided by `scheduled`, and `on_time` divided by `observed` |
| `deviation_s_median` | Median of measured minus scheduled time, seconds; positive is late |

Shares in the `ontime/` files are rounded to four decimal places, and
shares in the `quality/` files and the monthly reports to six. Every share
is a fraction from 0 to 1, not a percentage.

`ontime/recent.json` pools the last 28 calendar days, overall, by route, and
by route and timepoint stop. It adds up the counts, recomputes the shares
from those sums, and gives the median and quartiles of the deviations, along
with each route's daily on-time and observed shares. Days with no service
are left out and listed in `days_without_service`. Since `routes/0.2.0`
(`routes_version`) it pools only the days measured against the printed
timetable in effect on the last day (`timetable_reference`). When that
leaves out earlier days of the 28, `schedule_change` gives the date the new
timetable took effect (`effective`), how many days were left out
(`days_left_out`) and the last of them (`last_day_left_out`); otherwise it
is empty. One limit remains: if Passio gave its stops new ids without a new
printed timetable, a route's stop list could show the old and the new id
for up to 28 days. The site's route pages read from this file.

### `ontime/headline.json` and `ontime/periods.json`

Since `periods/0.1.0` (November 27, 2026), written by `pipeline/periods.py`
from the day files each night. `headline.json` pools the last 28 days on
which Island Transit ran service (`current`). Unlike `recent.json`, it does
not start over at a new printed timetable (`timetables` lists those it
spans). Once 14 or more service days come before that window, `previous`
pools up to 28 of them, and `change_points` is the change in the on-time
share in percentage points; until then both are empty. Since
`periods/0.2.0`, `current.on_time_share_interval95` gives a 95% range for
the on-time share (`low`, `high`) from 2,000 resamples of whole trips
(`trips`, `resamples`, `method`; `docs/methods.md`, section 4), or nothing
when a day in the window was made before `ontime/0.5.0`. Since
`periods/0.3.0` (November 28, 2026), `current` also says how sure the
figure is (`docs/methods.md`, section 4, "How sure we are"):

- `untimed`: the scheduled departures we could not time, pooled over the
  window: `departures`, `by_reason`, `by_position` (for each of `first`,
  `middle` and `last`: `scheduled`, `observed`, `untimed`,
  `observed_share` and `by_reason`) and `reason_names`, a plain name for
  each reason.
- `bounds`: the worst-case range of the on-time share of scheduled
  departures. `low` counts every untimed departure as late (on time over
  scheduled), `high` counts every one as on time ((on time plus untimed)
  over scheduled).
- `adjusted`: the on-time share of scheduled departures with each timed
  departure weighted by scheduled over timed departures in its cell
  (`value`), its 95% range from 2,000 resamples of whole trips
  (`interval95`), the largest weight (`max_weight`), and `shown`, true while
  every weight stays under `max_weight_shown` (10). Cells with fewer than
  `min_timed_per_cell` (10) timed departures are merged, first with the
  other small cells of their route and hour band (`route|band|*`), then of
  their route (`route|*|*`), then all that is left (`*|*|*`). `cells` lists
  each cell with its counts and the day files' cells it holds (`members`);
  `scheduled_left_out` counts departures in cells with nothing timed, which
  are left out. Empty when a day in the window was made before
  `ontime/0.7.0`.

`spark` has one
point per day of the window. `periods.json` has the same figures by
`hour` of the day (pooled over the 28 service days, and for the latest day
alone), by `day`, by `week` (Monday to Sunday, Pacific time) and by `month`.
A week or month the archive does not cover from start to end is marked
`partial`; days without service are left out of the weeks and months and
listed. Counts are sums; shares are recomputed from them; the median
deviation comes from every pooled deviation (`deviations_s`, kept by hour
in the day files since `ontime/0.4.1`). The publishing rule I8 checks that
each of these equals the sum of its days.

Since `periods/0.4.0` (November 28, 2026), `headline.json` also has
`since`, the whole archive for the line under the headline:
`first_service_date` and `last_service_date` (the first and last day
files), `days` and `service_days`, `departures_scheduled`,
`departures_timed` and `departures_on_time` (summed over every service
day), and `feed_responses_archived` (the `ok_rows` of `manifest/raw.json`
for the same days: every saved answer of the three live feeds).

### `ontime/highlights.json`

Since `periods/0.4.0` (November 28, 2026), written by `pipeline/periods.py`
over the same window as `headline.json` (`first_service_date`,
`last_service_date`, `days`, at most `window_service_days`). `system` holds the window's
timed departures (`observed`), those on time (`on_time`) and their share.

`running_late` says which routes and times of day ran clearly worse than
the system (`docs/methods.md`, section 4, "Running late"). `groups` lists
every route (`kind` `route`, `key` the route id, with `short_name` and
`long_name`) and time of day (`kind` `time_of_day`, `key` one of `early`,
`morning`, `midday`, `afternoon`, `evening`, with `hours`, the first hour
and the hour after the last, Pacific time; `band_hours` lists them all)
with at least `min_observed` (10) timed departures: `observed`, `on_time`,
`on_time_share_of_observed`, `interval95` (95% range from 2,000 resamples
of whole trips: `low`, `high`, `trips`, `resamples`, `method`) and
`below_system`, true when `interval95.high` is under the system's share.
`items` holds the groups below the system, lowest share first, at most
`max_items` (3); it is empty when none is. `running_late` is empty when a
day in the window was made before `ontime/0.7.0`.

`ferry_terminals` has one entry for each row of
`reference/ferry-terminals.csv`: `stop_id`, `stop_name`, `terminal`,
`ferry_route`, `bus_routes` (route numbers as printed), `routes_not_found`
(numbers the window's day files do not have), the stop's `scheduled`,
`observed` and `on_time` departures summed over those routes and the
window, `on_time_share_of_observed`, and `routes`, the same counts for each
route with its `position` in the trip (`first` and `middle`: departures;
`last`: arrivals, where arriving early counts as on time, as in the
headline). The publishing rule I8 checks every count against the day files
and the choice of `items` against its rule.

## `maps/<passio version>__timetable-<date>-<hash>.json`

`pipeline/gtfs/routemap.py` writes one of these for each timepoints folder.
For each route it records the id, the short and long names, Passio's color
for the route, the number of trips, and the route's paths. Each path is a
Passio shape with any stretch drawn forward, back and forward again
collapsed, simplified so it stays within 5 meters (about 16 feet) of the original, and stored as
`[lon, lat]` pairs rounded to 5 decimal places. `timepoint_stops` lists every
printed-timetable stop that was matched to a Passio stop, with its position
and the routes it serves, and `bbox` gives the map's edges as west, south,
east and north.

## `quality/`

`pipeline/quality/metrics.py`, `pipeline/quality/stops.py` and
`pipeline/quality/gaps.py` compute these files for each service day once
its raw file, parsed tables and pinned schedule all exist. The definitions
are in `docs/methods.md`, section 2.

`quality/days/YYYY-MM-DD.json` holds every measure for the day, grouped
under `paradata`, `nonresponse`, `coverage`, `measurement`, `processing` and
`events`. The `events` group holds the measures built on our inferred stop
times, and it is empty when a day has none. Since `quality/0.7.0`, each
minutes-ahead block of `events.prediction_error.by_horizon_min` also has
`quantiles_20_s`: the 2.5th, 7.5th and so on up to the 97.5th percentile of
the prediction error in seconds (predicted minus our time), for a chart of
20 dots. Since `quality/0.8.0`, `events.stop_coverage.timepoints` and
`events.stop_coverage.all_stops` have `by_position` (`first`, `middle` and
`last`, each with `scheduled`, `observed` and `coverage`), and
`events.between_trips` counts the position reports that no trip used, as
`docs/methods.md` section 2 describes: `position_reports`, `in_trips`,
`between_trips` and `between_trips_share`, then `deadhead` (driving or
waiting with no trip, split in `deadhead_by` into `between_two_trips`,
`to_or_from_the_depot` and `depot_area`) and `unassigned` with
`unassigned_share`. `depot_area` gives the box we use for the stretch
between Greenbank and Coupeville (south, north, west and east edges, in
degrees). The file also records which
schedule we used (`schedule`) and the SHA-256 fingerprints of the input
files (`inputs`). We recompute a day when `QUALITY_VERSION` changes or when
its parsed tables or stop events are rebuilt, or when its schedule version or
timepoint list changes. When many days are waiting, each
nightly run handles new days first and then works back through the rebuilds,
newest first, seven days at a time. Since `quality/0.3.0`, `coverage.trips` lists
every scheduled trip we could have observed, stored as `columns` and
`rows`. Each row gives the `trip_id` and `route_id`, the Pacific hour of the
trip's first departure (`start_hour`), how many scheduled trips were in
service at that moment counting this one (`scheduled_in_service`), and
whether any position carried the trip's id within 30 minutes of its schedule
(`observed`). Since `quality/0.5.0` each row also says whether the feed
marked the trip as canceled (`canceled`), and `coverage` carries the number
of such trips (`canceled_trips`), how they were marked (`canceled_by`, by a
`flag` on the trip or by an `alert`), their ids (`canceled_trip_ids`), how
many of them a bus reported anyway (`canceled_but_observed`), and
`trip_coverage_excluding_canceled`, which is trip coverage with the canceled
trips that no bus reported taken out of the scheduled trips. `trip_coverage`
itself still counts every scheduled trip. Two more counts show whether the
feed uses these signals at all: `stop_updates_flagged_skipped` is the number
of stop predictions marked `SKIPPED`, and `alerts_seen` is the number of
alert rows that day. Under `paradata.tripUpdates.refresh` we record how
often trip updates really change. A pair is two consecutive fetches that
both listed a trip (`pairs`); it `changed` when the trip's update differed
between them. `update_interval_s_median` and `update_interval_s_p90` are the
time between the feed's own timestamps on two successive updates of a trip.
Since `quality/0.9.0`, `processing.standby_status` copies the `status` of the
day's `standby` block in `manifest/raw.json` (empty before November 28, 2026,
and while the standby has not been read for the day), and
`processing.standby_minutes_used` gives, per feed, the minutes in which the
main collector stored no good response and the standby's response was used
instead. `processing.parser` counts those responses as `standby_used`. The
collector uptime and the other `paradata` measures describe the main
collector alone. A day is also recomputed when its standby status changes.

Since `quality/0.10.0`, `events.quiet` explains each untimed timepoint
departure whose reason is `gap` or `not_reached` (`docs/methods.md`, section
2, "Where the feed goes quiet"; `pipeline/quality/quiet.py`). `departures`
counts them (it equals the two reasons in
`events.stop_coverage.timepoints.not_observed_by_reason`), `by_class` sorts
them into one of seven classes, and `by_reason` does the same for each reason.
The classes are `kept_reporting` (the bus kept sending positions, but they
did not follow the route's shape in order, so tracking set them aside),
`our_requests` (our collector had no good answer for more than 120 seconds
while the bus was quiet), `feed_wide` (every other bus that had just reported
fell silent too), `rest_of_day` (the bus sent nothing more that day),
`layover` (the bus stood still within 300 meters, about 1,000 feet, of the
trip's first or last stop and came back later), `along_route` (any other
quiet spell) and `unmatched` (no report of the bus has the time
`report_before`). `kept_reporting_by_route` counts the first class by route.
`spells` lists each quiet spell once, as `columns` and `rows`, with `count`,
`by_class` and three medians: `quiet_s_median` (how long the bus was quiet),
`first_seen_age_s_median` (how old its last position was when our request
first saw it) and `last_seen_age_s_median` (how old it was when the feed
listed it for the last time, after which the feed dropped the bus).
`all_reports_first_seen_age_s_median` gives the first of these for every
report of the day, for comparison. `params` records the limits used.

| `events.quiet.spells` column | Meaning |
|---|---|
| `vehicle_key` | The bus |
| `quiet_from`, `back_at` | When it sent its last report before the spell and its next report, Pacific time with the offset; `back_at` is empty if it sent none for the rest of the day |
| `quiet_s` | Seconds between them |
| `hour` | The Pacific hour of `quiet_from` |
| `class` | The spell's class, as above (the class of every departure in it) |
| `lat`, `lon`, `speed` | Where the bus was and how fast it was moving (meters per second) at its last report |
| `stop_id`, `stop_name`, `stop_m` | The stop nearest that position in the day's Passio schedule, and how far it was in meters. It names the place; the bus need not have been at the stop |
| `at_route_end` | True when the last position was within 300 meters of the trip's first or last stop |
| `back_lat`, `back_lon`, `moved_m` | Where the bus was at its next report, and how far that is from its last position in a straight line, in meters |
| `first_seen_age_s`, `last_seen_age_s` | How old the last position was when our first request saw it, and when the last request that still listed it was made, in seconds |
| `others_before`, `others_after` | Other buses that reported in the 2 minutes before the spell, and how many of them reported again from 30 seconds to 2.5 minutes after its start |
| `longest_wait_s` | The longest stretch in the spell with no good vehiclePositions answer to our requests (HTTP 200), in seconds |
| `route_ids` | The routes of the untimed departures in the spell |
| `departures` | How many untimed departures fell in the spell |

Since `quality/0.11.0`, a second file for each day,
`quality/roads/<date>.json`, describes the parts of routes buses leave out
and the roads they really drive (`docs/methods.md`, section 2, "Parts of
routes buses leave out"; `pipeline/quality/roads.py`). It is written with
the day file and carries the same `service_date` and `quality_version`, and
two blocks, `skipped` and `driven`. It is kept apart from the day file
because it is about four times its size and the Data quality page loads the
latest day file. Both blocks are measurement only: no stop is timed from
them.

`skipped` has one row per route and stop that a tracked trip passed
(any status but `no_reports`), as `columns` and `rows`, with
`stop_events_skipped` and `timepoint_departures_skipped` (the second equals
`skipped` in `events.stop_coverage.timepoints.not_observed_by_reason`, so it
leaves out `on_request`).
`stop_names` names every stop that was skipped or timed far away.

| `skipped` column | Meaning |
|---|---|
| `route_id`, `stop_id`, `is_timepoint` | The route and stop, and whether it is a true timepoint on that route |
| `tracked` | Trips tracked past the stop that day |
| `skipped` | Of those, trips whose bus tracking found had left out the stretch of shape the stop lies on (status `skipped`) |
| `came_near` | Trips whose bus came within 100 meters (about 330 feet) of the stop's place on the trip's shape: a position, or the straight line between two positions in a row at most 120 seconds apart. From the positions alone |
| `skipped_came_near` | Trips counted in both `skipped` and `came_near`: tracking calls the stop left out, but the bus passed close to it |
| `timed_not_near` | Trips that got a time at the stop (status `observed`) although the bus never came within 100 meters of it. Since `events/0.9.0` tracking drops such times, so this counts only what the 100-meter check of this file sees and tracking's own check does not (it uses the stop's place, not the point 40 m past it) |
| `on_request` | Since `quality/0.12.0`: of `skipped`, the trips whose stop has status `on_request` (served on request and nobody asked for it); `skipped` counts them because the bus left the stop out all the same |
| `trip_ids` | The trips in `skipped` |

`driven` compares each tracked trip's positions with its published
shape, from the first to the last report tracking used. `params` records the
limits. `stop_names` names the stops of the shapes. `shapes` has one entry
per route and shape: `length_m`; `stops`, each stop's place on the shape as
`[stop_id, meters along]`; `doubles_back`, a run string (below) with `t` for
each 100-meter piece whose middle lies within 50 meters (about 160 feet) of
another part of the same shape at least 300 meters along away (the shape
draws that road twice); and `trips`, one `[trip_id, vehicle_key, states]`
per trip. `states` gives each 100-meter piece of the shape a letter, written
as runs (`w12n3w40` is 12 pieces `w`, 3 `n`, then 40 `w`): `w` the bus drove
it the shape's way and in the shape's order, `o` it drove it the shape's way
but at another point of the trip than the shape puts it (out of order), `a`
it drove it the other way only, `n` not driven (the bus was seen before and
after and did not pass there), `u` unseen (before the first or after the
last piece driven, or where the bus sent nothing for more than 120 seconds).
`off_shape` lists, as `columns` and `rows`, the trip's positions more than
100 meters from its shape, counted in 250-meter squares by route: `cell_x`
and `cell_y` (the square), `lat` and `lon` (the mean position),
`trip_ids`, `positions`, `near_shape` (positions within 100 meters of some
shape of that day's schedule, often another route's road), and the nearest
stop (`stop_id`, `stop_name`, `stop_m`).

`quality/daily.csv` has one row per day with the headline figures, rebuilt
from the day files.

`quality/gaps.json`, from `pipeline/quality/gaps.py`, looks at whether the
missed trips happen at random, using every day that has trip rows. Its
`rates` section gives scheduled and unobserved trips by hour, hour band,
route, day type and number of trips in service. Its `model` section is a
logistic regression of "trip not observed," fitted with Firth's penalized
likelihood, with odds ratios, 95% intervals, p-values and a likelihood-ratio
test of all the predictors together. It stays `null` until there are 14
days and 30 unobserved trips, and `model_status` says which of those is
still short; the two numbers are also given as `thresholds`. Since
`gaps/0.6.1` (December 2, 2026) the model is held back on purpose: it stays
`null` whatever the counts, `model_status` starts with `held: `, and
`thresholds.held` is `true`, until the model allows for trips lost together
on one day or one bus. Since
`gaps/0.3.0` a trip the feed marked as canceled, and that no bus reported, is
left out, because there was nothing to report; `canceled_left_out` counts
them. `limits` states what the model assumes: it treats trips as
independent, so its p-values are more confident than they should be. Since
`gaps/0.4.0` (November 22, 2026) the names inside `model` have no spaces:
`reference_levels` has `hour_band`, `route`, `day_type`,
`trips_in_service_centered_at` and `routes_pooled_as_other`, and each term
is named `hour_band: <band>`, `route: <route id>`, `day_type: <type>` or
`trips_in_service (per trip, centered)`. The figures are unchanged.

Since `gaps/0.5.0`, `quiet` pools `events.quiet` over every service day. It
has the same totals (`departures`, `by_class`, `by_reason`,
`kept_reporting_by_route`, `spells`, `spells_by_class` and the three medians
of the spells), `all_reports_first_seen_age_s_median_of_days` (the median of
the days' figures), and `places`: the quiet spells grouped by the name of
their nearest stop, most untimed departures first. Each place gives
`stop_ids`, `spells`, `departures`, how many different `buses` and `days`,
`by_class`, `by_hour_band` (the five bands of `ontime/`: early, morning,
midday, afternoon and evening), `route_ids`, the median `quiet_s_median` and
`moved_m_median`, and `pattern`: `layover` or `rest_of_day` when at least
half of its spells are of that class, `dead_spot` when at least half are
buses that drove on while quiet (`along_route` and back 500 meters, about
1,600 feet, away or more) and that happened to 3 or more buses on 3 or more
days, and `mixed` otherwise. `params` records those two limits.

Since `gaps/0.6.0`, `quality/roads.json` pools the daily
`quality/roads/<date>.json` files over every service day (holidays left
out), and `roads` in `quality/gaps.json`
is its short summary for the site. `quality/roads.json` has `days`,
`params`, `skipped_stops` and `routes`.

`skipped_stops.rows` lists every route and stop skipped at least once or
timed far away, most skipped first, with the counts of `skipped`
summed (`tracked`, `skipped`, `came_near`, `skipped_came_near`,
`timed_not_near`) and as shares (`skipped_share`, `came_near_share`),
`pattern` (`every_trip` when 90% or more of the tracked trips skipped it,
`rarely` at 10% or less, `some_trips` between), `days_skipped` and
`days_tracked`, `by_day` (`[skipped, tracked]` per day), `trips_skipped`
(each trip id and the days it skipped the stop) and `shape_class_at_stop`
(the class, below, of the piece of shape the stop lies on, counted in trips).

`routes` has one entry per route: `route`, `route_name`, `trips` (trips
tracked over every day), `metres` (meters of shape in each class),
`off_shape_places` and `off_shape_scattered`, and `shapes`. Each shape gives
`length_m`, `trips` and `metres`, and `stretches`: runs of 200 meters or more
of pieces of one class other than `driven`. A piece's class comes from the
trips that saw it (`w`, `o`, `a` or `n`): `few_trips` when fewer than 5 did;
`driven` when 90% or more drove it in order; `not_driven` when 10% or less
drove it in any way; `out_of_order` when half or more drove it out of order;
`other_way` when half or more drove it the other way; `varies` otherwise.

| `stretches` field | Meaning |
|---|---|
| `from_m`, `to_m`, `length_m`, `class` | Where the stretch lies along the shape, in meters, and its class |
| `trips_seen` | Trips that saw at least one piece of it |
| `trips_drove`, `trips_out_of_order`, `trips_other_way`, `trips_left_out` | What each of those trips did over most of the stretch |
| `same_every_trip` | True when 90% or more of those trips did the same |
| `shape_doubles_back_share` | Share of its pieces where the shape draws the same road twice (`doubles_back`) |
| `stops_inside` | Stops whose place on the shape lies in it |
| `after_stop`, `before_stop` | The last stop at or before it and the first at or after it |
| `by_day` | `[trips that drove it, trips that saw it]` per day |
| `trips_that_drove` | For a `varies` stretch, `[day, trip_id]` of each trip that drove it |

`off_shape_places` joins touching squares of `driven.off_shape`
(over every day) into places, listed when 3 or more trips on 2 or more days
drove there: the mean `lat` and `lon`, `squares`, `positions`, `trips`,
`days`, `trips_share` (of the route's tracked trips),
`near_another_shape_share`, `kind` (`another_route_road` when half or more
of the positions lie near some shape, `no_shape` otherwise), the
`nearest_stop` and `nearest_stop_m`, and `at_route_end` (the nearest stop
begins or ends one of the route's shapes and is within 300 meters).
`off_shape_scattered` counts the rest.

`roads` in `quality/gaps.json` repeats the totals, the 12 stops skipped
most (`skipped_stops`), the 12 stops timed most often although the bus never
came near (`timed_not_near_stops`, timepoints first), with
`timed_not_near` and `timed_not_near_at_timepoints`, every stretch of 500
meters or more that is not `varies` (`stretches`) and the meters of shape in
each class over every route (`metres`).

| `daily.csv` column | Meaning |
|---|---|
| `service_date` | The service day |
| `service_expected` | False on a holiday with no service (`reference/no-service-days.csv`) |
| `passio_version` | Static version the day was measured against |
| `scheduled_trips` | Passio trips scheduled that day (on the first day, only those still running when collection began) |
| `trip_coverage` | Share of those trips with at least one vehicle position within 30 minutes of the trip's schedule |
| `vehicle_uptime`, `trip_update_uptime` | Share of 20-second slots with a successful fetch. Slots are centered on the moment the scheduler usually fires |
| `vehicle_fetch_failure_rate` | Share of vehicle-position fetches that failed |
| `empty_in_service_rate` | Successful vehicle-position fetches with no vehicles, while a trip was scheduled |
| `stale_in_service_rate` | Successful vehicle-position fetches that listed vehicles but whose newest vehicle timestamp was over 120 s old, while a trip was scheduled. An empty fetch is counted as empty, not stale |
| `longest_gap_s_median` | Median over observed trips of the longest interval between new position reports from the trip's main vehicle, within 30 minutes of its schedule |
| `position_age_s_median`, `position_age_s_p95` | Time from the vehicle's timestamp to the first fetch that returned it; each position counted once |
| `impossible_jumps` | Consecutive reports of one vehicle implying more than 130 km/h (about 80 mph) |
| `timepoint_coverage` | Scheduled timepoint events with an inferred time |
| `stop_coverage` | The same at every stop |
| `off_shape_share` | Position reports more than 100 meters (about 330 feet) from the trip's shape, divided by the reports tracked along it |
| `prediction_mae_s_5min` | Mean absolute error of arrival predictions published 5 minutes ahead, seconds |
| `prediction_median_abs_s_5min` | The typical miss of those predictions: the median absolute error, seconds |
| `prediction_over_30min_share_5min` | Share of those predictions off by more than 30 minutes |
| `prediction_within_60s_5min` | Share of those predictions within 60 s |
| `jitter_m_p95` | 95th percentile of position spread while a bus stands at a terminal, meters |
| `unassignable_trip_ids` | Trip ids reported that are not in the static version or not scheduled that day |
| `vehicles_missing_vs_30d` | Vehicles seen in the previous 30 days (with quality files) but not this day |
| `trip_id_match_rate` | Positions whose `trip_id` exists in the static version |
| `over_coverage_share` | Positions with no trip, an unknown trip, or a trip not scheduled that day |
| `vehicle_latency_ms_median` | Median response time of the vehicle-position feed |
| `vehicles_seen` | Distinct vehicles reporting |
| `timetable_reference` | Effective date of the printed timetable used for timepoints |
| `timepoint_names_resolved_share` | Printed timepoint names tied to a Passio stop |
| `canceled_trips` | Scheduled trips the feed marked as canceled, by a flag on the trip or by a `NO_SERVICE` alert naming it |
| `trip_coverage_excluding_canceled` | Trip coverage with the canceled trips that no bus reported taken out of the scheduled trips. Equal to `trip_coverage` when nothing was canceled |
| `trip_update_changed_share` | Of the pairs of consecutive fetches that both listed a trip, the share in which the trip's update had changed |
| `trip_update_interval_s_median` | Typical time between the feed's timestamps on two successive updates of a trip, seconds |
| `passio_basis` | How the day's Passio version was chosen (see `manifest/static.json`) |
| `passio_changed_during_day` | True when complete Passio downloads on that day differed, which marks a schedule change |
| `glitch_reports_removed` | Position reports left out as GPS glitches: a bus jumping somewhere impossible and back (`measurement.glitches` in the day file). Since `quality/0.6.0` |
| `unresolved_jumps` | Impossible jumps that were not left out, because there was no jump back or the bus could have made it by driving fast (often a timestamp a few seconds off). Since `quality/0.6.0` |
| `complete` | False when the day's quality file was written before its stop events existed; the nightly catch-up and the watchdog then treat the day as not processed, and the next run rebuilds it. Since `quality/0.6.1` |
| `first_stop_timepoint_coverage`, `middle_stop_timepoint_coverage`, `last_stop_timepoint_coverage` | `timepoint_coverage` for the events at a trip's first stop, at its middle stops and at its last stop. Since `quality/0.8.0` |
| `between_trips_share` | Positions that no trip used, divided by positions (`events.between_trips`). Since `quality/0.8.0` |
| `between_trips_unassigned_share` | The part of those positions with no likely reason: the bus ran no trip before and after, was more than an hour from its first or last trip, and was not between Greenbank and Coupeville. Since `quality/0.8.0` |
| `untimed_gap`, `untimed_skipped`, `untimed_not_reached`, `untimed_no_reports`, `untimed_past_when_first_seen`, `untimed_not_near` | Scheduled timepoint departures with no time, by reason (`events.stop_coverage.timepoints.not_observed_by_reason`; the reasons are explained under `ontime/`). They count the departures of a trip the feed marked as canceled, which the on-time counts leave out; the feed has marked none so far. Since `quality/0.8.1`; `untimed_not_near` since `quality/0.12.0`. On-request stops nobody asked for are left out, as in the on-time counts (`events.stop_coverage.timepoints.on_request_left_out`) |
| `quality_version` | Version of the quality code |

Counts of positions (`over_coverage_share`, `trip_id_match_rate`, the share
of positions missing each field) count each position once, by vehicle and
vehicle timestamp. The parsed tables can hold the same position in two rows
when a failed fetch falls between two fetches that returned it.

### `quality/periods.json` and `quality/notes.json`

`periods.json` (since `periods/0.1.0`) has the data quality figures by the
periods of `ontime/periods.json`. `metrics` says how each figure pools
several days: a `ratio of sums` (for example observed trips over scheduled
trips, so a day with more trips counts for more; the `numerator` and
`denominator` are given), a `sum`, or the `median of daily values` with
their range (`low`, `high`). Trip coverage and timepoint coverage are also
given by hour of the day; the other figures are listed under
`not_measured_by_hour`, because the day files have no hourly detail for them. Since `periods/0.3.0`, `untimed_gap`, `untimed_skipped`,
`untimed_not_reached`, `untimed_no_reports`,
`untimed_past_when_first_seen` and (since `periods/0.5.0`) `untimed_not_near` give the scheduled timepoint departures with
no time for each reason, over scheduled timepoint departures, from the
on-time day files.

`notes.json` (since `notes/0.1.0`) holds what the tiered data checks
(`scripts/anomaly.py`) found for the latest service day: `status` (`ok`,
`note`, `look` or `problem`) and the findings under `problems`, `looks` and
`notes`. It has no time stamp, so it changes only when a finding does.

## `compare/summary.json`

Since `compare/0.1.0` (November 27, 2026), written each night by
`pipeline/compare.py` (`docs/methods.md`, section 6). `island_transit` gives
the period and number of our departures at timepoints that the comparisons
use (the last 28 service days, the same as the home page's figure). Since
`compare/0.3.0` it explains the difference between the home page's figure
and the recount under our own rule: `observed` and `on_time` (the home
page's counts), `headline_on_time_share`, `last_stop_early_arrivals` (the
sum of the days' counts), `recount_on_time` (`on_time` less
`last_stop_early_arrivals`) and `recount_under_our_rule` (`recount_on_time`
over `observed`, with every moment counted alike); before `compare/0.3.0`
the recount was counted from the whole-second deviations, which put 15 more
departures inside the window over November 19 to 25, 2026. `pool_days` is
how many days of samples are pooled (56).

Each entry of `peers` is one agency from `reference/peers/definitions.csv`
(since `compare/0.3.0`, Skagit Transit and Intercity Transit): its `window`
(minutes early, minutes late), what it times (`measured`), how it treats
canceled trips, its `published_share` and `published_period`, `sources` and
`confidence`; `island_under_their_rule` (class R, our departures recounted
under its window); `converted_to_our_window` (class B, its figure under our
window: `low`, `high`, and how many of the `assumed_scales` could reproduce
its figure); `our_method_on_their_feed` (class A); `island_same_hours`; and
`classes`, the ways it could be compared.

Since `compare/0.3.0`, `our_method_on_their_feed` pools the agency's samples
from `pool_first_date` to `pool_last_date` (the 56 days up to its latest
sample): `samples_pooled`, their `service_dates`, the `hours` they covered
(agency's clock, by weekday), `trips_measured`, `moments_measured`,
`moments_on_time`, `on_time_share`, `on_time_interval_95` (resampling the
trips of every pooled sample together; empty when a pooled sample predates
`compare-sample/0.3.0` and has no trips), `trips_reported`,
`trips_in_schedule` and their ratio `share_in_schedule`. `samples` lists
each pooled sample (`service_date`, `local_weekday`, `local_hours`, start
and end, counts, share, interval and the share `by_stop_radius_m`).
`samples_skipped` lists the samples left out, with the `reason`: on or next
to a US federal holiday (`reference/peers/no-service-days.csv`), or no
departure measured. `island_same_hours` recounts our departures under our
rule over the pool's weekdays and hours: the `service_dates` used,
`departures` and `recount_under_our_rule`. Before `compare/0.3.0`,
`our_method_on_their_feed` was the agency's latest sample alone.

Each sample is also kept whole, as `compare/<agency_id>/<date>.json` (the
date is when the sample started, in UTC). Since `compare-sample/0.2.0` a
sample names the `agency_timezone` its schedule times were read in, and how
many trip ids the buses reported (`trips_reported`) and how many of those
the schedule holds (`trips_in_schedule`). Since `compare-sample/0.3.0` it
also has `moments_on_time`, `local_weekday`, `local_hours` and `by_trip`
(`[moments, on time]` for each trip measured). A schedule download with no
trips or no valid time zone ends the job before sampling, so no file is
written. The samples of BC Transit (Victoria) and Halifax Transit taken on
November 27, 2026 stay in the data branch; the comparisons no longer read
them.

## `validation/`

Since `feedcheck/0.1.0` (November 27, 2026), written by
`pipeline/feed_validation.py` (`docs/methods.md`, section 2, "What the
official validators say"). `validation/static/<version>.json` holds what
MobilityData's GTFS Schedule validator found in one Passio schedule version:
the `validator` and `validator_version`, the `date_for_validation` (the
version's first day), the `file` checked, the totals `errors`, `warnings`
and `infos`, and `notices`, one entry per rule with its `code`, `severity`
and `count`. `validation/realtime/<date>.json` holds what MobilityData's
GTFS Realtime validator found in one hour of that day (`hour`, from and to),
checked against `schedule_version`: for each feed in `feeds`, the number of
`responses` read and `rules`, one entry per rule with its `code`,
`severity`, `title`, `occurrences` and the number of `responses` it fired
in. Both carry `checked_at`.

## `reports/`

`pipeline/monthly.py` writes a report for each month once its last day has
been archived and processed, or seven days after the month ended, whichever
comes first. It rebuilds a report whenever one of its inputs changes: a
figure, a file or a code version behind it. A day that is rebuilt to the
same result does not count: since `monthly/0.2.0` the times and commit ids
stamped on the inputs (`computed_at`, `built_at`, `archived_at`, `code_sha`)
are left out of `inputs_digest`.

`reports/YYYY-MM.json` starts with `period`, which gives the days archived,
the days missing since collection began (`days_missing`), and the partial
days on which some scheduled trips ended before collection started
(`partial_days`). `collection` gives, for each feed, the fetch slots
expected and successful, the pooled uptime, the failure rate and the daily
range. `coverage` gives the pooled trip coverage and its daily range.
`ontime` sums the counts over the month and gives the shares of observed
events, overall and by route, along with the daily ranges of the on-time
share and of the median deviation. `daily_headline` gives the minimum,
median and maximum over the month of every numeric column in
`quality/daily.csv`. `releases` gives the files and bytes in each release,
plus the name, size and SHA-256 of its checksum file. `versions` lists the
collector, tables, stop-event, quality and on-time versions used, and
`inputs_digest` fingerprints everything the report read.

`reports/YYYY-MM.md` says the same thing in plain text and also serves as
the notes on that month's Releases. `reports/index.json` has one row per
month with the headline figures: `month`, `days_archived`,
`days_missing_count` (how many days are in the report's `days_missing`
list), `vehicle_uptime`, `trip_coverage`, `timepoint_observed_share`,
`on_time_share_of_observed`, `bytes` and `computed_at`. In a report's
`ontime.by_route`, a route without a number has an empty `short_name`, as in
the on-time files.

Each Release also gets a `SHA256SUMS-<release>.txt` file. It lists
`<sha256>  <file name>` for every file the manifests record in that release,
in the format `sha256sum -c` can check.

## `manifest/raw.json`

| Field | Meaning |
|---|---|
| `days.<date>.fetch_rows` | Fetch attempts that day |
| `days.<date>.raw_rows` | Attempts that have a stored body |
| `days.<date>.ok_rows` | Attempts with HTTP 200 and no error |
| `days.<date>.digest` | MD5 of `fetch_id:sha256` for every row with a body, comma-joined in `fetch_id` order. The collector computes the same value before it deletes its copy |
| `days.<date>.files` | Name, size and SHA-256 of each file |
| `days.<date>.static` | The static GTFS downloads of that day, with the zip integrity check results |
| `days.<date>.release_tag` | The release holding the files |
| `days.<date>.code_sha` | Commit of the code that built the files |
| `days.<date>.standby` | Since November 28, 2026: what the standby collector held that day. `status` is `ok` (every standby row was read and archived), `empty` (the standby stored nothing that day) or `unavailable` (it could not be read for 14 days); `source` is `standby`; `project` names the standby's Supabase project; `fetch_rows`, `raw_rows` and `digest` are the standby's own count and digest of every row (MD5 of `fetch_id:sha256`, with `-` for no hash); `used_rows` counts the responses kept in the standby file; `minutes_used` gives, per feed, the minutes they fill; `files` names the standby files, which are also listed in `files`. The main collector's counts and digest above never include the standby |

## `manifest/events.json`

| Field | Meaning |
|---|---|
| `version`, `repo` | Format version of the manifest and the repository it belongs to, as in `manifest/raw.json` (`repo` was added on November 22, 2026) |
| `days.<date>.events_version`, `ontime_version`, `validate_version` | Versions of the code behind the stop events, the on-time summary and the automatic checks. A day is rebuilt when any of them changes |
| `days.<date>.service_expected` | False on a holiday with no service |
| `days.<date>.passio_version`, `timepoints` | The schedule version and timepoints folder used |
| `days.<date>.vehicles_sha256` | SHA-256 of the vehicles table the events were built from. A day is rebuilt when that table is |
| `days.<date>.rows` | Rows in `stop-events` and `trip-tracks` |
| `days.<date>.files`, `release_tag`, `code_sha` | As in `manifest/raw.json` |

## `manifest/parsed.json`

| Field | Meaning |
|---|---|
| `days.<date>.tables_version` | Version of the table code. A day is rebuilt when this changes |
| `days.<date>.rows` | Rows in each table |
| `days.<date>.fetches` | Per feed: fetches attempted, parsed, failed (no usable response), and bodies that could not be decoded, all of the main collector; `standby_used` counts the standby responses read in (since `tables/0.2.0`) |
| `days.<date>.duplicate_keys` | Items that appeared twice in one message (both are kept) |
| `days.<date>.raw_sha256` | SHA-256 of the raw file the tables were built from |
| `days.<date>.standby_sha256` | SHA-256 of the standby file read beside it, or empty when there was none. A day is rebuilt when this changes |
| `days.<date>.files`, `release_tag`, `code_sha` | As in `manifest/raw.json` |

## `manifest/static.json`

`pipeline/gtfs/versions.py` builds this file from the schedule downloads in
the raw archive.

We identify a version of the schedule by the SHA-256 fingerprints of every
file in the zip except `feed_info.txt`. We leave that file out because its
dates change on their own, rolling forward each day in Passio's case and
recording when the file was generated in Trillium's. A version's id is
`<source>-<first 12 hex digits>`. A download counts as complete when the zip
is intact and has every required GTFS file, and only complete downloads
define versions.

| Field | Meaning |
|---|---|
| `versions.<id>.source` | `passio` or `trillium` |
| `versions.<id>.files` | SHA-256 of each file (except `feed_info.txt`) |
| `versions.<id>.feed_info` | `feed_info.txt` of the first download of this version |
| `versions.<id>.first_seen`, `last_seen`, `first_day` | When this version was downloaded |
| `versions.<id>.example` | A release file holding this version |
| `versions.<id>.downloads` | Ids of the complete downloads with this content |
| `downloads.<id>` | Each download: day, time, release file, `complete`, `problems`, `missing` files, and `version` (empty if incomplete) |
| `days.<date>.<source>.version` | The version pinned to that service day. Once set it does not change, except by an override recorded in `override`. It is empty while a day whose downloads disagree waits for its parsed tables |
| `days.<date>.<source>.basis` | Which rule chose it: `complete download that day` (the first one); `incomplete download that day, matched to a complete version` (every file it had was identical to that version's); `carried forward from <date>` (the latest earlier complete download); `no complete version yet`; `complete downloads that day disagreed; chosen by match to the live feed`; `override: <reason>` |
| `days.<date>.<source>.changed_during_day` | True when downloads on that day disagree |
| `days.<date>.<source>.candidates` | Only when complete downloads on that day disagreed: one entry per version, in download order, with the number of trips that version schedules for the day (`scheduled_trips`), how many of them the live feed reported (`scheduled_trips_seen`), how many trip ids the live feed reported (`live_trip_ids`) and how many of those the version contains (`live_trip_ids_in_version`) |
| `days.<date>.<source>.chosen_by` | Which of those figures decided: `scheduled trips seen in the live feed`, `live trip ids known to the version`, or `tie: first complete download that day` |
| `days.<date>.<source>.override` | Only when a row of `reference/static-pin-overrides.csv` replaced the pin: `reason`, `reviewed_on`, and the version and basis it replaced |
| `days.<date>.<source>.pin_version` | Version of the pinning rules, written on pins made by the live-feed rule or by an override (`pin/0.2.0`) |
| `days.<date>.crosswalk` | Folder under `crosswalk/` for that day's pair of versions |
| `days.<date>.timepoints` | Folder under `timepoints/` for that day's Passio version and printed timetable |

## `crosswalk/<passio version>__<trillium version>/`

`pipeline/gtfs/crosswalk.py` builds one of these folders for each pair of
pinned versions. The real-time feed uses Passio's ids, so the crosswalk is
how you get from Passio to Trillium. We keep Trillium's timepoint flags for
comparison only, and the true timepoints are in `timepoints/`.

| File | One row per | Contents |
|---|---|---|
| `stops.csv` | Passio stop | Matched Trillium stop, `method` (`stop_code`: same code within 150 meters, about 490 feet; `distance`: nearest Trillium stop within 60 meters, about 200 feet; empty: unmatched), distance, and the nearest Trillium stop either way |
| `routes.csv` | Passio route | Matched Trillium route, by short name. Passio's three NAS Whidbey routes have no short name and map to Trillium's single NAS route |
| `timepoint_stops.csv` | Passio route and stop | `trillium_timepoint` (`true` or `false` since `crosswalk/0.2.0`): Trillium marks the matched stop as a timepoint on at least one trip of the matched route. Also the counts of Passio stop times, Trillium stop times and Trillium timepoint stop times behind that decision |
| `schedule_agreement.csv` | Passio stop time at a Trillium timepoint | `nearest_trillium_minus_passio_s`: seconds from the Passio time to the nearest Trillium timepoint time at that stop and route, on a day of the week both serve. Empty if Trillium has none |
| `summary.json` | | Counts of the above |

| `stops.csv` column | Meaning |
|---|---|
| `passio_stop_id`, `passio_stop_code`, `passio_stop_name` | The Passio stop |
| `trillium_stop_id`, `trillium_stop_code`, `trillium_stop_name` | The matched Trillium stop. Empty when there is no match |
| `method` | `stop_code`, `distance`, or empty for no match |
| `distance_m` | Meters from the Passio stop to the matched stop, or to the nearest one when there is no match |
| `nearest_trillium_stop_id`, `nearest_trillium_stop_name`, `nearest_distance_m` | The nearest Trillium stop, matched or not, and its distance in meters |

| `routes.csv` column | Meaning |
|---|---|
| `passio_route_id`, `passio_route_short_name`, `passio_route_long_name` | The Passio route |
| `trillium_route_id`, `trillium_route_long_name` | The matched Trillium route |
| `method` | `route_short_name` when the two share a route number, or `no short name in either feed` for the NAS Whidbey routes |

| `timepoint_stops.csv` column | Meaning |
|---|---|
| `passio_route_id`, `passio_stop_id` | The Passio route and stop |
| `trillium_route_id`, `trillium_stop_id` | The matched Trillium route and stop. The stop is empty when it has no match |
| `passio_stop_times` | Passio stop times at this stop on this route |
| `trillium_stop_times`, `trillium_timepoint_stop_times` | Trillium stop times at the matched stop on the matched route, and how many of them Trillium marks as timepoints |
| `trillium_timepoint` | `true` when Trillium marks at least one of them as a timepoint |

| `schedule_agreement.csv` column | Meaning |
|---|---|
| `passio_trip_id`, `passio_route_id`, `passio_stop_id` | The Passio trip, route and stop of the stop time |
| `stop_sequence` | The stop's position in the trip |
| `passio_time` | The scheduled time as written in the schedule file: a local Pacific clock time (`HH:MM:SS`), not a UTC timestamp |
| `nearest_trillium_minus_passio_s` | Seconds from the Passio time to the nearest Trillium timepoint time. Empty if Trillium has none |

## The collector's live tables

Anyone can read the collector's live tables with the public key in
`.env.example`, until a day has been archived and pruned. `fetch_log` is
kept permanently, while `raw_export` and `static_export` keep only recent
days. There is also the `status_now` view, the `prune_log` table, which
records each run of the job that clears archived days, and two functions,
`day_digest(date)` and `collector_health()`. The full list is in
`docs/collector-setup.md`.
