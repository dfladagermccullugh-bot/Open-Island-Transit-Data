# Methods

We wrote these definitions down before writing the code that computes them,
and our [decisions log](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/blob/main/docs/decisions.md) records every change made since.

Two companies publish Island Transit's data. Passio hosts the live feed and
the current schedule, and Trillium publishes an older copy of the schedule
that is out of date but still lists holiday cancellations. Both use GTFS, the
standard file format transit agencies use to share their timetables, and the
live feed uses its real-time version, GTFS-Realtime. MobilityData, the
nonprofit that looks after both standards, publishes their rules (GTFS
Schedule Reference; GTFS Realtime Reference).

We store all times in UTC. A service day is a calendar date in Pacific time
(`America/Los_Angeles`), which works neatly because Island Transit runs no
trips across midnight. When we say "scheduled," we mean the Passio schedule
version in effect that day. Passio's download sometimes arrives incomplete,
without its service calendar. When that happens, we use the complete Passio
download that has exactly the same files. On a day when the schedule
changes, the download we make at night can still be the old schedule while
the buses already run on the new one. When two complete downloads on the
same day differ, we count how many of each version's scheduled trips the
live feed reported that day, and we use the version with more. Once a day
has been matched to a schedule version, it keeps that version, so a figure
we have published is never recomputed against a different schedule. The one
exception is a correction we make by hand, which we write down with its
reason in `reference/static-pin-overrides.csv` and record beside the day.

## 1. Collection

The collector asks for vehicle positions and trip updates every 20 seconds
and for service alerts every 5 minutes. It does this around the clock, even
in the hours when no buses run.

The collector saves each response exactly as it arrived, before anything
reads it, along with a SHA-256 hash. A hash is a long fingerprint of the file's
contents, and it lets anyone confirm later that the stored copy has not
changed by a single byte.

The collector logs every attempt, including the ones that fail. Each log
entry records when the request was scheduled, when it went out, when the
answer came back, the HTTP status, the size of the response, and any error.
The collector does not retry within a 20-second tick. If more than three
ticks in a row fail, it backs off and waits 40 seconds, then 80 seconds, and
so on up to 10 minutes, and it logs each tick it skips as skipped. If the
database refuses to store a tick's responses, the collector tries the write
once more before giving up on that tick.

Since November 28, 2026 a second collector, which we call the standby,
asks the same two feeds for vehicle positions and trip updates once a
minute. It runs the same code as the main collector, but in a separate free
Supabase project in another part of the country (Ohio instead of
California), so a fault that stops the main collector should not stop the
standby too. Its first request went out at 12:26 PM Pacific time on
November 28, 2026.

Each night, after the day is archived, our script compares the two. It looks
at every clock minute of the day and asks whether the main collector stored
at least one good answer from each feed in that minute, where a good answer
is one that came back with HTTP status 200 and no error. When the main
collector has no good answer for a minute and the standby does, the script
keeps the standby's answer for that minute and feed, and only then. These
answers go into the archive beside the main collector's own files, labeled
as standby answers, and the day's tables read them in their place in time.
The main collector's own counts, including its uptime, never include the
standby. On a day when the main collector missed nothing, the standby adds
nothing to the figures. The quality figures for each day count the minutes
the standby filled.

The standby only fills gaps. Because it asks once a minute instead of three
times a minute, a stretch filled by the standby has fewer position reports
than a normal one, and a bus seen only at the start of such a minute can
look like it waited longer than it did. If the main collector cannot be read
at all when a day is archived, the archive waits, and the standby keeps its
own copy until the archive has everything.

(Code: `supabase/functions/collect/` and `supabase/migrations/`, the standby
in `supabase/standby/` and `supabase/functions/standby-prune/`, the nightly
comparison in `pipeline/archive/standby.py`; setup in
`docs/collector-setup.md`.)

## 2. Feed-quality metrics

We compute these measures for each service day, and also by route and by
hour where that makes sense. Survey researchers sort the ways a source of
data can go wrong into a few kinds of error: coverage, nonresponse,
measurement and processing (Groves and others, 2009; Biemer, 2010). They
also keep paradata, which are records of how the data were collected, such
as when each attempt was made and whether it worked. We use the same four
kinds of error below, and paradata as a fifth group, each with a plain name
beside the researchers' term.

### Trips that show up (coverage)

| Metric | Definition |
|---|---|
| Trip coverage | Scheduled trips with at least one vehicle position carrying that `trip_id` within 30 minutes of the trip's scheduled time, divided by scheduled trips |
| Canceled trips | Scheduled trips the feed itself says did not run: the trip carries a `CANCELED` or `DELETED` flag in a trip update or a vehicle position, or a service alert with the effect `NO_SERVICE` names the trip while the trip is scheduled. Counted beside trip coverage. A second coverage figure takes the canceled trips that no bus reported out of the scheduled trips |
| Stop-level coverage | Scheduled timepoint events with an inferred stop event, divided by scheduled timepoint events. Also given apart for a trip's first stop, its middle stops and its last stop |
| Never-reporting units | Routes with scheduled service and no observations; vehicles seen in the previous 30 days but not today |
| Over-coverage | Positions whose `trip_id` is not in the schedule or not scheduled that day, or that have no `trip_id`, divided by positions |
| Positions between trips | Positions that no trip used, divided by positions. A trip uses the positions from the first to the last one our script followed along its shape or used near its first and last stops. We call a position between trips deadhead, meaning the bus was driving or waiting with no trip, when the bus ran a trip before and after it that day, when it came within an hour before the bus's first trip or after its last, or when it was sent from the stretch between Greenbank and Coupeville where the depot is. Any others are unassigned. From November 19 to 25, 2026, between 4% and 12% of positions each day came between trips, and no more than 0.5% were unassigned |

A trip id on its own is not enough to say a trip was tracked. The same ids
run every day, and a bus waiting at a terminal often shows its next trip's
id long before that trip starts. So a trip counts as seen only when a
position carries its id between 30 minutes before its first scheduled
departure and 30 minutes after its last scheduled arrival.

Passio's calendar has no holiday exceptions, so a holiday looks like a
normal service day in our "scheduled" counts. Island Transit's website says
it runs no service on New Year's Day, Memorial Day, Independence Day, Labor
Day, Thanksgiving Day and Christmas Day. We keep those dates in
`reference/no-service-days.csv`, each with the page it came from. A listed
day is archived and measured like any other, and its files carry
`service_expected: false`. Figures that pool several days, which are the
28-day route tables, the randomness-of-gaps rates and model, and the monthly
reports, leave it out, so a holiday does not read as a day of lost buses.
Each day's figures also sit next to the list of trips Trillium removes for
holidays that day (`schedule.trillium_removes_service_today`). On the first
day of collection, we counted only the trips that had not already ended when
collection began.

