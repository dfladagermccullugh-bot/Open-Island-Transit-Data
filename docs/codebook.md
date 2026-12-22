# Codebook

## Departures

The table on the Explore page. One row for each scheduled departure at a
timetable stop.

1. **`service_date` · date** The day of service in Pacific time. For example,
   `2026-12-14`.
2. **`route` · text** The public route label. Keep the letters when you
   filter Camano routes. For example, `1`, `1C` or `411W`.
3. **`minutes_late` · number** The estimated time minus the scheduled time, in
   minutes. A negative number means early. It is empty when we have no
   estimate.

## About this codebook

This page describes every file that we publish, and every column in it.
`datapackage.json` holds the same descriptions in a form that programs can
read.

## Where the files are

The large files live in GitHub Releases, one release per month:

- `raw-YYYY-MM` holds the raw archive.
- `parsed-YYYY-MM` holds the tables parsed from it.

Each service day adds the files described below. Once a month is over, its
releases also get a checksum file, `SHA256SUMS-<release>.txt`, for checking
your downloads (see `reports/`).

The smaller files live on the `data` branch of the repository:

- `manifest/raw.json` and `manifest/parsed.json` list every archived day,
  with its row counts and the size and SHA-256 fingerprint of each file.
- `manifest/events.json` does the same for the stop-event files.
- `manifest/static.json` lists the versions of the static schedule, and
  which one applied to each service day.
- `crosswalk/` links the Passio and Trillium schedule files.
- `timepoints/` holds the true timepoints, taken from the printed
  timetables.
- `quality/` holds the daily feed-quality figures.
- `ontime/` holds the daily on-time summaries.
- `predictions/` holds the scores of the feed's predicted departures (arrivals at a trip's last stop).
- `maps/` holds the route lines that the site draws.
- `reports/` holds one report for each complete month.

Two files at the top of the `data` branch help a program find its way.
`pipeline/datapackage.py` writes both:

- `files.csv` lists every file in the Releases, one row each. A row gives
  the file's service day, the kind of table that it holds, its release, its
  plain name, its name in the Release (`asset`), its size, its SHA-256 and
  the address to download it from.
- `datapackage.json` is this codebook in a form that a program can read.
  It lists every table with its columns, their types and their units, in
  the Data Package format (Frictionless). Each table is one resource:
  - A table on the `data` branch has its path there.
  - A table with one file per service day lists the download address of
    every one of its files, from `files.csv`. Its `release` and
    `urlPattern` say how those addresses are formed.
  - The timepoints and crosswalk tables point at the file for the latest
    day's schedule; `pathPattern` names the folders of the other versions.
  - The package's `version` is the last archived day (`2026.12.11`), and
    `stageVersions` gives the version of every pipeline stage.
  - The license is CC BY 4.0. The raw responses are republished as
    received, and no rights are claimed in them (`LICENSE-DATA.md`).
  - A column of response bytes (`body`) has the type `any`: the Table
    Schema standard has no type for bytes.

### File names in the Releases

Since November 28, 2026, parsed tables and stop-event files carry an
extra part in their Release name. It is the first 8 characters of their
SHA-256, added before the extension
(`stop-events-2026-11-27-1a2b3c4d.parquet`). So
a rebuilt file is added beside the old one. The manifests record that name
as `asset`. Older files keep their plain names, and so does the raw
archive, which is never rebuilt. Every program here saves a download under
its plain name.

### Check reports

`checks/gate.json` is the report of the publishing gate that the branch's
data passed:

| Field | Meaning |
|---|---|
| `passed` | Always true on `data` |
| `gate_version` | The version of the gate's code |
| `mode` | `full`, or `light` in `gate-light.json` |
| `rules`, `rules_count` | The rules checked (I1 to I14, and any outside check, such as `frictionless`), and how many |
| `problems` | Empty on `data` |
| `notes` | Findings that did not stop publication |
| `latest_service_date` | The latest service day checked |
| `checked_commit` | The `data-staging` commit that was checked |
| `ran_at`, `workflow`, `run_url` | When the gate ran, the workflow that ran it, and the run's address |

`checks/gate-light.json` is the same report for the light gate (rules I1 to
I8, I13 and I14). The comparison and validator jobs run it when they add files
during the day. On `data-staging`, either file can also hold a failed run,
with its problems listed.

`checks/reproduce.json` is the last weekly rebuild of published days from
their raw files (`scripts/reproduce.py`). It has `ran_at`, the `machine`,
the `code_commit`, `days_compared` and `all_identical`. For each day, it
lists:

- every Release file, with its published and rebuilt SHA-256 (`same`);
- the day files, compared without their time stamps;
- the day's main figures, published and rebuilt.

`skipped` lists days made by an older version of a stage, which cannot be
compared. `command` is how to run the same check.

`checks/sensitivity.json` holds the rule tests of Methods section 4, "How
much the timing rules matter" (`scripts/save_sensitivity.py`). It is written
by hand from a replay of the published inputs, not every night. It gives the
window (`first_service_date`, `last_service_date`, `service_days`,
`window_s`), `saved_at` and `code_sha`, and two results:

- `sensitivity`, the output of `scripts/sensitivity.py`: the counts under
  each timing rule moved one at a time (`variants`, each with its
  `change_points` from `control`), the on-time share with every timed
  departure moved by a clock error (`clock_shifts_s`), the interpolation
  bounds (`interpolation_bounds`), and each day's counts (`days`);
- `arrival_recount`, the output of `scripts/arrival_recount.py`: the
  departures recounted under four rules (`ours`, `arrival`,
  `arrival_first_by_departure`, `arrival_early_ok`), in total, by day type,
  by route and by day.

### Holidays, time zones and CSV conventions

`reference/no-service-days.csv`, on the main branch, lists the holidays on
which Island Transit runs no service. On those days the day files carry
`service_expected: false`, and every figure that pools several days
excludes them.

A service day is a calendar date in Pacific time (`America/Los_Angeles`).
Each row belongs to the day in which it was logged, and every timestamp is
in UTC. Three things are in Pacific time instead, because they describe the
schedule as riders see it:

- hours of the day (every `by_hour` section, and `start_hour`);
- the kind of day (`day_type`);
- scheduled clock times copied from the schedule files (`passio_time`).

In the CSV files on the `data` branch:

- a missing value is an empty cell;
- true and false are written `true` and `false`;
- no number is written in scientific notation (`0.000063`, not `6.3e-05`).

Files written before November 22, 2026 had Python's `True`, `False` and
`6.3e-05`. The values were the same, and the files were rewritten in the
new form that night (`format/0.2.0`, `pipeline/common.py`).

## `raw-YYYY-MM-DD.parquet`

This file has one row for every time the collector asked the feed for data,
including the times it failed. It is the source of truth: every other file
can be rebuilt from it.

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
| `header_ts` | timestamp | The feed's own header timestamp. In practice it equals the request time, so it does not show whether the data is fresh |
| `entity_count` | integer | Number of entities in the feed message (vehicles, trip updates or alerts) |
| `newest_entity_ts` | timestamp | Latest vehicle or trip-update timestamp in the message |
| `error_class` | text | Empty for success. Otherwise `timeout`, `network` (no response), `http` (status other than 200), `decode` (the body is not a feed message) or `backoff_skip` (a tick skipped after repeated failures) |
| `error_msg` | text | Detail for the error |
| `collector_version` | text | Version of the collector code that made the attempt |
| `logged_at` | timestamp | When the row was written |
| `body` | bytes | The response body exactly as received (a GTFS-Realtime protobuf message when the fetch succeeded). Empty when there was no response |

To decode a body, use any GTFS-Realtime library, or
`pipeline/parse/realtime.py` in this repository.

## `fetch-log-YYYY-MM-DD.csv`

This file has the same rows and columns as the raw Parquet file, without
the `body` column.

## `standby-fetch-log-YYYY-MM-DD.csv` and `standby-YYYY-MM-DD.parquet`

A second collector, the standby, asks the same two feeds (`vehiclePositions`
and `tripUpdates`) for data once a minute. It started on November 28, 2026.
It runs in a separate free Supabase project in another region (us-east-2),
so an outage of the main collector does not stop it.

The standby fetch log has one row for every attempt that the standby made
that day, in the columns of the fetch log above. Its `fetch_id` is the
standby's own count, unrelated to the main collector's.

The standby file holds only the standby's good responses (HTTP 200, no
error). They come from minutes in which the main collector stored no good
response from the same feed. A minute here is a clock minute in UTC, judged by
`requested_at`. The file has the columns of the raw file, and its
`fetch_id` is again the standby's. A day that the main collector never
missed has no standby file.

Both files sit in the same `raw-YYYY-MM` release as the day's raw file, and
the `standby` block of `manifest/raw.json` describes them. The parsed tables
read the standby file beside the raw file. So a bus seen only by the
standby still appears in them, with its standby fetch id made negative (see
Parsed tables).

## `raw-agency-alerts-YYYY-MM-DD.parquet`

Island Transit posts its own rider alerts (detours, cancellations, holiday
service) through Simplify Transit. Simplify Transit publishes them as a
GTFS-Realtime Service Alerts feed. Since December 3, 2026, at 3:20 PM
Pacific, the collector asks that feed for data every 5 minutes. December 3
is a partial day. Passio's own alerts feed, the `serviceAlerts` rows of the
raw file, has been empty on every fetch since November 19, 2026.

This file has one row for every fetch of Island Transit's alerts that day,
including failed ones. It sits in the day's `raw-YYYY-MM` release, and the
`agency_alerts` block of `manifest/raw.json` describes it. Its columns are
those of the raw file above, without `feed` and `newest_entity_ts`, and with
these:

| Column | Type | Meaning |
|---|---|---|
| `alert_fetch_id` | integer | Unique, increasing id of the fetch, separate from `fetch_id` |
| `source` | text | `simplifytransit` |
| `url` | text | The address fetched |
| `same_as` | integer | When the database did not keep this fetch's bytes because they equal an earlier fetch's, the id of that fetch. Empty otherwise |
| `body_kept` | boolean | True when the database kept this fetch's own bytes |

Every good fetch carries its `body`, even when `body_kept` is false. In that
case the bytes come from the `same_as` fetch, read from the database by id
if it was logged on an earlier day. So each day's file stands alone. The
archive checks every body against its `sha256` and `bytes`, and checks the
day's row count and digest against the database before it writes the file.

## `static-YYYY-MM-DD-<source>-<id>.zip`

Each of these is a schedule download, saved exactly as it arrived. The
`source` is `passio`, which we download twice a day, or `trillium`, which we
download weekly. The Passio zip sometimes arrives without its calendar files
and its central directory (the index that a zip file normally ends with).
We archive those files as they came, and `pipeline/gtfs/zipread.py` can
still read them.

## Parsed tables

Each night, `pipeline/tables/build.py` reads `raw-YYYY-MM-DD.parquet` and
writes one Parquet file per table per service day into the `parsed-YYYY-MM`
release. Every field that the feed can send gets its own column. When the
feed didn't send a field, its cell is empty (null). We never fill it in.

We fetch the feeds every 20 seconds, but most values change less often. So
each row is a run: a stretch of consecutive successful fetches in which one
item reported exactly the same values. The item can be a vehicle, a trip, a
stop prediction or an alert. A run ends when any value changes, when the
item drops out of a fetch, or when a fetch of that feed fails. Every table
ends with these columns:

| Column | Type | Meaning |
|---|---|---|
| `first_fetch_id` | integer | First fetch of the run; join it to the fetch log. A negative id is a standby fetch: `-1234` is fetch 1234 of the standby fetch log |
| `last_fetch_id` | integer | Last fetch of the run. Negative for a standby fetch, as in `first_fetch_id` |
| `first_requested_at` | timestamp | When the run's first fetch was requested |
| `last_requested_at` | timestamp | When the run's last fetch was requested |
| `times_seen` | integer | Number of fetches in the run |

A day with a standby file also reads it. The standby's responses join the
day's fetches in time order. Each is placed before the first main fetch
requested after it, so a run can span main and standby fetches. Rows are
written in the order in which their runs started.

We convert the times that the feed sends (`vehicle_ts`, `trip_update_ts`,
`arrival_time`, `departure_time` and alert periods) from Unix seconds to UTC
timestamps. We don't keep the feed's entity ids. They only number the items
within each message, and they shift whenever vehicles come and go.

Schema history:

- `tables/0.2.0` (November 28, 2026): a day with a standby file also reads
  it. On days without a standby file, the tables are exactly what
  `tables/0.1.0` wrote, apart from the version in the file's metadata.

### `vehicles-YYYY-MM-DD.parquet`

This table has one row per vehicle per run. In practice, that is one row
for each position report that a vehicle sends (`vehicle_ts`).

| Column | Meaning |
|---|---|
| `vehicle_key` | `vehicle_id`, or `entity:<id>` if the feed sent no vehicle id |
| `vehicle_id` | The vehicle's id |
| `vehicle_label` | The label shown on the bus |
| `vehicle_ts` | Time of the position report, as sent by the vehicle |
| `trip_id` | The trip that the vehicle reports |
| `route_id` | The route of that trip |
| `direction_id` | The trip's direction. Not sent so far |
| `start_date` | The trip's start date. Not sent so far |
| `start_time` | The trip's start time. Not sent so far |
| `trip_schedule_relationship` | The trip's schedule relationship, as sent, by its GTFS-Realtime name (such as `SCHEDULED`) |
| `lat` | Latitude of the position, in degrees north |
| `lon` | Longitude of the position, in degrees east |
| `bearing` | Direction of travel, in degrees clockwise from north |
| `speed` | Speed, in meters per second |
| `odometer` | Odometer reading, in meters |
| `current_stop_sequence` | Stop sequence of the stop that the vehicle reports |
| `stop_id` | Id of the stop that the vehicle reports |
| `current_status` | The vehicle's status at that stop. Not sent so far |
| `congestion_level` | Congestion level, as sent |
| `occupancy_status` | How full the bus is, as sent |
| `occupancy_percentage` | How full the bus is, in percent, as sent |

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
| `stop_sequence` | The stop's position in the trip |
| `stop_id` | The stop's id |
| `arrival_time` | Predicted arrival time |
| `departure_time` | Predicted departure time |
| `arrival_delay` | Predicted arrival delay, in seconds, if sent |
| `departure_delay` | Predicted departure delay, in seconds, if sent |
| `arrival_uncertainty` | Uncertainty of the arrival prediction, in seconds, if sent |
| `departure_uncertainty` | Uncertainty of the departure prediction, in seconds, if sent |
| `stop_schedule_relationship` | The stop's schedule relationship, as sent, by its GTFS-Realtime name |

