"""Properties of the first and last stop on generated bus tracks.

``tests/helpers/tracks.py`` ``worlds(bays=True)`` moves the bus's wait at
each end of the trip into a bay 45 to 150 meters (about 150 to 490 feet)
from the stop's mapped point. At the Clinton ferry, buses wait along about
120 meters of bus lane; Harbor Station has six slips (Island Transit,
December 11, 2026). Drivers leave timepoints on time, so the bus leaves the
first bay at its departure. ``worlds(creep=True)`` slows the bus to 0.5 to
3 m/s over the last 60 meters, as it pulls in. These properties hold for
every such trip (docs/property-tests.md, bugs 11 and 41):

- the first-stop departure is timed, no earlier than when the bus left the
  bay and no later than when it left the layover circle around the stop;
- the last-stop arrival is timed, no earlier than when the bus entered the
  terminal circle and no later than when it parked;
- a bus that pulls in slowly still has its last arrival timed on the route
  line, within one report interval of the truth.

Each bound allows one report interval and 5 seconds for GPS noise. The bay
properties hold where the rules are built to work. Some bays are left out
of them:

- Reports are off by up to 8 meters east and 8 meters north. A bay that
  close to the edge of a circle, or to the point where the line rule times
  the stop, can look like a departure while the bus is still parked.
- Three gaps in the current rules are written as tests expected to fail.
  Each fix is a timing-rule change, so it waits for a sprint that checks it
  against the raw bus positions and measures it with two replays.
"""

from __future__ import annotations

import math

import pytest
from hypothesis import assume, given

from pipeline.events.infer import (
    LAYOVER_RADIUS_M,
    STOP_RADIUS_M,
    TERMINAL_CLEAR_M,
    TERMINAL_RADIUS_M,
    infer_day,
)
from pipeline.geo import meters_between
from pipeline.gtfs.zipread import read_zip
from tests.helpers.tracks import (
    BAY_REJOIN_M,
    DAY,
    ORIGIN,
    START_S,
    Line,
    World,
    latlon,
    worlds,
)

NOISE_S = 5.0
GPS_M = 8 * math.sqrt(2)  # the most a report is off: 8 m east and 8 m north


def events_of(w: World) -> dict[str, dict]:
    events, _ = infer_day(DAY, read_zip(w.zip_bytes()), w.vehicle_rows())
    return {e["stop_id"]: e for e in events}


def secs(t) -> float:
    return (t - ORIGIN).total_seconds()


def apart(w: World, i: int, j: int) -> bool:
    """The pipeline's test (``infer._apart``): stops ``i`` and ``j`` are
    farther apart than ``TERMINAL_CLEAR_M``, so the terminal rule applies."""
    a, b = latlon(*w.stop_point(i)), latlon(*w.stop_point(j))
    return meters_between(*a, *b) > TERMINAL_CLEAR_M


