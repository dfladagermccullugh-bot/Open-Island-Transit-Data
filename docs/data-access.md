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
| Which parts of the route maps buses drive | From positions alone, every trip (DQ3, `quality/roads.json`): the 2C south loop, the 1C and 2C Russell Rd loops, Cama Beach, the end of the 1C and 2C maps and the end of route 9's map are never driven; route 60's map draws Maxwelton Rd twice |
| Whether the bus came near a stop | For every tracked trip and stop (DQ3): of 506 untimed `skipped` timepoint departures, the bus came within 100 meters in 160 |

## What our figures still assume

| Assumption | Where it matters | What would settle it |
|---|---|---|
| Tracker clocks and GPS positions are right | Every time we publish | Island Transit's own departure records; timings in person |
| Departure means the bus moved 40 meters (about 130 feet) past the stop, timed by straight-line interpolation between reports up to 120 seconds apart | Every time we publish | The same, plus Passio's answer on how often trackers report |
| The trip a bus is on, where the feed shows another (DQ1, 28 trips) | Trips timed by `stale_trip_id` | Passio, question 2 of November 29 |
| A bus showing a trip is serving it | Every time we publish | Island Transit and Passio on "Not in Service" runs (sent November 29) |
| Whether the 36 trips that sent nothing ran | Untimed `no_reports` | Island Transit's dispatch records (asked November 29) |
| Why trackers go silent at layovers (engine off) | 314 untimed departures | Island Transit and Passio (sent November 29); Davin saw it at the Clinton ferry on November 28 |
| Which schedule is right where the printed guide and the file differ (3.2% of printed times) | The 3.2% | Island Transit (asked November 29) |
| Why whole loops of the 1C, 2C and 9 maps are never driven (on request, seasonal, or old map data) | 346 `skipped` departures where the bus never came near, and the 73 times drawn across a skipped stretch | Island Transit and Passio (sent November 29); the December 4 call (details below) |
| On-request stops (Troxell at Monkey Hill Rd on 411W and route 4) | `skipped` departures there | Island Transit (asked November 28 and 29) |
| The untimed departures behave like the timed ones | The weighted headline only; the worst-case range assumes nothing | Shrinks as the questions above are answered |

## Questions asked

| Sent | To | About | Answer |
|---|---|---|---|
| November 28, 2026 | `info@islandtransit.org` | Trips that send nothing; places the feed goes quiet; stops buses leave out; their own on-time definition; which schedule is official; the right contact | None yet |
| November 28, 2026 | `info@passiotech.com` | Reporting interval and buffering; absent trips; how trip ids switch; missing fields; header time; next-day predictions; the November 18 zip and shape 74560 | None yet |
| November 29, 2026, 01:54 UTC | `support@passiotech.com` (ticket 00449385) | The same nine questions with the DQ1 result (stale trip ids), the validator's E029, the December 27 schedule | Automatic receipt only |
| November 29, 2026, 01:55 UTC | `info@islandtransit.org` | Did the 36 trips run (list attached); printed guide against the schedule file (route 1's 4:05 against 3:55, 411C at Conway); does the file change on December 27 | None yet |
| November 29, 2026, about 03:40 UTC | `support@passiotech.com` | Silences are one bus at a time, mostly at layovers; does the tracker stop with the engine and how long it takes to report again; no stored positions; what the feed shows for a bus run Not in Service; are the 1C, 2C and 9 shapes current | None yet |
| November 29, 2026, about 03:40 UTC | `info@islandtransit.org` | Correction (layovers, not dead zones); engines off at Harbor Station; Not in Service runs and any record of them; how cancellations are announced; route 60 northbound near South Whidbey High School; the 1C, 2C and 9 loops and route map | None yet |

Not asked yet: a few days of Island Transit's own vehicle location or
departure records, to check our times against theirs. That is the single
most useful thing they could give. Ask it in the call or the next message,
not in a fourth email in a row.

## If there is no answer

On Friday, December 4, 2026, Davin calls Island Transit (360-678-7771) and
asks who looks after the Passio data. In the call, in this order: (1) can
they share a few days of their own vehicle location or departure records;
(2) did the 36 trips run, and is there a record of canceled trips; (3) what
the tracker does when a driver switches the bus off or to Not in Service;
(4) whether the route maps for 1C, 2C, 9 and route 60 northbound near the
high school match the roads driven. DQ3 gives the details to ask about
(November 29, from positions alone): on 2C, does any trip drive the south
loop past Tyee Store, Garrison Rd, Eagle Ridge Dr and S Bayside Rd (about
10.8 km of map no bus drove on 101 of 101 trips), or the Russell Rd at
Sunrise Blvd loop; on 1C, is Cama Beach served (no bus came within 100
meters on 102 trips), and the Russell Rd loop; on route 9, do buses drive
Barrington Dr at Post Office, SE Ireland St and Midway Blvd at the end of
the loop (the last 2 km of the map, never driven); on route 60 northbound,
the map runs down Maxwelton Rd, back up and down again near Castle Park,
where buses drive it once; and on 411W, how often the on-request Troxell at
Monkey Hill Rd stop is served.

If that brings nothing by about December 11, a request under Washington's
Public Records Act (RCW 42.56) is the formal route to the same records.
Claude drafts it; Davin decides whether to send it.

## Davin's own observations

Recorded in `docs/field-check.md` ("Notes from riding"). Timings in person
come from route 60 between the Clinton ferry and Langley.
