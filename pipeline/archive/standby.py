"""Fill the main collector's gaps from the standby collector.

    python -m pipeline.archive.standby --pending --manifest work/manifest/raw.json \
        --out work/files --release

The standby collector (plan of 2026-11-28, D3; ``supabase/standby/``) is a
second free Supabase project in another region. It runs the same ``collect``
function as the main collector, once a minute instead of every 20 seconds,
for the two feeds that carry buses. For each archived service day this step

1. reads every row the standby logged that day and checks the count and
   digest against the standby's own (``standby_day_digest``), so the archive
   is known to hold all of it,
2. finds the minutes in which the main collector stored no good response of
   a feed (a "missed minute": no row with HTTP 200 and no error whose request
   time falls in that clock minute, UTC),
3. keeps the standby's good responses of that feed in those minutes, and only
   those, in ``standby-D.parquet`` (the raw file's columns, with the
   standby's own fetch ids), and the whole standby log in
   ``standby-fetch-log-D.csv``,
4. uploads both to the day's ``raw-YYYY-MM`` release under plain names, adds
   them to the day's file list and writes the ``standby`` block of
   ``manifest/raw.json`` (``source`` is ``standby``).

The parsed tables then read the standby file beside the raw file
(``pipeline.tables``), and the quality figures count the minutes filled
(``processing.standby_minutes_used``). The main collector's own files and
counts are never changed. Once a day's block reads ``ok`` and its files are
in the release, the standby may delete that day (``standby-prune``).

A day the standby cannot be read is tried again on every run for 14 days,
then recorded as ``unavailable``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import os
import sys
import traceback
from collections.abc import Iterable
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

from pipeline import release
from pipeline.archive.build import write_fetch_log, write_raw_parquet
from pipeline.archive.days import pacific_date
from pipeline.archive.store import Collector
from pipeline.common import (
    Budget,
    Row,
    budget_note,
    code_sha,
    file_entry,
    load_json,
    save_manifest,
    utcnow,
)
from pipeline.config import (
    REPO,
    STANDBY_PROJECT,
    STANDBY_PUBLISHABLE_KEY,
    STANDBY_URL,
)

# The standby's first tick was 2026-11-28 20:26:01 UTC (12:26 PM Pacific).
FIRST_DAY = date(2026, 11, 28)
FEEDS = ("vehiclePositions", "tripUpdates")
RETRY_DAYS = 14


def _ts(value: Any) -> datetime | None:
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        return value.astimezone(UTC)
    return datetime.fromisoformat(str(value)).astimezone(UTC)


def _ok(row: Row) -> bool:
    status = row.get("http_status")
    return str(status) == "200" and not row.get("error_class")


def minute(moment: datetime) -> int:
    """The UTC clock minute a request time falls in, as minutes since 1970."""
    return int(moment.timestamp() // 60)


def standby_digest(rows: Iterable[Row]) -> str:
    """md5 of "fetch_id:sha256" ("-" for no hash) for every row, comma-joined
    in fetch_id order. Must equal the standby's ``standby_day_digest``."""
    parts = [
        f"{r['fetch_id']}:{r.get('sha256') or '-'}"
        for r in sorted(rows, key=lambda r: int(r["fetch_id"]))
    ]
    return hashlib.md5(",".join(parts).encode()).hexdigest()


def covered_minutes(main_rows: Iterable[Row]) -> dict[str, set[int]]:
    """Per feed, the minutes in which the main collector stored a good response."""
    out: dict[str, set[int]] = {f: set() for f in FEEDS}
    for r in main_rows:
        at = _ts(r.get("requested_at"))
        if r.get("feed") in out and at is not None and _ok(r):
            out[r["feed"]].add(minute(at))
    return out


def choose(
    main_rows: Iterable[Row], standby_rows: Iterable[Row]
) -> tuple[list[Row], dict[str, int]]:
    """The standby's good responses in minutes the main collector missed, in
    fetch_id order, and the number of such minutes per feed."""
    covered = covered_minutes(main_rows)
    used: list[Row] = []
    minutes: dict[str, set[int]] = {f: set() for f in FEEDS}
    for r in sorted(standby_rows, key=lambda r: int(r["fetch_id"])):
        at = _ts(r.get("requested_at"))
        feed = r.get("feed")
        if feed not in covered or at is None or not _ok(r) or not r.get("sha256"):
            continue
        m = minute(at)
        if m in covered[feed]:
            continue
        used.append(r)
        minutes[feed].add(m)
    return used, {f: len(minutes[f]) for f in FEEDS}


def read_fetch_log(path: Path) -> list[Row]:
    with path.open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def main_log(day: str, entry: dict[str, Any], raw_dir: Path, repo: str) -> list[Row]:
    name = f"fetch-log-{day}.csv"
    info = next(f for f in entry["files"] if f["name"] == name)
    return read_fetch_log(release.fetch(entry["release_tag"], repo, name, raw_dir, info["sha256"]))