Stop-level coverage uses the same moment as the on-time figures: the
departure, or the arrival at a trip's last stop. The count of vehicles
missing compared with the previous 30 days uses only days that have a
quality file, so it is empty on the first day.

### Missing data (nonresponse)

| Metric | Definition |
|---|---|
| Fetch nonresponse | Fetches with an error, timeout, non-200 status or undecodable body, divided by fetches attempted |
| Empty-in-service rate | Successful fetches with zero vehicles while at least one trip is scheduled, divided by successful fetches while at least one trip is scheduled |
| Stale feed | Successful fetches that list vehicles but whose newest vehicle timestamp is more than 120 s old, while service is scheduled, divided by the same successful fetches |
| Trip gaps | For each observed trip: the longest interval with no new position, and the share of the trip spent in gaps over 90 s |
| Item nonresponse | Share of positions missing each field |
| Randomness of gaps | Checks whether missed trips happen at random or cluster around certain routes, times of day or busy hours. Rates: the share of scheduled trips with no position report within 30 minutes of their schedule, by hour, route, day type and number of trips in service, over all days. Model: a logistic regression of "trip not observed" on hour band (before 7, 7 to 9, 9 to 15 as the reference, 15 to 18, and 18 on), route (routes with under 30 trips pooled), day type and the number of scheduled trips in service at the trip's start. Firth's penalized likelihood (Firth, 1993) keeps estimates finite when a route has no unobserved trips. The likelihood-ratio test of all predictors together tests whether gaps are missing completely at random, meaning unrelated to anything about the trip (Little and Rubin, 2019). Fitted from 14 days and 30 unobserved trips; held back since December 2, 2026, until it allows for trips lost together |

We publish the randomness-of-gaps rates from the first day, but the model
behind them waits until there are 14 days and 30 trips that never showed up.
Since December 2, 2026, we also hold the model back on purpose, even with
enough days, for the reason in the next sentences.
The model treats every trip as separate. In practice, trips lost on the same
day or by the same bus tend to go missing together, as when one bus's
tracker fails for a whole shift. That makes the model's p-values more
confident than they should be, and we say so wherever it is shown. The rates
do not have this problem.

An empty fetch is counted as empty and not also as stale, because it has no
vehicle timestamp to be old. Trip gaps use the positions of one vehicle, the
one with the most reports for the trip, inside the trip's 30-minute window.
When two buses carry the same trip id, mixing their reports would hide the
gaps in each.

### Where the feed goes quiet

Some departures have no time because the feed went quiet near the stop
(`gap`: the two reports either side of the stop are more than 120 seconds
apart) or because the bus stopped reporting before it got there
(`not_reached`). For each of these departures at a true timepoint, our
script looks at the bus's own reports and at our requests to find out why.
The stop events name the two tracked reports either side of the stop, so the
script knows exactly where the silence began.

First it asks whether the bus was really silent. If the bus sent positions
in that stretch but our tracking set them aside, the bus was heard and the
trouble lies with the route: the bus drove that part off the route's shape,
the wrong way along it, or in another order than the shape. We call this
"kept reporting". Otherwise the bus went quiet, and the script asks four
questions in turn. Did our own requests fail for more than 120 seconds while
it was quiet? Did every other bus that had just reported also fall silent,
which would point to the feed and not the bus? Did the bus never report
again that day? And was it standing still (slower than 1 meter per second,
about 2 mph) within 300 meters (about 1,000 feet) of the trip's first or
last stop, so that it went quiet while it waited at the end of its route (a
layover)? Any other quiet spell counts as quiet along the route.

For each quiet spell we also keep the place (the nearest stop, which names
the place without meaning the bus was at that stop), the hour, how far the
bus had moved when it came back, and how old its last position was: when our
first request saw it, and when the feed listed it for the last time before
dropping the bus. Over every day, the places are ranked by the departures
they cost. A place where at least half the spells are layovers is marked as
a layover place. A place where at least half are buses that drove on while
quiet and came back 500 meters (about 1,600 feet) or more away, for 3 or more
buses on 3 or more days, is marked as a possible dead spot for the trackers'
cell signal.

Over the 8 service days from November 19 to 27, 2026, 903 timepoint
departures had no time for these two reasons. In 468 the bus kept reporting,
mostly on Camano routes 2C and 1C and on route 9. In 314 the bus went quiet
at a layover; 262 of them were at Harbor Station in Oak Harbor, where 28
different buses went quiet on all 8 days. In 74 the bus sent nothing more
that day, and in 47 it went quiet along the route. Our requests never failed
during a quiet spell, and no spell had every bus fall silent at once. No
place met the rule for a dead spot. A bus's last position was typically 8.6
seconds old when we first saw it, against 4.0 seconds for all positions,
and the feed kept listing it for about 109 seconds before dropping it. Of
297,219 positions from November 19 to 27, only 1 reached us more than 2
minutes after it was sent, so the trackers do not seem to store positions
and send them later when the signal returns.

### Parts of routes buses leave out

Some departures have no time because tracking found that the bus left out
the stretch of the route the stop lies on (`skipped`). Since November 29,
2026, our script also measures, from the bus locations alone, which roads
the buses really drive, and compares them with the route maps (the shapes)
in the schedule file. This is measurement only. It changes no time we
publish, and any change to how a stop is timed waits for Island Transit's
answer.

For each route and stop, the script counts the trips tracked past the stop
and the trips that skipped it, and keeps which trips and days those were. It
also asks a plainer question of every trip: did the bus come within 100
meters (about 330 feet) of the stop's place on the route map? It looks at
each location and at the straight line between two locations in a row sent
at most 120 seconds apart. When tracking says a stop was skipped but the bus
came that close, the stop lies at the edge of a stretch the bus left out,
and the bus most likely passed it. When a stop got a time but the bus never
came that close, the time was drawn across a stretch the bus left out.

To compare the roads, the script cuts each route map into pieces 100 meters
long and looks at each trip's locations, from the first to the last report
tracking used for the trip. A piece counts as driven when a location lies
within 50 meters (about 160 feet) of it with the bus heading the map's way
(or standing still), or when two locations in a row lie on the map either
side of it and the distance between them along the map is one a bus could
drive in that time, not much longer than the straight line. The script
follows the trip in time order and keeps the longest run of locations that
moves forward along the map. A location the map passes in the bus's
direction, but at another point of the trip, counts as driven out of order.
A location heading against the map counts as driven the other way. A piece
the bus was seen before and after, but did not pass, counts as not driven.
Pieces before the first and after the last piece driven, and pieces near a
silence of more than 120 seconds, count as unseen and are left out.

