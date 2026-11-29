"""Where and why the feed goes quiet: untimed ``gap`` and ``not_reached``
departures, one by one. Since ``quality/0.10.0`` (DQ2 of
``docs/plan-2026-11-29.md``); ``docs/methods.md``, section 2.

A departure (the arrival at a trip's last stop) is ``gap`` when the two
tracked reports either side of the stop are more than ``MAX_GAP_S`` apart,
and ``not_reached`` when tracking ended before the stop. The stop events
name those reports (``report_before``, ``report_after``, since
``events/0.8.0``). For each such departure at a true timepoint this module
asks, in this order:

1. ``unmatched``: no report of the trip's bus (or of the bus that took the
   trip over, ``relay_vehicle_key``) carries the time ``report_before``.
2. ``kept_reporting``: the bus did send positions in the stretch, but
   tracking set them aside (off the route's shape, the wrong way along it,
   or in another order than the shape): for a ``gap``, a report of the bus
   lies between the two tracked reports; for ``not_reached``, the bus's next
   report came within ``MAX_GAP_S``. The bus was heard; the route it drove
   did not match the shape we follow.
3. Otherwise the bus went quiet at ``report_before``. Its quiet spell runs
   to its next report (``back_at``), or to the end of the day if it never
   reported again. Then:

   - ``our_requests``: our collector had no good vehiclePositions answer
     (HTTP 200) for more than ``MAX_GAP_S`` inside the spell (from its start
     to ``back_at``, or ``AFTER_S[1]`` seconds if the bus never came back).
   - ``feed_wide``: every other bus that reported in the ``ACTIVE_S``
     seconds before also sent nothing from ``AFTER_S[0]`` to ``AFTER_S[1]``
     seconds after: the whole feed went quiet, not this bus.
   - ``rest_of_day``: the bus sent nothing more that day.
   - ``layover``: at its last report the bus stood still (speed under
     ``PARKED_MS``) within ``ROUTE_END_M`` of the trip's first or last stop,
     and it came back later: the tracker went quiet while the bus waited at
     the end of its route.
   - ``along_route``: any other quiet spell. A bus that was moving and came
     back far away drove through a stretch with no signal.

Several departures can fall in one spell; each spell is counted once in
``spells`` and gets the class of its first departure (the classes above
depend only on the spell, except ``layover``, which uses the trip's ends).

How old the bus's last location was: ``first_seen_age_s`` is the time from
the report's own timestamp to the first of our requests that saw it, and
``last_seen_age_s`` to the last request that still listed it, after which
the feed dropped the bus. Compare ``all_reports_first_seen_age_s_median``,
the same for every report of the day.

Limits: the nearest stop is a label for the place, not where the bus
stopped. Positions are as the feed sent them, so a frozen GPS fix looks
like a parked bus.
"""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from datetime import datetime
from itertools import pairwise
from typing import Any

from pipeline.common import Row
from pipeline.config import PACIFIC
from pipeline.events.infer import MAX_GAP_S
from pipeline.events.ontime import HOUR_BANDS, classify, untimed_reason
from pipeline.geo import meters_between
from pipeline.stats import median, rounded

REASONS = ("gap", "not_reached")
CLASSES = (
    "kept_reporting",
    "our_requests",
    "feed_wide",
    "rest_of_day",
    "layover",
    "along_route",
    "unmatched",
)
ROUTE_END_M = 300.0  # a bus this close to a trip's first or last stop is at the end of its route
PARKED_MS = 1.0  # below this speed at its last report, the bus stood still
ACTIVE_S = 120.0  # another bus reporting in this many seconds before was in service
AFTER_S = (30.0, 150.0)  # ... and still reporting in this window after, unless the feed went quiet
SPELL_COLUMNS = (
    "vehicle_key",
    "quiet_from",
    "back_at",
    "quiet_s",
    "hour",
    "class",
    "lat",
    "lon",
    "speed",
    "stop_id",
    "stop_name",
    "stop_m",
    "at_route_end",
    "back_lat",
    "back_lon",
    "moved_m",
    "first_seen_age_s",
    "last_seen_age_s",
    "others_before",
    "others_after",
    "longest_wait_s",
    "route_ids",
    "departures",
)


def _epoch(t: datetime | None) -> float | None:
    return t.timestamp() if t is not None else None


