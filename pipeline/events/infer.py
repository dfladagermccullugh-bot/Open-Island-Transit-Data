"""Infer when each bus reached and left each scheduled stop.

Implements docs/methods.md, section 3. For one service day and the Passio
static version pinned to it:

1. Every stop of a trip is placed on the trip's shape, in stop order.
2. The trip's position reports (from the parsed vehicles table) are those
   carrying its ``trip_id`` with a vehicle timestamp within the scheduled
   window +/- ``WINDOW_MIN``, less any report ``pipeline/glitch.py`` marks
   as a GPS glitch (since ``events/0.4.0``; counted in ``glitch_reports``).
   If several vehicles carry the same trip id, the one with the most
   reports is used and the count is kept.
3. Tracking starts at the first report near the start of the shape (a bus
   often shows its next trip id while finishing the previous trip) and stops
   when the bus reaches the end. Each report is projected onto the shape,
   searching only a window ahead of the last matched distance (this handles
   loops and repeated stops). Reports more than ``OFF_SHAPE_M`` from the
   shape, or moving against its direction, are counted and not used.
   Distance along the shape is kept non-decreasing, so GPS jitter cannot
   create a second crossing. If two consecutive reports lie on a later part
   of the shape, heading its way, tracking moves there and the stretch in
   between is recorded as not driven (the published shape can include a
   branch a trip does not take). Since ``events/0.16.0``, a report back in
   the start zone after tracking reached less than ``RESTART_M`` restarts
   tracking there (a short false start); on a loop a re-anchor past half
   of it stands only if the next reports follow it, and a step past half
   of it in the window also needs the bus to move on at least ``STILL_M``;
   after
   the bus has been off its path, a step of more than ``RESTART_M`` on a
   loop also needs the next reports to follow it.
4. Arrival at a stop is the moment the bus first comes within
   ``STOP_RADIUS_M`` of it along the shape; departure is the moment it moves
   beyond that distance. Each is interpolated linearly between the two
   reports either side. If those reports are more than ``MAX_GAP_S`` apart
   the event is recorded as not observed. The first stop has a departure
   only; the last stop an arrival only.
5. Since ``events/0.6.0``, a first-stop departure or last-stop arrival that
   step 4 could not time is timed by the terminal rule (``_terminal``). Since
   ``events/0.11.0`` the rule also replaces a first-stop departure that step 4
   did time, when the bus is still inside the circle ``LINGER_S`` after that
   time: it parked past the stop's mapped point, or in a bay up to
   ``LAYOVER_RADIUS_M`` away, and drove off later (``_waited``).
   buses lay over in bays 45 to 160 meters from where the schedule puts
   the stop, so the moment the bus leaves, or comes into, a circle of
   ``TERMINAL_RADIUS_M`` around the stop is used, interpolated between the
   two reports either side, if they are at most ``MAX_GAP_S`` apart. The
   last-stop arrival needs a timed stop earlier in the trip and is the
   first entry after it; the first-stop departure needs a timed stop later
   in the trip and is the last exit before it. Not used when the next or
   previous stop lies within ``TERMINAL_CLEAR_M`` of the terminal.
   Since ``events/0.14.0``, when the circle of ``TERMINAL_RADIUS_M`` gives no
   time, the circle of ``LAYOVER_RADIUS_M`` is tried, if the bus waited in
   it at least ``LINGER_S`` (``_bay``): a bus that parks in a bay 100 to 160
   meters from the stop's mapped point. At the first stop, the bus must be
   outside the circle at the trip's next timed event, read between the
   reports either side of it, not at the last report before it.
   Since ``events/0.15.0``, when neither circle gives a time, the circle of
   ``TERMINAL_RADIUS_M`` is tried once more with the bus's one report just
   outside the trip's window added: the last report before the window's
   start (first stop) or the first report after its end (last stop), from
   the bus's own timeline (``_edge``). At loop terminals the window often
   closes 100 to 155 meters from the stop, when the bus leaves its next
   trip's first stop, while that next report lies inside the circle. The
   time stands only if that report is one of the two that give it; the
   terminal rule's other checks apply unchanged. Not on the side of a relay.
6. Since ``events/0.7.0``, a trip no report names, which the feed does not
   mark canceled, is tracked over the free reports of a bus the trip
   updates name for it, if the fit passes the checks of
   ``pipeline/events/stale.py`` (``_stale_pass``).

Every scheduled stop of every scheduled trip gets a row, observed or not.
A stop that cannot be placed on the shape in stop order, within
``MAX_STOP_OFFSET_M`` of it, gets the status ``unplaced`` and no time.
"""

from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

import numpy as np

from pipeline import glitch
from pipeline.common import Row, epoch_s
from pipeline.events import continuity, onrequest, stale
from pipeline.events.geometry import _KX, _KY, Shape, to_xy
from pipeline.geo import meters_between
from pipeline.gtfs.schedule import Trip, day_origin, scheduled_trips
from pipeline.gtfs.tables import rows as _rows
from pipeline.gtfs.tables import seconds as _seconds
from pipeline.gtfs.timepoints import is_timepoint
from pipeline.gtfs.zipread import ZipContents

# 0.17.0: a skip past half a loop that the bus then drove is false (DUE-78, December 16);
# 0.16.0: a short false start at the first stop restarts tracking; on a loop a re-anchor
#         past half of it stands only if the next reports follow it, no parked jump past
#         half of it, and after the bus left its path no step of more than RESTART_M that
#         the next reports do not follow (December 15);
# 0.15.0: the bus's report just outside the trip's window at either end (December 14);
# 0.14.0: bays beyond 100 m at either end, the bus's place at stop 1's time (December 14);
# 0.13.0: loops whose ends share a road: start visits, first match, long jumps (December 14);
# 0.12.0: a bus that has not moved stays put after a silence (STILL_M, December 14);
# 0.11.0: a bus that waits at the first stop leaves when it drives off (December 10);
# 0.10.0: stop order across unplaced stops, relay spans (session 3, December 4);
# 0.9.0: near-pass checks and on-request stops (DQ3 decisions)
EVENTS_VERSION = "events/0.17.0"

WINDOW_MIN = 30
OFF_SHAPE_M = 100.0
STOP_RADIUS_M = 40.0
MAX_GAP_S = 120.0
MAX_SPEED_MS = 35.0  # 126 km/h: the search window ahead of the last position
STILL_M = 30.0  # a report this close to the last tracked one: the bus has not moved
BACKTRACK_M = 50.0
START_ZONE_M = 300.0  # a report this close to the start of the shape starts tracking
END_ZONE_M = 50.0  # tracking stops this close to the end of the shape
LATE_JOIN_S = 120.0  # without a report near the start, track from 2 min before departure
LOOP_RUN_SHARE = 0.5  # on a loop, a visit to the start zone after this share of it is the end
LOOKAHEAD_REPORTS = 3  # on a loop, the reports that must confirm a jump past half of it
RESTART_M = 1000.0  # back in the start zone before tracking reached this: the trip restarts
SKIP_DRIVEN_SHARE = 0.25  # on a loop, a skip the bus later drove this much of was false
DRIVE_STEP_S = 60.0  # ... followed in steps no longer than the window allows in this time
MOVING_MS = 3.0  # above this speed, the bearing is trusted
WRONG_WAY_DEG = 120.0  # bearing this far from the shape's heading: moving the other way
REANCHOR_M = 30.0  # a report this close to a later part of the shape may re-anchor there
REANCHOR_DEG = 45.0  # ... if the bus's bearing is this close to the shape's heading
STOP_PASS_M = 150.0  # a shape passing within this distance of a stop may serve it
MAX_STOP_OFFSET_M = 150.0  # a stop farther than this from its shape is not placed
UNPLACED_COST_M = 10_000.0  # cost of leaving a stop out of the placement
TERMINAL_RADIUS_M = 100.0  # a bus inside this circle of a first or last stop is at it
TERMINAL_CLEAR_M = 200.0  # ... unless the stop next to the terminal is this close to it
# Since events/0.11.0: a first-stop departure timed on the route line is
# replaced by the bus's last exit from the terminal circle when the bus is
# still inside the circle LINGER_S after that time. The circle is
# TERMINAL_RADIUS_M, or LAYOVER_RADIUS_M for a bay farther out (Coupeville
# ferry: 118 m); the smaller one the bus waited in is used.
LINGER_S = 60.0
LAYOVER_RADIUS_M = 160.0
NEAR_STOP_M = 100.0  # the bus must pass this close to a stop's place on the shape to time it


