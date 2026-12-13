"""TIDES tables for each closed month, written by the monthly stage.

TIDES (Transit ITS Data Exchange Specification, https://tides-transit.org)
is a standard format for what transit vehicles did. For each closed month
this module writes three of its tables, as gzipped CSV files:

- ``stop_visits``: one row per scheduled stop of each scheduled trip, from
  the stop events (``stop-events-YYYY-MM-DD.parquet``).
- ``trips_performed``: one row per scheduled trip that a bus was followed
  on, from the trip tracks (``trip-tracks-YYYY-MM-DD.parquet``).
- ``vehicle_locations``: one row per bus report, from the parsed vehicles
  (``vehicles-YYYY-MM-DD.parquet``).

Every arrival and departure time in them is **inferred from the bus
positions** in Island Transit's public GTFS-Realtime feed by this project's
pipeline (Methods, section 3). None is Island Transit's own AVL record. The
files carry every column of the TIDES schemas (``reference/tides/v1.0/``),
in their order, empty where the feed has nothing to say.

How ``stop_visits.schedule_relationship`` is set:

- ``Skipped``: the stop is excluded from the on-time counts, because the
  feed marked the trip as canceled, or because it is an on-request stop
  that the bus did not come near (status ``on_request``).
- ``Scheduled``: the departure was timed (the arrival, at a trip's last
  stop).
- ``Missing``: the departure was untimed. The stop event's status says why.

Stops scheduled before collection began (November 19, 2026, 21:24:40 UTC)
and days without service (holidays, when no bus ran) have no rows, as in
the on-time counts. So the timepoint rows that are not ``Skipped`` are the
month's scheduled timepoint departures, and those of them with a time are
the timed ones: the same counts as ``ontime/days/<date>.json``
(``tests/test_golden.py``).

The files go to the month's ``parsed-YYYY-MM`` Release under
content-addressed names and are listed in ``manifest/tides.json``, keyed by
the month's last day. A month's files are rewritten only when their inputs
change (``inputs_digest``).
"""

from __future__ import annotations

import csv
import gzip
import hashlib
import io
import json
from collections.abc import Iterable, Iterator
from datetime import datetime
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

from pipeline import release
from pipeline.common import empty_manifest, load_json, save_manifest, sha256_file
from pipeline.config import COLLECTION_START
from pipeline.events.ontime import untimed_reason

TIDES_TAG = "v1.0"
SCHEMA_DIR = Path(__file__).resolve().parents[1] / "reference" / "tides" / TIDES_TAG
TABLES = ("stop_visits", "trips_performed", "vehicle_locations")
MANIFEST = "tides"
# Where each table's rows come from: (manifest, file name prefix).
SOURCES = {
    "stop_visits": ("events", "stop-events"),
    "trips_performed": ("events", "trip-tracks"),
    "vehicle_locations": ("parsed", "vehicles"),
}
NOTE = (
    "Arrival and departure times are inferred from the bus positions in Island Transit's "
    "public GTFS-Realtime feed by Open Island Transit Data (https://islandtransitdata.org/"
    "methods.html). They are not Island Transit's AVL records."
)


def schema(table: str) -> dict[str, Any]:
    return json.loads((SCHEMA_DIR / f"{table}.schema.json").read_text(encoding="utf-8"))


def columns(table: str) -> list[str]:
    return [f["name"] for f in schema(table)["fields"]]


def file_name(table: str, month_end: str) -> str:
    return f"tides-{table.replace('_', '-')}-{month_end}.csv.gz"


def _iso(ts: datetime | None) -> str:
    """UTC, ISO 8601 with a Z, fractional seconds kept as measured."""
    if ts is None:
        return ""
    text = ts.isoformat()
    return text.removesuffix("+00:00") + "Z"


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, datetime):
        return _iso(value)
    if isinstance(value, float):
        return repr(round(value, 6))
    return str(value)


# --- the rows ------------------------------------------------------------------------


def _measured(e: dict[str, Any]) -> datetime | None:
    return e["arrival_time"] if e["is_last_stop"] else e["departure_time"]


def _scheduled(e: dict[str, Any]) -> datetime | None:
    return e["scheduled_arrival"] if e["is_last_stop"] else e["scheduled_departure"]


