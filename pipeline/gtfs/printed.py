"""Printed timetable times compared with the schedule the feed follows.

Island Transit prints a time for each timepoint of each trip in its service
guides. ``reference/timetable-times-<date>.csv`` holds those times, one row
per printed time (route, kind of day, direction, the trip's row in the
printed table, the column, the printed stop name as the timepoint list
spells it, the time on a 24-hour clock, any note letter printed beside it,
and the guide it came from). This module ties each printed row to a Passio
trip and compares every printed time with Passio's time at that stop.

How a printed row finds its trip:

1. The printed stop names are tied to Passio stops through the matched
   timepoint list of the same timetable (``pipeline/gtfs/timepoints.py``),
   by route, printed direction and name, whatever the kind of day. That
   also gives the Passio route and direction ids the trips must have.
2. The trips running on that kind of day (a weekday, a Saturday or a
   Sunday, from Passio's calendar, on the first such date on or after
   ``on_or_after``) are the candidates. A timetable for the weekend is
   compared with the Saturday and with the Sunday trips, each once.
3. Each printed row is lined up with each candidate trip in stop order;
   the pair with the most printed times within ``MATCH_WITHIN_MIN`` minutes
   of the trip's, then the smallest total difference, is taken first, and
   each trip and row is used once. A pair needs at least half of the row's
   times within that limit, so one misprinted hour does not lose its row.

Passio's time is its departure time at the stop (its arrival time where no
departure is given), cut to the whole minute, as a printed guide shows it.
A time is "exact" when the two agree to the minute.
"""

from __future__ import annotations

import csv
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from pipeline.common import Row
from pipeline.gtfs.schedule import DAYS, active_services
from pipeline.gtfs.tables import rows as _rows
from pipeline.gtfs.tables import seconds
from pipeline.gtfs.timepoints import REFERENCE_DIR
from pipeline.gtfs.zipread import ZipContents
from pipeline.stats import share

PRINTED_VERSION = "printed/0.2.0"
MATCH_WITHIN_MIN = 10
EXACT_NOTE_BELOW = 0.95  # scripts/anomaly.py notes a share of exact times below this
WORST = 20

KINDS = {"weekday": DAYS[:5], "saturday": ("saturday",), "sunday": ("sunday",)}


def times_path(effective: date, folder: Path = REFERENCE_DIR) -> Path:
    return folder / f"timetable-times-{effective.isoformat()}.csv"


def load_times(path: Path) -> list[Row]:
    with path.open(encoding="utf-8", newline="") as fh:
        return list(csv.DictReader(fh))


def kinds_of(day_type: str) -> list[str]:
    """The kinds of day a printed label covers: weekday, saturday, sunday."""
    label = day_type.strip().lower()
    if label.startswith("weekday"):
        return ["weekday"]
    if label.startswith("weekend"):
        # Since printed/0.2.0; before, "weekend AM" also covered weekdays.
        return ["saturday", "sunday"]
    if label in ("daily", "every day"):
        return ["saturday", "sunday", "weekday"]
    return [k for k in ("saturday", "sunday") if label.startswith(k)]


def first_day(kind: str, on_or_after: date) -> date:
    want = {DAYS.index(d) for d in KINDS[kind]}
    day = on_or_after
    while day.weekday() not in want:
        day += timedelta(days=1)
    return day


def _minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def _clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _stop_keys(matched: list[Row]) -> dict[tuple[str, str, str], set[tuple[str, str, str]]]:
    """(route, printed direction, printed name) -> {(Passio route, direction, stop)}."""
    out: dict[tuple[str, str, str], set[tuple[str, str, str]]] = defaultdict(set)
    for r in matched:
        if r["passio_stop_id"]:
            key = (r["route_short_name"], r["direction"], r["printed_stop"])
            out[key].add((r["passio_route_id"], r.get("passio_direction_id", ""),
                          r["passio_stop_id"]))  # fmt: skip
    return out


def _of(keys: dict, r: Row) -> set[tuple[str, str, str]]:
    """The Passio (route, direction, stop) keys of one printed time."""
    return keys.get((r["route_short_name"], r["direction"], r["printed_stop"]), set())


