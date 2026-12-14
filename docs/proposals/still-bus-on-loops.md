# Proposal: a bus that has not moved has not advanced (loop terminals)

Status: **ready, not applied.** It changes a timing rule, so it waits for
Davin's yes under the hold (CLAUDE.md). Written December 14, 2026.

## The fault

After a long silence, tracking (`pipeline/events/infer.py`, `track`) looks
for the bus up to `MAX_SPEED_MS` times the silence ahead of its last place.
After 13 minutes that is about 27 km. Route 9's loop is 16.6 km, and its
first and last stop are one stop. So a bus that waits at the terminal with
its tracker silent is matched to the end of the loop. Tracking stops, the
run is lost, and the last arrival may be timed at the trip's start.

Checked in the raw positions: route 9, December 9, 2026, trips 1155610
(bus 17467, silent 13 minutes) and 1155614 (17.5 minutes). Details:
`docs/build-notes.md`, "Loop findings".

## The change

`still-bus-on-loops.patch` (one constant and six lines in `track`): when a
report lies within `STILL_M` = 30 m (about 100 feet) of the last tracked
report, the window ahead is `STILL_M`, not `MAX_SPEED_MS` times the time
since. Apply with `git apply docs/proposals/still-bus-on-loops.patch`.

## Before and after

Two replays of all 24 published days from raw, old and new code, the same
clock (`--now 2026-12-14T12:00:00+00:00`). Both gates: 0 problems. The old
replay reproduces the published counts exactly.

| Figure, 23 service days | Before | After |
|---|---|---|
| Scheduled departures | 50,074 | 50,074 |
| Timed | 45,946 | 46,325 (+379) |
| Untimed, "gap" | 1,750 | 1,342 (−408) |
| On time | 34,182 | 34,457 |
| Early | 464 | 458 |
| On-time share of timed | 74.40% | 74.38% |
| Loop trips that lost their run (`scripts/check_loop_runs.py`) | 57 | 29 |
| Of them on route 9 | 30 | 4 |
| Last arrivals more than 10 minutes early on those trips | 15 | 2 |

What changed, row by row (922 stop rows on 187 trips):

- 801 rows are on loop trips: runs that were lost are now timed.
- 99 are first-stop departures on non-loop trips, most about 20 seconds
  earlier. Where the shape passes the stop twice, a standing bus was matched
  to the later pass, so the 100 m circle fallback timed it. Now the main
  rule (40 m past the stop) does.
- 5 first-stop departures that were timed 10 to 22 minutes **early** are
  now untimed, and one (December 10, trip 1155321) moves from 29 minutes
  early to 4 minutes late, timed by the terminal circle. Buses do not leave
  a first stop early, so the old times were most likely false.
- 7 departures at route 7914's second stop move 40 to 70 seconds later: a
  standing bus no longer jumps ahead of where it stands.

## Left after the change

29 loop trips still lose most of their run, 15 of them on route 7920. That
is a different cause, not yet traced.

## If Davin says yes

Tests first (the strict expected failure
`test_a_long_silence_at_the_loop_terminal_does_not_end_the_trip` becomes a
plain test), bump `EVENTS_VERSION`, lines in `docs/decisions.md`,
`docs/methods.md`, `docs/codebook.md` and `docs/corrections.md`, then the
nightly rebuilds every day.
