"""Realistic made-up bus tracks for property tests of the stop-event inference.

A Hypothesis strategy draws one trip and one bus that drives it:

- **The route**: a bent line of 3 to 6 legs, 400 to 1,500 meters each, near
  Coupeville. Each leg turns by up to 60 degrees, so the line never doubles
  back on itself.
- **The stops**: 4 to 8, spread along the line, each up to 25 meters (about
  80 feet) to one side of it, as real stop poles are.
- **The schedule**: Pacific time from 06:00, at a planned speed.
- **The bus**: starts up to 3 minutes late, drives each leg at its own speed
  (6 to 15 m/s, about 13 to 34 mph), waits 0 to 45 seconds at each stop
  (``steady=True``: one speed throughout and no waits), and
  reports every 10 to 30 seconds. Each report is off the true position by up
  to 8 meters (GPS noise). It may go silent for a stretch (a gap), and a
  second bus may take over the trip part way (a relay).

``truth`` gives, for every stop, when the bus really left it: when it moved
``STOP_RADIUS_M`` past the stop along the line, the rule the pipeline
measures. The properties compare the pipeline's times with it.

Nothing reads the clock and every random choice comes from Hypothesis, so a
failing case shrinks and replays.
"""

from __future__ import annotations

import io
import math
import zipfile
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from itertools import pairwise
from typing import Any

from hypothesis import assume
from hypothesis import strategies as st

from pipeline.events.infer import STOP_RADIUS_M

DAY = date(2026, 11, 20)  # a Friday, standard time: GTFS 00:00 is 08:00 UTC
ORIGIN = datetime(2026, 11, 20, 8, 0, tzinfo=UTC)
LAT0, LON0 = 48.2, -122.70
M_PER_DEG_LAT = 111_320.0
M_PER_DEG_LON = M_PER_DEG_LAT * math.cos(math.radians(LAT0))
START_S = 6 * 3600  # the trip's scheduled start, seconds after GTFS midnight
PLANNED_MPS = 9.0


def latlon(x: float, y: float) -> tuple[float, float]:
    """Meters east and north of the origin to latitude and longitude."""
    return LAT0 + y / M_PER_DEG_LAT, LON0 + x / M_PER_DEG_LON


@dataclass
class Line:
    """A polyline in meters, with each vertex's distance along it."""

    xs: list[float]
    ys: list[float]
    at: list[float] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.at = [0.0]
        for i in range(1, len(self.xs)):
            dx, dy = self.xs[i] - self.xs[i - 1], self.ys[i] - self.ys[i - 1]
            self.at.append(self.at[-1] + math.hypot(dx, dy))

    @property
    def length(self) -> float:
        return self.at[-1]

    def point(self, d: float, side: float = 0.0) -> tuple[float, float]:
        """The point ``d`` meters along, ``side`` meters to its left."""
        d = min(max(d, 0.0), self.length)
        i = next((k for k in range(1, len(self.at)) if self.at[k] >= d), len(self.at) - 1)
        seg = self.at[i] - self.at[i - 1]
        f = (d - self.at[i - 1]) / seg if seg else 0.0
        ux, uy = (self.xs[i] - self.xs[i - 1]) / seg, (self.ys[i] - self.ys[i - 1]) / seg
        x = self.xs[i - 1] + f * (self.xs[i] - self.xs[i - 1]) - side * uy
        y = self.ys[i - 1] + f * (self.ys[i] - self.ys[i - 1]) + side * ux
        return x, y


