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

from pipeline.events.geometry import Shape
from pipeline.events.infer import MAX_GAP_S, _start_visit, infer_day, track
from pipeline.gtfs.zipread import read_zip
from tests.helpers.tracks import DAY, ORIGIN, START_S, Line, Loop, latlon, loops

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


def silent_while_waiting_at_the_terminal(wakes: float = 30.0) -> Loop:
    """Route 9, December 9, 2026, trips 1155610 and 1155614, in miniature: the
    bus waits on the last leg 40 m short of the terminal, its tracker silent
    for 12.5 minutes, then drives the loop. A square of 1 km sides at
    10 m/s, reports every 20 s, no noise. The tracker wakes ``wakes``
    seconds before the bus leaves."""
    line = Line([0.0, 1000.0, 1000.0, 0.0, 0.0], [0.0, 0.0, 1000.0, 1000.0, 0.0])
    stop_at = [0.0, 500.0, 1500.0, 2500.0, 4000.0]
    t1 = float(START_S)
    motion = [(t1 - 900, -40.0), (t1, -40.0), (t1 + 404, 4000.0), (t1 + 520, 4000.0)]
    truth = {"T1": [t1 + (d + 80) / 10 for d in stop_at[:-1]] + [t1 + 400]}
    sched = {"T1": [t1 + d / 10 for d in stop_at], "T2": [t1 + 3600 + d / 10 for d in stop_at]}
    lp = Loop(line, stop_at, [0.0] * 5, sched, [], truth, motion, 20, t1 + 9999)
    lp.silence = (t1 - 780, t1 - wakes)
    rt = motion[0][0]
    while rt <= motion[-1][0]:
        if not lp.silence[0] <= rt <= lp.silence[1]:
            d = lp.along_at(rt)
            lp.reports.append(("T1", rt, *lp.line.point(d % 4000.0)))
        rt += 20
    return lp


def test_a_long_silence_at_the_loop_terminal_does_not_end_the_trip():
    """Fixed in events/0.12.0 (STILL_M): a bus that has not moved has not
    advanced, so the report after the silence stays at the start of the loop.
    Waking 90 s early, the bus sends four reports from the same place before
    it leaves: they all fit a jump to the end of the loop, so the jump check
    of events/0.13.0 alone would accept it."""
    for wakes in (30.0, 90.0):
        lp = silent_while_waiting_at_the_terminal(wakes)
        by = events_of(lp)
        for i in range(1, len(lp.stop_at) - 1):
            e = by[("T1", i)]
            assert e["departure_status"] == "observed", (wakes, i, e["departure_status"])
            assert abs(secs(e["departure_time"]) - lp.truth["T1"][i]) <= lp.every + NOISE_S, i


# Loops whose first and last stretch share one road (route 7920): the shape
# leaves the terminal east along a 400 m stem, drives a 1 km square, and
# comes back along the stem's other lane, 4 m to the side. A report on the
# way out that GPS noise puts 3 m toward the other lane lies nearer the end
# of the shape than the start.
STEM = Line(
    [0.0, 400.0, 1400.0, 1400.0, 400.0, 400.0, 0.0], [0.0, 0.0, 0.0, 1000.0, 1000.0, 4.0, 4.0]
)
STEM_STOPS = [0.0, 900.0, 1900.0, 2900.0, 3900.0, STEM.length]


def stem_loop(leaves: float, reports_at: list[float], speed: float = 10.0) -> Loop:
    """One lap of ``STEM`` as trip T1, scheduled at ``START_S``: the bus
    waits at the terminal, leaves at ``leaves`` at ``speed`` and waits at the
    terminal again after the lap. Reports at ``reports_at``, none in
    between; no noise but the 3 m drift on the way out."""
    lap = STEM.length
    sched = {
        "T1": [START_S + d / 10 for d in STEM_STOPS],
        "T2": [START_S + 7200 + d / 10 for d in STEM_STOPS],
    }
    end = leaves + lap / speed
    motion = [(reports_at[0] - 1, 0.0), (leaves, 0.0), (end, lap), (end + 600, lap)]
    truth = {"T1": [leaves + (d + 40) / speed for d in STEM_STOPS[:-1]] + [end - 40 / speed]}
    lp = Loop(STEM, STEM_STOPS, [0.0] * len(STEM_STOPS), sched, [], truth, motion, 20, 1e9)
    for rt in reports_at:
        d = lp.along_at(rt)
        x, y = STEM.point(d)
        lp.reports.append(("T1", rt, x, y + 3.0 if d < 400 else y))
    return lp


