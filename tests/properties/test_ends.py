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
  terminal circle (the layover circle, for a bus that never came within
  100 meters) and no later than when it parked;
- a bus that pulls in slowly still has its last arrival timed on the route
  line, within one report interval of the truth.

Each bound allows one report interval and 5 seconds for GPS noise. The bay
properties hold where the rules are built to work. Some bays are left out
of them:

- Reports are off by up to 8 meters east and 8 meters north. A bay that
  close to the edge of a circle, or to the point where the line rule times
  the stop, can look like a departure while the bus is still parked.

Since ``events/0.14.0`` the rules also cover bays 100 to 160 meters from
the stop: a bus that waited at least a minute in the layover circle is
timed on it. Hand-built trips on a straight road check the three gaps that
change closed, and that a bus that only drives through the layover circle
is not timed by it.
"""

from __future__ import annotations

import math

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


def closest(w: World, point: tuple[float, float], since: float) -> float:
    """How close the bus came to ``point`` from ``since`` on."""
    t, best = since, math.inf
    end = w.post[-1][0] if w.post else w.motion[-1][0]
    while t <= end:
        best = min(best, meters(w.position(t), point))
        t += 1
    return best


def near_edge(d: float) -> bool:
    """Within GPS noise of the terminal circle's or the layover circle's
    edge, where a report of a parked bus can fall on either side."""
    return min(abs(d - TERMINAL_RADIUS_M), abs(d - LAYOVER_RADIUS_M)) <= GPS_M


def covered_first(w: World) -> bool:
    """First bays the rules are built for: not within GPS noise of a
    circle's edge or of the line rule's point (40 m past the stop). Every
    generated bay is inside the layover circle and the bus waits there 2 to
    10 minutes, reported every 10 to 30 seconds, so a bay beyond 100 m
    meets the minute of waiting that the layover circle needs."""
    b = w.bay_first
    assert b is not None
    return not near_edge(b) and abs(bay_along(w) - STOP_RADIUS_M) > GPS_M


def covered_last(w: World) -> bool:
    """Last bays the rules are built for: past the end of the line, or
    beside it, where neither the bay nor the bus's closest approach to the
    stop is within GPS noise of a circle's edge, and where the bus leaves
    the road short of the line rule's point (40 m short of the stop) by
    more than GPS noise. A bus parked at the edge of the 100 m circle can
    send a report inside it minutes after it parked, and the terminal rule
    takes that as the arrival. A bus that parks 100 to 160 m away waits
    there 2 to 10 minutes, reported every 10 to 30 seconds, so it meets the
    layover circle's minute."""
    if w.bay_last_kind == "past":
        return True
    b = w.bay_last
    assert b is not None
    n = len(w.stop_at)
    short = w.line.length - w.motion[-1][1]  # where the bus left the line
    c = closest(w, w.stop_point(n - 1), w.truth[n - 2])
    return not near_edge(b) and not near_edge(c) and short - STOP_RADIUS_M > GPS_M


def first_window(w: World) -> tuple[float, float]:
    """From when the bus left the bay to when it last left the layover
    circle before stop 1, one report interval and noise either side."""
    assert w.t_leave is not None
    out = last_inside(w, w.stop_point(0), LAYOVER_RADIUS_M, w.when_at(w.stop_at[1]))
    return w.t_leave - w.every - NOISE_S, out + w.every + NOISE_S