@dataclass
class World:
    """One trip, the bus (or buses) that drove it, and the truth."""

    line: Line
    stop_at: list[float]  # meters along the line
    stop_side: list[float]  # meters to the side of the line
    scheduled: list[float]  # seconds after GTFS midnight, one per stop
    reports: list[tuple[str, float, float, float]]  # (vehicle, seconds after GTFS midnight, x, y)
    truth: list[float]  # when the bus left each stop (passed it plus STOP_RADIUS_M)
    motion: list[tuple[float, float]]  # (time, meters along), the bus's true path
    silence: tuple[float, float] | None  # a stretch with no reports, if any
    every: int = 20  # seconds between reports
    handover: float | None = None  # when the second bus took over, if one did

    def zip_bytes(self, extra_trip: bool = False) -> bytes:
        """The schedule as a GTFS zip. ``extra_trip`` adds a second trip that
        names a stop missing from ``stops.txt`` (bug 13)."""
        shape = "".join(
            f"SH,{lat:.7f},{lon:.7f},{i}\n"
            for i, (lat, lon) in enumerate(
                latlon(x, y) for x, y in zip(self.line.xs, self.line.ys, strict=True)
            )
        )
        stops, times = [], []
        for i, (d, side, t) in enumerate(
            zip(self.stop_at, self.stop_side, self.scheduled, strict=True)
        ):
            lat, lon = latlon(*self.line.point(d, side))
            stops.append(f"S{i},Stop {i},{lat:.7f},{lon:.7f}\n")
            times.append(f"T1,{clock(t)},{clock(t)},S{i},{i + 1}\n")
        trips = "route_id,service_id,trip_id,shape_id\nR1,WK,T1,SH\n"
        if extra_trip:
            trips += "R1,WK,T2,SH\n"
            times.append(f"T2,{clock(START_S + 3600)},{clock(START_S + 3600)},S0,1\n")
            times.append(f"T2,{clock(START_S + 3900)},{clock(START_S + 3900)},GONE,2\n")
        files = {
            "agency.txt": "agency_id,agency_name\n1,IT\n",
            "routes.txt": "route_id,route_short_name\nR1,1\n",
            "calendar.txt": (
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,"
                "start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20271231\n"
            ),
            "trips.txt": trips,
            "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n" + shape,
            "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\n" + "".join(stops),
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            + "".join(times),
        }
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for name, text in files.items():
                z.writestr(name, text)
        return buf.getvalue()

    def vehicle_rows(self) -> list[dict[str, Any]]:
        """The reports as the parsed vehicles table gives them to the pipeline."""
        rows = []
        for vehicle, t, x, y in self.reports:
            lat, lon = latlon(x, y)
            rows.append(
                {
                    "vehicle_key": vehicle,
                    "trip_id": "T1",
                    "lat": lat,
                    "lon": lon,
                    "vehicle_ts": ORIGIN + timedelta(seconds=t),
                    "bearing": None,
                    "speed": None,
                }
            )
        return rows

    def when_at(self, d: float) -> float:
        """When the bus first reached ``d`` meters along the line."""
        for (t0, d0), (t1, d1) in pairwise(self.motion):
            if d0 < d <= d1:
                return t0 + (t1 - t0) * (d - d0) / (d1 - d0)
        return self.motion[0][0] if d <= self.motion[0][1] else self.motion[-1][0]

    def along_at(self, t: float) -> float:
        """Where the bus really was at time ``t``, meters along the line."""
        pts = self.motion
        if t <= pts[0][0]:
            return pts[0][1]
        for (t0, d0), (t1, d1) in pairwise(pts):
            if t0 <= t <= t1:
                return d0 + (d1 - d0) * (t - t0) / (t1 - t0) if t1 > t0 else d1
        return pts[-1][1]


def clock(seconds: float) -> str:
    s = round(seconds)
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