### `alerts-YYYY-MM-DD.parquet`

This table has one row per alert per run, identified by the alert's
`entity_id`.

| Column | Meaning |
|---|---|
| `entity_id` | The alert's id in the feed |
| `active_periods` | List of start and end times |
| `cause` | The alert's cause, as sent |
| `effect` | The alert's effect, as sent |
| `header` | Header text, in English (or the first translation) |
| `description` | Description text, in English (or the first translation) |
| `url` | Link, in English (or the first translation) |
| `route_ids` | Routes that the alert applies to |
| `stop_ids` | Stops that the alert applies to |
| `trip_ids` | Trips that the alert applies to |

### `agency-alerts-YYYY-MM-DD.parquet`

This table holds Island Transit's own rider alerts, parsed from
`raw-agency-alerts-YYYY-MM-DD.parquet` by `pipeline/agency_alerts.py`
(`agency-alerts/0.1.0`). It has the columns of `alerts-YYYY-MM-DD.parquet`
and of every parsed table, one row per alert per run, and one more column:

| Column | Meaning |
|---|---|
| `passio_route_ids` | The Passio route ids that match `route_ids`, from the day's crosswalk (`crosswalk/<pin>/routes.csv`). Island Transit's alerts name routes by their Trillium ids, which `route_ids` keeps as sent |

`first_fetch_id` and `last_fetch_id` are `alert_fetch_id` values. A run of
this table ends when the alert changes, drops out of the feed, or a fetch
fails, as in the other parsed tables. The feed's header time changes on every
fetch and does not end a run.

This table is kept apart from `alerts-YYYY-MM-DD.parquet` on purpose. That
table, from Passio's feed, is the one that the stop events read for canceled
trips. No figure on the site reads this one yet.

### `alerts/agency/YYYY-MM-DD.json`

One small file per day on the `data` branch, for the site: every Island
Transit alert seen in the feed that day.

| Field | Meaning |
|---|---|
| `service_date`, `agency_alerts_version` | The day and the version of the code |
| `fetches` | Fetches `attempted`, `parsed`, `failed` and `decode_errors` that day |
| `alerts_seen` | Alerts in the feed at any time that day |
| `alerts_active` | Of those, alerts whose active period overlaps the day (Pacific time), or that have no period |
| `alerts[].entity_id`, `header`, `description`, `cause`, `effect` | The alert as last seen that day |
| `alerts[].route_ids`, `passio_route_ids`, `routes` | Trillium ids as sent, the matching Passio ids, and their route numbers |
| `alerts[].stop_ids`, `trip_ids` | Stops and trips named, as sent |
| `alerts[].active_periods` | Start and end times, UTC |
| `alerts[].active_today` | True when an active period overlaps the day |
| `alerts[].first_seen`, `last_seen` | First and last fetch that showed the alert that day |
| `alerts[].times_seen`, `runs` | Fetches that showed it, and the runs they form (more than one when it was edited or a fetch failed) |

## `timepoints/<passio version>__timetable-<date>-<hash>/`

`pipeline/gtfs/timepoints.py` builds one of these folders for each pairing
of a Passio version with the printed timetable in effect. In the folder
name, `<date>` is the date when the timetable took effect. `<hash>` is a
fingerprint of the reference files and the matching code, so a change to
either one gives a new folder.

The printed timetables are Island Transit's service guides, and the stops
that they print times for are the published timepoints. We keep them in
`reference/` (its README explains how). The code ties each printed stop name to a Passio stop on the same route.
Either the names are similar, or a person reviewed the match and wrote it
down as an override.
When a name fits more than one stop, or none, we leave it unresolved
instead of guessing.

| File | Contents |
|---|---|
| `timepoints.csv` | One row per printed stop and the Passio stop that it was matched to (columns below) |
| `summary.json` | Reference date, printed names, resolved names, the unresolved names with reasons, the number of timepoint route-stop pairs, and the number of route, direction and stop triples (since `timepoints/0.2.0`) |