@dataclass
class StaticData:
    shapes: dict[str, Shape]
    trips: dict[str, Row]
    stop_times: dict[str, list[Row]]  # trip id -> rows in stop order
    stops: dict[str, Row]
    _placed: dict[tuple, list[Placement]] = field(default_factory=dict)

    @classmethod
    def load(cls, contents: ZipContents) -> StaticData:
        pts: dict[str, list[tuple[int, float, float]]] = defaultdict(list)
        for r in _rows(contents, "shapes.txt"):
            pts[r["shape_id"]].append(
                (int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"]))
            )
        shapes = {}
        for sid, p in pts.items():
            p.sort()
            shapes[sid] = Shape.from_latlon([a[1] for a in p], [a[2] for a in p])
        stop_times: dict[str, list[Row]] = defaultdict(list)
        for r in _rows(contents, "stop_times.txt"):
            stop_times[r["trip_id"]].append(r)
        for rows in stop_times.values():
            rows.sort(key=lambda r: int(r["stop_sequence"]))
        return cls(
            shapes=shapes,
            trips={t["trip_id"]: t for t in _rows(contents, "trips.txt")},
            stop_times=dict(stop_times),
            stops={s["stop_id"]: s for s in _rows(contents, "stops.txt")},
        )

    @classmethod
    def of(cls, contents: ZipContents) -> StaticData:
        """``load``, done once for each schedule and kept with its files, so
        days that share a schedule share its shapes and stop placements."""
        if "static_data" not in contents.derived:
            contents.derived["static_data"] = cls.load(contents)
        return contents.derived["static_data"]

    def place_stops(self, trip_id: str) -> list[Placement] | None:
        """Where each stop of the trip lies on its shape, in stop order.

        A shape can pass a stop more than once (loops, out-and-back
        segments). Each stop's candidates are every pass within
        ``STOP_PASS_M`` plus the nearest point, if it is within
        ``MAX_STOP_OFFSET_M``; the placement keeps stops in order along the
        shape and minimises the sum of their offsets (dynamic programming).
        A stop with no candidate in order is left unplaced, at a cost of
        ``UNPLACED_COST_M``: it gets no distance and no times."""
        trip = self.trips[trip_id]
        shape = self.shapes.get(trip.get("shape_id", ""))
        if shape is None:
            return None
        ids = tuple(r["stop_id"] for r in self.stop_times.get(trip_id, []))
        key = (trip["shape_id"], ids)
        if key not in self._placed:
            cands = [
                [
                    c
                    for c in shape.passes(
                        float(self.stops[s]["stop_lat"]),
                        float(self.stops[s]["stop_lon"]),
                        STOP_PASS_M,
                    )
                    if c[1] <= MAX_STOP_OFFSET_M
                ]
                for s in ids
            ]
            self._placed[key] = order_stops(cands)
        return self._placed[key]


Placement = tuple[float | None, float | None]  # (metres along the shape, offset), or Nones


def order_stops(cands: list[list[tuple[float, float]]]) -> list[Placement]:
    """Choose one (distance, offset) candidate per stop so that distances
    never decrease and the summed offset is smallest. A stop left out is
    (None, None). See ``place_stops``."""
    if not cands:
        return []
    # Each state: (cost, distance reached, back-pointer into the previous row, offset or None).
    rows: list[list[tuple[float, float, int, float | None]]] = []
    prev: list[tuple[float, float, int, float | None]] = [(0.0, 0.0, -1, None)]
    for opts in cands:
        row: list[tuple[float, float, int, float | None]] = []
        for along, off in opts:
            best = min(
                ((c + off, k) for k, (c, d, _, _) in enumerate(prev) if d <= along + 1e-6),
                default=None,
            )
            if best is not None:
                row.append((best[0], along, best[1], off))
        # Unplaced: carry the cheapest previous state's distance forward, and
        # also every earlier state that reached a shorter distance and is not
        # beaten on both cost and distance by another (since events/0.10.0).
        # Carrying only the cheapest could lock later stops out: on a loop
        # its distance may lie past them. The extra states come after the
        # cheapest, so where they do not help, ties resolve as before.
        k = min(range(len(prev)), key=lambda k: prev[k][0])
        row.append((prev[k][0] + UNPLACED_COST_M, prev[k][1], k, None))
        for m in _shorter_front(prev, k):
            row.append((prev[m][0] + UNPLACED_COST_M, prev[m][1], m, None))
        rows.append(row)
        prev = row
    j = min(range(len(prev)), key=lambda k: prev[k][0])
    out: list[Placement] = []
    for row in reversed(rows):
        _, at, back, offset = row[j]
        out.append((at, offset) if offset is not None else (None, None))
        j = back
    return out[::-1]


def _shorter_front(states: list[tuple[float, float, int, float | None]], k: int) -> list[int]:
    """Indices of the states that reached a shorter distance than state
    ``k`` and that no other state beats or equals on both cost and distance
    (the first of equals is kept), in order of distance."""
    out: list[int] = []
    best_cost = math.inf
    # Walking from the shortest distance up, a state is kept only if it is
    # cheaper than every state at a shorter or equal distance.
    for m in sorted(range(len(states)), key=lambda m: (states[m][1], states[m][0], m)):
        if states[m][1] >= states[k][1]:
            break
        if states[m][0] < best_cost:
            out.append(m)
            best_cost = states[m][0]
    return out


@dataclass
class Track:
    """A vehicle's progress along one trip's shape."""

    times: list[float]  # epoch seconds
    dists: list[float]  # non-decreasing metres along the shape
    reports: int = 0
    before_start: int = 0  # dropped: before the bus was seen at the start of the trip
    after_end: int = 0  # dropped: after the bus reached the end of the shape
    off_shape: int = 0  # dropped: more than OFF_SHAPE_M from the shape
    wrong_direction: int = 0  # dropped: moving against the shape's direction
    skips: list[tuple[float, float]] = field(default_factory=list)  # stretches not driven
    # When each skip was taken: (last report before it, the report that re-anchored).
    skip_times: list[tuple[float, float]] = field(default_factory=list, repr=False, compare=False)


def _angle(a: float, b: float) -> float:
    return abs((a - b + 180) % 360 - 180)


def track(
    shape: Shape,
    reports: list[tuple],
    scheduled_start: float,
    last_arrival_m: float | None = None,
    scheduled_end: float | None = None,
) -> Track:
    """Follow one vehicle along a trip's shape.

        ``reports``: (epoch seconds, lat, lon, bearing, speed), sorted by time,
        one per timestamp. Tracking starts at the first report within
        ``START_ZONE_M`` of the start of the shape (a bus waiting at the terminal
        often already carries the next trip's id while finishing the previous
        one), or rather at the report nearest the start during that first visit
    to the start zone (``_nearest_start``, since ``events/0.5.0``). If there is
    none, it starts at the first report from
        ``scheduled_start`` minus ``LATE_JOIN_S``, wherever it is. It ends when
        the bus is within ``END_ZONE_M`` of the end of the shape, but never
        before it has reached ``last_arrival_m``, the point where arrival at the
        last stop is timed (otherwise a report just short of that point would end
        tracking and lose the arrival).

        If the bus leaves out part of the shape (the published shape has a
        branch this trip did not drive), reports stop matching the search
        window. Tracking then moves forward to a later part of the shape when two
        consecutive reports lie on it (see ``_forward_pass``), and records the
        stretch left out in ``skips``; stops in it get no time.

    Since ``events/0.13.0``, on a loop (``_is_loop``), whose start and end
    may share a road: a first report near only the end of the shape does
    not start tracking there, and a step forward of more than
    ``LOOP_RUN_SHARE`` of the loop is taken only when the next
    ``LOOKAHEAD_REPORTS`` reports all follow it (``_fits``). Before, a
    report just past the terminal after a silence could be placed at the end
    of the loop, and the run was lost.

    Since ``events/0.16.0``: a report that does not fit the search window
    but lies in the start zone, not moving against the shape, restarts
    tracking there while tracking has reached less than ``RESTART_M``, and
    on a loop only while the bus could not yet have driven round it
    (``_restart``). The reports before it count in ``before_start``. A bus
    that left the first stop, turned and came back had not begun the trip.
    On a loop, a re-anchor (``_forward_pass``) past ``LOOP_RUN_SHARE`` of
    it stands only if the next ``LOOKAHEAD_REPORTS`` reports follow it
    (``_fits``) without reaching ``end_at``: a re-anchor that only leads to
    the loop's end is the bus coming back to its first stop. A step that
    long in the search window also needs the next reports to follow it and
    the bus to move on at least ``STILL_M``, unless it reaches the end or
    no report follows (``_jump_holds``): a bus parked on the road a loop
    returns by is not at the trip's end.
    After the bus has been off its path (a report was rejected since the
    last tracked one), a step of more than ``RESTART_M`` on a loop also
    needs the next reports to follow it: a bus driving the loop in reverse
    can otherwise be picked up again at the wrong place.

    Since ``events/0.17.0``, on a loop: a skip of more than
    ``LOOP_RUN_SHARE`` of it is false when, after it, the bus drives
    through at least ``SKIP_DRIVEN_SHARE`` of the stretch it skipped, in
    order, starting before ``scheduled_end`` (``_drove_skipped``). The bus
    had gone down the loop's last road and back, then driven the loop.
    The trip is then tracked again with no long step or re-anchor from the
    skip until the bus came back to the stretch (route 6737, November 25,
    2026, trip 1155002)."""
    tr = _track(shape, reports, scheduled_start, last_arrival_m)
    if scheduled_end is None or not _is_loop(shape):
        return tr
    for (a, b), (before, at) in zip(tr.skips, tr.skip_times, strict=True):
        if b - a <= LOOP_RUN_SHARE * shape.length:
            continue
        back = _drove_skipped(shape, reports, before, a, b, scheduled_end)
        if back is not None:
            return _track(shape, reports, scheduled_start, last_arrival_m, hold=(at, back))
    return tr


def _track(
    shape: Shape,
    reports: list[tuple],
    scheduled_start: float,
    last_arrival_m: float | None,
    hold: tuple[float, float] | None = None,
) -> Track:
    """``track`` without the check for false skips. ``hold``: (from, to)
    epoch seconds in which no step past ``LOOP_RUN_SHARE`` of a loop and no
    re-anchor is taken."""
    loop = _is_loop(shape)
    tr = Track([], [], reports=len(reports))
    start = _start_visit(shape, reports, scheduled_start)
    if start is None:
        late = scheduled_start - LATE_JOIN_S
        start = next((k for k, r in enumerate(reports) if r[0] >= late), len(reports))
    tr.before_start = start
    end_at = max(shape.length - END_ZONE_M, min(last_arrival_m or 0.0, shape.length))
    pending: tuple[float, float, str] | None = None  # a report that may re-anchor tracking
    here: tuple[float, float] | None = None  # where the last tracked report was
    strayed = False  # a report was rejected since the last tracked one
    for k in range(start, len(reports)):
        ts, lat, lon, bearing, speed = reports[k]
        if tr.dists and tr.dists[-1] >= end_at:
            tr.after_end = len(reports) - k
            break
        if not tr.dists:
            hit = shape.project(lat, lon)
            # On a loop the start and end coincide; prefer the start.
            if hit and hit[0] > 0.9 * shape.length:
                early = shape.project(lat, lon, 0.0, 0.1 * shape.length)
                if early and early[1] <= OFF_SHAPE_M:
                    hit = early
                elif loop:
                    # Near only the end of a loop: the bus is on the road it
                    # will come back by, not finishing the trip. Wait for a
                    # report that places it.
                    hit = None
        else:
            last, dt = tr.dists[-1], max(ts - tr.times[-1], 0.0)
            ahead = MAX_SPEED_MS * dt
            if here is not None and meters_between(*here, lat, lon) <= STILL_M:
                # The bus has not moved, however long it was silent: on a loop
                # the window would otherwise reach the end, where it stands too.
                ahead = STILL_M
            hit = shape.project(lat, lon, max(last - BACKTRACK_M, 0.0), last + BACKTRACK_M + ahead)
            held = hold is not None and hold[0] <= ts < hold[1]
            if (
                loop
                and hit is not None
                and hit[1] <= OFF_SHAPE_M
                and hit[0] - last > LOOP_RUN_SHARE * shape.length
                and (held or not _jump_holds(shape, reports, k, hit[0], end_at))
            ):
                # After a silence the window reaches the end of the loop,
                # whose road the bus may also leave by. A jump past half the
                # loop stands only if the next reports follow it.
                hit = None
            elif (
                loop
                and strayed
                and hit is not None
                and hit[1] <= OFF_SHAPE_M
                and hit[0] - last > RESTART_M
                and not _jump_holds(shape, reports, k, hit[0], end_at)
            ):
                # The bus has been off its path (a reverse run, a detour)
                # while the window grew: a long step back onto the loop
                # stands only if the next reports follow it.
                hit = None
        if tr.dists and (hit is None or hit[1] > OFF_SHAPE_M):
            again = _restart(shape, tr, loop, ts, lat, lon, bearing, speed)
            if again is not None:
                # Back at the first stop after a short false start: the trip
                # begins here, and what was tracked before it is dropped.
                tr.times, tr.dists, tr.skips, tr.skip_times = [ts], [again], [], []
                tr.off_shape = tr.wrong_direction = 0
                tr.before_start = k
                pending, here, strayed = None, (lat, lon), False
                continue
        if hit is None or hit[1] > OFF_SHAPE_M:
            kind = "off_shape"
        elif _against(shape, hit[0], bearing, speed):
            kind = "wrong_direction"
        else:
            pending, strayed = None, False
            here = (lat, lon)
            tr.times.append(ts)
            tr.dists.append(max(hit[0], tr.dists[-1]) if tr.dists else hit[0])
            continue
        setattr(tr, kind, getattr(tr, kind) + 1)
        if not tr.dists:
            continue
        strayed = True
        jump = _forward_pass(shape, lat, lon, bearing, speed, tr.dists[-1])
        agree = (
            jump is not None
            and pending is not None
            and pending[1] <= jump <= pending[1] + BACKTRACK_M + MAX_SPEED_MS * (ts - pending[0])
        )
        if (
            agree
            and loop
            and jump is not None
            and jump - tr.dists[-1] > LOOP_RUN_SHARE * shape.length
            and (
                _fits(shape, reports, k, jump)[1] < min(LOOKAHEAD_REPORTS, len(reports) - k - 1)
                or _fits(shape, reports, k, jump)[0] >= end_at
            )
        ):
            # A re-anchor past half of a loop stands only if the next
            # reports follow it and do not reach the end: a re-anchor that
            # only leads to the loop's end is the bus coming back to its
            # first stop.
            jump, agree = None, False
        if agree and hold is not None and hold[0] <= ts < hold[1]:
            agree = False  # a skip found false (``track``): the bus has not come back yet
        if agree and jump is not None and pending is not None:
            # Two reports in a row agree: the bus left out part of the shape.
            setattr(tr, pending[2], getattr(tr, pending[2]) - 1)
            setattr(tr, kind, getattr(tr, kind) - 1)
            tr.skips.append((tr.dists[-1], pending[1]))
            tr.skip_times.append((tr.times[-1], ts))
            tr.times += [pending[0], ts]
            tr.dists += [pending[1], jump]
            pending, strayed = None, False
        else:
            pending = (ts, jump, kind) if jump is not None else None
    return tr


def _is_loop(shape: Shape) -> bool:
    """The shape ends where it starts: within ``START_ZONE_M``."""
    return math.hypot(shape.x[-1] - shape.x[0], shape.y[-1] - shape.y[0]) <= START_ZONE_M


def _drove_skipped(
    shape: Shape, reports: list[tuple], after: float, a: float, b: float, until: float
) -> float | None:
    """When the bus, after epoch seconds ``after``, began to drive through
    the skipped stretch from ``a`` to ``b`` (metres along a loop): the time
    of the first report of a run, starting before ``until``, that reaches at
    least ``SKIP_DRIVEN_SHARE`` of the stretch in order. None if it never
    did. Each report must lie within ``OFF_SHAPE_M`` of the stretch, not
    moving against it, and no farther on than the search window of
    ``track`` allows in ``DRIVE_STEP_S``: a report past the stretch's end,
    after a silence, does not count as driving it."""
    prev, last_t, start = a, after, None
    for ts, lat, lon, bearing, speed in reports:
        if ts <= after:
            continue
        step = BACKTRACK_M + MAX_SPEED_MS * min(ts - last_t, DRIVE_STEP_S)
        hit = shape.project(lat, lon, max(prev - BACKTRACK_M, a), min(prev + step, b))
        if hit is None or hit[1] > OFF_SHAPE_M or _against(shape, hit[0], bearing, speed):
            continue
        if start is None:
            if ts >= until:
                return None
            start = ts
        prev, last_t = max(prev, hit[0]), ts
        if prev - a >= SKIP_DRIVEN_SHARE * (b - a):
            return start
    return None


def _follow(shape: Shape, rows: list[tuple], along: float, t: float) -> tuple[float, int]:
    """Follow the bus from ``along`` at time ``t`` through ``rows`` with the
    search window of ``track``: (the farthest point reached, how many of the
    rows fit the window)."""
    prev, n = along, 0
    for ts, lat, lon, *_ in rows:
        hi = prev + BACKTRACK_M + MAX_SPEED_MS * max(ts - t, 0.0)
        hit = shape.project(lat, lon, max(prev - BACKTRACK_M, 0.0), hi)
        if hit is not None and hit[1] <= OFF_SHAPE_M:
            n += 1
            prev, t = max(prev, hit[0]), ts
    return prev, n


def _fits(shape: Shape, reports: list[tuple], k: int, along: float) -> tuple[float, int]:
    """Of the ``LOOKAHEAD_REPORTS`` reports after ``k``, the bus being at
    ``along`` at report ``k``: the farthest point they reach and how many
    fit the search window (``_follow``)."""
    return _follow(shape, reports[k + 1 : k + 1 + LOOKAHEAD_REPORTS], along, reports[k][0])


def _jump_holds(shape: Shape, reports: list[tuple], k: int, along: float, end_at: float) -> bool:
    """Whether a step to ``along`` at report ``k``, past ``LOOP_RUN_SHARE``
    of a loop, stands: the next ``LOOKAHEAD_REPORTS`` reports (as many as
    there are) all follow it, and, since ``events/0.16.0``, the bus moves on
    from it at least ``STILL_M``, unless the step reaches ``end_at`` or no
    report follows. A bus parked on the road a loop returns by is not at
    the trip's end."""
    rest = len(reports) - k - 1
    farthest, n = _fits(shape, reports, k, along)
    if n < min(LOOKAHEAD_REPORTS, rest):
        return False
    return along >= end_at or rest == 0 or farthest - along >= STILL_M


def _restart(
    shape: Shape,
    tr: Track,
    loop: bool,
    ts: float,
    lat: float,
    lon: float,
    bearing: float | None,
    speed: float | None,
) -> float | None:
    """Where tracking restarts at a report that did not fit the search
    window, or None (since ``events/0.16.0``). It restarts when the report
    lies in the start zone (within ``START_ZONE_M`` of the start of the
    shape and ``OFF_SHAPE_M`` of it), not moving against the shape, and
    tracking has reached less than ``RESTART_M``: the bus left the first
    stop, turned and came back, and had not begun the trip. On a loop, whose
    start zone is also its end, only while the bus could not yet have
    driven round it at ``MAX_SPEED_MS`` since tracking began."""
    if max(tr.dists) >= RESTART_M:
        return None
    if loop and ts - tr.times[0] >= shape.length / MAX_SPEED_MS:
        return None
    hit = shape.project(lat, lon, 0.0, START_ZONE_M)
    if hit is None or hit[0] >= START_ZONE_M or hit[1] > OFF_SHAPE_M:
        return None
    if _against(shape, hit[0], bearing, speed):
        return None
    return hit[0]


def _start_visit(shape: Shape, reports: list[tuple], scheduled_start: float) -> int | None:
    """Where tracking starts: the report nearest the start of the shape
    during the bus's visit to the start zone (within ``START_ZONE_M``) that
    ends nearest the scheduled departure; None if the bus was never there.

    Since ``events/0.5.0``. Before, tracking started at the first report in
    the zone. A bus arriving at a terminal often comes in along the road it
    will leave by, so that report can lie well past the first stop, and the
    departure was lost (``past_when_first_seen``). With reports borrowed
    from before the trip (``pipeline/events/continuity.py``), the bus may
    also have passed through the zone earlier, on its way from the depot.

    Since ``events/0.13.0``, on a loop, a visit the bus reached after
    driving half the loop since the trip began is the trip's end, not its
    start (``_loop_starts``); with no other visit, the late join applies."""
    visits: list[tuple[int, int, float]] = []  # (nearest report, last report, its along)
    firsts: list[int] = []  # each visit's first report
    for k, r in enumerate(reports):
        hit = shape.project(r[1], r[2], 0.0, START_ZONE_M)
        inside = bool(hit) and hit[1] <= OFF_SHAPE_M and hit[0] < START_ZONE_M
        if not inside:
            continue
        if visits and visits[-1][1] == k - 1:
            best, _, along = visits[-1]
            visits[-1] = (k, k, hit[0]) if hit[0] < along else (best, k, along)
        else:
            visits.append((k, k, hit[0]))
            firsts.append(k)
    if _is_loop(shape):
        ok = _loop_starts(shape, reports, scheduled_start, firsts)
        visits = [v for v, keep in zip(visits, ok, strict=True) if keep]
    if not visits:
        return None
    chosen = min(visits, key=lambda v: (abs(reports[v[1]][0] - scheduled_start), v[1]))
    return chosen[0]


def _loop_starts(
    shape: Shape, reports: list[tuple], scheduled_start: float, firsts: list[int]
) -> list[bool]:
    """For each visit to the start zone of a loop (by its first report),
    whether it can start the trip: not if the bus reached it after driving
    at least ``LOOP_RUN_SHARE`` of the loop since the trip began (the first
    report from ``scheduled_start`` minus ``LATE_JOIN_S``). That visit is
    the trip's end, as when the trip's first report is already past the
    terminal. A visit that began before the trip did always counts.

    The bus is followed in order, as ``track`` does, from its first report
    near the first tenth of the loop: a best match over the whole shape
    could land on a far pass of a road the loop drives twice."""
    late = scheduled_start - LATE_JOIN_S
    begin = next((k for k, r in enumerate(reports) if r[0] >= late), len(reports))
    out = []
    for first in firsts:
        ran = 0.0
        for j in range(begin, first):
            hit = shape.project(reports[j][1], reports[j][2], 0.0, 0.1 * shape.length)
            if hit is not None and hit[1] <= OFF_SHAPE_M:
                ran = _follow(shape, reports[j + 1 : first], hit[0], reports[j][0])[0] - hit[0]
                break
        out.append(first < begin or ran < LOOP_RUN_SHARE * shape.length)
    return out


def _against(shape: Shape, along: float, bearing: float | None, speed: float | None) -> bool:
    """Moving against the shape's direction at that distance along it."""
    return (
        bearing is not None
        and (speed or 0.0) >= MOVING_MS
        and _angle(bearing, shape.heading(along)) > WRONG_WAY_DEG
    )


def _forward_pass(
    shape: Shape, lat: float, lon: float, bearing: float | None, speed: float | None, last: float
) -> float | None:
    """The first later part of the shape the report lies on, heading the same
    way as the bus: within ``REANCHOR_M``, bearing within ``REANCHOR_DEG``.
    None if the bus is not clearly moving."""
    if bearing is None or (speed or 0.0) < MOVING_MS:
        return None
    for along, off in shape.passes(lat, lon, REANCHOR_M):
        if (
            along > last + BACKTRACK_M
            and off <= REANCHOR_M
            and _angle(bearing, shape.heading(along)) <= REANCHOR_DEG
        ):
            return along
    return None


def crossing(tr: Track, boundary: float) -> tuple[float | None, float | None, str]:
    """When the track first reaches ``boundary``: (epoch seconds or None,
    seconds between the two reports used, status)."""
    if not tr.dists:
        return None, None, "no_reports"
    if any(a < boundary < b for a, b in tr.skips):
        return None, None, "skipped"
    # The first report at or past the boundary. Distances along the shape
    # never go down within a track, so a binary search finds the same report
    # a scan from the start would.
    k = bisect_left(tr.dists, boundary)
    if k == len(tr.dists):
        return None, None, "not_reached"
    if k == 0:
        return None, None, "past_when_first_seen"
    d, d0, t0, t1 = tr.dists[k], tr.dists[k - 1], tr.times[k - 1], tr.times[k]
    gap = t1 - t0
    if gap > MAX_GAP_S:
        return None, gap, "gap"
    return t0 + (boundary - d0) / (d - d0) * gap, gap, "observed"


def bracket(tr: Track, boundary: float) -> tuple[float | None, float | None]:
    """The tracked reports either side of ``boundary`` (epoch seconds, or
    None where there is none): for a ``gap`` both, for ``not_reached`` the
    last report tracked, for ``past_when_first_seen`` the first. Since
    ``events/0.8.0``; ``pipeline/quality/quiet.py`` reads them."""
    k = bisect_left(tr.dists, boundary)
    before = tr.times[k - 1] if 0 < k <= len(tr.times) else None
    after = tr.times[k] if k < len(tr.times) else None
    return before, after


def _source(tr: Track, boundary: float, sources: dict[float, str]) -> str:
    """Where the two reports that timed a crossing came from: ``own`` if
    both carried the trip's id, else how the other one was found."""
    k = bisect_left(tr.dists, boundary)
    pair = {sources.get(tr.times[k - 1], "own"), sources.get(tr.times[k], "own")}
    return _pick(list(pair)) or "own"


def _pick(found: list[str]) -> str | None:
    """One source for a stop: the least direct of those that timed it."""
    for name in (
        stale.SOURCE,
        "relay",
        "borrowed_within",
        "borrowed_before",
        "borrowed_after",
        "own",
    ):
        if name in found:
            return name
    return None


def _at(origin: datetime, seconds: int | None) -> datetime | None:
    return origin + timedelta(seconds=seconds) if seconds is not None else None


def _dt(x: float | None) -> datetime | None:
    return datetime.fromtimestamp(x, UTC) if x is not None else None


def infer_day(
    day: date,
    contents: ZipContents,
    vehicles: list[Row],
    timepoints: set[tuple[str, str, str]] | None = None,
    static: StaticData | None = None,
    trips: list[Trip] | None = None,
    named: dict[str, set[str]] | None = None,
    canceled: set[str] | frozenset[str] = frozenset(),
    on_request: onrequest.OnRequest | None = None,
) -> tuple[list[Row], list[Row]]:
    """Return (stop events, trip summaries) for every scheduled trip.

    ``static`` and ``trips`` may be passed to reuse work already done on the
    same schedule. ``named``: trip id -> the vehicle keys the trip updates
    name for it, for the stale trip id rule (step 6); ``canceled``: trips the
    feed marks canceled, which that rule leaves alone. A trip whose
    schedule rows cannot be read (a stop or trip missing from the static
    files) still gets a trip summary, with ``problem`` set, and no stop
    events."""
    static = static or StaticData.of(contents)
    timepoints = timepoints or set()
    on_request = on_request or set()
    origin = day_origin(day)
    margin = timedelta(minutes=WINDOW_MIN)

    glitches = glitch.flag(vehicles)
    by_trip: dict[str, list[Row]] = defaultdict(list)
    for v in vehicles:
        if v["trip_id"] is not None and v["vehicle_ts"] is not None and v["lat"] is not None:
            by_trip[v["trip_id"]].append(v)
    lines = continuity.timelines(vehicles, glitches.removed)

    # Pass 1: each trip's own reports and the vehicle they came from.
    todo = list(trips if trips is not None else scheduled_trips(contents, day))
    picked: list[tuple[str | None, dict[float, Row], int, int]] = []
    relays: list[continuity.Relay | None] = []
    for trip in todo:
        lo, hi = trip.start - margin, trip.end + margin
        per_vehicle: dict[str, dict[float, Row]] = defaultdict(dict)
        dropped: dict[str, set[float]] = defaultdict(set)
        for v in by_trip.get(trip.trip_id, []):
            if lo <= v["vehicle_ts"] <= hi:
                if (v["vehicle_key"], v["vehicle_ts"]) in glitches.removed:
                    dropped[v["vehicle_key"]].add(epoch_s(v["vehicle_ts"]))
                    continue
                per_vehicle[v["vehicle_key"]].setdefault(epoch_s(v["vehicle_ts"]), v)
        vehicle_key = max(per_vehicle, key=lambda k: len(per_vehicle[k]), default=None)
        own = per_vehicle[vehicle_key] if vehicle_key else {}
        n_dropped = len(dropped.get(vehicle_key, ())) if vehicle_key else 0
        picked.append((vehicle_key, own, len(per_vehicle), n_dropped))
        relays.append(continuity.relay(per_vehicle, vehicle_key) if vehicle_key else None)

    # Pass 2, in each vehicle's order of trips: add the reports the same bus
    # sent under another trip id or none (pipeline/events/continuity.py).
    order = continuity.vehicle_order(todo, [p[0] for p in picked], [p[1] for p in picked])
    results: dict[int, tuple[list[Row], Row]] = {}
    own_spans: dict[int, tuple[float, float]] = {}  # the trip's own bus, relay left out
    for vehicle_key, indexes in order.items():
        prev_end: float | None = None
        for pos, i in enumerate(indexes):
            trip = todo[i]
            _, own, n_vehicles, n_dropped = picked[i]
            line = lines.get(vehicle_key, []) if vehicle_key else []
            # Borrow no report from after the bus left its next trip's
            # first stop.
            next_leaves = None
            if vehicle_key and pos + 1 < len(indexes):
                j = indexes[pos + 1]
                next_leaves = _leaves_first_stop(todo[j], static, picked[j][1])
            window = continuity.trip_window(trip, margin, prev_end, next_leaves)
            relay = relays[i]
            reports, sources = continuity.reports_for(own, line, window, relay)
            edges = _edges(line, window, relay)
            stop_events, summary, span = _one_trip(
                trip, static, reports, sources, timepoints, origin, vehicle_key, n_vehicles,
                n_dropped, relay, on_request, edges,
            )  # fmt: skip
            if span is not None:
                prev_end = span[1]
                own_spans[i] = span
            results[i] = (stop_events, summary)

    if named:
        _stale_pass(
            todo, picked, results, lines, static, timepoints, origin, named, canceled, on_request,
            own_spans,
        )  # fmt: skip

    events: list[Row] = []
    trips_out: list[Row] = []
    for i in range(len(todo)):
        stop_events, summary = results[i]
        events += stop_events
        trips_out.append(summary)
    return events, trips_out


def _stale_pass(
    todo: list[Trip],
    picked: list[tuple[str | None, dict[float, Row], int, int]],
    results: dict[int, tuple[list[Row], Row]],
    lines: dict[str, list[continuity.Report]],
    static: StaticData,
    timepoints: set[tuple[str, str, str]],
    origin: datetime,
    named: dict[str, set[str]],
    canceled: set[str] | frozenset[str],
    on_request: onrequest.OnRequest | None = None,
    own_spans: dict[int, tuple[float, float]] | None = None,
) -> None:
    """Step 6: time the trips no report names from the free reports of a
    bus the trip updates name for them (``pipeline/events/stale.py``).
    Changes ``results`` in place."""
    margin = timedelta(minutes=WINDOW_MIN).total_seconds()
    taken: dict[str, list[tuple[float, float]]] = defaultdict(list)  # vehicle -> spans used
    for i, (_, summary) in results.items():
        span = (own_spans or {}).get(i)
        if summary["vehicle_key"] and span is not None:
            taken[summary["vehicle_key"]].append(span)
        if summary.get("relay_vehicle_key") and summary.get("relay_from"):
            taken[summary["relay_vehicle_key"]].append(
                (epoch_s(summary["relay_from"]), epoch_s(summary["relay_to"]))
            )

    def fit(trip: Trip, reports: list[tuple]) -> tuple[list[Row], Row, stale.Fit]:
        sources = dict.fromkeys((r[0] for r in reports), stale.SOURCE)
        evs, summ, _ = _one_trip(
            trip, static, reports, sources, timepoints, origin, None, 0, 0, None, on_request
        )
        return evs, summ, stale.measure(evs, summ)

    silent = sorted(
        (i for i, p in enumerate(picked) if p[0] is None and todo[i].trip_id not in canceled),
        key=lambda i: (todo[i].start, todo[i].trip_id),
    )
    for i in silent:
        trip = todo[i]
        buses = sorted(named.get(trip.trip_id, ()))
        if not buses or results[i][1]["problem"]:
            continue
        lo, hi = epoch_s(trip.start) - margin, epoch_s(trip.end) + margin
        best: tuple[tuple, str, list[Row], Row, tuple[float, float]] | None = None
        outcome = "not_reporting"
        for key in buses:
            spans = taken[key]
            free = [
                r
                for r in lines.get(key, [])
                if lo <= r[0] <= hi and not any(a <= r[0] <= b for a, b in spans)
            ]
            if not free:
                continue
            evs, summ, f = fit(trip, free)
            failed = stale.check(f)
            span = (
                (epoch_s(summ["first_report_used"]), epoch_s(summ["last_report_used"]))
                if summ.get("first_report_used")
                else None
            )
            if failed is None and span is not None:
                stretch = [r for r in free if span[0] <= r[0] <= span[1]]
                if any(span[0] < a and b < span[1] for a, b in spans):
                    failed = "overlap"
                elif any(
                    stale.rivals(f, fit(other, stretch)[2])
                    for other in todo
                    if other.trip_id != trip.trip_id
                    and epoch_s(other.start) - margin <= span[1]
                    and epoch_s(other.end) + margin >= span[0]
                ):
                    failed = "rival_trip"
            if failed is not None:
                if outcome == "not_reporting" or stale.CHECKS.index(failed) > stale.CHECKS.index(
                    outcome
                ):
                    outcome = failed  # the check the best candidate got furthest to
                continue
            assert span is not None
            rank = (-f.timed_share, abs(f.deviation_s or 0.0), key)
            if best is None or rank < best[0]:
                best = (rank, key, evs, summ, span)
        if best is None:
            results[i][1]["stale_trip_id_check"] = outcome
            continue
        _, key, evs, summ, span = best
        for e in evs:
            e["vehicle_key"] = key
        summ["vehicle_key"] = key
        summ["stale_trip_id_check"] = "timed"
        results[i] = (evs, summ)
        taken[key].append(span)


Edges = tuple[continuity.Report | None, continuity.Report | None]


def _edges(
    line: list[continuity.Report], window: tuple[float, float], relay: continuity.Relay | None
) -> Edges:
    """The bus's last report before a trip's window and its first report
    after it (step 5, since ``events/0.15.0``), or None. None on the side
    where a relay bus drove the trip: the chosen bus was elsewhere then."""
    if not line:
        return None, None
    lo, hi = window
    times = [r[0] for r in line]
    a, b = bisect_left(times, lo), bisect_right(times, hi)
    before = line[a - 1] if a > 0 else None
    after = line[b] if b < len(line) else None
    if relay is not None:
        if relay.side == "before":
            before = None
        else:
            after = None
    return before, after


def _leaves_first_stop(trip: Trip, static: StaticData, own: dict[float, Row]) -> float | None:
    """When a bus left a trip's first stop, from the trip's own reports
    alone: the first report it tracked beyond the departure point, or None."""
    if not own:
        return None
    try:
        shape = static.shapes.get(static.trips[trip.trip_id].get("shape_id", ""))
        placed = static.place_stops(trip.trip_id)
    except (KeyError, ValueError):
        return None
    if shape is None or not placed or placed[0][0] is None:
        return None
    reports = sorted((t, v["lat"], v["lon"], v["bearing"], v["speed"]) for t, v in own.items())
    tr = track(shape, reports, epoch_s(trip.start), None)
    k = bisect_left(tr.dists, placed[0][0] + STOP_RADIUS_M)
    return tr.times[k] if k < len(tr.dists) else None


def _one_trip(
    trip: Trip,
    static: StaticData,
    reports: list[tuple],
    sources: dict[float, str],
    timepoints: set[tuple[str, str, str]],
    origin: datetime,
    vehicle_key: str | None,
    n_vehicles: int,
    n_dropped: int,
    relay: continuity.Relay | None = None,
    on_request: onrequest.OnRequest | None = None,
    edges: Edges = (None, None),
) -> tuple[list[Row], Row, tuple[float, float] | None]:
    """Stop events and the trip summary of one trip, and the span (first,
    last epoch seconds) of the reports of the trip's own bus it used (None if
    it used none).

    Since ``events/0.10.0`` the relay columns (``relay_vehicle_key``,
    ``reports_relay``, ``relay_from``, ``relay_to``) count only the relay
    bus's reports that tracking or the terminal rule used, and the time
    returned leaves the relay bus's reports out. Before, a relay bus's
    reports never compared with the shape widened its span, and after an
    "after" relay its last report closed the window from which the first
    bus's next trip may borrow, and held the first bus as busy in step 6."""
    counts = Counter(sources[r[0]] for r in reports)
    summary: Row = {
        "trip_id": trip.trip_id,
        "route_id": trip.route_id,
        "scheduled_start": trip.start,
        "scheduled_end": trip.end,
        "vehicles_with_trip_id": n_vehicles,
        "vehicle_key": vehicle_key,
        "position_reports": counts["own"],
        "glitch_reports": n_dropped,
        "reports_borrowed_before": counts["borrowed_before"],
        "reports_borrowed_after": counts["borrowed_after"],
        "reports_borrowed_within": counts["borrowed_within"],
        "relay_vehicle_key": None,
        "reports_relay": 0,
        "relay_from": None,
        "relay_to": None,
        "reports_stale_trip_id": counts[stale.SOURCE],
        "stale_trip_id_check": None,
        "problem": None,
    }
    try:
        meta = static.trips[trip.trip_id]
        shape = static.shapes.get(meta.get("shape_id", ""))
        placed = static.place_stops(trip.trip_id)
        stop_rows = static.stop_times.get(trip.trip_id, [])
        direction = meta.get("direction_id") or ""
        ends = (_point(static, stop_rows, 0), _point(static, stop_rows, -1))
        clear = (
            _apart(static, stop_rows, 0, 1),
            _apart(static, stop_rows, -1, -2),
        )
        tr, stop_events, used = _trip_events(
            trip, direction, stop_rows, placed, shape, reports, timepoints, origin, sources,
            ends, clear, on_request, edges,
        )  # fmt: skip
    except (KeyError, ValueError) as exc:
        summary.update(dict.fromkeys(_TRACK_FIELDS), problem=f"{type(exc).__name__}: {exc}")
        return [], summary, None
    for e in stop_events:
        e["vehicle_key"] = vehicle_key
    relay_times = [t for t in used if sources.get(t) == "relay"]
    mine = [t for t in used if sources.get(t) != "relay"]
    summary.update(
        {
            "relay_vehicle_key": relay.vehicle_key if relay and relay_times else None,
            "reports_relay": len(relay_times),
            "relay_from": _dt(min(relay_times)) if relay_times else None,
            "relay_to": _dt(max(relay_times)) if relay_times else None,
            "reports_used": len(tr.dists),
            "first_report_used": _dt(used[0]) if used else None,
            "last_report_used": _dt(used[-1]) if used else None,
            "reports_before_start": tr.before_start,
            "reports_after_end": tr.after_end,
            "off_shape_reports": tr.off_shape,
            "wrong_direction_reports": tr.wrong_direction,
            "shape_id": meta.get("shape_id"),
            "shape_length_m": round(shape.length, 1) if shape is not None else None,
            "max_distance_m": round(tr.dists[-1], 1) if tr.dists else None,
            "shape_skips": len(tr.skips),
            "skipped_m": round(sum(b - a for a, b in tr.skips), 1),
        }
    )
    return stop_events, summary, ((mine[0], mine[-1]) if mine else None)


def _point(static: StaticData, stop_rows: list[Row], i: int) -> tuple[float, float] | None:
    if not stop_rows:
        return None
    s = static.stops[stop_rows[i]["stop_id"]]
    return float(s["stop_lat"]), float(s["stop_lon"])


def _apart(static: StaticData, stop_rows: list[Row], i: int, j: int) -> bool:
    """Whether the terminal ``i`` lies farther than ``TERMINAL_CLEAR_M`` from
    the stop ``j`` next to it, so that its circle holds no other stop."""
    if len(stop_rows) < 2:
        return False
    a, b = _point(static, stop_rows, i), _point(static, stop_rows, j)
    return a is not None and b is not None and meters_between(*a, *b) > TERMINAL_CLEAR_M


_TRACK_FIELDS = (
    "reports_used",
    "first_report_used",
    "last_report_used",
    "reports_before_start",
    "reports_after_end",
    "off_shape_reports",
    "wrong_direction_reports",
    "shape_id",
    "shape_length_m",
    "max_distance_m",
    "shape_skips",
    "skipped_m",
)


def _trip_events(
    trip: Trip,
    direction: str,
    stop_rows: list[Row],
    placed: list[Placement] | None,
    shape: Shape | None,
    reports: list[tuple],
    timepoints: set[tuple[str, str, str]],
    origin: datetime,
    sources: dict[float, str] | None = None,
    ends: tuple[tuple[float, float] | None, tuple[float, float] | None] = (None, None),
    clear: tuple[bool, bool] = (False, False),
    on_request: onrequest.OnRequest | None = None,
    edges: Edges = (None, None),
) -> tuple[Track, list[Row], list[float]]:
    """Track one trip and time its stops. Also returns the span (first, last
    epoch seconds) of the reports used, by the track or the terminal rule;
    since ``events/0.10.0`` every such time, sorted (empty if none), so the
    caller can tell which bus each came from."""
    n = len(stop_rows)
    last_sd = placed[-1][0] if placed else None
    if shape is not None:
        tr = track(
            shape,
            reports,
            epoch_s(trip.start),
            last_sd - STOP_RADIUS_M if last_sd is not None else None,
            epoch_s(trip.end),
        )
    else:
        tr = Track([], [], reports=len(reports))
    out: list[Row] = []
    for i, st in enumerate(stop_rows):
        sd, offset = placed[i] if placed else (None, None)
        arr_s, dep_s = _seconds(st["arrival_time"]), _seconds(st["departure_time"])
        row: Row = {
            "trip_id": trip.trip_id,
            "route_id": trip.route_id,
            "vehicle_key": None,
            "stop_sequence": int(st["stop_sequence"]),
            "stop_id": st["stop_id"],
            "is_first_stop": i == 0,
            "is_last_stop": i == n - 1,
            "is_timepoint": is_timepoint(timepoints, trip.route_id, direction, st["stop_id"]),
            "stop_distance_m": round(sd, 1) if sd is not None else None,
            "stop_offset_m": round(offset, 1) if offset is not None else None,
            "scheduled_arrival": _at(origin, arr_s),
            "scheduled_departure": _at(origin, dep_s),
        }
        found: list[str] = []
        for kind, sign, skip in (("arrival", -1, i == 0), ("departure", 1, i == n - 1)):
            if skip:
                t, gap, status = None, None, "not_applicable"
            elif placed is None:
                t, gap, status = None, None, "no_shape"
            elif sd is None:
                t, gap, status = None, None, "unplaced"
            else:
                t, gap, status = crossing(tr, sd + sign * STOP_RADIUS_M)
            row[f"{kind}_time"] = _dt(t)
            row[f"{kind}_gap_s"] = round(gap, 1) if gap is not None else None
            row[f"{kind}_status"] = status
            if status == "observed" and sources is not None and sd is not None:
                found.append(_source(tr, sd + sign * STOP_RADIUS_M, sources))
            if kind == ("arrival" if i == n - 1 else "departure"):
                # The event the untimed reason reads (pipeline/events/ontime.py).
                around: tuple[float | None, float | None] = (None, None)
                if status in UNTIMED and sd is not None:
                    around = bracket(tr, sd + sign * STOP_RADIUS_M)
                row["report_before"], row["report_after"] = (_dt(x) for x in around)
        row["report_source"] = _pick(found)
        out.append(row)
    used = list(tr.times)
    if sources is not None and n >= 2:
        terminals = ((0, "departure", ends[0], clear[0]), (n - 1, "arrival", ends[1], clear[1]))
        for i, kind, point, ok in terminals:
            row = out[i]
            if point is None or not ok:
                continue
            found_t: tuple[float, float, str, list[float]] | None = None
            if row[f"{kind}_status"] in UNTIMED:
                found_t = _terminal(reports, sources, point, out, i)
                if found_t is None:
                    found_t = _bay(reports, sources, point, out, i)
                if found_t is None:
                    found_t = _edge(reports, sources, point, out, i, edges[0 if i == 0 else 1])
            elif row[f"{kind}_status"] != "observed":
                continue
            start = found_t[0] if found_t else row[f"{kind}_time"]
            if kind == "departure" and start is not None:
                t0 = start if isinstance(start, float) else start.timestamp()
                found_t = _waited(reports, sources, point, out, t0) or found_t
            if found_t is None:
                continue
            t, gap, source, pair = found_t
            row[f"{kind}_time"], row[f"{kind}_gap_s"] = _dt(t), round(gap, 1)
            row[f"{kind}_status"], row["report_source"] = "observed", source
            row["report_before"] = row["report_after"] = None
            used += pair
    if shape is not None and used:
        span = (min(used), max(used))
        path = [r for r in reports if span[0] - 0.001 <= r[0] <= span[1] + 0.001]
        sched = [(_seconds(st["arrival_time"]), _seconds(st["departure_time"])) for st in stop_rows]
        _near_checks(out, shape, path, sources, sched, on_request or set())
    return tr, out, sorted(set(used))


def _nearest(
    path: list[tuple], lat: float, lon: float
) -> tuple[float, float | None, float | None, int | None]:
    """The bus's nearest pass of a point: (metres, epoch seconds, seconds
    between the two reports, index of the first) over the reports and the
    straight lines between two reports at most ``MAX_GAP_S`` apart."""
    if not path:
        return math.inf, None, None, None
    px, py = to_xy([r[1] for r in path], [r[2] for r in path])
    ax, ay = to_xy(lat, lon)
    qx, qy = float(ax), float(ay)
    best: tuple[float, float | None, float | None, int | None] = (math.inf, None, None, None)
    for k in range(len(path)):
        d = math.hypot(float(px[k]) - qx, float(py[k]) - qy)
        if d < best[0] - 1e-9:
            best = (d, path[k][0], 0.0, k)
        if k + 1 < len(path) and path[k + 1][0] - path[k][0] <= MAX_GAP_S:
            dx, dy = float(px[k + 1] - px[k]), float(py[k + 1] - py[k])
            seg2 = dx * dx + dy * dy
            if seg2 <= 0:
                continue
            u = ((qx - float(px[k])) * dx + (qy - float(py[k])) * dy) / seg2
            u = 0.0 if u < 0.0 else 1.0 if u > 1.0 else u
            d = math.hypot(float(px[k]) + u * dx - qx, float(py[k]) + u * dy - qy)
            if d < best[0] - 1e-9:
                dt = path[k + 1][0] - path[k][0]
                best = (d, path[k][0] + u * dt, dt, k)
    return best


def _times(rows: list[Row]) -> list[float]:
    """Every time already set on these stop events, as epoch seconds."""
    return [
        epoch_s(r[f"{x}_time"])
        for r in rows
        for x in ("arrival", "departure")
        if r[f"{x}_time"] is not None
    ]


def _near_checks(
    rows: list[Row],
    shape: Shape,
    path: list[tuple],
    sources: dict[float, str] | None,
    sched: list[tuple[int | None, int | None]],
    on_request: onrequest.OnRequest,
) -> None:
    """Step 7 (since ``events/0.9.0``), from the bus's own path: the
    reports tracking or the terminal rule used, and the straight lines
    between two of them at most ``MAX_GAP_S`` apart.

    1. A stop timed by tracking the shape whose place on the shape the bus
       never came within ``NEAR_STOP_M`` of loses its time (status
       ``not_near``): the time was drawn across a stretch the bus left out.
    2. A stop tracking calls ``skipped`` that the bus passed within
       ``NEAR_STOP_M`` of is timed at the bus's nearest pass of the point
       where tracking would time it (``STOP_RADIUS_M`` past the stop, or
       before it for an arrival), if that moment lies between the trip's
       neighbouring times. ``report_source`` is ``nearest_`` and where the
       reports came from. This covers a shape that draws a road twice
       (route 60 near Castle Park) and stops at the edge of a stretch the
       bus left out.
    3. A timepoint whose printed time is marked on request
       (``pipeline/events/onrequest.py``) and that the bus never came within
       ``NEAR_STOP_M`` of gets status ``on_request``: nobody asked for it,
       so it was not a scheduled departure. The on-time stage leaves it out
       of every count and counts it apart."""
    n = len(rows)

    def point(along: float) -> tuple[float, float]:
        a = min(max(along, 0.0), shape.length)
        x, y = float(np.interp(a, shape.cum, shape.x)), float(np.interp(a, shape.cum, shape.y))
        return y / _KY, x / _KX

    for i, row in enumerate(rows):
        sd = row["stop_distance_m"]
        if sd is None:
            continue
        near_stop = _nearest(path, *point(sd))[0] <= NEAR_STOP_M
        for kind, sign in (("arrival", -1), ("departure", 1)):
            status = row[f"{kind}_status"]
            if (
                status == "observed"
                and not near_stop
                and not (row["report_source"] or "").startswith("terminal_")
            ):
                row[f"{kind}_time"], row[f"{kind}_gap_s"] = None, None
                row[f"{kind}_status"] = "not_near"
            elif status == "skipped":
                d, t, gap, k = _nearest(path, *point(sd + sign * STOP_RADIUS_M))
                if d > NEAR_STOP_M or t is None or gap is None or k is None:
                    continue
                before = _times(rows[:i])
                after = _times(rows[i + 1 :])
                if (before and t < max(before)) or (after and t > min(after)):
                    continue
                row[f"{kind}_time"], row[f"{kind}_gap_s"] = _dt(t), round(gap, 1)
                row[f"{kind}_status"] = "observed"
                if kind == ("arrival" if i == n - 1 else "departure"):
                    pair = [sources.get(path[k][0], "own")] if sources else ["own"]
                    if gap > 0 and sources:
                        pair.append(sources.get(path[k + 1][0], "own"))
                    row["report_source"] = f"nearest_{_pick(pair) or 'own'}"
        kind = "arrival" if i == n - 1 else "departure"
        seconds = sched[i][0] if i == n - 1 else sched[i][1]
        if (
            row["is_timepoint"]
            and row[f"{kind}_status"] in ("skipped", "not_near")
            and not near_stop
            and onrequest.is_on_request(on_request, row["route_id"], row["stop_id"], seconds)
        ):
            for k2 in ("arrival", "departure"):
                if row[f"{k2}_status"] in ("skipped", "not_near"):
                    row[f"{k2}_status"] = "on_request"


# Statuses of a first-stop departure or last-stop arrival the terminal rule may time.
UNTIMED = frozenset({"gap", "not_reached", "past_when_first_seen"})


def _waited(
    reports: list[tuple],
    sources: dict[float, str],
    point: tuple[float, float],
    rows: list[Row],
    t0: float,
) -> tuple[float, float, str, list[float]] | None:
    """A first-stop departure timed on the route line at ``t0``, retimed when
    the bus waited (step 5): if a report more than ``LINGER_S`` after ``t0``,
    and before the trip's next timed event, lies inside the circle of
    ``TERMINAL_RADIUS_M`` (else of ``LAYOVER_RADIUS_M``), the terminal rule's
    last exit from that circle, if it is later than ``t0``. None otherwise."""
    later = [
        e[f"{k}_time"].timestamp()
        for e in rows[1:]
        for k in ("arrival", "departure")
        if e[f"{k}_time"] is not None
    ]
    if not later:
        return None
    ref = min(later)
    lat, lon = point
    waiting = [meters_between(lat, lon, r[1], r[2]) for r in reports if t0 + LINGER_S < r[0] < ref]
    for radius in (TERMINAL_RADIUS_M, LAYOVER_RADIUS_M):
        if any(d <= radius for d in waiting):
            found = _terminal(reports, sources, point, rows, 0, radius)
            return found if found is not None and found[0] > t0 else None
    return None


def _edge(
    reports: list[tuple],
    sources: dict[float, str],
    point: tuple[float, float],
    rows: list[Row],
    i: int,
    edge: continuity.Report | None,
) -> tuple[float, float, str, list[float]] | None:
    """Since ``events/0.15.0``: the terminal rule on the circle of
    ``TERMINAL_RADIUS_M`` with ``edge``, the bus's report just outside the
    trip's window, added after the trip's reports (last stop) or before
    them (first stop). The time stands only if ``edge`` is one of the two
    reports that give it. None otherwise."""
    if edge is None:
        return None
    src = dict(sources)
    if i == len(rows) - 1:
        ext, src[edge[0]] = [*reports, edge], "borrowed_after"
    else:
        ext, src[edge[0]] = [edge, *reports], "borrowed_before"
    found = _terminal(ext, src, point, rows, i)
    return found if found is not None and edge[0] in found[3] else None


def _bay(
    reports: list[tuple],
    sources: dict[float, str],
    point: tuple[float, float],
    rows: list[Row],
    i: int,
) -> tuple[float, float, str, list[float]] | None:
    """Since ``events/0.14.0``: a first-stop departure or last-stop arrival
    that the circle of ``TERMINAL_RADIUS_M`` could not time, timed by the
    terminal rule on the circle of ``LAYOVER_RADIUS_M``, when the bus waited
    in it: every report from ``LINGER_S`` before the exit (first stop) to the
    exit, or from the entry to ``LINGER_S`` after it (last stop), lies inside
    the circle, and one of them is that far from the crossing. A bus that
    only drives through the larger circle, or passes the end of a loop on its
    next run, is not timed by it. None otherwise."""
    found = _terminal(reports, sources, point, rows, i, LAYOVER_RADIUS_M)
    if found is None:
        return None
    t, _, _, (ta, tb) = found
    lat, lon = point
    inside = [meters_between(lat, lon, r[1], r[2]) <= LAYOVER_RADIUS_M for r in reports]
    times = [r[0] for r in reports]
    if i == len(rows) - 1:
        k = bisect_left(times, tb)
        while k < len(reports) and inside[k]:
            if times[k] >= t + LINGER_S:
                return found
            k += 1
    else:
        k = bisect_left(times, ta)
        while k >= 0 and inside[k]:
            if times[k] <= t - LINGER_S:
                return found
            k -= 1
    return None


def _terminal(
    reports: list[tuple],
    sources: dict[float, str],
    point: tuple[float, float],
    rows: list[Row],
    i: int,
    radius: float = TERMINAL_RADIUS_M,
) -> tuple[float, float, str, list[float]] | None:
    """The terminal rule (step 5 in the module's description): (epoch
    seconds, seconds between the two reports used, ``report_source``, the
    two reports' times), or None.

    At the last stop (``i`` the last row), the first time after the trip's
    latest other timed event that the bus comes inside the circle of
    ``TERMINAL_RADIUS_M``. At the first stop, the last time before the
    trip's earliest other timed event that it leaves the circle. Distances
    are straight lines; the moment is interpolated on them. A crossing the
    bus could only make by driving the rest of the route (or the start of
    it) faster than ``MAX_SPEED_MS`` is a pass of the terminal on the way,
    not the end (or start) of the trip, and the next one (or the one
    before) is taken. The bus must be outside the circle at the other
    timed event. ``report_source`` is ``terminal_`` and where the two
    reports came from (``own``, ``borrowed_after`` for the next trip's
    reports, ...)."""
    last = i == len(rows) - 1
    here = rows[i]["stop_distance_m"]
    others = [
        (e[f"{k}_time"].timestamp(), e["stop_distance_m"])
        for j, e in enumerate(rows)
        if j != i
        for k in ("arrival", "departure")
        if e[f"{k}_time"] is not None
    ]
    if not others:
        return None
    ref, ref_m = (max if last else min)(others, key=lambda x: x[0])
    lat, lon = point
    d = [meters_between(lat, lon, r[1], r[2]) for r in reports]

    def plausible(t: float) -> bool:
        if here is None or ref_m is None:
            return True
        meters = max(abs(here - ref_m) - radius - STOP_RADIUS_M, 0.0)
        return meters <= MAX_SPEED_MS * abs(t - ref)

    def moment(a: int, b: int) -> float:
        return reports[a][0] + (d[a] - radius) / (d[a] - d[b]) * (reports[b][0] - reports[a][0])

    at_ref = [k for k, r in enumerate(reports) if r[0] <= ref]
    # Since events/0.14.0, at the first stop: where the bus was at the other
    # timed event, interpolated between the reports either side of it, not
    # where it was at the last report before it. A bus inside the circle at
    # that report and outside it at the event left the circle in between.
    straddle = -1
    if not last and at_ref and at_ref[-1] + 1 < len(reports) and d[at_ref[-1]] <= radius:
        a0 = at_ref[-1]
        span = reports[a0 + 1][0] - reports[a0][0]
        if span > 0 and d[a0] + (d[a0 + 1] - d[a0]) * (ref - reports[a0][0]) / span > radius:
            straddle = a0
    if at_ref and d[at_ref[-1]] <= radius and straddle < 0:
        return None  # inside the circle at the other timed event
    pair: tuple[int, int] | None = None
    if last:
        for k in range(1, len(reports)):
            if reports[k][0] > ref and d[k - 1] > radius >= d[k] and plausible(moment(k - 1, k)):
                pair = (k - 1, k)
                break
    else:
        for k in range(len(reports) - 1):
            if reports[k + 1][0] > ref and k != straddle:
                break
            if d[k] <= radius < d[k + 1] and plausible(moment(k, k + 1)):
                pair = (k, k + 1)
    if pair is None:
        return None
    a, b = pair
    gap = reports[b][0] - reports[a][0]
    if gap > MAX_GAP_S:
        return None
    origin = _pick([sources.get(reports[a][0], "own"), sources.get(reports[b][0], "own")])
    return moment(a, b), gap, f"terminal_{origin}", [reports[a][0], reports[b][0]]