@st.composite
def worlds(draw: st.DrawFn, gaps: bool = True, relays: bool = True, steady: bool = False) -> World:
    # The line: legs that turn by at most 60 degrees from the one before.
    heading = draw(st.floats(0, 2 * math.pi))
    xs, ys = [0.0], [0.0]
    for _ in range(draw(st.integers(3, 6))):
        heading += math.radians(draw(st.floats(-60, 60)))
        length = draw(st.floats(400, 1500))
        xs.append(xs[-1] + length * math.cos(heading))
        ys.append(ys[-1] + length * math.sin(heading))
    line = Line(xs, ys)

    # The stops: the first at the start, the last at the end, the rest at
    # least 250 m from each other, so their 40 m circles never overlap.
    n = draw(st.integers(4, 8))
    inner = sorted(draw(st.lists(st.floats(250, line.length - 250), min_size=n - 2,
                                 max_size=n - 2)))  # fmt: skip
    stop_at = [0.0]
    for d in inner:
        if d - stop_at[-1] >= 250 and line.length - d >= 250:
            stop_at.append(d)
    stop_at.append(line.length)
    sides = [draw(st.floats(-25, 25)) for _ in stop_at]
    scheduled = [float(START_S + round(d / PLANNED_MPS / 60) * 60) for d in stop_at]

    # The bus: a late start, a speed for each stretch between stops, a wait
    # at each stop. motion is its true (time, distance) path.
    t: float = START_S + draw(st.integers(0, 180))
    speeds = [draw(st.floats(6, 15)) for _ in stop_at[1:]]  # speeds[k]: stop k to k + 1
    if steady:
        speeds = [speeds[0]] * len(speeds)
    motion = [(t - 120.0, 0.0), (t, 0.0)]  # waiting at the first stop, then leaves
    truth = [t + STOP_RADIUS_M / speeds[0]]
    for i in range(1, len(stop_at)):
        t += (stop_at[i] - stop_at[i - 1]) / speeds[i - 1]
        motion.append((t, stop_at[i]))
        if i == len(stop_at) - 1:
            truth.append(t)  # the last stop: its arrival
            break
        t += 0 if steady else draw(st.integers(0, 45))
        motion.append((t, stop_at[i]))
        truth.append(t + STOP_RADIUS_M / speeds[i])
    motion.append((t + 120.0, line.length))  # waits at the last stop

    # Reports: every 10 to 30 s, each off by up to 8 m; a silence, maybe.
    world = World(line, stop_at, sides, scheduled, [], truth, motion, None)
    every = draw(st.integers(10, 30))
    silence = None
    if gaps and draw(st.booleans()):
        a = draw(st.floats(motion[1][0], motion[-2][0]))
        silence = (a, a + draw(st.floats(130, 400)))
    handover = None
    if relays and draw(st.booleans()):
        handover = draw(st.floats(motion[2][0], motion[-3][0]))
    rt = motion[0][0]
    while rt <= motion[-1][0]:
        if not (silence and silence[0] <= rt <= silence[1]):
            x, y = line.point(world.along_at(rt))
            x += draw(st.floats(-8, 8))
            y += draw(st.floats(-8, 8))
            bus = "B2" if handover is not None and rt >= handover else "B1"
            world.reports.append((bus, float(round(rt)), x, y))
        rt += every
    world.silence = silence
    world.every = every
    world.handover = handover
    # Each bus's report times must differ (the feed's timestamps are whole
    # seconds and the pipeline keeps one report per second per bus).
    seen: set[tuple[str, float]] = set()
    kept = []
    for r in world.reports:
        if (r[0], r[1]) not in seen:
            seen.add((r[0], r[1]))
            kept.append(r)
    world.reports = kept
    return world


# Loops: one bus drives a loop route twice, trip T1 and then trip T2.


