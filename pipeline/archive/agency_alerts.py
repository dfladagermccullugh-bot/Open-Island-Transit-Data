"""Archive Island Transit's own rider alerts, one self-contained file a day.

    python -m pipeline.archive.agency_alerts --pending --release \
        --manifest work/manifest/raw.json --out work/files

Since December 3, 2026, 23:20 UTC (``collect/0.4.0``, migration 0012) the
collector fetches Island Transit's rider alerts every 5 minutes from Simplify
Transit, a GTFS-Realtime Service Alerts feed, into ``agency_alert_fetch``.
Passio's own alerts feed, the one in the raw archive, has been empty on every
fetch since November 19, 2026. For each archived service day this step

1. reads every ``agency_alert_fetch`` row logged that day (Pacific) and checks
   the count and digest against the database's own
   (``agency_alert_day_digest``, migration 0013), so the file is known to
   hold all of them,
2. gives every good row its response bytes: its own, or, for a row whose
   bytes were not kept because they equal an earlier fetch's (``same_as``),
   those of that fetch, read by id when it was logged on an earlier day. So
   no day file needs another, and the database may later delete a day
   without breaking the next one,
3. checks every body against its logged SHA-256 and size,
4. writes ``raw-agency-alerts-D.parquet`` (one row per fetch, ``RAW_SCHEMA``
   columns plus ``alert_fetch_id``, ``source``, ``url``, ``same_as`` and
   ``body_kept``), uploads it to the day's ``raw-YYYY-MM`` release under its
   plain name, adds it to the day's file list (so the collector's prune
   confirms it too) and writes the ``agency_alerts`` block of
   ``manifest/raw.json``.

The parsed alerts table (``pipeline.agency_alerts``) reads that file. Nothing
in the stop events, on-time or quality figures reads either one.

A day that cannot be read is tried again on every run for 14 days, then
recorded as ``unavailable``. The first day, December 3, 2026, is partial:
collection began at 3:20 PM Pacific.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import os
import sys
import traceback
from collections.abc import Iterable
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

from pipeline import release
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
from pipeline.config import REPO

FIRST_DAY = date(2026, 12, 3)
FIRST_FETCH_AT = "2026-12-03T23:20:00Z"  # the first fetch, 3:20 PM Pacific
SOURCE = "simplifytransit"
RETRY_DAYS = 14

TS = pa.timestamp("us", tz="UTC")
SCHEMA = pa.schema(
    [
        ("alert_fetch_id", pa.int64()),
        ("source", pa.string()),
        ("url", pa.string()),
        ("scheduled_at", TS),
        ("requested_at", TS),
        ("responded_at", TS),
        ("latency_ms", pa.int32()),
        ("http_status", pa.int32()),
        ("bytes", pa.int32()),
        ("sha256", pa.string()),
        ("header_ts", TS),
        ("entity_count", pa.int32()),
        ("error_class", pa.string()),
        ("error_msg", pa.string()),
        ("collector_version", pa.string()),
        ("same_as", pa.int64()),
        ("body_kept", pa.bool_()),
        ("logged_at", TS),
        ("body", pa.binary()),
    ]
)
TIMESTAMPS = ("scheduled_at", "requested_at", "responded_at", "header_ts", "logged_at")


def file_name(day: date | str) -> str:
    d = day if isinstance(day, str) else day.isoformat()
    return f"raw-agency-alerts-{d}.parquet"


def alerts_digest(rows: Iterable[Row]) -> str:
    """md5 of "alert_fetch_id:sha256" ("-" for no hash) for every row,
    comma-joined in id order. Must equal ``agency_alert_day_digest``."""
    parts = [
        f"{r['alert_fetch_id']}:{r.get('sha256') or '-'}"
        for r in sorted(rows, key=lambda r: int(r["alert_fetch_id"]))
    ]
    return hashlib.md5(",".join(parts).encode()).hexdigest()


def body_of(row: Row) -> bytes | None:
    """The exact response bytes of a row's ``body_gz`` (hex text from the
    REST interface, or bytes), checked against its logged hash and size."""
    stored = row.get("body_gz")
    if stored is None:
        return None
    gz = bytes.fromhex(stored[2:]) if isinstance(stored, str) else bytes(stored)
    body = gzip.decompress(gz)
    if hashlib.sha256(body).hexdigest() != row.get("sha256") or len(body) != row.get("bytes"):
        raise ValueError(f"alert fetch {row['alert_fetch_id']}: body does not match its hash")
    return body


def _ok(row: Row) -> bool:
    return row.get("http_status") == 200 and not row.get("error_class")


def with_bodies(rows: list[Row], collector: Collector) -> tuple[list[Row], int]:
    """Every row in id order with ``body`` (its own bytes or those it points
    to) and ``body_kept``; and how many bodies came from earlier days."""
    rows = sorted(rows, key=lambda r: int(r["alert_fetch_id"]))
    bodies: dict[int, bytes] = {}
    for r in rows:
        body = body_of(r)
        if body is not None:
            bodies[int(r["alert_fetch_id"])] = body
    targets = sorted(
        {int(r["same_as"]) for r in rows if r.get("same_as") is not None} - set(bodies)
    )
    if targets:
        found = {int(t["alert_fetch_id"]): t for t in collector.agency_alerts_by_ids(targets)}
        missing = [t for t in targets if t not in found or found[t].get("body_gz") is None]
        if missing:
            raise RuntimeError(
                f"{len(missing)} bodies pointed to are not stored, e.g. {missing[0]}"
            )
        for t in targets:
            body = body_of(found[t])
            assert body is not None
            bodies[t] = body
    out = []
    for r in rows:
        kept = r.get("body_gz") is not None
        source = int(r["alert_fetch_id"]) if kept else r.get("same_as")
        body = bodies.get(int(source)) if source is not None else None
        if body is not None and (hashlib.sha256(body).hexdigest(), len(body)) != (
            r.get("sha256"), r.get("bytes"),
        ):  # fmt: skip
            raise ValueError(f"alert fetch {r['alert_fetch_id']}: carried body does not match")
        if body is None and _ok(r):
            raise ValueError(f"alert fetch {r['alert_fetch_id']}: a good fetch has no body")
        out.append({**r, "body": body, "body_kept": kept})
    return out, len(targets)


def _ts(value: Any) -> datetime | None:
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        return value.astimezone(UTC)
    return datetime.fromisoformat(str(value)).astimezone(UTC)


def write_file(rows: list[Row], path: Path) -> None:
    columns: dict[str, list[Any]] = {name: [] for name in SCHEMA.names}
    for r in rows:
        for name in SCHEMA.names:
            value = r.get(name)
            columns[name].append(_ts(value) if name in TIMESTAMPS else value)
    pq.write_table(
        pa.table(columns, schema=SCHEMA), path, compression="zstd", compression_level=12,
        data_page_size=8 * 1024 * 1024,
    )  # fmt: skip


def read_file(path: Path) -> list[Row]:
    return pq.read_table(path).to_pylist()


def build_block(
    day: date, collector: Collector, out: Path
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Read the day, check it against the database, write its file.
    Returns the ``agency_alerts`` block and the file entries to upload."""
    d = day.isoformat()
    rows = collector.agency_alerts(day)
    remote = collector.agency_alert_digest(day)
    if (int(remote["fetch_rows"]), remote["digest"]) != (len(rows), alerts_digest(rows)):
        raise RuntimeError(f"{d}: alerts rows read do not match the database: {remote}")
    block: dict[str, Any] = {
        "source": SOURCE,
        "fetch_rows": len(rows),
        "bodies": int(remote["bodies"]),
        "digest": remote["digest"],
        "code_sha": code_sha(),
    }
    if day == FIRST_DAY:
        block["partial"] = f"collection began {FIRST_FETCH_AT}"
    if not rows:
        return {**block, "status": "empty", "carried": 0, "good_rows": 0, "files": []}, []
    full, carried = with_bodies(rows, collector)
    out.mkdir(parents=True, exist_ok=True)
    path = out / file_name(d)
    write_file(full, path)
    block.update(
        status="ok",
        carried=carried,
        good_rows=sum(1 for r in full if _ok(r)),
        first_fetch_id=int(full[0]["alert_fetch_id"]),
        last_fetch_id=int(full[-1]["alert_fetch_id"]),
        files=[path.name],
    )
    return block, [dict(file_entry(path))]


