"""The record reader's test fixture (Service Atlas P2, F1), built by E's code.

    tests/site/fixture-records/<state>/views/{replay,stops}/...

Four states of the site's views (``views/0.3.0``), each written by the
unchanged ``scripts/site_views.py`` main from the golden test world
(``tests/test_golden.py``), so every file and every mark is what the build
publishes:

- ``A``: the replay holds November 24 and 25 (the newest day not yet archived);
- ``B``: a day later, the replay holds November 25 and 26 (Thanksgiving, a
  day without service): November 24 left, November 26 came in;
- ``B-replace``: ``B`` rebuilt after one stop event of November 25 changed:
  trip T2's stop 3 is timed from bus B3 in place of bus B2, 90 seconds later
  (still on time, so the day files' counts hold);
- ``B-sibling``: ``B`` rebuilt after another record at the same stop changed:
  trip T4's stop 3, 30 seconds later.

``tests/test_record_fixture.py`` builds them again and wants every byte the
same; ``pytest tests/test_record_fixture.py --update-golden`` writes them.
The reader's tests read them (``tests/reader/``, ``tests/site/record-cache.spec.mjs``).
"""

from __future__ import annotations

import csv
import hashlib
import io
import shutil
import sys
from datetime import timedelta
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
FIXTURE = REPO / "tests" / "site" / "fixture-records"
STATES = ("A", "B", "B-replace", "B-sibling")
REPLAY_DAYS = 2
LAST_DAY = "2026-11-26"
CHANGED_DAY = "2026-11-25"
# (trip, stop position) -> (bus key or None for unchanged, seconds later)
VARIANTS = {"B-replace": (("T2", 3), "B3", 90), "B-sibling": (("T4", 3), None, 30)}


def _files_rows(data: Path) -> tuple[list[str], list[dict[str, str]]]:
    with (data / "files.csv").open(newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        return list(reader.fieldnames or []), list(reader)


def _write_files(data: Path, fields: list[str], rows: list[dict[str, str]]) -> None:
    with (data / "files.csv").open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def _changed_events(body: bytes, key: tuple[str, int], bus: str | None, later_s: int) -> bytes:
    import pyarrow as pa
    import pyarrow.parquet as pq

    table = pq.read_table(io.BytesIO(body))
    rows = table.to_pylist()
    hits = [e for e in rows if (e["trip_id"], e["stop_sequence"]) == key]
    assert len(hits) == 1, key
    e = hits[0]
    e["departure_time"] = e["departure_time"] + timedelta(seconds=later_s)
    if bus is not None:
        e["vehicle_key"] = bus
    buf = io.BytesIO()
    pq.write_table(pa.Table.from_pylist(rows, schema=table.schema), buf)
    return buf.getvalue()


def build(world: Path, out: Path) -> None:
    """Write the four states under ``out/<state>/views`` from a built golden world."""
    sys.path.insert(0, str(REPO / "scripts"))
    import site_views

    work = out / ".work"
    shutil.rmtree(work, ignore_errors=True)
    for state in STATES:
        data, releases = work / state / "data-branch", work / state / "releases"
        shutil.copytree(world / "data-branch", data)
        shutil.copytree(world / "releases", releases)
        fields, rows = _files_rows(data)
        if state == "A":
            rows = [
                r
                for r in rows
                if not (r["service_date"] == LAST_DAY and r["table"] in ("stop-events", "vehicles"))
            ]
        if state in VARIANTS:
            key, bus, later = VARIANTS[state]
            row = next(
                r for r in rows if r["service_date"] == CHANGED_DAY and r["table"] == "stop-events"
            )
            path = releases / row["release_tag"] / (row.get("asset") or row["name"])
            body = _changed_events(path.read_bytes(), key, bus, later)
            path.write_bytes(body)
            row["sha256"], row["bytes"] = hashlib.sha256(body).hexdigest(), str(len(body))
        _write_files(data, fields, rows)
        site = work / state / "site"
        args = [
            str(data),
            str(site),
            "--releases",
            str(releases),
            "--replay-days",
            str(REPLAY_DAYS),
        ]
        if site_views.main(args) != 0:
            raise SystemExit(f"{state}: the views did not build")
        target = out / state / "views"
        shutil.rmtree(target, ignore_errors=True)
        for part in ("replay", "stops"):
            shutil.copytree(site / "views" / part, target / part)
    shutil.rmtree(work)


def files(root: Path) -> dict[str, bytes]:
    return {
        str(p.relative_to(root)): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()
    }
