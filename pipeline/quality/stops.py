"""Quality metrics that need inferred stop events (docs/methods.md, section 2).

Inputs for one service day:
  events        rows of ``stop-events-<date>.parquet``
  tracks        rows of ``trip-tracks-<date>.parquet``
  predictions   rows of ``trip-update-stops-<date>.parquet``
  vehicles      the parsed vehicles table
  terminals     (lat, lon) of every first and last stop of the day's trips

Validation of the stop events: docs/methods.md, section 5.
"""

from __future__ import annotations

import bisect
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from typing import Any

from pipeline import glitch
from pipeline.common import Row
from pipeline.config import PACIFIC
from pipeline.events.geometry import drop_retraced
from pipeline.events.ontime import (
    POSITIONS,
    classify,
    not_requested,
    position,
    reason_counts,
    untimed_reason,
)
from pipeline.geo import meters_between
from pipeline.stats import mean, quantile, rounded, share

HORIZONS_MIN = (1, 2, 5, 10, 15, 30)
PREDICTION_STALE_S = 30  # a prediction counts until this long after its last fetch
WITHIN_S = 60
FAR_OFF_S = 1800  # a prediction this far off is counted, as it points at another run of the trip
STATIONARY_MS = 0.5
TERMINAL_M = 150.0
DWELL_GAP_S = 120.0
DWELL_MIN_REPORTS = 3
RETRACED_REPORT_M = 100  # smaller retracing (a few metres at a stop) is not reported


# --- stop-level coverage ----------------------------------------------------------


def stop_coverage(events: list[Row], collection_start: datetime) -> dict[str, Any]:
    """Scheduled stop events with an inferred time, divided by scheduled stop
    events: at true timepoints and at every stop. The measured time is the
    departure, or the arrival at a trip's last stop (as for on-time figures)."""

    def block(rows: list[Row]) -> dict[str, Any]:
        counts: Counter[str] = Counter()
        reasons: Counter[str] = Counter()
        by_route: dict[str, Counter[str]] = defaultdict(Counter)
        by_position: dict[str, Counter[str]] = {p: Counter() for p in POSITIONS}
        for e in rows:
            # Since quality/0.12.0: as on the on-time side, an on-request
            # stop nobody asked for is not a scheduled departure.
            if not_requested(e):
                counts["on_request_left_out"] += 1
                continue
            cat, _, _ = classify(e)
            seen = cat != "not_observed"
            counts["scheduled"] += 1
            counts["observed"] += seen
            for c in (by_route[e["route_id"]], by_position[position(e)]):
                c["scheduled"] += 1
                c["observed"] += seen
            if not seen:
                reasons[untimed_reason(e)] += 1
        return {
            "scheduled": counts["scheduled"],
            "observed": counts["observed"],
            "coverage": share(counts["observed"], counts["scheduled"]),
            "on_request_left_out": counts["on_request_left_out"],
            # Since quality/0.8.1 every known reason, zero or not.
            "not_observed_by_reason": reason_counts(reasons),
            "by_route": {
                r: {**c, "coverage": share(c["observed"], c["scheduled"])}
                for r, c in sorted(by_route.items())
            },
            # Since quality/0.8.0: a trip's first stop, its last, and the rest.
            "by_position": {
                p: {**c, "coverage": share(c["observed"], c["scheduled"])}
                for p, c in by_position.items()
            },
        }

    def when(e: Row) -> datetime | None:
        return e["scheduled_arrival"] if e["is_last_stop"] else e["scheduled_departure"]

    rows = [e for e in events if (t := when(e)) is not None and t >= collection_start]
    return {
        "timepoints": block([e for e in rows if e["is_timepoint"]]),
        "all_stops": block(rows),
    }


# --- reports between trips --------------------------------------------------------

# The stretch of Whidbey Island between Greenbank and Coupeville, where the
# depot is (Davin): (south, north, west, east) in degrees.
DEPOT_AREA = (48.08, 48.23, -122.72, -122.55)
TO_FROM_DEPOT_S = 3600  # before a bus's first trip of the day or after its last