def pending(manifest: dict[str, Any], today: date) -> list[date]:
    out = []
    for d, entry in manifest["days"].items():
        day = date.fromisoformat(d)
        if day < FIRST_DAY or not entry.get("release_tag") or day >= today:
            continue
        status = (entry.get("agency_alerts") or {}).get("status")
        if status not in ("ok", "empty", "unavailable"):
            out.append(day)
    return sorted(out)


def record(entry: dict[str, Any], block: dict[str, Any], files: list[dict[str, Any]]) -> None:
    """Add the alerts file to the day's file list (replacing one of the same
    name) and set its ``agency_alerts`` block."""
    names = {f["name"] for f in files}
    entry["files"] = [f for f in entry["files"] if f["name"] not in names] + files
    entry["agency_alerts"] = block


def main() -> int:
    ap = argparse.ArgumentParser(description="Archive Island Transit's own rider alerts.")
    ap.add_argument("--date", action="append", type=date.fromisoformat, help="a specific day")
    ap.add_argument("--pending", action="store_true", help="every archived day not yet done")
    ap.add_argument("--manifest", type=Path, default=Path("work/manifest/raw.json"))
    ap.add_argument("--out", type=Path, default=Path("work/files"))
    ap.add_argument("--release", action="store_true", help="upload and update the manifest")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", REPO))
    ap.add_argument("--max-days", type=int, default=30)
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
        print("no alerts to archive")
        return 0

    collector = Collector()
    failed = False
    budget = Budget(args.budget_min)
    for day in days:
        if not budget.more():
            print(budget_note(budget, len(days)))
            break
        d = day.isoformat()
        if day >= today:
            print(f"{d}: not complete yet (Pacific); skipped", file=sys.stderr)
            continue
        entry = manifest["days"].get(d)
        try:
            block, files = build_block(day, collector, args.out)
        except Exception as exc:  # the alerts never stop the night
            print(f"{d}: alerts not archived: {exc!r}", file=sys.stderr)
            traceback.print_exc()
            if args.release and entry and day < today - timedelta(days=RETRY_DAYS):
                entry["agency_alerts"] = {"status": "unavailable", "source": SOURCE,
                                          "error": repr(exc)[:300]}  # fmt: skip
                save_manifest(args.manifest, manifest)
            failed = True
            continue
        if args.release:
            if entry is None or not entry.get("release_tag"):
                print(f"{d}: the day is not archived yet; alerts wait", file=sys.stderr)
                continue
            if files:
                release.upload(entry["release_tag"], args.repo, args.out, files,
                               content_names=False)  # fmt: skip
            record(entry, block, files)
            save_manifest(args.manifest, manifest)
        print(
            f"{d}: alerts {block['status']}, {block['fetch_rows']} fetches, "
            f"{block['bodies']} bodies stored, {block.get('carried', 0)} carried"
        )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
