"""Stop and trip views for the site, built when the site is built.

    python scripts/site_views.py <data branch> <site data folder> [--releases <dir>]

Reads the stop-event files of the last 28 service days (Release files,
listed with their SHA-256 in ``files.csv``; each is checked before use) and
writes, under ``<site data folder>/views/``:

- ``stops/index.json``: every timepoint stop with its name, routes and the
  number of departures in the window;
- ``stops/<stop id>.json``: that stop's departures, one row each: service
  date, route, trip, scheduled clock time, minutes from the schedule (empty
  when we could not time it), what happened (``observed`` or the reason
  there is no time) and which reports timed it (``report_source``);
- ``trips/<date>.json``: for the last 7 service days, every trip's stops
  with their scheduled and inferred times, for the trip view;
- ``routes/<route id>.json``: for each route, the same departures counted by
  day type, by hour, by minutes from the schedule and by stop for each
  direction (the trip's first and last timed stops), for the route page;
- ``trends/hour-weekday.json``: all departures by day of the week and hour,
  for the heatmap on the Trends page.

All of it is counted under the on-time rule of ``pipeline/events/ontime.py``;
nothing here is a new definition.

These files are part of the built site only, not the data branch, so the
branch does not grow with them. The counts are checked against
``by_route_stop`` and ``by_route`` in the on-time day files; a difference
stops the build.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.config import COLLECTION_START, PACIFIC
from pipeline.events.ontime import classify, not_requested

# The views are built with the site and not kept on the data branch, so this
# version is stamped nowhere; it is in pipeline/versions.lock.json so that a
# change to how the views count is a deliberate one.
VIEWS_VERSION = "views/0.1.0"
DAYS = 28
TRIP_DAYS = 7


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def release_files(
    data: Path, releases: Path | None, table: str, days: int, dates: set[str] | None = None
) -> dict[str, bytes]:
    """Service date -> the bytes of that day's ``table`` file, for the last
    ``days`` days that have one (or the ``dates`` given), each checked by its
    SHA-256 in ``files.csv``."""
    with (data / "files.csv").open(newline="", encoding="utf-8") as fh:
        rows = [r for r in csv.DictReader(fh) if r["table"] == table]
    wanted = dates if dates is not None else set(sorted(r["service_date"] for r in rows)[-days:])
    out = {}
    for r in rows:
        if r["service_date"] not in wanted:
            continue
        if releases is not None:
            body = (releases / r["release_tag"] / (r.get("asset") or r["name"])).read_bytes()
        else:
            with urllib.request.urlopen(r["url"], timeout=120) as resp:
                body = resp.read()
        if _sha(body) != r["sha256"]:
            raise SystemExit(f"{r['name']}: not the published file (SHA-256 differs)")
        out[r["service_date"]] = body
    return out


def service_days(data: Path) -> list[str]:
    """Every day with service, oldest first (``ontime/daily.csv``)."""
    path = data / "ontime" / "daily.csv"
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as fh:
        return sorted(
            r["service_date"]
            for r in csv.DictReader(fh)
            if str(r.get("service_expected", "true")).lower() != "false"
        )


def window_days(data: Path) -> list[str]:
    """The days the stop, route and trend views count: those of the route
    tables (``ontime/recent.json``), so days with service only and, after a
    timetable change, only the days since it. Without that file, the last
    ``DAYS`` days with service. Before December 2 (Neon's review) the views
    took the last 28 archived days, holidays and older timetables included."""
    service = service_days(data)
    try:
        recent = json.loads((data / "ontime" / "recent.json").read_text())
        first, last = recent["first_service_date"], recent["last_service_date"]
        off = set(recent.get("days_without_service") or [])
    except (OSError, KeyError, TypeError, ValueError):
        return service[-DAYS:]
    return [d for d in service if first <= d <= last and d not in off]


def stop_event_files(
    data: Path, releases: Path | None, trip_days: int = TRIP_DAYS
) -> dict[str, bytes]:
    """Service date -> the bytes of its stop-event file, checked by SHA-256:
    the days of the views (``window_days``) and the last ``trip_days`` days
    with service, for the trip views."""
    wanted = set(window_days(data)) | set(service_days(data)[-trip_days:])
    return release_files(data, releases, "stop-events", DAYS, wanted)


def clock(dt: Any) -> str | None:
    return dt.astimezone(PACIFIC).strftime("%H:%M") if dt is not None else None


def build(
    data: Path,
    files: dict[str, bytes],
    trip_days: int = TRIP_DAYS,
    window: list[str] | None = None,
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """The stop index, the stop views and the trip views. Stops count only
    the ``window`` days (``window_days``); trips cover the last ``trip_days``
    days with service among ``files``."""
    import io

    import pyarrow.parquet as pq

    counted = set(window_days(data) if window is None else window) & set(files)
    service = set(service_days(data))
    names: dict[str, str] = {}
    canceled: dict[str, set[str]] = {}
    for d in sorted(files):
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        canceled[d] = set((day.get("canceled") or {}).get("trip_ids") or [])
        for route_stops in day.get("by_route_stop", {}).values():
            for sid, b in route_stops.items():
                names[sid] = b.get("name") or names.get(sid, sid)
    stops: dict[str, list[list[Any]]] = defaultdict(list)
    routes: dict[str, set[str]] = defaultdict(set)
    trips: dict[str, dict[str, list[list[Any]]]] = {}
    keep_trips = sorted(d for d in files if d in service or not service)[-trip_days:]
    for d, body in sorted(files.items()):
        events = pq.read_table(io.BytesIO(body)).to_pylist()
        per_trip: dict[str, list[list[Any]]] = defaultdict(list)
        for e in events:
            if d in keep_trips:
                per_trip[e["trip_id"]].append([
                    e["stop_sequence"], e["stop_id"], e["is_timepoint"],
                    clock(e["scheduled_arrival"]), clock(e["arrival_time"]),
                    clock(e["scheduled_departure"]), clock(e["departure_time"]),
                    e.get("report_source"),
                ])  # fmt: skip
            if not e["is_timepoint"] or d not in counted:
                continue
            cat, dev, scheduled = classify(e)
            if scheduled is None or scheduled < COLLECTION_START:
                continue
            # As in the day file (pipeline/events/ontime.py): a canceled trip
            # and, since ontime/0.9.0, an on-request stop nobody asked for
            # are not scheduled departures.
            if e["trip_id"] in canceled[d] or not_requested(e):
                continue
            last = e["is_last_stop"]
            status = e["arrival_status"] if last else e["departure_status"]
            stops[e["stop_id"]].append([
                d, e["route_id"], e["trip_id"], clock(scheduled),
                round(dev / 60, 2) if dev is not None else None, status if dev is None else cat,
                e.get("report_source"), e["stop_sequence"],
            ])  # fmt: skip
            routes[e["stop_id"]].add(e["route_id"])
        if d in keep_trips:
            trips[d] = dict(per_trip)
    where = _positions(data)
    index = {
        "days": sorted(counted),
        "columns": [
            "service_date",
            "route_id",
            "trip_id",
            "scheduled",
            "minutes_late",
            "result",
            "report_source",
            "stop_sequence",
        ],
        "stops": sorted(
            (
                {
                    "stop_id": s,
                    "name": names.get(s, s),
                    "routes": sorted(routes[s]),
                    "departures": len(rows),
                    # Since the plan of December 2 (A4): the stop's figures,
                    # so the directory needs no file per stop, and where it
                    # is (from the route map), so the page can tell the island.
                    **_counts(rows),
                    **where.get(s, {}),
                }
                for s, rows in stops.items()
            ),
            key=lambda x: str(x["name"]),
        ),
    }
    return index, dict(stops), trips


def stop_names(data: Path) -> dict[str, str]:
    """Passio stop id -> its name, for every stop (not only timepoints), from
    the crosswalk files on the data branch (``crosswalk/*/stops.csv``); a
    newer schedule version's name wins. Used by the trip views, whose stops
    showed bare ids before December 2 (Neon's review)."""
    out: dict[str, str] = {}
    for path in sorted((data / "crosswalk").glob("*/stops.csv")):
        with path.open(newline="", encoding="utf-8") as fh:
            for r in csv.DictReader(fh):
                if r.get("passio_stop_id") and r.get("passio_stop_name"):
                    out[r["passio_stop_id"]] = r["passio_stop_name"]
    return out


def _positions(data: Path) -> dict[str, dict[str, float]]:
    """Stop id -> {lon, lat} from the route map of the current timetable
    (``maps/<recent.timepoints>.json``), or nothing when it is missing."""
    try:
        key = json.loads((data / "ontime" / "recent.json").read_text())["timepoints"]
        stops = json.loads((data / "maps" / f"{key}.json").read_text())["timepoint_stops"]
    except (OSError, KeyError, TypeError, ValueError):
        return {}
    return {s["stop_id"]: {"lon": s["lon"], "lat": s["lat"]} for s in stops}


RESULTS = ("on_time", "early", "late")


def _counts(rows: list[list[Any]]) -> dict[str, int]:
    """Scheduled, timed, on time, early and late among stop-view rows
    ``[date, route, trip, scheduled, minutes_late, result, source]``."""
    c = {"scheduled": len(rows), "observed": 0, "on_time": 0, "early": 0, "late": 0}
    for r in rows:
        if r[5] in RESULTS:
            c["observed"] += 1
            c[r[5]] += 1
    return c


def day_type(day: str) -> str:
    """ "weekday", "saturday" or "sunday" for a service date."""
    from datetime import date

    w = date.fromisoformat(day).weekday()
    return "saturday" if w == 5 else "sunday" if w == 6 else "weekday"


# Minutes from the schedule, in one-minute bins from 5 early to 20 late; the
# ends hold everything beyond them.
HIST_FROM, HIST_TO = -5, 20


def route_views(stops: dict[str, list[list[Any]]], names: dict[str, str]) -> dict[str, Any]:
    """Route id -> its view: the stop views' departures regrouped by route.

    A trip's direction is named by its first and last timed stops, ordered
    by their scheduled times; trips of a route that share both make one
    direction. Departures keep the result the stop views give them."""
    per_route: dict[str, list[tuple[str, list[Any]]]] = defaultdict(list)
    ends: dict[tuple[str, str], list[tuple[str, str]]] = defaultdict(list)
    for sid, rows in stops.items():
        for r in rows:
            per_route[r[1]].append((sid, r))
            ends[(r[0], r[2])].append((r[3] or "", sid))
    direction = {k: (min(v)[1], max(v)[1]) for k, v in ends.items()}
    out = {}
    for route, items in sorted(per_route.items()):
        by_type: dict[str, list[list[Any]]] = defaultdict(list)
        by_hour: dict[int, list[list[Any]]] = defaultdict(list)
        groups: dict[tuple[str, str], dict[str, list[list[Any]]]] = defaultdict(
            lambda: defaultdict(list)
        )
        for sid, r in items:
            by_type[day_type(r[0])].append(r)
            if r[3]:
                by_hour[int(r[3][:2])].append(r)
            groups[direction[(r[0], r[2])]][sid].append(r)
        dirs = []
        for (first, last), by_stop in sorted(
            groups.items(), key=lambda kv: -sum(map(len, kv[1].values()))
        ):
            # In the trips' own stop order (the median stop_sequence, since
            # Neon's review of December 2), then by the median scheduled time
            # for rows written before stop_sequence was kept.
            def place(sid: str, by_stop: dict[str, list[list[Any]]] = by_stop) -> tuple[float, str]:
                rows = by_stop[sid]
                seq = sorted(x[7] for x in rows if len(x) > 7 and x[7] is not None)
                times = sorted(x[3] or "" for x in rows)
                return (seq[len(seq) // 2] if seq else float("inf"), times[len(times) // 2])

            order = sorted(by_stop, key=place)

            dirs.append({
                "from": names.get(first, first), "to": names.get(last, last),
                "stops": [_stop_figures(sid, names, by_stop[sid]) for sid in order],
            })  # fmt: skip
        out[route] = {
            "route_id": route,
            **_summary([r for _, r in items]),
            "by_day_type": {
                t: _summary(by_type[t]) for t in ("weekday", "saturday", "sunday") if t in by_type
            },
            "by_hour": {str(h): _counts(by_hour[h]) for h in sorted(by_hour)},
            "directions": dirs,
        }
    return out


def _summary(rows: list[list[Any]]) -> dict[str, Any]:
    """Counts, the median minutes from the schedule, and how many timed
    departures fell in each minute (``minutes_late``: the first and last bins
    hold everything beyond them)."""
    hist = [0] * (HIST_TO - HIST_FROM + 1)
    late = [r[4] for r in rows if r[4] is not None]
    for m in late:
        hist[min(max(int(m // 1), HIST_FROM), HIST_TO) - HIST_FROM] += 1
    return {**_counts(rows), "minutes_late_median": _median(late),
            "minutes_late": {"from": HIST_FROM, "to": HIST_TO, "counts": hist}}  # fmt: skip


def _stop_figures(sid: str, names: dict[str, str], rows: list[list[Any]]) -> dict[str, Any]:
    """A stop's counts in one direction, with the median and, since
    December 2 (the route page's spread chart per direction), the quartiles
    of the minutes from the schedule."""
    from pipeline.stats import quantile

    late = [x[4] for x in rows if x[4] is not None]
    quart = {}
    for key, at in (("minutes_late_p25", 0.25), ("minutes_late_p75", 0.75)):
        v = quantile(late, at)
        quart[key] = round(v, 2) if v is not None else None
    return {"stop_id": sid, "name": names.get(sid, sid), **_counts(rows),
            "minutes_late_median": _median(late), **quart}  # fmt: skip


def _median(values: list[float]) -> float | None:
    from pipeline.stats import median

    m = median(values)
    return round(m, 2) if m is not None else None


def trend_view(stops: dict[str, list[list[Any]]]) -> dict[str, Any]:
    """The stop views' departures by day of the week (0 is Monday) and the
    hour they were due, for the heatmap on the Trends page."""
    from datetime import date

    cells: dict[int, dict[int, list[list[Any]]]] = defaultdict(lambda: defaultdict(list))
    for rows in stops.values():
        for r in rows:
            if r[3]:
                cells[date.fromisoformat(r[0]).weekday()][int(r[3][:2])].append(r)
    return {
        "weekdays": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
        "cells": {
            str(w): {str(hr): _counts(rows) for hr, rows in sorted(by_hour.items())}
            for w, by_hour in sorted(cells.items())
        },
    }


def check_trend(data: Path, days: list[str], trend: dict[str, Any]) -> list[str]:
    """The heatmap's cells add up to the day files' totals."""
    want = {"scheduled": 0, "observed": 0, "on_time": 0}
    for d in days:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        for k in want:
            want[k] += day[k]
    got = {k: sum(c[k] for hours in trend["cells"].values() for c in hours.values()) for k in want}
    return [f"heatmap {k}: {got[k]}, day files {want[k]}" for k in want if got[k] != want[k]]


def check_routes(data: Path, days: list[str], routes: dict[str, Any]) -> list[str]:
    """Every route's scheduled, timed and on-time departures equal the sum of
    ``by_route`` in the day files of the same days."""
    want: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for d in days:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        for route, b in day.get("by_route", {}).items():
            for k in ("scheduled", "observed", "on_time", "early", "late"):
                want[route][k] += b[k]
    out = []
    for route in sorted(want.keys() | routes.keys()):
        for k in ("scheduled", "observed", "on_time", "early", "late"):
            got, exp = routes.get(route, {}).get(k, 0), want[route][k]
            if got != exp:
                out.append(f"route {route} {k}: {got} in the views, day files {exp}")
    return out


REPLAY_DAYS = 14
# Positions to 1e-5 degree, about 1 meter (3 feet); times to the second.
SCALE = 100_000
CATEGORY = {"on_time": 0, "early": 1, "late": 2}


def _deltas(values: list[int]) -> list[int]:
    return [b - a for a, b in zip([0, *values[:-1]], values, strict=True)]


def replay_day(day: str, vehicles: bytes, events: bytes) -> dict[str, Any]:
    """One day's bus positions and, for each trip, its timed timepoints.

    Each bus is a list of reports with the time (seconds after Pacific
    midnight), latitude and longitude as whole numbers, each written as the
    change from the report before it, so that small numbers repeat and the
    file compresses well. ``trips`` holds runs ``[first report, trip index]``:
    the trip the bus said it was running from that report on. Reports the
    glitch filter removes (``pipeline/glitch.py``) are left out, as they are
    in the on-time figures. Each trip lists its timed timepoints as
    ``[seconds, tenths of a minute late, category]``, where the category
    follows ``pipeline/events/ontime.classify`` (0 on time, 1 early, 2 late).
    """
    import io
    from datetime import date, datetime, time

    import pyarrow.parquet as pq

    from pipeline import glitch

    origin = datetime.combine(date.fromisoformat(day), time(0), PACIFIC)
    rows = [
        v
        for v in pq.read_table(io.BytesIO(vehicles)).to_pylist()
        if v["vehicle_ts"] is not None and v["lat"] is not None and v["lon"] is not None
    ]
    removed = glitch.flag(rows).removed
    seconds = lambda ts: round((ts - origin).total_seconds())  # noqa: E731
    trip_ids: list[str] = []
    trip_index: dict[str, int] = {}
    trip_routes: list[str | None] = []

    def tix(trip: str | None, route: str | None) -> int:
        if trip is None:
            return -1
        if trip not in trip_index:
            trip_index[trip] = len(trip_ids)
            trip_ids.append(trip)
            trip_routes.append(route)
        return trip_index[trip]

    per_bus: dict[str, dict[int, dict[str, Any]]] = defaultdict(dict)
    labels: dict[str, str] = {}
    for v in rows:
        if (v["vehicle_key"], v["vehicle_ts"]) in removed:
            continue
        per_bus[v["vehicle_key"]].setdefault(seconds(v["vehicle_ts"]), v)
        labels[v["vehicle_key"]] = v["vehicle_label"] or v["vehicle_id"] or v["vehicle_key"]
    buses = []
    for key in sorted(per_bus, key=lambda k: (labels[k], k)):
        reports = [per_bus[key][s] for s in sorted(per_bus[key])]
        ts = [seconds(v["vehicle_ts"]) for v in reports]
        runs: list[list[int]] = []
        for i, v in enumerate(reports):
            k = tix(v["trip_id"], v["route_id"])
            if not runs or runs[-1][1] != k:
                runs.append([i, k])
        buses.append({
            "bus": labels[key],
            "t": _deltas(ts),
            "lat": _deltas([round(v["lat"] * SCALE) for v in reports]),
            "lon": _deltas([round(v["lon"] * SCALE) for v in reports]),
            "trips": runs,
        })  # fmt: skip
    timed: dict[int, list[list[int]]] = defaultdict(list)
    for e in pq.read_table(io.BytesIO(events)).to_pylist():
        if not e["is_timepoint"] or e["trip_id"] not in trip_index:
            continue
        cat, dev, scheduled = classify(e)
        if dev is None or scheduled is None:
            continue
        when = seconds(scheduled) + round(dev)
        timed[trip_index[e["trip_id"]]].append([when, round(dev / 6), CATEGORY[cat]])
    return {
        "service_date": day,
        "scale": SCALE,
        "trips": [
            {"trip_id": trip, "route_id": trip_routes[i], "timed": sorted(timed.get(i, []))}
            for i, trip in enumerate(trip_ids)
        ],
        "buses": buses,
    }


def replay_views(data: Path, releases: Path | None, days: int = REPLAY_DAYS) -> dict[str, Any]:
    """Service date -> its replay, for the last ``days`` days with stop events."""
    events = release_files(data, releases, "stop-events", days)
    vehicles = release_files(data, releases, "vehicles", days, set(events))
    return {d: replay_day(d, vehicles[d], events[d]) for d in sorted(events) if d in vehicles}


def check(data: Path, days: Any, stops: dict[str, list[list[Any]]]) -> list[str]:
    """Every stop's departures per day equal ``by_route_stop`` (scheduled),
    over ``days`` (the counted days, or a mapping keyed by them)."""
    want: dict[tuple[str, str], int] = defaultdict(int)
    for d in days:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        for ss in day.get("by_route_stop", {}).values():
            for sid, b in ss.items():
                want[(d, sid)] += b["scheduled"]
    got: dict[tuple[str, str], int] = defaultdict(int)
    for sid, rows in stops.items():
        for r in rows:
            got[(r[0], sid)] += 1
    keys = sorted(want.keys() | got.keys())
    return [f"{d} stop {s}: {got.get((d, s), 0)} departures, day file {want.get((d, s), 0)}"
            for d, s in keys if got.get((d, s), 0) != want.get((d, s), 0)]  # fmt: skip


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Write the stop and trip views.")
    ap.add_argument("data", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--releases", type=Path, help="local Release files, <tag>/<name>")
    ap.add_argument("--trip-days", type=int, default=TRIP_DAYS, help="days with trip views")
    ap.add_argument("--replay-days", type=int, default=REPLAY_DAYS, help="days with a replay")
    args = ap.parse_args(argv)
    files = stop_event_files(args.data, args.releases, args.trip_days)
    if not files:
        print("no stop events: no views")
        return 0
    window = sorted(set(window_days(args.data)) & set(files))
    index, stops, trips = build(args.data, files, args.trip_days, window)
    names = {s["stop_id"]: s["name"] for s in index["stops"]}
    routes = route_views(stops, names)
    trend = trend_view(stops)
    problems = (
        check(args.data, window, stops)
        + check_routes(args.data, window, routes)
        + check_trend(args.data, window, trend)
    )
    for p in problems:
        print(f"PROBLEM {p}", file=sys.stderr)
    if problems:
        return 1
    views = args.out / "views"
    (views / "stops").mkdir(parents=True, exist_ok=True)
    (views / "trips").mkdir(parents=True, exist_ok=True)
    (views / "stops" / "index.json").write_text(json.dumps(index) + "\n")
    for sid, rows in stops.items():
        (views / "stops" / f"{sid}.json").write_text(
            json.dumps({"stop_id": sid, "rows": rows}) + "\n"
        )
    every_name = {**stop_names(args.data), **names}
    for d, per_trip in trips.items():
        used = sorted({r[1] for rows in per_trip.values() for r in rows})
        named = {sid: every_name[sid] for sid in used if sid in every_name}
        (views / "trips" / f"{d}.json").write_text(json.dumps(
            {"service_date": d, "columns": ["stop_sequence", "stop_id", "is_timepoint",
             "scheduled_arrival", "arrival", "scheduled_departure", "departure", "report_source"],
             "trips": per_trip, "stop_names": named}) + "\n")  # fmt: skip
    (views / "trends").mkdir(parents=True, exist_ok=True)
    (views / "trends" / "hour-weekday.json").write_text(
        json.dumps({"days": window, **trend}, separators=(",", ":")) + "\n"
    )
    (views / "routes").mkdir(parents=True, exist_ok=True)
    for route, view in routes.items():
        (views / "routes" / f"{route}.json").write_text(
            json.dumps({"days": window, **view}, separators=(",", ":")) + "\n"
        )
    replays = replay_views(args.data, args.releases, args.replay_days) if args.replay_days else {}
    (views / "replay").mkdir(parents=True, exist_ok=True)
    for d, day_view in replays.items():
        (views / "replay" / f"{d}.json").write_text(
            json.dumps(day_view, separators=(",", ":")) + "\n"
        )
    (views / "replay" / "index.json").write_text(json.dumps({"days": sorted(replays)}) + "\n")
    size = sum(p.stat().st_size for p in views.rglob("*.json"))
    days = f"{len(trips)} trip days, {len(replays)} replays"
    print(f"views: {len(stops)} stops, {len(routes)} routes, {days}, {size / 1e6:.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