def test_a_long_silence_then_a_report_on_the_shared_stem_keeps_the_trip():
    """Route 7920, November 24, 2026, trip 1155275, in miniature: the bus
    waits at the terminal, falls silent 21 minutes, and its first report
    after the silence, 300 m out, lies nearer the shape's end than its
    start. Fixed in events/0.13.0 (a jump past half the loop needs the next
    reports to follow it)."""
    s = float(START_S)
    at = [s - 300 + 20 * k for k in range(14)] + [s + 1000 + 20 * k for k in range(30)]
    lp = stem_loop(s + 970, at)
    events, trips = infer_day(DAY, read_zip(lp.zip_bytes()), lp.vehicle_rows())
    by = {(e["trip_id"], e["stop_sequence"] - 1): e for e in events}
    last = len(STEM_STOPS) - 1
    for i in range(1, last):
        e = by[("T1", i)]
        assert e["departure_status"] == "observed", (i, e["departure_status"])
        assert abs(secs(e["departure_time"]) - lp.truth["T1"][i]) <= lp.every + NOISE_S, i
    e = by[("T1", last)]
    assert e["arrival_status"] == "observed", e["arrival_status"]
    t1 = next(t for t in trips if t["trip_id"] == "T1")
    assert t1["off_shape_reports"] <= 1, t1["off_shape_reports"]  # the jump refused


def test_a_first_report_past_the_terminal_on_the_shared_stem_starts_the_trip():
    """Route 7920, December 6, 2026, trip 1155261, in miniature: the trip's
    first report is 360 m out, on the stem the bus will come back along;
    then the whole lap and back into the terminal. Tracking used to start
    at that return. Fixed in events/0.13.0 (a visit to the start zone after
    half a lap is the trip's end)."""
    s = float(START_S)
    lp = stem_loop(s, [s + 36 + 20 * k for k in range(33)])
    events, trips = infer_day(DAY, read_zip(lp.zip_bytes()), lp.vehicle_rows())
    by = {(e["trip_id"], e["stop_sequence"] - 1): e for e in events}
    last = len(STEM_STOPS) - 1
    for i in range(1, last):
        e = by[("T1", i)]
        assert e["departure_status"] == "observed", (i, e["departure_status"])
        assert abs(secs(e["departure_time"]) - lp.truth["T1"][i]) <= lp.every + NOISE_S, i
    assert by[("T1", last)]["arrival_status"] == "observed"
    t1 = next(t for t in trips if t["trip_id"] == "T1")
    assert t1["reports_before_start"] <= 1, t1["reports_before_start"]


def _shape(line: Line) -> Shape:
    lats, lons = zip(*(latlon(x, y) for x, y in zip(line.xs, line.ys, strict=True)), strict=True)
    return Shape.from_latlon(list(lats), list(lons))


def _report(x: float, y: float, t: float) -> tuple:
    lat, lon = latlon(x, y)
    return (t, lat, lon, None, None)


def test_a_first_report_near_only_the_end_of_a_loop_does_not_anchor_there():
    """Route 7920, December 6, 2026, trip 1155261: the first report lies on
    the road the loop comes back by, 130 m from the way out, so no pass near
    the start is close enough to anchor on. Since events/0.13.0 it is
    counted off the shape and the next report anchors tracking."""
    line = Line([0.0, 600.0, 1600.0, 1600.0, 600.0, 600.0, 100.0, 0.0],
                [0.0, 0.0, 0.0, 1000.0, 1000.0, 130.0, 130.0, 0.0])  # fmt: skip
    shape = _shape(line)
    reports = [_report(350.0, 128.0, 0.0), _report(520.0, 30.0, 20.0)]
    reports += [_report(*line.point(d), 20.0 + (d - 520.0) / 10) for d in range(720, 4001, 200)]
    tr = track(shape, reports, scheduled_start=60.0)
    assert tr.before_start == 0
    assert tr.off_shape == 1, tr.off_shape
    assert tr.dists[0] < 1000 and tr.dists[-1] >= 3900, (tr.dists[0], tr.dists[-1])


