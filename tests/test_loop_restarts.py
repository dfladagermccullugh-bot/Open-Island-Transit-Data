"""A false start at the first stop, and long steps on a loop (events/0.16.0).

Traced in the raw positions of the lost loop trips (sprint 6, December 15):

- R1: on a loop, ``_forward_pass`` may not move tracking forward by more
  than ``LOOP_RUN_SHARE`` of it. A bus that came back to the first stop
  along the loop's last road had not driven the loop (route 6737 on
  November 25, 6744 on December 12).
- R2: a report that does not fit the search window, but lies in the start
  zone, restarts tracking there while tracking has reached less than
  ``RESTART_M`` (on a loop also only while the bus could not yet have
  driven round it). A bus that left the first stop, turned
  and came back had not begun the trip (route 6743 on November 27).
- R3: a step of more than ``LOOP_RUN_SHARE`` of a loop needs the bus to
  move on from it, unless it reaches the end or no report follows. A bus
  parked on the road a loop returns by is not at the trip's end (route
  7920 on November 30).

Shapes and reports are drawn in metres east and north of a fixed point.
"""

from __future__ import annotations

import pytest

from pipeline.events.geometry import _KX, _KY, Shape
from pipeline.events.infer import END_ZONE_M, MAX_SPEED_MS, RESTART_M, track

LAT0, LON0 = 48.2, -122.70
T0 = 1_763_650_800.0  # 2025-11-20 15:00 UTC; the trips start here
EAST, NORTH, WEST, SOUTH = 90.0, 0.0, 270.0, 180.0


def latlon(x: float, y: float) -> tuple[float, float]:
    return LAT0 + y / _KY, LON0 + x / _KX


def shape_of(points: list[tuple[float, float]]) -> Shape:
    lats, lons = zip(*(latlon(x, y) for x, y in points), strict=True)
    return Shape.from_latlon(list(lats), list(lons))


def at(t: float, x: float, y: float, bearing: float | None = EAST, speed: float = 10.0) -> tuple:
    return (T0 + t, *latlon(x, y), bearing, speed)


def rectangle(width: float, height: float) -> Shape:
    """A loop: east from the first stop, round anticlockwise, south back to it."""
    return shape_of([(0, 0), (width, 0), (width, height), (0, height), (0, 0)])


def lap(t0: float, width: float, height: float, step: float = 200.0, every: float = 20.0):
    """Reports every ``every`` seconds, ``step`` metres apart, round the
    rectangle from the first stop back to it."""
    legs = [((0, 0), (width, 0), EAST), ((width, 0), (width, height), NORTH),
            ((width, height), (0, height), WEST), ((0, height), (0, 0), SOUTH)]  # fmt: skip
    out, t = [], t0
    for (x0, y0), (x1, y1), bearing in legs:
        n = round(max(abs(x1 - x0), abs(y1 - y0)) / step)
        for i in range(1, n + 1):
            f = i / n
            t += every
            out.append(at(t, x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, bearing))
    return out


def ended_at(tr, end_at: float) -> float | None:
    """When tracking first reached ``end_at``, in seconds after T0."""
    return next((t - T0 for t, d in zip(tr.times, tr.dists, strict=True) if d >= end_at), None)


# R2 ---------------------------------------------------------------------------


def test_a_bus_back_at_the_first_stop_after_300_m_restarts_the_trip():
    """Route 6743, November 27: the bus left the first stop, drove 290 m,
    came back and parked 40 to 70 m off the shape for minutes. The loop's
    end passes near where it parked, so after a minute or two the search
    window reached the end and the trip ended there."""
    s = rectangle(2000, 1000)  # 6 km
    out = [at(0, 0, 0, speed=0.0), at(20, 100, 0), at(40, 200, 0), at(60, 290, 0)]
    out.append(at(80, 60, 0, bearing=WEST, speed=8.0))  # driving back: not a restart
    parked = len(out)
    out += [at(100 + 20 * i, 20, -50, speed=0.0) for i in range(16)]  # to 400 s
    run = lap(400, 2000, 1000)  # leaves at 420 s, back at 1,000 s
    tr = track(s, out + run, T0)
    assert tr.before_start == parked
    assert tr.times[0] - T0 == 100
    assert tr.dists[0] < 50
    assert tr.off_shape == 0 and tr.wrong_direction == 0 and tr.skips == []
    assert ended_at(tr, s.length - END_ZONE_M) == 1000
    assert len(tr.times) == len(out) - parked + len(run)


