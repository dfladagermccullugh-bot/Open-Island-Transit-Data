# Methods

## How we time a bus

Our estimates come from public GPS reports and the printed timetable.

1. **Collect.** Every 20 seconds, the collector asks for bus positions and
   predictions. A second collector fills the minutes that the first one
   missed. [More on collection](#collection)
2. **Estimate.** We follow each bus along its route to estimate when it left
   each timetable stop. At a trip's last stop, we use the arrival.
   [More on arrival and departure times](#arrival-and-departure-times)
3. **Classify.** A departure is on time from 1 minute early to 5 minutes
   late. At a trip's last stop, an early arrival counts as on time.
   [More on on-time performance](#on-time-performance)

## About these methods

This page covers how we collect the feed, time each bus at each stop, and
measure the quality of the data. We wrote these definitions down before
writing the code that computes them. Our [decisions log](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/blob/main/docs/decisions.md)
records every change since, with the figures before and after. This page
describes how everything works today. Every published day is rebuilt with
the current rules.

Two companies publish Island Transit's data. Passio hosts the live feed and
the current schedule. Trillium publishes an older copy of the schedule,
which is out of date but still lists holiday cancellations. Both use GTFS,
the standard file format that transit agencies use to share their
timetables. The live feed uses its real-time version, GTFS-Realtime.
MobilityData, the nonprofit that looks after both standards, publishes
their rules (GTFS Schedule Reference; GTFS Realtime Reference).

We store all times in UTC. A service day is a calendar date in Pacific time
(`America/Los_Angeles`). This works neatly because Island Transit runs no
trips across midnight. "Scheduled" means the Passio schedule version in
effect that day.

Choosing that version takes some care:

- Passio's download sometimes arrives incomplete, without its service
  calendar. Then we use the complete Passio download that has exactly the
  same files.
- On a day when the schedule changes, the night's download can still be the
  old schedule while the buses already run on the new one. When two complete
  downloads on the same day differ, we count how many of each version's
  scheduled trips the live feed reported that day. We use the version with
  more.
- Once a day is matched to a schedule version, it keeps that version. A
  published figure is never recomputed against a different schedule. The one
  exception is a correction made by hand, written down with its reason in
  `reference/static-pin-overrides.csv` and recorded beside the day.

## 1. Collection

The collector asks for vehicle positions and trip updates every 20 seconds,
and for service alerts every 5 minutes. It runs around the clock, even in
the hours when no buses run.

The collector saves each response exactly as it arrived, before anything
reads it, along with a SHA-256 hash. A hash is a long fingerprint of the
file's contents. It lets anyone confirm later that the stored copy has not
changed by a single byte.

The collector logs every attempt, including the ones that fail. Each log
entry records when the request was scheduled, when it went out, when the
answer came back, the HTTP status, the size of the response and any error.
The collector does not retry within a 20-second tick. If more than three
ticks in a row fail, it backs off: it waits 40 seconds, then 80 seconds, and
so on up to 10 minutes. It logs each skipped tick as skipped. If the
database refuses to store a tick's responses, the collector tries the write
once more before giving up on that tick.

### The standby collector

A second collector, the standby, asks the same two feeds for vehicle
positions and trip updates once a minute. It runs the same code as the main
collector, in a separate free Supabase project in another part of the
country (Ohio instead of California). So a fault that stops the main
collector should not stop the standby too. Its first request went out at
12:26 PM Pacific time on November 28, 2026; earlier days have no standby.

Each night, after the day is archived, the pipeline compares the two. For
every clock minute of the day, it asks whether the main collector stored at
least one good answer from each feed. A good answer came back with HTTP
status 200 and no error. When the main collector has no good answer for a
minute and the standby does, we keep the standby's answer for that minute
and feed, and only then. These answers go into the archive beside the main
collector's own files, labeled as standby answers. The day's tables read
them in their place in time.

The main collector's own counts, including its uptime, never include the
standby. On a day when the main collector missed nothing, the standby adds
nothing. Each day's quality file counts the minutes that the standby filled.

The standby only fills gaps, and it asks once a minute instead of three
times. So a stretch filled by the standby has fewer position reports than
usual. A bus seen only at the start of such a minute can look as if it
waited longer than it did. If the main collector cannot be read at all when
a day is archived, the archive waits. The standby keeps its own copy until
the archive has everything.

(Code: `supabase/functions/collect/` and `supabase/migrations/`; the standby
in `supabase/standby/` and `supabase/functions/standby-prune/`; the nightly
comparison in `pipeline/archive/standby.py`; setup in
`docs/collector-setup.md`.)

### Island Transit's own rider alerts

Passio's alerts feed has been empty on every fetch since collection began.
Island Transit posts its rider alerts (detours, cancellations, holiday
service) through a second feed, run by Simplify Transit. Since December 3,
2026, the collector asks that feed for data every 5 minutes.

Each night the pipeline archives the day's alert fetches in one file that
needs no other day. It checks the day's row count and a digest of every row
against the database first. A second step parses the alerts into their own
table. It adds the Passio route ids that match the Trillium route ids that
the alerts use. The Data quality page lists the alerts seen each day.

This is measurement only. No on-time or data quality figure reads these
alerts yet. Canceled trips still come only from Passio's feed. Whether
Island Transit's alerts should mark trips as canceled is a separate decision,
to be made with numbers.

(Code: `pipeline/archive/agency_alerts.py`, `pipeline/agency_alerts.py`;
the collector's table in `supabase/migrations/0012_agency_alerts.sql` and
its digest in `0013_agency_alerts_archive.sql`.)

## 2. Feed-quality metrics

We compute these measures for each service day, and also by route and by
hour where that makes sense. Survey researchers sort the ways that a source
of data can go wrong into four kinds of error: coverage, nonresponse,
measurement and processing (Groves and others, 2009; Biemer, 2010). They
also keep paradata, which are records of how the data were collected, such
as when each attempt was made and whether it worked. We use the same four
kinds of error below, and paradata as a fifth group. Each has a plain name
beside the researchers' term.

### Trips that show up (coverage)

| Metric | Definition |
|---|---|
| Trip coverage | Scheduled trips with at least one vehicle position carrying that `trip_id` within 30 minutes of the trip's scheduled time, divided by scheduled trips |
| Canceled trips | Scheduled trips that the feed itself says did not run: the trip carries a `CANCELED` or `DELETED` flag in a trip update or a vehicle position, or a service alert with the effect `NO_SERVICE` names the trip while it is scheduled. Reported beside trip coverage. A second coverage figure removes the canceled trips that no bus reported from the scheduled trips |
| Stop-level coverage | Scheduled timepoint events with an inferred stop event, divided by scheduled timepoint events. Also reported separately for a trip's first stop, its middle stops and its last stop |
| Never-reporting units | Routes with scheduled service and no observations; vehicles seen in the previous 30 days but not today |
| Over-coverage | Positions whose `trip_id` is not in the schedule or not scheduled that day, or that have no `trip_id`, divided by positions |
| Positions between trips | Positions that no trip used, divided by positions. A trip uses the positions from the first to the last one followed along its shape or used near its first and last stops. A position between trips is deadhead (driving or waiting with no trip) when the bus ran a trip before and after it that day, when it came within an hour before the bus's first trip or after its last, or when it was sent from the stretch between Greenbank and Coupeville where the depot is. All others are unassigned. Measured November 19 to 25, 2026: 4% to 12% of positions each day came between trips, and no more than 0.5% were unassigned |

A trip ID on its own does not prove that a trip was tracked. The same IDs
run every day, and a bus waiting at a terminal often shows its next trip's
ID long before that trip starts. So a trip counts as seen only when a
position carries its ID between 30 minutes before its first scheduled
departure and 30 minutes after its last scheduled arrival.

Passio's calendar has no holiday exceptions, so a holiday looks like a
normal service day in the "scheduled" counts. Island Transit's website says
that it runs no service on New Year's Day, Memorial Day, Independence Day,
Labor Day, Thanksgiving Day and Christmas Day. We keep those dates in
`reference/no-service-days.csv`, each with the page it came from. A listed
day is archived and measured like any other, and its files carry
`service_expected: false`. Figures that pool several days exclude it, so a
holiday does not read as a day of lost buses. Those figures are the 28-day
route tables, the randomness-of-gaps rates and model, and the monthly
reports. Each day's figures also sit next to the list of trips that
Trillium removes for holidays that day
(`schedule.trillium_removes_service_today`). On the first day of
collection, we counted only the trips that had not already ended when
collection began.

Stop-level coverage uses the same moment as the on-time figures: the
departure, or the arrival at a trip's last stop. The count of vehicles
missing, compared with the previous 30 days, uses only days that have a
quality file. So it is empty on the first day.

### Missing data (nonresponse)

| Metric | Definition |
|---|---|
| Fetch nonresponse | Fetches with an error, timeout, non-200 status or undecodable body, divided by fetches attempted |
| Empty-in-service rate | Successful fetches with zero vehicles while at least one trip is scheduled, divided by successful fetches while at least one trip is scheduled |
| Stale feed | Successful fetches that list vehicles but whose newest vehicle timestamp is more than 120 s old, while service is scheduled, divided by the same successful fetches |
| Trip gaps | For each observed trip: the longest interval with no new position, and the share of the trip spent in gaps over 90 s |
| Item nonresponse | Share of positions missing each field |
| Randomness of gaps | Checks whether missed trips happen at random or cluster around certain routes, times of day or busy hours. Rates: the share of scheduled trips with no position report within 30 minutes of their schedule, by hour, route, day type and number of trips in service, over all days. Model: a logistic regression of "trip not observed" on hour band (before 7, 7 to 9, 9 to 15 as the reference, 15 to 18, and 18 on), route (routes with under 30 trips pooled), day type and the number of scheduled trips in service at the trip's start. Firth's penalized likelihood (Firth, 1993) keeps estimates finite when a route has no unobserved trips. The likelihood-ratio test of all predictors together tests whether gaps are missing completely at random, meaning unrelated to anything about the trip (Little and Rubin, 2019). Fitted from 14 days and 30 unobserved trips; held back until it allows for trips lost together |

We publish the randomness-of-gaps rates from the first day. The model
needs 14 days and 30 trips that never showed up, and we hold it back even
then. It treats every trip as separate. But trips lost on the same day or by the
same bus tend to go missing together, as when one bus's tracker fails for a
whole shift. That makes its p-values more confident than they should
be. The model stays held back until it allows for this, and we say so
wherever it is shown. The rates do not have this problem.

An empty fetch is counted as empty and not also as stale, because it has
no vehicle timestamp to be old. Trip gaps use the positions of one vehicle,
the one with the most reports for the trip, inside the trip's 30-minute
window. When two buses carry the same trip ID, mixing their reports would
hide the gaps in each.

### Where the feed goes quiet

Some departures are untimed because the feed went quiet near the stop
(`gap`: the two reports on either side of the stop are more than 120 seconds
apart). Others are untimed because the bus stopped reporting before it got
there (`not_reached`). For each of these departures at a true timepoint, we
look at the bus's own reports and at our requests to find out why. The stop
events name the two tracked reports on either side of the stop, so we know
exactly where the silence began.

First we ask whether the bus was really silent. If the bus sent positions
in that stretch but tracking set them aside, the bus was heard, and the
trouble lies with the route. The bus drove that part off the route shape,
the wrong way along it, or in another order than the shape. We call this
"kept reporting." Otherwise the bus went quiet, and we ask four questions in
turn:

1. Did our own requests fail for more than 120 seconds while it was quiet?
2. Did every other bus that had just reported also fall silent? That would
   point to the feed, not the bus.
3. Did the bus never report again that day?
4. Was it standing still (slower than 1 meter per second, about 2 mph)
   within 300 meters (about 1,000 feet) of the trip's first or last stop?
   Then it went quiet while it waited at the end of its route (a layover).

Any other quiet spell counts as quiet along the route.

For each quiet spell we also keep:

- the place, named by the nearest stop (the bus was not necessarily at that
  stop);
- the hour;
- how far the bus had moved when it came back;
- how old its last position was when our first request saw it, and when the
  feed listed it for the last time before dropping the bus.

Over every day, the places are ranked by the departures that they cost. A
place where at least half the spells are layovers is marked as a layover
place. At some places, buses drove on while quiet and came back 500 meters (about
1,600 feet) or more away. A place where at least half the spells are like
that is marked as a possible dead spot for the trackers' cell signal. It
needs 3 or more buses on 3 or more days.

**Measured over the 8 service days from November 19 to 27, 2026.** 903
timepoint departures were untimed for these two reasons:

- 468: the bus kept reporting, mostly on Camano routes 2C and 1C and on
  route 9;
- 314: the bus went quiet at a layover. 262 of these were at Harbor Station
  in Oak Harbor, where 28 different buses went quiet on all 8 days;
- 74: the bus sent nothing more that day;
- 47: the bus went quiet along the route.

Our requests never failed during a quiet spell, and no spell had every bus
fall silent at once. No place met the rule for a dead spot. A bus's last
position was a median 8.6 seconds old when we first saw it, against 4.0
seconds for all positions. The feed kept listing it for about 109 seconds
before dropping it. Of 297,219 positions from November 19 to 27, only 1
reached us more than 2 minutes after it was sent. So the trackers do not
seem to store positions and send them later when the signal returns.

### Parts of routes buses leave out

Some departures are untimed because tracking found that the bus skipped
the stretch of route where the stop lies (`skipped`). From the bus locations
alone, we also measure which roads the buses really drive, and compare them
with the route shapes in the schedule file. This measurement changes no
published time. The timing rules in section 3 use a similar 100-meter test
of their own (step 5).

For each route and stop, we count the trips tracked past the stop and the
trips that skipped it, and keep which trips and days those were. We also ask
a plainer question of every trip: did the bus come within 100 meters (about
330 feet) of the stop's place on the route shape? We look at each location,
and at the straight line between two locations in a row sent at most 120
seconds apart. When tracking says that a stop was skipped but the bus came
that close, the stop lies at the edge of a skipped stretch. The bus most
likely passed it. When a stop got a time but the bus never came that close,
the time was drawn across a skipped stretch.

To compare the roads, we cut each route shape into pieces 100 meters long.
Then we look at each trip's locations, from the first to the last report
that tracking used for the trip. A piece counts as driven in two cases:

- a location lies within 50 meters (about 160 feet) of it, with the bus
  heading the shape's way or standing still;
- two locations in a row lie on the shape on either side of it, and a bus
  could drive the distance between them along the shape in that time. That
  distance must not be much longer than the straight line.

We follow the trip in time order and keep the longest run of locations that
moves forward along the shape. A location that the shape passes in the
bus's direction, but at another point of the trip, counts as driven out of
order. A location heading against the shape counts as driven the other way.
A piece that the bus was seen before and after, but did not pass, counts as
not driven. Pieces before the first and after the last piece driven, and
pieces near a silence of more than 120 seconds, count as unseen and are
excluded.

Over every day, each piece gets a class from the trips that saw it:

- driven, when 90% or more drove it in order;
- not driven, when 10% or fewer drove it at all;
- out of order, or the other way, when half or more did that;
- "varies" otherwise.

Runs of 200 meters or more of one class are listed as stretches. Each lists
the stops inside, the stops on either side, what each trip did, and whether
90% or more of the trips did the same. We also mark the pieces where the shape doubles back over the same road.
Such a piece lies within 50 meters of another part of the same shape, at
least 300 meters further along. And we
count the locations more than 100 meters from the trip's shape, in squares
250 meters wide, noting whether any route shape of the day passes there.

**Measured over the 8 service days from November 19 to 27, 2026
(Thanksgiving excluded).** 506 timepoint departures were untimed as
skipped. In 160 of them the
bus came within 100 meters of the stop. Nine stops were skipped on 90% or
more of the trips tracked past them. On route 2C, no bus drove the south loop past Tyee Store, Garrison Rd,
Eagle Ridge Dr and S Bayside Rd on any of 101 trips. That loop is about 10.8
km (6.7 miles) of the shape. The loop at Russell Rd and Sunrise Blvd (5.4
km) was skipped on 100 of them. On route 1C no bus
came within 100 meters of Cama Beach on 102 trips (3.7 km of shape never driven), and the Russell Rd loop (8.8 km) was never driven. Both Camano routes skip the last 3.9 km of their shapes, past Arrowhead Rd at Camano
Center and Chick Rd. On route 9, no bus drove the last 2 km of the shape, past Barrington Dr at
Post Office, SE Ireland St and Midway Blvd, on any of 55 trips. Route 1
skips the same streets on its way into Harbor Station. On route 60 northbound, the shape runs down Maxwelton Rd near Castle Park, back up and down again, while buses drive the road once. The buses came within 100 meters of Castle Park and of South Whidbey High
School on 174 of 177 trips. So the 88 departures at the high school that
tracking calls skipped were most likely served. Leaving Clinton, only 22 of 152
northbound route 60 trips drove the 1.2 km past Central Ave at Berg Rd and
the Humphrey Road Park & Ride. These patterns were the same on every trip,
except where noted. Buses ran the loops in the shape's order: only 0.2 km of all the shapes was
driven out of order. One stretch of 1.3 km on 1C was driven the other way on
71 of 86 trips. In 73 departures at timepoints, a stop got a time though the bus never came
within 100 meters of it. Most were at the on-request stop Troxell at Monkey
Hill Rd on route 411W (24) and on route 9 (24).

Island Transit's own service guides of September 27, 2026 explain most of
these stretches. The guides mark these stops as served on request: the 2C south loop, Cama
Beach, the Russell Rd loops, Arrowhead Rd on Camano, and Troxell Rd at
Monkey Hill Rd on 411W and route 4. A rider calls ahead, and otherwise the
bus goes straight on. Of the 346 skipped timepoint departures where the bus never
came near the stop, 312 are at stops like these. The guide prints route 9's
Barrington Dr at Post Office and SE Ireland St as regular stops. Island
Transit says route 9 serves them on every trip, but a construction detour
on Barrington Dr kept buses off them for a time. These findings were measured before the path checks of section 3 (step 5)
took effect. Those checks now exclude on-request stops that nobody asked
for, drop times that the bus never came near, and time the stops that it
passed.

Two roads closer than 50 meters cannot be told apart, and a shape can sit
a little off the road. The time window comes from tracking. So a bus that
left the shape for good before the end of its trip is unseen after it
stopped being tracked.

Code: `pipeline/quality/roads.py` (`skipped_stops`, `closest`,
`trip_bins`, `doubles_back`, `pool`, `summary`), written each day to
`quality/roads/<date>.json` by `pipeline/quality/__main__.py` and pooled
into `quality/roads.json` and `roads` in `quality/gaps.json` by
`pipeline/quality/gaps.py`.

### Wrong data (measurement error)

| Metric | Definition |
|---|---|
| Position age | Fetch time minus vehicle timestamp: median and 95th percentile |
| Impossible jumps | Consecutive positions from one vehicle implying more than 130 km/h (about 80 mph) |
| GPS glitches | Positions removed before tracking because the bus would have had to jump somewhere and back faster than 130 km/h (section 3, step 2), and impossible jumps that were kept because there was no jump back (unresolved) |
| Off-route positions | Positions more than 100 meters (about 330 feet) from the trip's shape, divided by every position compared with that shape. Those include positions borrowed from the bus's trips before and after, and from a relay bus |
| Jitter | Displacement while the bus is stationary at a terminal: 95th percentile, meters |
| Clock anomalies | Vehicle timestamps in the future or going backwards |
| Prediction error | Predicted minus inferred actual arrival at 1, 2, 5, 10, 15 and 30 minutes ahead: bias, median miss (median absolute error), mean absolute error, share within 60 s, and the number off by more than 30 minutes |

We measure position age at the first fetch that returned a given position.
Our tables can hold the same position twice, because a failed fetch in
between splits it into two rows. So we count each position once, by
vehicle and vehicle timestamp, at the first fetch that returned it.
Off-route positions are counted only while a bus is tracked along its
trip's shape, using the trip tracks (`trip-tracks`). Positions reported
before tracking began or after the bus reached the end of the line were
never compared with the shape. So they are in neither the count nor the
total.

To measure prediction error, we take each timed stop and compare it with
the prediction that the feed was publishing a given number of minutes
earlier. A prediction counts as still published until 30 seconds after the
last fetch that returned it. The feed sends no `start_date`, which can
leave a prediction on the wrong day. For example, on November 19, 2026,
about 1 to 2% of the predictions made 1 to 5 minutes ahead carried a clock
time on the next day. We count those as "dated another day," exclude them
from the error figures and report them separately.

Some predictions that fall on the right day are still off by hours. On
November 20, 2026, about 2% of the predictions made 5 minutes ahead were
off by more than 30 minutes, and a few by 15 hours. They stay in the
figures, and we count them. A handful of values that large pulls the mean
far from what a rider would usually see. That day the mean miss was 9.2
minutes and the median miss was 2.4 minutes. So we report both, and the
site shows the median.

We also keep 20 points that split each day's predictions into twenty equal
groups: the 2.5th, 7.5th and so on up to the 97.5th percentile of the miss.
The site draws them as 20 dots, so a reader can see what happened to 20
buses that the feed said were 5 minutes away. The site shows these errors
as our time minus the prediction (positive means later than predicted); the
day files keep predicted minus our time.

Jitter tells us how much a parked bus's GPS position wanders. We look for a dwell: 3 or more reports in a row from one vehicle, no more
than 120 seconds apart. Each report moves slower than 0.5 m/s (about 1 mph)
and lies within 150 meters (about 490 feet) of a trip's first or last
stop. Jitter is the
distance of each report from the median position of its dwell. Speed is
whatever the vehicle itself reports. Each report counts once, and GPS
glitches are excluded, as in the stop times.

### Data that doesn't match up (processing error)

| Metric | Definition |
|---|---|
| ID match rate | Positions whose `trip_id`, `route_id` and `stop_id` exist in the static GTFS in effect |
| Unassignable trips | Observed trips that cannot be tied to a scheduled trip on that day |
| Static feed integrity | Each day: is the zip valid, and are the required files present |
| Schedule agreement | Passio stop times at Trillium timepoints whose time matches a Trillium timepoint time at the same stop and route (exactly, within 1 minute, within 5 minutes). The two published schedules are not the same; Trillium's is out of date |
| Timepoint resolution | Printed timetable stop names tied to a Passio stop, divided by printed names. Falls if a service change renames or moves stops before the reference is updated |
| Parser rejects | Fetches whose body could not be decoded as a feed message, divided by fetches attempted |

### Collector health (paradata)

| Metric | Definition |
|---|---|
| Collector uptime | 20-second slots that hold a successful fetch, divided by slots in the day. The other slots are split into those with no logged fetch and those whose fetch failed. This is the main collector alone |
| Minutes filled by the standby | Clock minutes in which the main collector stored no good answer from a feed and the standby's answer was used instead, counted for each feed (from November 28, 2026, when the standby started) |
| Latency | Response time: median and 95th percentile |
| Trip-update refresh | Of all pairs of consecutive 20-second fetches that both listed a trip, the share in which that trip's update had changed; and the median time between the feed's own timestamps on two successive updates of a trip |
| Instrument changes | Dated log of static GTFS versions, collector versions and configuration changes |

The scheduler does not fire exactly on the 20-second mark, and its timing
drifts by a fraction of a second. If slots were cut at fixed clock times, a
tick a little early and the next a little late could land in the same slot.
The slot between them would then look empty. So the slots are centered on
the moment that the scheduler usually fires that day, and a fetch belongs
to the day that its slot falls in.

Every median and percentile in these files is computed the same way, by
straight-line interpolation between the two nearest values. So the median
of an even number of values is the average of the middle two.

### What the official validators say

Besides our own measures, we run the two checkers that MobilityData
publishes for anyone to use (MobilityData, GTFS Validator; MobilityData,
GTFS Realtime Validator):

- the schedule validator reads each new version of Passio's schedule files
  once, the first time we use that version. It lists every rule of the
  standard that the files break, from errors (a rule that must hold) to
  warnings and notes;
- the realtime validator reads one hour of the live feed each week. It reads
  every vehicle position and trip update saved from 10 to 11 AM Pacific on
  the latest weekday, in order, against the schedule used that day.

We keep only what each found: the rule, how serious it is and how often it
fired. On the schedule of November 19, 2026, the schedule validator found 22
errors, all of one kind. In each, a stop's arrival time comes before the
departure from the stop before it. Our automatic data check (tier 2) raises
any error that the validators find in a new schedule or a new week but did
not find in the one before.

(Code: `pipeline/quality/metrics.py`; medians and shares in
`pipeline/stats.py`; holidays in `pipeline/gtfs/holidays.py`. The measures built on our inferred stop
times, which are stop-level coverage, off-route positions and prediction
error, are in `pipeline/quality/stops.py` and appear under `events` in each
day's file. Randomness of gaps is in `pipeline/quality/gaps.py`. Where the
feed goes quiet is in `pipeline/quality/quiet.py` (`events.quiet` in each
day's file, `quiet` in `quality/gaps.json`), from the `report_before` and
`report_after` columns of the stop events. The official validators
run in `pipeline/feed_validation.py`, started by
`.github/workflows/validators.yml` with the schedule validator 8.0.1 and the
realtime validator built from a pinned commit; the check that reads them is
in `scripts/anomaly.py`.)

## 3. Arrival and departure times

The feed tells us where a bus is, but never when it reached a stop. We work
out stop times in five steps, each described below. Special cases follow
the steps, and a table at the end lists every known problem with its
handling.

### Step 1: Place each stop on the route shape

A trip's shape is the line in the schedule file that traces its roads. We
place each stop on that line. A shape can pass the same stop more than once,
on loops or out-and-back roads. So every pass within 150 meters (about 490
feet) of the stop is a candidate. We pick the placements that keep the stops
in order and lie closest to the shape overall.

First, we repair shapes that double back on themselves. Such a shape draws
the same piece of road forward, backward and forward again, and we keep only
one copy. Passio's route 1C shapes repeat every segment this way, which made
them about 21 km (13 miles) too long. We report the meters removed as a
processing error.

A stop that cannot be placed in order within 150 meters of the shape is
marked `unplaced` and gets no time. The search weighs every way of placing
the stops, including those that leave one out, so leaving out one stop never
pushes later stops out of order. Each placed stop's distance from the shape
is written beside it.

### Step 2: Remove GPS glitches

Before tracking a bus, we line up all its positions in time order, whatever
trip each one names. Then we check how fast the bus would have had to move
between them. Suppose a bus seems to travel faster than 130 km/h (about 80
mph) to a spot and then straight back, and its positions before and after
agree. That bus did not really go there. We remove that position, or that
run of positions if it lasts two minutes or less.

When a bus jumps and never comes back, we can't tell which side of the jump
is wrong. So we keep both sides and count the jump as unresolved. Most
unresolved jumps are a position whose timestamp is a few seconds off, which
barely moves a stop time.

**Measured November 19 to 25, 2026.** On November 24, between about 5 and 10
in the morning, the feed sent many glitches. We removed 22 positions from 12
buses and counted 42 unresolved jumps. On the six other days, we removed
none.

### Step 3: Follow each bus along its trip

We project each bus position onto the shape to find how far along the route
the bus has traveled. Tracking starts at the first position within 300
meters (about 1,000 feet) of the start of the shape. A bus often shows its
next trip's ID while it is still finishing the last one, so earlier
positions don't count. If no position comes that close, tracking starts 2
minutes before the scheduled departure. Tracking stops when the bus is
within 50 meters (about 160 feet) of the end of the shape. It never stops
before the bus reaches the point where its arrival at the last stop is
timed.

#### Trip IDs that change at the wrong moment

The feed names each bus's trip, but the name often changes at the wrong
moment:

- a bus may show its next trip's ID before it reaches the last stop of its
  current trip;
- it may keep the last trip's ID while it waits at the first stop of the
  next one;
- it may send no trip ID for a while after a driver logs off.

Buses also start the day at the depot between Greenbank and Coupeville and
drive to their first stop. They change routes during the day, and some get a
new driver partway along a route.

So we follow each bus, not just each trip ID. A trip also uses the positions
that its bus sent under any other trip ID, or none. The window runs from 30
minutes before the trip's start (or from the end of the bus's previous trip,
if that is later) to 30 minutes after its scheduled end. It never runs past
the moment the bus left the first stop of its next trip. Tracking still
starts only near the start of the route and stops at its end. That way, the
drive from the depot and the next trip are not mistaken for this one.

When a bus arrives along the road that it will leave by, tracking starts at
its position nearest the first stop. We use the visit to the start of the
route that ends closest to the scheduled departure. Each stop time records
whether it came from the trip's own positions or from borrowed ones.

#### First and last stops: the 100-meter circle

Buses rarely wait exactly where the schedule puts a trip's first or last
stop. At the Clinton ferry terminal they wait in a bay about 50 meters
(about 160 feet) from the stop's mapped point. At Everett Station the bay is
about 160 meters (about 520 feet) away. So the 40-meter rule of step 5 often
misses them.

When that rule gives no time for a trip's first departure or last arrival,
we draw a circle of 100 meters (about 330 feet) around the stop:

- the last arrival is the first moment, after the trip's other timed stops,
  that the bus comes inside the circle;
- the first departure is the last moment, before them, that the bus leaves
  the circle.

At the first stop, the bus must be outside the circle when it reaches the
next timed stop. We read where it was at that moment from the positions on
either side of it, not from the last position before it.

Some buses wait in a bay just beyond the 100-meter circle. When the circle
gives no time, we try a circle of 160 meters (about 520 feet), but only if
the bus waited in it:

- at the last stop, every position from the moment the bus came inside the
  larger circle to 60 seconds later lies inside it;
- at the first stop, every position from 60 seconds before the bus left the
  larger circle to that moment lies inside it.

A bus that only drives through the larger circle gets no time from it. On a
loop, this keeps the bus's next run past its end stop from counting as the
arrival.

At loop terminals, the bus often starts its next trip as it pulls in. Its
positions then carry the next trip's id, and the trip we are timing ends
100 to 155 meters (about 330 to 510 feet) short of the stop. When neither
circle gives a time, we add the bus's one position just past the trip's
reports:

- at the last stop, the bus's first position after them, under any trip id;
- at the first stop, the bus's last position before them.

The 100-meter rule then runs again. Its time stands only when that added
position is one of the two that give it. The two positions must be at most
120 seconds apart, as everywhere else.

#### A bus that waits at the first stop

A bus often arrives at its first stop several minutes early and waits.
Sometimes it parks a few meters past the stop's mapped point. Sometimes it
waits in a bay just outside the 100-meter circle, as at the Coupeville ferry
terminal, about 120 meters (about 390 feet) from the mapped point. The
40-meter rule then sees the bus as already gone when it arrives, and it would
record the departure minutes early.

So we check whether the bus is still near the stop after the time that the
40-meter rule gives:

- if the bus is inside the 100-meter circle more than 60 seconds after that
  time, the departure is the last moment it leaves that circle;
- if not, but it is inside a circle of 160 meters (about 520 feet), the
  departure is the last moment it leaves the larger circle;
- otherwise, the 40-meter time stands. A short stop near the terminal, such
  as a red light, is not a wait.

The same check runs after a departure that the 100-meter circle timed.

As everywhere else, we draw a straight line in time between the two
positions on either side of the crossing. We do this only when they are at
most 120 seconds apart. Some routes pass their end stop partway along. So we
skip a crossing that the bus could only have made by driving the rest of the
route faster than 35 m/s (about 78 mph). We also don't use the circle when
the stop next to the terminal lies within 200 meters (about 660 feet) of it.

The circle is wider than 40 meters. So a time taken from it comes a few
seconds early at a last stop, and a few seconds late at a first stop. When we
added the circle (measured November 20 to 25, 2026), the newly timed last
arrivals were spread around the schedule much like the earlier ones. No
earlier time changed.

#### Relays: two buses on one trip

Sometimes a driver change means a bus change, and two buses carry one trip
ID, one after the other. We join the two as a relay when the handover is close in time and place.
The first bus's positions under the trip's ID must end no more than 5
minutes before the second bus's begin, and within 300 meters (about 1,000
feet) of where they begin. A second bus
that shows the trip's ID while the first is still driving it is showing the
wrong ID, and we exclude it. The trip records list the relay bus, and the
span of its positions, only when tracking used at least one of them. The
first bus is free for its next trip from its own last position on the trip,
not the relay bus's.

**Measured November 19 to 25, 2026.** There were two relays, both before the
trip's first departure, so no stop time came from them.

#### Trips run under another trip's name

Sometimes a bus runs a whole trip under the wrong name. It may keep one
trip's name through the trips that follow, or show its next trip's name for
the whole trip that it is on. Then the trip that it really drove never
appears in the feed. On November 25, 2026, bus 17465 showed one trip from
about 3:45 to 6:10 PM while it drove five Camano trips.

The feed's predictions still say which bus is meant to run each trip. When
no location carries a trip's name, and the feed does not say that the trip
was canceled, we take each bus that the predictions name for it. We use that
bus's locations from 30 minutes before the trip's start to 30 minutes after
its end, excluding every location that another trip already used. Then we
follow the bus along the trip's route, exactly as we would under the trip's
own name.

Those times count only if the bus:

- passed at least 60% of the trip's stops in order;
- got at least 90% of the way along the route;
- spent no more than a fifth of that stretch off the route or going the
  wrong way;
- ran no more than 10 minutes early or 30 minutes late at the middle of its
  timed stops.

Being on the route is not enough on shared roads. Camano routes 1C, 2C, 3C
and 411C share roads, and routes 58 and 60 drive the same roads every half
hour. So we also follow every other trip scheduled near that time, of any
route, over the same locations. We drop the times if any of those trips fits
about as well: at least the same share of stops, less a tenth, and no
farther from its schedule. Trips are taken in the order that they were
scheduled. A stretch that one trip used is not free for the next, so no
piece of driving counts for two trips. These times carry the source
`stale_trip_id`, so every table can show them separately.

**Measured November 19 to 27, 2026.** Over these eight service days, 64
trips sent nothing under their own name. The predictions named a bus for 38
of them, and 28 of those passed every check. Their buses ran about as late
on them as on the trips just before and after. Half came within 1.5 minutes
of their neighbors, and 23 of 24 within 5 minutes. This timed 158 more
departures at timepoints, and 99 of them (62.7%) were on time.

#### Equal distances

Sometimes two pieces of the shape are exactly as close to a position. This
happens at a corner where two pieces meet, and where the shape draws the
same stretch of road out and back. Computers round the last digits of such a
distance in slightly different ways, so the choice could depend on the
machine. We treat distances within one micrometer (a millionth of a meter,
far finer than GPS can tell apart) as equal, and we take the piece that
comes first along the route. A position nearest to a corner gets the
corner's own distance along the route. We check the bus's direction against
the piece that leaves the corner. The same rule applies when we place stops
in step 1, so the same inputs give the same times on any computer.

### Step 4: Keep the bus moving forward

We search only a window ahead of the last distance matched, so the bus
always moves forward along the shape. That is how we handle loops and stops
that a route visits twice. The window grows with the time since the last
position, at up to 35 m/s (about 78 mph).

A bus that has not moved has not moved forward. When a position lies within
30 meters (about 100 feet) of the last one matched, the window reaches only
30 meters ahead, however long the bus was silent. Without this rule, a bus
that waits at a loop's terminal with its tracker off would be matched to the
end of the loop, where it also stands, and its whole run would be lost.

On a loop, the shape ends where it starts, and its first and last stretch
often share a road. Three rules keep a bus at the right end of the loop:

- A step forward of more than half the loop stands only when the next 3
  positions all follow it and the bus moves on at least 30 meters (about
  100 feet) from it. A bus parked on the road that the loop returns by is
  not at the trip's end. Otherwise the position is counted off the shape.
- After the bus has been off its path, a step forward of more than 1 km
  (about 0.6 miles) on a loop needs the same check. A bus that drives the
  loop in reverse is not picked up again partway round.
- Tracking never starts in the last 10% of a loop.
- A visit to the start that comes after the bus already drove half the
  loop is the trip's end, not its start.

A bus sometimes leaves its first stop, turns and comes back before the real
run: it repositions, or goes around a block. When the bus is back within
300 meters (about 980 feet) of the start of the shape before tracking has
reached 1 km, tracking starts again there. On a loop this applies only
while the bus could not yet have driven all the way around.

Sometimes two positions in a row land on a later part of the shape, within
30 meters (about 100 feet) of it and heading within 45 degrees of the
shape's direction there. Then we conclude that the bus skipped part of the
route, such as a loop that it drives only on request, and we move tracking
forward. Stops in the skipped stretch get no time and are marked `skipped`.
On a loop, a skip past half of it stands only when the next 3 positions
follow it and do not lead straight to the loop's end. A bus that comes back
to its first stop by the loop's last road has not driven the loop.

A skip past half a loop is also checked against what the bus did next. If
the bus then drove at least a quarter of the skipped stretch in order,
starting before the trip's scheduled end, the skip was false. The bus had
gone down the loop's last road and back, then driven the loop. We track the
trip again with no skip until the bus came back to the stretch. Each
position counted as driving the stretch must lie within 100 meters of it,
must not move against it, and must be no farther on than a bus could drive
in 60 seconds.

### Step 5: Time each stop

For each stop, we estimate the moment the bus crossed it by interpolation:
a straight line in time between the positions just before and just after
the stop. Each crossing becomes an arrival and a departure:

- the arrival is the first moment that the bus is within 40 meters (about
  130 feet) of the stop along the shape;
- the departure is the last such moment, when the bus gets more than 40
  meters past it.

Distance along the shape never goes backwards, so GPS wobble cannot make a
bus seem to cross a stop twice. We set aside, and count, any position more
than 100 meters (about 330 feet) from the shape, or moving against the
route's direction faster than 3 m/s (about 7 mph).

Each stop time remembers how far apart in time its two positions were. If
they were more than 120 seconds apart, we don't trust a straight line
across the gap, and the stop is untimed.

A last check looks at the bus's own path: its positions, and the straight
lines between two positions in a row sent at most 120 seconds apart.

- **Near the stop.** A stop gets a time from the shape only if the bus came
  within 100 meters (about 330 feet) of the stop's place on the route.
  Otherwise the time was drawn across a stretch that the bus skipped, so we
  drop it. The departure is untimed, with the reason `not_near`.
- **Passed, though tracking said skipped.** Sometimes tracking marks a stop
  `skipped`, but the bus passed within 100 meters of it. Then the stop is
  timed at the moment the bus came closest to the point 40 meters past the
  stop. That
  moment must fall between the trip's other stop times. This covers route 60
  near South Whidbey High School, where the route shape draws Maxwelton Rd
  three times and the buses drive it once. It also covers stops at the edge
  of a skipped stretch.
- **Served on request.** Island Transit's printed guides mark some timepoint
  times as served on request: a rider calls ahead, and otherwise the bus
  goes straight on. Take a departure marked that way, within 2 minutes of
  the printed time, that the bus never came near. It is not a scheduled
  departure, because nobody asked for it (`on_request`). The on-time figures
  exclude it from every count and report it separately, as they do for a
  trip that the feed marks canceled.

**Measured over the 8 service days through November 27, 2026.** These checks
excluded 333 on-request departures. They timed 129 departures that tracking
had marked skipped, 87 of them at South Whidbey High School. They dropped
41 times that the bus never came near, 24 of them on route 9 in Oak Harbor.

### Which stops count: timepoints

The on-time figures use only the timepoints printed in Island Transit's
timetables. Each printed timetable reads in one direction, such as
northbound. We first find which of Passio's two directions runs in that
order. Then we look for each printed stop name only among the stops that
buses going that way serve. This matters because many stops come in pairs,
one on each side of the road, often with the same name.

### Known problems and how we handle them

| Problem | Handling |
|---|---|
| Layovers at terminals | First stop: departure only. Last stop: arrival only. When the 40-meter rule along the shape gives no time there, we use the moment the bus leaves or enters a circle of 100 meters (about 330 feet) around the stop. A bus that waits at its first stop leaves when it last leaves the circle (160 meters, about 520 feet, for a bay farther out). A bus that waits at least 60 seconds in a bay 100 to 160 meters from either end stop is timed on the 160-meter circle. At loop terminals, the bus's next position under the next trip's id may complete the 100-meter circle |
| Vehicles with no trip | Excluded and counted as over-coverage. Positions that no trip used are counted as between trips, split into deadhead and unassigned (section 2) |
| A trip run under another trip's name | When no location names the trip, we follow the bus that the feed's predictions name for it, over the locations that no other trip used. Kept only if it passed the trip's stops in order near the schedule and no other trip fits as well (`stale_trip_id`) |
| Two buses on one trip, one after the other | Joined as a relay when the handover is within 5 minutes and 300 meters (about 1,000 feet); otherwise we use the bus with more positions |
| Trip label changes early or late at a layover | Positions accepted only within the trip's scheduled window ± 30 minutes and on its shape |
| Detours | Positions more than 100 meters (about 330 feet) off the shape are set aside and counted. A stop that the bus passed while off the shape gets no time and is untimed |
| Parts of the shape not driven | Tracking moves past them once two positions agree. Their stops are `skipped` and untimed, unless the bus passed within 100 meters of the stop. Then the stop is timed at its nearest pass (`nearest_` in `report_source`) |
| Stops served on request | A timepoint that the printed guide marks with `*`, that tracking found skipped or not near, and that the bus never came within 100 meters of, is not a scheduled departure (`on_request`). Excluded from every count and reported separately |
| A time drawn across a stretch that the bus skipped | A stop that the bus never came within 100 meters of gets no time (`not_near`) and is untimed |
| Gaps in positions | No interpolation across more than 120 s |
| Interpolated schedule times | On-time figures use true timepoints only: the stops printed in Island Transit's public timetables for the service period, matched to Passio stops on the same route and in the same direction. Where a route prints separate weekday and Saturday timetables, each day uses the stops of its own timetable. Printed names that cannot be tied to one stop are excluded and counted. Scheduled times are Passio's, the schedule that the real-time feed follows (`pipeline/gtfs/timepoints.py`, `reference/`, `timepoints/`) |
| Schedule changes daily | Each service day is pinned to the static version in effect that day, and keeps it. If two complete downloads on one day differ, the day gets the version whose scheduled trips the live feed reported |
| A trip that the schedule files describe badly | If a trip names a stop that is missing from the schedule, that trip gets no stop times and is counted (`problem` in `trip-tracks`). The rest of the day is unaffected |

### Checking the schedule against the printed guides

Island Transit's service guides print the time that each trip is due at each
timepoint, and we copied those times into our repository. Every night we tie
each printed row to the Passio trip whose times fit it best, stop by stop.
Then we compare each printed time with Passio's time at that stop, cut to
the whole minute as a printed guide shows it. A weekend timetable is
compared with both the Saturday and the Sunday trips.

The result gives the share of printed times that match to the minute and
lists the largest differences. When fewer than 95% match, the nightly checks
write a note. A timetable that has not taken effect yet is compared too, as
a preview, with the schedule that the feed follows that day. So a change
that Passio has not made yet shows up there. An automated PDF reader read
the guides, and we excluded any table that it could not read cleanly rather
than guess.

(Code: `pipeline/events/infer.py`, with the circle at terminals in
`_terminal`, and a wait at the first stop in `_waited`; following the bus across trip IDs and relays:
`pipeline/events/continuity.py`; trips run under another trip's name:
`pipeline/events/stale.py` and `_stale_pass` in `infer.py`, per day by
`scripts/stale_trip_ids.py`; the checks on the bus's own path: `_near_checks`
in `infer.py`, with the on-request times in `pipeline/events/onrequest.py`
and `reference/timetable-times-<date>.csv` (column `note`); the reports on
either side of an untimed departure (`report_before`, `report_after`, read
by "Where the feed goes quiet" in section 2): `bracket` in `infer.py`; GPS
glitches: `pipeline/glitch.py`; shapes, projection and the rule for equal
distances: `pipeline/events/geometry.py`; timepoints:
`pipeline/gtfs/timepoints.py`; printed times: `pipeline/gtfs/printed.py`,
`reference/timetable-times-<date>.csv`, `timepoints/printed-check.json`, a
note from `check_printed` in `scripts/anomaly.py`.)

## 4. On-time performance

A bus's schedule deviation is how far its actual departure from a timepoint
was from the scheduled departure. At the last stop of a trip, we use the
arrival instead.

A departure counts as on time if it falls anywhere from 1 minute early to
5 minutes late, with both ends included. The *Transit Capacity and Quality
of Service Manual*, the standard American handbook on bus service quality,
uses this window for on-time performance (Kittelson & Associates and
others, 2013). Agencies set their own windows (section 6). An early arrival
at the last stop also counts as on time, because a bus that reaches the end
of its line early has not made anyone miss it. Anything outside the window
is early or late.

A scheduled timepoint that we could not time is untimed (`not observed` in
the files). Untimed departures are excluded from the on-time share and
reported separately. We never count them as late.

The feed cannot tell a canceled trip from one that ran without reporting,
unless an alert or a `CANCELED` flag says so. We look for both every day and
publish the count of canceled trips with the data quality figures. A trip
that the feed says was canceled is excluded from the on-time counts, because
a bus that did not run cannot be on time or late. The number of its
timepoints excluded is published. Passio's feed has sent no such flag and
no alert at all since collection began. So a bus that did not run still
looks the same as a bus that did not report. That is why we always show the
on-time figures next to the share of scheduled departures that we timed.

We report the median deviation. Figures for a route over the last 28 days
pool every departure in those days, and exclude any day on which Island
Transit runs no service. When Island Transit brings in a new timetable, the
pooled figures start over on the day that it takes effect. So stops and
times from the old timetable are not mixed with the new one.

The headline share on the home page pools the last 28 service days, and it
comes with a 95% range. Departures of one trip are not independent of each
other, because a bus that falls behind tends to stay behind. So we draw
whole trips:

1. We make 2,000 new sets of trips. Each is as large as the real set and
   drawn from it at random, with repeats allowed.
2. We compute the on-time share of each set.
3. We report the middle 95% of those shares.

This is called a bootstrap (Efron and Tibshirani, 1993). Drawing whole trips
rather than single departures is one of the ways studied for data that come
in groups like this (Field and Welsh, 2007). The range says how much the
share could move by chance, depending on which trips happened to run late.
It does not cover the untimed departures.

### How sure we are

The headline share counts only timed departures. The home page also says
how far that share could be off, in three ways, because a figure can be
wrong for different reasons.

**Chance.** The timed departures are a sample of how the buses run, so the
share could differ by chance. The 95% range above draws whole trips, and so
treats each trip as independent of the others. But trips are not
independent either:

- On a bad day, many trips run late together.
- One bus runs several trips in a row, and a delay can carry over to its
  next trip.

So the headline file also gives two wider ranges, computed the same way but
drawing larger blocks:

- the **bus-day range** draws all the trips that one bus ran on one day
  together. A trip's bus is the one that timed most of its departures;
- the **day range** draws whole service days together.

Weekdays and weekends run different schedules, and weekend buses run on
time more often. So each range draws weekdays only from weekdays and
weekend days only from weekend days (a stratified bootstrap). When either
kind has fewer than 2 blocks in the window, all blocks are drawn together.

The **design effect** of a range is its variance divided by the trip
range's (Kish, 1965). A design effect of 3 means that the timed departures
carry about as much information as one third as many independent trips.
The weighted share below gets the same three ranges.

We test the method itself with made-up data. `scripts/check_ranges.py`
builds many windows of service with a known long-run share, shaped like
Island Transit's: the same weekdays and weekends, buses that run about 13
trips a day, and ranges as wide as the real ones. It then counts how often
each range contains the true share. A range that claims 95% should contain
it about 95% of the time. The trip range falls well short of that: it
held the truth about two times in three. The bus-day and day ranges come
close, and the wider of the two comes closest, about 19 times in 20. When
nothing moves together, every range holds the truth about 95% of the time,
which checks the test itself. The results of each test are in
`docs/decisions.md`.

The pages still show the trip range under "Chance", with a sentence on how
much wider the grouped ranges are. Which range becomes the main one is a
decision still to be made (`docs/plan-2026-12-04.md`, session 4).

**Untimed departures.** For each untimed departure, we record why:

- the feed went quiet around the stop (`gap`);
- the bus skipped that part of the route (`skipped`);
- the bus stopped reporting before it got there (`not_reached`);
- the trip sent nothing at all (`no_reports`);
- the bus was already past the stop when it first reported
  (`past_when_first_seen`);
- the bus never came within 100 meters of the stop (`not_near`).

The home page shows these counts, and the Data quality page follows each
one over time. An untimed departure is like a person who didn't answer a
survey. If the untimed buses ran like the timed ones, the headline is fair.
If they ran differently, it is not. For example, tracking might fail more
often on late evening trips.

So we also give an adjusted share, weighted the way surveys adjust for
people who didn't answer (Little and Rubin, 2019; Kalton and
Flores-Cervantes, 2003):

1. We sort every scheduled departure into a group by its route, the time of
   day it was due (before 7 AM, 7 to 9 AM, 9 AM to 3 PM, 3 to 6 PM, and from
   6 PM) and its place in the trip (first stop, last stop, or one in
   between).
2. Within each group, each timed departure represents the untimed ones. So
   it counts as many times as the group's scheduled departures divided by
   its timed ones.
3. The adjusted share is the sum over groups of scheduled departures times
   the group's on-time share among timed departures, divided by all
   scheduled departures.

A group with fewer than 10 timed departures is too small to represent
anything. So it is merged with the other small groups of its route and time
of day, then of its route, then with everything left over. We show the
adjusted share only while every weight stays under 10, meaning that no timed
departure represents ten or more. Its 95% range comes from the same
resampling of whole trips as the headline's, with the weights computed again
in each new set. This share still assumes that, within a group, the untimed
buses ran like the timed ones.

**Hard limits.** The worst case assumes nothing about the untimed
departures (Manski, 2003):

- if every untimed departure was late, the on-time share of all scheduled
  departures is the on-time departures divided by scheduled departures;
- if every one was on time, it is the on-time departures plus the untimed
  ones, divided by scheduled departures.

The true share of scheduled departures that left on time lies in that
range, whatever the untimed buses did. The headline and the adjusted share
both fall inside it.


(Code: `pipeline/events/ontime.py`; the 28-day route tables are built by
`pipeline/events/routes.py`; the headline and its range by
`pipeline/periods.py`, `trip_interval`; the grouped ranges by
`interval_by_cluster` and `weighted_block_interval`, from `by_trip`,
`by_trip_cell` and `trip_vehicle` in the on-time day files, checked by a
second computation, `tests/reference_ranges.py`; the reasons, the hard limits and the adjusted share by `untimed_block`, `bounds` and `adjusted` in the same file, from `untimed`, `by_cell` and `by_trip_cell` in the on-time day
files. The publishing rule I8 recomputes the hard limits and the adjusted share from the day files.)

### How much the timing rules matter

Our timing rules hold choices, such as how far past a stop a bus must be to
count as gone. We test each choice by moving it and timing every departure
again. We also test two things that no rule controls: the trackers' clocks,
and the straight line we draw between two reports.

Over the 19 service days through December 8, 2026, the headline was 74.22%
on time, of 37,417 timed departures.

**Each rule moved one at a time.** We rerun the whole timing of section 3
with one rule changed and the others as they are:

| Rule | Ours | Tested | On time | Change |
|---|---|---|---|---|
| Distance past the stop | 40 m | 30 m | 73.74% | −0.48 points |
| Distance past the stop | 40 m | 50 m | 74.39% | +0.17 points |
| Longest gap between reports | 120 s | 90 s | 74.25% | +0.03 points |
| Longest gap between reports | 120 s | 180 s | 74.20% | −0.02 points |
| Terminal circle | 100 m | 75 m | 74.21% | −0.01 points |
| Terminal circle | 100 m | 150 m | 74.30% | +0.08 points |
| Near-stop check | 100 m | 75 m | 74.25% | +0.03 points |
| Near-stop check | 100 m | 150 m | 74.19% | −0.03 points |

No single rule moves the share by as much as half a point. The rules move
the untimed count more: from 3,127 to 3,514 departures, against 3,374 under
our rules.

**Clock errors.** If every tracker's clock ran fast or slow by the same
amount, every departure would move by that amount:

- 15 seconds earlier: 75.56% on time; 15 seconds later: 72.57%;
- 30 seconds earlier: 76.80%; 30 seconds later: 70.73%.

So a clock error of 15 seconds moves the share about 1.5 points. That is
three times as much as any timing rule.

**Interpolation bounds.** Each departure time is read off a straight line
between two reports. The bus really left at some moment between those
reports. We count the share two ways:

- on time only when the whole stretch between the two reports is on time:
  72.48%;
- on time when any part of that stretch is on time: 75.55%.

The true share of timed departures lies in that range, whatever each bus did
between its reports. For 370 departures, the two reports could not be found
again, so the stretch is the time plus or minus the gap between them, which
is wider.

**Island Transit's rule.** Island Transit scores arrivals at its main
timepoints, not departures. We recount the same buses that way. A trip's
first stop has no arrival to score, so 35,822 departures are scored instead
of 40,791:

- by arrival, with an early arrival counted as early: 69.58%;
- the same, with each trip's first stop scored by its departure: 71.04%;
- by arrival, with an early arrival counted as on time: 75.90%.

So the way an early arrival counts matters more than any of our rules. It
spans 6.3 points on the same buses. Island Transit's written definition
decides which of these figures to compare with theirs.

(Code: `scripts/sensitivity.py`, whose `VARIANTS` set each rule through
`pipeline/events/params.py`; its control run must equal the published day
files. `scripts/arrival_recount.py`, whose recount under our own rule must
equal them too. Both results are saved in `checks/sensitivity.json` on the
data branch by `scripts/save_sensitivity.py`. They are run by hand, not every
night.)

### How the uncertainty adds up

The headline share can be off for several reasons. Survey methodology names
them as sources of error, and we measure each one on its own:

- **Sampling (chance):** the three 95% ranges above, which resample whole
  trips, whole bus-days and whole days.
- **Nonresponse (untimed departures):** the hard limits, which assume
  nothing about the untimed departures, and the count of untimed departures
  by reason.
- **Measurement:** the interpolation bounds and the clock shifts of "How
  much the timing rules matter", and the field check against timings in
  person (section 5).
- **Specification (the rules):** the spread over our timing rules, and
  Island Transit's arrival rule under its three readings.
- **Coverage:** trips that sent nothing, on-request departures excluded,
  and trips the feed marks as canceled.
- **Processing:** the weekly rebuild of published days from the raw
  archive, which must give identical files.

The Limits page shows these side by side, each with the days it covers. We
do not add them together. They measure different things, some are ranges and
some are counts, and two of them come from rule tests run over a fixed set
of days.

(Code: `pipeline/error_budget.py`, called by `pipeline/periods.py`; output
`error_budget` in `ontime/headline.json`. The publishing rule I8 recomputes
each source from the headline's own blocks, the day files of its window,
`checks/sensitivity.json` and `checks/reproduce.json`.)

### Running late and the ferry terminals

The home page names what ran clearly below the system as a whole, over the
same 28 service days as the headline. We look at each route and at each of
the five times of day used above (before 7 AM, 7 to 9 AM, 9 AM to 3 PM, 3 to
6 PM, and from 6 PM). Each needs at least 10 timed departures.

For each one, we find a 95% range for its on-time share the same way as for
the headline, by drawing its whole trips 2,000 times. A route or time of day
is named only when the top of that range is still below the system's share.
Then chance alone is unlikely to explain the difference. We name at most
three, lowest share first. When none qualifies, the page says that nothing
ran clearly worse than usual. A route can be named, and so can the time of
day when most of its trips run. Because the system's share includes the
group being compared, this test leans toward naming nothing.

The ferry terminals are the stops at Clinton (for the Mukilteo ferry) and
at Coupeville (for the Port Townsend ferry). They are listed with the bus
routes that serve them in `reference/ferry-terminals.csv`. Each terminal's
stop page says how its buses are timed, by the headline's rule. At a
route's last stop, we time the arrival, and an early arrival counts as on
time. Elsewhere we time the departure. The page's own figures come from the
stop's departures, like any stop. `ontime/highlights.json` also gives each
terminal's share over the headline's 28 days. We do not yet check whether a
bus met a particular sailing.

The line under the headline counts the whole archive: the first day we
have, the service days since then, and the departures timed.

(Code: `pipeline/periods.py`, `running_late`, `pick_late`, `ferry_block`
and `since`, from `by_trip_cell` and `by_route_stop` in the on-time day
files; output `ontime/highlights.json` and `since` in
`ontime/headline.json`. The publishing rule I8 recomputes every count from
the day files and checks the choice of the routes and times named.)

## 5. Validation

Three checks back up the inferred times and the on-time figures.

Check 1 is the field check. We time arrivals and departures in person,
using a clock synced to the network, and compare those times with ours. We
report:

- the bias: whether our times tend to run early or late;
- the mean absolute error: the average size of the difference;
- the share within 30 and 60 seconds.

The target is a mean absolute error of 30 seconds or less. We judge it only
once at least five moments have been timed. This spot check tests whether
tracking matches what happens on the street. So far we have timed only route
60, the route that we ride. So it does not yet cover other routes,
departures after a bus has waited at a timepoint, or departures from a
terminal. Checks 2 and 3 cover every route every day.

Check 2 asks whether our stop times agree with the stop sequence that the
feed itself reports (`current_stop_sequence`). Check 3 asks whether any
travel time between stops runs backwards, or implies an impossible speed
without a good explanation.

We are also comparing our times with Island Transit's own stop activity log
for November 19–25, 2026. We publish no figure from it yet, because the
records still need a verified match. A separate page explains
[what each clock records](https://islandtransitdata.org/tracking.html).

Every night we score check 1 against the observations taken in person. The
observer notes the same moments that our method uses: the bus coming within
40 meters (about 130 feet) of the stop, and the bus getting more than 40
meters past it. On board, the moment the bus is level with the stop is often
easier to note. We compare that moment with the midpoint of our inferred
arrival and departure.

Each moment taken in person is matched to our stop time for the same
service date, trip and stop. Each difference is our inferred time minus the
time taken in person. A loop trip visits its terminal twice, so there we use
whichever visit is nearer in time. When we have no inferred time for a
moment, we count it but don't score it.

Checks 2 and 3 also run every night, and their results go into each day's
on-time file.

For check 2, note that `current_stop_sequence` names the stop that a bus is
heading for. When the bus passes stop k, that number changes to k + 1
somewhere between the last report showing k or less and the first report
showing more. Our departure time agrees with the feed if it falls inside
that interval, widened by 30 seconds on each side. First and last stops are
excluded. For example, on November 19, 2026, 95% of 2,902 inferred
departures agreed. The first report naming the next stop came a median of
3.8 seconds after our departure time.

For check 3, consider our times along a trip, from the departure at one stop
to the arrival at the next. They must never run backwards or imply a speed
above 35 m/s (about 78 mph). We don't measure segments across a stretch the
bus left out: a skipped stop, a stop it never came near, or an on-request
stop nobody asked for. On
November 19, 2026, none ran backwards, and 29 of 5,919 went faster than
35 m/s. Every one of those fell within a single 16 to 40 second gap between
reports on a fast road. There the projection can jump ahead as far as the
35 m/s search limit allows. The day file lists the fastest ones.

Each night we also look for a route whose buses run a steady few minutes
off the timetable along their whole trips. For each trip with at least four
timed stops, we take the median of how late or early the bus was, and how
widely that varied. A bus held up by traffic gets later as it goes, so its
lateness varies. Some buses keep the timetable's pace but run four or more minutes from its
clock times, varying by less than a minute. That looks instead like a
schedule that is wrong for that day. If half or more of a route's
trips look like that, the day file flags the route. From November 19 to 25,
2026, no route was flagged.

### Consistency checks (the publishing gate)

Before the site is rebuilt each night, a set of consistency checks makes
sure that the published numbers agree with each other. They check that:

- every day's counts by route, by hour and by stop add up to the day's
  total;
- every percentage is the count it came from divided by its total;
- the daily tables match the day files cell for cell;
- the 28-day figures on the home and routes pages are the sums of the days
  they cover;
- no day is missing, the newest day was made by the current version of our
  code (older days still waiting to be rebuilt are noted, not refused), and
  no bus is timed on two trips at once;
- a recount of the last three days from the stop times gives the same
  on-time figures;
- the comparisons page explains the gap between our two figures exactly
  (section 6).

New figures go to a holding branch first. The public `data` branch, which
the site and every reader use, moves forward to them only when every check
passes. If any check fails, the `data` branch and the site keep the last
figures that passed until the problem is fixed, and the watchdog names the
failed check. The daily tables and stop times are saved under names that
include a short fingerprint of their contents. So a rebuilt file never
replaces one that the `data` branch still points to.

Once a week, a fresh computer rebuilds three past days from their raw files.
It checks that every file it makes is the same, byte for byte, as the
published one. Anyone can run the same check on any day with one command.

For each day in Replay, we publish two files together. One shows where the
buses were. The other lists the stops on each trip and whether we could tell
when the bus got there or left. Before we publish, we check that the files
belong together and that the times and results on the Stops page agree with
the trip records. If the checks fail, we stop the build.

These checks test our arithmetic, not the buses. They catch a number that
was added up or copied wrong, but not a stop time that was inferred wrong.
Checks 1, 2 and 3 are there for that.

(Code and files: check 1 is scored by `pipeline/events/field.py` from
`reference/field-observations.csv` into `ontime/field-check.json`, and the
observer's guide is `docs/field-check.md`. Checks 2 and 3 run in
`pipeline/events/validate.py` and are written to `validation` in
`ontime/days/<date>.json`. The publishing rules are I1 to I14 in
`pipeline/invariants.py`; the nightly job runs them over `data-staging` and
`scripts/promote_data.sh` fast-forwards `data` to the checked commit only
when they pass, with their report in `checks/gate.json`. A day file that no
manifest lists, or that holds another day, is refused (I7). The comparison and
validator jobs run the ten that read only the data branch, I1 to I8, I13
and I14 (`scripts/light_gate_promote.sh`, `checks/gate-light.json`), with the
code of `main` as it is when they publish, and the site job runs them again before it copies
the data in. Parsed and stop-event files are named by `pipeline/release.py`
(`stop-events-<date>-<first 8 characters of the SHA-256>.parquet`, recorded
as `asset` in the manifests; raw files keep plain names), and
`python -m pipeline.release prune` deletes a file only once neither the new
`data` commit nor the one before it names it, never in a `raw-*` release.
The weekly rebuild is `scripts/reproduce.py`, run by
`.github/workflows/reproduce.yml`, with its result in `checks/reproduce.json`.
`scripts/check_versions.py` makes sure a change to the code behind a number
comes with a new version, so every day is rebuilt with it. The replay
records and their check are `replay_records` and `check_publication` in
`scripts/site_views.py`, with the JSON Schemas in `schemas/views/`.)

## 6. Comparisons

Bus agencies define "on time" in different ways, so their published
figures can't be compared directly. We compare Island Transit with two other
Washington agencies, Skagit Transit and Intercity Transit. We chose them
because they are our neighbors. Like Island Transit, they publish their
buses' live locations openly, so we can time their buses with our own
method. An earlier, longer list with agencies in other states and countries
could only compare published figures. Most of those agencies publish no
rule or no figure that we could use.

### One rule, two figures

Our published figure counts a bus that reaches the last stop of its trip
more than a minute early as on time. Nobody waits for a bus at the end of
its trip. Most agencies count such a bus as early. So for every
comparison with another agency, we count the way most agencies do: every
timed moment counts alike, and an early arrival at a last stop is early.

Over the 28 service days behind the home page, the two figures cover the
same departures. They differ by exactly the number of those early arrivals,
which each day's on-time file counts. Over November 19 to 25, 2026, that was
556 arrivals of 13,095 timed departures: 74.2% on time on the home page and
70.0% under the stricter count. A consistency check makes sure that the
difference is explained to the last departure.

### Their buses, our method

On Tuesdays and Thursdays around midday (from about 11:15 AM to 1:15 PM
Pacific time), we record each agency's live bus locations every 20 seconds
for two hours. We time them with the same method that we use here:

- the same stop radius of 40 meters (about 130 feet);
- the timepoints that the agency's own schedule marks, or every stop if it
  marks none;
- our on-time rule, with an early arrival at a last stop counted as early.

A sample can fall outside that window when the run that takes it starts
late, as on December 2, 2026; the Compare page says so under its samples.
We keep only a small summary of each sample: the counts for each trip, and
the weekday and hours that it covered. It also holds the same share with a
stop radius of 30 and 50 meters (about 100 and 160 feet), to show how much
the radius matters. We keep none of the agency's raw data.

We pool every sample from the last eight weeks before the latest one, and
report the share on time with a 95% range. The range comes from resampling
whole trips of all the pooled samples together, 2,000 times, because
departures on one trip are not independent of each other. A sample taken on
a US federal holiday, or on the day before or after one, is excluded from
the pool and listed with the reason. Service and traffic on those days are
unlike other weekdays. The first two samples of each agency, on November 27,
2026, the day after Thanksgiving, were excluded this way.

Beside each agency, we recount Island Transit over the same weekdays and
hours of the day. The recount uses the departures scheduled in those hours on our service
days in the same eight weeks. Holidays and the days next to them are
excluded the same way.

### Their own figures

We also keep each agency's published rule and figure, with its source. We
recount our own departures over the last 28 service days under that
agency's window (class `R` in `compare/summary.json`). Intercity Transit
counts a bus from on schedule to 5 minutes late, at published timepoints,
and publishes figures only for single routes. Skagit Transit publishes a
figure for all its routes but does not say what window it uses, so we can't
recount under its rule.

When an agency publishes both a window and a figure, we can also turn its
figure into a range under our window (class `B`):

1. We assume that its buses' deviations spread out like ours, wider or
   narrower by a factor of 0.4, 0.5, 0.6, 0.8, 1, 1.25 or 1.6.
2. We shift the spread until it gives the agency's own figure under its own
   rule.
3. We count how much of it falls inside our window.

Neither of the two Washington agencies publishes both today, so no row is
converted.

These recounts use deviations rounded to the whole second, as the day
files keep them. Rounding can move a departure that was a fraction of a
second outside a limit to just inside it. Under our own rule, that happened
to 15 of 13,095 departures over November 19 to 25, 2026. So the recount
under our own rule is made from the counts, not from the rounded
deviations.

These comparisons have limits. Two hours on two weekdays a week is only a
slice of each agency's service. The samples miss early mornings, evenings
and weekends. Each agency picks its own timepoints, and a bus on a small
island runs under different conditions than one in a city.

(Code and files: `pipeline/compare.py` writes `compare/summary.json`; the
rules and figures, with sources, are in `reference/peers/definitions.csv`;
the samples are taken by `pipeline/compare_sample.py`, run by
`.github/workflows/compare.yml` from `reference/peers/feeds.csv`, and kept
as `compare/<agency>/<date>.json`; the holidays are in
`reference/peers/no-service-days.csv`; each day's early arrivals at last
stops are `last_stop_early_arrivals` in `ontime/days/<date>.json`; gate rule
I13 in `pipeline/invariants.py` checks the difference between the two
figures.)

## 7. Prediction accuracy

Trip-planning apps show the predicted times in Island Transit's live feed.
The feed's trip updates carry a predicted arrival and departure for every
stop that a trip has left to serve. We save them every 20 seconds, like the
rest of the feed. We then score them against the time that our on-time
figures use: the departure from a timepoint, or the arrival at a trip's
last stop.

### What we score

Only timed departures count. Untimed departures, timepoints served on
request that nobody asked for, and canceled trips are excluded, as in the
on-time figures. For each timed departure, we look at the prediction that
the feed showed at each whole minute from 1 to 60 minutes before the bus
left. This is the prediction that a rider would have seen when checking the
app at that moment. A prediction counts until 30 seconds after the last
fetch that carried it. Every departure weighs the same at every minute.

The error is the actual time minus the predicted time. A positive error
means that the bus left later than the app said. We group the errors in six
bands of minutes ahead: 1–2, 3–5, 6–10, 11–20, 21–30 and 31–60. For each
band, we report:

- the median error, and the 10th and 90th percentiles (8 in 10 predictions
  fall between them);
- the share within 1 minute of the actual time;
- the share where the app's time was too late: the bus came more than 1
  minute sooner than the app said, which is how a rider misses a bus. We also
  count how many of these buses were early by the timetable too. Most were
  not: the app had added a delay that did not happen;
- the share closer to the actual time than the timetable, and the share
  exactly as close (most of these predictions simply repeat the timetable);
- how many timed departures had a prediction at all.

A few predictions carry another day's date. We exclude them from the error
figures and count them separately.

### How sure we are

The figures pool the last 28 service days. The 95% ranges come from
resampling whole days, 2,000 times, separately for weekdays and weekends.
Predictions for the same bus on the same day share its delays, so whole
days are the cautious unit. To pool medians over many days, each day keeps
its errors as counts in half-minute bins. Pooled medians and percentiles
are therefore exact to within 15 seconds.

### Trips predicted but never seen

Some trips had predictions, but no bus was ever seen running them. They
sent no location report, timed no stop, and were not timed from the bus
that the predictions named. A rider waiting for such a trip saw a time for
a bus that never came. We count these trips and list the latest ones. This
is a measurement only: it changes no on-time figure.

(Code and files: `pipeline/predictions.py` writes `predictions/days/<date>.json`
and `predictions/summary.json`; the predictions are the
`trip-update-stops` tables in the `parsed-YYYY-MM` releases; gate rule I3 in
`pipeline/invariants.py` checks that each day's counts add up. The quicker
feed check on the Data quality page, `events.prediction_error` in
`quality/days/<date>.json`, scores every stop at the bus's arrival.)

## References

Each source is cited where we use it above. We checked every entry against
its publisher or its official page on November 28, 2026.

- Biemer, P. P. (2010). Total survey error: Design, implementation, and evaluation. *Public Opinion Quarterly* 74(5), 817 to 848. <https://doi.org/10.1093/poq/nfq058>
- Efron, B., and Tibshirani, R. J. (1993). *An Introduction to the Bootstrap*. Monographs on Statistics and Applied Probability 57. New York: Chapman and Hall.
- Field, C. A., and Welsh, A. H. (2007). Bootstrapping clustered data. *Journal of the Royal Statistical Society, Series B* 69(3), 369 to 390. <https://doi.org/10.1111/j.1467-9868.2007.00593.x>
- Firth, D. (1993). Bias reduction of maximum likelihood estimates. *Biometrika* 80(1), 27 to 38. <https://doi.org/10.1093/biomet/80.1.27>
- Groves, R. M., Fowler, F. J., Jr., Couper, M. P., Lepkowski, J. M., Singer, E., and Tourangeau, R. (2009). *Survey Methodology*, 2nd edition. Hoboken, New Jersey: Wiley.
- Kalton, G., and Flores-Cervantes, I. (2003). Weighting methods. *Journal of Official Statistics* 19(2), 81 to 97.
- Kish, L. (1965). *Survey Sampling*. New York: Wiley. (Added on December 4, 2026, for the design effect; not checked online.)
- Kittelson & Associates, Parsons Brinckerhoff, KFH Group, Texas A&M Transportation Institute, and Arup (2013). *Transit Capacity and Quality of Service Manual*, 3rd edition. TCRP Report 165. Washington, D.C.: Transportation Research Board. <https://doi.org/10.17226/24766>
- Little, R. J. A., and Rubin, D. B. (2019). *Statistical Analysis with Missing Data*, 3rd edition. Hoboken, New Jersey: Wiley. <https://doi.org/10.1002/9781119482260>
- Manski, C. F. (2003). *Partial Identification of Probability Distributions*. Springer Series in Statistics. New York: Springer. <https://doi.org/10.1007/b97478>
- MobilityData. GTFS Realtime Reference. <https://gtfs.org/documentation/realtime/reference/>
- MobilityData. GTFS Realtime Validator. <https://github.com/MobilityData/gtfs-realtime-validator>
- MobilityData. GTFS Schedule Reference. <https://gtfs.org/documentation/schedule/reference/>
- MobilityData. GTFS Validator. <https://github.com/MobilityData/gtfs-validator>