def collected(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Stop events scheduled after collection began (the on-time counts' rule)."""
    return [e for e in events if (s := _scheduled(e)) is not None and s >= COLLECTION_START]


def collected_trips(tracks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Trips that had not ended when collection began."""
    return [
        t for t in tracks if t["scheduled_end"] is None or t["scheduled_end"] >= COLLECTION_START
    ]


def has_service(data: Path, day: str) -> bool:
    """False on a day without service (a holiday): no bus ran, though the
    schedule file lists trips, so the day has no TIDES rows."""
    d = load_json(data / "ontime" / "days" / f"{day}.json") or {}
    return bool(d.get("service_expected", True))


def relationship(e: dict[str, Any], canceled: set[str] | frozenset[str]) -> str:
    if e["trip_id"] in canceled or untimed_reason(e) == "on_request":
        return "Skipped"
    return "Scheduled" if _measured(e) is not None else "Missing"


def stop_visits(
    day: str, events: list[dict[str, Any]], canceled: set[str] | frozenset[str]
) -> Iterator[dict[str, Any]]:
    by_trip: dict[str, list[dict[str, Any]]] = {}
    for e in events:
        by_trip.setdefault(e["trip_id"], []).append(e)
    for trip in sorted(by_trip):
        stops = sorted(by_trip[trip], key=lambda e: e["stop_sequence"])
        for rank, e in enumerate(stops, start=1):
            yield {
                "service_date": day,
                "trip_id_performed": trip,
                "trip_stop_sequence": rank,
                "scheduled_stop_sequence": e["stop_sequence"],
                "vehicle_id": e["vehicle_key"],
                "stop_id": e["stop_id"],
                "timepoint": e["is_timepoint"],
                "schedule_arrival_time": e["scheduled_arrival"],
                "schedule_departure_time": e["scheduled_departure"],
                "actual_arrival_time": e["arrival_time"],
                "actual_departure_time": e["departure_time"],
                "schedule_relationship": relationship(e, canceled),
            }


def trips_performed(
    day: str,
    tracks: list[dict[str, Any]],
    events: list[dict[str, Any]],
    canceled: set[str] | frozenset[str],
) -> Iterator[dict[str, Any]]:
    """Trips a bus was followed on (TIDES requires the vehicle)."""
    first: dict[str, dict[str, Any]] = {}
    last: dict[str, dict[str, Any]] = {}
    for e in events:
        if e["is_first_stop"]:
            first[e["trip_id"]] = e
        if e["is_last_stop"]:
            last[e["trip_id"]] = e
    for t in sorted(tracks, key=lambda t: t["trip_id"]):
        if not t["vehicle_key"]:
            continue
        trip = t["trip_id"]
        start, end = first.get(trip), last.get(trip)
        yield {
            "service_date": day,
            "trip_id_performed": trip,
            "vehicle_id": t["vehicle_key"],
            "trip_id_scheduled": trip,
            "route_id": t["route_id"],
            "route_type": "Bus",
            "ntd_mode": "Bus",
            "shape_id": t["shape_id"],
            "trip_start_stop_id": start["stop_id"] if start else None,
            "trip_end_stop_id": end["stop_id"] if end else None,
            "schedule_trip_start": t["scheduled_start"],
            "schedule_trip_end": t["scheduled_end"],
            "actual_trip_start": start["departure_time"] if start else None,
            "actual_trip_end": end["arrival_time"] if end else None,
            "trip_type": "In service",
            "schedule_relationship": "Canceled" if trip in canceled else "Scheduled",
        }


def vehicle_locations(day: str, reports: list[dict[str, Any]]) -> Iterator[dict[str, Any]]:
    """One row per distinct report (a bus and its own timestamp)."""
    seen: set[str] = set()
    for r in sorted(reports, key=lambda r: (r["vehicle_key"] or "", r["vehicle_ts"])):
        if not r["vehicle_key"] or r["vehicle_ts"] is None:
            continue
        ping = f"{r['vehicle_key']}@{_iso(r['vehicle_ts'])}"
        if ping in seen:
            continue
        seen.add(ping)
        yield {
            "location_ping_id": ping,
            "service_date": day,
            "event_timestamp": r["vehicle_ts"],
            "trip_id_scheduled": r["trip_id"],
            "scheduled_stop_sequence": r["current_stop_sequence"],
            "vehicle_id": r["vehicle_key"],
            "stop_id": r["stop_id"],
            "latitude": r["lat"],
            "longitude": r["lon"],
            "heading": r["bearing"],
            "speed": r["speed"],
            "odometer": r["odometer"],
        }


# --- writing and checking ------------------------------------------------------------


def write(path: Path, table: str, rows: Iterable[dict[str, Any]]) -> int:
    """A gzipped CSV with every TIDES column, the same bytes for the same rows."""
    names = columns(table)
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(names)
    n = 0
    for row in rows:
        w.writerow([_cell(row.get(c)) for c in names])
        n += 1
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0) as gz:
        gz.write(buf.getvalue().encode("utf-8"))
    return n


def problems(path: Path, table: str) -> list[str]:
    """Required cells, enums and the primary key, without Frictionless (which
    the tests run on the same files)."""
    spec = schema(table)
    fields = {f["name"]: f for f in spec["fields"]}
    key = spec.get("primaryKey")
    key = [key] if isinstance(key, str) else key or []
    out: list[str] = []
    seen: set[tuple[str, ...]] = set()
    with gzip.open(path, "rt", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames != list(fields):
            return [f"{path.name}: columns are not the TIDES {table} columns"]
        for i, row in enumerate(reader, start=2):
            for name, f in fields.items():
                c = f.get("constraints", {})
                if c.get("required") and row[name] == "":
                    out.append(f"{path.name} row {i}: {name} is empty")
                if "enum" in c and row[name] != "" and _typed(row[name], f) not in c["enum"]:
                    out.append(f"{path.name} row {i}: {name} {row[name]!r} is not allowed")
            k = tuple(row[c] for c in key)
            if k in seen:
                out.append(f"{path.name} row {i}: primary key {k} repeats")
            seen.add(k)
            if len(out) > 20:
                return out
    return out


def _typed(value: str, field: dict[str, Any]) -> Any:
    return int(value) if field["type"] == "integer" else value


# --- one month -------------------------------------------------------------------------


def _days(data: Path, month: str) -> list[tuple[str, dict[str, Any], dict[str, Any]]]:
    events = (load_json(data / "manifest" / "events.json") or {}).get("days", {})
    parsed = (load_json(data / "manifest" / "parsed.json") or {}).get("days", {})
    return [
        (day, events[day], parsed.get(day, {}))
        for day in sorted(events)
        if day.startswith(month) and events[day].get("release_tag")
    ]


def _file_of(entry: dict[str, Any], prefix: str, day: str) -> dict[str, Any] | None:
    name = f"{prefix}-{day}.parquet"
    return next((f for f in entry.get("files", []) if f["name"] == name), None)


def _canceled(data: Path, day: str) -> frozenset[str]:
    d = load_json(data / "ontime" / "days" / f"{day}.json") or {}
    return frozenset((d.get("canceled") or {}).get("trip_ids", []))


def inputs_digest(data: Path, month: str, version: str) -> str:
    h = hashlib.sha256(f"{version}|{TIDES_TAG}".encode())
    for day, ev, pa_ in _days(data, month):
        for kind, (manifest, prefix) in SOURCES.items():
            f = _file_of(ev if manifest == "events" else pa_, prefix, day)
            h.update(f"{day}:{kind}:{f['sha256'] if f else '-'}".encode())
        h.update(",".join(sorted(_canceled(data, day))).encode())
        h.update(str(has_service(data, day)).encode())
    for table in TABLES:
        h.update(sha256_file(SCHEMA_DIR / f"{table}.schema.json").encode())
    return h.hexdigest()


def _read(path: Path) -> list[dict[str, Any]]:
    return list(pq.read_table(path).to_pylist())


def build_month(
    data: Path, month: str, month_end: str, repo: str, work: Path
) -> list[dict[str, Any]]:
    """Write the month's three files into ``work``; return their manifest entries."""
    inputs = work / "inputs"
    rows: dict[str, list[dict[str, Any]]] = {t: [] for t in TABLES}
    for day, ev, pa_ in _days(data, month):
        if not has_service(data, day):
            continue
        got: dict[str, list[dict[str, Any]]] = {}
        for kind, (manifest, prefix) in SOURCES.items():
            entry = ev if manifest == "events" else pa_
            f = _file_of(entry, prefix, day)
            if f is None:
                got[kind] = []
                continue
            path = release.fetch(entry["release_tag"], repo, f["name"], inputs, f["sha256"])
            got[kind] = _read(path)
        canceled = _canceled(data, day)
        events = collected(got["stop_visits"])
        tracks = collected_trips(got["trips_performed"])
        rows["stop_visits"] += stop_visits(day, events, canceled)
        rows["trips_performed"] += trips_performed(day, tracks, events, canceled)
        rows["vehicle_locations"] += vehicle_locations(day, got["vehicle_locations"])
    out = []
    for table in TABLES:
        name = file_name(table, month_end)
        path = work / name
        n = write(path, table, rows[table])
        found = problems(path, table)
        if found:
            raise RuntimeError("; ".join(found[:5]))
        out.append({"name": name, "bytes": path.stat().st_size, "sha256": sha256_file(path),
                    "rows": n})  # fmt: skip
    return out


def update(
    data: Path, month: str, month_end: str, version: str, repo: str, work: Path, publish: bool
) -> bool:
    """Write and upload the month's files if their inputs changed. True if so."""
    path = data / "manifest" / f"{MANIFEST}.json"
    manifest = load_json(path) or empty_manifest()
    old = manifest["days"].get(month_end)
    digest = inputs_digest(data, month, version)
    if old and old.get("inputs_digest") == digest:
        return False
    if not _days(data, month):
        return False
    files = build_month(data, month, month_end, repo, work)
    tag = f"parsed-{month}"
    if publish:
        release.upload(tag, repo, work, files)
    manifest["days"][month_end] = {
        "month": month,
        "release_tag": tag,
        "tides": TIDES_TAG,
        "made_by": version,
        "inputs_digest": digest,
        "note": NOTE,
        "files": files,
    }
    manifest["repo"] = repo
    save_manifest(path, manifest)
    return True