def between_trips(reports: list[Row], tracks: list[Row]) -> dict[str, Any]:
    """Position reports that no trip used, split by what the bus was likely
    doing. Since ``quality/0.8.0``.

    A report is in a trip when it falls within the span of reports one of
    the bus's trips used (``first_report_used`` to ``last_report_used``, and
    for a relay vehicle ``relay_from`` to ``relay_to``). The others are
    ``deadhead`` (driving or waiting between trips, with no passengers
    expected) when the bus ran a trip before and after it that day
    (``between_two_trips``), when it came within an hour before the bus's
    first trip or after its last (``to_or_from_the_depot``), or when it was
    sent from the stretch between Greenbank and Coupeville where the depot
    is (``depot_area``); the rest are ``unassigned``."""
    spans: dict[str, list[tuple[datetime, datetime]]] = defaultdict(list)
    for t in tracks:
        if t.get("vehicle_key") and t.get("first_report_used"):
            spans[t["vehicle_key"]].append((t["first_report_used"], t["last_report_used"]))
        if t.get("relay_vehicle_key") and t.get("relay_from"):
            spans[t["relay_vehicle_key"]].append((t["relay_from"], t["relay_to"]))
    for v in spans.values():
        v.sort()
    south, north, west, east = DEPOT_AREA
    counts: Counter[str] = Counter()
    for r in reports:
        ts, key = r["vehicle_ts"], r["vehicle_key"]
        if ts is None or r["lat"] is None or r["lon"] is None:
            continue
        counts["reports"] += 1
        own = spans.get(key, [])
        if any(a <= ts <= b for a, b in own):
            counts["in_trips"] += 1
            continue
        before = any(b < ts for _, b in own)
        after = any(a > ts for a, _ in own)
        if before and after:
            why = "between_two_trips"
        elif own and (
            (after and own[0][0] - ts <= timedelta(seconds=TO_FROM_DEPOT_S))
            or (before and ts - max(b for _, b in own) <= timedelta(seconds=TO_FROM_DEPOT_S))
        ):
            why = "to_or_from_the_depot"
        elif south <= r["lat"] <= north and west <= r["lon"] <= east:
            why = "depot_area"
        else:
            counts["unassigned"] += 1
            continue
        counts["deadhead"] += 1
        counts[why] += 1
    between = counts["deadhead"] + counts["unassigned"]
    return {
        "position_reports": counts["reports"],
        "in_trips": counts["in_trips"],
        "between_trips": between,
        "between_trips_share": share(between, counts["reports"]),
        "deadhead": counts["deadhead"],
        "deadhead_by": {
            k: counts[k] for k in ("between_two_trips", "to_or_from_the_depot", "depot_area")
        },
        "unassigned": counts["unassigned"],
        "unassigned_share": share(counts["unassigned"], counts["reports"]),
        "depot_area": list(DEPOT_AREA),
    }


# --- shape fit and assignment -----------------------------------------------------


def shape_fit(tracks: list[Row]) -> dict[str, Any]:
    """Of the position reports that were tracked along each trip's shape,
    the share lying more than 100 m from it, and the share moving against
    it. Reports before tracking began or after the bus reached the end of
    the shape were never compared with the shape, so they are left out of
    both the count and the total. The total is every report compared with
    the shape (``reports_used`` plus the two kinds dropped), since
    ``quality/0.13.0``: it includes reports borrowed from the bus's trips
    before and after, a relay bus and a stale trip id, as the dropped counts
    do. Before, it was the trip's own reports less those never compared,
    which left the borrowed ones out of the total but not out of the
    counts."""
    by_route: dict[str, Counter[str]] = defaultdict(Counter)
    total: Counter[str] = Counter()
    for t in tracks:
        if t.get("reports_used") is None:  # the trip could not be read
            continue
        tracked = t["reports_used"] + t["off_shape_reports"] + t["wrong_direction_reports"]
        for c in (total, by_route[t["route_id"]]):
            c["position_reports"] += t["position_reports"]
            c["tracked"] += tracked
            c["off_shape"] += t["off_shape_reports"]
            c["wrong_direction"] += t["wrong_direction_reports"]

    def block(c: Counter[str]) -> dict[str, Any]:
        return {
            "position_reports": c["position_reports"],
            "tracked_reports": c["tracked"],
            "off_shape": c["off_shape"],
            "off_shape_share": share(c["off_shape"], c["tracked"]),
            "wrong_direction": c["wrong_direction"],
            "wrong_direction_share": share(c["wrong_direction"], c["tracked"]),
        }

    skipped = [t for t in tracks if t.get("shape_skips")]
    return {
        **block(total),
        "threshold_m": 100,
        "trips_skipping_part_of_shape": len(skipped),
        "skipped_km": round(sum(t["skipped_m"] for t in skipped) / 1000, 1),
        "skipping_by_route": dict(sorted(Counter(t["route_id"] for t in skipped).items())),
        "trips_not_readable": sum(bool(t.get("problem")) for t in tracks),
        "by_route": {r: block(c) for r, c in sorted(by_route.items())},
    }