def build_block(
    day: date, entry: dict[str, Any], standby: Collector, out: Path, raw_dir: Path, repo: str
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Read the standby's day, choose what fills the main gaps, write files.
    Returns the ``standby`` block and the file entries to upload."""
    d = day.isoformat()
    log = standby.fetch_log(day)
    remote = standby.standby_digest(day)
    if (remote["fetch_rows"], remote["digest"]) != (len(log), standby_digest(log)):
        raise RuntimeError(f"{d}: standby rows read do not match the standby: {remote}")
    block: dict[str, Any] = {
        "source": "standby",
        "project": STANDBY_PROJECT,
        "fetch_rows": len(log),
        "raw_rows": remote["raw_rows"],
        "digest": remote["digest"],
        "code_sha": code_sha(),
    }
    if not log:
        return {**block, "status": "empty", "used_rows": 0,
                "minutes_used": dict.fromkeys(FEEDS, 0), "files": []}, []  # fmt: skip

    out.mkdir(parents=True, exist_ok=True)
    used, minutes = choose(main_log(d, entry, raw_dir, repo), log)
    files: list[dict[str, Any]] = []  # FileEntry, as plain dicts for the manifest
    log_path = out / f"standby-fetch-log-{d}.csv"
    write_fetch_log(sorted(log, key=lambda r: int(r["fetch_id"])), log_path)
    files.append(dict(file_entry(log_path)))
    if used:
        bodies = standby.raw_by_ids([int(r["fetch_id"]) for r in used])
        rows = [{**r, "body": bodies[int(r["fetch_id"])]} for r in used]
        path = out / f"standby-{d}.parquet"
        write_raw_parquet(rows, path)
        files.append(dict(file_entry(path)))
    block.update(
        status="ok",
        used_rows=len(used),
        minutes_used=minutes,
        files=[f["name"] for f in files],
    )
    return block, files


def pending(manifest: dict[str, Any], today: date) -> list[date]:
    out = []
    for d, entry in manifest["days"].items():
        day = date.fromisoformat(d)
        if day < FIRST_DAY or not entry.get("release_tag") or day >= today:
            continue
        if (entry.get("standby") or {}).get("status") not in ("ok", "empty", "unavailable"):
            out.append(day)
    return sorted(out)


def record(entry: dict[str, Any], block: dict[str, Any], files: list[dict[str, Any]]) -> None:
    """Add the standby files to the day's file list (replacing any of the same
    name) and set its ``standby`` block."""
    names = {f["name"] for f in files}
    entry["files"] = [f for f in entry["files"] if f["name"] not in names] + files
    entry["standby"] = block


def main() -> int:
    ap = argparse.ArgumentParser(description="Fill the main collector's gaps from the standby.")
    ap.add_argument("--date", action="append", type=date.fromisoformat, help="a specific day")
    ap.add_argument("--pending", action="store_true", help="every archived day not yet checked")
    ap.add_argument("--manifest", type=Path, default=Path("work/manifest/raw.json"))
    ap.add_argument("--out", type=Path, default=Path("work/standby"))
    ap.add_argument("--raw-dir", type=Path, default=Path("work/files"))
    ap.add_argument("--release", action="store_true", help="upload and update the manifest")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", REPO))
    ap.add_argument("--max-days", type=int, default=7)
    ap.add_argument(
        "--budget-min",
        type=float,
        default=None,
        help="start no new day after this many minutes (the first always starts)",
    )
    args = ap.parse_args()

    manifest = load_json(args.manifest)
    if manifest is None:
        print("no raw manifest")
        return 0
    today = pacific_date(utcnow())
    days = list(args.date or [])
    if args.pending:
        days += pending(manifest, today)
    days = sorted(set(days))[: args.max_days]
    if not days:
        print("nothing to fill")
        return 0

    standby = Collector(STANDBY_URL, STANDBY_PUBLISHABLE_KEY)
    failed = False
    budget = Budget(args.budget_min)
    for day in days:
        if not budget.more():
            print(budget_note(budget, len(days)))
            break
        d = day.isoformat()
        entry = manifest["days"][d]
        try:
            block, files = build_block(day, entry, standby, args.out, args.raw_dir, args.repo)
        except Exception as exc:  # the standby is a backup: its failure never stops the night
            print(f"{d}: standby not read: {exc!r}", file=sys.stderr)
            traceback.print_exc()
            if args.release and day < today - timedelta(days=RETRY_DAYS):
                entry["standby"] = {
                    "status": "unavailable",
                    "source": "standby",
                    "project": STANDBY_PROJECT,
                    "error": repr(exc)[:300],
                }
                save_manifest(args.manifest, manifest)
            failed = True
            continue
        if args.release:
            if files:
                release.upload(
                    entry["release_tag"], args.repo, args.out, files, content_names=False
                )
            record(entry, block, files)
            save_manifest(args.manifest, manifest)
        print(
            f"{d}: standby {block['status']}, {block['fetch_rows']} rows, "
            f"{block['used_rows']} used, minutes filled {block['minutes_used']}"
        )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