Over every day, each piece gets a class from the trips that saw it: driven
when 90% or more drove it in order, not driven when 10% or fewer drove it
at all, out of order or the other way when half or more did that, and
"varies" otherwise. Runs of 200 meters or more of one class are listed as
stretches, with the stops inside, the stops on either side, what each trip
did, and whether 90% or more of the trips did the same. The script also
marks the pieces where the map draws the same road twice (it lies within 50
meters of another part of the same map at least 300 meters along away), and
counts the locations more than 100 meters from the trip's map, in squares
250 meters wide, with whether any route map of the day passes there.

Over the 8 service days from November 19 to 27, 2026 (Thanksgiving left
out), 506 timepoint departures were untimed as skipped. In 160 of them the
bus came within 100 meters of the stop. Nine stops were skipped on 90% or
more of the trips tracked past them. On route 2C, no bus drove the south
loop past Tyee Store, Garrison Rd, Eagle Ridge Dr and S Bayside Rd, about
10.8 km (6.7 miles) of the map, on any of 101 trips, and the loop at Russell
Rd and Sunrise Blvd (5.4 km) was left out on 100 of them. On route 1C no bus
came within 100 meters of Cama Beach on 102 trips (3.7 km of map never
driven), and the Russell Rd loop (8.8 km) was never driven. Both Camano
routes leave out the last 3.9 km of their maps, past Arrowhead Rd at Camano
Center and Chick Rd. On route 9 no bus drove the last 2 km of the map, past
Barrington Dr at Post Office, SE Ireland St and Midway Blvd, on any of 55
trips, and route 1 leaves out the same streets on its way into Harbor
Station. On route 60 northbound, the map runs down Maxwelton Rd near Castle
Park, back up and down again, while buses drive the road once. The buses
came within 100 meters of Castle Park and of South Whidbey High School on
174 of 177 trips, so the 88 departures at the high school that tracking
calls skipped were most likely served. Leaving Clinton, only 22 of 152
northbound route 60 trips drove the 1.2 km past Central Ave at Berg Rd and
the Humphrey Road Park & Ride. These patterns were the same on every trip,
except where noted. Buses ran the loops in the map's order: only 0.2 km of
all the maps was driven out of order, and one stretch of 1.3 km on 1C was
driven the other way on 71 of 86 trips. In 73 departures at timepoints, a
stop got a time though the bus never came within 100 meters of it, most at
the on-request stop Troxell at Monkey Hill Rd on route 411W (24) and on
route 9 (24).

Island Transit's own service guides of September 27, 2026 explain most of
these stretches. The 2C south loop, Cama Beach, the Russell Rd loops,
Arrowhead Rd on Camano, and Troxell Rd at Monkey Hill Rd on 411W and route 4
are served on request: a rider calls ahead, and otherwise the bus goes
straight on. Of the 346 skipped timepoint departures where the bus never
came near the stop, 312 are at stops like these. The guide prints route 9's
Barrington Dr at Post Office and SE Ireland St as regular stops, so those
remain a question for Island Transit. These figures were measured before the
changes of section 3 made on the same day, which now leave on-request stops
nobody asked for out of the counts, drop times the bus never came near, and
time the stops it passed.

Two roads closer than 50 meters cannot be told apart, and a map can sit a
little off the road. The time window comes from tracking, so a bus that left
the map for good before the end of its trip is unseen after it stopped being
tracked.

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
| GPS glitches | Positions left out before tracking because the bus would have had to jump somewhere and back faster than 130 km/h (section 3), and impossible jumps that were kept because there was no jump back (unresolved) |
| Off-route positions | Positions more than 100 meters (about 330 feet) from the trip's shape, divided by the positions tracked along that shape |
| Jitter | Displacement while the bus is stationary at a terminal: 95th percentile, meters |
| Clock anomalies | Vehicle timestamps in the future or going backwards |
| Prediction error | Predicted minus inferred actual arrival at 1, 2, 5, 10, 15 and 30 minutes ahead: bias, typical miss (median absolute error), mean absolute error, share within 60 s, and the number off by more than 30 minutes |

We measure position age at the first fetch that returned a given position.
Our tables can hold the same position twice, because a failed fetch in
between splits it into two rows, so we count each position once, by vehicle
and vehicle timestamp, at the first fetch that returned it. Positions that
stray off the route are counted only while a bus is being tracked along its
trip's shape, using the trip tracks (`trip-tracks`). Positions reported
before tracking began or after the bus reached the end of the line were
never compared with the shape, so they are in neither the count nor the
total.

To measure prediction error, we take each stop time we observed and compare
it with the prediction the feed was publishing a given number of minutes
earlier. A prediction counts as still published until 30 seconds after the
last fetch that returned it. The feed sends no `start_date`, which can leave
a prediction on the wrong day. For example, on November 19, 2026, about 1 to
2% of the predictions made 1 to 5 minutes ahead carried a clock time on the
next day. We count those as "dated another day" and leave them out of the
error figures.

Some predictions that do fall on the right day are still off by hours. On
November 20, 2026, about 2% of the predictions made 5 minutes ahead were off
by more than 30 minutes, and a few by 15 hours. They stay in the figures and
we count them. A handful of values that large pulls the mean far away from
what a rider would usually see: that day the mean miss was 9.2 minutes and
the typical miss, the median, was 2.4 minutes. So we report both, and the
site shows the typical miss. Since November 27, 2026, we also keep 20
points that split each day's predictions into twenty equal groups (the
2.5th, 7.5th and so on up to the 97.5th percentile of the miss). The site
draws them as 20 dots, so a reader can see what happened to 20 buses the
feed said were 5 minutes away.

Jitter tells us how much a parked bus's GPS position wanders. We look for a
dwell, which is 3 or more reports in a row from one vehicle, each moving
slower than 0.5 m/s (about 1 mph), within 150 meters (about 490 feet) of a
trip's first or last stop, and no more than 120 seconds apart. Jitter is the
distance of each report from the middle (median) position of its dwell.
Speed is whatever the vehicle itself reports.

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
| Minutes filled by the standby | Clock minutes in which the main collector stored no good answer from a feed and the standby's answer was used instead, counted for each feed (since November 28, 2026) |
| Latency | Response time: median and 95th percentile |
| Trip-update refresh | Of all pairs of consecutive 20-second fetches that both listed a trip, the share in which that trip's update had changed; and the typical time between the feed's own timestamps on two successive updates of a trip |
| Instrument changes | Dated log of static GTFS versions, collector versions and configuration changes |

The scheduler does not fire exactly on the 20-second mark, and its timing
drifts by a fraction of a second. If slots were cut at fixed clock times, a
tick a little early and the next a little late could land in the same slot
and leave the one between them looking empty. So the slots are centered on
the moment the scheduler usually fires that day, and a fetch belongs to the
day its slot falls in.

Every median and percentile in these files is computed the same way, by
straight-line interpolation between the two nearest values, so the median of
an even number of values is the average of the middle two.

### What the official validators say

