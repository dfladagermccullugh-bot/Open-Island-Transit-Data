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
  there is no time), which reports timed it (``report_source``) and the
  stop position; since ``views/0.3.0`` a row of a replay day has a ninth
  value, the mark of its record (below);
- ``trips/<date>.json``: for the last 7 service days, every trip's stops
  with their scheduled and inferred times, for the trip view;
- ``routes/<route id>.json``: for each route, the same departures counted by
  day type, by hour, by minutes from the schedule and by stop for each
  direction (the trip's first and last timed stops), for the route page;
- ``trends/hour-weekday.json``: all departures by day of the week and hour,
  for the heatmap on the Trends page;
- ``replay/<date>.json``: the last 14 days' bus positions and timed stops,
  for the Replay page; since ``views/0.3.0`` with ``replay/<date>.records.json``
  beside each, the day's stop records (``replay_records``), and
  ``replay/index.json`` naming both files of each day by SHA-256 and size;

and, under ``<site data folder>/explore/``, the table the Explore page
queries in the reader's browser (since ``views/0.2.0``):

- ``departures-YYYY-MM.csv``: one row per scheduled timepoint departure,
  every service day of the month (``DEPARTURE_COLUMNS``), the same rows the
  on-time day files count;
- ``index.json``: those files with their rows, bytes and SHA-256, the first
  and last service day and the views version.

All of it is counted under the on-time rule of ``pipeline/events/ontime.py``;
nothing here is a new definition.

These files are part of the built site only, not the data branch, so the
branch does not grow with them. The counts are checked against
``by_route_stop`` and ``by_route`` in the on-time day files; a difference
stops the build. The departures table is checked against ``by_route_stop``
of every service day, result by result. The record files and the marks are
checked as written (``check_publication``, with the JSON Schemas in
``schemas/views/``); a problem stops the build.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.common import schedule_day, write_csv
from pipeline.config import COLLECTION_START, PACIFIC
from pipeline.events.ontime import EARLY_S, LATE_S, classify, not_requested, position

# The views are built with the site and not kept on the data branch, so this
# version is stamped nowhere; it is in pipeline/versions.lock.json so that a
# change to how the views count is a deliberate one.
# 0.4.0: every hour of every day with its departures (Service Atlas P7).
# 0.3.1: each stop of a route's direction also counts its departures by day type
# (Service Atlas P5). 0.3.0: a record file beside each replay day, bound to it by SHA-256 in the
# replay index, and the record's mark as a ninth value of the stop rows of the
# replay's days (Service Atlas P2, commit E). 0.2.2: minutes_late never
# contradicts result (sprint 8). 0.2.1: NAS shuttles by name in the table;
# 0.2.0: departures table.
VIEWS_VERSION = "views/0.4.0"
DAYS = 28
TRIP_DAYS = 7


# A stop, route or trip id names a file of the views. Ids come from the feed
# and the schedule, so each is checked before it becomes part of a path: a
# letter or digit first, then letters, digits, ".", "_", "-" and "~" only
# (no "/", "\\", ".." or absolute path), and a service date is YYYY-MM-DD
# (DUE-42). An id that fails stops the build: the site keeps its last deploy.
SAFE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._~-]{0,127}")
SAFE_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


def view_path(folder: Path, name: str, *, date: bool = False) -> Path:
    """``folder / f"{name}.json"``, once ``name`` is a safe id (or date) and the
    path stays inside ``folder``; ``ValueError`` otherwise."""
    pattern = SAFE_DATE if date else SAFE_ID
    if not isinstance(name, str) or not pattern.fullmatch(name):
        raise ValueError(f"unsafe {'date' if date else 'id'} for a view file: {name!r}")
    path = folder / f"{name}.json"
    if path.resolve().parent != folder.resolve():
        raise ValueError(f"view file outside {folder}: {name!r}")
    return path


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


def stop_event_files(data: Path, releases: Path | None) -> dict[str, bytes]:
    """Service date -> the bytes of its stop-event file, checked by SHA-256,
    for every service day: the departures table covers them all, and the
    other views take their days from among them (``window_days`` and the
    last ``TRIP_DAYS`` for the trip views). Before ``views/0.2.0`` only those
    days were fetched."""
    return release_files(data, releases, "stop-events", DAYS, set(service_days(data)))


def clock(dt: Any) -> str | None:
    return dt.astimezone(PACIFIC).strftime("%H:%M") if dt is not None else None


def minutes_late(dev: float, cat: str) -> float:
    """A deviation in minutes, to 0.01, as the Explore table shows it. The
    result is decided on the unrounded seconds, so a departure 300.0 to
    300.3 seconds late would round to 5.00 and still be ``late``, and one
    60.0 to 60.3 seconds early to -1.00 and ``early``. Such a value is shown
    as 5.01 or -1.01, the nearest value on the result's side of the window,
    so the two columns never disagree (views/0.2.2; 26 of 50,226 timed
    departures through December 14, 2026)."""
    value = round(dev / 60, 2)
    if cat == "late" and value <= LATE_S / 60:
        return round(LATE_S / 60 + 0.01, 2)
    if cat == "early" and value >= EARLY_S / 60:
        return round(EARLY_S / 60 - 0.01, 2)
    return value


