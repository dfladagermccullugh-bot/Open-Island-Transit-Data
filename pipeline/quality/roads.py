"""Parts of routes buses leave out, and the roads buses really drive.
Since ``quality/0.11.0`` (``quality/roads/<date>.json``, see ``split``) and
``gaps/0.6.0`` (``quality/roads.json``);
DQ3 of ``docs/plan-2026-11-29.md``; ``docs/methods.md``, section 2.

This is measurement only. Nothing here changes how a stop is timed.

Skipped stops (``skipped``). A stop is ``skipped``
on a trip when tracking found that the bus left out the stretch of the
published shape the stop lies on (``pipeline/events/infer.py::track``). For
each route and stop: the trips tracked past it (any status but
``no_reports``), the trips that skipped it, and which trips those were.

Roads driven (``driven``). From the positions alone, without the
tracker's reading of them, for each tracked trip: which stretches of its
published shape the bus drove, in which direction, and where it drove off
every shape. The positions are those of the bus tracking followed on the
trip, from the first to the last report it used (the trip's time window;
the relay bus during a relay). The shape is cut into ``BIN_M`` bins by
distance along it. On one trip a bin is

- ``w`` (driven): a position lies within ``NEAR_M`` of the shape in the bin,
  heading the shape's way (bearing within ``SAME_DEG`` of the shape's
  heading) or standing still, or two positions in a row lie on the shape
  either side of the bin and the distance between them along the shape is
  one a bus could drive in that time and that is not much longer than the
  straight line (``PATH_RATIO``, ``PATH_SLACK_M``, ``MAX_SPEED_MS``);
- ``a`` (driven the other way): the same, heading against the shape
  (bearing more than ``OTHER_WAY_DEG`` from it), and no pass of the shape
  near those positions heads the bus's way;
- ``u`` (unseen): the bin lies before the first or after the last bin
  driven on the trip, or near a stretch where the bus sent nothing for more
  than ``PAIR_S`` seconds (within half the straight line between the two
  reports, around its middle);
- ``n`` (not driven): any other bin. The bus was seen before and after and
  did not pass there.

Each trip's bins are written as runs (``"w12n3w40"``). The pool counts, for
each bin, the trips of each kind, and names stretches of at least
``MIN_STRETCH_M`` of one kind other than driven: ``not_driven`` (at most
``RARE`` of the trips that saw the bin drove it), ``other_way`` (most of them
drove it the other way), ``varies`` (anything between) and, per trip, how
many trips did the same as most (``same_every_trip`` when at least
``SAME_SHARE`` did).

Off the shape: positions more than ``OFF_M`` from the trip's shape, counted
in ``CELL_M`` squares by route, with whether the position lies within
``OFF_M`` of any shape of that day's schedule (another route's road) or of
none (a road no published shape has).

Limits: a published shape can sit a little off the road, and two roads
closer than ``NEAR_M`` cannot be told apart. A stretch the bus drove at
speed between two reports far apart on a curving road may show as not
driven when the bus followed the curve off the straight line; ``PATH_RATIO``
allows for most curves. The time window comes from tracking, so a bus that
left the shape for good before the end of its trip is unseen after it
stopped being tracked.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import datetime
from itertools import pairwise
from typing import Any

import numpy as np

from pipeline import glitch
from pipeline.common import Row
from pipeline.events.geometry import _KX, _KY, Shape, to_xy
from pipeline.events.infer import MAX_GAP_S, MAX_SPEED_MS, MOVING_MS, NEAR_STOP_M, StaticData
from pipeline.geo import meters_between
from pipeline.stats import share

BIN_M = 100.0  # the shape is cut into bins this long
NEAR_M = 50.0  # a position this close to the shape is on it
STOP_NEAR_M = NEAR_STOP_M  # the bus came this close to a stop's place on the shape: it passed
SAME_DEG = 60.0  # bearing this close to the shape's heading: driving the shape's way
OTHER_WAY_DEG = 120.0  # bearing this far from it: driving the other way
PAIR_S = MAX_GAP_S  # two reports further apart than this leave the stretch between unseen
PATH_RATIO = 1.5  # along the shape at most this times the straight line ...
PATH_SLACK_M = 100.0  # ... plus this, and at most MAX_SPEED_MS times the time plus this
OFF_M = 100.0  # a position farther than this from the trip's shape is off it
CELL_M = 250.0  # off-shape positions are counted in squares this wide
ELSEWHERE_M = 300.0  # a part of the shape this far along counts as another pass of the road
OUT_OF_ORDER_M = 500.0  # a pass this far from where the chain has the bus is out of order
SHAPE_STEP_M = 10.0  # shapes are sampled this often to find the nearest shape

# The pool (quality/roads.json)
MIN_SEEN = 5  # a bin seen on fewer trips is not classed
RARE = 0.1  # at most this share of trips drove a "not driven" bin
MOST = 0.9  # at least this share drove a "driven" bin
SAME_SHARE = 0.9  # a stretch is the same every trip when this share of trips did the same
MIN_STRETCH_M = 200.0  # shorter stretches are not listed
MIN_PLACE_TRIPS = 3  # an off-shape place needs this many trips ...
MIN_PLACE_DAYS = 2  # ... on this many days to be listed

STATES = ("w", "o", "a", "n", "u")
PARAMS = {
    "bin_m": BIN_M,
    "near_m": NEAR_M,
    "stop_near_m": STOP_NEAR_M,
    "same_deg": SAME_DEG,
    "other_way_deg": OTHER_WAY_DEG,
    "pair_s": PAIR_S,
    "path_ratio": PATH_RATIO,
    "path_slack_m": PATH_SLACK_M,
    "max_speed_ms": MAX_SPEED_MS,
    "moving_ms": MOVING_MS,
    "out_of_order_m": OUT_OF_ORDER_M,
    "elsewhere_m": ELSEWHERE_M,
    "off_m": OFF_M,
    "cell_m": CELL_M,
}


def _status(e: Row) -> str | None:
    return e["arrival_status"] if e["is_last_stop"] else e["departure_status"]


# --- skipped stops, one day ------------------------------------------------------


def skipped_stops(
    events: list[Row],
    tracks: list[Row],
    reports: dict[str, list[tuple]],
    static: StaticData,
    stops: dict[str, tuple[str, float, float]],
) -> dict[str, Any]:
    """The day's ``skipped`` block: one row per route and stop that a
    tracked trip passed. ``reports``: ``trip_reports``; ``stops``: stop id ->
    (name, lat, lon).

    Besides tracking's verdict, each stop gets a check from the positions
    alone (``closest``): did the bus come within ``STOP_NEAR_M`` of the
    stop's place on the trip's shape (``stop_distance_m``; the stop itself
    where it has no place)? A
    stop that tracking calls skipped but the bus came near lies at the edge
    of a stretch the bus left out; a stop it timed but the bus never came
    near is one to look at."""
    shape_of = {t["trip_id"]: t.get("shape_id") for t in tracks}
    by_trip: dict[str, list[Row]] = defaultdict(list)
    for e in events:
        st = _status(e)
        if st is not None and st != "no_reports":
            by_trip[e["trip_id"]].append(e)
    c: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
    timepoint: dict[tuple[str, str], bool] = {}
    trips: dict[tuple[str, str], list[str]] = defaultdict(list)
    untimed = 0
    for tid in sorted(by_trip):
        evs = by_trip[tid]
        shape = static.shapes.get(shape_of.get(tid) or "")
        pts = [_stop_point(e, shape, stops) for e in evs]
        near = closest(reports.get(tid, []), pts)
        for e, m in zip(evs, near, strict=True):
            k = (e["route_id"], e["stop_id"])
            st, came = _status(e), m <= STOP_NEAR_M
            timepoint[k] = timepoint.get(k, False) or bool(e["is_timepoint"])
            c[k]["tracked"] += 1
            c[k]["came_near"] += came
            # Since quality/0.12.0 an on-request stop nobody asked for has
            # status on_request: the bus left it out all the same.
            if st in ("skipped", "on_request"):
                trips[k].append(tid)
                c[k]["skipped"] += 1
                c[k]["skipped_came_near"] += came
                c[k]["on_request"] += st == "on_request"
                untimed += bool(e["is_timepoint"]) and st == "skipped"
            elif st == "observed" and not came:
                c[k]["timed_not_near"] += 1
    rows = [
        [r, s, timepoint[(r, s)], *(c[(r, s)][x] for x in COUNTS), sorted(trips[(r, s)])]
        for r, s in sorted(c)
    ]
    named = sorted({s for (_, s), x in c.items() if x["skipped"] or x["timed_not_near"]})
    return {
        "stop_events_skipped": sum(x["skipped"] for x in c.values()),
        "timepoint_departures_skipped": untimed,
        "columns": ["route_id", "stop_id", "is_timepoint", *COUNTS, "trip_ids"],
        "rows": rows,
        "stop_names": {s: stops[s][0] if s in stops else "" for s in named},
    }


def _stop_point(
    e: Row, shape: Shape | None, stops: dict[str, tuple[str, float, float]]
) -> tuple[float, float]:
    """(lat, lon) of the stop's place on the trip's shape, or of the stop."""
    if shape is not None and e.get("stop_distance_m") is not None:
        along = min(max(float(e["stop_distance_m"]), 0.0), shape.length)
        x, y = (
            float(np.interp(along, shape.cum, shape.x)),
            float(np.interp(along, shape.cum, shape.y)),
        )
        return y / _KY, x / _KX
    s = stops.get(e["stop_id"])
    return (s[1], s[2]) if s else (math.nan, math.nan)


COUNTS = ("tracked", "skipped", "came_near", "skipped_came_near", "timed_not_near", "on_request")


# --- roads driven, one day ---------------------------------------------------------


def _angle(a: float, b: float) -> float:
    return abs((a - b + 180) % 360 - 180)


class _ShapeIndex:
    """Points every ``SHAPE_STEP_M`` along every shape, in ``OFF_M`` squares,
    to tell whether a position lies near any shape at all."""

    def __init__(self, shapes: dict[str, Shape]) -> None:
        self.cells: dict[tuple[int, int], list[tuple[float, float]]] = defaultdict(list)
        for sid in sorted(shapes):
            s = shapes[sid]
            if s.length <= 0:
                continue
            along = np.arange(0.0, s.length + SHAPE_STEP_M, SHAPE_STEP_M)
            xs, ys = np.interp(along, s.cum, s.x), np.interp(along, s.cum, s.y)
            for x, y in zip(xs.tolist(), ys.tolist(), strict=True):
                self.cells[(math.floor(x / OFF_M), math.floor(y / OFF_M))].append((x, y))

    def near(self, x: float, y: float) -> bool:
        cx, cy = math.floor(x / OFF_M), math.floor(y / OFF_M)
        lim = (OFF_M + SHAPE_STEP_M / 2) ** 2
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for px, py in self.cells.get((cx + i, cy + j), ()):
                    if (px - x) ** 2 + (py - y) ** 2 <= lim:
                        return True
        return False


class _Segments:
    """A shape's segments as arrays, with each segment's compass heading."""

    def __init__(self, shape: Shape) -> None:
        self.x0, self.y0 = shape.x[:-1], shape.y[:-1]
        self.dx, self.dy = np.diff(shape.x), np.diff(shape.y)
        self.seg2 = self.dx * self.dx + self.dy * self.dy
        self.start = shape.cum[:-1]
        self.end = shape.cum[1:]
        self.heading = np.degrees(np.arctan2(self.dx, self.dy)) % 360


def _passes(
    seg: _Segments, lat: float, lon: float, bearing, speed
) -> tuple[list[float], list[float], float]:
    """(alongs driven the shape's way, alongs driven the other way, offset of
    the nearest point) for one position.

    Every segment within ``NEAR_M`` is a candidate. Segments are judged one
    by one against the bus's bearing (the shape's way, the other way, or
    across); consecutive segments judged alike form one pass, at its nearest
    point. Unlike ``Shape.passes``, a spur drawn out and back on the same
    road gives two passes, one each way, and a turn at a vertex is judged by
    both segments that meet there. A bus standing still (or with no bearing)
    is on every pass the shape's way."""
    px, py = to_xy(lat, lon)
    with np.errstate(invalid="ignore", divide="ignore"):
        t = np.where(
            seg.seg2 > 0, ((px - seg.x0) * seg.dx + (py - seg.y0) * seg.dy) / seg.seg2, 0.0
        )
    t = np.clip(t, 0.0, 1.0)
    along = np.where(t >= 1.0, seg.end, seg.start + t * np.sqrt(seg.seg2))
    off = np.hypot(seg.x0 + t * seg.dx - px, seg.y0 + t * seg.dy - py)
    nearest = float(off.min()) if off.size else math.inf
    near = np.flatnonzero((off <= NEAR_M) & (seg.seg2 > 0))
    if not near.size:
        return [], [], nearest
    if bearing is None or (speed or 0.0) < MOVING_MS:
        kind = np.ones(near.size, dtype=int)
    else:
        d = np.abs((float(bearing) - seg.heading[near] + 180) % 360 - 180)
        kind = np.where(d <= SAME_DEG, 1, np.where(d >= OTHER_WAY_DEG, 2, 0))
    same: list[float] = []
    other: list[float] = []
    k = 0
    while k < near.size:
        j = k + 1
        while j < near.size and near[j] == near[j - 1] + 1 and kind[j] == kind[k]:
            j += 1
        if kind[k]:
            run = near[k:j]
            best = int(run[np.flatnonzero(off[run] <= off[run].min() + 1e-6)[0]])
            (same if kind[k] == 1 else other).append(float(along[best]))
        k = j
    return same, ([] if same else other), nearest