Besides our own measures, we run the two checkers that MobilityData, the
nonprofit that looks after the GTFS standards, publishes for anyone to use
(MobilityData, GTFS Validator; MobilityData, GTFS Realtime Validator).
Its schedule validator reads each new version of Passio's schedule files
once, the first time we use that version, and lists every rule of the
standard the files break, from errors (a rule that must hold) to warnings
and notes. Its realtime validator reads one hour of the live feed each week:
every vehicle position and trip update we saved from 10 to 11 AM Pacific on
the latest weekday, in order, against the schedule we used that day. We keep
only what each found: the rule, how serious it is and how often it fired.
On the schedule of November 19, 2026, the schedule validator found 22
errors, all of one kind: a stop time whose arrival comes before the
departure from the stop before it. Our automatic data check (tier 2) raises
an error the validators find in a new schedule or a new week that they did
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

The feed tells us where a bus is, but never when it reached a stop, so our
script figures out stop times in five steps.

First, the script places each stop on the trip's shape, the line the route
follows on a map. A shape can pass the same stop more than once, on loops or
out-and-back roads, so every pass within 150 meters (about 490 feet) counts
as a candidate, and the script picks the placements that keep the stops in
order while keeping them as close to the shape as possible overall. Before
doing that, it fixes any stretch where the map line doubles back on itself,
drawing the same piece of road forward, backward and forward again, by
keeping just one copy. Passio's route 1C shapes repeat every segment this
way, which made them about 21 km (13 miles) too long, and we report the
meters removed as a processing error. If a stop cannot be placed in order
within 150 meters (about 490 feet) of the shape, the script marks it
`unplaced` and gives it no time, and each placed stop's distance from the
shape is written beside it.

Before tracking a bus, the script sets aside GPS glitches. It lines up each
bus's positions in time order, whatever trip each one names, and figures out
how fast the bus would have had to go between them. A bus that seems to
travel faster than 130 km/h (about 80 mph) to a spot and then straight back,
to where its positions before and after agree, did not really go there. The
script leaves out that position, or that run of positions if it lasts two
minutes or less. When a bus jumps and never comes back, we can't tell which
side of the jump is wrong, so the script keeps both and counts the jump as
unresolved. Most unresolved jumps are a position whose time stamp is a few
seconds off, which barely moves a stop time. On November 24, 2026, between
about 5 and 10 in the morning, the feed sent many glitches: our script left
out 22 positions from 12 buses and counted 42 unresolved jumps. On the six
other days to November 25 it left out none.

Second, the script projects each bus position onto the shape to find how far
along the route the bus has traveled. Tracking starts at the first position
within 300 meters (about 1,000 feet) of the start of the shape, because a bus
often shows its next trip's id while it is still finishing the last one. If
there is no such position, tracking starts 2 minutes before the scheduled
departure. It stops when the bus is within 50 meters (about 160 feet) of the
end of the shape, but never before the bus has reached the point where its
arrival at the last stop is timed.

The feed names the trip each bus is on, but the name often changes at the
wrong moment. A bus may show its next trip's id before it reaches the last
stop of the trip it is on, or keep the last trip's id while it waits at the
first stop of the next one, or send no trip id for a while after a driver
logs off. Buses also start the day at the depot between Greenbank and
Coupeville and drive to their first stop, change routes during the day, and
sometimes get a new driver partway along a route. So since November 27,
2026, our script follows each bus, not just each trip id. Each trip also
uses the positions its bus sent under any other trip id, or none, from 30
minutes before the trip's start (or from the end of the bus's previous
trip, if that is later) to 30 minutes after its scheduled end, but never
past the moment the bus left the first stop of its next trip. Tracking still
starts only near the start of the route and stops at its end, so the drive
from the depot and the next trip are not mistaken for this one. When a bus
arrives along the road it will leave by, tracking starts at its position
nearest the first stop, on the visit to the start of the route that ends
closest to the scheduled departure. Each stop time records whether it came
from the trip's own positions or borrowed ones. On November 25, 2026, this
took the last stops our script could not time from 170 of 339 to 43, and
the first stops it saw only after the bus had left from 92 of 341 to 24.

Buses rarely wait exactly where the schedule puts a trip's first or last
stop. At the Clinton ferry terminal they wait in a bay about 50 meters
(about 160 feet) from the stop's mapped point, and at Everett Station about
160 meters (about 520 feet) away, so the 40-meter rule along the shape often
missed them. Since November 28, 2026, when that rule gives no time for a
trip's first departure or last arrival, our script draws a circle of 100
meters (about 330 feet) around the stop. The last arrival is the first
moment, after the trip's other timed stops, that the bus comes inside the
circle, and the first departure is the last moment, before them, that it
leaves the circle. As everywhere else, the script draws a straight line in
time between the two positions on either side, and only when they are at
most 120 seconds apart. Some routes pass their end stop partway along, so the
script skips a crossing the bus could only have made by driving the rest of
the route faster than 35 m/s (about 78 mph), and it does not use the circle
when the stop next to the terminal lies within 200 meters (about 660 feet)
of it. Because the circle is wider than 40 meters, a time taken from it comes
a few seconds early at a last stop and a few seconds late at a first stop.
On the six days from November 20 to 25, 2026, this raised the last stops at
timepoints that we could time from 73.3% to 90.0% and the first stops from
77.6% to 88.0%, while the middle stops stayed at 89.6%. The newly timed last
arrivals were spread around the schedule much like the ones timed before,
and no time timed before changed.

Sometimes a driver changes by changing buses, and then two buses carry one
trip id one after the other. When one bus's positions under the trip's id
end no more than 5 minutes before the other's begin, and within 300 meters
(about 1,000 feet) of that place, our script joins the two and counts the
trip as a relay. A second bus that shows the trip's id while the first is
still driving it is a bus showing the wrong id, and our script leaves it
out as before. From November 19 to 25, 2026, there were two relays, both
before the trip's first departure, so no stop time came from them.

