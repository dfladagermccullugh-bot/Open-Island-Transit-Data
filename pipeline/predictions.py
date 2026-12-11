"""Prediction accuracy: when the feed says a bus is coming, how close is it?

    python -m pipeline.predictions --pending --data data-branch \
        --tables-dir work/tables --events-dir work/events

The feed's trip updates carry a predicted time for every stop a trip has left
to serve (``trip-update-stops-D.parquet``). Trip-planning apps show these
times to riders. This stage scores them against the time our on-time figures
use: the departure at a true timepoint, or the arrival at a trip's last stop
(``pipeline/events/ontime.py`` ``classify``). Only timed departures count;
untimed ones, timepoints served on request that nobody asked for and canceled
trips are left out, as in the on-time figures.

For each timed departure we look at the prediction in force at each whole
minute from 1 to 60 minutes before the bus left (``MINUTES``). A prediction
run is in force from the fetch that first carried it until ``STALE_S``
seconds after the last fetch that did (the rule of
``pipeline/quality/stops.py``). Every departure weighs the same at every
minute, so the scores are those a rider would meet who checks the app at a
random moment before the bus leaves.

Error is the actual time minus the predicted time: positive means the bus
left later than predicted. Per band of minutes ahead (``BANDS``) we count
predictions within 1 minute, buses that left more than 1 minute before the
predicted time (the case that makes a rider miss the bus), and predictions
closer to the actual time than the timetable (and ties). Errors are also
kept as counts in half-minute bins (``BIN_S``), so that 28 days can be
pooled and resampled.

"Predicted, never seen": a scheduled trip that is not canceled, had
predictions, has no timed stop, sent no position report, was carried by no
relay, and was not timed from the bus the trip updates name. Measurement
only: it decides nothing about any departure.

Writes ``predictions/days/<date>.json`` (by band, with the day's histograms;
by route, stop and hour as counts only, ``[slots, n, other_day, within_1min,
predicted_late_over_1min, bus_early_too, beats_timetable, ties_timetable]``) and
``predictions/summary.json``: the last ``periods.WINDOW`` service days, with
95% ranges from whole days resampled within day type (weekday, weekend), the
cautious end of the clustered ranges of ``pipeline/periods.py``.
"""

from __future__ import annotations

import argparse
import bisect
import json
import math
import os
import sys
import traceback
from collections import defaultdict
from collections.abc import Iterable
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from pipeline import release
from pipeline.common import Budget, DayFiles, budget_note, load_json, run_order, weekday_or_weekend
from pipeline.common import sha_of as _sha
from pipeline.config import COLLECTION_START, PACIFIC, REPO
from pipeline.events.ontime import classify, hour_band, not_requested
from pipeline.periods import CHUNK, RESAMPLES, SEED, WINDOW, _strata, block_interval
from pipeline.stats import quantile, share

PREDICTIONS_VERSION = "predictions/0.1.0"
MINUTES = range(1, 61)  # minutes before the bus left
BANDS = (
    ("1-2", 1, 2),
    ("3-5", 3, 5),
    ("6-10", 6, 10),
    ("11-20", 11, 20),
    ("21-30", 21, 30),
    ("31-60", 31, 60),
)
BAND_NAMES = tuple(name for name, _, _ in BANDS)
BAND_WIDTH = {name: hi - lo + 1 for name, lo, hi in BANDS}
STALE_S = 30  # a run stays in force this long after the last fetch that carried it
WITHIN_S = 60  # "within 1 minute"
LATE_PREDICTION_S = -60  # the app's time was more than 1 minute later than the bus
EARLY_BUS_S = -60  # the bus left more than 1 minute before the timetable (ontime.EARLY_S)
BIN_S = 30  # histogram bins: bin k holds errors from 30k - 15 to 30k + 15 seconds;
# a histogram is written as [first bin, count, count, ...], one count per bin
MAX_BIN = 120  # errors beyond 60 minutes either way fall in the end bins
COUNTS = (
    "slots",
    "n",
    "other_day",
    "within_1min",
    "predicted_late_over_1min",
    "bus_early_too",
    "beats_timetable",
    "ties_timetable",
)
PREDICTION_COLUMNS = [
    "trip_id",
    "stop_sequence",
    "arrival_time",
    "departure_time",
    "first_requested_at",
    "last_requested_at",
]
DEFINITION = {
    "error": "actual time minus predicted time, in seconds: positive means the bus left later",
    "actual": "departure at timepoints; arrival at the last stop (as the on-time figures)",
    "minutes_ahead": "whole minutes before the bus left, 1 to 60",
    "in_force_s": STALE_S,
    "bin_s": BIN_S,
}
MAX_LISTED = 50  # predicted-never-seen trips listed in the summary