class _Reports:
    """One bus's distinct reports in time order, with when the feed first
    and last listed each."""

    def __init__(self) -> None:
        self.rows: dict[float, list[Any]] = {}

    def add(self, v: Row) -> None:
        t = v["vehicle_ts"].timestamp()
        first, last = _epoch(v.get("first_requested_at")), _epoch(v.get("last_requested_at"))
        r = self.rows.get(t)
        if r is None:
            self.rows[t] = [v["lat"], v["lon"], v["speed"], first, last]
        else:  # the same report in several rows: the earliest and latest listing
            if first is not None and (r[3] is None or first < r[3]):
                r[3] = first
            if last is not None and (r[4] is None or last > r[4]):
                r[4] = last

    def freeze(self) -> None:
        self.times = sorted(self.rows)

    def at(self, t: float) -> int | None:
        k = bisect_left(self.times, t - 0.001)
        return k if k < len(self.times) and abs(self.times[k] - t) <= 0.001 else None

    def any_in(self, lo: float, hi: float) -> bool:
        """A report with ``lo < t <= hi``."""
        return bisect_right(self.times, hi) > bisect_right(self.times, lo)


def _wait(good: list[float], lo: float, hi: float) -> float:
    """The longest stretch in [lo, hi] with no good answer to our requests."""
    inside = good[bisect_right(good, lo) : bisect_left(good, hi)]
    edges = [lo, *inside, hi]
    return max(b - a for a, b in pairwise(edges))


def measure(
    events: list[Row],
    tracks: list[Row],
    vehicles: list[Row],
    fetches: list[Row],
    stops: dict[str, tuple[str, float, float]],
    collection_start: datetime,
) -> dict[str, Any]:
    """The day's ``events.quiet`` block. ``stops``: stop id -> (name, lat, lon)."""
    buses: dict[str, _Reports] = defaultdict(_Reports)
    for v in vehicles:
        if v["vehicle_key"] and v["vehicle_ts"] is not None and v["lat"] is not None:
            buses[v["vehicle_key"]].add(v)
    for b in buses.values():
        b.freeze()
    good = sorted(
        f["requested_at"].timestamp()
        for f in fetches
        if f["feed"] == "vehiclePositions" and f["http_status"] == 200 and f["requested_at"]
    )
    ages = [r[3] - t for b in buses.values() for t, r in b.rows.items() if r[3] is not None]
    relay = {t["trip_id"]: t.get("relay_vehicle_key") for t in tracks}
    ends: dict[str, list[str]] = defaultdict(list)
    for e in events:
        if e["is_first_stop"] or e["is_last_stop"]:
            ends[e["trip_id"]].append(e["stop_id"])
    stop_ids = sorted(stops)

    def nearest(lat: float, lon: float) -> tuple[str | None, float | None]:
        best = min(((meters_between(lat, lon, *stops[s][1:]), s) for s in stop_ids), default=None)
        return (best[1], best[0]) if best else (None, None)

    def when(e: Row) -> datetime | None:
        return e["scheduled_arrival"] if e["is_last_stop"] else e["scheduled_departure"]

    untimed = sorted(
        (
            e
            for e in events
            if e["is_timepoint"]
            and (t := when(e)) is not None
            and t >= collection_start
            and classify(e)[0] == "not_observed"
            and untimed_reason(e) in REASONS
        ),
        key=lambda e: (when(e), e["trip_id"], e["stop_sequence"]),
    )
    by_class: Counter[str] = Counter()
    by_reason: dict[str, Counter[str]] = {r: Counter() for r in REASONS}
    kept_by_route: Counter[str] = Counter()
    spells: dict[tuple[str, float], dict[str, Any]] = {}
    for e in untimed:
        reason = untimed_reason(e)
        t0 = _epoch(e["report_before"])
        cls, spell_key = "unmatched", None
        key = next(
            (
                k
                for k in (e["vehicle_key"], relay.get(e["trip_id"]))
                if k and t0 is not None and k in buses and buses[k].at(t0) is not None
            ),
            None,
        )
        if key is not None and t0 is not None:
            bus = buses[key]
            k0 = bus.at(t0)
            assert k0 is not None
            back = bus.times[k0 + 1] if k0 + 1 < len(bus.times) else None
            t1 = _epoch(e["report_after"])
            if (reason == "gap" and t1 is not None and back is not None and back < t1 - 0.001) or (
                reason == "not_reached" and back is not None and back - t0 <= MAX_GAP_S
            ):
                cls = "kept_reporting"
                kept_by_route[e["route_id"]] += 1
            else:
                spell_key = (key, t0)
                if spell_key not in spells:
                    spells[spell_key] = _spell(
                        key, t0, back, bus, buses, good, stops, nearest, ends[e["trip_id"]]
                    )
                sp = spells[spell_key]
                cls = sp["class"]
                sp["departures"] += 1
                sp["route_ids"].add(e["route_id"])
        by_class[cls] += 1
        by_reason[reason][cls] += 1

    rows = sorted(spells.values(), key=lambda s: (s["quiet_from"], s["vehicle_key"]))
    for s in rows:
        s["route_ids"] = sorted(s["route_ids"])
    return {
        "departures": len(untimed),
        "by_class": {c: by_class[c] for c in CLASSES},
        "by_reason": {r: {c: by_reason[r][c] for c in CLASSES} for r in REASONS},
        "kept_reporting_by_route": dict(sorted(kept_by_route.items())),
        "spells": {
            "count": len(rows),
            "by_class": {c: sum(s["class"] == c for s in rows) for c in CLASSES},
            "quiet_s_median": rounded(
                median(s["quiet_s"] for s in rows if s["quiet_s"] is not None)
            ),
            "first_seen_age_s_median": rounded(
                median(s["first_seen_age_s"] for s in rows if s["first_seen_age_s"] is not None)
            ),
            "last_seen_age_s_median": rounded(
                median(s["last_seen_age_s"] for s in rows if s["last_seen_age_s"] is not None)
            ),
            "columns": list(SPELL_COLUMNS),
            "rows": [[_cell(s[c]) for c in SPELL_COLUMNS] for s in rows],
        },
        "all_reports_first_seen_age_s_median": rounded(median(ages)),
        "params": {
            "max_gap_s": MAX_GAP_S,
            "route_end_m": ROUTE_END_M,
            "parked_ms": PARKED_MS,
            "active_s": ACTIVE_S,
            "after_s": list(AFTER_S),
        },
    }