def _trips(passio: ZipContents, day: date) -> dict[str, dict[str, Any]]:
    """Trip id -> route, direction and its stops in order, for trips running on ``day``."""
    services = active_services(passio, day)
    trips: dict[str, dict[str, Any]] = {
        t["trip_id"]: {
            "route": t["route_id"],
            "direction": t.get("direction_id") or "",
            "stops": [],
        }
        for t in _rows(passio, "trips.txt")
        if t["service_id"] in services
    }
    for st in _rows(passio, "stop_times.txt"):
        trip = trips.get(st["trip_id"])
        if trip is None:
            continue
        t = seconds(st.get("departure_time"))
        if t is None:
            t = seconds(st.get("arrival_time"))
        if t is None:
            continue
        trip["stops"].append((int(st.get("stop_sequence") or 0), st["stop_id"], t // 60))
    for trip in trips.values():
        trip["stops"].sort()
    return trips


def _line_up(cols: list[tuple[set[str], int]], stops: list[tuple[int, str, int]]):
    """For each printed column (stop ids, minute), Passio's minute at the first
    matching stop after the previous one, or None if the trip has no such
    stop further on."""
    out: list[int | None] = []
    i = 0
    for ids, _ in cols:
        j = next((k for k in range(i, len(stops)) if stops[k][1] in ids), None)
        if j is None:
            out.append(None)
        else:
            out.append(stops[j][2])
            i = j + 1
    return out


def _compare_block(printed_rows: dict[str, list[Row]], keys, trips) -> tuple[list[dict], int]:
    """Tie each printed row of one timetable to a trip; return one record per
    printed time and the number of rows tied to a trip."""
    # The Passio routes and directions the printed stops belong to.
    allowed = {(k[0], k[1]) for row in printed_rows.values() for r in row for k in _of(keys, r)}
    cands = {tid: t for tid, t in trips.items() if (t["route"], t["direction"]) in allowed}
    lined: dict[tuple[str, str], list[int | None]] = {}
    pairs = []
    for rid, row in printed_rows.items():
        cols = [({k[2] for k in _of(keys, r)}, _minutes(r["time"])) for r in row]
        for tid, trip in cands.items():
            got = _line_up(cols, trip["stops"])
            diffs = [abs(g - c[1]) for g, c in zip(got, cols, strict=True) if g is not None]
            close = sum(d <= MATCH_WITHIN_MIN for d in diffs)
            if close * 2 < len(cols):
                continue
            lined[(rid, tid)] = got
            pairs.append((-close, sum(diffs), rid, tid))
    pairs.sort()
    used_rows: dict[str, str] = {}
    used_trips: set[str] = set()
    for _, _, rid, tid in pairs:
        if rid in used_rows or tid in used_trips:
            continue
        used_rows[rid] = tid
        used_trips.add(tid)
    out = []
    for rid, row in printed_rows.items():
        tid = used_rows.get(rid)
        got = lined[(rid, tid)] if tid else [None] * len(row)
        for r, g in zip(row, got, strict=True):
            rec = {
                "route": r["route_short_name"],
                "day_type": r["day_type"],
                "direction": r["direction"],
                "trip": int(r["trip"]),
                "printed_stop": r["printed_stop"],
                "printed": r["time"],
                "passio_trip_id": tid or "",
            }
            if tid is None:
                rec["status"] = "no matching trip"
            elif g is None:
                rec["status"] = "stop not on the trip"
            else:
                rec |= {
                    "status": "compared",
                    "passio": _clock(g),
                    "diff_min": g - _minutes(r["time"]),
                }
            out.append(rec)
    return out, len(used_rows)


def compare(
    passio: ZipContents, times: list[Row], matched: list[Row], on_or_after: date
) -> dict[str, Any]:
    """Compare every printed time with Passio's schedule. See the module text."""
    keys = _stop_keys(matched)
    blocks: dict[tuple[str, str, str], dict[str, list[Row]]] = defaultdict(
        lambda: defaultdict(list)
    )
    for r in times:
        blocks[(r["route_short_name"], r["day_type"], r["direction"])][r["trip"]].append(r)
    for rows in blocks.values():
        for row in rows.values():
            row.sort(key=lambda r: int(r["column"]))
    days = {}
    trips_of = {}
    records: list[dict] = []
    rows_tied = rows_total = 0
    for block, rows in sorted(blocks.items()):
        for kind in kinds_of(block[1]):
            if kind not in trips_of:
                days[kind] = first_day(kind, on_or_after)
                trips_of[kind] = _trips(passio, days[kind])
            recs, tied = _compare_block(rows, keys, trips_of[kind])
            for rec in recs:
                rec["compared_on"] = kind
            records += recs
            rows_tied += tied
            rows_total += len(rows)
    return summarize(records, rows_total, rows_tied, len(times)) | {
        "compared_on": {k: d.isoformat() for k, d in sorted(days.items())}
    }


def summarize(records: list[dict], rows_total: int, rows_tied: int, printed: int) -> dict[str, Any]:
    done = [r for r in records if r["status"] == "compared"]
    exact = sum(r["diff_min"] == 0 for r in done)
    within = sum(abs(r["diff_min"]) <= 1 for r in done)
    by_route: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in records:
        by_route[(r["route"], r["compared_on"])].append(r)
    routes = []
    for (route, kind), recs in sorted(by_route.items()):
        c = [r for r in recs if r["status"] == "compared"]
        routes.append(
            {
                "route": route,
                "compared_on": kind,
                "printed": len(recs),
                "compared": len(c),
                "exact": sum(r["diff_min"] == 0 for r in c),
                "within_1_min": sum(abs(r["diff_min"]) <= 1 for r in c),
            }
        )
    worst = sorted(
        (r for r in done if r["diff_min"] != 0),
        key=lambda r: (-abs(r["diff_min"]), r["route"], r["day_type"], r["direction"], r["trip"],
                       r["printed_stop"], r["compared_on"]),
    )[:WORST]  # fmt: skip
    status: dict[str, int] = defaultdict(int)
    for r in records:
        status[r["status"]] += 1
    return {
        "printed_times": printed,
        "comparisons": len(records),
        "printed_rows": rows_total,
        "printed_rows_tied_to_a_trip": rows_tied,
        "compared": len(done),
        "exact": exact,
        "within_1_min": within,
        "exact_share": share(exact, len(done), 4),
        "within_1_min_share": share(within, len(done), 4),
        "not_compared": {k: v for k, v in sorted(status.items()) if k != "compared"},
        "by_route": routes,
        "worst": worst,
    }