def departure(e: dict[str, Any], canceled: set[str]) -> dict[str, Any] | None:
    """One timepoint event as a scheduled departure, or ``None`` when the
    on-time day file does not count it (``pipeline/events/ontime.py``): not a
    timepoint, no scheduled time or one before collection began, a canceled
    trip, or an on-request stop nobody asked for. ``result`` is ``on_time``,
    ``early`` or ``late`` when timed, else the reason there is no time (the
    arrival's status at a trip's last stop, the departure's elsewhere)."""
    if not e["is_timepoint"]:
        return None
    cat, dev, scheduled = classify(e)
    if scheduled is None or scheduled < COLLECTION_START:
        return None
    # As in the day file: a canceled trip and, since ontime/0.9.0, an
    # on-request stop nobody asked for are not scheduled departures.
    if e["trip_id"] in canceled or not_requested(e):
        return None
    last = e["is_last_stop"]
    status = e["arrival_status"] if last else e["departure_status"]
    return {
        "scheduled": scheduled,
        "minutes_late": minutes_late(dev, cat) if dev is not None else None,
        "result": status if dev is None else cat,
        "position": position(e),
    }


# Labels for routes without a number: the short names the site's charts use
# (``SHORT_NAMES`` in site/lib.js), keyed by Passio's long name.
UNNUMBERED = {"naswi am": "NAS AM", "naswi pm": "NAS PM", "naswi wkend": "NAS Wknd"}


def route_label(route_id: str, route: dict[str, Any]) -> str:
    """A route as riders name it: its number, else the site's short name
    for the NAS Whidbey shuttles, else its long name, else its id."""
    long = str(route.get("long_name") or "").strip()
    return route.get("short_name") or UNNUMBERED.get(long.lower()) or long or route_id


# The columns of the Explore page's departures table, in order. The page
# lists what each means ("What each column means").
DEPARTURE_COLUMNS = (
    "service_date",
    "day_type",
    "route",
    "route_id",
    "trip_id",
    "stop_id",
    "stop_name",
    "stop_position",
    "scheduled",
    "hour",
    "result",
    "minutes_late",
    "report_source",
)


