# Data access: what we know, what we assume, what we have asked

Davin, 2026-11-29: "Data quality is the basis of everything." This file
keeps one list of what the archive proves, what our figures still assume,
and every question put to Island Transit and Passio, with the answers as
they come. Update it in every session that sends a question or gets an
answer, and record answers in `docs/decisions.md` first.

## What the archive proves

| Fact | How we know |
|---|---|
| What the feed said every 20 seconds since November 19, 2026, 21:24 UTC | Every response is stored before parsing, with its SHA-256 and a fetch log; a standby collector fills missed minutes since November 28 |
| Our own outages | The fetch log; none fell inside a quiet spell from November 19 to 27 |
| Our processing gives the same answer every time | Byte-identical replays on two machines (S2, DQ1, DQ2) and the nightly gate |
| Fields the feed never sends | `start_date`, `start_time`, `direction_id`, `current_status`, delays, canceled trips |
| Every position carries a trip id | All 297,219 positions from November 19 to 27; no vehicle appears without one |
| The trackers do not store positions and send them later | Only 1 of those positions reached us more than 2 minutes after its timestamp |
| Silences belong to one bus at a time | No quiet spell had every bus fall silent (DQ2) |
| Which parts of the route maps buses drive | From positions alone, every trip (DQ3, `quality/roads.json`): the 2C south loop, the 1C and 2C Russell Rd loops, Cama Beach, and the end of the 1C and 2C maps are never driven; the end of route 9's map was not driven from November 19 to 27 (a construction detour, Island Transit, December 8) and is driven again from November 30; route 60's map draws Maxwelton Rd twice |
| Which stops are on request, drop only or by appointment | Island Transit's own service guides of September 27, 2026, every legend and note (`reference/service-guide-*-2026-09-27.ocr.md`) |
| Island Transit's own rider alerts, every 5 minutes since December 3, 2026, 3:20 PM Pacific | Each day's fetches are archived in one file (`raw-agency-alerts-D.parquet`), checked against the database's count and digest, and parsed into `agency-alerts-D.parquet`; the Data quality page lists them. Passio's alerts feed stays empty |
| Whether the bus came near a stop | For every tracked trip and stop (DQ3): of 506 untimed `skipped` timepoint departures, the bus came within 100 meters in 160 |

## What our figures still assume