def last_window(w: World) -> tuple[float, float]:
    """From when the bus, past the stop before, first came inside the
    terminal circle (or the layover circle, if it never came within
    100 m), to when it parked; one report interval and noise either side."""
    assert w.t_park is not None
    n = len(w.stop_at)
    point = w.stop_point(n - 1)
    radius = TERMINAL_RADIUS_M
    if closest(w, point, w.truth[n - 2]) > TERMINAL_RADIUS_M:
        radius = LAYOVER_RADIUS_M
    came = first_inside(w, point, radius, w.truth[n - 2])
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
    the stop). Since then tracking goes on to that point. GPS noise moves
    the line rule's crossing by up to the noise over the creep speed (15.5 s
    at 0.5 m/s, found by the deep profile on December 14, 2026), so that is
    allowed too."""
    n = len(w.stop_at)
    e = events_of(w)[f"S{n - 1}"]
    assert e["arrival_status"] == "observed", e["arrival_status"]
    assert not (e["report_source"] or "").startswith("terminal_"), e["report_source"]
    truth = w.when_at(w.line.length - STOP_RADIUS_M)
    assert w.creep_mps is not None
    limit = w.every + NOISE_S + GPS_M / w.creep_mps
    assert abs(secs(e["arrival_time"]) - truth) <= limit, w.creep_mps


# Bays beyond 100 m (the three gaps closed in events/0.14.0) and buses that
# only drive through the layover circle: hand-built trips on a straight road
# east, stops at 0, 300, 1,000 and 2,000 m, on the line; reports every 20 s
# with no noise; 10 m/s on the road, 4 m/s into a bay and 5 m/s out of one.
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


def crossing(w: World, point: tuple[float, float], radius: float, leaving: bool) -> float:
    """When the reports cross the circle: the last exit or the first entry,
    interpolated on the distances of the two reports either side."""
    d = [meters(r[2:], point) for r in w.reports]
    pairs = [
        k
        for k in range(len(d) - 1)
        if (d[k] <= radius < d[k + 1] if leaving else d[k] > radius >= d[k + 1])
    ]
    k = pairs[-1] if leaving else pairs[0]
    t0, t1 = w.reports[k][1], w.reports[k + 1][1]
    return t0 + (d[k] - radius) / (d[k] - d[k + 1]) * (t1 - t0)


def test_the_road_world_times_a_bay_the_rules_cover():
    """The control for the tests below: the same road, a bay 80 m ahead of
    the first stop and one 70 m short of the last, beside the road. Both
    ends are timed by the terminal rule on the 100 m circle, not the 160 m
    one, which the bus crosses about 9 seconds (first stop) and 12 seconds (last
    stop) apart from it in the reports."""
    s = float(START_S)
    w = road_world(
        [(s - 300, 80.0, 0.0), (s, 80.0, 0.0), (s + 12, 140.0, 0.0)],
        [(0.0, 1930.0, 0.0), (10.0, 1930.0, 40.0), (310.0, 1930.0, 40.0)],
    )
    by = events_of(w)
    lo, hi = first_window(w)
    assert by["S0"]["report_source"] == "terminal_own"
    t = secs(by["S0"]["departure_time"])
    assert lo <= t <= hi
    assert abs(t - crossing(w, w.stop_point(0), TERMINAL_RADIUS_M, leaving=True)) < 1
    lo, hi = last_window(w)
    assert by["S3"]["report_source"] == "terminal_own"
    t = secs(by["S3"]["arrival_time"])
    assert lo <= t <= hi
    assert abs(t - crossing(w, w.stop_point(3), TERMINAL_RADIUS_M, leaving=False)) < 1


def test_reports_that_start_in_a_bay_beyond_100_m_time_the_first_departure():
    """Gap 1, closed in events/0.14.0. A bay 120 m ahead on the road (the
    Coupeville ferry's is 118 m). The tracker wakes with the bus in the
    bay, 5 minutes before it leaves. The 100 m circle finds no exit, and
    the line rule says past_when_first_seen. The bus waited in the 160 m
    circle, so the departure is timed when it left that circle."""
    s = float(START_S)
    w = road_world([(s - 300, 120.0, 0.0), (s, 120.0, 0.0), (s + 12, 180.0, 0.0)], [])
    e = events_of(w)["S0"]
    assert e["departure_status"] == "observed", e["departure_status"]
    lo, hi = first_window(w)
    assert lo <= secs(e["departure_time"]) <= hi


def test_a_last_bay_beyond_100_m_times_the_last_arrival():
    """Gap 2, closed in events/0.14.0. The bus leaves the road 120 m short
    of the last stop and parks 40 m beside it, 126 m from the stop's point.
    It never comes within 100 m, and its reports never reach the line
    rule's point. It waited in the 160 m circle, so the arrival is timed
    when it came into that circle."""
    s = float(START_S)
    w = road_world(
        [(s - 300, 80.0, 0.0), (s, 80.0, 0.0), (s + 12, 140.0, 0.0)],
        [(0.0, 1880.0, 0.0), (10.0, 1880.0, 40.0), (310.0, 1880.0, 40.0)],
    )
    e = events_of(w)["S3"]
    assert e["arrival_status"] == "observed", e["arrival_status"]
    lo, hi = last_window(w)
    assert lo <= secs(e["arrival_time"]) <= hi


def test_a_report_inside_the_circle_just_before_stop_1_still_times_the_bay():
    """Gap 3, closed in events/0.14.0: the terminal rule reads where the
    bus was at stop 1's time, between the reports either side of it, not
    at the last report before it. A bay 118 m ahead on the road; the bus
    stands 20 s at the stop, drives to the bay and waits 5 minutes. Out of
    the bay at 5 m/s to 178 m, then 10 m/s. Reports at 5 s and 25 s after it
    leaves: 143 m (inside the 160 m circle) and 313 m. Stop 1's arrival
    (260 m) is timed at about 19 s, so the last report before it is the one
    inside the circle."""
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


def test_a_bus_driving_through_the_last_layover_circle_is_not_timed_by_it():
    """The wait guard at the last stop. The bus leaves the road 140 m short
    of the last stop and drives off at about 7 m/s, through the 160 m circle
    but never within 100 m (123 m at its closest). One report lies inside
    the circle; the next is outside, 20 s later. A bus that does not wait a
    minute in the circle has not arrived, so the arrival stays untimed."""
    s = float(START_S)
    w = road_world(
        [(s - 300, 80.0, 0.0), (s, 80.0, 0.0), (s + 12, 140.0, 0.0)],
        [(0.0, 1860.0, 0.0), (12.0, 1890.0, 60.0), (30.0, 1900.0, 200.0),
         (330.0, 1900.0, 200.0)],
    )  # fmt: skip
    inside = [r for r in w.reports if meters(r[2:], w.stop_point(3)) <= LAYOVER_RADIUS_M]
    assert len(inside) == 1
    assert all(meters(r[2:], w.stop_point(3)) > TERMINAL_RADIUS_M for r in w.reports)
    e = events_of(w)["S3"]
    assert e["arrival_status"] != "observed", (e["arrival_status"], e["report_source"])


def test_a_bus_driving_through_the_first_layover_circle_is_not_timed_by_it():
    """The wait guard at the first stop. The reports start 260 m from the
    first stop; the bus drives through the 160 m circle at about 4 m/s,
    never within 100 m (123 m at its closest), and on down the road. Two
    reports lie inside the circle, 20 s apart. A bus that did not wait a
    minute in the circle was not laid over there, so the departure stays
    untimed."""
    s = float(START_S)
    pre = [(s - 60, 40.0, 260.0), (s - 20, 100.0, 80.0), (s, 130.0, 10.0)]
    pre += [(s + 10, 180.0, 0.0)]
    w = road_world(pre, [])
    inside = [r for r in w.reports if meters(r[2:], w.stop_point(0)) <= LAYOVER_RADIUS_M]
    assert [r[1] - s for r in inside] == [-20.0, 0.0]
    assert all(meters(r[2:], w.stop_point(0)) > TERMINAL_RADIUS_M for r in w.reports)
    e = events_of(w)["S0"]
    assert e["departure_status"] != "observed", (e["departure_status"], e["report_source"])