@dataclass
class Loop:
    """A loop route driven twice by one bus: trip ``T1``, a layover at the
    terminal, then trip ``T2`` from the same place. Each trip's first and
    last stop is the same stop, ``S0``, as at Harbor Station.

    ``truth[trip]`` gives, for each stop in order, when the bus left it
    (passed it plus ``STOP_RADIUS_M``); the last entry is when the bus came
    within ``STOP_RADIUS_M`` of the terminal at the end of the lap.
    ``switch`` is when the reports began to carry ``T2``'s id; before the
    end of ``T1`` when the feed showed the next trip early (bug 1)."""

    line: Line
    stop_at: list[float]  # one lap: 0 first, line.length last (the same place)
    stop_side: list[float]
    scheduled: dict[str, list[float]]
    reports: list[tuple[str, float, float, float]]  # (trip id, time, x, y); one bus, "B1"
    truth: dict[str, list[float]]
    motion: list[tuple[float, float]]  # (time, meters along both laps, 0 to 2 laps)
    every: int
    switch: float
    silence: tuple[float, float] | None = None

    @property
    def lap(self) -> float:
        return self.line.length

    def position(self, d: float) -> tuple[float, float]:
        return self.line.point(d - self.lap if d > self.lap else d)

    def along_at(self, t: float) -> float:
        return World.along_at(self, t)  # type: ignore[arg-type]

    def when_at(self, d: float) -> float:
        return World.when_at(self, d)  # type: ignore[arg-type]

    def zip_bytes(self) -> bytes:
        n = len(self.stop_at)
        shape = "".join(
            f"SH,{lat:.7f},{lon:.7f},{i}\n"
            for i, (lat, lon) in enumerate(
                latlon(x, y) for x, y in zip(self.line.xs, self.line.ys, strict=True)
            )
        )
        stops = []
        for i in range(n - 1):
            lat, lon = latlon(*self.line.point(self.stop_at[i], self.stop_side[i]))
            stops.append(f"S{i},Stop {i},{lat:.7f},{lon:.7f}\n")
        times = [
            f"{trip},{clock(t)},{clock(t)},S{i % (n - 1)},{i + 1}\n"
            for trip, sched in self.scheduled.items()
            for i, t in enumerate(sched)
        ]
        files = {
            "agency.txt": "agency_id,agency_name\n1,IT\n",
            "routes.txt": "route_id,route_short_name\nR1,1\n",
            "calendar.txt": (
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,"
                "start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20271231\n"
            ),
            "trips.txt": "route_id,service_id,trip_id,shape_id\nR1,WK,T1,SH\nR1,WK,T2,SH\n",
            "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n" + shape,
            "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\n" + "".join(stops),
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            + "".join(times),
        }
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for name, text in files.items():
                z.writestr(name, text)
        return buf.getvalue()

    def vehicle_rows(self) -> list[dict[str, Any]]:
        rows = []
        for trip, t, x, y in self.reports:
            lat, lon = latlon(x, y)
            rows.append(
                {
                    "vehicle_key": "B1",
                    "trip_id": trip,
                    "lat": lat,
                    "lon": lon,
                    "vehicle_ts": ORIGIN + timedelta(seconds=t),
                    "bearing": None,
                    "speed": None,
                }
            )
        return rows


def _turn(line: Line, i: int) -> float:
    """The turn at corner ``i`` of a closed line, in degrees (0: straight on)."""
    n = len(line.xs) - 1
    a, b, c = (i - 1) % n, i % n, (i + 1) % n
    h1 = math.atan2(line.ys[b] - line.ys[a], line.xs[b] - line.xs[a])
    h2 = math.atan2(line.ys[c] - line.ys[b], line.xs[c] - line.xs[b])
    return abs(math.degrees((h2 - h1 + math.pi) % (2 * math.pi) - math.pi))