def band_of(minute: int) -> str | None:
    return next((name for name, lo, hi in BANDS if lo <= minute <= hi), None)


def bin_of(error_s: float) -> int:
    return max(-MAX_BIN, min(MAX_BIN, math.floor((error_s + BIN_S / 2) / BIN_S)))


def _cell() -> dict[str, Any]:
    return {**dict.fromkeys(COUNTS, 0), "hist": defaultdict(int)}


def _bands() -> dict[str, dict[str, Any]]:
    return {name: _cell() for name in BAND_NAMES}


def dense(hist: dict[int, int]) -> list[int]:
    """``{bin: count}`` as ``[first bin, count, ...]`` (``[]`` when empty)."""
    if not hist:
        return []
    lo, hi = min(hist), max(hist)
    return [lo, *(hist.get(k, 0) for k in range(lo, hi + 1))]


def sparse(hist: list[int]) -> dict[int, int]:
    return {hist[0] + i: c for i, c in enumerate(hist[1:]) if c} if hist else {}


def hist_quantile(hist: list[int], q: float) -> float | None:
    """The q quantile of the errors, with each bin's count spread evenly across
    the bin (the grouped-data quantile): the point below which a share q of
    the errors lie. Exact to within half a bin (``BIN_S / 2`` seconds)."""
    bins = sorted(sparse(hist).items())
    n = sum(c for _, c in bins)
    if not n:
        return None
    pos, before = q * n, 0
    for k, c in bins:
        if before + c >= pos:
            return (k - 0.5) * BIN_S + (pos - before) / c * BIN_S
        before += c
    return (bins[-1][0] + 0.5) * BIN_S


def _runs(predictions: Iterable[dict[str, Any]]) -> dict[tuple[str, int], tuple[list, list]]:
    """Prediction runs by (trip, stop sequence), oldest first, with their start times."""
    by_key: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    for r in predictions:
        if r["trip_id"] is not None and r["stop_sequence"] is not None:
            by_key[(r["trip_id"], r["stop_sequence"])].append(r)
    out = {}
    for key, rows in by_key.items():
        rows.sort(key=lambda r: r["first_requested_at"])
        out[key] = ([r["first_requested_at"] for r in rows], rows)
    return out


def _in_force(runs: tuple[list, list], when: datetime) -> dict[str, Any] | None:
    starts, rows = runs
    i = bisect.bisect_right(starts, when) - 1
    if i < 0 or rows[i]["last_requested_at"] + timedelta(seconds=STALE_S) < when:
        return None
    return rows[i]


def _pacific(t: datetime) -> datetime:
    return t.astimezone(PACIFIC)