Sometimes a bus runs a whole trip under the wrong name. It may keep one
trip's name through the trips that follow, or show its next trip's name for
the whole of the trip it is on, so the trip it really drove never appears in
the feed. On November 25, 2026, bus 17465 showed one trip from about 3:45 to
6:10 PM while it drove five Camano trips. The feed's predictions still say
which bus is meant to run each trip. Since November 29, 2026, when no
location carries a trip's name, and the feed does not say the trip was
canceled, our script takes each bus the predictions name for it. It uses
that bus's locations from 30 minutes before the trip's start to 30 minutes
after its end, leaving out every location another trip already used, and
follows the bus along the trip's route exactly as it would under the trip's
own name. Those times count only if the bus passed at least 60% of the
trip's stops in order, got at least 90% of the way along the route, spent no
more than a fifth of that stretch off the route or going the wrong way, and
ran no more than 10 minutes early or 30 minutes late at the middle of its
timed stops. Camano routes 1C, 2C, 3C and 411C share roads, and routes 58
and 60 drive the same roads every half hour, so being on the route is not
enough: our script also follows every other trip scheduled near that time,
of any route, over the same locations, and drops the times if any of them
fits about as well (at least the same share of stops, less a tenth, and no
farther from its schedule). Trips are taken in the order they were
scheduled, and a stretch one trip used is not free for the next, so no bit
of driving counts for two trips. These times carry the source
`stale_trip_id`, so every table can show them apart. Over the eight service
days from November 19 to 27, 2026, 64 trips sent nothing under their own
name. The predictions named a bus for 38 of them, and 28 of those passed
every check. Their buses ran about as late on them as on the trips just
before and after: half came within 1.5 minutes of their neighbors, and 23 of
24 within 5 minutes. This timed 158 more departures at timepoints, and the
departures with no time because the trip sent nothing fell from 434 to 239.
The on-time share went from 75.19% to 75.06%, because 99 of the 158 (62.7%)
were on time. Without these times it is the old 75.19%.

Sometimes two pieces of the shape are exactly as close to a position as each
other. This happens when the nearest point is a corner where two pieces meet,
and when the shape draws the same stretch of road out and back. Computers
round the last digits of such a distance in slightly different ways, so the
choice between the two pieces used to depend on which machine ran the script.
Now the script treats distances within one micrometer (a millionth of a
meter, far finer than GPS can tell apart) as equal and takes the piece that
comes first along the route. A position nearest to a corner gets the corner's
own distance along the route, and the script checks the bus's direction
against the piece that leaves the corner. The same rule applies when the
script places stops on the shape, so the same inputs give the same times on
any computer.

Third, the script insists that the bus keep moving forward, so it searches
only a window ahead of the last distance it matched. That is how it copes
with loops and with stops the route visits twice. Sometimes two positions in
a row land on a later part of the shape, within 30 meters (about 100 feet) of
it and heading within 45 degrees of the shape's direction there. When that
happens, the script concludes that the bus left out part of the published
route, such as a loop it only drives on request, and moves tracking forward.
Stops in the stretch the bus left out get no time, and the script marks them
`skipped`.

Fourth, for each stop the script estimates the moment the bus crossed it by
interpolating, that is, by drawing a straight line in time between the
positions just before and just after the stop.

Fifth, it turns those crossings into an arrival and a departure. The arrival
is the first moment the bus is within 40 meters (about 130 feet) of the stop
along the shape, and the departure is the last, the moment the bus gets more
than 40 meters past it. The script never lets distance along the shape go
backwards, so GPS wobble cannot make a bus seem to cross a stop twice. It
also sets aside, and counts, any position more than 100 meters (about 330
feet) from the shape or moving against the route's direction faster than
3 m/s (about 7 mph).

For the on-time figures we use only the timepoints printed in Island
Transit's timetables. Each printed timetable reads in one direction, such as
northbound, and our script first figures out which of Passio's two directions
runs in that order. It then looks for each printed stop name only among the
stops that buses going that way actually serve. This matters because many
stops come in pairs, one on each side of the road, often with the same name.
Until November 27, 2026, our script could pick the stop across the road, and
then the buses that really stop there were never scored. On route 60, four
northbound timepoints had this problem, among them Bayview P&R. Each inferred stop time remembers how far apart in
time its two positions were. If they were more than 120 seconds apart, we
don't trust a straight line across the gap, and we record the stop as not
observed.

Since November 29, 2026, a last check looks at the bus's own path, its
positions and the straight lines between two positions in a row sent at
most 120 seconds apart. First, a stop gets a time from the shape only if the
bus came within 100 meters (about 330 feet) of the stop's place on the
route. A time drawn across a stretch the bus left out, from two positions on
either side of it, is dropped, and the departure counts as not observed
because the bus never came near the stop (`not_near`). Second, a stop that
tracking calls left out, but that the bus passed within 100 meters of, is
timed at the moment the bus passed closest to the point 40 meters past the
stop, as long as that moment falls between the trip's other stop times. This
covers route 60 near South Whidbey High School, where the route map draws
Maxwelton Rd three times and the buses drive it once, and stops at the edge
of a stretch the bus left out. Third, Island Transit's printed guides mark
some timepoint times as served on request: a rider calls ahead, and
otherwise the bus goes straight on. A departure marked that way, within 2
minutes of the printed time, that the bus never came near is not a scheduled
departure at all, because nobody asked for it (`on_request`). The on-time
figures leave it out of every count and count it apart, as they do for a
trip the feed marks canceled. Over the 8 service days to November 27, 2026,
this left out 333 on-request departures, timed 129 departures our script had
called left out (87 at South Whidbey High School), and dropped 41 times the
bus never came near (24 on route 9 in Oak Harbor). The share on time went
from 75.06% to 75.15%.

The table below lists the problems we know about and what we do about each
one.

| Problem | Handling |
|---|---|
| Layovers at terminals | First stop: departure only. Last stop: arrival only. When the 40-meter rule along the shape gives no time there, the moment the bus leaves or enters a circle of 100 meters (about 330 feet) around the stop does |
| Vehicles with no trip | Excluded; counted as over-coverage. Positions that no trip used are counted as between trips, split into deadhead and unassigned (section 2) |
| A trip run under another trip's name | When no location names the trip, the bus the feed's predictions name for it is followed over the locations no other trip used; kept only if it passed the trip's stops in order near the schedule and no other trip fits as well (`stale_trip_id`) |
| Two buses on one trip, one after the other | Joined as a relay when the handover is within 5 minutes and 300 meters (about 1,000 feet); otherwise the bus with more positions is used |
| Trip label changes early or late at a layover | Positions accepted only within the trip's scheduled window ± 30 minutes and on its shape |
| Detours | Positions more than 100 meters (about 330 feet) off the shape are set aside and counted. A stop the bus passed while off the shape gets no time and counts as not observed |
| Parts of the shape not driven | Tracking moves past them once two positions agree; their stops are `skipped`, counted as not observed, unless the bus passed within 100 meters of the stop, which is then timed at its nearest pass (`nearest_` in `report_source`) |
| Stops served on request | A timepoint the printed guide marks with `*` that the bus never came within 100 meters of is not a scheduled departure (`on_request`); left out of every count and counted apart |
| A time drawn across a stretch the bus left out | A stop the bus never came within 100 meters of gets no time (`not_near`), counted as not observed |
| Gaps in positions | No interpolation across more than 120 s |
| Interpolated schedule times | On-time figures use true timepoints only: the stops printed in Island Transit's public timetables for the service period, matched to Passio stops on the same route and in the same direction. Where a route prints separate timetables for weekdays and Saturdays, each day uses the stops of its own timetable. Printed names that cannot be tied to one stop are left out and counted. Scheduled times are Passio's, the schedule the real-time feed follows (`pipeline/gtfs/timepoints.py`, `reference/`, `timepoints/`) |
| Schedule changes daily | Each service day is pinned to the static version in effect that day, and keeps it. If two complete downloads on one day differ, the day gets the version whose scheduled trips the live feed reported |
| A trip the schedule files describe badly | If a trip names a stop that is missing from the schedule, that trip gets no stop times and is counted (`problem` in `trip-tracks`); the rest of the day is unaffected |