| Assumption | Where it matters | What would settle it |
|---|---|---|
| Tracker clocks and GPS positions are right | Every time we publish | Island Transit's own departure records; timings in person |
| A bus waiting near a first stop, not at its mapped point, has not left | First-stop departures since `events/0.11.0` | **Confirmed by Island Transit, December 11**: the feed shows only the scheduled stop point at layover places; Harbor Station has six bus slips, and Clinton ferry buses wait along about 400 feet (about 120 meters) of bus lane, inside the rule's 160 m circle |
| Departure means the bus moved 40 meters (about 130 feet) past the stop, timed by straight-line interpolation between reports up to 120 seconds apart | Every time we publish | The same, plus Passio's answer on how often trackers report |
| The trip a bus is on, where the feed shows another (DQ1, 28 trips) | Trips timed by `stale_trip_id` | Passio, question 2 of November 29 |
| A bus showing a trip is serving it | Every time we publish | Island Transit and Passio on "Not in Service" runs (sent November 29). Island Transit, December 3 (Nathan Schultz): deadhead runs show on their internal CAD/AVL system, and a run with advance notice gets a logged rider alert. What the public feed shows for such a run is still unknown |
| Whether the 36 trips that sent nothing ran | Untimed `no_reports` | Island Transit's dispatch records (asked November 29). Island Transit, December 3 (Nathan Schultz): dispatch and operations keep a record of canceled and missed trips; he asks for a call first, to understand what we need |
| Why trackers go silent at layovers (engine off) | 314 untimed departures | **Settled by Island Transit, December 3**: buses are powered down during layover or recovery time when there is enough of it, Harbor Station included; on some routes the signal also drops in rural areas. Earlier evidence on November 28: Davin saw a route 1 driver switch the bus off at the Clinton ferry, and the archive shows that bus (17429) silent for 8 minutes 53 seconds while it stood there, back about 2.5 minutes before it left (`docs/field-check.md`) |
| Which schedule is right where the printed guide and the file differ (3.2% of printed times) | The 3.2% | **Settled by Island Transit, December 3**: the schedule file is correct; the changes went on shelter signs, social media and the website, and into the guide of December 27 |
| Why route 9 buses did not drive Barrington Dr at Post Office and SE Ireland St, which the guide prints as regular timepoints (the 1C, 2C, 411W, 4 and 412 stretches are on request, in the guide); those departures are untimed, mostly `gap` (the bus's reports around the stop too far apart), some `not_near`, `no_reports` or `not_reached` | The 120 departures at these two stops on the 6 weekdays November 19 to 27 (0 of 60 timed at each) | **Settled by Island Transit, December 8** (Nathan Schultz): route 9 serves both stops on every trip; a construction detour on Barrington Dr kept buses off them for a time. Our data agree: from November 30, 6 to 10 of 11 departures a day are timed at each. Island Transit (December 9): the detour ran November 16 to 23. Our data showed 0 timed at either stop on November 24, 25 and 27 too; asked again, Island Transit corrected the end date the same evening: the detour ran through November 27, as our data show. A detour rule waits for Davin to lift the hold |
| That an on-request stop the bus never came near was not requested | 333 departures left out as on request since `events/0.9.0` (Davin's decision, November 29) | Island Transit: whether requests are logged, and whether a request is ever missed. Island Transit, December 3 (Nathan Schultz): Cama Beach and Russell Rd at Sunrise Blvd are on request, and the 1C and 2C on-request areas vary trip to trip. December 11 (Nathan Schultz): dispatch records the requests (riders call dispatch or tell the driver); the log would need a records request |
| The untimed departures behave like the timed ones | The weighted headline only; the worst-case range assumes nothing | Shrinks as the questions above are answered |

## Questions asked

| Sent | To | About | Answer |
|---|---|---|---|
| November 28, 2026 | `info@islandtransit.org` | Trips that send nothing; places the feed goes quiet; stops buses leave out; their own on-time definition; which schedule is official; the right contact | December 3, 2026, 21:15 UTC, Nathan Schultz (Associate Transit Planner, `schultz@islandtransit.org`, 360-678-9547), for all four Island Transit notes, in a new thread: he is our contact; canceled and missed trips are logged by dispatch; quiet buses are lost signal or powered down; Cama Beach and Russell Rd at Sunrise Blvd are on request; route 60 serves South Whidbey High School both ways on every trip; on-time is 1 minute early to 5 minutes late, and they would compare figures with ours; the Passio file is official, Trillium is legacy (`docs/decisions.md`, December 3) |
| November 28, 2026 | `info@passiotech.com` | Reporting interval and buffering; absent trips; how trip ids switch; missing fields; header time; next-day predictions; the November 18 zip and shape 74560 | None yet |
| November 29, 2026, 01:54 UTC | `support@passiotech.com` (ticket 00449385) | The same nine questions with the DQ1 result (stale trip ids), the validator's E029, the December 27 schedule | Automatic receipt; then the partial reply of November 30 (next rows) |
| November 29, 2026, 01:55 UTC | `info@islandtransit.org` | Did the 36 trips run (list attached); printed guide against the schedule file (route 1's 4:05 against 3:55, 411C at Conway); does the file change on December 27 | December 3 (Nathan Schultz): the 36 trips need a call first; the schedule file is right where it differs from the guide; the feed shows the new trips from the morning of December 27 |
| November 29, 2026, about 03:40 UTC | `support@passiotech.com` | Silences are one bus at a time, mostly at layovers; does the tracker stop with the engine and how long it takes to report again; no stored positions; what the feed shows for a bus run Not in Service; are the 1C, 2C and 9 shapes current | November 30, 13:32 UTC, Evan Blitzer (Passio support), for the whole ticket: he fixed "timepoints being incorrect and out of order" in the schedule file. That was route 6's departure times at two stops near West Beach (22 trips); arrivals there are still out of order. No other question answered yet. No figure changes (`docs/decisions.md`, November 30) |
| November 29, 2026, about 03:40 UTC | `info@islandtransit.org` | Correction (layovers, not dead zones); engines off at Harbor Station; Not in Service runs and any record of them; how cancellations are announced; route 60 northbound near South Whidbey High School; the 1C, 2C and 9 loops and route map | December 3 (Nathan Schultz): our findings match how they operate; buses are powered down at layovers, Harbor Station included; deadheads show on their CAD/AVL; cancellations go out as rider alerts (social media, text, email); route 60 uses Maxwelton Rd past the school both ways, northbound stop across the street; 1C, 2C and 9 follow their correct paths |
| November 30, 2026, about 15:10 UTC | `support@passiotech.com` (reply to Evan Blitzer) | Thanks; the Norcliffe arrival time still to fix; four short questions: should a bus keep an old trip_id, does the tracker stop with the engine, what the feed shows for Not in Service, when the December 27 schedule is published | November 30, 16:40 UTC: he fixed "all the arrival issues" (4 of the 22 route 6 trips still depart before they arrive at Norcliffe; changes may take up to 24 hours; still so on December 1, 17:06 UTC); the four questions not answered yet |
| December 2, 2026, about 02:25 UTC | `support@passiotech.com` (reply to Evan Blitzer) | Trips 1155450 to 1155453 still depart Norcliffe (178484) a minute before they arrive (checked in that day's file); please pass the four questions to whoever runs the live feed | None yet |
| December 2, 2026, about 02:25 UTC | `info@islandtransit.org` | Short follow-up: who looks after the live data Passio publishes; a few days of their own vehicle location or departure records (for example November 19 to 25) | December 3 (Nathan Schultz): he looks after our questions; their own records not offered yet, to ask in the call |
| December 4, 2026, 21:05 UTC | `schultz@islandtransit.org`, Selene Muldowney-Stratton in copy (reply in his thread) | Email instead of a call (Davin's choice, for the record); four points: did each of the 36 trips on the November 29 list run, get canceled or get missed; a few days of their departure or AVL records and on-time figures (November 19 to 25); their on-time method; route 9 at Barrington Dr at Post Office and SE Ireland St | December 4, 2026, 22:05 UTC (Nathan Schultz): answers to the four items next week; email is fine. He asks where our data points come from. Davin answered at 23:12 UTC: the public GTFS-Realtime feed that Passio publishes, saved every 20 seconds since November 19 and compared with the Passio schedule file |
| December 7, 2026 (received, 17:24 UTC) | From Selene Muldowney-Stratton (Marketing & Public Affairs Officer), forwarding Nathan Schultz; Public Records and Brad Windler in copy | Island Transit's answer on the December 4 items | Requests for CAD/AVL on-time records and cancellation records go through the Public Records Officer (`publicrecords@islandtransit.org`); general questions are still welcome; she asks what the research is for. Nathan suggests signing up for rider alerts and attaches the September guides, in effect until December 26 (`docs/decisions.md`, December 7) |
| December 7, 2026, 20:03 UTC | `muldowney@islandtransit.org`, Nathan Schultz in copy (reply in the thread) | The project's scope (independent, non-commercial, public method and code, a portfolio project, unfunded); the two general questions still open: their on-time method, and route 9 at Barrington Dr at Post Office and SE Ireland St | December 8, 2026, 17:23 UTC (Nathan Schultz): Island Transit measures on-time at arrival at main timepoints; trips with no AVL data or canceled trips "are tracked based on GTFS data and cross-referenced accordingly" (how they count is unclear); route 9 serves both stops on every trip, and a construction detour on Barrington Dr caused the misses (`docs/decisions.md`, December 8) |
| December 7, 2026, 20:04 UTC (new thread) | `publicrecords@islandtransit.org` (Public Records Officer, Jeanie Hines) | Records request under RCW 42.56, November 19 to December 6: the log of canceled and missed trips; on-time reports; an existing CAD/AVL report of timepoint departures for November 19 to 25 only; their written on-time definition; electronic copies; a fee estimate before work starts | December 8, 2026, 23:45 UTC (Jeanie Hines): acknowledged, with all four items as asked; responsive documents or a status report on or before December 22, 2026; no fee or estimate named yet |
| December 9, 2026, 00:24 UTC (sent at Davin's request) | `schultz@islandtransit.org`, Selene Muldowney-Stratton in copy (reply in his thread) | Thanks; two one-line questions: how a trip with no AVL data counts (on time, late, or left out); the start and end dates of the Barrington Dr detour on route 9 | December 9, 2026, 18:57 UTC (Nathan Schultz): to his best understanding, trips with no AVL data are left out of their on-time figure; the detour ran November 16 to 23, 2026. Our data show buses off both stops through November 27 (`docs/decisions.md`, December 9) |
| December 9, 2026, about 22:27 UTC (sent at Davin's request) | `schultz@islandtransit.org`, Selene Muldowney-Stratton in copy (reply in his thread) | One line: our data show route 9 buses still missed both stops on November 24, 25 and 27 and served them again from November 30; did the detour run through November 27? | Sent December 9, 2026, about 22:27 UTC (at Davin's request). Answered December 9, 22:35 UTC (Nathan Schultz): "you are correct till 11/27/2026" |
| December 10, 2026, 02:17 UTC (sent at Davin's request, in his thread) | `schultz@islandtransit.org`, Selene Muldowney-Stratton in copy | Which day has no service when a holiday falls on a weekend (the website says "the holidays or the days of observance"): July 5, December 24 and December 31, 2027, for July 4, December 25, 2027 and January 1, 2028 | December 10, 2026, 02:54 UTC (Nathan Schultz): no service only on the holiday itself, never on a weekday in its place; he listed the same six holidays |
| December 11, 2026, 01:45 UTC (sent at Davin's request, in his thread) | `schultz@islandtransit.org`, Selene Muldowney-Stratton in copy | Thanks for the holiday answer and the detour dates; five one-line questions: may a bus leave a timepoint early at some stops (NAS Whidbey shuttles, Route 60 at Clinton Park & Ride before the ferry); where buses wait at Harbor Station and the Clinton and Coupeville ferry terminals; Route 60 on Maxwelton Rd near Castle Park and the "st" mark at Clinton Park & Ride; whether canceled or missed trips are posted in the rider alerts, naming the trip or the route; whether on-request stop requests are logged | December 11, 2026, 14:39 UTC (Nathan Schultz): buses may not leave a timepoint early, and the cases we saw go to Operations for correction; Harbor Station has six bus slips, and at the Clinton ferry buses wait along about 400 feet (about 120 meters) of bus lane; Route 60 uses the same stretch of Maxwelton Rd both ways; no "st" mark is known (the guide marks some Clinton P&R times "H": those trips skip Humphrey Rd P&R); canceled trips and missed parts of trips are posted as rider alerts by route, with the start time when needed; dispatch records on-request requests (`docs/decisions.md`, December 11) |

Asked on December 2, 2026: a few days of Island Transit's own vehicle
location or departure records, to check our times against theirs. That is
still the single most useful thing they could give. Nathan Schultz did not
answer it in writing; asked again by email on December 4.

## Follow-up with Nathan Schultz (by email, not a call)

Nathan Schultz (Associate Transit Planner, 360-678-9547) asked on December
3, 2026 for a call, or a few times that suit, before he checks the 36
trips. Davin chose email instead (December 4), so every answer is on record.
The email of December 4 asked items 1 to 4 below. Items 1, 2 and 5 went to
the public records request (December 7); 3 and 4 were answered on December
8 and 9. Items 6 and 7 were asked on December 11, with two questions from
the first-stop check (early departures, layover places). The full list, as prepared for the
call:

1. The 36 trips (`trips-with-no-locations-2026-11-19-to-27.csv`): what we
   need is whether each ran, from dispatch's log of canceled and missed
   trips.
2. Their own records: a few days of vehicle locations or departure times
   (for example November 19 to 25), and whether their on-time figures for
   the same days can be compared with ours (he offered).
3. Route 9: over 13 service days through December 2, only 29 of 93
   departures at Barrington Dr at Post Office and 28 of 93 at SE Ireland
   St were timed, against 73 or 74 of 93 at every other route 9
   timepoint (printed as regular timepoints at :40 and :41; buses mostly
   return from Erie St at Walmart along the start of the route). He says
   route 9 follows its published path.
4. Their on-time method, so the figures can be compared: departure or
   arrival, which stops, how they treat trips with no AVL data and
   canceled trips, and by route and day or by month.
5. November 30 and December 1: 17 and 14 trips sent nothing under their
   own id (64 over the 9 days November 19 to 27). Were trips canceled
   those days?
6. Route 60: our data agree that buses serve South Whidbey High School on
   every trip (282 of 283 and 274 of 275 tracked trips). Only the route
   shape is in question: it runs down Maxwelton Rd twice near Castle Park.
   Also what the `st` mark on the first four Clinton Park & Ride times
   means.
7. Whether on-request calls are logged, and whether the public feed shows
   anything for a Not in Service run. The feed's alert channel has been
   empty since November 19, so cancellations never reach it. Since December
   3 we archive Island Transit's own rider alerts (Simplify Transit): is
   every canceled or missed trip posted there, and does an alert name the
   trip, or only the route? Their first alerts were three holiday-parade
   detours on routes 1 and 60, naming routes only.

Island Transit chose the formal route on December 7: its own records
(canceled and missed trips, CAD/AVL, on-time reports) come only through a
request under Washington's Public Records Act (RCW 42.56) to the Public
Records Officer, Jeanie Hines (`publicrecords@islandtransit.org`,
360-678-7771; form and policy on islandtransit.org, "Public Records
Requests"). The policy promises a first response within five business days;
copies carry fees from a published schedule, so the request asks for an
estimate first. Items 3 and 4 of the list above (their on-time method,
route 9) are general questions and stay with Nathan. Davin sent the
request and a reply to Selene on December 7 at 20:03 UTC.

Answers of December 8: Nathan Schultz answered items 3 and 4. Island
Transit measures on-time at arrival at main timepoints (we measure the
departure), and route 9 serves both Oak Harbor stops on every trip; a
construction detour on Barrington Dr caused the misses. The Public Records
Officer acknowledged the request and expects records or a status report by
December 22, 2026. Items 1 and 2 wait for those records.

Answers of December 9: Nathan Schultz wrote that, to his best
understanding, trips with no AVL data are left out of their on-time
figure, as untimed departures are left out of ours. He gave the detour's
dates as November 16 to 23. Our data show buses off both stops through
November 27, so a one-line follow-up, sent the same evening, asked whether the detour
ran through November 27. He answered within the hour: it did. The detour
ran from November 16 through November 27, 2026.

Answer of December 10: Nathan Schultz wrote that service stops only on the
day of the holiday itself: New Year's Day, Memorial Day, Labor Day,
Thanksgiving Day, Christmas Day and the Fourth of July. No weekday is taken
off in place of a holiday that falls on a weekend, so
`reference/no-service-days.csv` needs no extra rows.

## Davin's own observations

Recorded in `docs/field-check.md` ("Notes from riding"). Timings in person
come from route 60 between the Clinton ferry and Langley.