def _cell(x: Any) -> Any:
    if isinstance(x, float):
        return round(x, 6) if abs(x) < 1000 else round(x, 1)
    return x


def _spell(
    key: str,
    t0: float,
    back: float | None,
    bus: _Reports,
    buses: dict[str, _Reports],
    good: list[float],
    stops: dict[str, tuple[str, float, float]],
    nearest,
    trip_ends: list[str],
) -> dict[str, Any]:
    lat, lon, speed, first, last = bus.rows[t0]
    end = back if back is not None else t0 + AFTER_S[1]
    longest = _wait(good, t0, end)
    before = [
        k for k, b in buses.items() if k != key and b.any_in(t0 - ACTIVE_S - 0.001, t0 + 0.001)
    ]
    after = [k for k in before if buses[k].any_in(t0 + AFTER_S[0], t0 + AFTER_S[1])]
    stop_id, stop_m = nearest(lat, lon)
    at_end = any(
        meters_between(lat, lon, *stops[s][1:]) <= ROUTE_END_M for s in trip_ends if s in stops
    )
    parked = speed is not None and speed < PARKED_MS
    if longest > MAX_GAP_S:
        cls = "our_requests"
    elif before and not after:
        cls = "feed_wide"
    elif back is None:
        cls = "rest_of_day"
    elif at_end and parked:
        cls = "layover"
    else:
        cls = "along_route"
    blat = blon = moved = None
    if back is not None:
        blat, blon = bus.rows[back][0], bus.rows[back][1]
        moved = meters_between(lat, lon, blat, blon)
    return {
        "vehicle_key": key,
        "quiet_from": datetime.fromtimestamp(t0, PACIFIC).isoformat(),
        "back_at": datetime.fromtimestamp(back, PACIFIC).isoformat() if back is not None else None,
        "quiet_s": rounded(back - t0) if back is not None else None,
        "hour": datetime.fromtimestamp(t0, PACIFIC).hour,
        "class": cls,
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "speed": rounded(speed, 2),
        "stop_id": stop_id,
        "stop_name": stops[stop_id][0] if stop_id else None,
        "stop_m": rounded(stop_m),
        "at_route_end": at_end,
        "back_lat": round(blat, 6) if blat is not None else None,
        "back_lon": round(blon, 6) if blon is not None else None,
        "moved_m": rounded(moved),
        "first_seen_age_s": rounded(first - t0) if first is not None else None,
        "last_seen_age_s": rounded(last - t0) if last is not None else None,
        "others_before": len(before),
        "others_after": len(after),
        "longest_wait_s": rounded(longest),
        "route_ids": set(),
        "departures": 0,
    }