def test_a_restart_needs_a_place_in_the_start_zone_and_the_shapes_direction():
    """The report driving back toward the first stop is against the shape:
    it is dropped as before, and the trip restarts at the next report."""
    s = rectangle(2000, 1000)
    out = [at(0, 0, 0, speed=0.0), at(20, 100, 0), at(40, 200, 0), at(60, 290, 0)]
    out.append(at(80, 60, 0, bearing=WEST, speed=8.0))
    out += [at(100, 30, 0, bearing=EAST, speed=0.0)]
    tr = track(s, out, T0)
    assert tr.before_start == 5
    assert tr.times == [T0 + 100]


# R1 ---------------------------------------------------------------------------


def side_trip(turn_at: float) -> list[tuple]:
    """Out from the first stop to ``turn_at`` metres, north off the route,
    west, and back south to the first stop along the loop's last road."""
    out = [at(0, 0, 0, speed=0.0)]
    t = 0.0
    for x in range(200, int(turn_at) + 1, 200):
        t += 20
        out.append(at(t, x, 0))
    path = [(turn_at, 150, NORTH), (turn_at, 300, NORTH)]
    x = turn_at - 300
    while x > 150:
        path.append((x, 300, WEST))
        x -= 300
    path += [(150, 300, WEST), (0, 300, SOUTH), (0, 150, SOUTH)]
    for px, py, b in path:
        t += 20
        out.append(at(t, px, py, bearing=b, speed=15.0))
    return out


def test_a_side_trip_back_along_the_loops_last_road_is_not_the_loop():
    """Route 6744, December 12: the bus drove 540 m, turned, came back to
    the first stop down the loop's last road, waited and drove the loop.
    Two reports on that road, heading its way, re-anchored tracking at the
    end of the loop."""
    s = rectangle(4000, 2000)  # 12 km
    out = side_trip(400)  # turns at 400 m at 40 s; on the last road at 180 and 200 s
    t = out[-1][0] - T0
    out.append(at(t + 20, 0, 30, bearing=SOUTH, speed=5.0))
    restart = len(out) - 1
    out += [at(t + 40 + 20 * i, 0, 0, speed=0.0) for i in range(5)]
    run = lap(t + 120, 4000, 2000)
    tr = track(s, out + run, T0)
    assert tr.skips == []
    assert tr.before_start == restart  # R2: under 1 km tracked, soon after it began
    assert ended_at(tr, s.length - END_ZONE_M) == run[-1][0] - T0
    assert max(d for tt, d in zip(tr.times, tr.dists, strict=True) if tt < run[0][0]) < 100


def test_a_side_trip_after_1_km_keeps_tracking_and_does_not_jump_to_the_end():
    """Route 6737, November 25: the side trip came after 1.8 km, so tracking
    does not restart; the bus is picked up again where it turned off."""
    s = rectangle(4000, 2000)
    out = side_trip(1200)
    t = out[-1][0] - T0
    assert t - 120 < (10_000 - 1200) / MAX_SPEED_MS  # the window stays short of the last road
    out.append(at(t + 20, 0, 30, bearing=SOUTH, speed=5.0))
    out += [at(t + 40 + 20 * i, 0, 0, speed=0.0) for i in range(3)]
    run = lap(t + 100, 4000, 2000)
    tr = track(s, out + run, T0)
    assert tr.before_start == 0
    assert tr.skips == []
    assert ended_at(tr, s.length - END_ZONE_M) == run[-1][0] - T0
    # Picked up where it left the route, and followed round the loop.
    assert any(2000 < d < 9000 for d in tr.dists)