def score_day(
    service_date: str,
    events: list[dict[str, Any]],
    predictions: list[dict[str, Any]],
    tracks: list[dict[str, Any]],
    ontime_day: dict[str, Any],
) -> dict[str, Any]:
    """One day's prediction scores (``predictions/days/<date>.json`` without
    its inputs)."""
    canceled = set((ontime_day.get("canceled") or {}).get("trip_ids") or [])
    names = ontime_day.get("routes") or {}
    stop_names: dict[str, str] = {}
    for stops in (ontime_day.get("by_route_stop") or {}).values():
        for stop_id, s in stops.items():
            stop_names.setdefault(stop_id, s.get("name", ""))
    runs = _runs(predictions)
    totals = _bands()
    errors: dict[str, list[float]] = {name: [] for name in BAND_NAMES}
    cells: dict[str, dict[str, dict[str, dict[str, Any]]]] = {
        k: defaultdict(_bands) for k in ("by_route", "by_stop", "by_hour")
    }
    stop_routes: dict[str, set[str]] = defaultdict(set)
    timed = with_prediction = 0
    for e in events:
        if not e["is_timepoint"] or not_requested(e) or e["trip_id"] in canceled:
            continue
        kind, _, scheduled = classify(e)
        if kind == "not_observed" or scheduled is None or scheduled < COLLECTION_START:
            continue
        last = e["is_last_stop"]
        actual = e["arrival_time"] if last else e["departure_time"]
        timed += 1
        trip_runs = runs.get((e["trip_id"], e["stop_sequence"]))
        keys = {
            "by_route": e["route_id"],
            "by_stop": e["stop_id"],
            "by_hour": hour_band(_pacific(scheduled).hour),
        }
        stop_routes[e["stop_id"]].add(e["route_id"])
        targets = [totals] + [cells[k][v] for k, v in keys.items()]
        had = False
        for minute in MINUTES:
            band = band_of(minute)
            assert band is not None
            hit = (
                None
                if trip_runs is None
                else _in_force(trip_runs, actual - timedelta(minutes=minute))
            )
            predicted = None
            if hit is not None:
                predicted = (
                    hit["arrival_time" if last else "departure_time"]
                    or hit["departure_time" if last else "arrival_time"]
                )
            other = predicted is not None and _pacific(predicted).date().isoformat() != service_date
            for t in targets:
                t[band]["slots"] += 1
            if predicted is None:
                continue
            had = True
            if other:
                for t in targets:
                    t[band]["other_day"] += 1
                continue
            err = (actual - predicted).total_seconds()
            miss, plan = abs(err), abs((actual - scheduled).total_seconds())
            early_bus = not last and (actual - scheduled).total_seconds() < EARLY_BUS_S
            errors[band].append(err)
            b = bin_of(err)
            for t in targets:  # the breakdowns' histograms are never written
                c = t[band]
                c["n"] += 1
                c["within_1min"] += miss <= WITHIN_S
                c["predicted_late_over_1min"] += err < LATE_PREDICTION_S
                c["bus_early_too"] += err < LATE_PREDICTION_S and early_bus
                c["beats_timetable"] += miss < plan
                c["ties_timetable"] += miss == plan
                c["hist"][b] += 1
        with_prediction += had
    by_band = {}
    for name, c in totals.items():
        by_band[name] = {
            **_plain(c),
            "median_s": _r(quantile(errors[name], 0.5)),
            "p10_s": _r(quantile(errors[name], 0.1)),
            "p90_s": _r(quantile(errors[name], 0.9)),
        }
    out: dict[str, Any] = {
        "predictions_version": PREDICTIONS_VERSION,
        "service_date": service_date,
        "service_expected": bool(ontime_day.get("service_expected", True)),
        "day_type": weekday_or_weekend(service_date),
        "definition": DEFINITION,
        "departures_timed": timed,
        "departures_with_prediction": with_prediction,
        "by_band": by_band,
        "by_route": {
            r: {
                "short_name": (names.get(r) or {}).get("short_name", r),
                "long_name": (names.get(r) or {}).get("long_name", ""),
                "by_band": _count_bands(v),
            }
            for r, v in sorted(cells["by_route"].items())
        },
        "by_stop": {
            s: {
                "name": stop_names.get(s, ""),
                "route_ids": sorted(stop_routes[s]),
                "by_band": _count_bands(v),
            }
            for s, v in sorted(cells["by_stop"].items())
        },
        "by_hour": {h: _count_bands(v) for h, v in sorted(cells["by_hour"].items())},
        "phantom": phantom(service_date, events, predictions, tracks, canceled),
    }
    return out


def _r(x: float | None) -> float | None:
    return None if x is None else round(x, 1)