# --- many days (quality/gaps.json, "quiet") -------------------------------------

DEAD_SPOT_MIN = 3  # buses and days a place needs before quiet driving there counts as a pattern
MOVED_M = 500.0  # a bus that came back this far from where it went quiet drove on while quiet


def pattern(by_class: Counter[str], buses: int, days: int, moving: int, spells: int) -> str:
    """What the quiet spells at one place look like: ``layover`` or
    ``rest_of_day`` when at least half of them are of that class,
    ``dead_spot`` when at least half are buses that drove on while quiet
    (``along_route`` and back at least ``MOVED_M`` away) and that happened to
    ``DEAD_SPOT_MIN`` buses on ``DEAD_SPOT_MIN`` days, else ``mixed``."""
    if 2 * by_class["layover"] >= spells:
        return "layover"
    if 2 * by_class["rest_of_day"] >= spells:
        return "rest_of_day"
    if 2 * moving >= spells and buses >= DEAD_SPOT_MIN and days >= DEAD_SPOT_MIN:
        return "dead_spot"
    return "mixed"


def pool(blocks: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """``blocks``: service date -> that day's ``events.quiet``."""
    by_class: Counter[str] = Counter()
    by_reason: dict[str, Counter[str]] = {r: Counter() for r in REASONS}
    kept: Counter[str] = Counter()
    spells: list[dict[str, Any]] = []
    for day, b in sorted(blocks.items()):
        by_class.update(b["by_class"])
        for r in REASONS:
            by_reason[r].update(b["by_reason"][r])
        kept.update(b["kept_reporting_by_route"])
        cols = b["spells"]["columns"]
        spells += [{**dict(zip(cols, row, strict=True)), "day": day} for row in b["spells"]["rows"]]
    places: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for s in spells:
        places[s["stop_name"] or ""].append(s)
    ranked = []
    for name, group in places.items():
        cls = Counter(s["class"] for s in group)
        buses = len({s["vehicle_key"] for s in group})
        days = len({s["day"] for s in group})
        moving = sum(
            s["class"] == "along_route" and (s["moved_m"] or 0.0) >= MOVED_M for s in group
        )
        bands = Counter(next(n for n, lo, hi in HOUR_BANDS if lo <= s["hour"] < hi) for s in group)
        ranked.append(
            {
                "stop_name": name,
                "stop_ids": sorted({s["stop_id"] for s in group if s["stop_id"]}),
                "spells": len(group),
                "departures": sum(s["departures"] for s in group),
                "buses": buses,
                "days": days,
                "by_class": {c: cls[c] for c in CLASSES if cls[c]},
                "by_hour_band": {n: bands[n] for n, _, _ in HOUR_BANDS},
                "route_ids": sorted({r for s in group for r in s["route_ids"]}),
                "quiet_s_median": rounded(
                    median(s["quiet_s"] for s in group if s["quiet_s"] is not None)
                ),
                "moved_m_median": rounded(
                    median(s["moved_m"] for s in group if s["moved_m"] is not None)
                ),
                "pattern": pattern(cls, buses, days, moving, len(group)),
            }
        )
    ranked.sort(key=lambda p: (-p["departures"], -p["spells"], p["stop_name"]))
    departures = sum(by_class.values())

    def med(key: str) -> float | None:
        return rounded(median(s[key] for s in spells if s[key] is not None))

    return {
        "days": sorted(blocks),
        "departures": departures,
        "by_class": {c: by_class[c] for c in CLASSES},
        "by_reason": {r: {c: by_reason[r][c] for c in CLASSES} for r in REASONS},
        "kept_reporting_by_route": dict(sorted(kept.items(), key=lambda kv: (-kv[1], kv[0]))),
        "spells": len(spells),
        "spells_by_class": {c: sum(s["class"] == c for s in spells) for c in CLASSES},
        "quiet_s_median": med("quiet_s"),
        "first_seen_age_s_median": med("first_seen_age_s"),
        "last_seen_age_s_median": med("last_seen_age_s"),
        "all_reports_first_seen_age_s_median_of_days": rounded(
            median(
                b["all_reports_first_seen_age_s_median"]
                for b in blocks.values()
                if b["all_reports_first_seen_age_s_median"] is not None
            )
        ),
        "places": ranked,
        "params": {"dead_spot_min": DEAD_SPOT_MIN, "moved_m": MOVED_M},
    }