# R3 ---------------------------------------------------------------------------


def shared_road_loop() -> Shape:
    """A loop that leaves north up a road and comes back south down the same
    road, drawn 8 m to the east of it."""
    return shape_of([(0, 0), (0, 1000), (2000, 1000), (2000, 3000), (8, 3000), (8, 0)])


def test_a_bus_parked_on_the_road_a_loop_returns_by_is_not_at_its_end():
    """Route 7920, November 30: after 15 minutes of silence at the terminal
    the bus parked for 2 minutes 450 m up the road the loop leaves and
    returns by, then drove the loop from there. The parked reports lay 456 m
    before the end; the next three fitted, so the trip jumped there."""
    s = shared_road_loop()
    out = [at(0, 0, 0, bearing=NORTH, speed=0.0)]
    out += [at(900 + 20 * i, 10, 450, bearing=NORTH, speed=0.0) for i in range(6)]
    run = [at(1020 + 20 * i, 0, 450 + 200 * i, bearing=NORTH) for i in range(1, 3)]
    tr = track(s, out + run, T0)
    parked = [d for t, d in zip(tr.times, tr.dists, strict=True) if 900 <= t - T0 < 1020]
    assert parked == []
    assert tr.dists[-1] < 1000  # on the road out, not at the loop's end
    assert tr.off_shape == 6


def test_a_bus_at_a_loops_end_after_a_long_silence_still_ends_the_trip():
    s = rectangle(4000, 2000)
    out = lap(0, 4000, 2000)[:20]  # 4,000 m along the loop, then silent
    out += [at(1500 + 20 * i, 0, 20, bearing=SOUTH, speed=0.0) for i in range(5)]
    tr = track(s, out, T0)
    assert ended_at(tr, s.length - END_ZONE_M) == 1500


def test_a_last_report_short_of_a_loops_end_after_a_silence_still_counts():
    s = rectangle(4000, 2000)
    out = lap(0, 4000, 2000)[:20]
    out.append(at(1500, 0, 100, bearing=SOUTH, speed=0.0))  # 100 m short, the last report
    tr = track(s, out, T0)
    assert tr.dists[-1] > s.length - 150


# Guards on R2 ----------------------------------------------------------------


def test_no_restart_on_a_straight_route_after_2_km():
    s = shape_of([(0, 0), (5000, 0)])
    out = [at(10 * i, 200 * i, 0) for i in range(11)]  # to 2,000 m
    out += [at(200 + 20 * i, 100, 40, speed=0.0) for i in range(5)]  # back near the start
    tr = track(s, out, T0)
    assert tr.before_start == 0
    assert tr.times[0] == T0
    assert tr.off_shape == 5
    assert RESTART_M < 2000


def test_no_restart_on_a_loop_once_the_bus_could_have_driven_round_it():
    s = rectangle(2000, 1000)  # 6 km: 171 s at MAX_SPEED_MS
    out = [at(0, 0, 0, speed=0.0), at(20, 200, 0), at(40, 400, 0)]
    out += [at(300 + 20 * i, 250, -60, speed=0.0) for i in range(4)]  # in the start zone
    assert s.length / MAX_SPEED_MS < 300
    tr = track(s, out, T0)
    assert tr.before_start == 0
    assert tr.times[0] == T0
    assert tr.off_shape == 4


# R4 ---------------------------------------------------------------------------


def test_after_the_bus_left_its_path_a_long_step_back_onto_a_loop_needs_it_to_follow():
    """Route 6737, trip 1155006: the bus drove the loop in reverse. Its
    reports were rejected while the window grew, then one report lay on the
    shape just under half way round, and the next ones went backward."""
    s = rectangle(4000, 2000)  # 12 km
    out = [at(0, 0, 0, speed=0.0), at(20, 200, 0)]
    out += [at(40 + 30 * i, 600 + 300 * i, -300, speed=10.0) for i in range(10)]  # to 310 s
    out.append(at(340, 4000, 1900, bearing=SOUTH, speed=2.0))  # 5,900 m along, slow
    out += [at(360 + 20 * i, 4000, 1700 - 200 * i, bearing=SOUTH) for i in range(4)]
    tr = track(s, out, T0)
    assert max(tr.dists) < 1000
    assert tr.skips == []


