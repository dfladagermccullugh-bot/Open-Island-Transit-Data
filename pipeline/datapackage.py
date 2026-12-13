"""The codebook in a form a program can read, and an index of every file.

    python -m pipeline.datapackage --data data-branch     # nightly: both files

Two files go on the ``data`` branch.

``datapackage.json`` describes every table we publish: its columns, their
types and units, and what one row is. It follows the Data Package format
(https://datapackage.org), which R, Python and command-line tools can read.
The names and types of the columns come from the same definitions the
pipeline writes the files with (``RAW_SCHEMA``, ``SPECS``, ``EVENT_SCHEMA``,
``HEADLINE`` and the rest), and the description of each column is taken from
``docs/codebook.md``. So the codebook stays the one place a column is
explained, and ``tests/test_datapackage.py`` fails when the codebook and the
code disagree: a column with no explanation, or an explanation of a column
that no longer exists.

Every table is a resource, as the format expects. A table at a fixed
address on the ``data`` branch has that path. A table with one file per
service day lives in the Releases; its ``path`` lists the address of every
one of its files (from ``files.csv``), and ``release`` and ``urlPattern`` say
how those addresses are formed. A table written once for each schedule
version (timepoints, crosswalk) points at the current version's file, and
``pathPattern`` names the folders of the others. The package's ``version``
is the last archived day (``2026.12.11``); ``stageVersions`` gives the
version of every pipeline stage, from ``pipeline/versions.lock.json``.
Since ``dictionary/0.2.0`` the package lists the published files, so it is
written only on the ``data`` branch.

``files.csv`` has one row for every file in the Releases, built from the
manifests: service day, kind of table, release, name, size, SHA-256 and the
address to download it from. It answers "where is the file for this day?"
without a visit to the Releases pages, and gives a program the hash to check
a download against.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pyarrow as pa

from pipeline import tides
from pipeline.agency_alerts import SPEC as AGENCY_ALERTS
from pipeline.archive.agency_alerts import SCHEMA as AGENCY_ALERTS_RAW
from pipeline.archive.build import FETCH_LOG_COLUMNS, RAW_SCHEMA
from pipeline.common import DATA_FORMAT_VERSION, RELEASE_MANIFESTS, asset_of, load_json, write_csv
from pipeline.config import CONCEPT_DOI, REPO
from pipeline.events.__main__ import DAILY, EVENT_SCHEMA, TRACK_SCHEMA
from pipeline.events.routes import ROUTE_COLUMNS
from pipeline.invariants import SCHEMAS as JSON_SCHEMAS
from pipeline.quality.__main__ import HEADLINE
from pipeline.tables.build import SPECS

# 0.1.11: raw files' urlPattern has no <sha8>. 0.2.0: every table is a standard
# resource listing its files; CC-BY-4.0; the data version is the last archived day.
DICTIONARY_VERSION = "dictionary/0.2.1"  # 0.2.1: id is the concept DOI
CODEBOOK = Path(__file__).resolve().parents[1] / "docs" / "codebook.md"
VERSIONS_LOCK = Path(__file__).resolve().parent / "versions.lock.json"
SITE = "https://islandtransitdata.org/"

FILES_COLUMNS = [
    "service_date", "table", "release_tag", "name", "asset", "bytes", "sha256", "url",
]  # fmt: skip
TIMEPOINT_COLUMNS = [
    "route_short_name", "day_type", "direction", "order", "printed_stop", "passio_route_id",
    "passio_direction_id", "passio_stop_id", "passio_stop_name", "match",
]  # fmt: skip
CROSSWALK_COLUMNS = {
    "stops": [
        "passio_stop_id", "passio_stop_code", "passio_stop_name", "trillium_stop_id",
        "trillium_stop_code", "trillium_stop_name", "method", "distance_m",
        "nearest_trillium_stop_id", "nearest_trillium_stop_name", "nearest_distance_m",
    ],
    "routes": [
        "passio_route_id", "passio_route_short_name", "passio_route_long_name",
        "trillium_route_id", "trillium_route_long_name", "method",
    ],
    "timepoint_stops": [
        "passio_route_id", "passio_stop_id", "trillium_route_id", "trillium_stop_id",
        "passio_stop_times", "trillium_stop_times", "trillium_timepoint_stop_times",
        "trillium_timepoint",
    ],
    "schedule_agreement": [
        "passio_trip_id", "passio_route_id", "passio_stop_id", "stop_sequence", "passio_time",
        "nearest_trillium_minus_passio_s",
    ],
}  # fmt: skip

# Types of the columns of the CSV files. A column not named here is a number.
DATES = {"service_date", "timetable_reference"}
BOOLEANS = {"service_expected", "passio_changed_during_day", "trillium_timepoint", "complete"}
INTEGERS = {
    "scheduled_trips", "impossible_jumps", "unassignable_trip_ids", "vehicles_missing_vs_30d",
    "vehicles_seen", "canceled_trips", "scheduled", "observed", "on_time", "early", "late",
    "order", "bytes", "stop_sequence", "passio_stop_times", "trillium_stop_times",
    "trillium_timepoint_stop_times", "nearest_trillium_minus_passio_s", "fetch_id",
    "latency_ms", "http_status", "entity_count",
    # Since dictionary/0.1.10: counts of quality/daily.csv once typed number.
    "glitch_reports_removed", "unresolved_jumps", "untimed_gap", "untimed_skipped",
    "untimed_not_reached", "untimed_no_reports", "untimed_past_when_first_seen",
    "untimed_not_near",
}  # fmt: skip
STRINGS = {
    "passio_version", "passio_basis", "quality_version", "ontime_version", "route_id",
    "route_name", "table", "release_tag", "name", "asset", "sha256", "url", "route_short_name",
    "day_type", "direction", "printed_stop", "match", "method", "passio_time",
}  # fmt: skip

# Units a column's name does not spell out.
UNITS = {
    "lat": "degrees north",
    "lon": "degrees east",
    "bearing": "degrees clockwise from north",
    "speed": "meters per second",
    "odometer": "meters",
    "arrival_delay": "seconds",
    "departure_delay": "seconds",
    "trip_delay": "seconds",
    "arrival_uncertainty": "seconds",
    "departure_uncertainty": "seconds",
    "bytes": "bytes",
    "occupancy_percentage": "percent",
    "prediction_within_60s_5min": "fraction from 0 to 1",
}
SUFFIX_UNITS = {"s": "seconds", "ms": "milliseconds", "m": "meters", "km": "kilometers"}
FRACTION = re.compile(r"(_share|_rate|coverage|uptime)")


@dataclass(frozen=True)
class Table:
    """One published table."""

    name: str
    title: str
    path: str  # the file's address on the data branch, or the pattern of its name in a Release
    release: str | None  # "raw-YYYY-MM" or "parsed-YYYY-MM"; None for a file on the data branch
    one_row: str
    fields: list[tuple[str, str]]  # (column, type)
    sections: tuple[str, ...]  # where docs/codebook.md explains its columns, most specific first
    primary_key: tuple[str, ...] = ()

    @property
    def format(self) -> str:
        return self.path.rsplit(".", 1)[-1]


def arrow_type(t: pa.DataType) -> str:
    if pa.types.is_boolean(t):
        return "boolean"
    if pa.types.is_integer(t):
        return "integer"
    if pa.types.is_floating(t):
        return "number"
    if pa.types.is_timestamp(t):
        return "datetime"
    if pa.types.is_list(t):
        return "array"
    if pa.types.is_struct(t):
        return "object"
    if pa.types.is_binary(t) or pa.types.is_large_binary(t):
        return "any"  # the exact bytes of a response; Table Schema has no bytes type
    return "string"


def csv_type(column: str) -> str:
    if column in DATES:
        return "date"
    if column in BOOLEANS:
        return "boolean"
    if column in INTEGERS:
        return "integer"
    if column in STRINGS or column.endswith(("_id", "_name", "_code")):
        return "string"
    return "number"


def _arrow(schema: pa.Schema) -> list[tuple[str, str]]:
    return [(f.name, arrow_type(f.type)) for f in schema]


def _csv(columns: Iterable[str]) -> list[tuple[str, str]]:
    return [(c, csv_type(c)) for c in columns]


def tables() -> list[Table]:
    """Every table we publish, in the order the codebook describes them."""
    raw = dict(_arrow(RAW_SCHEMA))
    out = [
        Table("raw", "Raw archive", "raw-YYYY-MM-DD.parquet", "raw-YYYY-MM",
              "one fetch of a feed, with the exact response",
              _arrow(RAW_SCHEMA), ("raw-YYYY-MM-DD.parquet",), ("fetch_id",)),
        Table("fetch-log", "Fetch log", "fetch-log-YYYY-MM-DD.csv", "raw-YYYY-MM",
              "one fetch of a feed, without the response body",
              [(c, raw[c]) for c in FETCH_LOG_COLUMNS], ("raw-YYYY-MM-DD.parquet",),
              ("fetch_id",)),
        Table("standby", "Standby responses", "standby-YYYY-MM-DD.parquet", "raw-YYYY-MM",
              "one good response from the standby collector, in a minute the main collector "
              "missed", _arrow(RAW_SCHEMA), ("raw-YYYY-MM-DD.parquet",), ("fetch_id",)),
        Table("standby-fetch-log", "Standby fetch log", "standby-fetch-log-YYYY-MM-DD.csv",
              "raw-YYYY-MM", "one fetch of a feed by the standby collector",
              [(c, raw[c]) for c in FETCH_LOG_COLUMNS], ("raw-YYYY-MM-DD.parquet",),
              ("fetch_id",)),
        Table("raw-agency-alerts", "Island Transit's rider alerts, raw",
              "raw-agency-alerts-YYYY-MM-DD.parquet", "raw-YYYY-MM",
              "one fetch of Island Transit's own alerts feed, with the exact response",
              _arrow(AGENCY_ALERTS_RAW),
              ("raw-agency-alerts-YYYY-MM-DD.parquet", "raw-YYYY-MM-DD.parquet"),
              ("alert_fetch_id",)),
    ]  # fmt: skip
    once = "kept once for the consecutive fetches that returned it unchanged"
    rows = {
        "vehicles": f"one bus report, {once}",
        "trip-updates": f"one trip update, {once}",
        "trip-update-stops": f"one stop prediction, {once}",
        "alerts": f"one alert, {once}",
    }
    # The codebook explains the trip columns once, under vehicles, and the
    # columns every parsed table ends with once, under "Parsed tables".
    shared = ("trip-updates-YYYY-MM-DD.parquet", "vehicles-YYYY-MM-DD.parquet", "Parsed tables")
    for spec in SPECS:
        own = f"{spec.name}-YYYY-MM-DD.parquet"
        out.append(
            Table(spec.name, f"Parsed {spec.name.replace('-', ' ')}", own, "parsed-YYYY-MM",
                  rows[spec.name], _arrow(spec.schema),
                  (own, *(s for s in shared if s != own)))
        )  # fmt: skip
    out.append(
        Table("agency-alerts", "Island Transit's rider alerts, parsed",
              "agency-alerts-YYYY-MM-DD.parquet", "parsed-YYYY-MM",
              f"one Island Transit alert, {once}", _arrow(AGENCY_ALERTS.schema),
              ("agency-alerts-YYYY-MM-DD.parquet", "alerts-YYYY-MM-DD.parquet", "Parsed tables"))
    )  # fmt: skip
    out += [
        Table("stop-events", "Stop events", "stop-events-YYYY-MM-DD.parquet", "parsed-YYYY-MM",
              "one scheduled stop of one scheduled trip, timed or not",
              _arrow(EVENT_SCHEMA), ("stop-events-YYYY-MM-DD.parquet",),
              ("trip_id", "stop_sequence")),
        Table("trip-tracks", "Trip tracks", "trip-tracks-YYYY-MM-DD.parquet", "parsed-YYYY-MM",
              "one scheduled trip, with how its bus was followed and any parts of the route "
              "it skipped",
              _arrow(TRACK_SCHEMA), ("trip-tracks-YYYY-MM-DD.parquet",), ("trip_id",)),
        Table("quality-daily", "Daily feed-quality figures", "quality/daily.csv", None,
              "one service day", _csv(name for name, _ in HEADLINE), ("quality/daily.csv",),
              ("service_date",)),
        Table("ontime-daily", "Daily on-time figures", "ontime/daily.csv", None,
              "one service day", _csv(DAILY), ("ontime/daily.csv",), ("service_date",)),
        Table("ontime-routes", "Daily on-time figures by route", "ontime/routes.csv", None,
              "one route on one service day", _csv(ROUTE_COLUMNS), ("ontime/routes.csv",),
              ("service_date", "route_id")),
        Table("files", "Index of the files in the Releases", "files.csv", None,
              "one file in a Release", _csv(FILES_COLUMNS), ("files.csv",), ("name",)),
    ]  # fmt: skip
    return out


def versioned_tables() -> list[Table]:
    """Tables written once for each schedule version, in a folder named for
    it. Their addresses change with the version, so they are described but
    not listed as fixed resources."""
    out = [
        Table("timepoints", "Printed timepoints matched to Passio stops",
              "timepoints/<passio version>__timetable-<date>-<hash>/timepoints.csv", None,
              "one printed timetable stop and the Passio stop it was matched to",
              _csv(TIMEPOINT_COLUMNS), ("timepoints/timepoints.csv",))
    ]  # fmt: skip
    one_row = {
        "stops": "one Passio stop",
        "routes": "one Passio route",
        "timepoint_stops": "one Passio route and stop",
        "schedule_agreement": "one Passio stop time at a Trillium timepoint",
    }
    for name, columns in CROSSWALK_COLUMNS.items():
        out.append(
            Table(f"crosswalk-{name.replace('_', '-')}", f"Passio to Trillium crosswalk: {name}",
                  f"crosswalk/<passio version>__<trillium version>/{name}.csv", None,
                  one_row[name], _csv(columns), (f"crosswalk/{name}.csv",))
        )  # fmt: skip
    return out


# --- the codebook's explanations ------------------------------------------------

_HEADING = re.compile(r"^(#{2,3})\s+(.*?)\s*$")
_COLUMN_OF = re.compile(r"^`([\w./-]+)` column$")
_NAME = re.compile(r"`([A-Za-z_][\w.]*)`")


def codebook_columns(text: str) -> dict[str, dict[str, str]]:
    """Section -> column -> explanation, from the tables in the codebook.

    A section is a heading without its backticks (``vehicles-YYYY-MM-DD.parquet``).
    A table whose first header reads ```daily.csv` column`` belongs to that file
    in the folder its heading names (``quality/daily.csv``). One row can explain
    several columns at once: every name in its first cell gets the same text."""
    out: dict[str, dict[str, str]] = {}
    heading, section, in_table = "", "", False
    for line in text.splitlines():
        m = _HEADING.match(line)
        if m:
            heading, section, in_table = m.group(2).replace("`", ""), "", False
            continue
        if not line.startswith("|"):
            in_table = False
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if not in_table:  # the header row
            in_table = True
            named = _COLUMN_OF.match(cells[0])
            folder = heading.split("/")[0] + "/" if "/" in heading else ""
            section = folder + named.group(1) if named else heading
            continue
        if set(cells[0]) <= {"-", ":", " "}:
            continue
        for name in _NAME.findall(cells[0]):
            out.setdefault(section, {})[name] = cells[-1]
    return out


_AS_IN = re.compile(r"^As in `([\w-]+)`$")


def describe(table: Table, book: dict[str, dict[str, str]]) -> dict[str, str | None]:
    """Each column's explanation, from the first of the table's sections that
    has one; None where the codebook has none. Where the codebook says only
    "As in `vehicles`", the explanation is fetched from that table."""
    out: dict[str, str | None] = {}
    for name, _ in table.fields:
        text = next((book[s][name] for s in table.sections if name in book.get(s, {})), None)
        while text and (ref := _AS_IN.match(text)):
            text = book.get(f"{ref.group(1)}-YYYY-MM-DD.parquet", {}).get(name)
        out[name] = text
    return out


def _files_section() -> dict[str, str]:
    return {
        "service_date": "The service day the file belongs to",
        "table": "The kind of table, as named in this dictionary (`vehicles`, `stop-events`, "
        "`raw`, `fetch-log`, `static-passio`, `static-trillium` and so on)",
        "release_tag": "The Release the file is in",
        "name": "The file's plain name, the one every program here uses on disk",
        "asset": "Its name in the Release: since November 28, 2026 the plain name with the "
        "first 8 characters of its SHA-256 added, so a rebuilt file never replaces one "
        "that is still published; for older files, the plain name",
        "bytes": "Its size",
        "sha256": "SHA-256 of the file, to check a download against",
        "url": "Where to download it",
    }


def unit(column: str, kind: str) -> str | None:
    if column in UNITS:
        return UNITS[column]
    if kind not in ("number", "integer"):
        return None
    if FRACTION.search(column):
        return "fraction from 0 to 1"
    suffix = re.search(r"_(ms|km|s|m)(?:_|$)", column)
    return SUFFIX_UNITS[suffix.group(1)] if suffix else None


def schema(table: Table, book: dict[str, dict[str, str]]) -> dict[str, Any]:
    explained = describe(table, book)
    fields = []
    for name, kind in table.fields:
        field: dict[str, Any] = {"name": name, "type": kind}
        if explained[name]:
            field["description"] = explained[name]
        if (u := unit(name, kind)) is not None:
            field["unit"] = u
        if kind == "datetime":
            field["timezone"] = "UTC"
        fields.append(field)
    out: dict[str, Any] = {"fields": fields, "missingValues": [""]}
    if table.primary_key:
        out["primaryKey"] = list(table.primary_key)
    return out


MEDIA = {"csv": "text/csv", "parquet": "application/vnd.apache.parquet"}
TIDES_TABLES = tides.TABLES
LICENSE = {
    "name": "CC-BY-4.0",
    "title": "Creative Commons Attribution 4.0 International",
    "path": "https://creativecommons.org/licenses/by/4.0/",
}
RAW_NOTE = (
    "The raw responses are republished as received from the feeds; no rights are claimed in "
    "them (LICENSE-DATA.md)."
)


TIDES_ROWS = {
    "stop_visits": "one scheduled stop of one scheduled trip in the month, timed or not",
    "trips_performed": "one scheduled trip in the month that a bus was followed on",
    "vehicle_locations": "one bus report in the month",
}


def tides_entry(
    table: str, repo: str, by_table: dict[str, list[str]], listed: bool
) -> dict[str, Any] | None:
    """A TIDES table of the closed months (``pipeline/tides.py``), with the
    TIDES schema itself. With ``listed`` (a data branch was given), None
    until a month's file exists, as for the daily tables."""
    name = f"tides-{table.replace('_', '-')}"
    paths = by_table.get(name)
    if listed and not paths:
        return None
    out: dict[str, Any] = {
        "name": name,
        "title": f"TIDES {table.replace('_', ' ')}",
        "description": f"One row is {TIDES_ROWS[table]}. {tides.NOTE} "
        f"TIDES {tides.TIDES_TAG}, one file per closed month.",
    }
    if paths:
        out["path"] = paths
    out |= {
        "release": "parsed-YYYY-MM",
        "urlPattern": f"https://github.com/{repo}/releases/download/parsed-YYYY-MM/"
        f"{name}-YYYY-MM-DD.csv-<sha8>.gz",
        "format": "csv",
        "compression": "gz",
        "mediatype": "text/csv",
        "encoding": "utf-8",
        "dialect": {"delimiter": ",", "header": True},
        "schema": tides.schema(table),
    }
    return out


