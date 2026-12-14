"""Properties of the stop-event inference on a loop driven twice by one bus.

``tests/helpers/tracks.py`` ``loops`` draws a loop route whose first and
last stop is the same stop, and one bus that drives it as trip ``T1``, waits
at the terminal, then drives it again as trip ``T2``. The feed may show
``T2``'s id before the bus has finished ``T1`` (bug 1). These properties
hold for every such day (docs/property-tests.md, "Generated bus tracks"):

- each stop is placed at its own place on the loop: the terminal at the
  start for the first stop and at the end for the last stop (bug 2);
- every departure the pipeline times is within one report interval (plus
  5 seconds for GPS noise) of when the bus really left, on both trips, also
  when the next trip's id showed early (bug 1);
- with no silence, every stop of both trips is timed, and the last arrival
  of each trip too;
- no time of ``T1`` is later than when the bus left the terminal as ``T2``:
  a trip never borrows the bus's next run;
- a trip the bus showed only while parked away from the route gets no time,
  and the bus's next run keeps all of its times (bug 34).
"""

from __future__ import annotations

import itertools
import math

import pytest
from hypothesis import given

from pipeline.events.infer import MAX_GAP_S, infer_day
from pipeline.gtfs.zipread import read_zip
from tests.helpers.tracks import DAY, ORIGIN, START_S, Line, Loop, loops

NOISE_S = 5.0
PLACED_M = 40.0  # a stop up to 25 m to the side of a bent line projects this close


def events_of(lp: Loop) -> dict[tuple[str, int], dict]:
    events, _ = infer_day(DAY, read_zip(lp.zip_bytes()), lp.vehicle_rows())
    return {(e["trip_id"], e["stop_sequence"] - 1): e for e in events}


def secs(t) -> float:
    return (t - ORIGIN).total_seconds()


@given(loops())
def test_each_stop_is_placed_at_its_own_place_on_the_loop(lp):
    by = events_of(lp)
    for trip in ("T1", "T2"):
        for i, d in enumerate(lp.stop_at):
            got = by[(trip, i)]["stop_distance_m"]
            assert got is not None and abs(got - d) <= PLACED_M, (trip, i, got, d)


@given(loops(gaps=True))
def test_every_timed_departure_on_both_laps_is_within_one_report_interval(lp):
    by = events_of(lp)
    for trip in ("T1", "T2"):
        for i in range(len(lp.stop_at) - 1):
            e = by[(trip, i)]
            borrowed = trip == "T1" and "borrowed_after" in (e["report_source"] or "")
            if borrowed and not shows_leaving(lp):
                continue  # the known gap: test_a_silence_through_the_next_run_still_borrows_it
            if e["departure_status"] == "observed":
                assert abs(secs(e["departure_time"]) - lp.truth[trip][i]) <= lp.every + NOISE_S, (
                    trip,
                    i,
                    e["report_source"],
                )


@given(loops())
def test_without_silence_every_stop_of_both_trips_is_timed(lp):
    """A trip with no report under its own id cannot be told from the bus's
    other runs, so it is left untimed; T1 is checked when it has one."""
    by = events_of(lp)
    last = len(lp.stop_at) - 1
    for trip in ("T1", "T2"):
        if not any(r[0] == trip for r in lp.reports):
            continue
        for i in range(last):
            assert by[(trip, i)]["departure_status"] == "observed", (trip, i)
        e = by[(trip, last)]
        assert e["arrival_status"] == "observed", trip
        assert abs(secs(e["arrival_time"]) - lp.truth[trip][last]) <= lp.every + NOISE_S, trip


def shows_leaving(lp: Loop) -> bool:
    """T2's own reports show the bus leaving the terminal: two of them, at
    most ``MAX_GAP_S`` apart, on either side of the moment it left. The
    borrowing limit is built on that moment
    (``pipeline/events/continuity.py``, ``trip_window``)."""
    own = sorted(r[1] for r in lp.reports if r[0] == "T2")
    left = lp.truth["T2"][0]
    return any(a <= left < b and b - a <= MAX_GAP_S for a, b in itertools.pairwise(own))


@given(loops(gaps=True))
def test_the_first_trip_never_borrows_the_next_run(lp):
    if not shows_leaving(lp):
        return  # the known gap: test_a_silence_through_the_next_run_still_borrows_it
    by = events_of(lp)
    left = lp.truth["T2"][0]
    for (trip, i), e in by.items():
        if trip != "T1":
            continue
        for k in ("arrival", "departure"):
            if e[f"{k}_time"] is not None:
                assert secs(e[f"{k}_time"]) <= left + NOISE_S, (i, k, e["report_source"])


@given(loops(parked=True))
def test_a_trip_shown_only_while_parked_gets_no_time_and_the_next_run_keeps_its_own(lp):
    by = events_of(lp)
    last = len(lp.stop_at) - 1
    for i in range(last + 1):
        e = by[("T1", i)]
        assert e["arrival_time"] is None and e["departure_time"] is None, (i, e["report_source"])
    for i in range(last):
        e = by[("T2", i)]
        assert e["departure_status"] == "observed", i
        assert abs(secs(e["departure_time"]) - lp.truth["T2"][i]) <= lp.every + NOISE_S, i