def assignment(
    vehicles: list[Row], tracks: list[Row], static_trip_ids: set[str], todays_trip_ids: set[str]
) -> dict[str, Any]:
    """Observed trip ids that cannot be tied to a scheduled trip that day, and
    scheduled trips whose reports could not be used."""
    seen = {v["trip_id"] for v in vehicles if v["trip_id"] is not None}
    not_in_static = seen - static_trip_ids
    not_today = (seen & static_trip_ids) - todays_trip_ids
    with_reports = [t for t in tracks if t["position_reports"] > 0]
    usable = [t for t in with_reports if t.get("reports_used") is not None]
    return {
        "observed_trip_ids": len(seen),
        "unassignable": len(not_in_static) + len(not_today),
        "unassignable_share": share(len(not_in_static) + len(not_today), len(seen)),
        "trip_id_not_in_static": sorted(not_in_static),
        "trip_not_scheduled_today": sorted(not_today),
        "scheduled_trips_with_reports": len(with_reports),
        "trips_with_no_usable_report": sum(t["reports_used"] == 0 for t in usable),
        "trips_with_more_than_one_vehicle": sum(t["vehicles_with_trip_id"] > 1 for t in tracks),
    }


def retraced_shapes(shapes_txt: list[Row], used: set[str]) -> dict[str, Any]:
    """Shapes used that day that draw segments forth, back and forth again
    (``pipeline/events/geometry.py``, ``drop_retraced``), and the metres
    removed before stop events were inferred."""
    pts: dict[str, list[tuple[int, float, float]]] = defaultdict(list)
    for r in shapes_txt:
        if r["shape_id"] in used:
            pts[r["shape_id"]].append(
                (int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"]))
            )
    removed = {}
    for sid, p in pts.items():
        p.sort()
        _, _, m = drop_retraced([a[1] for a in p], [a[2] for a in p])
        if m >= RETRACED_REPORT_M:
            removed[sid] = round(m)
    return {
        "shapes_used": len(pts),
        "shapes_retraced": len(removed),
        "retraced_m_by_shape": dict(sorted(removed.items())),
        "reported_from_m": RETRACED_REPORT_M,
    }


# --- prediction error ---------------------------------------------------------------


def prediction_error(predictions: list[Row], events: list[Row]) -> dict[str, Any]:
    """Predicted minus inferred actual time, by how far ahead the prediction
    was made. Arrival everywhere except a trip's first stop, where it is the
    departure. A positive error means the bus came earlier than predicted.

    The prediction ``h`` minutes ahead is the one being published at the
    actual time minus ``h``: the latest run first fetched at or before then,
    if it was still being fetched within ``PREDICTION_STALE_S``.

    The feed sends no ``start_date``, and some predictions are clock times on
    another Pacific day than the trip's scheduled time (the same trip id runs
    every day). Those are counted as ``other_day`` and left out of the error
    figures.

    Some predictions that do fall on the trip's own day are still hours off
    (on November 20, 2026, about 2% of those made 5 minutes ahead were more
    than 30 minutes off, some by 15 hours). They stay in the figures and are
    counted as ``over_30min``. Because a few such values dominate a mean,
    ``median_abs_s`` (the typical miss) is given beside ``mae_s``."""
    runs: dict[tuple[str, int], list[Row]] = defaultdict(list)
    for p in predictions:
        if p["trip_id"] is not None and p["stop_sequence"] is not None:
            runs[(p["trip_id"], p["stop_sequence"])].append(p)
    for rs in runs.values():
        rs.sort(key=lambda r: r["first_requested_at"])
    starts = {k: [r["first_requested_at"] for r in rs] for k, rs in runs.items()}

    errors: dict[int, list[float]] = {h: [] for h in HORIZONS_MIN}
    other_day: Counter[int] = Counter()
    matched = 0
    for e in events:
        first = e["is_first_stop"]
        actual = e["departure_time"] if first else e["arrival_time"]
        key = (e["trip_id"], e["stop_sequence"])
        if actual is None or key not in runs:
            continue
        matched += 1
        sched = e["scheduled_departure"] if first else e["scheduled_arrival"]
        service_day = (sched or actual).astimezone(PACIFIC).date()
        for h in HORIZONS_MIN:
            at = actual - timedelta(minutes=h)
            i = bisect.bisect_right(starts[key], at) - 1
            if i < 0:
                continue
            run = runs[key][i]
            if (at - run["last_requested_at"]).total_seconds() > PREDICTION_STALE_S:
                continue
            predicted = run["departure_time"] if first else run["arrival_time"]
            if predicted is None:
                predicted = run["arrival_time"] if first else run["departure_time"]
            if predicted is None:
                continue
            if predicted.astimezone(PACIFIC).date() != service_day:
                other_day[h] += 1
                continue
            errors[h].append((predicted - actual).total_seconds())

    def block(xs: list[float], h: int) -> dict[str, Any]:
        return {
            "n": len(xs),
            "other_day": other_day[h],
            "other_day_share": share(other_day[h], len(xs) + other_day[h]),
            "bias_s": rounded(mean(xs)) if xs else None,
            "median_s": rounded(quantile(xs, 0.5)),
            "mae_s": rounded(mean(abs(x) for x in xs)) if xs else None,
            "median_abs_s": rounded(quantile([abs(x) for x in xs], 0.5)),
            "within_60s_share": share(sum(abs(x) <= WITHIN_S for x in xs), len(xs)),
            "over_30min": sum(abs(x) > FAR_OFF_S for x in xs),
            "over_30min_share": share(sum(abs(x) > FAR_OFF_S for x in xs), len(xs)),
            # Twenty evenly spaced quantiles (the 2.5th, 7.5th, ... 97.5th
            # percentiles), for a chart of 20 dots, one per 5% of predictions.
            "quantiles_20_s": [rounded(quantile(xs, (i + 0.5) / 20)) for i in range(20)]
            if xs
            else None,
        }

    return {
        "observed_events_with_predictions": matched,
        "definition": "predicted minus inferred time; arrival, or departure at a trip's first stop",
        "by_horizon_min": {str(h): block(errors[h], h) for h in HORIZONS_MIN},
    }


# --- jitter -----------------------------------------------------------------------


def jitter(
    vehicles: list[Row],
    terminals: list[tuple[float, float]],
    removed: set[tuple[str, datetime]] | None = None,
) -> dict[str, Any]:
    """Spread of reported positions while a bus stands at a terminal.

    A dwell is a run of at least ``DWELL_MIN_REPORTS`` consecutive reports
    from one vehicle, each with speed under ``STATIONARY_MS`` and within
    ``TERMINAL_M`` of a trip's first or last stop, no more than
    ``DWELL_GAP_S`` apart. Jitter is each report's distance from the dwell's
    median position.

    Since ``quality/0.13.0`` each report counts once (the vehicles table
    repeats a report in several rows) and GPS glitches are left out
    (``removed``, from ``pipeline.glitch.flag``, computed here if not
    given), as in the stop events."""
    if removed is None:
        removed = glitch.flag(vehicles).removed

    def near_terminal(lat: float, lon: float) -> bool:
        return any(
            abs(lat - a) < 0.002
            and abs(lon - b) < 0.003
            and meters_between(lat, lon, a, b) <= TERMINAL_M
            for a, b in terminals
        )

    by_vehicle: dict[str, dict[datetime, Row]] = defaultdict(dict)
    for v in vehicles:
        if (
            v["vehicle_ts"] is not None
            and v["lat"] is not None
            and v["speed"] is not None
            and (v["vehicle_key"], v["vehicle_ts"]) not in removed
        ):
            by_vehicle[v["vehicle_key"]].setdefault(v["vehicle_ts"], v)

    dwells: list[list[Row]] = []
    for reports in by_vehicle.values():
        rows = [reports[t] for t in sorted(reports)]
        cur: list[Row] = []
        for r in rows:
            still = r["speed"] < STATIONARY_MS and near_terminal(r["lat"], r["lon"])
            if (
                still
                and cur
                and (r["vehicle_ts"] - cur[-1]["vehicle_ts"]).total_seconds() <= (DWELL_GAP_S)
            ):
                cur.append(r)
                continue
            if len(cur) >= DWELL_MIN_REPORTS:
                dwells.append(cur)
            cur = [r] if still else []
        if len(cur) >= DWELL_MIN_REPORTS:
            dwells.append(cur)

    spread: list[float] = []
    for d in dwells:
        # statistics.median, not pipeline.stats.median: for an even count the
        # two average the middle pair in a different order, which can differ
        # in the last bit, and these published figures were made with this one.
        lat = statistics.median(r["lat"] for r in d)
        lon = statistics.median(r["lon"] for r in d)
        spread += [meters_between(lat, lon, r["lat"], r["lon"]) for r in d]
    return {
        "dwells": len(dwells),
        "reports": len(spread),
        "jitter_m_median": rounded(quantile(spread, 0.5)),
        "jitter_m_p95": rounded(quantile(spread, 0.95)),
        "definition": (
            f"distance from the dwell's median position; speed under {STATIONARY_MS} m/s, "
            f"within {TERMINAL_M:.0f} m of a first or last stop, "
            f"at least {DWELL_MIN_REPORTS} reports"
        ),
    }


# --- vehicles against the previous 30 days -----------------------------------------


def missing_vehicles(today: set[str], previous: dict[str, list[str]]) -> dict[str, Any]:
    """Vehicles seen on any of the previous days given (date -> vehicle ids)
    but not today."""
    before: set[str] = set().union(*previous.values()) if previous else set()
    gone = sorted(before - today)
    return {
        "previous_days_available": len(previous),
        "vehicles_seen_previously": len(before),
        "missing_count": len(gone) if previous else None,
        "missing_today": gone,
        "new_today": sorted(today - before) if previous else [],
    }
