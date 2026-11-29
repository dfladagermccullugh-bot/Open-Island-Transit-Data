"""Stops served only on request, from Island Transit's printed timetables.
Since ``events/0.9.0``; ``docs/methods.md``, section 3.

Island Transit's service guides mark some timepoint times with ``*``:
"Service on request. Call 360-678-7771 to request pickup" (routes 1C, 2C
and 412) and "Troxell Rd. @ Monkey Hill Rd, Service on request" (routes 411W
and 4). Those marks are copied with each printed time into
``reference/timetable-times-<date>.csv`` (column ``note``); the guides
themselves are in ``reference/service-guide-*-<date>.ocr.md``. In the
guides of September 27, 2026 the mark means "on request" wherever it stands
in that column (route 1's ferry note sits on a column heading, not on a
time).

``on_request_times`` turns the marked times into (Passio route id, Passio
stop id, seconds after the start of the service day) for one day, using the
day's matched timepoints (``timepoints.csv`` of the timepoints stage) to
find the Passio ids of each printed stop. A scheduled departure is on
request when its scheduled time lies within ``TOLERANCE_S`` of a marked
time at that route and stop (the Passio and printed times agree to the
minute for 96.8% of printed times, within a minute for 99.2%).
"""

from __future__ import annotations

import csv
from datetime import date
from pathlib import Path

from pipeline.common import Row
from pipeline.gtfs.timepoints import day_type_applies

MARK = "*"
TOLERANCE_S = 120
REFERENCE = Path(__file__).resolve().parents[2] / "reference"

OnRequest = set[tuple[str, str, int]]


def timetable_date(timepoints_key: str | None) -> str | None:
    """``2026-09-27`` from a timepoints folder name such as
    ``passio-9b1efa882037__timetable-2026-09-27-d7e09c5d``."""
    if not timepoints_key or "__timetable-" not in timepoints_key:
        return None
    return timepoints_key.split("__timetable-", 1)[1][:10]


def _seconds(hhmm: str) -> int:
    h, m = hhmm.strip().split(":")[:2]
    return int(h) * 3600 + int(m) * 60


def on_request_times(matched: list[Row], times: list[Row], day: date) -> OnRequest:
    """``matched``: rows of the day's ``timepoints.csv``; ``times``: rows of
    ``timetable-times-<date>.csv``."""
    # By route and printed stop only: the timepoints file lists a weekend
    # timetable only where it prints other stops than the weekday one.
    ids: dict[tuple[str, str], set[tuple[str, str]]] = {}
    for r in matched:
        if not r.get("passio_route_id") or not r.get("passio_stop_id"):
            continue
        key = (r["route_short_name"], r["printed_stop"])
        ids.setdefault(key, set()).add((r["passio_route_id"], r["passio_stop_id"]))
    out: OnRequest = set()
    for t in times:
        if t.get("note", "").strip() != MARK or not day_type_applies(t["day_type"], day):
            continue
        for route_id, stop_id in ids.get((t["route_short_name"], t["printed_stop"]), ()):
            out.add((route_id, stop_id, _seconds(t["time"])))
    return out


def load(matched: list[Row], timepoints_key: str | None, day: date,
         reference: Path = REFERENCE) -> OnRequest:  # fmt: skip
    """The day's on-request times; empty when the timetable has no times file."""
    when = timetable_date(timepoints_key)
    path = reference / f"timetable-times-{when}.csv"
    if when is None or not path.exists():
        return set()
    with path.open(encoding="utf-8", newline="") as fh:
        return on_request_times(matched, list(csv.DictReader(fh)), day)


def is_on_request(on_request: OnRequest, route_id: str, stop_id: str, seconds: int | None) -> bool:
    if seconds is None or not on_request:
        return False
    return any(
        r == route_id and s == stop_id and abs(t - seconds) <= TOLERANCE_S for r, s, t in on_request
    )