def stage_versions(lock: Path = VERSIONS_LOCK) -> dict[str, str]:
    stages = json.loads(lock.read_text(encoding="utf-8"))["stages"]
    return {name: entry["version"] for name, entry in stages.items()}


def current_folder(data: Path) -> str | None:
    """The timepoints folder of the latest day's schedule (``ontime/recent.json``)."""
    recent = load_json(data / "ontime" / "recent.json") or {}
    key = recent.get("timepoints")
    return key if isinstance(key, str) and key.startswith("passio-") else None


def _versioned_path(table: Table, data: Path) -> str | None:
    key = current_folder(data)
    if key is None:
        return None
    if table.name == "timepoints":
        path = f"timepoints/{key}/timepoints.csv"
    else:  # crosswalk: the folder for the same Passio version
        passio = key.split("__")[0]
        folders = sorted((data / "crosswalk").glob(f"{passio}__*"))
        if not folders:
            return None
        path = f"crosswalk/{folders[-1].name}/{table.path.rsplit('/', 1)[-1]}"
    return path if (data / path).is_file() else None


def build(
    repo: str = REPO,
    codebook: Path = CODEBOOK,
    data: Path | None = None,
    rows: list[list[Any]] | None = None,
) -> dict[str, Any]:
    """The whole package. With ``data`` (a data branch checkout) each table
    lists its files; a table with none yet is left out, since a resource
    must have a path. Without it, the tables are described but carry no
    path (for the tests of the columns). ``rows`` replaces the index built
    from the manifests (the site fixture keeps only its own files.csv)."""
    book = codebook_columns(codebook.read_text(encoding="utf-8"))
    book["files.csv"] = _files_section()
    if rows is None:
        rows = files_index(data, repo) if data is not None else []
    by_table: dict[str, list[str]] = {}
    for r in rows:
        by_table.setdefault(r[1], []).append(r[7])

    def entry(t: Table, versioned: bool = False) -> dict[str, Any] | None:
        out: dict[str, Any] = {"name": t.name, "title": t.title,
                               "description": f"One row is {t.one_row}."}  # fmt: skip
        if t.release:
            if data is not None:
                if not by_table.get(t.name):
                    return None
                out["path"] = by_table[t.name]
            out["release"] = t.release
            # Parsed files uploaded since November 28, 2026 carry the first 8
            # characters of their SHA-256 before the extension. Files in the
            # raw releases keep their plain names (the archive uploads them
            # with content_names=False; the collector's prune confirms them by
            # that address). files.csv gives every file's exact address.
            stem, ext = t.path.rsplit(".", 1)
            name = t.path if t.release.startswith("raw-") else f"{stem}-<sha8>.{ext}"
            out["urlPattern"] = f"https://github.com/{repo}/releases/download/{t.release}/{name}"
        elif versioned:
            if data is not None:
                path = _versioned_path(t, data)
                if path is None:
                    return None
                out["path"] = path
            out["pathPattern"] = t.path
        else:
            out["path"] = t.path
        out |= {"format": t.format, "mediatype": MEDIA[t.format], "schema": schema(t, book)}
        if t.format == "csv":
            out["encoding"] = "utf-8"
            out["dialect"] = {"delimiter": ",", "header": True}
        return out

    resources = [entry(t) for t in tables()]
    resources += [entry(t, versioned=True) for t in versioned_tables()]
    resources += [tides_entry(t, repo, by_table, data is not None) for t in TIDES_TABLES]
    package: dict[str, Any] = {
        "profile": "data-package",
        "id": f"https://doi.org/{CONCEPT_DOI}",
        "name": "open-island-transit-data",
        "title": "Open Island Transit Data",
        "description": (
            "Island Transit's (Whidbey and Camano Islands, Washington) GTFS-Realtime feeds, "
            "saved every 20 seconds since November 19, 2026, with daily measures of the feed's "
            "quality and on-time figures inferred from vehicle positions. " + RAW_NOTE
        ),
        "homepage": SITE,
        "repository": f"https://github.com/{repo}",
    }
    if rows:
        package["version"] = max(r[0] for r in rows).replace("-", ".")
    package |= {
        "dictionaryVersion": DICTIONARY_VERSION,
        "dataFormat": DATA_FORMAT_VERSION,
        "stageVersions": stage_versions(),
        "licenses": [LICENSE],
        "documentation": {
            "codebook": f"{SITE}codebook.html",
            "methods": f"{SITE}methods.html",
            "terms": f"https://github.com/{repo}/blob/main/LICENSE-DATA.md",
            "changelog": f"https://github.com/{repo}/blob/main/CHANGELOG.md",
        },
        "conventions": {
            "timestamps": "UTC",
            "serviceDay": "a calendar date in America/Los_Angeles",
            "pacificFields": "hours of the day (by_hour, start_hour), day_type and passio_time",
            "shares": "fractions from 0 to 1",
            "missing": "an empty cell in CSV files, null in Parquet and JSON files",
        },
        "resources": [r for r in resources if r is not None],
        # The summary files the site reads, with the JSON Schema each one
        # must match (I14 of the publishing gate). JSON documents, not
        # tables, so they are not resources.
        "jsonFiles": [
            {
                "path": path,
                "schema": f"https://raw.githubusercontent.com/{repo}/main/schemas/{name}",
            }
            for path, name in JSON_SCHEMAS.items()
            if data is None or (data / path).is_file()
        ],
    }
    return package