def _runs(states: list[str]) -> str:
    out, k = [], 0
    while k < len(states):
        j = k
        while j < len(states) and states[j] == states[k]:
            j += 1
        out.append(f"{states[k]}{j - k}")
        k = j
    return "".join(out)


def unruns(text: str) -> list[str]:
    """Inverse of ``_runs``: ``"w2n1"`` -> ``["w", "w", "n"]``."""
    out: list[str] = []
    k = 0
    while k < len(text):
        s = text[k]
        j = k + 1
        while j < len(text) and text[j].isdigit():
            j += 1
        out += [s] * int(text[k + 1 : j])
        k = j
    return out


def _chain(cands: list[tuple[int, float]]) -> dict[int, float]:
    """The longest chain of positions, in time order, whose distances along
    the shape never go down: position index -> its distance along. ``cands``
    holds (position index, distance along) for every pass of the shape that
    heads the bus's way, sorted by position and then by distance, largest
    first, so a position gives the chain at most one pass. Ties keep the
    earliest chain (``bisect_right``)."""
    tails: list[float] = []
    ends: list[int] = []
    prev: list[int] = []
    for c, (_, along) in enumerate(cands):
        k = bisect_right(tails, along)
        prev.append(ends[k - 1] if k else -1)
        if k == len(tails):
            tails.append(along)
            ends.append(c)
        else:
            tails[k] = along
            ends[k] = c
    out: dict[int, float] = {}
    c = ends[-1] if ends else -1
    while c >= 0:
        out[cands[c][0]] = cands[c][1]
        c = prev[c]
    return out