We also check the schedule itself against the guides. Island Transit's
service guides print the time each trip is due at each timepoint, and we
copied those times into our repository. Every night our script ties each
printed row to the Passio trip whose times fit it best, stop by stop, and
compares each printed time with Passio's time at that stop, cut to the whole
minute as a printed guide shows it. A weekend timetable is compared with
both the Saturday and the Sunday trips. The result says what share of the
printed times match to the minute and lists the largest differences. When
fewer than 95% match, the nightly checks write a note. A timetable that has
not taken effect yet is compared too, as a preview, with the schedule the
feed follows that day, so a change that Passio has not made yet shows up
there. The guides were read with an automated PDF reader, and a table it
could not read cleanly was left out rather than guessed.

(Code: `pipeline/events/infer.py`, with the circle at terminals in
`_terminal`; following the bus across trip ids and relays:
`pipeline/events/continuity.py`; trips run under another trip's name:
`pipeline/events/stale.py` and `_stale_pass` in `infer.py`, per day by
`scripts/stale_trip_ids.py`; the checks on the bus's own path: `_near_checks`
in `infer.py`, with the on-request times in `pipeline/events/onrequest.py`
and `reference/timetable-times-<date>.csv` (column `note`); the reports either side of a departure we
could not time (`report_before`, `report_after`, read by section 2's "Where
the feed goes quiet"): `bracket` in `infer.py`; GPS glitches: `pipeline/glitch.py`;
shapes, projection and the rule for equal distances:
`pipeline/events/geometry.py`; timepoints: `pipeline/gtfs/timepoints.py`;
printed times: `pipeline/gtfs/printed.py`, `reference/timetable-times-<date>.csv`,
`timepoints/printed-check.json`, a note from `check_printed` in
`scripts/anomaly.py`.)

## 4. On-time performance

A bus's schedule deviation is how far its actual departure from a timepoint
was from the scheduled departure. At the last stop of a trip we use the
arrival instead.

A departure counts as on time if it falls anywhere from 1 minute early to
5 minutes late, with both ends included. This is the window the *Transit
Capacity and Quality of Service Manual*, the standard American handbook on
how good a bus service is, uses for on-time performance (Kittelson &
Associates and others, 2013), though agencies set their own (section 6). An early arrival at the last stop
also counts as on time, because a bus that reaches the end of its line early
has not made anyone miss it. Anything outside that window is early or late.

When we could not figure out a time for a scheduled timepoint, we call it not
observed. We report those separately and never count them as late. The feed
cannot tell a canceled trip apart from one that ran without reporting,
unless an alert or a `CANCELED` flag says so. We look for both every day and
publish the count of canceled trips with the data quality figures. Since
November 27, 2026, a trip the feed says was canceled is left out of the
on-time counts altogether, because a bus that did not run cannot be on time
or late, and the number of its timepoints left out is published. Through
November 20, 2026 the feed had sent no such flag and no alert at all, so a
bus that did not run still looks the same as a bus that did not report.
That is why we always show the on-time figures next to the share of
scheduled departures we actually observed.

The typical deviation we report is the median. Figures for a route over the
last 28 days pool every departure in those days, and leave out any day on
which Island Transit runs no service. When Island Transit brings in a new
timetable, the pooled figures start over on the day it takes effect, so
that stops and times from the old timetable are not mixed with the new one.

The headline share on the home page pools the last 28 days with service,
and since November 27, 2026 it comes with a range. Departures of one trip
are not independent of each other, because a bus that falls behind tends to
stay behind, so we draw whole trips. We make 2,000 new sets of trips, each
as large as the real set and drawn from it at random with repeats allowed,
compute the on-time share of each, and report the middle 95% of those
shares. This is called a bootstrap (Efron and Tibshirani, 1993), and
drawing whole trips rather than single departures is one of the ways
studied for data that come in groups like this (Field and Welsh, 2007). The range says how much the share could
move by chance in which trips happened to run late; it does not cover the
departures we could not time.

### How sure we are

The headline share counts only the departures we could time. Since November
28, 2026, the home page also says how far that share could be off, three
ways, because a figure can be wrong for different reasons.

The first is chance, which the range above covers: the days we have are a
sample of how the buses run, and a different set of days would give a
slightly different share.

The second is the departures we missed. When our script can't time a
departure, it records why: the feed went quiet around the stop (`gap`), the
bus left out that part of the route (`skipped`), the bus stopped reporting
before it got there (`not_reached`), the trip sent nothing at all
(`no_reports`), or the bus was already past the stop when it first
reported (`past_when_first_seen`), or, since November 29, 2026, the bus
never came within 100 meters of the stop (`not_near`). The home page shows these counts, and
the Data quality page follows each one over time. A missed departure is
like a person who didn't answer a survey. If the buses we missed ran just
like the ones we timed, the headline is fair. If they ran differently, for
example because tracking fails more often on late evening trips, it is not.
So we also give a weighted share, the way surveys adjust for people who
didn't answer (Little and Rubin, 2019; Kalton and Flores-Cervantes, 2003).
We sort every scheduled departure into a group by its route, the time of
day it was due (before 7 AM, 7 to 9 AM, 9 AM to 3 PM, 3 to 6 PM, and from
6 PM) and its place in the trip (first stop, last stop, or one in between).
Within each group, each timed departure stands in for the ones we missed,
so it counts as many times as the group's scheduled departures divided by
its timed ones. The weighted share is the sum over groups of scheduled
departures times the group's on-time share among timed departures, divided
by all scheduled departures. A group with fewer than 10 timed departures is
too small to stand in for anything, so it is merged with the other small
groups of its route and time of day, then of its route, then with
everything left over. We show the weighted share only while every weight
stays under 10, meaning no timed departure stands in for ten or more. Its
range comes from the same resampling of whole trips as the headline's,
with the weights figured again in each new set. This share still
assumes that, within a group, the buses we missed ran like the ones we
timed.

The third is the worst case, which assumes nothing about the departures we
missed (Manski, 2003). If every one of them had been late, the on-time share
of all scheduled departures would be the on-time departures divided by
scheduled departures. If every one had been on time, it would be the
on-time departures plus the missed ones, divided by scheduled departures.
The true share of scheduled departures that left on time lies somewhere in
that range, whatever the missed buses did. The headline and the weighted
share both fall inside it.


(Code: `pipeline/events/ontime.py`; the 28-day route tables are built by
`pipeline/events/routes.py`; the headline and its range by
`pipeline/periods.py`, `trip_interval`; the reasons, the worst-case range
and the weighted share by `untimed_block`, `bounds` and `adjusted` in the
same file, from `untimed`, `by_cell` and `by_trip_cell` in the on-time day
files. The publishing rule I8 recomputes the worst-case range and the
weighted share from the day files.)

### Running late and the ferry terminals

Since November 28, 2026, the home page names what ran clearly worse than
the system as a whole over the same 28 days with service as the headline.
We look at each route and at each of the five times of day used above
(before 7 AM, 7 to 9 AM, 9 AM to 3 PM, 3 to 6 PM, and from 6 PM). Each
needs at least 10 timed departures. For each one we find a range for its
on-time share the same way as for the headline, by drawing its whole trips
2,000 times. A route or time of day is named only when the top of that
range is still below the system's share, so chance alone is unlikely to
explain the difference. We name at most three, lowest share first, and
when none qualifies the page says that nothing ran clearly worse than
usual. A route can be named and so can the time of day when most of its
trips run. Because the system's share includes the group being compared,
this test leans toward naming nothing.

The ferry terminals are the stops at Clinton (for the Mukilteo ferry) and
at Coupeville (for the Port Townsend ferry), listed with the bus routes
that serve them in `reference/ferry-terminals.csv`. On each terminal's
stop page we give the share of the buses we timed there that were on time
over the same 28 days, by the headline's rule: at a route's last stop we
time the arrival, and arriving early counts as on time; elsewhere we time
the departure. We do not yet check whether a bus met a particular sailing.

The line under the headline counts the whole archive: the first day we
have, the days with service since then, and the departures we have timed.

(Code: `pipeline/periods.py`, `running_late`, `pick_late`, `ferry_block`
and `since`, from `by_trip_cell` and `by_route_stop` in the on-time day
files; output `ontime/highlights.json` and `since` in
`ontime/headline.json`. The publishing rule I8 recomputes every count from
the day files and checks the choice of the routes and times named.)

## 5. Validation

Three checks back up the inferred times and the on-time figures.

Check 1 is the field check. We time arrivals and departures in person, using
a clock synced to the network, and compare those times with ours. We report
the bias (whether our times tend to run early or late), the mean absolute
error (the average size of the difference), and the share within 30 and 60
seconds. The target is a mean absolute error of 30 seconds or less, and we
judge it only once at least five moments have been timed. It is a
spot check of whether the tracking matches what happens on the street, and
so far we have only timed route 60, the route we ride. That means it does
not yet cover other routes, departures after a bus has waited at a
timepoint, or departures from a terminal. Checks 2 and 3 cover every route
every day.

Check 2 asks whether our stop times agree with the stop sequence the feed
itself reports (`current_stop_sequence`). Check 3 asks whether any travel
time between stops runs backwards or implies an impossible speed without a
good explanation.

Every night our script scores check 1 against the timed observations. We
time the same moments our method looks for: the bus coming within 40 meters
(about 130 feet) of the stop, and the bus getting more than 40 meters past
it. Riding on board, it is often easier to note the moment the bus is level
with the stop, and we compare that with the midpoint of our inferred arrival
and departure. The script matches each timed moment to our stop time for
the same service date, trip and stop, and each difference is our time minus
the timed one. A loop trip visits its terminal twice, so there the script
uses whichever visit is nearer in time to the timed moment. When we have no inferred time for a timed moment, we count it
but don't score it.

Checks 2 and 3 also run every night, and their results go into each day's
on-time file.

For check 2, it helps to know that `current_stop_sequence` names the stop a
bus is heading for. When the bus passes stop k, that number changes to k + 1
somewhere between the last report showing k or less and the first report
showing more. Our departure time agrees with the feed if it falls inside
that interval, widened by 30 seconds on each side. We leave out first and
last stops. For example, on November 19, 2026, 95% of 2,902 inferred
departures agreed, and the first report naming the next stop came a median
of 3.8 seconds after our departure time.

For check 3, our times along a trip, from the departure at one stop to the
arrival at the next, must never run backwards or imply a speed above
35 m/s (about 78 mph). We don't measure segments across a stretch the bus
left out. On November 19, 2026, none ran backwards, and 29 of 5,919 went
faster than 35 m/s. Every one of those fell within a single 16 to 40 second
gap between reports on a fast road, where the projection can jump ahead as
far as the 35 m/s search limit allows. The day file lists the fastest ones.

Each night our script also looks for a route whose buses run a steady few
minutes off the timetable all along their trips. For each trip with at
least four timed stops, it takes the middle value of how late or early the
bus was and how widely that varied. A bus held up by traffic gets later as
it goes, so its lateness varies. A bus that keeps the timetable's pace but
four or more minutes from its clock times, varying by less than a minute,
looks instead like a schedule that is wrong for that day. If half or more
of a route's trips look like that, the day file flags the route. From
November 19 to 25, 2026, no route was flagged.

Before the site is rebuilt each night, a script checks that the published
numbers agree with each other. It adds up every day's counts by route, by
hour and by stop and makes sure each set adds up to the day's total. It makes
sure every percentage is the count it came from divided by its total, that
the daily tables match the day files cell for cell, and that the 28-day
figures on the home and routes pages are the sums of the days they cover. It
looks for missing days, for days made by an older version of our code, and
for a bus timed on two trips at once. For the last three days, it counts the
on-time figures again from the stop times themselves. It also checks that the
comparisons page explains the gap between our two figures exactly (section
6). Our programs write
their new figures to a holding branch first, and the public `data` branch,
which the site and every reader use, moves forward to them only when every
rule passes. If any rule fails, the `data` branch and the site keep the last
figures that passed until the problem is fixed, and the watchdog names the
failed rule. The daily tables and stop times are saved under names that
include a short fingerprint of their contents, so a rebuilt file never
replaces one the `data` branch still points to. Once a week, a fresh
computer rebuilds three past days from their raw files and checks that every
file it makes is the same, byte for byte, as the published one; anyone can
run the same check on any day with one command. These rules check our arithmetic, not the buses: they catch a
number that was added up or copied wrong, but not a stop time that was
inferred wrong. Checks 1, 2 and 3 are there for that.

(Code and files: check 1 is scored by `pipeline/events/field.py` from
`reference/field-observations.csv` into `ontime/field-check.json`, and the
observer's guide is `docs/field-check.md`. Checks 2 and 3 run in
`pipeline/events/validate.py` and are written to `validation` in
`ontime/days/<date>.json`. The publishing rules are I1 to I13 in
`pipeline/invariants.py`; the nightly job runs them over `data-staging` and
`scripts/promote_data.sh` fast-forwards `data` to the checked commit only
when they pass, with their report in `checks/gate.json`. The comparison and
validator jobs run the nine that read only the data branch, I1 to I8 and
I13 (`scripts/light_gate_promote.sh`, `checks/gate-light.json`), with the
code of `main` as it is when they publish, and the site job runs them again before it copies
the data in. Parsed and stop-event files are named by `pipeline/release.py`
(`stop-events-<date>-<first 8 characters of the SHA-256>.parquet`, recorded
as `asset` in the manifests; raw files keep plain names), and
`python -m pipeline.release prune` deletes a file only once neither the new
`data` commit nor the one before it names it, never in a `raw-*` release.
The weekly rebuild is `scripts/reproduce.py`, run by
`.github/workflows/reproduce.yml`, with its result in `checks/reproduce.json`.
`scripts/check_versions.py` makes sure a change to the code behind a number
comes with a new version, so every day is rebuilt with it.)

## 6. Comparisons

Bus agencies define "on time" in different ways, so their published
figures can't be set side by side as they are. Since November 28, 2026, we
compare Island Transit with two other Washington agencies, Skagit Transit
and Intercity Transit. We chose them because they are our neighbors and
because, like Island Transit, they publish their buses' live locations
openly, so we can time their buses with our own method. A longer list from
November 27, with agencies in other states and other countries, could only
set published figures side by side, and most of those agencies publish no
rule or no figure we could use.

### One rule, two figures

Our published figure counts a bus that reaches the last stop of its trip
more than a minute early as on time, because nobody waits for a bus at the
end of its trip. Most agencies count such a bus as early. So when we set
our buses beside another agency's, we count them the way most agencies do:
every timed moment counts alike, and an early arrival at a last stop is
early. Over the 28 days with service behind the home page, the two figures
cover the same departures and differ by exactly the number of those early
arrivals, which each day's on-time file counts. Over November 19 to 25,
2026, that was 556 arrivals of 13,095 timed departures: 74.2% on time on
the home page and 70.0% under the stricter count. A check in the publishing
gate makes sure the difference is explained to the last departure.

### Their buses, our method

On Tuesdays and Thursdays around midday (from about 11:15 in the morning
to 1:15 in the afternoon, Pacific time), we read each agency's live bus
locations every 20 seconds for two hours and run them through the same
method we use here: the same stop radius of 40 meters (about 130 feet), the
timepoints the agency's own schedule marks (or every stop if it marks
none), and our on-time rule, with an early arrival at a last stop counted
as early. We keep only a small summary of each sample: the counts for each
trip, the weekday and the hours it covered, and the same share with a stop
radius of 30 and 50 meters (about 100 and 160 feet), to show how much the
radius matters. We keep none of the agency's raw data.