def build(
    data: Path,
    files: dict[str, bytes],
    trip_days: int = TRIP_DAYS,
    window: list[str] | None = None,
    table: list[list[Any]] | None = None,
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """The stop index, the stop views and the trip views. Stops count only
    the ``window`` days (``window_days``); trips cover the last ``trip_days``
    days with service among ``files``. When ``table`` is given, every
    departure of every day in ``files`` is added to it as a row of
    ``DEPARTURE_COLUMNS``, so each file is read once."""
    import io

    import pyarrow.parquet as pq

    counted = set(window_days(data) if window is None else window) & set(files)
    service = set(service_days(data))
    names: dict[str, str] = {}
    canceled: dict[str, set[str]] = {}
    day_names: dict[str, dict[str, str]] = {}
    short: dict[str, dict[str, str]] = {}
    for d in sorted(files):
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        canceled[d] = set((day.get("canceled") or {}).get("trip_ids") or [])
        day_names[d] = {}
        for route_stops in day.get("by_route_stop", {}).values():
            for sid, b in route_stops.items():
                day_names[d][sid] = b.get("name") or sid
                if d in counted:
                    names[sid] = b.get("name") or names.get(sid, sid)
        short[d] = {r: route_label(r, v) for r, v in (day.get("routes") or {}).items()}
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
            dep = departure(e, canceled[d])
            if dep is None:
                continue
            local = dep["scheduled"].astimezone(PACIFIC)
            if table is not None:
                table.append([
                    d, schedule_day(d), short[d].get(e["route_id"], e["route_id"]),
                    e["route_id"], e["trip_id"], e["stop_id"],
                    day_names[d].get(e["stop_id"], e["stop_id"]), dep["position"],
                    local.strftime("%H:%M"), local.hour, dep["result"], dep["minutes_late"],
                    e.get("report_source"),
                ])  # fmt: skip
            if d not in counted:
                continue
            stops[e["stop_id"]].append([
                d, e["route_id"], e["trip_id"], local.strftime("%H:%M"),
                dep["minutes_late"], dep["result"], e.get("report_source"), e["stop_sequence"],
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
            by_type[schedule_day(r[0])].append(r)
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
    of the minutes from the schedule. ``by_day_type``: scheduled, timed and on
    time on weekdays, Saturdays and Sundays, for the days the page can pick."""
    from pipeline.stats import quantile

    late = [x[4] for x in rows if x[4] is not None]
    quart = {}
    for key, at in (("minutes_late_p25", 0.25), ("minutes_late_p75", 0.75)):
        v = quantile(late, at)
        quart[key] = round(v, 2) if v is not None else None
    days: dict[str, list[list[Any]]] = defaultdict(list)
    for x in rows:
        days[schedule_day(x[0])].append(x)
    counts = {t: _counts(days[t]) for t in ("weekday", "saturday", "sunday") if t in days}
    return {"stop_id": sid, "name": names.get(sid, sid), **_counts(rows),
            "minutes_late_median": _median(late), **quart,
            "by_day_type": {t: {k: c[k] for k in ("scheduled", "observed", "on_time")}
                            for t, c in counts.items()}}  # fmt: skip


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


HOUR_COUNTS = ("scheduled", "observed", "on_time", "early", "late")
HOUR_COLUMNS = [
    "stop_id",
    "route_id",
    "trip_id",
    "stop_sequence",
    "scheduled",
    "minutes_late",
    "result",
]


def hour_views(stops: dict[str, list[list[Any]]]) -> tuple[dict[str, Any], dict[str, Any]]:
    """The stop views' departures by service date and the hour they were due
    (Service Atlas P7): the counts of every hour of every day, and for each day
    the departures behind them, so that an hour on the Trends page can be
    followed to its records. A departure is copied as its stop's file has it."""
    days: dict[str, list[list[Any]]] = defaultdict(list)
    cells: dict[str, dict[int, list[list[Any]]]] = defaultdict(lambda: defaultdict(list))
    for sid, rows in stops.items():
        for r in rows:
            days[r[0]].append([sid, r[1], r[2], r[7] if len(r) > 7 else None, r[3], r[4], r[5]])
            if r[3]:
                cells[r[0]][int(r[3][:2])].append(r)
    grid = {
        d: {str(h): [_counts(rows)[k] for k in HOUR_COUNTS] for h, rows in sorted(by.items())}
        for d, by in sorted(cells.items())
    }
    lists = {
        d: sorted(rows, key=lambda r: (r[4] or "", r[1], r[2], r[3] or 0, r[0]))
        for d, rows in sorted(days.items())
    }
    return {"columns": list(HOUR_COUNTS), "hours": grid}, lists


def check_hours(
    data: Path, days: list[str], grid: dict[str, Any], lists: dict[str, Any]
) -> list[str]:
    """Every hour of every day equals ``by_hour`` in that day's published file,
    and the day's list holds each departure once."""
    out = []
    for d in days:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        want = {
            str(int(h)): [b[k] for k in HOUR_COUNTS]
            for h, b in day.get("by_hour", {}).items()
            if b["scheduled"]
        }
        got = grid["hours"].get(d, {})
        out += [
            f"hour {h} of {d}: {got.get(h)} in the views, day file {want.get(h)}"
            for h in sorted(want.keys() | got.keys(), key=int)
            if want.get(h) != got.get(h)
        ]
        if len(lists.get(d, [])) != day["scheduled"]:
            out.append(
                f"hours of {d}: {len(lists.get(d, []))} listed, {day['scheduled']} scheduled"
            )
    return out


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


def replay_inputs(
    data: Path, releases: Path | None, days: int = REPLAY_DAYS
) -> tuple[dict[str, bytes], dict[str, bytes]]:
    """The replay's days and their stop-event and vehicle files: the last
    ``days`` dates with a stop-event file, kept when they have a vehicle file
    too. This is the one rule for which days the replay holds; the record
    files and the record marks in the stop views follow it (views/0.3.0)."""
    events = release_files(data, releases, "stop-events", days)
    vehicles = release_files(data, releases, "vehicles", days, set(events))
    keep = sorted(d for d in events if d in vehicles)
    return {d: events[d] for d in keep}, {d: vehicles[d] for d in keep}


def replay_views(data: Path, releases: Path | None, days: int = REPLAY_DAYS) -> dict[str, Any]:
    """Service date -> its replay, for the last ``days`` days with stop events."""
    events, vehicles = replay_inputs(data, releases, days)
    return {d: replay_day(d, vehicles[d], events[d]) for d in events}


# --- The stop records of each replay day (views/0.3.0) ----------------------
#
# Beside each replay day ``<day>.json`` the views hold ``<day>.records.json``:
# one row for every timepoint departure that the on-time day file counts
# (timed and untimed), and a separate list of those it leaves out. The replay
# index names both files of a day by SHA-256 and size, so a reader uses them
# only as that pair. Each record has a mark: the first 8 hex digits of the
# SHA-256 of its canonical fields. The same mark is the ninth value of that
# departure's row in the stop views, on the replay's days only. A link from a
# stop row to its record carries the mark; the reader compares it with the
# record file and never computes one. A mark detects a change. It is not proof
# of identity: a record is named by its date, trip and stop position.
# Nothing here is a new definition: every figure is ``departure``'s.

RECORDS_FORMAT = "replay-records/1"
RECORD_COLUMNS = (
    "stop_sequence",
    "stop_id",
    "route",
    "scheduled_s",
    "timed_s",
    "result",
    "measure",
    "minutes_late",
    "source",
    "bus",
    "mark",
)
# ``MARK_VERSION`` names the canonical fields, their order, how each value is
# written and the mark's length. A change of any of them needs a new version.
MARK_VERSION = "s1"
MARK_HEX = 8
MARK_FIELDS = (
    "version",
    "service_date",
    "stop_id",
    "trip_id",
    "stop_sequence",
    "route_id",
    "measure",
    "scheduled_s",
    "timed_s",
    "minutes_late_hundredths",
    "result",
    "report_source",
    "bus",
    "bus_problem",
)
MARK = re.compile(rf"[0-9a-f]{{{MARK_HEX}}}")
# The eight values of a stop row before views/0.3.0, in order, then the mark.
STOP_COLUMNS = (
    "service_date",
    "route_id",
    "trip_id",
    "scheduled",
    "minutes_late",
    "result",
    "report_source",
    "stop_sequence",
)
MARK_COLUMN = "mark"
EXCLUDED_COLUMNS = ("trip_id", "stop_sequence", "stop_id", "route", "reason")


class RecordError(ValueError):
    """A replay day's records cannot be built as the day file counts them."""


def canonical(
    day: str,
    stop_id: str,
    trip_id: str,
    seq: int,
    route_id: str,
    measure: str,
    scheduled_s: int,
    timed_s: int | None,
    minutes_late_value: float | None,
    result: str,
    source: str | None,
    bus: str | None,
    bus_problem: str | None,
) -> bytes:
    """The canonical fields of one record (``MARK_FIELDS``), as one line of
    JSON without spaces, in UTF-8: text, whole numbers and null only. The
    difference from the schedule is written in hundredths of a minute, so no
    decimal fraction is ever formatted."""
    late = None if minutes_late_value is None else round(minutes_late_value * 100)
    fields = [
        MARK_VERSION,
        day,
        stop_id,
        trip_id,
        int(seq),
        route_id,
        measure,
        int(scheduled_s),
        None if timed_s is None else int(timed_s),
        late,
        result,
        source,
        bus,
        bus_problem,
    ]
    return json.dumps(fields, separators=(",", ":"), ensure_ascii=False).encode()


def mark_of(fields: bytes) -> str:
    """The first ``MARK_HEX`` hex digits of the SHA-256 of canonical fields."""
    return _sha(fields)[:MARK_HEX]


def compact(obj: Any) -> bytes:
    """A view file's bytes: JSON without spaces, UTF-8, one closing newline."""
    return (json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n").encode()


def local_clock(day: str, seconds: int) -> str:
    """The Pacific clock time ``seconds`` after the start of ``day``, as a stop
    row shows it (``HH:MM``). Seconds are real elapsed seconds, as in the
    replay day, so a day when the clocks change and a time after midnight are
    shown as the clock on the wall shows them."""
    from datetime import UTC, date, datetime, time, timedelta

    origin = datetime.combine(date.fromisoformat(day), time(0), PACIFIC).astimezone(UTC)
    return (origin + timedelta(seconds=seconds)).astimezone(PACIFIC).strftime("%H:%M")


def replay_records(
    data: Path,
    day: str,
    vehicles: bytes,
    events: bytes,
    replay: dict[str, Any],
    replay_bytes: bytes,
) -> tuple[dict[str, Any], dict[tuple[str, int], tuple[str, str]]]:
    """One replay day's record file and its marks, ``(trip, stop position) ->
    (stop id, mark)``. ``RecordError`` when a record would be written twice,
    when the bus labels are not the replay day's own, or when the counts are
    not the on-time day file's."""
    import io
    from datetime import date, datetime, time

    import pyarrow.parquet as pq

    from pipeline import glitch

    path = data / "ontime" / "days" / f"{day}.json"
    if not path.exists():
        raise RecordError(f"{day}: no on-time day file for this replay day")
    ontime = json.loads(path.read_text())
    canceled = set((ontime.get("canceled") or {}).get("trip_ids") or [])
    origin = datetime.combine(date.fromisoformat(day), time(0), PACIFIC)

    # A stop event names its bus by ``vehicle_key``; the replay day names a
    # bus by its label, as ``replay_day`` does. A label is used only when
    # exactly one bus of the day carries it.
    rows = [
        v
        for v in pq.read_table(io.BytesIO(vehicles)).to_pylist()
        if v["vehicle_ts"] is not None and v["lat"] is not None and v["lon"] is not None
    ]
    removed = glitch.flag(rows).removed
    label_of: dict[str, str] = {}
    for v in rows:
        if (v["vehicle_key"], v["vehicle_ts"]) not in removed:
            label_of[v["vehicle_key"]] = v["vehicle_label"] or v["vehicle_id"] or v["vehicle_key"]
    carried: dict[str, int] = defaultdict(int)
    for label in label_of.values():
        carried[label] += 1
    if sorted(b["bus"] for b in replay["buses"]) != sorted(label_of.values()):
        raise RecordError(f"{day}: the bus labels are not the replay day's own")
    buses = sorted(label for label, n in carried.items() if n == 1)
    bus_index = {label: i for i, label in enumerate(buses)}

    # That day's stop names, and places from the route map of the timetable
    # version the day was counted under; a place from another day is never used.
    names: dict[str, str] = {}
    for route_stops in ontime.get("by_route_stop", {}).values():
        for sid, b in route_stops.items():
            names[sid] = b.get("name") or sid
    where: dict[str, dict[str, float]] = {}
    map_file = data / "maps" / f"{ontime.get('timepoints')}.json"
    if ontime.get("timepoints") and map_file.exists():
        for s in json.loads(map_file.read_text()).get("timepoint_stops", []):
            where[s["stop_id"]] = {"lat": s["lat"], "lon": s["lon"]}
    route_ids = sorted(ontime.get("routes") or {})
    route_index = {r: i for i, r in enumerate(route_ids)}

    def route_of(route_id: str) -> int:
        if route_id not in route_index:
            route_index[route_id] = len(route_ids)
            route_ids.append(route_id)
        return route_index[route_id]

    results = list(RESULTS)
    sources: list[str] = []
    trips: dict[str, list[list[Any]]] = defaultdict(list)
    excluded: list[list[Any]] = []
    stops: dict[str, dict[str, Any]] = {}
    bus_problems: dict[str, str] = {}
    marks: dict[tuple[str, int], tuple[str, str]] = {}
    counts = {"counted": 0, "timed": 0, "untimed": 0, "excluded": 0}

    def stop(sid: str) -> None:
        if sid not in stops:
            place = where.get(sid)
            stops[sid] = {
                "name": names.get(sid, sid),
                **(place or {}),
                "geometry": "dated" if place else None,
            }

    for e in pq.read_table(io.BytesIO(events)).to_pylist():
        if not e["is_timepoint"]:
            continue
        seq = e["stop_sequence"]
        dep = departure(e, canceled)
        if dep is None:
            # Left out of the day file's counts: said so, with the reason.
            _, _, scheduled = classify(e)
            reason = (
                "canceled_trip"
                if e["trip_id"] in canceled
                else "on_request"
                if not_requested(e)
                else None
            )
            if reason is not None and scheduled is not None and scheduled >= COLLECTION_START:
                excluded.append([e["trip_id"], seq, e["stop_id"], route_of(e["route_id"]), reason])
                stop(e["stop_id"])
                counts["excluded"] += 1
            continue
        key = (e["trip_id"], seq)
        # A duplicate would overwrite a mark below; it stops the build first.
        if key in marks:
            raise RecordError(f"{day} trip {key[0]} stop position {key[1]}: two records")
        _, dev, scheduled = classify(e)
        if scheduled is None:  # departure() counts no event without one
            raise RecordError(f"{day} trip {key[0]} stop position {key[1]}: no scheduled time")
        scheduled_s = round((scheduled - origin).total_seconds())
        timed_s = scheduled_s + round(dev) if dev is not None else None
        result = dep["result"]
        if result not in results:
            results.append(result)
        source = e.get("report_source")
        if source is not None and source not in sources:
            sources.append(source)
        bus, bus_problem = -1, None
        if timed_s is not None:
            seen = label_of.get(e["vehicle_key"])
            if seen is None or seen not in bus_index:
                bus_problem = "missing" if seen is None else "ambiguous"
                bus_problems[f"{e['trip_id']}~{seq}"] = bus_problem
            else:
                bus = bus_index[seen]
        measure = "a" if e["is_last_stop"] else "d"
        mark = mark_of(
            canonical(
                day,
                e["stop_id"],
                e["trip_id"],
                seq,
                e["route_id"],
                measure,
                scheduled_s,
                timed_s,
                dep["minutes_late"],
                result,
                source,
                buses[bus] if bus >= 0 else None,
                bus_problem,
            )
        )
        marks[key] = (e["stop_id"], mark)
        trips[e["trip_id"]].append(
            [
                seq,
                e["stop_id"],
                route_of(e["route_id"]),
                scheduled_s,
                timed_s,
                results.index(result),
                measure,
                dep["minutes_late"],
                sources.index(source) if source is not None else -1,
                bus,
                mark,
            ]
        )
        stop(e["stop_id"])
        counts["counted"] += 1
        counts["timed" if timed_s is not None else "untimed"] += 1
    for rows_ in trips.values():
        rows_.sort(key=lambda r: r[0])
    left_out = sum(
        ((ontime.get(k) or {}).get("timepoint_events_left_out", 0))
        for k in ("on_request", "canceled")
    )
    want = {
        "counted": ontime.get("scheduled"),
        "timed": ontime.get("observed"),
        "excluded": left_out,
    }
    for k, v in want.items():
        if counts[k] != v:
            raise RecordError(f"{day}: {counts[k]} {k} records, the on-time day file has {v}")
    routes_meta = ontime.get("routes") or {}
    records = {
        "format": RECORDS_FORMAT,
        "service_date": day,
        "pair": {"replay_sha256": _sha(replay_bytes), "replay_bytes": len(replay_bytes)},
        "sources": {
            "events_sha256": _sha(events),
            "vehicles_sha256": _sha(vehicles),
            "events_version": ontime.get("events_version"),
            "ontime_version": ontime.get("ontime_version"),
            "timepoints": ontime.get("timepoints"),
        },
        "rule": {
            "early_s": EARLY_S,
            "late_s": LATE_S,
            "last_stop": "timed by arrival; an early arrival counts as on time",
        },
        "columns": list(RECORD_COLUMNS),
        "mark": {
            "version": MARK_VERSION,
            "hex": MARK_HEX,
            "sha256_of": list(MARK_FIELDS),
            "use": "detects a change; not proof of identity",
        },
        "results": results,
        "report_sources": sources,
        "routes": [
            {
                "route_id": r,
                **{
                    k: v
                    for k, v in (routes_meta.get(r) or {}).items()
                    if k in ("short_name", "long_name")
                },
            }
            for r in route_ids
        ],
        "stops": dict(sorted(stops.items())),
        "buses": buses,
        "bus_proof": {
            "vehicle_keys": len(label_of),
            "labels": len(carried),
            "ambiguous_labels": sorted(k for k, n in carried.items() if n > 1),
        },
        # Keyed by trip; not named "trips", which the replay day uses, so a
        # reader handed this file by mistake shows no bus and does not fail.
        "by_trip": dict(sorted(trips.items())),
        "bus_problems": bus_problems,
        "excluded": {"columns": list(EXCLUDED_COLUMNS), "rows": sorted(excluded)},
        "counts": counts,
    }
    return records, marks


def add_marks(
    stops: dict[str, list[list[Any]]], marks: dict[str, dict[tuple[str, int], tuple[str, str]]]
) -> list[str]:
    """Append the record's mark to every stop row of a replay day, in place.
    Rows of other days keep their eight values. A row with no record, or
    whose record is at another stop, is a problem."""
    problems = []
    for sid, rows in stops.items():
        for r in rows:
            day_marks = marks.get(r[0])
            if day_marks is None:
                continue
            got = day_marks.get((r[2], r[7]))
            if got is None or got[0] != sid:
                problems.append(f"stop {sid}, {r[0]} trip {r[2]} stop position {r[7]}: no record")
                continue
            r.append(got[1])
    return problems


def _schema_problems(name: str, body: Any, where: str) -> list[str]:
    import jsonschema

    schema = json.loads(
        (Path(__file__).resolve().parents[1] / "schemas" / "views" / name).read_text()
    )
    validator = jsonschema.Draft202012Validator(schema)
    return [
        f"{where}: {'/'.join(map(str, e.absolute_path)) or '(top)'}: {e.message}"
        for e in sorted(validator.iter_errors(body), key=lambda e: list(e.absolute_path))[:5]
    ]


def check_publication(views: Path) -> list[str]:
    """The replay records and the stop rows' marks, as written (the bytes on
    disk). Every problem stops the build:

    - a file is not as its JSON Schema (``schemas/views/``);
    - the replay index's record days are not its days, or a day's record file
      is not named ``<day>.records.json``, or a file in the replay folder is
      not one the index names;
    - a day's two files do not have the SHA-256 and size that the index
      names, or the record file was not made for this replay day (its date,
      the replay day's SHA-256 and size);
    - a record file holds one trip and stop position twice, a record's mark
      is not the SHA-256 prefix of its canonical fields, or its counts are not
      its rows;
    - the stop index's columns are not the eight of ``STOP_COLUMNS`` and the
      mark, or its marked days are not the replay days it counts;
    - a stop file is not named by the index, or the stop id inside it is not
      its file's;
    - a stop row of a marked day has no mark, or one that is not its
      record's, or shows a value (scheduled clock time, route, minutes from
      the schedule, result, source) that its record does not hold, or its
      record is at another stop; a row of any other day has a ninth value;
    - a record of a marked day has no stop row, or more than one.
    """
    found: list[str] = []
    replay_dir, stops_dir = views / "replay", views / "stops"
    index = json.loads((replay_dir / "index.json").read_bytes())
    found += _schema_problems("replay-index.schema.json", index, "replay index")
    days = list(index.get("days") or [])
    block = index.get("records") or {}
    entries = block.get("days") or {}
    if days != sorted(set(days)):
        found.append(f"replay index: days {days} are not sorted and distinct")
    if sorted(entries) != sorted(days):
        found.append(f"replay index: record days {sorted(entries)} are not the days {days}")
    if block.get("views_version") != VIEWS_VERSION or block.get("format") != RECORDS_FORMAT:
        found.append(
            f"replay index: records are {block.get('format')}, {block.get('views_version')}"
        )
    named = {"index.json"} | {f"{d}.json" for d in days}
    named |= {str((e.get("records") or {}).get("file")) for e in entries.values()}
    for p in sorted(replay_dir.iterdir()):
        if p.name not in named:
            found.append(f"replay folder: {p.name} is not a file the index names")
    records: dict[tuple[str, str, int], dict[str, Any]] = {}
    for day in days:
        if not SAFE_DATE.fullmatch(str(day)):
            found.append(f"replay index: {day!r} is not a date")
            continue
        entry = entries.get(day) or {}
        ref = entry.get("records") or {}
        if ref.get("file") != f"{day}.records.json":
            found.append(
                f"{day}: the record file is named {ref.get('file')!r}, not {day}.records.json"
            )
        try:
            replay = (replay_dir / f"{day}.json").read_bytes()
            rec_bytes = (replay_dir / f"{day}.records.json").read_bytes()
        except OSError as err:
            found.append(f"{day}: {err}")
            continue
        for what, body, want in (
            ("replay day", replay, entry.get("replay") or {}),
            ("record file", rec_bytes, ref),
        ):
            if _sha(body) != want.get("sha256"):
                found.append(f"{day}: the {what} is not the one the index names (SHA-256)")
            if len(body) != want.get("bytes"):
                found.append(
                    f"{day}: the {what} has {len(body)} bytes, the index says {want.get('bytes')}"
                )
        try:
            p = json.loads(rec_bytes)
            if json.loads(replay).get("service_date") != day:
                found.append(f"{day}: the replay day is for another date")
        except ValueError as err:
            found.append(f"{day}: {err}")
            continue
        found += _schema_problems("replay-records.schema.json", p, f"{day} record file")
        pair = p.get("pair") or {}
        if p.get("service_date") != day:
            found.append(f"{day}: the record file is for {p.get('service_date')}")
        if pair.get("replay_sha256") != _sha(replay) or pair.get("replay_bytes") != len(replay):
            found.append(
                f"{day}: the record file was not made for this replay day (SHA-256 or size)"
            )
        if (p.get("mark") or {}).get("version") != MARK_VERSION or (p.get("mark") or {}).get(
            "hex"
        ) != MARK_HEX:
            found.append(f"{day}: the record file's marks are not {MARK_VERSION}, {MARK_HEX} hex")
        if p.get("columns") != list(RECORD_COLUMNS):
            found.append(f"{day}: the record file's columns are {p.get('columns')}")
            continue
        col = {c: i for i, c in enumerate(RECORD_COLUMNS)}
        n = {
            "counted": 0,
            "timed": 0,
            "untimed": 0,
            "excluded": len((p.get("excluded") or {}).get("rows") or []),
        }
        try:
            for trip, rows in p["by_trip"].items():
                for r in rows:
                    seq = r[col["stop_sequence"]]
                    key = (day, trip, seq)
                    # Checked before the record is kept: a second row with the
                    # same trip and stop position would replace the first.
                    if key in records:
                        found.append(f"{day} trip {trip} stop position {seq}: two records")
                        continue
                    src, bus, sched = r[col["source"]], r[col["bus"]], r[col["scheduled_s"]]
                    rec = {
                        "stop": r[col["stop_id"]],
                        "mark": r[col["mark"]],
                        "route": p["routes"][r[col["route"]]]["route_id"],
                        "minutes_late": r[col["minutes_late"]],
                        "result": p["results"][r[col["result"]]],
                        "source": p["report_sources"][src] if src >= 0 else None,
                        "scheduled": local_clock(day, sched),
                        "seen": 0,
                    }
                    fields = canonical(
                        day,
                        rec["stop"],
                        trip,
                        seq,
                        rec["route"],
                        r[col["measure"]],
                        sched,
                        r[col["timed_s"]],
                        rec["minutes_late"],
                        rec["result"],
                        rec["source"],
                        p["buses"][bus] if bus >= 0 else None,
                        p["bus_problems"].get(f"{trip}~{seq}"),
                    )
                    if mark_of(fields) != rec["mark"]:
                        found.append(
                            f"{day} trip {trip} stop position {seq}: the mark is not its fields'"
                        )
                    records[key] = rec
                    n["counted"] += 1
                    n["timed" if r[col["timed_s"]] is not None else "untimed"] += 1
        except (KeyError, IndexError, TypeError) as err:
            found.append(f"{day}: a record row cannot be read ({err!r})")
            continue
        for k, v in n.items():
            if (p.get("counts") or {}).get(k) != v or entry.get(k) != v:
                found.append(
                    f"{day}: {v} {k} records, the file says {(p.get('counts') or {}).get(k)}, "
                    f"the index {entry.get(k)}"
                )

    sindex = json.loads((stops_dir / "index.json").read_bytes())
    found += _schema_problems("stops-index.schema.json", sindex, "stop index")
    if sindex.get("columns") != [*STOP_COLUMNS, MARK_COLUMN]:
        found.append(
            f"stop index: columns are {sindex.get('columns')}, not the eight and {MARK_COLUMN}"
        )
    marked = set(days) & set(sindex.get("days") or [])
    if (sindex.get("mark") or {}).get("days") != sorted(marked):
        found.append(
            f"stop index: marked days {(sindex.get('mark') or {}).get('days')}, "
            f"the replay days it counts are {sorted(marked)}"
        )
    if {k: v for k, v in (sindex.get("mark") or {}).items() if k != "days"} != {
        "version": MARK_VERSION,
        "hex": MARK_HEX,
    }:
        found.append(f"stop index: the marks are not {MARK_VERSION}, {MARK_HEX} hex")
    listed = [s.get("stop_id") for s in sindex.get("stops") or []]
    on_disk = sorted(p.stem for p in stops_dir.glob("*.json") if p.name != "index.json")
    if sorted(listed) != on_disk:
        found.append(
            f"stop folder: files {sorted(set(on_disk) ^ set(listed))} are not the index's stops"
        )
    for sid in listed:
        try:
            body = json.loads(view_path(stops_dir, sid).read_bytes())
        except (OSError, ValueError) as err:
            found.append(f"stop {sid}: {err}")
            continue
        if body.get("stop_id") != sid:
            found.append(f"stop {sid}: the file says stop {body.get('stop_id')!r}")
        for r in body.get("rows") or []:
            where = f"stop {sid}, {r[0]} trip {r[2]} stop position {r[7] if len(r) > 7 else None}"
            if r[0] not in marked:
                if len(r) != len(STOP_COLUMNS):
                    found.append(f"{where}: a row of an unmarked day has {len(r)} values")
                continue
            if (
                len(r) != len(STOP_COLUMNS) + 1
                or not isinstance(r[8], str)
                or not MARK.fullmatch(r[8])
            ):
                found.append(
                    f"{where}: a row of a marked day has no mark, or a malformed one ({r[8:]!r})"
                )
                continue
            held = records.get((r[0], r[2], r[7]))
            if held is None:
                found.append(f"{where}: no such record")
                continue
            held["seen"] += 1
            if held["stop"] != sid:
                found.append(f"{where}: the record is at stop {held['stop']}")
            if held["mark"] != r[8]:
                found.append(f"{where}: the mark {r[8]} is not the record's ({held['mark']})")
            shown = {
                "scheduled": r[3],
                "route": r[1],
                "minutes_late": r[4],
                "result": r[5],
                "source": r[6],
            }
            if any(shown[k] != held[k] for k in shown):
                found.append(
                    f"{where}: the row shows {shown}, the record { ({k: held[k] for k in shown}) }"
                )
    for key, rec in records.items():
        if key[0] in marked and rec["seen"] != 1:
            found.append(
                f"{key[0]} trip {key[1]} stop position {key[2]}: "
                f"{rec['seen']} stop rows (one wanted)"
            )
    return found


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


def check_departures(data: Path, days: Any, table: list[list[Any]]) -> list[str]:
    """The departures table against ``by_route_stop`` of every day in
    ``days``: for each day, route and stop, the scheduled, timed, on-time,
    early and late counts are equal."""
    counts = ("scheduled", "observed", "on_time", "early", "late")
    want: dict[tuple[str, str, str], tuple[int, ...]] = {}
    for d in days:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        for route, ss in day.get("by_route_stop", {}).items():
            for sid, b in ss.items():
                want[(d, route, sid)] = tuple(b[k] for k in counts)
    col = {c: i for i, c in enumerate(DEPARTURE_COLUMNS)}
    tally: dict[tuple[str, str, str], list[int]] = defaultdict(lambda: [0] * len(counts))
    for r in table:
        t = tally[(r[col["service_date"]], r[col["route_id"]], r[col["stop_id"]])]
        t[0] += 1
        if r[col["result"]] in RESULTS:
            t[1] += 1
            t[2 + RESULTS.index(r[col["result"]])] += 1
    got = {k: tuple(v) for k, v in tally.items()}
    empty = (0,) * len(counts)
    return [f"{d} route {r} stop {s}: departures table {got.get((d, r, s), empty)}, "
            f"day file {want.get((d, r, s), empty)} ({', '.join(counts)})"
            for d, r, s in sorted(want.keys() | got.keys())
            if got.get((d, r, s), empty) != want.get((d, r, s), empty)]  # fmt: skip


def write_departures(out: Path, days: list[str], table: list[list[Any]]) -> dict[str, Any]:
    """Write ``departures-YYYY-MM.csv`` (one file a month, rows in table
    order) and ``index.json`` into ``out``; return the index."""
    out.mkdir(parents=True, exist_ok=True)
    months: dict[str, list[list[Any]]] = defaultdict(list)
    for r in table:
        months[r[0][:7]].append(r)
    files = []
    for month, rows in sorted(months.items()):
        if not re.fullmatch(r"\d{4}-\d{2}", month):
            raise ValueError(f"unsafe month for a departures file: {month!r}")
        path = out / f"departures-{month}.csv"
        write_csv(path, list(DEPARTURE_COLUMNS), rows)
        body = path.read_bytes()
        files.append(
            {"name": path.name, "month": month, "rows": len(rows), "bytes": len(body),
             "sha256": _sha(body)}
        )  # fmt: skip
    index = {
        "views_version": VIEWS_VERSION,
        "first_service_date": days[0] if days else None,
        "last_service_date": days[-1] if days else None,
        "service_days": len(days),
        "columns": list(DEPARTURE_COLUMNS),
        "files": files,
    }
    (out / "index.json").write_text(json.dumps(index, indent=1) + "\n")
    return index


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Write the stop and trip views.")
    ap.add_argument("data", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--releases", type=Path, help="local Release files, <tag>/<name>")
    ap.add_argument("--trip-days", type=int, default=TRIP_DAYS, help="days with trip views")
    ap.add_argument("--replay-days", type=int, default=REPLAY_DAYS, help="days with a replay")
    args = ap.parse_args(argv)
    files = stop_event_files(args.data, args.releases)
    if not files:
        print("no stop events: no views")
        return 0
    window = sorted(set(window_days(args.data)) & set(files))
    table: list[list[Any]] = []
    index, stops, trips = build(args.data, files, args.trip_days, window, table)
    names = {s["stop_id"]: s["name"] for s in index["stops"]}
    routes = route_views(stops, names)
    trend = trend_view(stops)
    grid, hour_lists = hour_views(stops)
    problems = (
        check(args.data, window, stops)
        + check_routes(args.data, window, routes)
        + check_trend(args.data, window, trend)
        + check_hours(args.data, window, grid, hour_lists)
        + check_departures(args.data, sorted(files), table)
    )
    # The replay days, their record files and the marks (views/0.3.0).
    replay_events, replay_vehicles = (
        replay_inputs(args.data, args.releases, args.replay_days) if args.replay_days else ({}, {})
    )
    replays: dict[str, bytes] = {}
    record_files: dict[str, bytes] = {}
    marks: dict[str, dict[tuple[str, int], tuple[str, str]]] = {}
    entries: dict[str, Any] = {}
    for d in replay_events:
        view = replay_day(d, replay_vehicles[d], replay_events[d])
        # The replay day's bytes are as before views/0.3.0.
        replays[d] = (json.dumps(view, separators=(",", ":")) + "\n").encode()
        try:
            records, marks[d] = replay_records(
                args.data, d, replay_vehicles[d], replay_events[d], view, replays[d]
            )
        except RecordError as err:
            problems.append(str(err))
            continue
        record_files[d] = compact(records)
        entries[d] = {
            "replay": {"sha256": _sha(replays[d]), "bytes": len(replays[d])},
            "records": {
                "file": f"{d}.records.json",
                "sha256": _sha(record_files[d]),
                "bytes": len(record_files[d]),
            },
            **records["counts"],
        }
    # Only the replay's days that the stop views count get a mark.
    marked = {d: m for d, m in marks.items() if d in window}
    problems += add_marks(stops, marked)
    index["columns"] = [*index["columns"], MARK_COLUMN]
    index["mark"] = {"version": MARK_VERSION, "hex": MARK_HEX, "days": sorted(marked)}
    for p in problems:
        print(f"PROBLEM {p}", file=sys.stderr)
    if problems:
        return 1
    views = args.out / "views"
    (views / "stops").mkdir(parents=True, exist_ok=True)
    (views / "trips").mkdir(parents=True, exist_ok=True)
    (views / "stops" / "index.json").write_text(json.dumps(index) + "\n")
    for sid, rows in stops.items():
        view_path(views / "stops", sid).write_text(
            json.dumps({"stop_id": sid, "rows": rows}) + "\n"
        )
    every_name = {**stop_names(args.data), **names}
    for d, per_trip in trips.items():
        used = sorted({r[1] for rows in per_trip.values() for r in rows})
        named = {sid: every_name[sid] for sid in used if sid in every_name}
        view_path(views / "trips", d, date=True).write_text(json.dumps(
            {"service_date": d, "columns": ["stop_sequence", "stop_id", "is_timepoint",
             "scheduled_arrival", "arrival", "scheduled_departure", "departure", "report_source"],
             "trips": per_trip, "stop_names": named}) + "\n")  # fmt: skip
    (views / "trends").mkdir(parents=True, exist_ok=True)
    (views / "trends" / "hour-weekday.json").write_text(
        json.dumps({"days": window, **trend}, separators=(",", ":")) + "\n"
    )
    (views / "trends" / "hour-date.json").write_text(
        json.dumps({"days": window, **grid}, separators=(",", ":")) + "\n"
    )
    (views / "trends" / "hours").mkdir(parents=True, exist_ok=True)
    for d, listed in hour_lists.items():
        view_path(views / "trends" / "hours", d, date=True).write_text(
            json.dumps(
                {"service_date": d, "columns": HOUR_COLUMNS, "rows": listed}, separators=(",", ":")
            )
            + "\n"
        )
    (views / "routes").mkdir(parents=True, exist_ok=True)
    for route, view in routes.items():
        view_path(views / "routes", route).write_text(
            json.dumps({"days": window, **view}, separators=(",", ":")) + "\n"
        )
    (views / "replay").mkdir(parents=True, exist_ok=True)
    for d, body in replays.items():
        view_path(views / "replay", d, date=True).write_bytes(body)
        view_path(views / "replay", f"{d}.records", date=False).write_bytes(record_files[d])
    (views / "replay" / "index.json").write_bytes(compact({
        "days": sorted(replays),
        "records": {"format": RECORDS_FORMAT, "views_version": VIEWS_VERSION,
                    "mark": {"version": MARK_VERSION, "hex": MARK_HEX}, "days": entries},
    }))  # fmt: skip
    # The check reads what was written, so sizes and digests are the files'.
    problems = check_publication(views)
    for p in problems[:50]:
        print(f"PROBLEM {p}", file=sys.stderr)
    if problems:
        print(f"PROBLEM ... {len(problems)} in all", file=sys.stderr)
        return 1
    size = sum(p.stat().st_size for p in views.rglob("*.json"))
    days = f"{len(trips)} trip days, {len(replays)} replays with {len(marked)} marked days"
    print(f"views: {len(stops)} stops, {len(routes)} routes, {days}, {size / 1e6:.2f} MB")
    explore = write_departures(args.out / "explore", sorted(files), table)
    print(
        f"explore: {len(table)} departures over {explore['service_days']} service days, "
        + ", ".join(f"{f['name']} {f['bytes'] / 1e6:.2f} MB" for f in explore["files"])
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