def trip_bins(shape: Shape, reports: list[tuple]) -> tuple[list[str], list[tuple]]:
    """One trip's bin states, and its positions off the shape.

    ``reports``: (epoch seconds, lat, lon, bearing, speed), sorted, one per
    time. Returns (states, [(lat, lon) of each position off the shape])."""
    nb = max(math.ceil(shape.length / BIN_M), 1)
    mark = [""] * nb
    rank = {"": 0, "u": 1, "a": 2, "o": 3, "w": 4}

    def put(lo: float, hi: float, s: str) -> None:
        for b in range(max(int(lo // BIN_M), 0), min(int(hi // BIN_M), nb - 1) + 1):
            if rank[s] > rank[mark[b]]:
                mark[b] = s

    seg = _Segments(shape)
    info, off, cands = [], [], []
    for k, (ts, lat, lon, bearing, speed) in enumerate(reports):
        same, other, nearest = _passes(seg, lat, lon, bearing, speed)
        info.append((ts, lat, lon, same, other))
        cands += [(k, a) for a in sorted(same, reverse=True)]
        if nearest > OFF_M:
            off.append((lat, lon))
    chain = _chain(cands)
    order = sorted(chain)
    for k in order:
        put(chain[k], chain[k], "w")
    for k0, k1 in pairwise(order):
        (t0, la0, lo0, s0, _), (t1, la1, lo1, s1, _) = info[k0], info[k1]
        if t1 - t0 > PAIR_S:
            continue
        straight = meters_between(la0, lo0, la1, lo1)
        limit = min(PATH_RATIO * straight, MAX_SPEED_MS * (t1 - t0)) + PATH_SLACK_M
        # The chain's own passes first; then any other pair of passes of the
        # two positions (at a junction a position lies on two passes).
        for a, b in [(chain[k0], chain[k1]), *((a, b) for a in s0 for b in s1)]:
            if 0.0 <= b - a <= limit:
                put(a, b, "w")
    # Passes the chain did not take: the bus drove that part of the shape
    # its way, but at another point of the trip than the shape puts it.
    for k, (_, _, _, same, other) in enumerate(info):
        if k in chain:
            continue
        i = bisect_right(order, k)
        here = [chain[order[j]] for j in (i - 1, i) if 0 <= j < len(order)]
        for a in same:
            if all(abs(a - h) > OUT_OF_ORDER_M for h in here):
                put(a, a, "o")
        for a in other:
            put(a, a, "a")
    for (t0, la0, lo0, _, o0), (t1, la1, lo1, _, o1) in pairwise(info):
        straight = meters_between(la0, lo0, la1, lo1)
        if t1 - t0 <= PAIR_S:
            limit = min(PATH_RATIO * straight, MAX_SPEED_MS * (t1 - t0)) + PATH_SLACK_M
            for a in o0:
                for b in o1:
                    if 0.0 <= a - b <= limit:
                        put(b, a, "a")
    marked = [b for b in range(nb) if mark[b] in ("w", "o", "a")]
    if not marked:
        return ["u"] * nb, off
    first, last = marked[0], marked[-1]
    centers = (np.arange(nb) + 0.5) * BIN_M
    bx, by = np.interp(centers, shape.cum, shape.x), np.interp(centers, shape.cum, shape.y)
    for (t0, la0, lo0, _, _), (t1, la1, lo1, _, _) in pairwise(info):
        if t1 - t0 > PAIR_S:
            (x0, x1), (y0, y1) = to_xy([la0, la1], [lo0, lo1])
            r = meters_between(la0, lo0, la1, lo1) / 2 + NEAR_M
            for b in np.flatnonzero(np.hypot(bx - (x0 + x1) / 2, by - (y0 + y1) / 2) <= r).tolist():
                if mark[b] == "":
                    mark[b] = "u"
    return ["u" if b < first or b > last else (mark[b] or "n") for b in range(nb)], off


def doubles_back(shape: Shape) -> list[str]:
    """For each bin, ``t`` if its middle lies within ``NEAR_M`` of a part of
    the same shape at least ``ELSEWHERE_M`` away along it (the shape draws
    that road twice, for example out and back), else ``f``."""
    nb = max(math.ceil(shape.length / BIN_M), 1)
    seg = _Segments(shape)
    centers = np.minimum((np.arange(nb) + 0.5) * BIN_M, shape.length)
    bx, by = np.interp(centers, shape.cum, shape.x), np.interp(centers, shape.cum, shape.y)
    out = []
    for b in range(nb):
        with np.errstate(invalid="ignore", divide="ignore"):
            t = np.where(
                seg.seg2 > 0, ((bx[b] - seg.x0) * seg.dx + (by[b] - seg.y0) * seg.dy) / seg.seg2, 0
            )
        t = np.clip(t, 0.0, 1.0)
        along = seg.start + t * np.sqrt(seg.seg2)
        off = np.hypot(seg.x0 + t * seg.dx - bx[b], seg.y0 + t * seg.dy - by[b])
        far = np.abs(along - centers[b]) >= ELSEWHERE_M
        out.append("t" if bool(np.any((off <= NEAR_M) & far)) else "f")
    return out


def _epoch(t: datetime | None) -> float | None:
    return t.timestamp() if t is not None else None


def trip_reports(
    tracks: list[Row], vehicles: list[Row], removed: set[tuple[str, datetime]] | None = None
) -> dict[str, list[tuple]]:
    """trip id -> the positions of the bus tracking followed on the trip,
    from the first to the last report it used (the relay bus during a
    relay): (epoch seconds, lat, lon, bearing, speed), sorted, one per time.
    GPS glitches are left out since ``quality/0.13.0`` (``removed``, from
    ``pipeline.glitch.flag``, computed here if not given), as in the stop
    events."""
    if removed is None:
        removed = glitch.flag(vehicles).removed
    per_bus: dict[str, dict[float, tuple]] = defaultdict(dict)
    for v in vehicles:
        if v["vehicle_key"] and v["vehicle_ts"] is not None and v["lat"] is not None:
            if (v["vehicle_key"], v["vehicle_ts"]) in removed:
                continue
            t = v["vehicle_ts"].timestamp()
            row = (t, v["lat"], v["lon"], v["bearing"], v["speed"])
            per_bus[v["vehicle_key"]].setdefault(t, row)
    times = {k: sorted(b) for k, b in per_bus.items()}

    def window(key: str | None, lo: float | None, hi: float | None) -> list[tuple]:
        if not key or lo is None or hi is None or key not in per_bus:
            return []
        return [per_bus[key][t] for t in times[key] if lo - 0.001 <= t <= hi + 0.001]

    out = {}
    for tr in tracks:
        lo, hi = _epoch(tr.get("first_report_used")), _epoch(tr.get("last_report_used"))
        if not tr.get("reports_used") or lo is None or hi is None:
            continue
        own = window(tr["vehicle_key"], lo, hi)
        rlo, rhi = _epoch(tr.get("relay_from")), _epoch(tr.get("relay_to"))
        if tr.get("relay_vehicle_key") and rlo is not None and rhi is not None:
            own = [r for r in own if not rlo <= r[0] <= rhi]
            own = sorted(own + window(tr["relay_vehicle_key"], rlo, rhi))
        if own:
            out[tr["trip_id"]] = own
    return out


def closest(reports: list[tuple], points: list[tuple[float, float]]) -> list[float]:
    """For each (lat, lon) in ``points``, metres to the nearest position or
    to the straight line between two positions in a row at most ``PAIR_S``
    seconds apart."""
    if not reports or not points:
        return [math.inf] * len(points)
    px, py = to_xy([r[1] for r in reports], [r[2] for r in reports])
    t = np.array([r[0] for r in reports])
    qx, qy = to_xy([p[0] for p in points], [p[1] for p in points])
    qx, qy = qx[:, None], qy[:, None]
    best = np.min(np.hypot(px[None, :] - qx, py[None, :] - qy), axis=1)
    keep = np.flatnonzero(np.diff(t) <= PAIR_S)
    if keep.size:
        x0, y0, x1, y1 = px[keep], py[keep], px[keep + 1], py[keep + 1]
        dx, dy = x1 - x0, y1 - y0
        seg2 = dx * dx + dy * dy
        with np.errstate(invalid="ignore", divide="ignore"):
            u = np.where(seg2 > 0, ((qx - x0) * dx + (qy - y0) * dy) / seg2, 0.0)
        u = np.clip(u, 0.0, 1.0)
        seg = np.min(np.hypot(x0 + u * dx - qx, y0 + u * dy - qy), axis=1)
        best = np.minimum(best, seg)
    return best.tolist()


def driven(
    tracks: list[Row],
    reports: dict[str, list[tuple]],
    static: StaticData,
    stop_names: dict[str, str],
) -> dict[str, Any]:
    """The day's ``driven`` block. ``reports``: ``trip_reports``."""
    index = _ShapeIndex(static.shapes)
    shapes: dict[tuple[str, str], dict[str, Any]] = {}
    cells: dict[tuple[str, int, int], dict[str, Any]] = {}
    for tr in sorted(tracks, key=lambda t: (t["route_id"], t["shape_id"] or "", t["trip_id"])):
        sid = tr.get("shape_id")
        shape = static.shapes.get(sid or "")
        own = reports.get(tr["trip_id"])
        if shape is None or sid is None or not own:
            continue
        states, off = trip_bins(shape, own)
        key = (tr["route_id"], sid)
        if key not in shapes:
            stops: dict[str, float] = {}
            for t_id, meta in sorted(static.trips.items()):
                if meta.get("shape_id") != sid or meta.get("route_id") != tr["route_id"]:
                    continue
                placed = static.place_stops(t_id) or []
                for r, (along, _) in zip(static.stop_times.get(t_id, []), placed, strict=False):
                    if along is not None:
                        stops.setdefault(r["stop_id"], round(along, 1))
            shapes[key] = {
                "route_id": tr["route_id"],
                "shape_id": sid,
                "length_m": round(shape.length, 1),
                "doubles_back": _runs(doubles_back(shape)),
                "stops": sorted(([s, a] for s, a in stops.items()), key=lambda x: (x[1], x[0])),
                "trips": [],
            }
        shapes[key]["trips"].append([tr["trip_id"], tr["vehicle_key"], _runs(states)])
        for lat, lon in off:
            x, y = to_xy(lat, lon)
            ck = (tr["route_id"], math.floor(float(x) / CELL_M), math.floor(float(y) / CELL_M))
            cell = cells.setdefault(
                ck, {"trips": set(), "positions": 0, "near_shape": 0, "lat": 0.0, "lon": 0.0}
            )
            cell["trips"].add(tr["trip_id"])
            cell["positions"] += 1
            cell["near_shape"] += index.near(float(x), float(y))
            cell["lat"] += lat
            cell["lon"] += lon
    stop_ll = {
        s: (float(r["stop_lat"]), float(r["stop_lon"])) for s, r in sorted(static.stops.items())
    }

    def nearest_stop(lat: float, lon: float) -> tuple[str | None, float | None]:
        best = min(((meters_between(lat, lon, *ll), s) for s, ll in stop_ll.items()), default=None)
        return (best[1], round(best[0], 1)) if best else (None, None)

    rows = []
    for (route, cx, cy), c in sorted(cells.items()):
        lat, lon = c["lat"] / c["positions"], c["lon"] / c["positions"]
        sid, m = nearest_stop(lat, lon)
        name = stop_names.get(sid or "", "")
        rows.append(
            [route, cx, cy, round(lat, 6), round(lon, 6), sorted(c["trips"]),
             c["positions"], c["near_shape"], sid, name, m]
        )  # fmt: skip
    on_shapes = sorted({s for sh in shapes.values() for s, _ in sh["stops"]})
    return {
        "params": PARAMS,
        "stop_names": {s: stop_names.get(s, "") for s in on_shapes},
        "shapes": [shapes[k] for k in sorted(shapes)],
        "off_shape": {
            "columns": [
                "route_id",
                "cell_x",
                "cell_y",
                "lat",
                "lon",
                "trip_ids",
                "positions",
                "near_shape",
                "stop_id",
                "stop_name",
                "stop_m",
            ],
            "rows": rows,
        },
    }


# --- many days (quality/roads.json) ------------------------------------------------


SEEN = ("w", "o", "a", "n")
CLASSES = ("driven", "varies", "not_driven", "out_of_order", "other_way", "few_trips")


def _class(c: Counter[str]) -> str:
    seen = sum(c[s] for s in SEEN)
    if seen < MIN_SEEN:
        return "few_trips"
    if c["w"] >= MOST * seen:
        return "driven"
    if c["w"] + c["o"] + c["a"] <= RARE * seen:
        return "not_driven"
    if 2 * c["o"] >= seen:
        return "out_of_order"
    if 2 * c["a"] >= seen:
        return "other_way"
    return "varies"


def _majority(part: Counter[str]) -> str | None:
    """What a trip did over a stretch: the most common of driven, other way
    and not driven among its seen bins (driven first on a tie); None if it
    saw none of them."""
    if sum(part[s] for s in SEEN) == 0:
        return None
    return max(SEEN, key=lambda s: (part[s], -SEEN.index(s)))


def _stop_ref(stops: list[list], names: dict[str, str], along: float, before: bool) -> dict | None:
    """The last stop at or before ``along`` (or the first at or after it)."""
    pick = [s for s in stops if (s[1] <= along if before else s[1] >= along)]
    if not pick:
        return None
    s = pick[-1] if before else pick[0]
    return {"stop_id": s[0], "stop_name": names.get(s[0], ""), "at_m": s[1]}


def shape_summary(
    route_id: str, shape_id: str, group: dict[str, Any], names: dict[str, str]
) -> dict[str, Any]:
    """One shape over every day: metres of each class, and its stretches."""
    length = group["length_m"]
    nb = max(math.ceil(length / BIN_M), 1)
    counts: list[Counter[str]] = [Counter() for _ in range(nb)]
    trips = []
    for day, tid, text in group["trips"]:
        st = unruns(text)[:nb]
        trips.append((day, tid, st))
        for b, s in enumerate(st):
            counts[b][s] += 1
    classes = [_class(c) for c in counts]
    metres: Counter[str] = Counter()
    for b, c in enumerate(classes):
        metres[c] += min(BIN_M, length - b * BIN_M)
    stretches = []
    b = 0
    while b < nb:
        j = b
        while j < nb and classes[j] == classes[b]:
            j += 1
        cls, lo, hi = classes[b], b * BIN_M, min(j * BIN_M, length)
        if cls not in ("driven", "few_trips") and hi - lo >= MIN_STRETCH_M - 1e-9:
            did: Counter[str] = Counter()
            by_day: dict[str, list[int]] = defaultdict(lambda: [0, 0])
            drove = []
            for day, tid, st in trips:
                most = _majority(Counter(st[b:j]))
                if most is None:
                    continue
                did[most] += 1
                by_day[day][1] += 1
                if most == "w":
                    by_day[day][0] += 1
                    drove.append([day, tid])
            seen = sum(did.values())
            stretches.append(
                {
                    "from_m": lo,
                    "to_m": round(hi, 1),
                    "length_m": round(hi - lo, 1),
                    "class": cls,
                    "trips_seen": seen,
                    "trips_drove": did["w"],
                    "trips_out_of_order": did["o"],
                    "trips_other_way": did["a"],
                    "trips_left_out": did["n"],
                    "same_every_trip": seen > 0 and max(did.values()) >= SAME_SHARE * seen,
                    "shape_doubles_back_share": share(
                        sum(x == "t" for x in group["doubles_back"][b:j]), j - b, 4
                    ),
                    "stops_inside": [
                        {"stop_id": s, "stop_name": names.get(s, ""), "at_m": a}
                        for s, a in group["stops"]
                        if lo <= a < hi
                    ],
                    "after_stop": _stop_ref(group["stops"], names, lo, before=True),
                    "before_stop": _stop_ref(group["stops"], names, hi, before=False),
                    "by_day": dict(sorted(by_day.items())),
                    "trips_that_drove": drove if cls == "varies" else [],
                }
            )
        b = j
    return {
        "route_id": route_id,
        "shape_id": shape_id,
        "length_m": length,
        "trips": len(trips),
        "metres": {c: round(metres[c], 1) for c in CLASSES},
        "stretches": stretches,
        "bin_classes": classes,
    }


def _components(cells: set[tuple[int, int]]) -> list[list[tuple[int, int]]]:
    """Groups of squares that touch (eight neighbours), each sorted."""
    left, out = set(cells), []
    while left:
        start = min(left)
        left.discard(start)
        group, todo = [start], [start]
        while todo:
            cx, cy = todo.pop()
            for i in (-1, 0, 1):
                for j in (-1, 0, 1):
                    n = (cx + i, cy + j)
                    if n in left:
                        left.discard(n)
                        group.append(n)
                        todo.append(n)
        out.append(sorted(group))
    return sorted(out)


ROUTE_END_M = (
    300.0  # an off-shape place this close to a trip's first or last stop is at a route end
)


def pool(blocks: dict[str, dict[str, Any]], routes: dict[str, dict[str, str]]) -> dict[str, Any]:
    """``quality/roads.json``. ``blocks``: service date -> that day's
    ``quality/roads/<date>.json`` (``skipped`` and ``driven``); ``routes``:
    route id -> names."""
    names: dict[str, str] = {}
    stops: dict[tuple[str, str], dict[str, Any]] = {}
    groups: dict[tuple[str, str, float], dict[str, Any]] = {}
    cells: dict[str, dict[tuple[int, int], dict[str, Any]]] = defaultdict(dict)
    totals: Counter[str] = Counter()
    for day, ev in sorted(blocks.items()):
        sk, dr = ev["skipped"], ev["driven"]
        names.update(sk["stop_names"])
        totals["stop_events_skipped"] += sk["stop_events_skipped"]
        totals["timepoint_departures_skipped"] += sk["timepoint_departures_skipped"]
        cols = sk["columns"]
        for row in sk["rows"]:
            r = dict(zip(cols, row, strict=True))
            s = stops.setdefault(
                (r["route_id"], r["stop_id"]),
                {"tp": False, "by_day": {}, "trips": defaultdict(list), "n": Counter()},
            )
            s["tp"] = s["tp"] or r["is_timepoint"]
            s["by_day"][day] = [r["skipped"], r["tracked"]]
            s["n"].update({k: r.get(k, 0) for k in COUNTS})
            for t in r["trip_ids"]:
                s["trips"][t].append(day)
        names.update(dr["stop_names"])
        for sh in dr["shapes"]:
            g = groups.setdefault(
                (sh["route_id"], sh["shape_id"], sh["length_m"]),
                {
                    "length_m": sh["length_m"],
                    "stops": sh["stops"],
                    "doubles_back": unruns(sh["doubles_back"]),
                    "trips": [],
                },
            )
            g["trips"] += [(day, tid, text) for tid, _, text in sh["trips"]]
        cols = dr["off_shape"]["columns"]
        for row in dr["off_shape"]["rows"]:
            r = dict(zip(cols, row, strict=True))
            c = cells[r["route_id"]].setdefault(
                (r["cell_x"], r["cell_y"]),
                {
                    "trips": set(),
                    "positions": 0,
                    "near_shape": 0,
                    "days": set(),
                    "lat": 0.0,
                    "lon": 0.0,
                    "stop": None,
                },
            )
            c["trips"] |= {(day, t) for t in r["trip_ids"]}
            c["positions"] += r["positions"]
            c["near_shape"] += r["near_shape"]
            c["days"].add(day)
            c["lat"] += r["lat"] * r["positions"]
            c["lon"] += r["lon"] * r["positions"]
            if r["stop_name"] and (c["stop"] is None or r["positions"] > c["stop"][2]):
                c["stop"] = (r["stop_name"], r["stop_m"], r["positions"], r["stop_id"])

    shapes = {k: shape_summary(k[0], k[1], g, names) for k, g in sorted(groups.items())}
    # A stop's place on its route's shapes: the class of the bin it lies in.
    at_stop: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
    ends: dict[str, set[str]] = defaultdict(set)
    route_trips: Counter[str] = Counter()
    for (route, _, _), sh in shapes.items():
        g = groups[(route, sh["shape_id"], sh["length_m"])]
        route_trips[route] += sh["trips"]
        if g["stops"]:
            ends[route] |= {g["stops"][0][0], g["stops"][-1][0]}
        for s, a in g["stops"]:
            b = min(int(a // BIN_M), len(sh["bin_classes"]) - 1)
            at_stop[(route, s)][sh["bin_classes"][b]] += sh["trips"]

    stop_rows = []
    for (route, stop), s in sorted(stops.items()):
        n = s["n"]
        skipped, tracked = n["skipped"], n["tracked"]
        if not skipped and not n["timed_not_near"]:
            continue
        rate = skipped / tracked
        stop_rows.append(
            {
                "route_id": route,
                "route": (routes.get(route) or {}).get("short_name", route),
                "stop_id": stop,
                "stop_name": names.get(stop, ""),
                "is_timepoint": s["tp"],
                "tracked": tracked,
                "skipped": skipped,
                "skipped_share": share(skipped, tracked, 4),
                "came_near": n["came_near"],
                "came_near_share": share(n["came_near"], tracked, 4),
                "skipped_came_near": n["skipped_came_near"],
                "timed_not_near": n["timed_not_near"],
                "on_request": n["on_request"],
                "pattern": "every_trip"
                if rate >= MOST
                else "rarely"
                if rate <= RARE
                else "some_trips",
                "days_skipped": sum(v[0] > 0 for v in s["by_day"].values()),
                "days_tracked": sum(v[1] > 0 for v in s["by_day"].values()),
                "by_day": dict(sorted(s["by_day"].items())),
                "trips_skipped": {t: sorted(d) for t, d in sorted(s["trips"].items())},
                "shape_class_at_stop": dict(sorted(at_stop[(route, stop)].items())),
            }
        )
    stop_rows.sort(key=lambda r: (-r["skipped"], r["route"], r["stop_id"]))

    out_routes = []
    for route in sorted({k[0] for k in shapes} | set(cells)):
        places: list[dict[str, Any]] = []
        scattered: Counter[str] = Counter()
        for group in _components(set(cells[route])):
            cs = [cells[route][g] for g in group]
            trips = set().union(*(c["trips"] for c in cs))
            days = set().union(*(c["days"] for c in cs))
            pos = sum(c["positions"] for c in cs)
            if len(trips) < MIN_PLACE_TRIPS or len(days) < MIN_PLACE_DAYS:
                scattered["places"] += 1
                scattered["positions"] += pos
                scattered["trips"] += len(trips)
                continue
            top = max(cs, key=lambda c: c["positions"])
            stop = top["stop"]
            near = sum(c["near_shape"] for c in cs)
            places.append(
                {
                    "lat": round(sum(c["lat"] for c in cs) / pos, 5),
                    "lon": round(sum(c["lon"] for c in cs) / pos, 5),
                    "squares": len(group),
                    "positions": pos,
                    "trips": len(trips),
                    "days": len(days),
                    "trips_share": share(len(trips), route_trips[route], 4),
                    "near_another_shape_share": share(near, pos, 4),
                    "kind": "another_route_road" if 2 * near >= pos else "no_shape",
                    "nearest_stop": stop[0] if stop else None,
                    "nearest_stop_m": stop[1] if stop else None,
                    "at_route_end": bool(stop)
                    and stop[3] in ends[route]
                    and stop[1] <= ROUTE_END_M,
                }
            )
        places.sort(key=lambda p: (-p["trips"], -p["positions"], p["lat"], p["lon"]))
        shp = [
            {k: v for k, v in sh.items() if k != "bin_classes"}
            for (r, _, _), sh in shapes.items()
            if r == route
        ]
        names_r = routes.get(route) or {}
        out_routes.append(
            {
                "route_id": route,
                "route": names_r.get("short_name", route),
                "route_name": names_r.get("long_name", ""),
                "trips": route_trips[route],
                "metres": {c: round(sum(s["metres"][c] for s in shp), 1) for c in CLASSES},
                "shapes": shp,
                "off_shape_places": places,
                "off_shape_scattered": dict(scattered),
            }
        )
    out_routes.sort(key=lambda r: (r["route"], r["route_id"]))
    return {
        "days": sorted(blocks),
        "skipped_stops": {
            "stop_events_skipped": totals["stop_events_skipped"],
            "timepoint_departures_skipped": totals["timepoint_departures_skipped"],
            "rows": stop_rows,
        },
        "routes": out_routes,
        "params": {
            **PARAMS,
            "min_seen": MIN_SEEN,
            "rare": RARE,
            "most": MOST,
            "same_share": SAME_SHARE,
            "min_stretch_m": MIN_STRETCH_M,
            "min_place_trips": MIN_PLACE_TRIPS,
            "min_place_days": MIN_PLACE_DAYS,
            "route_end_m": ROUTE_END_M,
        },
    }


SUMMARY_STOPS = 12  # skipped stops and stops timed far away listed in quality/gaps.json
SUMMARY_STRETCH_M = 500.0  # stretches at least this long are listed there
STOP_KEYS = (
    "route",
    "stop_id",
    "stop_name",
    "is_timepoint",
    "tracked",
    "skipped",
    "skipped_share",
    "came_near",
    "came_near_share",
    "timed_not_near",
    "on_request",
    "pattern",
)


def summary(full: dict[str, Any]) -> dict[str, Any]:
    """The short ``roads`` block of ``quality/gaps.json``, for the site; the
    full tables are in ``quality/roads.json``."""
    rows = full["skipped_stops"]["rows"]

    def stop(r: dict[str, Any]) -> dict[str, Any]:
        return {k: r[k] for k in STOP_KEYS}

    stretches = []
    for route in full["routes"]:
        for sh in route["shapes"]:
            for s in sh["stretches"]:
                if s["class"] == "varies" or s["length_m"] < SUMMARY_STRETCH_M:
                    continue
                stretches.append(
                    {
                        "route": route["route"],
                        "shape_id": sh["shape_id"],
                        "class": s["class"],
                        "length_m": s["length_m"],
                        "after_stop": (s["after_stop"] or {}).get("stop_name"),
                        "before_stop": (s["before_stop"] or {}).get("stop_name"),
                        "stops_inside": [x["stop_name"] for x in s["stops_inside"]],
                        "trips_seen": s["trips_seen"],
                        "trips_same": max(
                            s["trips_drove"],
                            s["trips_out_of_order"],
                            s["trips_other_way"],
                            s["trips_left_out"],
                        ),
                        "same_every_trip": s["same_every_trip"],
                        "shape_doubles_back_share": s["shape_doubles_back_share"],
                    }
                )
    stretches.sort(key=lambda s: (s["route"], s["shape_id"], -s["length_m"]))
    far = sorted(
        (r for r in rows if r["timed_not_near"]),
        key=lambda r: (not r["is_timepoint"], -r["timed_not_near"], r["route"], r["stop_id"]),
    )
    timed = [r for r in rows if r["timed_not_near"]]
    return {
        "days": full["days"],
        "stop_events_skipped": full["skipped_stops"]["stop_events_skipped"],
        "timepoint_departures_skipped": full["skipped_stops"]["timepoint_departures_skipped"],
        "skipped_every_trip": sum(r["pattern"] == "every_trip" for r in rows),
        "skipped_stops": [stop(r) for r in rows if r["skipped"]][:SUMMARY_STOPS],
        "timed_not_near": sum(r["timed_not_near"] for r in timed),
        "timed_not_near_at_timepoints": sum(
            r["timed_not_near"] for r in timed if r["is_timepoint"]
        ),
        "timed_not_near_stops": [stop(r) for r in far][:SUMMARY_STOPS],
        "stretches": stretches,
        "metres": {c: round(sum(r["metres"][c] for r in full["routes"]), 1) for c in CLASSES},
        "params": {"summary_stops": SUMMARY_STOPS, "summary_stretch_m": SUMMARY_STRETCH_M},
    }


ROADS_DIR = "roads"  # quality/roads/<date>.json, beside quality/days/


def split(m: dict[str, Any]) -> dict[str, Any] | None:
    """Take ``events.skipped`` and ``events.driven`` out of a quality day
    file and return them as the day's ``quality/roads/<date>.json`` (None
    when the day has no stop events yet). They are about four times the
    size of the rest of the day file, and the Data quality page loads the
    latest day file, so they live in a file of their own."""
    ev = m.get("events")
    if not ev or "driven" not in ev:
        return None
    return {
        "service_date": m["service_date"],
        "quality_version": m["quality_version"],
        "skipped": ev.pop("skipped"),
        "driven": ev.pop("driven"),
    }