def test_after_the_bus_left_its_path_it_rejoins_a_loop_2_km_ahead_and_drives_on():
    s = rectangle(4000, 2000)
    out = [at(0, 0, 0, speed=0.0), at(20, 200, 0)]
    out += [at(40, 400, -200), at(60, 800, -300), at(80, 1400, -300), at(100, 2000, -200)]
    out += [at(120 + 20 * i, 2200 + 200 * i, 0) for i in range(4)]
    tr = track(s, out, T0)
    assert tr.dists[-4:] == [2200, 2400, 2600, 2800]
    assert tr.off_shape == 4


def test_a_bus_that_rejoins_a_loop_past_half_way_and_waits_at_a_stop_keeps_the_re_anchor():
    """Route 6744, December 11: the bus took a short cut to a stop past half
    of the loop, waited there and served the loop's last stops in order."""
    s = rectangle(4000, 2000)  # 12 km; the top edge runs west from 6,000 m
    out = [at(0, 0, 0, speed=0.0), at(20, 200, 0), at(40, 400, 0)]
    out += [at(60, 600, 300, bearing=NORTH, speed=15.0), at(80, 1200, 900, bearing=NORTH)]
    out += [at(100, 2400, 2000, bearing=WEST), at(120, 2200, 2000, bearing=WEST)]  # rejoins
    out += [at(140 + 20 * i, 2000, 2000, bearing=WEST, speed=0.0) for i in range(6)]  # waits
    run = [at(260 + 20 * i, 2000 - 400 * i, 2000, bearing=WEST) for i in range(1, 6)]
    run += [at(360 + 20 * i, 0, 2000 - 400 * i, bearing=SOUTH) for i in range(1, 6)]
    tr = track(s, out + run, T0)
    assert [(round(a), round(b)) for a, b in tr.skips] == [(400, 7600)]
    assert ended_at(tr, s.length - END_ZONE_M) == 460


@pytest.mark.xfail(
    strict=True,
    reason="known limit, events/0.16.0: a bus that stands at a stop after a step past half "
    "a loop is not picked up there; December 11, 2026, route 6744, trip 1155287; "
    "docs/build-notes.md, Loop findings, part 3",
)
def test_a_step_past_half_a_loop_to_a_stop_where_the_bus_stands_8_minutes_holds():
    """Route 6744, December 11: after a silence the bus was at stop 19, 83%
    round the loop, 70 to 95 m off the shape; it stood there 8 minutes and
    then drove the loop's last stops forward."""
    s = rectangle(4000, 2000)  # 12 km; 9,000 m along is (1000, 2000)
    out = [at(0, 0, 0, speed=0.0)] + [at(20 * i, 200 * i, 0) for i in range(1, 11)]  # 2,000 m
    off = [80, 95, 101, 90, 70, 85]  # metres north of the shape: 101 does not fit
    stand = [at(500 + 20 * i, 1000, 2000 + off[i % 6], bearing=WEST, speed=0.0) for i in range(24)]
    run = [at(980 + 20 * i, 1000 - 200 * i, 2000, bearing=WEST) for i in range(1, 6)]
    run += [at(1080 + 20 * i, 0, 2000 - 400 * i, bearing=SOUTH) for i in range(1, 6)]
    tr = track(s, out + stand + run, T0)
    first = next(t - T0 for t, d in zip(tr.times, tr.dists, strict=True) if d > 8900)
    assert first == 500  # the step stands at the first report there
    assert {round(d) for t, d in zip(tr.times, tr.dists, strict=True) if 500 <= t - T0 < 980} == {
        9000
    }
    assert ended_at(tr, s.length - END_ZONE_M) == 1180


