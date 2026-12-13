"""Helpers shared by every stage: file hashes, manifest entries, JSON files,
and the order in which a stage takes its days."""

from __future__ import annotations

import csv
import hashlib
import json
import os
import time
from collections.abc import Callable, Container, Iterable, Mapping
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, overload

from pipeline.config import REPO
from pipeline.records import FileEntry, Manifest

# One row of a table read from a file or about to be written to one.
Row = dict[str, Any]


def utcnow() -> datetime:
    """The current time in UTC.

    Every stage stamps what it writes (``computed_at``, ``built_at``,
    ``archived_at``) through this one function. Setting ``OITD_NOW`` to an ISO
    time fixes the clock, so two runs over the same inputs write the same
    bytes and a change in the code can be measured with ``diff``."""
    fixed = os.environ.get("OITD_NOW")
    return datetime.fromisoformat(fixed).astimezone(UTC) if fixed else datetime.now(UTC)


def stamp() -> str:
    """``utcnow`` as the text the manifests and day files carry."""
    return utcnow().isoformat(timespec="seconds")


def code_sha() -> str | None:
    """The commit a GitHub run was started from; nothing on a local run."""
    return os.environ.get("GITHUB_SHA")


@overload
def epoch_s(t: datetime) -> float: ...
@overload
def epoch_s(t: datetime | None) -> float | None: ...
def epoch_s(t: datetime | None) -> float | None:
    """A time as seconds since 1970 (``datetime.timestamp``), None for None."""
    return t.timestamp() if t is not None else None


def from_epoch(value: int | None) -> datetime | None:
    """Seconds since 1970, as sent in the feeds, as a UTC time; None for None."""
    return datetime.fromtimestamp(value, UTC) if value is not None else None


def _date(day: date | str) -> date:
    return day if isinstance(day, date) else date.fromisoformat(day)


def schedule_day(day: date | str) -> str:
    """``weekday``, ``saturday`` or ``sunday``: the kind of schedule a
    Pacific service date runs on."""
    return {5: "saturday", 6: "sunday"}.get(_date(day).weekday(), "weekday")


def weekday_or_weekend(day: date | str) -> str:
    """``weekday`` or ``weekend``, by the Pacific service date: the strata of
    the ranges in the period files."""
    return "weekend" if _date(day).weekday() >= 5 else "weekday"


def sha256_file(path: Path) -> str:
    """SHA-256 of a file, read in pieces so a large file is not held in memory."""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def file_entry(path: Path) -> FileEntry:
    """The manifest record of one published file."""
    return {"name": path.name, "bytes": path.stat().st_size, "sha256": sha256_file(path)}


def asset_name(name: str, sha256: str) -> str:
    """The content-addressed name of a Release file: its plain name with the
    first 8 characters of its SHA-256 before the extension."""
    stem, dot, ext = name.rpartition(".")
    return f"{stem}-{sha256[:8]}.{ext}" if dot else f"{name}-{sha256[:8]}"


def asset_of(f: Mapping[str, Any]) -> str:
    """The name a manifest's file has in its Release: ``asset`` for files
    uploaded since November 28, 2026, the plain name for older ones."""
    return str(f.get("asset") or f["name"])


def local_release_file(releases: Path, tag: str, name: str, sha256: str) -> Path:
    """A Release file in a local folder laid out as ``<tag>/<file>``, under
    its content-addressed name or its plain name, whichever is there."""
    folder = releases / tag
    named = folder / asset_name(name, sha256)
    return named if named.exists() else folder / name


def sha_of(entry: Mapping[str, Any], name: str) -> str:
    """The recorded SHA-256 of file ``name`` in a manifest entry."""
    return next(f["sha256"] for f in entry["files"] if f["name"] == name)


def load_json(path: Path, default: Any = None) -> Any:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


# The manifests that record files in the Releases, by file name under
# ``manifest/``. ``agency-alerts`` (December 4, 2026): Island Transit's rider
# alerts, parsed (``pipeline.agency_alerts``).
RELEASE_MANIFESTS = ("raw", "parsed", "events", "agency-alerts", "tides")


def empty_manifest() -> Manifest:
    """A manifest before its first day."""
    return {"version": 1, "repo": REPO, "days": {}}