def dumps(package: dict[str, Any]) -> str:
    return json.dumps(package, indent=1, ensure_ascii=False) + "\n"


# --- the index of files -----------------------------------------------------------

_DATED = re.compile(r"-\d{4}-\d{2}-\d{2}")


def table_of(name: str) -> str:
    """The kind of table a Release file holds, from its name:
    ``vehicles-2026-11-20.parquet`` is ``vehicles``, and
    ``static-2026-11-20-passio-3.zip`` is ``static-passio``."""
    stem = _DATED.sub("", name.split(".", 1)[0])  # tides-...-YYYY-MM-DD.csv.gz too
    return re.sub(r"-\d+$", "", stem)


def files_index(data: Path, repo: str = REPO) -> list[list[Any]]:
    """One row for every file the manifests record in a Release, by day,
    release and name. A file listed by two manifests appears once."""
    seen: dict[tuple[str, str], list[Any]] = {}
    for manifest in RELEASE_MANIFESTS:
        days = (load_json(data / "manifest" / f"{manifest}.json") or {}).get("days", {})
        for day, entry in days.items():
            tag = entry.get("release_tag")
            if not tag:
                continue
            for f in entry.get("files", []):
                asset = asset_of(f)
                url = f"https://github.com/{repo}/releases/download/{tag}/{asset}"
                seen[(tag, f["name"])] = [
                    day, table_of(f["name"]), tag, f["name"], asset, f.get("bytes"), f["sha256"],
                    url,
                ]  # fmt: skip
    return sorted(seen.values(), key=lambda r: (r[0], r[2], r[3]))


def write(data: Path, repo: str = REPO) -> int:
    """Write both files at the top of the data branch; return the files indexed."""
    rows = files_index(data, repo)
    write_csv(data / "files.csv", FILES_COLUMNS, rows)
    (data / "datapackage.json").write_text(dumps(build(repo, data=data)), encoding="utf-8")
    return len(rows)


def main() -> int:
    ap = argparse.ArgumentParser(description="Write the data dictionary and the file index.")
    ap.add_argument(
        "--data", type=Path, required=True, help="data branch checkout: write both files there"
    )
    ap.add_argument("--repo", default=REPO)
    args = ap.parse_args()
    print(f"files.csv: {write(args.data, args.repo)} files; datapackage.json written")
    return 0


if __name__ == "__main__":
    sys.exit(main())
