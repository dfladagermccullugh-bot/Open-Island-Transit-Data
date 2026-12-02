"""Build the parsed daily tables from archived raw files.

    python -m pipeline.tables --pending --raw-manifest work/manifest/raw.json \
        --manifest work/manifest/parsed.json --raw-dir work/files \
        --out work/tables --release

A day is pending when it is in the raw manifest and either missing from the
parsed manifest, built with an older ``TABLES_VERSION``, or built before the
day gained (or changed) its standby file (``standby-D.parquet``, written by
``pipeline.archive.standby``), which is read beside the raw file. The raw file is
taken from ``--raw-dir`` if a copy with the right SHA-256 is there, otherwise
downloaded from its release. With --release, the tables go to the monthly
release ``parsed-YYYY-MM`` and the day is added to the parsed manifest once
the upload is confirmed. Without it, the files are only written locally.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import traceback
from datetime import date
from pathlib import Path
from typing import Any

from pipeline import release
from pipeline.common import (
    Budget,
    budget_note,
    code_sha,
    empty_manifest,
    load_json,
    run_order,
    save_manifest,
    stamp,
)
from pipeline.config import REPO
from pipeline.tables.build import TABLES_VERSION, build_tables, read_raw, write_tables


def standby_info(raw_entry: dict[str, Any]) -> dict[str, Any] | None:
    """The day's standby file entry, if the raw manifest lists one."""
    day = raw_entry.get("service_date")
    name = f"standby-{day}.parquet"
    if name not in ((raw_entry.get("standby") or {}).get("files") or []):
        return None
    return next((f for f in raw_entry["files"] if f["name"] == name), None)


def release_tag(day: date) -> str:
    return f"parsed-{day:%Y-%m}"


def pending(raw: dict[str, Any], parsed: dict[str, Any]) -> list[date]:
    out = []
    for day, entry in raw["days"].items():
        if not entry.get("release_tag"):
            continue
        done = parsed["days"].get(day)
        standby = standby_info({"service_date": day, **entry})
        if (
            done is None
            or done.get("tables_version") != TABLES_VERSION
            or done.get("standby_sha256") != (standby["sha256"] if standby else None)
        ):
            out.append(date.fromisoformat(day))
    return sorted(out)


def raw_file(day: date, raw_entry: dict[str, Any], raw_dir: Path, repo: str) -> Path:
    name = f"raw-{day.isoformat()}.parquet"
    info = next(f for f in raw_entry["files"] if f["name"] == name)
    return release.fetch(raw_entry["release_tag"], repo, name, raw_dir, info["sha256"])


def main() -> int:
    ap = argparse.ArgumentParser(description="Build parsed daily tables.")
    ap.add_argument("--date", action="append", type=date.fromisoformat, help="a specific day")
    ap.add_argument("--pending", action="store_true", help="all archived days not yet parsed")
    ap.add_argument("--raw-manifest", type=Path, default=Path("work/manifest/raw.json"))
    ap.add_argument("--manifest", type=Path, default=Path("work/manifest/parsed.json"))
    ap.add_argument("--raw-dir", type=Path, default=Path("work/files"))
    ap.add_argument("--raw-file", type=Path, help="build from this file instead (no upload)")
    ap.add_argument("--out", type=Path, default=Path("work/tables"))
    ap.add_argument("--release", action="store_true", help="upload to GitHub Releases")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", REPO))
    ap.add_argument("--max-days", type=int, default=7, help="most days to build in one run")
    ap.add_argument(
        "--budget-min",
        type=float,
        default=None,
        help="start no new day after this many minutes (the first always starts)",
    )
    args = ap.parse_args()

    if args.raw_file:
        if args.release or not args.date or len(args.date) != 1:
            ap.error("--raw-file needs exactly one --date and no --release")
        entry = write_tables(args.date[0], build_tables(read_raw(args.raw_file)), args.out)
        print(json.dumps(entry["rows"]))
        return 0

    raw = load_json(args.raw_manifest, empty_manifest())
    manifest = load_json(args.manifest, empty_manifest())
    days = list(args.date or [])
    if args.pending:
        days += pending(raw, manifest)
    days = run_order(days, manifest["days"], args.max_days)
    if not days:
        print("nothing to parse")
        return 0

    failed = False
    budget = Budget(args.budget_min)
    for day in days:
        if not budget.more():
            print(budget_note(budget, len(days)))
            break
        try:
            raw_entry = raw["days"][day.isoformat()]
            path = raw_file(day, raw_entry, args.raw_dir, args.repo)
            standby = standby_info({"service_date": day.isoformat(), **raw_entry})
            extra = []
            if standby:
                spath = release.fetch(
                    raw_entry["release_tag"], args.repo, standby["name"], args.raw_dir,
                    standby["sha256"],
                )  # fmt: skip
                extra = list(read_raw(spath))
            built = build_tables(read_raw(path), presorted=True, standby=extra)
            entry = write_tables(day, built, args.out)
            entry["raw_sha256"] = next(
                f["sha256"] for f in raw_entry["files"] if f["name"] == path.name
            )
            entry["standby_sha256"] = standby["sha256"] if standby else None
            if args.release:
                tag = release_tag(day)
                release.ensure_release(
                    tag,
                    args.repo,
                    title=f"Parsed tables, {day:%B %Y}",
                    notes=(
                        "Vehicle positions, trip updates, trip-update stop predictions "
                        "and alerts, one Parquet file per table per service day, decoded "
                        "from the raw archive (raw-YYYY-MM releases). See docs/codebook.md."
                    ),
                )
                release.upload(tag, args.repo, args.out, entry["files"])
                entry["release_tag"] = tag
                entry["built_at"] = stamp()
                entry["code_sha"] = code_sha()
                manifest["days"][day.isoformat()] = entry
                save_manifest(args.manifest, manifest)
            print(f"{day}: {entry['rows']}")
        except Exception as exc:  # keep going; one bad day must not block the rest
            failed = True
            print(f"{day}: FAILED: {exc!r}", file=sys.stderr)
            traceback.print_exc()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