def meters(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def last_inside(w: World, point: tuple[float, float], radius: float, until: float) -> float:
    """The last second, before ``until``, that the bus was within ``radius``
    of ``point``."""
    t, last = w.pre[0][0], w.pre[0][0]
    while t <= until:
        if meters(w.position(t), point) <= radius:
            last = t
        t += 1
    return last


def first_inside(w: World, point: tuple[float, float], radius: float, since: float) -> float:
    """The first second, from ``since``, that the bus was within ``radius``
    of ``point``."""
    t = since
    while t <= w.post[-1][0]:
        if meters(w.position(t), point) <= radius:
            return t
        t += 1
    raise AssertionError("the bus never came that close")


def bay_along(w: World) -> float:
    """Where the first bay lies along the line (its projection)."""
    return w.motion[0][1] - BAY_REJOIN_M


def seen_leaving(w: World, radius: float) -> bool:
    """The last report before the bus reaches stop 1 shows it outside the
    circle. The terminal rule refuses a trip whose bus is inside the circle
    at the last report before the trip's next timed event (gap 3, below)."""
    ref = w.when_at(w.stop_at[1] - STOP_RADIUS_M - GPS_M)
    before = [r for r in w.reports if r[1] <= ref]
    return not before or meters(before[-1][2:], w.stop_point(0)) > radius + GPS_M


def covered_first(w: World) -> bool:
    """First bays the rules are built for: not within GPS noise of a
    circle's edge or of the line rule's point (40 m past the stop), not
    gap 1 (reports start in a bay beyond 100 m) or gap 3."""
    b = w.bay_first
    assert b is not None
    radius = TERMINAL_RADIUS_M if b <= TERMINAL_RADIUS_M else LAYOVER_RADIUS_M
    return (
        min(abs(b - TERMINAL_RADIUS_M), abs(b - LAYOVER_RADIUS_M)) > GPS_M
        and abs(bay_along(w) - STOP_RADIUS_M) > GPS_M
        and not (w.seen_first_in_bay and b > TERMINAL_RADIUS_M)
        and seen_leaving(w, radius)
    )


def covered_last(w: World) -> bool:
    """Last bays the rules are built for: past the end of the line, or
    beside it within the terminal circle (not gap 2), not within GPS noise
    of the circle's edge or of the line rule's point (40 m short of the
    stop)."""
    if w.bay_last_kind == "past":
        return True
    b = w.bay_last
    assert b is not None
    short = w.line.length - w.motion[-1][1]  # where the bus left the line
    return b < TERMINAL_RADIUS_M - GPS_M and short - STOP_RADIUS_M > GPS_M


def first_window(w: World) -> tuple[float, float]:
    """From when the bus left the bay to when it last left the layover
    circle before stop 1, one report interval and noise either side."""
    assert w.t_leave is not None
    out = last_inside(w, w.stop_point(0), LAYOVER_RADIUS_M, w.when_at(w.stop_at[1]))
    return w.t_leave - w.every - NOISE_S, out + w.every + NOISE_S


def last_window(w: World) -> tuple[float, float]:
    """From when the bus, past the stop before, first came inside the
    terminal circle, to when it parked; one report interval and noise
    either side."""
    assert w.t_park is not None
    n = len(w.stop_at)
    came = first_inside(w, w.stop_point(n - 1), TERMINAL_RADIUS_M, w.truth[n - 2])
    return came - w.every - NOISE_S, w.t_park + w.every + NOISE_S


@given(worlds(gaps=False, relays=False, bays=True))
def test_the_first_departure_from_a_bay_is_when_the_bus_left_it(w):
    assume(apart(w, 0, 1) and covered_first(w))
    e = events_of(w)["S0"]
    assert e["departure_status"] == "observed", (e["departure_status"], w.bay_first)
    lo, hi = first_window(w)
    assert lo <= secs(e["departure_time"]) <= hi, (e["report_source"], w.bay_first)


@given(worlds(gaps=False, relays=False, bays=True))
def test_the_last_arrival_at_a_bay_is_when_the_bus_came_in(w):
    n = len(w.stop_at)
    assume(apart(w, n - 1, n - 2) and covered_last(w))
    e = events_of(w)[f"S{n - 1}"]
    assert e["arrival_status"] == "observed", (e["arrival_status"], w.bay_last_kind, w.bay_last)
    lo, hi = last_window(w)
    assert lo <= secs(e["arrival_time"]) <= hi, (e["report_source"], w.bay_last_kind)


@given(worlds(gaps=False, relays=False, creep=True))
def test_a_bus_pulling_in_slowly_is_timed_on_the_line(w):
    """Bug 11: tracking stopped 50 m short of the end of the shape, so a bus
    that crept in had no report past the line rule's point (40 m short of
    the stop). Since then tracking goes on to that point."""
    n = len(w.stop_at)
    e = events_of(w)[f"S{n - 1}"]
    assert e["arrival_status"] == "observed", e["arrival_status"]
    assert not (e["report_source"] or "").startswith("terminal_"), e["report_source"]
    truth = w.when_at(w.line.length - STOP_RADIUS_M)
    assert abs(secs(e["arrival_time"]) - truth) <= w.every + NOISE_S, w.creep_mps


# The gaps: hand-built trips on a straight road east, stops at 0, 300, 1,000
# and 2,000 m, on the line; reports every 20 s with no noise; 10 m/s on the
# road, 4 m/s into a bay and 5 m/s out of one.
ROAD = Line([0.0, 2000.0], [0.0, 0.0])
ROAD_STOPS = [0.0, 300.0, 1000.0, 2000.0]


def road_world(
    pre: list[tuple[float, float, float]],
    post: list[tuple[float, float, float]],
    every: int = 20,
    first_report: float | None = None,
) -> World:
    """The bus follows ``pre`` (time, x, y), then the road from where
    ``pre`` ends at 10 m/s without stopping, then ``post``, whose times are
    moved so that it starts when the bus gets there; or, with an empty
    ``post``, waits 2 minutes at the end of the road."""
    t, d = pre[-1][0], pre[-1][1]
    motion = [(t, d)]
    end = post[0][1] if post else ROAD.length
    motion.append((t + (end - d) / 10.0, end))
    if post:
        shift = motion[-1][0] - post[0][0]
        post = [(pt + shift, x, y) for pt, x, y in post]
    else:
        motion.append((motion[-1][0] + 120.0, end))
    sched = [float(START_S + round(s / 9 / 60) * 60) for s in ROAD_STOPS]
    w = World(ROAD, ROAD_STOPS, [0.0] * 4, sched, [], [], motion, None, every, pre=pre, post=post)
    w.truth = [pre[-2][0]] + [w.when_at(s + STOP_RADIUS_M) for s in ROAD_STOPS[1:-1]]
    w.truth.append(post[1][0] if post else w.when_at(ROAD.length))
    w.t_leave, w.t_park = w.truth[0], w.truth[-1]
    rt = pre[0][0] if first_report is None else first_report
    while rt <= (post[-1][0] if post else motion[-1][0]):
        w.reports.append(("B1", rt, *w.position(rt)))
        rt += every
    return w


def test_the_road_world_times_a_bay_the_rules_cover():
    """The control for the three gaps below: the same road, a bay 80 m ahead
    of the first stop and one 70 m short of the last, beside the road. Both
    ends are timed by the terminal rule."""
    s = float(START_S)
    w = road_world(
        [(s - 300, 80.0, 0.0), (s, 80.0, 0.0), (s + 12, 140.0, 0.0)],
        [(0.0, 1930.0, 0.0), (10.0, 1930.0, 40.0), (310.0, 1930.0, 40.0)],
    )
    by = events_of(w)
    lo, hi = first_window(w)
    assert by["S0"]["report_source"] == "terminal_own"
    assert lo <= secs(by["S0"]["departure_time"]) <= hi
    lo, hi = last_window(w)
    assert by["S3"]["report_source"] == "terminal_own"
    assert lo <= secs(by["S3"]["arrival_time"]) <= hi


@pytest.mark.xfail(
    strict=True,
    reason="gap 1, a timing-rule change for a later sprint: when the reports start with the bus "
    "already in a bay more than TERMINAL_RADIUS_M (100 m) from the first stop, the "
    "line rule says past_when_first_seen, the terminal rule tries only the 100 m "
    "circle and finds no exit, and _waited, which would try 160 m, runs only on a "
    "time one of them found. The departure is left untimed (docs/property-tests.md, "
    "bug 41).",
)
def test_reports_that_start_in_a_bay_beyond_100_m_time_the_first_departure():
    """A bay 120 m ahead on the road (the Coupeville ferry's is 118 m). The
    tracker wakes with the bus in the bay, 5 minutes before it leaves."""
    s = float(START_S)
    w = road_world([(s - 300, 120.0, 0.0), (s, 120.0, 0.0), (s + 12, 180.0, 0.0)], [])
    e = events_of(w)["S0"]
    assert e["departure_status"] == "observed", e["departure_status"]
    lo, hi = first_window(w)
    assert lo <= secs(e["departure_time"]) <= hi


@pytest.mark.xfail(
    strict=True,
    reason="gap 2, a timing-rule change for a later sprint: the last-stop arrival has no layover "
    "circle. A bus that parks beside the road more than TERMINAL_RADIUS_M (100 m) "
    "from the last stop never comes inside the terminal circle, and its reports, "
    "on the line short of the stop, never reach the line rule's point: the arrival "
    "is left untimed (not_reached; docs/property-tests.md, bug 41).",
)
def test_a_last_bay_beyond_100_m_times_the_last_arrival():
    """The bus leaves the road 120 m short of the last stop and parks 40 m
    beside it, 126 m from the stop's point."""
    s = float(START_S)
    w = road_world(
        [(s - 300, 80.0, 0.0), (s, 80.0, 0.0), (s + 12, 140.0, 0.0)],
        [(0.0, 1880.0, 0.0), (10.0, 1880.0, 40.0), (310.0, 1880.0, 40.0)],
    )
    e = events_of(w)["S3"]
    assert e["arrival_status"] == "observed", e["arrival_status"]
    lo, hi = last_window(w)
    assert lo <= secs(e["arrival_time"]) <= hi


@pytest.mark.xfail(
    strict=True,
    reason="gap 3, a timing-rule change for a later sprint: _terminal refuses when the last "
    "report at or before the trip's next timed event lies inside the circle. With "
    "stop 1 close to the terminal and reports far apart, the bus can be inside the "
    "circle at that report and well past it at the event. _waited then keeps the "
    "line rule's time, taken when the bus drove into the bay 5 minutes before it "
    "left (or, with the reports starting in the bay, no time).",
)
def test_a_report_inside_the_circle_just_before_stop_1_still_times_the_bay():
    """A bay 118 m ahead on the road; the bus stands 20 s at the stop, drives
    to the bay and waits 5 minutes. Out of the bay at 5 m/s to 178 m, then
    10 m/s. Reports at 5 s and 25 s after it leaves: 143 m (inside the 160 m
    circle) and 313 m. Stop 1's arrival (260 m) is timed at about 19 s, so the
    last report before it is the one inside the circle."""
    s = float(START_S)
    pre = [(s - 350, 0.0, 0.0), (s - 330, 0.0, 0.0), (s - 300, 118.0, 0.0)]
    pre += [(s, 118.0, 0.0), (s + 12, 178.0, 0.0)]
    w = road_world(pre, [], first_report=s - 355)
    by = events_of(w)
    assert secs(by["S1"]["arrival_time"]) < s + 25
    e = by["S0"]
    assert e["departure_status"] == "observed", e["departure_status"]
    lo, hi = first_window(w)
    assert lo <= secs(e["departure_time"]) <= hi, (secs(e["departure_time"]) - s, lo - s)