def save_manifest(path: Path, manifest: Manifest | dict[str, Any]) -> None:
    """Write a manifest with its days in date order."""
    path.parent.mkdir(parents=True, exist_ok=True)
    manifest["days"] = dict(sorted(manifest["days"].items()))
    path.write_text(json.dumps(manifest, indent=1, default=str) + "\n")


# How values are written in the CSV files on the data branch. format/0.2.0
# (November 22, 2026): true and false in lowercase, and no number in
# scientific notation. The first files had Python's True, False and 6.3e-05.
DATA_FORMAT_VERSION = "format/0.2.0"


def csv_cell(value: Any) -> Any:
    """``value`` as it is written in a published CSV file.

    A missing value is an empty cell. True and false are lowercase, and a
    very small or very large number is written out in full (0.000063, not
    6.3e-05), because that is what spreadsheets, R, DuckDB and JavaScript
    read without being told how. Everything else is left as it is."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        text = repr(value)
        if "e" in text or "E" in text:
            return format(Decimal(text), "f")
    return value


def write_csv(path: Path, header: list[str], rows: Iterable[Iterable[Any]]) -> None:
    """Write a published CSV file: a header, then every value as ``csv_cell``
    writes it."""
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(header)
        for row in rows:
            writer.writerow([csv_cell(v) for v in row])


class DayFiles:
    """The day files of one folder (``<folder>/<date>.json``), each read and
    parsed at most once in a run.

    A stage decides which days to rebuild, writes those days, then builds its
    daily table and its pooled figures; every one of those steps reads the
    day files. Passing one ``DayFiles`` along lets them share a single read,
    so the work stays level as the archive grows by a file a day. What a
    stage writes through ``write`` is kept as it would be read back, so a
    later step sees exactly the published text. Callers must not change the
    dictionaries they are given."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self._parsed: dict[str, dict[str, Any]] = {}

    def days(self) -> list[str]:
        """Dates that have a file, oldest first."""
        return sorted(p.stem for p in self.folder.glob("*.json"))

    def read(self, day: str) -> dict[str, Any] | None:
        """The day's file, or None if there is none."""
        if day not in self._parsed:
            path = self.folder / f"{day}.json"
            if not path.exists():
                return None
            self._parsed[day] = json.loads(path.read_text(encoding="utf-8"))
        return self._parsed[day]

    def all(self) -> list[dict[str, Any]]:
        """Every day's file, oldest first."""
        return [m for m in map(self.read, self.days()) if m is not None]

    def write(self, day: str, text: str) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        (self.folder / f"{day}.json").write_text(text, encoding="utf-8")
        self._parsed[day] = json.loads(text)


class Budget:
    """A stage's time for one run, so one nightly run rebuilds as many days as
    fit instead of a fixed number.

    ``more()`` is asked before each day: the first day always starts, and the
    next ones while less than ``minutes`` have passed since the budget was
    made. With no minutes, every day starts (the stage's ``--max-days`` still
    applies). Days left over are done by the next run, newest first after the
    new ones (``run_order``)."""

    def __init__(self, minutes: float | None, clock: Callable[[], float] = time.monotonic) -> None:
        self.limit = None if minutes is None else 60.0 * minutes
        self.clock = clock
        self.start = clock()
        self.started = 0

    def more(self) -> bool:
        ok = self.started == 0 or self.limit is None or self.clock() - self.start < self.limit
        self.started += ok
        return ok


def budget_note(budget: Budget, total: int) -> str:
    """What the log says when the budget stopped a stage."""
    left = total - budget.started
    return f"time budget used after {budget.started} days: {left} left for the next run"


def run_order(days: Iterable[date], processed: Container[str], limit: int) -> list[date]:
    """The days a stage handles in one run, in the order it handles them.

    Days it has never processed come first, oldest first, because a day's
    figures can read the files of the days before it. Days it has processed
    before and must rebuild follow, newest first. So after a version change
    with months of data behind it, yesterday is still published the same
    night, and the backlog is worked off ``limit`` days at a time."""
    unique = set(days)
    new = sorted(day for day in unique if day.isoformat() not in processed)
    again = sorted((day for day in unique if day.isoformat() in processed), reverse=True)
    return (new + again)[:limit]