def _plain(c: dict[str, Any]) -> dict[str, Any]:
    return {**{k: c[k] for k in COUNTS}, "hist": dense(c["hist"])}


def _count_bands(bands: dict[str, dict[str, Any]]) -> dict[str, list[int]]:
    """A breakdown cell: per band, the counts in ``COUNTS`` order."""
    return {name: [bands[name][k] for k in COUNTS] for name in BAND_NAMES}


def _clock(t: datetime) -> str:
    return f"{_pacific(t):%H:%M}"


def phantom(
    service_date: str,
    events: list[dict[str, Any]],
    predictions: list[dict[str, Any]],
    tracks: list[dict[str, Any]],
    canceled: set[str],
) -> dict[str, Any]:
    """Scheduled trips with predictions that no bus was ever seen running."""
    span: dict[str, list[datetime]] = {}
    stops: dict[str, set[int]] = defaultdict(set)
    for r in predictions:
        t = r["trip_id"]
        if t is None:
            continue
        s = span.setdefault(t, [r["first_requested_at"], r["last_requested_at"]])
        s[0], s[1] = min(s[0], r["first_requested_at"]), max(s[1], r["last_requested_at"])
        stops[t].add(r["stop_sequence"])
    timed = {
        e["trip_id"]
        for e in events
        if e["arrival_status"] == "observed" or e["departure_status"] == "observed"
    }
    scheduled = {t["trip_id"]: t for t in tracks}
    considered, found = 0, []
    for trip in sorted(span):
        tr = scheduled.get(trip)
        if tr is None or trip in canceled:
            continue
        end = tr.get("scheduled_end")
        if end is not None and end < COLLECTION_START:
            continue
        considered += 1
        if (
            trip not in timed
            and not tr.get("position_reports")
            and not tr.get("reports_relay")
            and tr.get("stale_trip_id_check") != "timed"
        ):
            start = tr.get("scheduled_start")
            found.append(
                {
                    "trip_id": trip,
                    "route_id": tr.get("route_id"),
                    "scheduled_start": _clock(start) if start else None,
                    "first_predicted": _clock(span[trip][0]),
                    "last_predicted": _clock(span[trip][1]),
                    "stops_predicted": len(stops[trip]),
                }
            )
    return {
        "trips_with_predictions": considered,
        "phantom_trips": len(found),
        "phantom_share": share(len(found), considered, 4),
        "predicted_not_in_schedule": sum(1 for t in span if t not in scheduled),
        "trips": found,
    }


# --- the pooled summary -----------------------------------------------------


def _add(acc: dict[str, Any], c: dict[str, Any]) -> None:
    for k in COUNTS:
        acc[k] += c.get(k, 0)
    for b, n in sparse(c.get("hist") or []).items():
        acc["hist"][b] += n


def _figures(c: dict[str, Any]) -> dict[str, Any]:
    n = c["n"]
    hist = dense(c["hist"])
    return {
        **{k: c[k] for k in COUNTS},
        "available_share": share(n, c["slots"], 4),
        "median_s": _r(hist_quantile(hist, 0.5)),
        "p10_s": _r(hist_quantile(hist, 0.1)),
        "p90_s": _r(hist_quantile(hist, 0.9)),
        "within_1min_share": share(c["within_1min"], n, 4),
        "predicted_late_over_1min_share": share(c["predicted_late_over_1min"], n, 4),
        "bus_early_too_share": share(c["bus_early_too"], c["predicted_late_over_1min"], 4),
        "beats_timetable_share": share(c["beats_timetable"], n, 4),
        "ties_timetable_share": share(c["ties_timetable"], n, 4),
    }