def silent_through_the_next_run() -> Loop:
    """A square loop of 1 km sides, at 10 m/s, reports every 10 s with no
    noise. The bus goes silent 15 s before it ends T1 and stays silent
    until 15 s before it ends T2, so T2's own reports never show it leaving
    the terminal; its first report after the silence is 100 m short of the
    terminal, the next one there. Found by the deep profile on December 14, 2026."""
    line = Line([0.0, 1000.0, 1000.0, 0.0, 0.0], [0.0, 0.0, 1000.0, 1000.0, 0.0])
    stop_at = [0.0, 500.0, 1500.0, 2500.0, 4000.0]
    t1 = float(START_S)
    t2 = t1 + 400 + 600  # a 400 s lap, a 600 s layover
    motion = [(t1 - 120, 0.0), (t1, 0.0), (t1 + 400, 4000.0), (t2, 4000.0), (t2 + 400, 8000.0)]
    motion.append((t2 + 520, 8000.0))
    truth = {
        trip: [start + (d + 40) / 10 for d in stop_at[:-1]] + [start + (4000 - 40) / 10]
        for trip, start in (("T1", t1), ("T2", t2))
    }
    sched = {"T1": [t1 + d / 10 for d in stop_at], "T2": [t2 + d / 10 for d in stop_at]}
    lp = Loop(line, stop_at, [0.0] * 5, sched, [], truth, motion, 10, t1 + 400)
    lp.silence = (t1 + 400 - 15, t2 + 400 - 15)
    rt = motion[0][0]
    while rt <= motion[-1][0]:
        if not lp.silence[0] <= rt <= lp.silence[1]:
            x, y = lp.position(lp.along_at(rt))
            lp.reports.append(("T1" if rt < lp.switch else "T2", rt, x, y))
        rt += 10
    return lp


@pytest.mark.xfail(
    strict=True,
    reason="known gap, not fixed under the hold on timing rules: with no own report "
    "showing T2 leave the terminal, T1 borrows up to 30 minutes past its end and "
    "times its last arrival at T2's return (docs/property-tests.md)",
)
def test_a_silence_through_the_next_run_still_borrows_it():
    lp = silent_through_the_next_run()
    assert not shows_leaving(lp)
    e = events_of(lp)[("T1", len(lp.stop_at) - 1)]
    t = e["arrival_time"]
    assert t is None or math.isclose(secs(t), lp.truth["T1"][-1], abs_tol=lp.every + NOISE_S)


def silent_while_waiting_at_the_terminal() -> Loop:
    """Route 9, December 9, 2026, trips 1155610 and 1155614, in miniature: the
    bus waits on the last leg 40 m short of the terminal, its tracker silent
    for 12.5 minutes, then drives the loop. A square of 1 km sides at
    10 m/s, reports every 20 s, no noise."""
    line = Line([0.0, 1000.0, 1000.0, 0.0, 0.0], [0.0, 0.0, 1000.0, 1000.0, 0.0])
    stop_at = [0.0, 500.0, 1500.0, 2500.0, 4000.0]
    t1 = float(START_S)
    motion = [(t1 - 900, -40.0), (t1, -40.0), (t1 + 404, 4000.0), (t1 + 520, 4000.0)]
    truth = {"T1": [t1 + (d + 80) / 10 for d in stop_at[:-1]] + [t1 + 400]}
    sched = {"T1": [t1 + d / 10 for d in stop_at], "T2": [t1 + 3600 + d / 10 for d in stop_at]}
    lp = Loop(line, stop_at, [0.0] * 5, sched, [], truth, motion, 20, t1 + 9999)
    lp.silence = (t1 - 780, t1 - 30)
    rt = motion[0][0]
    while rt <= motion[-1][0]:
        if not lp.silence[0] <= rt <= lp.silence[1]:
            d = lp.along_at(rt)
            lp.reports.append(("T1", rt, *lp.line.point(d % 4000.0)))
        rt += 20
    return lp


@pytest.mark.xfail(
    strict=True,
    reason="known fault, not fixed under the hold on timing rules: after a long "
    "silence at a loop's terminal, the next report is matched to the end of the "
    "loop, tracking stops, and the real run is lost (docs/property-tests.md)",
)
def test_a_long_silence_at_the_loop_terminal_does_not_end_the_trip():
    lp = silent_while_waiting_at_the_terminal()
    by = events_of(lp)
    for i in range(1, len(lp.stop_at) - 1):
        e = by[("T1", i)]
        assert e["departure_status"] == "observed", (i, e["departure_status"])
        assert abs(secs(e["departure_time"]) - lp.truth["T1"][i]) <= lp.every + NOISE_S, i
