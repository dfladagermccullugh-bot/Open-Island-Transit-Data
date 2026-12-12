# Field check: timing buses in person

Check 1 of the validation (`docs/methods.md`, section 5): a spot check of
whether the inferred stop times match what happens on the street. The target is a
mean absolute difference of 30 seconds or less between the timed and the
inferred times, judged once at least five moments have been timed. Done on route 60, the route the observer rides; more
timings on any trip can be added at any time.

## Before going out

1. Pick a weekday, one or two timepoints, and a time window of an hour or two.
   A busy hub (Harbor Station, Clinton Ferry Terminal) gives many buses in a
   short time; a quieter through-stop gives cleaner timings.
2. Get a sheet listing every scheduled bus there, with trip ids filled in:

   ```bash
   python -m pipeline.events.field sheet --date 2026-11-23 --stop "Clinton Ferry" --from 07:00 --to 09:00 > sheet.csv
   ```

3. Use a clock that shows seconds and is set from the network, for example a
   phone's clock or time.gov.

## What to time

The method infers two moments for each bus at a stop, and the observer times
the same two:

- `arrive_40m`: the front of the bus comes within 40 meters (about 130
  feet, three bus lengths or half a short block) of the stop on its way in.
- `depart_40m`: the front of the bus is more than 40 meters past the stop on
  its way out.

From on board, or when the 40-meter points are hard to judge, time instead:

- `pass_stop`: the bus is level with the stop. This is compared with the
  midpoint of the inferred arrival and departure.

`time_this` on the sheet says which apply: `departure` at the stop where the
trip starts, `arrival` where it ends, `both` elsewhere. Write times as
`14:03:27` or `2:03:27 pm` (seconds are required). Leave a time blank if you
missed it; use `note` for anything odd (bus did not stop, wrong route sign,
two buses at once).

If a bus comes that is not on the sheet, add a row with the route and time in
`note` and leave `trip_id` blank; it will be reported but not scored.

## Afterwards

Send the filled sheet (a photo is fine) or the CSV. The rows go into
`reference/field-observations.csv`. The nightly job scores them once their
day has been processed and writes `ontime/field-check.json`; results appear
on the site's Trends page (`ontime.html`) under "Field check".

## Notes from riding (not scored)

These are things Davin saw while riding. They have no times to the second,
so the nightly job does not score them, but each one tells us what to look
for in the data.

On Saturday, November 28, 2026, at the Clinton ferry terminal, the route 60
bus due at 4:30 PM (trip 1155520 arriving, then 1155549 leaving northbound)
came about 15 minutes late or more. The route 1 bus due in at 4:20 PM (trip
1155211) came in at about 4:35 PM. Its driver turned the bus fully off, left
it for about 15 minutes, then started it and left on the next trip (1155120,
due out at 4:30 PM). Buses at the ferry wait in a long bus lane before the
terminal stop, often at the back of it, so other buses can pull around them.
We compared both buses with the archive on November 29, once November 28
had been processed. The archive agrees with what Davin saw. The route 60 bus
(bus 17462) reached the ferry at 4:43:43 PM, about 14 minutes late, and left
northbound at 4:44:59 PM, 15 minutes late; Davin had it at "4:45 or later".
The route 1 bus (bus 17429) reached the ferry at 4:27:59 PM, 8 minutes late,
which is earlier than the "about 4:35" Davin remembered. It then stood
still, and its tracker sent nothing for 8 minutes and 53 seconds, from about
4:29 to 4:38:10 PM. It came back while the bus was still standing, about two
and a half minutes before the bus left at 4:40:35 PM, 10 minutes late. That
is the first direct sign that a bus switched off sends no positions, and
that the tracker starts again when the engine does. Because both departures
were timed, this silence hid nothing and is not in the day's list of quiet
spells (`events.quiet` lists only spells that hid an untimed departure).

A few weeks before November 19 (the exact day is not known, so the archive
cannot be checked), a southbound route 60 bus running about 20 minutes late
was told by dispatch at Langley to run to the ferry as "Not in Service". It
kept to its usual road. The feed has no way to say a bus is not in service,
and every position in our archive carries a trip id, so a bus running not in
service may still be shown on its trip. If so, our script would time stops
the bus did not serve. We have asked Island Transit and Passio what the feed
shows in that case.

Buses also run with a trainer on board. That is real service, so those
times are real times. Island Transit's paratransit and on-demand vans do
not appear in this feed; every vehicle we have seen runs fixed routes.

Davin rides route 60 between the Clinton ferry and Langley, so new timings
will come from that stretch, in both directions. They check one corridor,
not the whole system.

### December 11, 2026: the crowding label on route 60 (5:20 PM northbound, trip 1155584)

Davin rode this trip to check the feed's `occupancy_status` against the
riders he could count. Claude read the live feed every 20 seconds while he
rode (bus 17447; times Pacific, from the vehicle reports).

| Time | Where | Riders (Davin) | Feed label |
|---|---|---|---|
| 5:04:04 | Arrives at the Clinton ferry, engine off | 0 | many seats; last report 5:05:18, then silent until 5:11:20 |
| 5:20:08 | Leaves the ferry | 2 | few seats (first report after it moved; many until 5:19:48) |
| 5:26:17 | Stops at Langley Rd at Ken's Korner, 1 boards | 3 | few seats |
| 5:31:42 | Camano Ave at Edgecliff Dr, 1 gets off | 2 | few seats |
| about 5:32:30 | Langley Motel, on request; Davin and the last rider get off by the only door; nobody boards | 0 | few seats |
| 5:32:58–5:54:13 | Downtown Langley (stopped 5:35), Bayview P&R (5:48), Freeland | not known | few seats |
| 5:54:33 | Just past Main St at Maple Ridge, Freeland | not known | many seats |

The same evening, the 5:05 PM route 1 northbound (bus 17472) left the ferry
at about 5:04:45 with about 7 riders; its label read few seats.

What this shows: the label caught the boarding at the ferry at once. It did
not catch the two riders getting off at the Langley Motel request stop: the
bus read few seats for 22 more minutes. We cannot tell whether someone
boarded later in Langley, or whether the label only corrected itself near
the end of the trip. Either way, the label overstated the load of this bus
for at least part of the trip. See `docs/plan-2026-12-10.md`, session 5.