We pool every sample from the last eight weeks before the latest one and
report the share on time with a 95% range. The range comes from resampling
whole trips of all the pooled samples together, 2,000 times, because
departures on one trip are not independent of each other. A sample taken
on a US federal holiday, or on the day before or after one, is left out of
the pool and listed with the reason, because service and traffic on those
days are unlike other weekdays. The first two samples of each agency, on
November 27, 2026, the day after Thanksgiving, were left out this way.

Beside each agency we recount Island Transit over the same weekdays and
the same hours of the day, from the departures scheduled in those hours on
our service days in the same eight weeks, with holidays and the days next
to them left out the same way.

### Their own figures

We also keep each agency's published rule and figure, with its source, and
recount our own departures over the last 28 days with service under that
agency's window (marked R). Intercity Transit counts a bus from on
schedule to 5 minutes late, at published timepoints, and publishes figures
only for single routes. Skagit Transit publishes a figure for all its
routes but does not say what window it uses, so we can't recount under its
rule. When an agency publishes both a window and a figure, we can also turn
its figure into a range under our window (marked B): we assume its buses'
deviations spread out like ours, wider or narrower by a factor of 0.4, 0.5,
0.6, 0.8, 1, 1.25 or 1.6, shift the spread until it gives the agency's own
figure under its own rule, and count how much of it falls inside our
window. Neither of the two Washington agencies publishes both today, so no
row is converted.