@st.composite
def loops(draw: st.DrawFn, early: bool = True, gaps: bool = False, parked: bool = False) -> Loop:
    """``early``: the reports may carry ``T2``'s id from any moment of
    ``T1``, even its start. ``parked``: the bus never drives ``T1``; it
    shows ``T1``'s id for 15 minutes while parked 2 to 4 km from the loop,
    then drives ``T2`` (bug 34; November 25, 2026, vehicle 20386)."""
    # The loop: 5 to 8 corners around a center, in order of angle, so the
    # line never crosses itself; it ends where it starts.
    k = draw(st.integers(5, 8))
    turn = draw(st.floats(0, 2 * math.pi))
    xs, ys = [], []
    for i in range(k):
        a = turn + 2 * math.pi * i / k + math.radians(draw(st.floats(-10, 10)))
        r = draw(st.floats(500, 1200))
        xs.append(r * math.cos(a))
        ys.append(r * math.sin(a))
    line = Line([*xs, xs[0]], [*ys, ys[0]])
    # Corners of at most 90 degrees: buses slow down for sharper turns,
    # which this bus (one speed between stops) does not.
    assume(all(_turn(line, i) <= 90 for i in range(len(xs))))
    lap = line.length

    # The stops of one lap: S0 at the start and again at the end, the rest
    # at least 250 m from each other and from the terminal.
    inner = sorted(draw(st.lists(st.floats(250, lap - 250), min_size=2, max_size=6)))
    stop_at = [0.0]
    for d in inner:
        corner = min(abs(d - v) for v in line.at)
        if d - stop_at[-1] >= 250 and lap - d >= 250 and corner >= 60:
            stop_at.append(d)  # 60 m from a corner: its place on the line is clear
    # At least one stop between: a trip of only the terminal, twice, could
    # be timed at either end, and no real loop trip is like that.
    assume(len(stop_at) >= 2)
    stop_at.append(lap)
    sides = [draw(st.floats(-25, 25)) for _ in stop_at[:-1]]
    sides.append(sides[0])
    first = [float(START_S + round(d / PLANNED_MPS / 60) * 60) for d in stop_at]
    layover = 60 * draw(st.integers(5, 15))
    second = [t - first[0] + first[-1] + layover for t in first]

    # The bus: two laps, each with its own speeds and waits, a layover at
    # the terminal in between. Reports at most 300 m (about 1,000 feet)
    # apart: a loop runs through town.
    every = draw(st.integers(10, 30))
    t: float = START_S + draw(st.integers(0, 180))
    motion = [(t - 120.0, 0.0), (t, 0.0)]
    truth: dict[str, list[float]] = {}
    for trip, sched, base in (("T1", first, 0.0), ("T2", second, lap)):
        if trip == "T2":
            t = max(t + 60, sched[0] + draw(st.integers(0, 120)))  # leaves after a layover
            motion.append((t, base))
        speeds = [draw(st.floats(6, min(15.0, 300 / every))) for _ in stop_at[1:]]
        times = [t + STOP_RADIUS_M / speeds[0]]
        for i in range(1, len(stop_at)):
            t += (stop_at[i] - stop_at[i - 1]) / speeds[i - 1]
            motion.append((t, base + stop_at[i]))
            if i == len(stop_at) - 1:
                break
            t += draw(st.integers(0, 45))
            motion.append((t, base + stop_at[i]))
            times.append(t + STOP_RADIUS_M / speeds[i])
        truth[trip] = times
    motion.append((t + 120.0, 2 * lap))

    loop = Loop(line, stop_at, sides, {"T1": first, "T2": second}, [], truth, motion, 0, 0.0)
    for trip, base in (("T1", 0.0), ("T2", lap)):
        loop.truth[trip].append(loop.when_at(base + lap - STOP_RADIUS_M))
    arrived = loop.when_at(lap)
    loop.switch = arrived
    if early and draw(st.booleans()):
        loop.switch = draw(st.floats(motion[0][0], arrived))
    if gaps and draw(st.booleans()):
        a = draw(st.floats(motion[1][0], motion[-2][0]))
        loop.silence = (a, a + draw(st.floats(130, 400)))
    loop.every = every
    rt = motion[0][0]
    seen: set[float] = set()
    while rt <= motion[-1][0]:
        s = float(round(rt))
        if s not in seen and not (loop.silence and loop.silence[0] <= rt <= loop.silence[1]):
            seen.add(s)
            x, y = loop.position(loop.along_at(rt))
            x += draw(st.floats(-8, 8))
            y += draw(st.floats(-8, 8))
            loop.reports.append(("T1" if rt < loop.switch else "T2", s, x, y))
        rt += loop.every
    if parked:
        # Parked far away under T1's id, then the layover and T2 as before.
        a = draw(st.floats(0, 2 * math.pi))
        r = draw(st.floats(2000, 4000))
        start = motion[0][0]
        loop.switch = start
        loop.reports = [
            ("T1", float(round(start + k * loop.every)), r * math.cos(a), r * math.sin(a))
            for k in range(int(min(900.0, arrived - start - 60)) // loop.every)
        ] + [("T2", s, x, y) for _, s, x, y in loop.reports if s >= arrived]
    return loop