def test_a_bus_that_shifts_once_in_a_lot_on_the_road_a_loop_returns_by_is_not_at_its_end():
    """November 30 as traced: the parked bus moved about 50 m once inside
    the lot (still on the shape), stood again, then drove off another way."""
    s = shared_road_loop()
    out = [at(0, 0, 0, bearing=NORTH, speed=0.0)]
    out += [at(900 + 20 * i, 10, 450, bearing=NORTH, speed=0.0) for i in range(3)]
    out += [at(960 + 20 * i, 10, 500, bearing=NORTH, speed=0.0) for i in range(4)]
    run = [at(1040 + 20 * i, 0, 500 + 200 * i, bearing=NORTH) for i in range(1, 3)]
    tr = track(s, out + run, T0)
    assert [d for t, d in zip(tr.times, tr.dists, strict=True) if 900 <= t - T0 < 1040] == []
    assert tr.dists[-1] < 1000


# R4 (events/0.17.0, DUE-78) ----------------------------------------------------


def _side_trip_case():
    import gzip
    import json
    from pathlib import Path

    path = Path(__file__).parent / "fixtures" / "loop-side-trip-2026-11-25.json.gz"
    with gzip.open(path, "rt") as fh:
        case = json.loads(fh.read())
    lats, lons = zip(*case["shape"], strict=True)
    reports = [tuple(r) for r in case["reports"]]
    return Shape.from_latlon(list(lats), list(lons)), reports, case


def test_a_side_trip_down_a_loops_last_road_is_not_a_skip_of_the_loop():
    """Route 6737, November 25, trip 1155002, from the raw positions: 1.8 km
    out, the bus went down the loop's last road and back. Driving back up
    that road, it was re-anchored at 50.8 km of the 54.7 km loop, and stop 36
    got a time 27 minutes early. Then it rejoined the route at 1.8 km and
    drove 19 km of the loop in order. That skip was false: the trip is
    tracked from where the bus rejoined."""
    from pipeline.events.infer import _track

    s, reports, case = _side_trip_case()
    args = (s, reports, case["scheduled_start"], case["last_arrival_m"])
    before = _track(*args)  # events/0.16.0: the false skip
    assert [(round(a, -2), round(b, -2)) for a, b in before.skips] == [(1800, 50800)]
    tr = track(*args, scheduled_end=case["scheduled_end"])
    assert all(b - a < 0.5 * s.length for a, b in tr.skips)
    # The bus was at 6.1 km (stop 7) at about 14:01 PST, 16 minutes after the trip began.
    at_stop_7 = next(t for t, d in zip(tr.times, tr.dists, strict=True) if d >= 6097)
    assert 15 * 60 < at_stop_7 - case["scheduled_start"] < 17 * 60
    # Stop 36, 52.4 km along, is reached only at the end of the run, not during the side trip.
    at_stop_36 = next(t for t, d in zip(tr.times, tr.dists, strict=True) if d >= 52418)
    assert at_stop_36 > case["scheduled_start"] + 40 * 60


def test_without_its_scheduled_end_track_keeps_the_old_rule():
    s, reports, case = _side_trip_case()
    tr = track(s, reports, case["scheduled_start"], case["last_arrival_m"])
    assert len(tr.skips) == 1


def test_a_real_skip_past_half_a_loop_is_kept():
    """A bus that leaves out most of a loop (a short-turn) and reaches its
    end keeps the skip: it never drives the stretch it left out."""
    s = rectangle(4000, 2000)  # 12 km
    out = [at(20 * i, 200 * i, 0) for i in range(6)]  # 1,000 m east
    # Straight to the loop's last road, then south to the end: reports on it re-anchor.
    out += [at(140 + 20 * i, 0, 1600 - 200 * i, bearing=SOUTH) for i in range(9)]
    out += [at(340 + 20 * i, 0, 0, speed=0.0) for i in range(5)]
    tr = track(s, out, T0, scheduled_end=T0 + 3600)
    assert len(tr.skips) == 1 and tr.skips[0][1] - tr.skips[0][0] > 0.5 * s.length