def test_a_first_report_near_the_end_of_a_line_still_anchors_there():
    """Not a loop: a bus first seen near the end of a line is tracked from
    there, as before events/0.13.0."""
    line = Line([0.0, 1000.0], [0.0, 0.0])
    shape = _shape(line)
    tr = track(shape, [_report(920.0, 0.0, 0.0), _report(940.0, 0.0, 20.0)], scheduled_start=60.0)
    assert tr.off_shape == 0
    assert len(tr.dists) == 2 and tr.dists[0] > 0.9 * shape.length, tr.dists


# A loop that leaves by a road it uses only at its end (route 7920, the
# November 29 case): out along y = 0, a 2 km square, back along y = 130,
# then a short diagonal into the terminal. On the road back, the way out is
# 130 m away: no second pass within OFF_SHAPE_M.
EXIT = Line([0.0, 600.0, 2600.0, 2600.0, 600.0, 600.0, 100.0, 0.0],
            [0.0, 0.0, 0.0, 2000.0, 2000.0, 130.0, 130.0, 0.0])  # fmt: skip
EXIT_STOPS = [0.0, 1000.0, 3000.0, 5000.0, 7000.0, EXIT.length]


def test_a_silence_then_an_exit_by_the_end_road_keeps_the_trip():
    """Route 7920, November 29, 2026, trip 1155280, in miniature: after a
    13-minute silence at the terminal the bus reports twice on the road the
    loop comes back by, then joins the way out. Since events/0.13.0 the
    jump to the end of the loop needs the next reports to follow it; they
    do not, so tracking waits and picks the bus up on the way out."""
    s = float(START_S)
    lap = EXIT.length
    sched = {
        "T1": [s + d / 10 for d in EXIT_STOPS],
        "T2": [s + 7200 + d / 10 for d in EXIT_STOPS],
    }
    leaves = s + 800  # at (700, 0), 700 m along, at s + 800
    motion = [(s - 1000, 0.0), (leaves, 700.0), (leaves + (lap - 700) / 10, lap)]
    motion.append((motion[-1][0] + 300, lap))
    truth = {"T1": [leaves + (d + 40 - 700) / 10 for d in EXIT_STOPS[:-1]]}
    truth["T1"].append(motion[2][0] - 4)
    lp = Loop(EXIT, EXIT_STOPS, [0.0] * len(EXIT_STOPS), sched, [], truth, motion, 20, 1e9)
    lp.reports = [("T1", s - 1000 + 20 * k, 0.0, 0.0) for k in range(5)]
    lp.reports += [("T1", leaves - 40, 350.0, 128.0), ("T1", leaves - 20, 560.0, 128.0)]
    t = leaves
    while t <= motion[-1][0]:
        lp.reports.append(("T1", t, *EXIT.point(lp.along_at(t))))
        t += 20
    events, _ = infer_day(DAY, read_zip(lp.zip_bytes()), lp.vehicle_rows())
    by = {(e["trip_id"], e["stop_sequence"] - 1): e for e in events}
    last = len(EXIT_STOPS) - 1
    for i in range(1, last):
        e = by[("T1", i)]
        assert e["departure_status"] == "observed", (i, e["departure_status"])
        assert abs(secs(e["departure_time"]) - truth["T1"][i]) <= 20 + NOISE_S, i
    assert by[("T1", last)]["arrival_status"] == "observed"


def test_a_visit_after_a_pass_on_a_road_driven_twice_still_starts_the_trip():
    """Route 7914, December 10, 2026, trip 1155057, in miniature: the loop
    drives its first road again, 4 m to the side, about three quarters of the
    way round. Before the trip, the bus comes in to the terminal along that
    road. A best match over the whole shape put one of those reports on the
    far pass, which looked like a lap driven, and the visit was dropped.
    Following the bus in order keeps it (events/0.13.0)."""
    line = Line([0.0, 1000.0, 1000.0, -2000.0, -2000.0, 1200.0, 1200.0, 0.0, 0.0],
                [0.0, 0.0, 3000.0, 3000.0, 4.0, 4.0, -1000.0, -1000.0, 0.0])  # fmt: skip
    shape = _shape(line)
    s = 10_000.0
    reports = [_report(600.0, 3.0, s - 100), _report(350.0, 1.0, s - 80)]
    reports += [_report(150.0, 0.0, s - 60)] + [_report(0.0, 0.0, s + t) for t in (-40, -20, 0)]
    reports += [_report(200.0, 0.0, s + 20), _report(400.0, 0.0, s + 40)]
    assert _start_visit(shape, reports, s) == 3
    assert track(shape, reports, s).before_start == 3