| `timepoints.csv` column | Meaning |
|---|---|
| `route_short_name` | The route number as printed in the guide |
| `day_type` | The kind of day that the printed timetable is for: `weekday`, `weekday AM`, `weekday PM`, `weekday AM and PM`, `saturday` or `weekend` |
| `direction` | The direction as printed, such as `northbound` or `loop` |
| `order` | Position of the stop in the printed timetable, counting from 1 |
| `printed_stop` | The stop's name as printed |
| `passio_route_id` | The Passio route that the printed stop was matched to |
| `passio_stop_id` | The Passio stop that the printed stop was matched to. Empty when the printed name is not a stop |
| `passio_stop_name` | That Passio stop's name. Empty when the printed name is not a stop |
| `passio_direction_id` | The Passio direction (`direction_id` in Passio's `trips.txt`) whose trips run the way the printed timetable reads. The stop counts as a timepoint only for trips going that direction. Lists made before `timepoints/0.2.0` have no such column |
| `match` | How the match was made: `name` with a similarity score from 0 to 1, `override` for a match that a person reviewed, or the reason that there is none |

Some routes print separate timetables for different kinds of day (the
`day_type` column: weekday, Saturday and so on). On those routes, a service
day uses only the rows for its own kind of day. A route that prints nothing
for that kind of day uses all of its rows.

## `timepoints/printed-check.json`

The static stage writes this file every night, since `printed/0.1.0`
(November 28, 2026). The code is `write_printed_check` in
`pipeline/gtfs/__main__.py`, with `pipeline/gtfs/printed.py`. It compares the times that Island Transit prints in its service guides
with the times in the Passio schedule that the feed follows. The printed
times are kept in `reference/timetable-times-<date>.csv`. It carries no time stamp, so it changes
only when a result does.

`current` is the date when the printed timetable in effect on the latest
archived day took effect. `exact_note_below` (0.95) is the share of exact
times below which `scripts/anomaly.py` writes a note. `references` has one
entry for each times file:

| Field | Meaning |
|---|---|
| `reference` | The timetable's date |
| `times_file`, `times_sha256` | Its times file in `reference/`, and that file's SHA-256 |
| `in_effect` | True when the timetable was in effect on an archived day. It is then compared with the Passio version of the latest such day. A timetable not yet in effect is compared, as a preview, with the version of the latest archived day |
| `passio_version`, `passio_version_of` | The Passio version compared, and the day that it was taken from |
| `compared_on` | For each kind of day (`weekday`, `saturday`, `sunday`), the date whose Passio calendar gave the trips: the first such date on or after the later of `reference` and `passio_version_of` |
| `printed_times` | Times in the times file |
| `comparisons` | Printed times multiplied by the kinds of day that they cover. A weekend time is compared with the Saturday trips and with the Sunday trips |
| `printed_rows`, `printed_rows_tied_to_a_trip` | Rows of printed tables (each row a trip) for every kind of day compared, and those tied to a Passio trip |
| `compared` | Comparisons with a Passio time |
| `exact` | Of those, the times equal to the minute |
| `within_1_min` | Of those, the times at most one minute apart |
| `exact_share`, `within_1_min_share` | `exact` and `within_1_min` divided by `compared`, to four decimals |
| `not_compared` | Comparisons without a Passio time, by reason: `no matching trip` (the printed row was tied to no trip that day, such as a trip run only on request) or `stop not on the trip` |
| `by_route` | For each route and kind of day: `printed`, `compared`, `exact` and `within_1_min` |
| `worst` | Up to 20 comparisons that differ, largest difference first: `route`, `day_type`, `direction`, `trip` (the row in the printed table), `printed_stop`, `printed` and `passio` (24-hour clock), `diff_min` (Passio minus printed, in minutes), `passio_trip_id`, `compared_on` and `status` |

The times files in `reference/` have one row per printed time:

| `timetable-times-<date>.csv` column | Meaning |
|---|---|
| `route_short_name`, `day_type`, `direction` | The printed timetable, as in `timepoints.csv`. Here `day_type` is the kind of day that the table is printed for (`weekday`, `weekend`, `saturday`, `sunday`, or the NAS Whidbey labels) |
| `trip` | The trip's row in the printed table, counting from 1 |
| `column` | The time's column among the table's timepoints, counting from 1 |
| `printed_stop` | The printed stop, spelled as in `timetable-timepoints-<date>.csv` |
| `time` | The printed time on a 24-hour clock, `HH:MM` |
| `note` | A note letter printed beside the time (such as `N`, `H` or `R`), or `*` for a stop served on request |
| `source_pdf` | The guide that the time was read from |

## Stop events

Each night, `pipeline/events/infer.py` builds these files with the method
in `docs/methods.md`, section 3, and stores them in the `parsed-YYYY-MM`
release.

### `stop-events-YYYY-MM-DD.parquet`

This table has one row for every scheduled stop of every trip in that
day's Passio schedule, timed or not.

| Column | Meaning |
|---|---|
| `trip_id` | Passio trip id |
| `route_id` | Passio route id |
| `stop_sequence` | The stop's position in the trip, from Passio |
| `stop_id` | Passio stop id |
| `vehicle_key` | The vehicle whose reports were used. Empty if none carried the trip id |
| `is_first_stop` | True at the trip's first stop |
| `is_last_stop` | True at the trip's last stop |
| `is_timepoint` | True at a true timepoint (`timepoints/`): Island Transit's timetable prints the stop for this route and for this trip's direction |
| `stop_distance_m` | The stop's distance along the trip's shape, in meters. Where two points on one stretch of the shape are equally near the stop, the earlier one. Empty if the stop is `unplaced` |
| `stop_offset_m` | How far the stop sits from the shape at that point, in meters |
| `scheduled_arrival` | Passio's scheduled arrival, as a UTC timestamp |
| `scheduled_departure` | Passio's scheduled departure, as a UTC timestamp |
| `arrival_time` | When the bus first came within 40 meters (about 130 feet) of the stop along the shape. At a trip's last stop, if that was not seen: when the bus came inside a circle of 100 meters (about 330 feet) around the stop, after the trip's other timed stops, or inside a circle of 160 meters if it then waited there at least 60 seconds (`report_source` then starts with `terminal_`) |
| `departure_time` | When the bus moved more than 40 meters past the stop. At a trip's first stop, if that was not seen: when the bus last left the 100-meter circle around the stop, before its other timed stops, or the 160-meter circle if it waited there at least 60 seconds first (`report_source` then starts with `terminal_`) |
| `arrival_gap_s` | Seconds between the two position reports that the arrival time was interpolated from |
| `departure_gap_s` | Seconds between the two position reports that the departure time was interpolated from |
| `arrival_status` | `observed` when the arrival was timed; otherwise the reason that it was not (the statuses are listed in the codebook) |
| `departure_status` | `observed` when the departure was timed; otherwise the reason that it was not (the statuses are listed in the codebook) |
| `report_source` | Where the reports that timed the stop came from (the sources are listed in the codebook). When the arrival and departure differ, the least direct of the two. Empty when the stop was not timed |
| `report_before` | For an untimed departure (the arrival, at a trip's last stop) with status `gap` or `not_reached`: when the last tracked position report before the stop was sent, UTC. Empty otherwise, and when the 100-meter circle timed the stop |
| `report_after` | For an untimed departure (the arrival, at a trip's last stop) with status `gap` or `past_when_first_seen`: when the first tracked position report after the stop was sent, UTC. Empty otherwise, and when the 100-meter circle timed the stop |

The statuses of `arrival_status` and `departure_status`:

- `observed`: timed.
- `gap`: the reports around the stop were more than 120 seconds apart, so
  no time is given.
- `not_reached`: tracking ended before the stop. Since `events/0.12.0`, a
  bus that stands within 30 meters (about 100 feet) of its last matched
  position is never moved forward along the shape, so a long silence at a
  loop's terminal no longer ends tracking at the start of the trip.
  Since `events/0.13.0`, on a loop, a step forward of more than half the
  loop needs the next 3 positions to follow it, and tracking never starts
  at the loop's end. Since `events/0.16.0`, that step also needs the bus to
  move on at least 30 meters, and a skip past half a loop, or a step of more
  than 1 km after the bus left its path, needs the next positions to follow
  it.
- `past_when_first_seen`: the bus was already past the stop when it first
  reported.
- `skipped`: the bus skipped the part of the shape where the stop is.
- `no_shape`: the trip has no shape.
- `unplaced`: the stop could not be placed on the shape, in stop order,
  within 150 meters (about 490 feet) of it.
- `no_reports`: no vehicle carried the trip id.
- `not_applicable`: a first stop has no arrival, and a last stop has no
  departure.
- `not_near`: tracking along the shape gave a time, but the bus never came
  within 100 meters of the stop's place on the shape. So the time is
  dropped.
- `on_request`: a timepoint whose printed time the guide marks `*` (served
  on request), that tracking marked `skipped` or `not_near`, and that the
  bus never came within 100 meters of. Nobody
  asked for it, so it is not a scheduled departure
  (`pipeline/events/onrequest.py`).

The sources of `report_source` (`docs/methods.md`, section 3):

- `own`: reports under the trip's own id.
- `borrowed_before`: the same bus, before its first report under this
  trip's id. At the first stop it often still shows the previous trip's id.
- `borrowed_after`: the same bus, after its last report under this trip's
  id. It often already shows the next trip's id.
- `borrowed_within`: the same bus between those reports, with no trip id or
  another one.
- `relay`: a second bus that took the trip over, or handed it over, on the
  way.
- `stale_trip_id`: no report named the trip. A bus that the trip updates
  named for it drove the trip while showing another trip's id
  (`stale_trip_id_check` in the trip tracks).
- `terminal_` followed by one of the others: a first or last stop timed by
  the 100-meter circle, or by the 160-meter circle when the bus waited in a
  bay beyond 100 meters. For example, `terminal_borrowed_after` means that
  the bus already showed its next trip.
- `nearest_` followed by one of the others: a stop that tracking called
  `skipped`, although the bus passed within 100 meters of it. It is timed
  at the bus's nearest pass of the point 40 meters past the stop (or before
  it, for an arrival).

The quality stage reads `report_before` and `report_after` to find out why
the feed went quiet (`events.quiet`).

### `trip-tracks-YYYY-MM-DD.parquet`

This table has one row per scheduled trip. It shows which vehicles carried
the trip's id and how many of their position reports we used. It also shows
why we set the rest aside:

- they came before the trip started (`reports_before_start`) or after it
  ended (`reports_after_end`);
- they were more than 100 meters (about 330 feet) from the route's shape
  (`off_shape_reports`);
- the bus was moving the wrong way (`wrong_direction_reports`).

Finally, it shows how far along the shape we followed the bus, and which
parts of the shape it skipped (`shape_skips`, `skipped_m`). We measure
`shape_length_m` after collapsing retraced segments (`docs/methods.md`,
section 3).

| Column | Meaning |
|---|---|
| `trip_id` | Passio trip id |
| `route_id` | Passio route id |
| `scheduled_start` | First scheduled departure, UTC |
| `scheduled_end` | Last scheduled arrival, UTC |
| `vehicles_with_trip_id` | Vehicles that carried the trip's id within 30 minutes of its schedule |
| `vehicle_key` | The vehicle whose reports were used (the one with the most) |
| `position_reports` | That vehicle's reports in the window, without its glitch reports and without borrowed reports |
| `glitch_reports` | That vehicle's reports in the window that were excluded as GPS glitches (`pipeline/glitch.py`; `docs/methods.md`, section 3). `position_reports` does not include them |
| `reports_borrowed_before` | Reports of the same bus, under another trip id or none, that the trip also used before its first own report. They start 30 minutes before the trip's start, or at the end of the bus's previous trip if that is later |
| `reports_borrowed_after` | Reports of the same bus, under another trip id or none, that the trip also used after its last own report. They run up to 30 minutes after the trip's end, but not past the moment when the bus left its next trip's first stop |
| `reports_borrowed_within` | Reports of the same bus, under another trip id or none, that the trip also used between its first and last own reports |
| `relay_vehicle_key` | A second vehicle that ran part of the trip under its id, right before or right after the chosen one. Its reports end at most 5 minutes before the other's begin, and within 300 meters (about 1,000 feet) of that place. Empty if none |
| `reports_relay` | The relay vehicle's reports that the trip used; 0 if none |
| `relay_from` | The relay vehicle's first report used, UTC; empty if none |
| `relay_to` | The relay vehicle's last report used, UTC; empty if none |
| `reports_stale_trip_id` | For a trip that no report named: the reports that timed it, from a bus that the trip updates named for it. They were sent under another trip's id or none, and no other trip used them (the stale trip id rule, `docs/methods.md`, section 3). `vehicle_key` is then that bus, and `position_reports` is 0. Otherwise 0 |
| `stale_trip_id_check` | For a trip that no report named, but that the trip updates named a bus for (and that the feed did not mark canceled): `timed`, or the check that the best bus failed (the checks are listed in the codebook). Empty for every other trip |
| `reports_used` | Reports placed on the shape |
| `first_report_used` | The first report that the trip used, on the shape or for the 100-meter circle at its first or last stop, UTC |
| `last_report_used` | The last report that the trip used, on the shape or for the 100-meter circle at its first or last stop, UTC |
| `reports_before_start` | Reports from before tracking began. They are never compared with the shape. Since `events/0.16.0`, when the bus came back to its first stop after less than 1 km, tracking begins again there, and the reports before it count here |
| `reports_after_end` | Reports from after the bus reached the end. They are never compared with the shape |
| `off_shape_reports` | Reports set aside while tracking, because they were more than 100 meters from the shape. A report equally near two segments of the shape is measured on the earlier one, so the count is the same on any computer |
| `wrong_direction_reports` | Reports set aside while tracking, because the bus moved against the shape. A report nearest a corner has its direction checked against the segment leaving the corner, so the count is the same on any computer |
| `shape_id` | The trip's shape |
| `shape_length_m` | The shape's length, in meters, after collapsing retraced segments |
| `max_distance_m` | How far along the shape the bus was followed, in meters |
| `shape_skips` | Stretches of the shape that the bus skipped |
| `skipped_m` | Total length of those stretches, in meters |
| `problem` | Empty, or why the trip could not be read from the schedule files. Such a trip has no stop events |

The checks of `stale_trip_id_check`:

- `timed`: the bus passed every check and timed the trip.
- `not_reporting`: no free report in the window.
- `few_stops`: under 60% of stops timed, or less than 90% of the shape
  followed.
- `off_shape`: over 20% of the reports off the shape or going the other
  way.
- `off_schedule`: the median departure was more than 10 minutes early or
  30 minutes late.
- `rival_trip`: another scheduled trip fits the same reports about as well.
- `overlap`: the stretch encloses another trip's reports.

The quality stage counts the reports outside every trip's span
(`between_trips`), from `first_report_used` and `last_report_used`.

Schema history of the stop events and trip tracks:

- `events/0.3.0`: `stop_offset_m`, and `problem` in the trip tracks.
- `events/0.3.1`: where two points on one stretch of the shape are equally
  near a stop, the earlier one. A report equally near two segments is
  measured on the earlier one, and one nearest a corner is checked against
  the segment leaving it.
- `events/0.3.2`: `is_timepoint` also depends on the trip's direction.
- `events/0.4.0`: `glitch_reports`.
- `events/0.5.0`: `report_source`, and the borrowed reports of the trip
  tracks.
- `events/0.6.0`: the 100-meter circle at first and last stops (`terminal_`
  sources), the `relay` source and the relay columns, and
  `first_report_used` and `last_report_used`.
- `events/0.7.0`: the `stale_trip_id` source, `reports_stale_trip_id` and
  `stale_trip_id_check`.
- `events/0.8.0`: `report_before` and `report_after`.
- `events/0.9.0`: the statuses `not_near` and `on_request`, and the
  `nearest_` sources.
- `events/0.14.0`: the 160-meter circle at first and last stops when the bus
  waited in it at least 60 seconds (still `terminal_` sources). No column
  changed.
- `events/0.15.0`: the 100-meter circle at first and last stops may use the
  bus's one position just outside the trip's reports, under any trip id
  (`terminal_borrowed_before` at the first stop, `terminal_borrowed_after`
  at the last). No column changed.
- `events/0.16.0`: a short false start at the first stop restarts tracking
  (`reports_before_start` counts the positions before the restart), and on
  a loop no skip or step past half of it, or step of more than 1 km after
  the bus left its path, stands unless the bus's next positions follow it.
  No column changed.
- `events/0.17.0`: on a loop, a skip past half of it is dropped when the
  bus then drove at least a quarter of the skipped stretch in order before
  the trip's scheduled end, and the trip is tracked again. No column
  changed.

## `ontime/`

`pipeline/events/ontime.py` writes `ontime/days/YYYY-MM-DD.json` and
`ontime/daily.csv`, following `docs/methods.md`, section 4. The counts are
of scheduled timepoint events: a trip's scheduled time at one of its true
timepoints. In these files, `observed` means timed.

We always report `observed_share` beside the on-time share. We never count
an event as late just because it is untimed. Events scheduled before
collection began are excluded.

Shares in the `ontime/` files are rounded to four decimal places. Shares in
the `quality/` files and the monthly reports are rounded to six, except
those in `quality/roads*` and `timepoints.resolved_share` (four). Shares in
`predictions/` are rounded to four. Every
share is a fraction from 0 to 1, not a percentage. Every median is the
middle value, or the average of the two middle values when the count is
even.

### `ontime/days/YYYY-MM-DD.json`

Each day file holds the day's totals, with the columns of
`ontime/daily.csv`, and these parts:

| Field | Meaning |
|---|---|
| `by_route` | The counts for each route |
| `by_hour` | The counts for each hour of the scheduled time, in Pacific time |
| `by_route_stop` | The counts for each route and timepoint stop. Each stop also has its name, its median stop sequence, its `position` and every deviation in whole seconds (`deviations_s`) |
| `by_position` | The same counts as the day's totals, for the events at a trip's first stop, its middle stops and its last stop, so that the gap between them can be seen |
| `by_trip` | For each trip with any timed timepoint: the number of its timepoint departures that were timed and the number on time, as a pair `[observed, on_time]`. The headline's 95% range resamples these |
| `untimed` | Why departures have no time: `departures` (scheduled minus observed), `by_reason` (every reason, zero or not), `by_position` (the same for a trip's first, middle and last stops) and `by_hour` (the same for each Pacific hour of the scheduled time, as in `by_hour` above; only hours with an untimed departure) |
| `trip_vehicle` | For each trip in `by_trip`: the bus (`vehicle_key` of the stop events) that timed most of its timed timepoint departures. A tie goes to the smaller key; the key is empty when no timed departure names a bus. The headline's bus-day ranges group trips by it |
| `by_cell` | The day's events in cells of route, hour band of the scheduled time, and position. Each cell is `[scheduled, observed, on_time]`. The key format is below the table |
| `by_trip_cell` | The same cells for each trip, so that the headline can weight timed departures and resample whole trips |
| `last_stop_early_arrivals` | Arrivals at a trip's last stop more than a minute early. `on_time` includes them; the comparisons count them as early (`compare/summary.json`) |
| `canceled` | The trips that the feed said were canceled (`trip_ids`), and how many of their timepoint events were excluded from every count (`timepoint_events_left_out`) |
| `on_request` | Timepoint events with status `on_request` (served on request, and nobody asked for it), excluded from every count in the same way, with `timepoint_events_left_out` and `by_route` |
| `validation` | The automatic checks of the method (`pipeline/events/validate.py`; `docs/methods.md`, section 5), described below |
| `continuity` | How buses ran their trips, described below |

A stop's `position` in `by_route_stop` is where it falls in the trips that
serve it: `first`, `middle` or `last`, whichever most of its events are
(`middle` on a tie).

The reasons in `untimed` come from the event's status in the stop-event
file:

- `gap`: the feed went quiet around the stop.
- `skipped`: the bus skipped that part of the route.
- `not_reached`: the bus stopped reporting before it got there.
- `no_reports`: the trip sent nothing.
- `past_when_first_seen`: the bus was already past the stop when it first
  reported.
- `not_near`: the bus never came within 100 meters (about 330 feet) of the
  stop.

A key of `by_cell` and `by_trip_cell` is `route|band|position`. The hour
bands of the scheduled time, in Pacific time, are `early` (before 7 AM),
`morning` (7 to 9 AM), `midday` (9 AM to 3 PM), `afternoon` (3 to 6 PM) and
`evening` (from 6 PM).

`validation` shows how often our departures agree with the feed's
`current_stop_sequence`, overall and by route. `daily.csv` carries that
agreement share as `feed_agreement_share`. `validation` also counts travel
times between stops that run backwards or go faster than 35 meters per
second (126 km/h, about 78 mph), and lists the fastest. Each of those gives
its distance in `meters`. Segments across a stretch that the bus left out
(`skipped`, `not_near` or `on_request`) are counted in
`across_skipped_stretch`, not measured for speed. It has two more parts:

- `trip_offsets`: for each route, how many measured trips ran a steady few
  minutes off the schedule (spread under 60 seconds, median beyond 4
  minutes).
- `flagged_routes`: the routes where half or more of the trips did, which
  is what a wrong schedule would look like.

`continuity` counts how many buses ran trips, and how many ran two or more
routes. It counts the pairs of trips that one bus ran one after the other.
`block_disagreements` counts the pairs that Passio's schedule puts in
different blocks. The feed shows what the bus did, so these are reported,
not corrected. `continuity` also counts the trips that used reports that
their bus sent under another trip id or none. `continuity.relays` counts the
trips that a second bus took over or handed over on the way
(`relay_vehicle_key` in the trip tracks).

Schema history:

- `ontime/0.2.0`: `by_route_stop`.
- `ontime/0.3.0`: the median of an even count is the average of the two
  middle values. Before, it was the upper of the two.
- `ontime/0.4.0`: `canceled`.
- `ontime/0.4.1`: `deviations_s` kept by hour.
- `ontime/0.5.0`: `by_trip`.
- `ontime/0.6.0`: `position` in `by_route_stop`, and `by_position`.
- `ontime/0.7.0`: `untimed`.
- `ontime/0.8.0`: `last_stop_early_arrivals`.
- `ontime/0.9.0`: `on_request`, and the reason `not_near`.
- `ontime/0.10.0` (December 4, 2026): `untimed.by_hour` and `trip_vehicle`.
  No count changed.
- `validate/0.2.0` (November 22, 2026): distances named `meters`. Files
  written before named them `metres`.
- `validate/0.3.0`: `trip_offsets` and `flagged_routes`.
- `validate/0.4.0`: travel times leave out `not_near` and `on_request`
  stretches, as they do `skipped` ones.
- `events/0.5.0`: `continuity`; `events/0.6.0`: `continuity.relays`.

### `ontime/daily.csv`

| `daily.csv` column | Meaning |
|---|---|
| `service_date` | The service day |
| `scheduled` | Scheduled timepoint events |
| `observed` | Scheduled timepoint events that were timed |
| `observed_share` | `observed` divided by `scheduled` |
| `on_time` | Timed events from 1 minute early to 5 minutes late. An early arrival at a trip's last stop also counts here |
| `early` | Timed events more than 1 minute early, not counting arrivals at a trip's last stop |
| `late` | Timed events more than 5 minutes late |
| `on_time_share_of_observed` | `on_time` divided by `observed` |
| `deviation_s_median` | Median of measured minus scheduled time, in seconds; positive is late |
| `feed_agreement_share` | Share of inferred departures that agree with the feed's change of stop (check 2) |
| `service_expected` | False on a holiday with no service (`reference/no-service-days.csv`) |
| `ontime_version` | Version of the on-time code |

### `ontime/field-check.json`

`pipeline/events/field.py` writes this file. It holds the field check
(`docs/methods.md`, section 5, check 1).

| Field | Meaning |
|---|---|
| `overall`, `arrival`, `departure`, `pass`, `by_stop` | Each gives the number of timed moments scored, the bias, the median and mean absolute difference, and the shares within 30 and 60 seconds. A difference is our time minus the time taken in person, in seconds |
| `pass` | Moments when the bus was level with the stop, compared with the midpoint of our arrival and departure |
| `meets_target` | The mean absolute difference compared with 30 seconds, once at least `target_min_n` moments (five) have been timed. Empty before that |
| `pairs` | Every comparison |

Some rows are counted separately: rows whose day is not processed yet, rows
that match no scheduled event, and rows whose moment has no inferred time.

### `ontime/routes.csv`

`pipeline/events/routes.py` writes one row per service day and route.

| `routes.csv` column | Meaning |
|---|---|
| `service_date` | The service day |
| `route_id` | Passio's id for the route |
| `route_name` | The route's number, or its name when it has no number |
| `scheduled` | The route's scheduled timepoint events that day |
| `observed` | Those that were timed |
| `on_time` | Timed events from 1 minute early to 5 minutes late. An early arrival at a trip's last stop also counts here |
| `early` | Timed events more than 1 minute early, not counting arrivals at a trip's last stop |
| `late` | Timed events more than 5 minutes late |
| `observed_share` | `observed` divided by `scheduled` |
| `on_time_share_of_observed` | `on_time` divided by `observed` |
| `deviation_s_median` | Median of measured minus scheduled time, in seconds; positive is late |

### `ontime/recent.json`

This file pools the last 28 calendar days: overall, by route, and by route
and timepoint stop. It adds up the counts and recomputes the shares from
those sums. It gives the median and quartiles of the deviations, and each
route's daily on-time and observed shares. Days with no service are
excluded and listed in `days_without_service`. The site's route pages read
from this file.

It pools only the days measured against the printed timetable in effect on
the last day (`timetable_reference`; since `routes/0.2.0`, recorded as
`routes_version`). When that excludes earlier days of the 28,
`schedule_change` gives the date when the new timetable took effect
(`effective`), how many days were excluded (`days_left_out`) and the last of
them (`last_day_left_out`). Otherwise it is empty.

One limit remains. If Passio gave its stops new ids without a new printed timetable, a
route's stop list could show both the old and the new id. That could last
up to 28 days.

### `ontime/headline.json` and `ontime/periods.json`

`pipeline/periods.py` writes both files from the day files each night.

| Field of `headline.json` | Meaning |
|---|---|
| `current` | The last 28 days on which Island Transit ran service, pooled |
| `timetables` | The printed timetables that the window spans. Unlike `recent.json`, `headline.json` does not start over at a new printed timetable |
| `previous` | Up to 28 service days before the window, pooled, once 14 or more exist. Empty until then |
| `change_points` | The change in the on-time share from `previous` to `current`, in percentage points. Empty until `previous` exists |
| `current.on_time_share_interval95` | A 95% range for the on-time share (`low`, `high`), from 2,000 resamples of whole trips (`trips`, `resamples`, `method`; `docs/methods.md`, section 4). Empty when a day in the window was made before `ontime/0.5.0` |
| `current.interval_by_cluster` | 95% ranges for the on-time share that allow for trips that move together (below). Empty when a day in the window was made before `ontime/0.10.0` |
| `current.by_day_type` | For `weekday` and `weekend`: the window's `days`, its timed (`observed`) and `on_time` departures, and `on_time_share_of_observed` |
| `current.untimed` | The untimed scheduled departures, pooled over the window (below) |
| `current.bounds` | The worst-case range of the on-time share of scheduled departures (below) |
| `current.adjusted` | The on-time share of scheduled departures, adjusted for untimed departures (below) |
| `current.error_budget` | Six sources of error, side by side and never added (below). Since `periods/0.7.0` |
| `spark` | One point per day of the window |
| `since` | The whole archive, for the line under the headline (below) |

`current.error_budget` has `headline` (the on-time share of timed
departures), `note`, and `sources`, one entry per source of error, each null
when its input is missing:

| Source | Fields |
|---|---|
| `sampling` | `low` and `high`, spanning the trip, bus-day and day 95% ranges; `design_effect_max`; `ranges` (each level's `low`, `high`, `design_effect`) |
| `nonresponse` | `low` and `high`, the hard limits; `base` is `scheduled`, as they are shares of scheduled departures; `untimed`, `by_reason`; `adjusted` (the weighted share, when shown) |
| `measurement` | `low` and `high`, the interpolation bounds; `clock_15s` and `clock_30s` (the share with every timed departure moved that much later, `low`, or earlier, `high`); `field_check` (`n`, `mae_s`, `bias_s` from `ontime/field-check.json`); `window` |
| `specification` | `low` and `high` over the timing rule variants, `rules_tested`; `arrival` (`low`, `high`, `by_rule`: Island Transit's arrival rule under three readings); `window` |
| `coverage` | Over the headline's window: `trips_scheduled`, `trips_not_seen`, `on_request_excluded`, `canceled_in_feed`, `canceled_departures_excluded`, `window` |
| `processing` | The last weekly rebuild from raw (`checks/reproduce.json`): `rebuilt_on`, `days_compared`, `all_identical` |

`measurement` and `specification` come from `checks/sensitivity.json`, which
is run by hand; their `window` gives its days. A `window` has
`first_service_date`, `last_service_date` and `service_days`.

`current.untimed` has `departures`, `by_reason`, `by_position` and
`reason_names`, a plain name for each reason. `by_position` gives, for each
of `first`, `middle` and `last`: `scheduled`, `observed`, `untimed`,
`observed_share` and `by_reason`.

`current.interval_by_cluster` (`docs/methods.md`, section 4, "How sure we
are") has three ranges, each from 2,000 resamples (`resamples`) that draw
whole blocks with replacement:

- `trip`: each block is one trip on one day;
- `bus_day`: each block is all the trips that one bus (`trip_vehicle`) ran
  on one day; a trip with no bus is a block of its own;
- `day`: each block is one service day.

Each range gives `low` and `high` (the 2.5th and 97.5th percentiles of the
resampled shares), `blocks`, `blocks_by_stratum` and `stratified`. Blocks
are drawn within their day type, `weekday` or `weekend` (by the Pacific
calendar date), when every day type in the window has at least
`min_blocks_per_day_type` (2) blocks (`stratified` true). Otherwise all
blocks are drawn together (`blocks_by_stratum` then has one entry, `all`).
`design_effect` is the variance of the range's resampled shares over that
of the `trip` range, to two decimals (1 for `trip` itself). Unlike
`on_time_share_interval95`, the `trip` range here is drawn within day type.

`current.bounds` has `low` and `high`. `low` counts every untimed departure
as late: on time over scheduled. `high` counts every one as on time: on
time plus untimed, over scheduled.

`current.adjusted` (`docs/methods.md`, section 4, "How sure we are"):

- `value`: the on-time share of scheduled departures, with each timed
  departure weighted by scheduled over timed departures in its cell.
- `interval95`: its 95% range, from 2,000 resamples of whole trips.
- `interval95_by_cluster`: its 95% ranges with whole trips, bus-days and
  days drawn within day type, each with the fields of
  `current.interval_by_cluster`. Every trip of `by_trip_cell` counts, timed
  or not; a trip with nothing timed has no bus and is a block of its own at
  the bus-day level. Empty when a day in the window was made before
  `ontime/0.10.0`.
- `max_weight`: the largest weight.
- `shown`: true while every weight stays under `max_weight_shown` (10).
- `cells`: each cell with its counts, and the day files' cells that it
  holds (`members`). Cells with fewer than `min_timed_per_cell` (10) timed
  departures are merged. They join first the other small cells of their
  route and hour band (`route|band|*`), then of their route (`route|*|*`),
  then all that is left (`*|*|*`).
- `scheduled_left_out`: departures in cells with nothing timed, which are
  excluded.

`current.adjusted` is empty when a day in the window was made before
`ontime/0.7.0`.

`since` has `first_service_date` and `last_service_date` (the first and
last day files), `days` and `service_days`, and `departures_scheduled`,
`departures_timed` and `departures_on_time`, summed over every service day.
`feed_responses_archived` is the `ok_rows` of `manifest/raw.json` for the
same days: every saved answer of the three live feeds.

`periods.json` has the same figures by `hour` of the day (pooled over the
28 service days, and for the latest day alone), by `day`, by `week` (Monday
to Sunday, Pacific time) and by `month`. A week or month that the archive
does not cover from start to end is marked `partial`. Days without service
are excluded from the weeks and months, and listed. Counts are sums, and
shares are recomputed from them. The median deviation comes from every
pooled deviation (`deviations_s`, kept by hour in the day files). Publishing
rule I8 checks that each of these equals the sum of its days.

Schema history:

- `periods/0.1.0` (November 27, 2026): both files.
- `periods/0.2.0`: `current.on_time_share_interval95`.
- `periods/0.3.0` (November 28, 2026): `current.untimed`, `current.bounds`
  and `current.adjusted`.
- `periods/0.4.0` (November 28, 2026): `since`.
- `periods/0.6.0` (December 4, 2026): `current.interval_by_cluster`,
  `current.by_day_type` and `current.adjusted.interval95_by_cluster`. The
  existing ranges are unchanged, to the last digit.

### `ontime/highlights.json`

`pipeline/periods.py` writes this file over the same window as
`headline.json`: `first_service_date`, `last_service_date` and `days`, at
most `window_service_days`.

| Field | Meaning |
|---|---|
| `system` | The window's timed departures (`observed`), those on time (`on_time`) and their share |
| `running_late` | The routes and times of day that ran clearly below the system (`docs/methods.md`, section 4, "Running late"). Empty when a day in the window was made before `ontime/0.7.0` |
| `running_late.groups` | Every route and time of day with at least `min_observed` (10) timed departures (below) |
| `running_late.items` | The groups below the system, lowest share first, at most `max_items` (3). Empty when none is |
| `ferry_terminals` | One entry for each row of `reference/ferry-terminals.csv` (below) |

A group in `running_late.groups` is a route (`kind` `route`, `key` the
route id, with `short_name` and `long_name`) or a time of day (`kind`
`time_of_day`, `key` one of `early`, `morning`, `midday`, `afternoon` or
`evening`). A time of day has `hours`: the first hour and the hour after
the last, in Pacific time. `band_hours` lists them all. Each group has:

- `observed`, `on_time` and `on_time_share_of_observed`;
- `interval95`: the 95% range from 2,000 resamples of whole trips (`low`,
  `high`, `trips`, `resamples`, `method`);
- `below_system`: true when `interval95.high` is under the system's share.

An entry of `ferry_terminals` has:

- `stop_id`, `stop_name`, `terminal`, `ferry_route`, and `bus_routes`
  (route numbers as printed);
- `routes_not_found`: numbers that the window's day files do not have;
- the stop's `scheduled`, `observed` and `on_time` departures, summed over
  those routes and the window, and `on_time_share_of_observed`;
- `routes`: the same counts for each route, with its `position` in the
  trip. At `first` and `middle` stops these are departures. At a `last`
  stop they are arrivals, where arriving early counts as on time, as in the
  headline.

Publishing rule I8 checks every count against the day files, and the
choice of `items` against its rule.

Schema history:

- `periods/0.4.0` (November 28, 2026): the file.

## `maps/<passio version>__timetable-<date>-<hash>.json`

`pipeline/gtfs/routemap.py` writes one of these for each timepoints folder.
For each route, it records the id, the short and long names, Passio's color
for the route, the number of trips, and the route's paths. Each path is a
Passio shape, with any stretch drawn forward, back and forward again
collapsed. It is simplified to stay within 5 meters (about 16 feet) of the
original, and stored as `[lon, lat]` pairs rounded to 5 decimal places.
`timepoint_stops` lists every printed-timetable stop that was matched to a
Passio stop, with its position and the routes that it serves. `bbox` gives
the map's edges as west, south, east and north.

## `quality/`

`pipeline/quality/metrics.py`, `pipeline/quality/stops.py` and
`pipeline/quality/gaps.py` compute these files for each service day. They
run once the day's raw file, parsed tables and pinned schedule all exist. The definitions
are in `docs/methods.md`, section 2.

### `quality/days/YYYY-MM-DD.json`

This file holds every measure for the day, in these groups:

| Field | Meaning |
|---|---|
| `paradata` | The collector's own records (below) |
| `nonresponse` | Data that should be there but is missing |
| `coverage` | Whether scheduled trips show up (below) |
| `measurement` | Data that is there but wrong, including GPS glitches (`measurement.glitches`) |
| `processing` | Data that does not match up, and the standby's part in the day (below) |
| `events` | The measures built on our inferred stop times (below). Empty when a day has none |
| `schedule` | The schedule that we used |
| `inputs` | The SHA-256 fingerprints of the input files |

We recompute a day in these cases:

- `QUALITY_VERSION` changes;
- its parsed tables or stop events are rebuilt;
- its schedule version or timepoint list changes;
- its standby status changes.

When many days are waiting, each nightly run handles new days first. It
then works back through the rebuilds, newest first, seven days at a time.

#### Trips and cancellations (`coverage`)

`coverage.trips` lists every scheduled trip that we could have observed,
stored as `columns` and `rows`:

| `coverage.trips` column | Meaning |
|---|---|
| `trip_id`, `route_id` | The trip and its route |
| `start_hour` | The Pacific hour of the trip's first departure |
| `scheduled_in_service` | How many scheduled trips were in service at that moment, counting this one |
| `observed` | Whether any position carried the trip's id within 30 minutes of its schedule |
| `canceled` | Whether the feed marked the trip as canceled |

`coverage` also has:

- `canceled_trips`: the number of trips that the feed marked as canceled;
- `canceled_by`: how they were marked, by a `flag` on the trip or by an
  `alert`;
- `canceled_trip_ids`: their ids;
- `canceled_but_observed`: how many of them a bus reported anyway;
- `trip_coverage_excluding_canceled`: trip coverage, with the canceled
  trips that no bus reported taken out of the scheduled trips.
  `trip_coverage` itself still counts every scheduled trip.

Two more counts show whether the feed uses these signals at all.
`stop_updates_flagged_skipped` is the number of stop predictions marked
`SKIPPED`. `alerts_seen` is the number of alert rows that day.

#### How often trip updates change (`paradata.tripUpdates.refresh`)

A pair is two consecutive fetches that both listed a trip (`pairs`). The
pair `changed` when the trip's update differed between them.
`update_interval_s_median` and `update_interval_s_p90` are the time between
the feed's own timestamps on two successive updates of a trip.

#### The standby (`processing`)

`processing.standby_status` copies the `status` of the day's `standby`
block in `manifest/raw.json`. It is empty before November 28, 2026, and
while the standby has not been read for the day.
`processing.standby_minutes_used` gives, per feed, the minutes in which the
main collector stored no good response and the standby's response was used
instead. `processing.parser` counts those responses as `standby_used`. The
collector uptime and the other `paradata` measures describe the main
collector alone.

#### Measures built on stop events (`events`)

- `events.stop_coverage.timepoints` and `events.stop_coverage.all_stops`
  have `by_position`: `first`, `middle` and `last`, each with `scheduled`,
  `observed` and `coverage`.
- Each minutes-ahead block of `events.prediction_error.by_horizon_min` has
  `quantiles_20_s`, for a chart of 20 dots. These are the 2.5th, 7.5th and
  so on, up to the 97.5th percentile of the prediction error in seconds. The
  error is predicted minus our time; the site shows our time minus the
  prediction. This block is a quick feed check: every stop, at the bus's
  arrival. The rider-facing scores, at timepoints and with the sign of the
  site, are in `predictions/` (below).
- `events.between_trips` counts the position reports that no trip used, as
  `docs/methods.md`, section 2, describes. It has `position_reports`,
  `in_trips`, `between_trips` and `between_trips_share`. Then `deadhead`
  counts driving or waiting with no trip, split in `deadhead_by` into
  `between_two_trips`, `to_or_from_the_depot` and `depot_area`. Last come
  `unassigned` and `unassigned_share`. `depot_area` gives the box that we
  use for the stretch between Greenbank and Coupeville (south, north, west
  and east edges, in degrees).

#### Quiet spells (`events.quiet`)

`events.quiet` explains each untimed timepoint departure whose reason is
`gap` or `not_reached` (`docs/methods.md`, section 2, "Where the feed goes
quiet"; `pipeline/quality/quiet.py`). `departures` counts them. It equals
the two reasons in `events.stop_coverage.timepoints.not_observed_by_reason`.
`by_class` sorts them into seven classes, and `by_reason` does the same for
each reason. The classes:

- `kept_reporting`: the bus kept sending positions, but they did not follow
  the route's shape in order, so tracking set them aside.
- `our_requests`: our collector had no good answer for more than 120
  seconds while the bus was quiet.
- `feed_wide`: every other bus that had just reported fell silent too.
- `rest_of_day`: the bus sent nothing more that day.
- `layover`: the bus stood still within 300 meters (about 1,000 feet) of
  the trip's first or last stop, and came back later.
- `along_route`: any other quiet spell.
- `unmatched`: no report of the bus has the time `report_before`.

`kept_reporting_by_route` counts the first class by route. `spells` lists
each quiet spell once, as `columns` and `rows`, with `count`, `by_class`
and three medians:

- `quiet_s_median`: how long the bus was quiet;
- `first_seen_age_s_median`: how old its last position was when our
  request first saw it;
- `last_seen_age_s_median`: how old it was when the feed listed it for the
  last time, after which the feed dropped the bus.

`all_reports_first_seen_age_s_median` gives the first of these for every
report of the day, for comparison. `params` records the limits used.

| `events.quiet.spells` column | Meaning |
|---|---|
| `vehicle_key` | The bus |
| `quiet_from` | When the bus sent its last report before the spell, in Pacific time with the offset |
| `back_at` | When it sent its next report, in Pacific time with the offset. Empty if it sent none for the rest of the day |
| `quiet_s` | Seconds between them |
| `hour` | The Pacific hour of `quiet_from` |
| `class` | The spell's class, as above (the class of every departure in it) |
| `lat`, `lon` | Where the bus was at its last report |
| `speed` | How fast it was moving at its last report, in meters per second |
| `stop_id`, `stop_name` | The stop nearest that position in the day's Passio schedule. It names the place; the bus need not have been at the stop |
| `stop_m` | How far that stop was, in meters |
| `at_route_end` | True when the last position was within 300 meters of the trip's first or last stop |
| `back_lat`, `back_lon` | Where the bus was at its next report |
| `moved_m` | How far that is from its last position, in a straight line, in meters |
| `first_seen_age_s` | How old the last position was when our first request saw it, in seconds |
| `last_seen_age_s` | How old it was when the last request that still listed it was made, in seconds |
| `others_before` | Other buses that reported in the 2 minutes before the spell |
| `others_after` | How many of them reported again from 30 seconds to 2.5 minutes after its start |
| `longest_wait_s` | The longest stretch in the spell with no good vehiclePositions answer to our requests (HTTP 200), in seconds |
| `route_ids` | The routes of the untimed departures in the spell |
| `departures` | How many untimed departures fell in the spell |

Schema history of the day file:

- `quality/0.3.0`: `coverage.trips`.
- `quality/0.5.0`: `canceled` in `coverage.trips`, and the counts of
  canceled trips.
- `quality/0.7.0`: `quantiles_20_s`.
- `quality/0.8.0`: `by_position` in `events.stop_coverage`, and
  `events.between_trips`.
- `quality/0.9.0`: `processing.standby_status` and
  `processing.standby_minutes_used`.
- `quality/0.10.0`: `events.quiet`.

### `quality/roads/<date>.json`

This second file for each day describes the parts of routes that buses
skip, and the roads that they really drive. The method is in
`docs/methods.md`, section 2, "Parts of routes buses leave out"
(`pipeline/quality/roads.py`). It is
written with the day file and carries the same `service_date` and
`quality_version`. It has two blocks, `skipped` and `driven`. It is kept
apart from the day file because it is about four times its size, and the
Data quality page loads the latest day file. Both blocks are measurement
only: no stop is timed from them. The file exists since `quality/0.11.0`.

`skipped` has one row per route and stop that a tracked trip passed (any
status but `no_reports`), as `columns` and `rows`. It also has
`stop_events_skipped` and `timepoint_departures_skipped`. The second equals
`skipped` in `events.stop_coverage.timepoints.not_observed_by_reason`, so it
excludes `on_request`. `stop_names` names every stop that was skipped or
timed far away.

| `skipped` column | Meaning |
|---|---|
| `route_id`, `stop_id` | The route and stop |
| `is_timepoint` | Whether the stop is a true timepoint on that route |
| `tracked` | Trips tracked past the stop that day |
| `skipped` | Of those, the trips whose bus skipped the stretch of shape that the stop lies on, by tracking (status `skipped`) |
| `came_near` | Trips whose bus came within 100 meters (about 330 feet) of the stop's place on the trip's shape: a position, or the straight line between two positions in a row at most 120 seconds apart. From the positions alone |
| `skipped_came_near` | Trips counted in both `skipped` and `came_near`: tracking calls the stop skipped, but the bus passed close to it |
| `timed_not_near` | Trips that got a time at the stop (status `observed`), although the bus never came within 100 meters of it. Since `events/0.9.0` tracking drops such times. So this counts only what the 100-meter check of this file sees and tracking's own check does not; tracking's check reads only the positions that tracking used, and does not apply to first and last stops timed by the terminal circle (`terminal_`) |
| `on_request` | Of `skipped`, the trips whose stop has status `on_request` (served on request, and nobody asked for it). `skipped` counts them, because the bus skipped the stop all the same. Since `quality/0.12.0` |
| `trip_ids` | The trips in `skipped` |

`driven` compares each tracked trip's positions with its published shape,
from the first to the last report that tracking used. `params` records the
limits, and `stop_names` names the stops of the shapes. `shapes` has one
entry per route and shape:

- `length_m`;
- `stops`: each stop's place on the shape, as `[stop_id, meters along]`;
- `doubles_back`: a run string (below), with `t` for each 100-meter piece
  whose middle lies within 50 meters (about 160 feet) of another part of
  the same shape, at least 300 meters along away. There, the shape draws
  that road twice;
- `trips`: one `[trip_id, vehicle_key, states]` per trip.

`states` gives each 100-meter piece of the shape a letter, written as runs:
`w12n3w40` is 12 pieces `w`, then 3 `n`, then 40 `w`. The letters:

- `w`: the bus drove the piece the shape's way, in the shape's order.
- `o`: it drove the piece the shape's way, but at another point of the trip
  than the shape puts it (out of order).
- `a`: it drove the piece the other way only.
- `n`: not driven. The bus was seen before and after, and did not pass
  there.
- `u`: unseen. The piece is before the first piece driven or after the
  last, or the bus sent nothing there for more than 120 seconds.

`off_shape` lists, as `columns` and `rows`, the trip's positions more than
100 meters from its shape, counted in 250-meter squares by route. Each row
has `cell_x` and `cell_y` (the square), `lat` and `lon` (the mean
position), `trip_ids`, `positions`, and `near_shape`. `near_shape` counts
the positions within 100 meters of some shape of that day's schedule, often
another route's road. Each row also names the nearest stop (`stop_id`,
`stop_name`, `stop_m`).

### `quality/daily.csv`

`quality/daily.csv` has one row per day with the headline figures, rebuilt
from the day files.

| `daily.csv` column | Meaning |
|---|---|
| `service_date` | The service day |
| `service_expected` | False on a holiday with no service (`reference/no-service-days.csv`) |
| `passio_version` | Static version that the day was measured against |
| `scheduled_trips` | Passio trips scheduled that day (on the first day, only those still running when collection began) |
| `trip_coverage` | Share of those trips with at least one vehicle position within 30 minutes of the trip's schedule |
| `vehicle_uptime` | Share of 20-second slots with a successful vehicle-position fetch. Slots are centered on the moment when the scheduler usually fires |
| `trip_update_uptime` | Share of 20-second slots with a successful trip-update fetch, with the same slots |
| `vehicle_fetch_failure_rate` | Share of vehicle-position fetches that failed |
| `empty_in_service_rate` | Successful vehicle-position fetches with no vehicles, while a trip was scheduled |
| `stale_in_service_rate` | Successful vehicle-position fetches that listed vehicles, but whose newest vehicle timestamp was over 120 seconds old, while a trip was scheduled. An empty fetch is counted as empty, not stale |
| `longest_gap_s_median` | Median, over observed trips, of the longest interval between new position reports from the trip's main vehicle, within 30 minutes of its schedule |
| `position_age_s_median` | Median time from the vehicle's timestamp to the first fetch that returned it; each position counted once |
| `position_age_s_p95` | The 95th percentile of that time |
| `impossible_jumps` | Consecutive reports of one vehicle implying more than 130 km/h (about 80 mph) |
| `timepoint_coverage` | Share of scheduled timepoint events with an inferred time |
| `stop_coverage` | Share of scheduled stop events at every stop, not only timepoints, with an inferred time |
| `off_shape_share` | Position reports more than 100 meters (about 330 feet) from the trip's shape, divided by every report compared with it (used, off the shape, or moving against it), borrowed and relay reports included |
| `prediction_mae_s_5min` | Mean absolute error of arrival predictions published 5 minutes ahead, in seconds |
| `prediction_median_abs_s_5min` | The median absolute error of those predictions, in seconds |
| `prediction_over_30min_share_5min` | Share of those predictions off by more than 30 minutes |
| `prediction_within_60s_5min` | Share of those predictions within 60 seconds |
| `jitter_m_p95` | 95th percentile of position spread while a bus stands at a terminal, in meters |
| `unassignable_trip_ids` | Trip ids reported that are not in the static version, or not scheduled that day |
| `vehicles_missing_vs_30d` | Vehicles seen in the previous 30 days (with quality files) but not this day |
| `trip_id_match_rate` | Positions whose `trip_id` exists in the static version |
| `over_coverage_share` | Positions with no trip, an unknown trip, or a trip not scheduled that day |
| `vehicle_latency_ms_median` | Median response time of the vehicle-position feed |
| `vehicles_seen` | Distinct vehicles reporting |
| `timetable_reference` | Effective date of the printed timetable used for timepoints |
| `timepoint_names_resolved_share` | Printed timepoint names tied to a Passio stop |
| `canceled_trips` | Scheduled trips that the feed marked as canceled, by a flag on the trip or by a `NO_SERVICE` alert naming it |
| `trip_coverage_excluding_canceled` | Trip coverage, with the canceled trips that no bus reported taken out of the scheduled trips. Equal to `trip_coverage` when nothing was canceled |
| `trip_update_changed_share` | Of the pairs of consecutive fetches that both listed a trip, the share in which the trip's update had changed |
| `trip_update_interval_s_median` | Median time between the feed's timestamps on two successive updates of a trip, in seconds |
| `passio_basis` | How the day's Passio version was chosen (see `manifest/static.json`) |
| `passio_changed_during_day` | True when complete Passio downloads on that day differed, which marks a schedule change |
| `glitch_reports_removed` | Position reports excluded as GPS glitches: a bus jumping somewhere impossible and back (`measurement.glitches` in the day file) |
| `unresolved_jumps` | Impossible jumps that were not excluded, because there was no jump back, or the bus could have made it by driving fast (often a timestamp a few seconds off) |
| `complete` | False when the day's quality file was written before its stop events existed. The nightly catch-up and the watchdog then treat the day as not processed, and the next run rebuilds it |
| `first_stop_timepoint_coverage` | `timepoint_coverage` for the events at a trip's first stop |
| `middle_stop_timepoint_coverage` | `timepoint_coverage` for the events at a trip's middle stops |
| `last_stop_timepoint_coverage` | `timepoint_coverage` for the events at a trip's last stop |
| `between_trips_share` | Positions that no trip used, divided by positions (`events.between_trips`) |
| `between_trips_unassigned_share` | The part of those positions with no likely reason: the bus ran no trip before and after, was more than an hour from its first or last trip, and was not between Greenbank and Coupeville |
| `untimed_gap` | Scheduled timepoint departures untimed for the reason `gap` (a count) |
| `untimed_skipped` | Scheduled timepoint departures untimed for the reason `skipped` (a count) |
| `untimed_not_reached` | Scheduled timepoint departures untimed for the reason `not_reached` (a count) |
| `untimed_no_reports` | Scheduled timepoint departures untimed for the reason `no_reports` (a count) |
| `untimed_past_when_first_seen` | Scheduled timepoint departures untimed for the reason `past_when_first_seen` (a count) |
| `untimed_not_near` | Scheduled timepoint departures untimed for the reason `not_near` (a count) |
| `quality_version` | Version of the quality code |

The `untimed_` columns come from
`events.stop_coverage.timepoints.not_observed_by_reason`; the reasons are
explained under `ontime/`. They count the departures of a trip that the
feed marked as canceled, which the on-time counts exclude; the feed has
marked none so far. On-request stops that nobody asked for are excluded, as
in the on-time counts (`events.stop_coverage.timepoints.on_request_left_out`).

Counts of positions (`over_coverage_share`, `trip_id_match_rate`, and the
share of positions missing each field) count each position once, by vehicle
and vehicle timestamp. The parsed tables can hold the same position in two
rows, when a failed fetch falls between two fetches that returned it.

Schema history:

- `quality/0.6.0`: `glitch_reports_removed` and `unresolved_jumps`.
- `quality/0.6.1`: `complete`.
- `quality/0.8.0`: the three `_stop_timepoint_coverage` columns,
  `between_trips_share` and `between_trips_unassigned_share`.
- `quality/0.8.1`: the `untimed_` columns; `untimed_not_near` since
  `quality/0.12.0`.

### `quality/gaps.json`

`pipeline/quality/gaps.py` writes this file. It looks at whether the missed
trips happen at random, using every day that has trip rows. Trips that the
feed marked as canceled, and that no bus reported, are excluded, because
there was nothing to report. `canceled_left_out` counts them.

| Field | Meaning |
|---|---|
| `rates` | Scheduled and unobserved trips by hour, hour band, route, day type and number of trips in service |
| `model` | A logistic regression of "trip not observed," fitted with Firth's penalized likelihood: odds ratios, 95% intervals, p-values, and a likelihood-ratio test of all the predictors together. Held back for now (below) |
| `model_status` | Why `model` is empty. It starts with `held: ` while the model is held back |
| `thresholds` | The days (14) and unobserved trips (30) that the model needs, and `held` |
| `limits` | What the model assumes: it treats trips as independent, so its p-values are more confident than they should be |
| `quiet` | The quiet spells of `events.quiet`, pooled over every service day (below) |
| `roads` | A short summary of `quality/roads.json` for the site (below) |

The model stays `null` until there are 14 days and 30 unobserved trips, and
`model_status` says which of the two is still short. It is also held back
on purpose: it stays `null` whatever the counts, `model_status` starts with
`held: `, and `thresholds.held` is `true`. It stays held until the model
allows for trips lost together, on one day or on one bus.

Inside `model`, `reference_levels` has `hour_band`, `route`, `day_type`,
`trips_in_service_centered_at` and `routes_pooled_as_other`. Each term is
named `hour_band: <band>`, `route: <route id>`, `day_type: <type>` or
`trips_in_service (per trip, centered)`.

`quiet` has the same totals as `events.quiet`: `departures`, `by_class`,
`by_reason`, `kept_reporting_by_route`, `spells`, `spells_by_class`, and the
three medians of the spells. `all_reports_first_seen_age_s_median_of_days`
is the median of the days' figures. `places` lists the quiet spells grouped
by the name of their nearest stop, most untimed departures first. Each
place gives:

- `stop_ids`, `spells`, `departures`, and how many different `buses` and
  `days`;
- `by_class`, and `by_hour_band` (the five bands of `ontime/`: early,
  morning, midday, afternoon and evening);
- `route_ids`, the median `quiet_s_median` and the median
  `moved_m_median`;
- `pattern`, described below.

A place's `pattern` is:

- `layover` or `rest_of_day`, when at least half of its spells are of that
  class;
- `dead_spot`, when at least half are buses that drove on while quiet
  (`along_route`, and back 500 meters, about 1,600 feet, away or more), and
  that happened to 3 or more buses on 3 or more days;
- `mixed` otherwise.

`params` records those two limits.

`roads` repeats the totals of `quality/roads.json`, with:

- the 12 stops skipped most (`skipped_stops`);
- the 12 stops timed most often although the bus never came near
  (`timed_not_near_stops`, timepoints first), with `timed_not_near` and
  `timed_not_near_at_timepoints`;
- every stretch of 500 meters or more that is not `varies` (`stretches`);
- the meters of shape in each class, over every route (`metres`).

Schema history:

- `gaps/0.3.0`: trips that the feed marked as canceled, and that no bus
  reported, are excluded.
- `gaps/0.4.0` (November 22, 2026): the names inside `model` have no
  spaces. The figures are unchanged.
- `gaps/0.5.0`: `quiet`.
- `gaps/0.6.0`: `quality/roads.json`, and `roads`.
- `gaps/0.6.1` (December 2, 2026): the model is held back.

### `quality/roads.json`

This file pools the daily `quality/roads/<date>.json` files over every
service day, with holidays excluded. It has `days`, `params`,
`skipped_stops` and `routes`. It exists since `gaps/0.6.0`.

`skipped_stops.rows` lists every route and stop that was skipped at least
once or timed far away, most skipped first. Each row has:

- the counts of `skipped`, summed: `tracked`, `skipped`, `came_near`,
  `skipped_came_near` and `timed_not_near`;
- the same as shares: `skipped_share` and `came_near_share`;
- `pattern`: `every_trip` when 90% or more of the tracked trips skipped the
  stop, `rarely` at 10% or less, and `some_trips` in between;
- `days_skipped` and `days_tracked`, and `by_day` (`[skipped, tracked]` per
  day);
- `trips_skipped`: each trip id and the days that it skipped the stop;
- `shape_class_at_stop`: the class (below) of the piece of shape that the
  stop lies on, counted in trips.

`routes` has one entry per route: `route`, `route_name`, `trips` (trips
tracked over every day), `metres` (meters of shape in each class),
`off_shape_places`, `off_shape_scattered` and `shapes`. Each shape gives
`length_m`, `trips`, `metres`, and `stretches`: runs of 200 meters or more
of pieces of one class other than `driven`.

A piece's class comes from the trips that saw it (`w`, `o`, `a` or `n`):

- `few_trips` when fewer than 5 did;
- `driven` when 90% or more drove it in order;
- `not_driven` when 10% or less drove it in any way;
- `out_of_order` when half or more drove it out of order;
- `other_way` when half or more drove it the other way;
- `varies` otherwise.

| `stretches` field | Meaning |
|---|---|
| `from_m`, `to_m`, `length_m` | Where the stretch lies along the shape, and its length, in meters |
| `class` | The stretch's class |
| `trips_seen` | Trips that saw at least one piece of it |
| `trips_drove`, `trips_out_of_order`, `trips_other_way`, `trips_left_out` | What each of those trips did over most of the stretch |
| `same_every_trip` | True when 90% or more of those trips did the same |
| `shape_doubles_back_share` | Share of its pieces where the shape draws the same road twice (`doubles_back`) |
| `stops_inside` | Stops whose place on the shape lies in it |
| `after_stop`, `before_stop` | The last stop at or before it, and the first at or after it |
| `by_day` | `[trips that drove it, trips that saw it]` per day |
| `trips_that_drove` | For a `varies` stretch, `[day, trip_id]` of each trip that drove it |

`off_shape_places` joins touching squares of `driven.off_shape`, over every
day, into places. A place is listed when 3 or more trips on 2 or more days
drove there. Each place has:

- the mean `lat` and `lon`, `squares`, `positions`, `trips` and `days`;
- `trips_share`, of the route's tracked trips;
- `near_another_shape_share`;
- `kind`: `another_route_road` when half or more of the positions lie near
  some shape, `no_shape` otherwise;
- `nearest_stop` and `nearest_stop_m`;
- `at_route_end`: the nearest stop begins or ends one of the route's
  shapes, and is within 300 meters.

`off_shape_scattered` counts the rest.

### `quality/periods.json` and `quality/notes.json`

`periods.json` has the data quality figures by the periods of
`ontime/periods.json`. `metrics` says how each figure pools several days:

- a `ratio of sums`, with the `numerator` and `denominator` given. An
  example is observed trips over scheduled trips, so a day with more trips
  counts for more;
- a `sum`;
- the `median of daily values`, with their range (`low`, `high`).

Trip coverage, timepoint coverage and, since `periods/0.6.0`, the six
`untimed_` figures are also given by hour of the day (from `untimed.by_hour`
of the on-time day files; a day made before `ontime/0.10.0` counts in
neither the numerator nor the denominator). The other figures are listed
under `not_measured_by_hour`, because the day files have no hourly detail
for them. `untimed_gap`, `untimed_skipped`,
`untimed_not_reached`, `untimed_no_reports`, `untimed_past_when_first_seen`
and `untimed_not_near` give the untimed scheduled timepoint departures for
each reason, over scheduled timepoint departures, from the on-time day
files.

`notes.json` holds what the tiered data checks (`scripts/anomaly.py`) found
for the latest service day: `status` (`ok`, `note`, `look` or `problem`),
and the findings under `problems`, `looks` and `notes`. It has no time
stamp, so it changes only when a finding does.

Schema history:

- `periods/0.1.0`: `periods.json`.
- `periods/0.3.0`: the `untimed_` figures; `untimed_not_near` since
  `periods/0.5.0`; by hour since `periods/0.6.0`.
- `notes/0.1.0`: `notes.json`.

## `predictions/`

`pipeline/predictions.py` scores the feed's predicted departures (at a trip's
last stop, its predicted arrival; either one when the other is missing)
against the
time that the on-time figures use: the departure from a timepoint, or the
arrival at a trip's last stop (`docs/methods.md`, section 7). Only timed
departures count. For each one, the prediction in force at each whole
minute from 1 to 60 minutes before the bus left is scored once. The error is
the actual time minus the predicted time, in seconds: positive means that
the bus left later than predicted.

Counts come in this order everywhere (`counts` in the summary):

| Count | Meaning |
|---|---|
| `slots` | Minutes looked at: timed departures times the minutes in the band |
| `n` | Of those, minutes with a prediction in force for the same day (scored) |
| `other_day` | Minutes whose prediction carried another day's date (not scored) |
| `within_1min` | Scored predictions no more than 60 seconds off |
| `predicted_late_over_1min` | Scored predictions more than 60 seconds later than the actual time: the bus came sooner than the app said ("App time too late" on the site) |
| `bus_early_too` | Of those, the ones where the bus also left more than 60 seconds before the timetable (a trip's last stop never counts here) |
| `beats_timetable` | Scored predictions closer to the actual time than the scheduled time is |
| `ties_timetable` | Scored predictions exactly as close as the scheduled time |

Bands of minutes ahead: `1-2`, `3-5`, `6-10`, `11-20`, `21-30` and `31-60`.

### `predictions/days/YYYY-MM-DD.json`

One file per service day, written without spaces.

| Field | Meaning |
|---|---|
| `predictions_version`, `service_date`, `service_expected`, `day_type` | The version of the code, the day, whether service was scheduled (false on a holiday) and `weekday` or `weekend` |
| `definition` | The rules above in words, with `in_force_s` (30) and `bin_s` (30) |
| `departures_timed`, `departures_with_prediction` | Timed timepoint departures, and those with a prediction at any minute from 1 to 60 ahead |
| `by_band.<band>` | The counts above, `median_s`, `p10_s` and `p90_s` (in seconds, to 0.1), and `hist` |
| `by_band.<band>.hist` | The scored errors in half-minute bins: `[first bin, count, count, ...]`. Bin k holds errors from 30k − 15 to 30k + 15 seconds; errors beyond 60 minutes either way fall in the end bins (−120 and 120) |
| `by_route.<route id>` | `short_name`, `long_name`, and `by_band.<band>`: the counts only, as a list in the order above |
| `by_stop.<stop id>` | `name`, `route_ids`, and `by_band` as for routes |
| `by_hour.<band of the day>` | `early` (before 7 AM), `morning` (7 to 9), `midday` (9 to 3), `afternoon` (3 to 6) or `evening` (after 6), by the scheduled time in Pacific time; counts as for routes |
| `phantom` | Trips predicted but never seen: `trips_with_predictions` (scheduled, not canceled, with a prediction), `phantom_trips`, `phantom_share`, `predicted_not_in_schedule` (predicted trip ids not in the day's schedule), and `trips[]` with `trip_id`, `route_id`, `scheduled_start`, `first_predicted`, `last_predicted` (Pacific clock times) and `stops_predicted` |
| `inputs` | The SHA-256 of the stop events, trip tracks and trip-update stops it was computed from, and the `tables_version`, `events_version` and `ontime_version` of its inputs. The day is scored again when any of them changes |

### `predictions/summary.json`

The last 28 service days, pooled. Holidays are left out and listed in
`window.days_without_service`.

| Field | Meaning |
|---|---|
| `window` | `service_days` (28), `days`, `first`, `last`, `days_without_service` |
| `definition`, `bands`, `counts` | As in the day files; `bands` gives each band's `from_min` and `to_min` |
| `by_band.<band>` | The counts, `available_share` (`n` over `slots`), `median_s`, `p10_s`, `p90_s` (from the pooled half-minute bins, exact to within 15 seconds), and the shares `within_1min_share`, `predicted_late_over_1min_share`, `beats_timetable_share` and `ties_timetable_share` (each over `n`), and `bus_early_too_share` (over `predicted_late_over_1min`) |
| `by_band.<band>.<count>_interval95` | 95% ranges for `within_1min`, `predicted_late_over_1min` and `beats_timetable`: whole days resampled 2,000 times within day type (both types together when either has fewer than 2 days), with `low`, `high`, `blocks`, `stratified` and `blocks_by_stratum` |
| `by_band.<band>.median_interval95` | The same for the median error: `low` and `high` in seconds, to 0.1, `blocks` and `stratified`, without `blocks_by_stratum` |
| `by_route`, `by_stop`, `by_hour` | The day files' count lists, summed over the window |
| `by_day_type.<weekday or weekend>.<band>` | As `by_band`, without ranges |
| `daily[]` | Each day's `n`, `median_s`, `within_1min_share` and `beats_timetable_share` per band |
| `phantom` | Totals over the window, `by_day[]`, and the latest 50 trips in `recent[]` (each with its `service_date`) |

Schema history:

- `predictions/0.1.0`: first version.

## `compare/summary.json`

`pipeline/compare.py` writes this file each night (`docs/methods.md`,
section 6). `pool_days` is how many days of samples are pooled (56).

`island_transit` gives the period and the number of our timepoint
departures that the comparisons use: the last 28 service days, the same as
the home page's figure. It also explains the difference between the home
page's figure and the recount under our own rule:

| Field of `island_transit` | Meaning |
|---|---|
| `observed`, `on_time` | The home page's counts |
| `headline_on_time_share` | The home page's on-time share |
| `last_stop_early_arrivals` | Arrivals at a trip's last stop more than a minute early, summed over the days |
| `recount_on_time` | `on_time` less `last_stop_early_arrivals` |
| `recount_under_our_rule` | `recount_on_time` over `observed`, with every moment counted alike |

Each entry of `peers` is one agency from `reference/peers/definitions.csv`
(Skagit Transit and Intercity Transit):

| Field of a peer | Meaning |
|---|---|
| `window` | The agency's on-time window: minutes early, minutes late |
| `measured` | What the agency times, as a phrase: "departures at published timepoints", or "departures, place not stated" |
| `measured_moment`, `measured_where` | The two parts of `measured`, as `reference/peers/definitions.csv` gives them (since `compare/0.3.1`) |
| `cancellations` | How it treats canceled trips |
| `published_share`, `published_period` | Its own published on-time share, and the period it covers |
| `sources`, `confidence` | Where its figure comes from, and the confidence recorded for it |
| `note` | What the agency's figure covers |
| `island_under_their_rule` | Our departures, recounted under the agency's window |
| `converted_to_our_window` | The agency's figure under our window: `low`, `high`, and how many of the `assumed_scales` could reproduce its figure |
| `our_method_on_their_feed` | The agency's buses, timed with our method from samples of its live feed (below) |
| `island_same_hours` | Our departures over the pooled samples' weekdays and hours (below) |
| `classes` | The ways in which the agency could be compared: `R` when `island_under_their_rule` exists, `B` when `converted_to_our_window` has a range, `A` when `our_method_on_their_feed` has a share |

`our_method_on_their_feed` pools the agency's samples from
`pool_first_date` to `pool_last_date` (the 56 days up to its latest
sample). It has:

- `samples_pooled`, their `service_dates`, and the `hours` that they
  covered (on the agency's clock, by weekday);
- `trips_measured`, `moments_measured`, `moments_on_time` and
  `on_time_share`;
- `on_time_interval_95`, from resampling the trips of every pooled sample
  together. It is empty when a pooled sample predates
  `compare-sample/0.3.0` and has no trips;
- `trips_reported`, `trips_in_schedule`, and their ratio
  `share_in_schedule`;
- `samples`: each pooled sample, with its `service_date`, `local_weekday`,
  `local_hours`, start and end, counts, share and interval, and the share
  `by_stop_radius_m`;
- `samples_skipped`: the samples excluded, with the `reason`. A sample is
  excluded when it falls on or next to a US federal holiday
  (`reference/peers/no-service-days.csv`), or when it measured no
  departure.

`island_same_hours` recounts our departures under our rule, over the pool's
weekdays and hours: the `service_dates` used, `departures` and
`recount_under_our_rule`.

Each sample is also kept whole, as `compare/<agency_id>/<date>.json`, where
the date is when the sample started, in UTC. A sample names the
`agency_timezone` that its schedule times were read in. It counts the trip
ids that the buses reported (`trips_reported`), and how many of those the
schedule holds (`trips_in_schedule`). It also has `moments_on_time`,
`local_weekday`, `local_hours` and `by_trip` (`[moments, on time]` for each
trip measured). A schedule download with no trips, or with no valid time
zone, ends the job before sampling, so no file is written. The samples of
BC Transit (Victoria) and Halifax Transit taken on November 27, 2026 stay
in the data branch, but the comparisons no longer read them.

Schema history:

- `compare/0.1.0` (November 27, 2026): the file.
- `compare/0.3.0`: the recount fields of `island_transit`, the two
  Washington peers, and pooled samples. Before, the recount was counted
  from the whole-second deviations, which put 15 more departures inside the
  window over November 19 to 25, 2026. Before, `our_method_on_their_feed`
  was the agency's latest sample alone.
- `compare-sample/0.2.0`: `agency_timezone`, `trips_reported` and
  `trips_in_schedule` in each sample.
- `compare-sample/0.3.0`: `moments_on_time`, `local_weekday`,
  `local_hours` and `by_trip` in each sample.

## `validation/`

`pipeline/feed_validation.py` writes these files (`docs/methods.md`,
section 2, "What the official validators say"), since `feedcheck/0.1.0`
(November 27, 2026). Both kinds carry `checked_at`.

`validation/static/<version>.json` holds what MobilityData's GTFS Schedule
validator found in one Passio schedule version:

- the `validation_version` (our code), the `validator` and
  `validator_version`, and the `schedule_version` checked;
- the `date_for_validation` (the version's first day) and the `file`
  checked;
- the totals `errors`, `warnings` and `infos`;
- `notices`: one entry per rule, with its `code`, `severity` and `count`.

`validation/realtime/<date>.json` holds what MobilityData's GTFS Realtime
validator found in one hour of that day (`service_date`, `hour`, from and
to), with `validation_version` and `validator`, checked
against `schedule_version`. For each feed in `feeds`, it gives the number
of `responses` read, and `rules`: one entry per rule, with its `code`,
`severity`, `title`, `occurrences`, and the number of `responses` that it
fired in.

## `reports/`

`pipeline/monthly.py` writes a report for each month once its last day
has been archived and processed. If that takes longer, it writes the report
seven days after the month ended. It rebuilds a report whenever one of its inputs
changes: a figure, a file or a code version behind it. A day that is rebuilt
to the same result does not count. The times and commit ids stamped on the
inputs (`computed_at`, `built_at`, `archived_at`, `code_sha`) are excluded
from `inputs_digest` (since `monthly/0.2.0`).

`reports/YYYY-MM.json` has these parts:

| Field | Meaning |
|---|---|
| `period` | The days archived; the days missing since collection began (`days_missing`); and the partial days, on which some scheduled trips ended before collection started (`partial_days`) |
| `collection` | For each feed: the fetch slots expected and successful, the pooled uptime, the failure rate and the daily range |
| `coverage` | The pooled trip coverage and its daily range |
| `ontime` | The counts summed over the month, and the shares of timed events, overall and by route, with the daily ranges of the on-time share and of the median deviation |
| `daily_headline` | The minimum, median and maximum over the month of every numeric column in `quality/daily.csv` |
| `releases` | The files and bytes in each release, and the name, size and SHA-256 of its checksum file |
| `versions` | The collector, tables, stop-event, quality and on-time versions used |
| `inputs_digest` | A fingerprint of everything that the report read |

In a report's `ontime.by_route`, a route without a number has an empty
`short_name`, as in the on-time files.

`reports/YYYY-MM.md` says the same in plain text, and also serves as the
notes on that month's Releases. `reports/index.json` has one row per month
with the headline figures: `month`, `days_archived`, `days_missing_count`
(how many days are in the report's `days_missing` list), `vehicle_uptime`,
`trip_coverage`, `timepoint_observed_share`, `on_time_share_of_observed`,
`bytes` and `computed_at`.

Each Release also gets a `SHA256SUMS-<release>.txt` file. It lists
`<sha256>  <file name>` for every file that the manifests record in that
release, in the format that `sha256sum -c` can check.

## TIDES files

Since `monthly/0.4.0`, each closed month is also published in the
[TIDES](https://tides-transit.org) format (version 1.0), a standard for
what transit vehicles did. Three gzipped CSV files go to the month's
`parsed-YYYY-MM` Release, named for the month's last day:

| File | One row is | Made from |
|---|---|---|
| `tides-stop-visits-YYYY-MM-DD.csv.gz` | One scheduled stop of one scheduled trip | Stop events |
| `tides-trips-performed-YYYY-MM-DD.csv.gz` | One scheduled trip that a bus was followed on | Trip tracks and stop events |
| `tides-vehicle-locations-YYYY-MM-DD.csv.gz` | One bus report | Parsed vehicles |

Each file has every column of its TIDES table, in the TIDES order. Columns
the feed cannot fill are empty. The schemas are kept in
`reference/tides/v1.0/`, and `datapackage.json` lists each table with its
TIDES schema.

Every arrival and departure time is **inferred from bus positions** by our
pipeline (Methods, section 3). None is an Island Transit record.

How our fields map to TIDES:

- `trip_id_performed` and `trip_id_scheduled` are the scheduled trip id.
  A bus followed across trip ids (Methods) still counts as one trip.
- `vehicle_id` is our bus key (`vehicle_key`).
- `trip_stop_sequence` counts the trip's scheduled stops from 1;
  `scheduled_stop_sequence` is the schedule file's `stop_sequence`.
- `timepoint` is true at the timepoints printed in Island Transit's
  timetables.
- `schedule_relationship` in `stop_visits`:
  - `Scheduled`: timed. The departure has a time (the arrival, at a trip's
    last stop).
  - `Missing`: untimed. The stop event's status says why.
  - `Skipped`: excluded and reported separately. The trip was marked
    canceled by the feed, or the stop is an on-request stop that the bus did
    not come near.
- In `trips_performed`, `actual_trip_start` is the departure from the first
  stop, and `actual_trip_end` is the arrival at the last stop.
- In `vehicle_locations`, `location_ping_id` is the bus key and the
  report's own time (`v1@2026-11-24T18:00:00Z`). A report seen in several
  fetches is one row. `trip_id_scheduled` and `scheduled_stop_sequence` are
  as the feed sent them.

Stops scheduled before collection began (November 19, 2026, 21:24:40 UTC)
and days without service have no rows, as in the on-time counts. So, for
each day, the timepoint rows that are not `Skipped` match `scheduled` in
`ontime/days/<date>.json`, and the `Scheduled` ones match `observed`.

`manifest/tides.json` lists the files of each month, keyed by the month's
last day, with their size, SHA-256 and row count.

## `manifest/raw.json`

| Field | Meaning |
|---|---|
| `days.<date>.fetch_rows` | Fetch attempts that day |
| `days.<date>.raw_rows` | Attempts that have a stored body |
| `days.<date>.ok_rows` | Attempts with HTTP 200 and no error |
| `days.<date>.digest` | MD5 of `fetch_id:sha256` for every row with a body, comma-joined in `fetch_id` order. The collector computes the same value before it deletes its copy |
| `days.<date>.files` | Name, size and SHA-256 of each file |
| `days.<date>.static` | The static GTFS downloads of that day, with the results of the zip integrity check |
| `days.<date>.release_tag` | The release that holds the files |
| `days.<date>.code_sha` | Commit of the code that built the files |
| `days.<date>.standby` | What the standby collector held that day (below). Since November 28, 2026 |
| `days.<date>.agency_alerts` | Island Transit's own rider alerts that day (below). Since December 3, 2026 |

The `standby` block:

- `status`: `ok` (every standby row was read and archived), `empty` (the
  standby stored nothing that day) or `unavailable` (it could not be read
  for 14 days).
- `source`: `standby`.
- `project`: the standby's Supabase project.
- `fetch_rows`, `raw_rows` and `digest`: the standby's own count and digest
  of every row (MD5 of `fetch_id:sha256`, with `-` for no hash).
- `used_rows`: the responses kept in the standby file.
- `minutes_used`: per feed, the minutes that they fill.
- `files`: the standby files, which are also listed in `files`.

The main collector's counts and digest above never include the standby.

The `agency_alerts` block:

- `status`: `ok` (every row was read, checked and archived), `empty` (no
  fetch was logged that day) or `unavailable` (it could not be read for 14
  days).
- `source`: `simplifytransit`.
- `fetch_rows` and `digest`: the database's own count and digest of every
  row of the day (MD5 of `alert_fetch_id:sha256`, with `-` for no hash,
  comma-joined in id order; `agency_alert_day_digest`).
- `bodies`: rows whose bytes the database kept; `carried`: bodies read from
  earlier days so the file stands alone; `good_rows`: fetches with HTTP 200
  and no error.
- `first_fetch_id`, `last_fetch_id`: the day's first and last
  `alert_fetch_id`.
- `partial`: on December 3, 2026 only, when collection began.
- `files`: the alerts file, which is also listed in `files`.

The main collector's counts and digest above never include these rows.

## `manifest/events.json`

| Field | Meaning |
|---|---|
| `version`, `repo` | Format version of the manifest, and the repository that it belongs to, as in `manifest/raw.json` (`repo` was added on November 22, 2026) |
| `days.<date>.events_version`, `ontime_version`, `validate_version` | Versions of the code behind the stop events, the on-time summary and the automatic checks. A day is rebuilt when any of them changes |
| `days.<date>.service_expected` | False on a holiday with no service |
| `days.<date>.passio_version`, `timepoints` | The schedule version and timepoints folder used |
| `days.<date>.vehicles_sha256` | SHA-256 of the vehicles table that the events were built from. A day is rebuilt when that table is |
| `days.<date>.rows` | Rows in `stop-events` and `trip-tracks` |
| `days.<date>.files`, `release_tag`, `code_sha` | As in `manifest/raw.json` |

## `manifest/parsed.json`

| Field | Meaning |
|---|---|
| `days.<date>.tables_version` | Version of the table code. A day is rebuilt when this changes |
| `days.<date>.rows` | Rows in each table |
| `days.<date>.fetches` | Per feed, all of the main collector: fetches attempted, parsed, failed (no usable response), and bodies that could not be decoded. `standby_used` counts the standby responses read in (since `tables/0.2.0`) |
| `days.<date>.duplicate_keys` | Items that appeared twice in one message (both are kept) |
| `days.<date>.raw_sha256` | SHA-256 of the raw file that the tables were built from |
| `days.<date>.standby_sha256` | SHA-256 of the standby file read beside it, or empty when there was none. A day is rebuilt when this changes |
| `days.<date>.files`, `release_tag`, `code_sha` | As in `manifest/raw.json` |

## `manifest/agency-alerts.json`

| Field | Meaning |
|---|---|
| `days.<date>.agency_alerts_version` | Version of the code. A day is rebuilt when this changes |
| `days.<date>.rows`, `fetches` | Rows in the parsed table, and the fetch counts of `alerts/agency/<date>.json` |
| `days.<date>.raw_sha256` | SHA-256 of the alerts file that the table was built from. A day is rebuilt when this changes |
| `days.<date>.crosswalk` | The crosswalk folder whose routes gave `passio_route_ids`. A day is rebuilt when this changes |
| `days.<date>.files`, `release_tag`, `code_sha` | As in `manifest/raw.json` |

## `manifest/static.json`

`pipeline/gtfs/versions.py` builds this file from the schedule downloads in
the raw archive.

We identify a version of the schedule by the SHA-256 fingerprints of every
file in the zip except `feed_info.txt`. We exclude that file because its dates change on their own. In Passio's
file they roll forward each day. In Trillium's they record when the file
was generated. A version's id is
`<source>-<first 12 hex digits>`. A download counts as complete when the
zip is intact and has every required GTFS file. Only complete downloads
define versions.

| Field | Meaning |
|---|---|
| `versions.<id>.source` | `passio` or `trillium` |
| `versions.<id>.files` | SHA-256 of each file (except `feed_info.txt`) |
| `versions.<id>.feed_info` | `feed_info.txt` of the first download of this version |
| `versions.<id>.first_seen`, `last_seen`, `first_day` | When this version was downloaded |
| `versions.<id>.example` | A release file that holds this version |
| `versions.<id>.downloads` | Ids of the complete downloads with this content |
| `downloads.<id>` | Each download: day, time, release file, `complete`, `problems`, `missing` files, and `version` (empty if incomplete) |
| `days.<date>.<source>.version` | The version pinned to that service day. Once set, it does not change, except by an override recorded in `override`. It is empty while a day whose downloads disagree waits for its parsed tables |
| `days.<date>.<source>.basis` | The rule that chose it (listed below the table) |
| `days.<date>.<source>.changed_during_day` | True when downloads on that day disagree |
| `days.<date>.<source>.candidates` | Only when complete downloads on that day disagreed: one entry per version, in download order. Each gives the trips that the version schedules for the day (`scheduled_trips`), how many of them the live feed reported (`scheduled_trips_seen`), how many trip ids the live feed reported (`live_trip_ids`), and how many of those the version contains (`live_trip_ids_in_version`) |
| `days.<date>.<source>.chosen_by` | Which of those figures decided: `scheduled trips seen in the live feed`, `live trip ids known to the version`, or `tie: first complete download that day` |
| `days.<date>.<source>.override` | Only when a row of `reference/static-pin-overrides.csv` replaced the pin: `reason`, `reviewed_on`, and the version and basis that it replaced |
| `days.<date>.<source>.pin_version` | Version of the pinning rules, written on pins made by the live-feed rule or by an override (`pin/0.2.0`) |
| `days.<date>.crosswalk` | Folder under `crosswalk/` for that day's pair of versions |
| `days.<date>.timepoints` | Folder under `timepoints/` for that day's Passio version and printed timetable |

The rules of `basis`:

- `complete download that day`: the first one.
- `incomplete download that day, matched to a complete version`: every
  file that it had was identical to that version's.
- `carried forward from <date>`: the latest earlier complete download.
- `no complete version yet`.
- `complete downloads that day disagreed; chosen by match to the live
  feed`.
- `override: <reason>`.

## `crosswalk/<passio version>__<trillium version>/`

`pipeline/gtfs/crosswalk.py` builds one of these folders for each pair of
pinned versions. The real-time feed uses Passio's ids, so the crosswalk is
how you get from Passio to Trillium. We keep Trillium's timepoint flags for
comparison only. The true timepoints are in `timepoints/`.

| File | One row per | Contents |
|---|---|---|
| `stops.csv` | Passio stop | The matched Trillium stop, how it was matched (`method`), the distance, and the nearest Trillium stop, matched or not |
| `routes.csv` | Passio route | The matched Trillium route, by short name. Passio's three NAS Whidbey routes have no short name, and map to Trillium's single NAS route |
| `timepoint_stops.csv` | Passio route and stop | Whether Trillium marks the matched stop as a timepoint, and the counts behind that decision |
| `schedule_agreement.csv` | Passio stop time at a Trillium timepoint | How far the Passio time is from the nearest Trillium timepoint time |
| `summary.json` | | Counts of the above |

| `stops.csv` column | Meaning |
|---|---|
| `passio_stop_id` | The Passio stop's id |
| `passio_stop_code` | The Passio stop's code |
| `passio_stop_name` | The Passio stop's name |
| `trillium_stop_id` | The matched Trillium stop's id. Empty when there is no match |
| `trillium_stop_code` | The matched Trillium stop's code. Empty when there is no match |
| `trillium_stop_name` | The matched Trillium stop's name. Empty when there is no match |
| `method` | `stop_code` (the same code, within 150 meters, about 490 feet), `distance` (the nearest Trillium stop, within 60 meters, about 200 feet), or empty for no match |
| `distance_m` | Meters from the Passio stop to the matched stop, or to the nearest one when there is no match |
| `nearest_trillium_stop_id` | The nearest Trillium stop's id, matched or not |
| `nearest_trillium_stop_name` | The nearest Trillium stop's name, matched or not |
| `nearest_distance_m` | Meters to the nearest Trillium stop |

| `routes.csv` column | Meaning |
|---|---|
| `passio_route_id` | The Passio route's id |
| `passio_route_short_name` | The Passio route's short name (its number) |
| `passio_route_long_name` | The Passio route's long name |
| `trillium_route_id` | The matched Trillium route's id |
| `trillium_route_long_name` | The matched Trillium route's long name |
| `method` | `route_short_name` when the two share a route number, or `no short name in either feed` for the NAS Whidbey routes |

| `timepoint_stops.csv` column | Meaning |
|---|---|
| `passio_route_id` | The Passio route |
| `passio_stop_id` | The Passio stop |
| `trillium_route_id` | The matched Trillium route |
| `trillium_stop_id` | The matched Trillium stop. Empty when it has no match |
| `passio_stop_times` | Passio stop times at this stop on this route |
| `trillium_stop_times` | Trillium stop times at the matched stop on the matched route |
| `trillium_timepoint_stop_times` | How many of those Trillium marks as timepoints |
| `trillium_timepoint` | `true` when Trillium marks at least one of them as a timepoint (`true` or `false` since `crosswalk/0.2.0`) |

| `schedule_agreement.csv` column | Meaning |
|---|---|
| `passio_trip_id` | The Passio trip of the stop time |
| `passio_route_id` | The Passio route of the stop time |
| `passio_stop_id` | The Passio stop of the stop time |
| `stop_sequence` | The stop's position in the trip |
| `passio_time` | The scheduled time as written in the schedule file: a local Pacific clock time (`HH:MM:SS`), not a UTC timestamp |
| `nearest_trillium_minus_passio_s` | Seconds from the Passio time to the nearest Trillium timepoint time at that stop and route, on a day of the week that both serve. Empty if Trillium has none |

## Replay records and stop-row marks (site views)

To find a record, use the service date, trip ID and stop sequence. The
sequence tells you which visit to use if a bus stops at the same place twice
on one trip.

The site builds these files from the release files with
`scripts/site_views.py` (`views/0.3.0`). You’ll find them under
`data/views/` on the website. The JSON Schemas are in `schemas/views/` in
the repository.

### Which days are available?

The build starts with the 14 most recent dates that have a stop-event file.
It keeps a date only if it also has a vehicle file. If a file is missing,
Replay may have fewer than 14 days.

`replay/index.json` lists the available dates in `days`. For each date,
`records.days.<date>` gives the SHA-256 fingerprint and size in bytes of
each file.

| Key | What it tells you |
|---|---|
| `replay` | Fingerprint and size of `replay/<date>.json`, the bus positions for the day |
| `records` | Filename (`<date>.records.json`), fingerprint and size of the day’s stop records in `replay/` |
| `counted`, `timed`, `untimed`, `excluded` | How many timepoints the day’s figures include, how many of those have a time, how many lack one and how many were left out |

### How to read a trip

In `replay/<date>.records.json` (format `replay-records/1`), look up the
trip ID in `by_trip`. Each row represents one scheduled timepoint included
in that day’s figures, even if we couldn’t tell when the bus was there. The
day’s `counted` and `timed` totals match `scheduled` and `observed` in the
on-time data. The file lists canceled trips and unrequested stops separately
in `excluded.rows`, with the reason for each exclusion.

| Column, in order | Meaning |
|---|---|
| `stop_sequence` | Position of this visit in the trip |
| `stop_id` | Stop ID for that service date |
| `route` | Index into `routes` for that day |
| `scheduled_s` | Scheduled time in seconds from Pacific midnight at the start of the service date |
| `timed_s` | Estimated departure time, or arrival time at the last stop, on the same clock. A value of `null` means we couldn’t determine the time. |
| `result` | Index into `results` for `on_time`, `early`, `late` or the reason we have no time |
| `measure` | `d` for departure or `a` for arrival at the last stop |
| `minutes_late` | Difference from the schedule in minutes, as shown in Stops and Explore. Negative values mean early. |
| `source` | Index into `report_sources`, or `-1` if unavailable |
| `bus` | Index into `buses`, or `-1` if no single bus could be identified or the stop was untimed |
| `mark` | Short fingerprint of this record |

The clock counts real elapsed seconds. To display a time, start at Pacific
midnight on the service date, add the seconds to that instant, then convert
back to Pacific time. On a day when the clocks change, 7,200 seconds after
midnight can be 1 a.m. or 3 a.m.

Use the published `result` for the on-time classification. The calculation
uses the original timing data, which can be more precise than the times and
minutes shown here. An early arrival at the last stop counts as on time.

For a timed stop without a unique bus label, `bus_problems` gives `missing`
or `ambiguous` under `<trip_id>~<stop_sequence>`. Look up the stop ID in
`stops` for its name. If `geometry` is `dated`, the coordinates come from
that day’s timetable map. If it is `null`, the file provides no coordinates.

### How the files fit together

`pair.replay_sha256` and `pair.replay_bytes` identify the bus position file
used to build the records. The build checks both files against the index. It
also checks for duplicate trip and stop sequences, incorrect marks and
differences between stop rows and trip records.

In `stops/<stop id>.json`, the first eight values of each row are
`service_date`, `route_id`, `trip_id`, `scheduled`, `minutes_late`,
`result`, `report_source` and `stop_sequence`. A row has a ninth value,
`mark`, only if its date appears in both Stops and Replay. Those dates are
listed in `stops/index.json` under `mark.days`.

A mark helps detect a change to a record. Different records can have the
same mark, so use the date, trip ID and stop sequence to identify the
record. To reproduce a version `s1` mark, put the values in the order listed
in `mark.sha256_of`. Use the actual values for indexed fields and express
minutes late in hundredths of a minute. Encode the array as compact UTF-8
JSON with no extra spaces or trailing newline. Take the first eight
hexadecimal digits of its SHA-256 fingerprint.

## The collector's live tables

Anyone can read part of the collector's live tables with the public key in
`.env.example`:

- `fetch_log`, for 7 days; every older row is in the day's Release file
  (`fetch-log-<date>.csv`);
- the `status_now` view;
- the `prune_log` table, which records each run of the job that clears
  archived days (`kind` says which rows: `raw`, `fetch_log` or
  `agency_alerts`);
- the function `collector_health()`.

The response bodies are not public there. `raw_export` and `static_export`
keep 3 days, and `agency_alert_fetch` (every fetch of Island Transit's own
rider alerts) keeps 7 days. Only the nightly job reads them, with its own
key, together with `day_digest(date)` and `agency_alert_day_digest(date)`,
the counts and digests that the archive checks. Every body is in the
Releases once its day is archived (`raw-<date>.parquet`, the schedule zips
and `raw-agency-alerts-<date>.parquet`). This keeps one reader from using up
the collector's free monthly transfer. The full list is in
`docs/collector-setup.md`.