These recounts use deviations rounded to the whole second, as the day
files keep them. Rounding can move a departure that was a fraction of a
second outside a limit to just inside it: under our own rule, 15 of 13,095
departures over November 19 to 25, 2026. The recount under our own rule is
therefore made from the counts, not from the rounded deviations.

These comparisons have limits. Two hours on two weekdays a week is a slice
of each agency's service, and the samples miss early mornings, evenings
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

## References

Each source is cited where we use it above. We checked every entry
against its publisher or its official page on November 28, 2026.

- Biemer, P. P. (2010). Total survey error: Design, implementation, and evaluation. *Public Opinion Quarterly* 74(5), 817 to 848. <https://doi.org/10.1093/poq/nfq058>
- Efron, B., and Tibshirani, R. J. (1993). *An Introduction to the Bootstrap*. Monographs on Statistics and Applied Probability 57. New York: Chapman and Hall.
- Field, C. A., and Welsh, A. H. (2007). Bootstrapping clustered data. *Journal of the Royal Statistical Society, Series B* 69(3), 369 to 390. <https://doi.org/10.1111/j.1467-9868.2007.00593.x>
- Firth, D. (1993). Bias reduction of maximum likelihood estimates. *Biometrika* 80(1), 27 to 38. <https://doi.org/10.1093/biomet/80.1.27>
- Groves, R. M., Fowler, F. J., Jr., Couper, M. P., Lepkowski, J. M., Singer, E., and Tourangeau, R. (2009). *Survey Methodology*, 2nd edition. Hoboken, New Jersey: Wiley.
- Kalton, G., and Flores-Cervantes, I. (2003). Weighting methods. *Journal of Official Statistics* 19(2), 81 to 97.
- Kittelson & Associates, Parsons Brinckerhoff, KFH Group, Texas A&M Transportation Institute, and Arup (2013). *Transit Capacity and Quality of Service Manual*, 3rd edition. TCRP Report 165. Washington, D.C.: Transportation Research Board. <https://doi.org/10.17226/24766>
- Little, R. J. A., and Rubin, D. B. (2019). *Statistical Analysis with Missing Data*, 3rd edition. Hoboken, New Jersey: Wiley. <https://doi.org/10.1002/9781119482260>
- Manski, C. F. (2003). *Partial Identification of Probability Distributions*. Springer Series in Statistics. New York: Springer. <https://doi.org/10.1007/b97478>
- MobilityData. GTFS Realtime Reference. <https://gtfs.org/documentation/realtime/reference/>
- MobilityData. GTFS Realtime Validator. <https://github.com/MobilityData/gtfs-realtime-validator>
- MobilityData. GTFS Schedule Reference. <https://gtfs.org/documentation/schedule/reference/>
- MobilityData. GTFS Validator. <https://github.com/MobilityData/gtfs-validator>