def _pooled(parts: Iterable[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    acc = _bands()
    for bands in parts:
        for name in BAND_NAMES:
            if name in bands:
                _add(acc[name], bands[name])
    return {name: _figures(acc[name]) for name in BAND_NAMES}


def _summed(parts: Iterable[dict[str, list[int]]]) -> dict[str, list[int]]:
    """Breakdown cells summed over days: per band, the counts in ``COUNTS``
    order (the page divides them; ``by_band`` carries the shares)."""
    acc = {name: [0] * len(COUNTS) for name in BAND_NAMES}
    for bands in parts:
        for name in BAND_NAMES:
            acc[name] = [a + b for a, b in zip(acc[name], bands[name], strict=True)]
    return acc


def median_interval(rows: list[tuple[Any, str, list[int]]]) -> dict[str, Any] | None:
    """A 95% range for the pooled median error from ``(block, stratum,
    histogram)`` rows: whole blocks resampled within each stratum, as
    ``periods.block_interval`` does for shares, with the same seed. The
    median of each resample is taken as ``hist_quantile`` takes it."""
    import numpy as np

    blocks: dict[str, dict[Any, Any]] = defaultdict(dict)
    width = 2 * MAX_BIN + 1
    for key, stratum, hist in rows:
        acc = blocks[stratum].setdefault(key, np.zeros(width, dtype=np.int64))
        for b, n in sparse(hist).items():
            acc[b + MAX_BIN] += n
    blocks = {s: {k: v for k, v in b.items() if v.sum()} for s, b in blocks.items()}
    blocks = {s: b for s, b in blocks.items() if b}
    if sum(len(b) for b in blocks.values()) < 2:
        return None
    by_stratum, apart = _strata(blocks, True)
    strata = [np.array(v) for v in by_stratum.values()]
    centers = (np.arange(width) - MAX_BIN) * BIN_S
    rng = np.random.default_rng(SEED)
    medians = np.empty(RESAMPLES)
    for start in range(0, RESAMPLES, CHUNK):
        k = min(CHUNK, RESAMPLES - start)
        drawn = np.zeros((k, width), dtype=np.int64)
        for hists in strata:
            pick = rng.integers(0, len(hists), size=(k, len(hists)))
            drawn += hists[pick].sum(axis=1)
        cum = drawn.cumsum(axis=1)
        pos = 0.5 * cum[:, -1]
        idx = (cum < pos[:, None]).sum(axis=1)
        row = np.arange(k)
        count = drawn[row, idx]
        before = cum[row, idx] - count
        medians[start : start + k] = centers[idx] - BIN_S / 2 + (pos - before) / count * BIN_S
    low, high = np.quantile(medians, [0.025, 0.975])
    return {
        "low": round(float(low), 1),
        "high": round(float(high), 1),
        "blocks": sum(len(v) for v in by_stratum.values()),
        "stratified": apart,
    }


def _share_interval(rows: list[tuple[Any, str, int, int]]) -> dict[str, Any] | None:
    r = block_interval(rows)
    if r is None:
        return None
    r.pop("sd", None)
    return r


def empty_summary() -> dict[str, Any]:
    """What ``summary`` gives before the first day: the shape the page reads."""
    return summary([])


def summary(days: list[dict[str, Any]]) -> dict[str, Any]:
    """The last ``WINDOW`` service days, pooled (``predictions/summary.json``)."""
    days = sorted(days, key=lambda d: d["service_date"])
    service = [d for d in days if d.get("service_expected", True)]
    window = service[-WINDOW:]
    first = window[0]["service_date"] if window else None
    skipped = [
        d["service_date"]
        for d in days
        if not d.get("service_expected", True) and first is not None and d["service_date"] >= first
    ]
    out: dict[str, Any] = {
        "predictions_version": PREDICTIONS_VERSION,
        "window": {
            "service_days": WINDOW,
            "days": len(window),
            "first": first,
            "last": window[-1]["service_date"] if window else None,
            "days_without_service": skipped,
        },
        "definition": DEFINITION,
        "bands": [{"name": n, "from_min": lo, "to_min": hi} for n, lo, hi in BANDS],
        "counts": list(COUNTS),
        "by_band": {},
        "by_route": {},
        "by_stop": {},
        "by_hour": {},
        "by_day_type": {},
        "daily": [],
        "phantom": {
            "trips_with_predictions": 0,
            "phantom_trips": 0,
            "phantom_share": None,
            "predicted_not_in_schedule": 0,
            "by_day": [],
            "recent": [],
        },
    }
    if not window:
        return out
    by_band = _pooled(d["by_band"] for d in window)
    for name in BAND_NAMES:
        rows = [(d["service_date"], d["day_type"], d["by_band"][name]) for d in window]
        f = by_band[name]
        for key in ("within_1min", "predicted_late_over_1min", "beats_timetable"):
            f[f"{key}_interval95"] = _share_interval([(b, s, c["n"], c[key]) for b, s, c in rows])
        f["median_interval95"] = median_interval([(b, s, c["hist"]) for b, s, c in rows])
    out["by_band"] = by_band
    route_names: dict[str, tuple[str, str]] = {}
    stops: dict[str, dict[str, Any]] = {}
    for d in window:
        for r, v in d["by_route"].items():
            route_names[r] = (v.get("short_name", r), v.get("long_name", ""))
        for s, v in d["by_stop"].items():
            meta = stops.setdefault(s, {"name": v.get("name", ""), "route_ids": set()})
            meta["route_ids"].update(v.get("route_ids", []))
    out["by_route"] = {
        r: {
            "short_name": route_names[r][0],
            "long_name": route_names[r][1],
            "by_band": _summed(d["by_route"][r]["by_band"] for d in window if r in d["by_route"]),
        }
        for r in sorted(route_names)
    }
    out["by_stop"] = {
        s: {
            "name": m["name"],
            "route_ids": sorted(m["route_ids"]),
            "by_band": _summed(d["by_stop"][s]["by_band"] for d in window if s in d["by_stop"]),
        }
        for s, m in sorted(stops.items())
    }
    hours = sorted({h for d in window for h in d["by_hour"]})
    out["by_hour"] = {
        h: _summed(d["by_hour"][h] for d in window if h in d["by_hour"]) for h in hours
    }
    types = sorted({d["day_type"] for d in window})
    out["by_day_type"] = {
        t: _pooled(d["by_band"] for d in window if d["day_type"] == t) for t in types
    }
    out["daily"] = [
        {
            "service_date": d["service_date"],
            "by_band": {
                name: {
                    "n": b["n"],
                    "median_s": b["median_s"],
                    "within_1min_share": share(b["within_1min"], b["n"], 4),
                    "beats_timetable_share": share(b["beats_timetable"], b["n"], 4),
                }
                for name, b in d["by_band"].items()
            },
        }
        for d in window
    ]
    considered = sum(d["phantom"]["trips_with_predictions"] for d in window)
    found = sum(d["phantom"]["phantom_trips"] for d in window)
    recent = [
        {"service_date": d["service_date"], **t}
        for d in reversed(window)
        for t in d["phantom"]["trips"]
    ][:MAX_LISTED]
    out["phantom"] = {
        "trips_with_predictions": considered,
        "phantom_trips": found,
        "phantom_share": share(found, considered, 4),
        "predicted_not_in_schedule": sum(d["phantom"]["predicted_not_in_schedule"] for d in window),
        "by_day": [
            {
                "service_date": d["service_date"],
                "phantom_trips": d["phantom"]["phantom_trips"],
                "trips_with_predictions": d["phantom"]["trips_with_predictions"],
            }
            for d in window
        ],
        "recent": recent,
    }
    return out


# --- the stage --------------------------------------------------------------


def _load(path: Path) -> dict[str, Any]:
    return load_json(path, {"days": {}})


def inputs_of(data: Path, day: str) -> dict[str, Any] | None:
    """What a day's scores are computed from, or None while something is missing."""
    parsed = _load(data / "manifest" / "parsed.json")["days"].get(day) or {}
    events = _load(data / "manifest" / "events.json")["days"].get(day) or {}
    ontime = load_json(data / "ontime" / "days" / f"{day}.json", None)
    if not parsed.get("release_tag") or not events.get("release_tag") or ontime is None:
        return None
    try:
        return {
            "stop_events_sha256": _sha(events, f"stop-events-{day}.parquet"),
            "trip_tracks_sha256": _sha(events, f"trip-tracks-{day}.parquet"),
            "trip_update_stops_sha256": _sha(parsed, f"trip-update-stops-{day}.parquet"),
            "tables_version": parsed.get("tables_version"),
            "events_version": events.get("events_version"),
            "ontime_version": ontime.get("ontime_version"),
        }
    except (KeyError, StopIteration):
        return None


def pending(data: Path, files: DayFiles) -> list[date]:
    days = []
    for day in sorted(_load(data / "manifest" / "events.json")["days"]):
        now = inputs_of(data, day)
        if now is None:
            continue
        old = files.read(day)
        if (
            old is None
            or old.get("predictions_version") != PREDICTIONS_VERSION
            or old.get("inputs") != now
        ):
            days.append(date.fromisoformat(day))
    return days


def compute(day: date, data: Path, tables_dir: Path, events_dir: Path, repo: str) -> dict[str, Any]:
    import pyarrow.parquet as pq

    d = day.isoformat()
    inputs = inputs_of(data, d)
    if inputs is None:
        raise RuntimeError("the day has no stop events, parsed tables or on-time file yet")
    parsed = _load(data / "manifest" / "parsed.json")["days"][d]
    ev = _load(data / "manifest" / "events.json")["days"][d]

    def table(entry: dict, name: str, folder: Path, columns: list[str] | None = None) -> list:
        f = f"{name}-{d}.parquet"
        path = release.fetch(entry["release_tag"], repo, f, folder, _sha(entry, f))
        return pq.read_table(path, columns=columns).to_pylist()

    events = table(ev, "stop-events", events_dir)
    tracks = table(ev, "trip-tracks", events_dir)
    preds = table(parsed, "trip-update-stops", tables_dir, PREDICTION_COLUMNS)
    ontime = load_json(data / "ontime" / "days" / f"{d}.json")
    scores = score_day(d, events, preds, tracks, ontime)
    return {**scores, "inputs": inputs}


def write_summary(out: Path, files: DayFiles) -> dict[str, Any]:
    s = summary(files.all())
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(json.dumps(s, indent=1) + "\n", encoding="utf-8")
    return s


def main() -> int:
    ap = argparse.ArgumentParser(description="Score the feed's arrival predictions.")
    ap.add_argument("--date", action="append", type=date.fromisoformat, help="a specific day")
    ap.add_argument("--pending", action="store_true", help="every day not yet scored or changed")
    ap.add_argument("--data", type=Path, default=Path("work"), help="data branch checkout")
    ap.add_argument("--tables-dir", type=Path, default=Path("work/tables"))
    ap.add_argument("--events-dir", type=Path, default=Path("work/events"))
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", REPO))
    ap.add_argument("--max-days", type=int, default=100000)
    ap.add_argument(
        "--budget-min",
        type=float,
        default=None,
        help="start no new day after this many minutes (the first always starts)",
    )
    args = ap.parse_args()

    out = args.data / "predictions"
    files = DayFiles(out / "days")
    days = list(args.date or [])
    if args.pending:
        days += pending(args.data, files)
    days = run_order(days, set(files.days()), args.max_days)
    failed = False
    budget = Budget(args.budget_min)
    for day in days:
        if not budget.more():
            print(budget_note(budget, len(days)))
            break
        try:
            m = compute(day, args.data, args.tables_dir, args.events_dir, args.repo)
            files.write(day.isoformat(), json.dumps(m, separators=(",", ":")) + "\n")
            b = m["by_band"]["3-5"]
            print(
                f"{day}: {m['departures_timed']} timed departures, 3-5 min ahead: {b['n']} "
                f"predictions, median {b['median_s']} s; "
                f"{m['phantom']['phantom_trips']} predicted, never seen"
            )
        except Exception as exc:  # keep going; one bad day must not block the rest
            failed = True
            print(f"{day}: FAILED: {exc!r}", file=sys.stderr)
            traceback.print_exc()
    s = write_summary(out, files)
    print(f"summary.json: {s['window']['days']} service days")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
