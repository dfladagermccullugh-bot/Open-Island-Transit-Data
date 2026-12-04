"""Island Transit's own rider alerts, parsed: one table and one summary a day.

    python -m pipeline.agency_alerts --pending --release \
        --raw-manifest data-branch/manifest/raw.json \
        --static-manifest data-branch/manifest/static.json \
        --crosswalk-dir data-branch/crosswalk \
        --manifest data-branch/manifest/agency-alerts.json \
        --json-dir data-branch/alerts/agency --raw-dir work/files --out work/agency-alerts

Reads the day's ``raw-agency-alerts-D.parquet`` (``pipeline.archive.agency_alerts``)
and writes

- ``agency-alerts-D.parquet`` in ``parsed-YYYY-MM``: one row per alert per run
  of consecutive fetches that returned it unchanged, the same columns as the
  parsed ``alerts`` table of Passio's feed plus ``passio_route_ids``;
- ``alerts/agency/D.json`` on the data branch: every alert seen that day,
  with its header, cause, effect, routes, active periods, and the first and
  last time it was seen.

Island Transit's alerts name routes by their Trillium ids. ``passio_route_ids``
adds the matching Passio ids from the day's crosswalk
(``crosswalk/<pin>/routes.csv``); the ids as sent stay in ``route_ids``.

This is measurement only. It is kept apart from ``alerts-D.parquet`` on
purpose: that table, from Passio's feed, is what ``pipeline/canceled.py``
reads, so mixing the two sources would change the stop events. Nothing in the
stop events, on-time or quality figures reads this stage's files. Using
Island Transit's alerts for canceled trips is a separate decision (plan of
December 4, 2026, N2).
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import traceback
from collections import defaultdict
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq
from google.protobuf.message import DecodeError

from pipeline import release
from pipeline.archive.agency_alerts import file_name as raw_file_name
from pipeline.archive.agency_alerts import read_file
from pipeline.archive.days import day_bounds
from pipeline.common import (
    Budget,
    Row,
    budget_note,
    code_sha,
    empty_manifest,
    file_entry,
    load_json,
    run_order,
    save_manifest,
    stamp,
)
from pipeline.config import REPO
from pipeline.parse.realtime import parse_feed
from pipeline.tables.build import SPECS, Spec, _Collapser

AGENCY_ALERTS_VERSION = "agency-alerts/0.1.0"

_ALERTS = next(s for s in SPECS if s.name == "alerts")
SPEC = Spec(
    name="agency-alerts",
    feed="agencyAlerts",
    source="alerts",
    key=_ALERTS.key,
    fields=[*_ALERTS.fields, ("passio_route_ids", pa.list_(pa.string()))],
)


def _epoch(value: int | None) -> datetime | None:
    return datetime.fromtimestamp(value, UTC) if value is not None else None


def route_map(crosswalk: Path | None) -> dict[str, list[str]]:
    """Trillium route id -> the Passio route ids it matches, in id order."""
    out: dict[str, list[str]] = defaultdict(list)
    if crosswalk is None or not (crosswalk / "routes.csv").exists():
        return {}
    with (crosswalk / "routes.csv").open(newline="", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r.get("trillium_route_id") and r.get("passio_route_id"):
                out[r["trillium_route_id"]].append(r["passio_route_id"])
    return {k: sorted(set(v)) for k, v in out.items()}


def short_names(crosswalk: Path | None) -> dict[str, str]:
    """Passio route id -> route short name ("1", "60"), where it has one."""
    if crosswalk is None or not (crosswalk / "routes.csv").exists():
        return {}
    with (crosswalk / "routes.csv").open(newline="", encoding="utf-8") as fh:
        return {
            r["passio_route_id"]: r["passio_route_short_name"]
            for r in csv.DictReader(fh)
            if r.get("passio_route_short_name")
        }


def _prepare(alert: Row, routes: dict[str, list[str]]) -> Row:
    out = dict(alert)
    out["active_periods"] = [
        {"start": _epoch(s), "end": _epoch(e)} for s, e in alert["active_periods"]
    ]
    out["passio_route_ids"] = sorted({p for r in alert["route_ids"] for p in routes.get(r, [])})
    return out


def _ok(row: Row) -> bool:
    return (
        row.get("body") is not None and row.get("http_status") == 200 and not row.get("error_class")
    )


def build(rows: list[Row], routes: dict[str, list[str]]) -> tuple[pa.Table, dict[str, int]]:
    """The day's fetches (any order) collapsed into runs, and fetch counts."""
    collapser = _Collapser(SPEC)
    counts = {"attempted": 0, "parsed": 0, "failed": 0, "decode_errors": 0}
    ordered = sorted(rows, key=lambda r: int(r["alert_fetch_id"]))
    for seq, row in enumerate(ordered):
        counts["attempted"] += 1
        parsed = None
        if _ok(row):
            try:
                parsed = parse_feed(row["body"])
            except DecodeError:
                counts["decode_errors"] += 1
        if parsed is None:
            counts["failed"] += 1
            collapser.close()  # nothing is known about this moment
            continue
        counts["parsed"] += 1
        collapser.observe(
            int(row["alert_fetch_id"]), row["requested_at"],
            [_prepare(a, routes) for a in parsed.alerts], seq,
        )  # fmt: skip
    return collapser.table(), counts


def _iso(value: datetime | None) -> str | None:
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z") if value else None


def active_on(periods: list[dict[str, Any]], day: date) -> bool:
    """True when an active period overlaps the Pacific day (an alert with no
    period is always active)."""
    if not periods:
        return True
    start, end = day_bounds(day)
    return any(
        (p["start"] is None or p["start"] < end) and (p["end"] is None or p["end"] > start)
        for p in periods
    )


def summary(
    day: date, table: pa.Table, counts: dict[str, int], names: dict[str, str]
) -> dict[str, Any]:
    """``alerts/agency/D.json``: every alert seen that day, one entry each,
    with the values of its last run (alerts are rarely edited)."""
    runs: dict[str, list[Row]] = defaultdict(list)
    for r in table.to_pylist():
        runs[r["entity_id"]].append(r)
    alerts = []
    for entity, rs in runs.items():
        last = rs[-1]
        passio = last["passio_route_ids"] or []
        alerts.append({
            "entity_id": entity,
            "header": last["header"],
            "description": last["description"],
            "cause": last["cause"],
            "effect": last["effect"],
            "route_ids": last["route_ids"],
            "passio_route_ids": passio,
            "routes": sorted({names.get(p, p) for p in passio}, key=lambda s: (len(s), s)),
            "stop_ids": last["stop_ids"],
            "trip_ids": last["trip_ids"],
            "active_periods": [
                {"start": _iso(p["start"]), "end": _iso(p["end"])} for p in last["active_periods"]
            ],
            "active_today": active_on(last["active_periods"], day),
            "first_seen": _iso(min(r["first_requested_at"] for r in rs)),
            "last_seen": _iso(max(r["last_requested_at"] for r in rs)),
            "times_seen": sum(r["times_seen"] for r in rs),
            "runs": len(rs),
        })  # fmt: skip
    alerts.sort(key=lambda a: (a["first_seen"] or "", a["entity_id"]))
    return {
        "service_date": day.isoformat(),
        "agency_alerts_version": AGENCY_ALERTS_VERSION,
        "source": "Island Transit rider alerts (Simplify Transit, GTFS-Realtime)",
        "fetches": counts,
        "alerts_seen": len(alerts),
        "alerts_active": sum(a["active_today"] for a in alerts),
        "alerts": alerts,
    }


def write(day: date, table: pa.Table, counts: dict[str, int], out: Path) -> dict[str, Any]:
    out.mkdir(parents=True, exist_ok=True)
    table = table.replace_schema_metadata(
        {"service_date": day.isoformat(), "agency_alerts_version": AGENCY_ALERTS_VERSION}
    )
    path = out / f"agency-alerts-{day.isoformat()}.parquet"
    pq.write_table(table, path, compression="zstd", compression_level=9)
    return {
        "service_date": day.isoformat(),
        "agency_alerts_version": AGENCY_ALERTS_VERSION,
        "rows": table.num_rows,
        "fetches": counts,
        "files": [dict(file_entry(path))],
    }


def crosswalk_of(static: dict[str, Any], day: str) -> str | None:
    """The crosswalk folder pinned for the day, or else the latest pinned
    before it."""
    days = static.get("days", {})
    for d in sorted((d for d in days if d <= day), reverse=True):
        if days[d].get("crosswalk"):
            return str(days[d]["crosswalk"])
    return None


def raw_info(entry: dict[str, Any]) -> dict[str, Any] | None:
    block = entry.get("agency_alerts") or {}
    if block.get("status") != "ok":
        return None
    name = raw_file_name(entry["service_date"])
    return next((f for f in entry.get("files", []) if f["name"] == name), None)


def pending(raw: dict[str, Any], done: dict[str, Any], static: dict[str, Any]) -> list[date]:
    out = []
    for d, entry in raw["days"].items():
        info = raw_info({"service_date": d, **entry})
        if info is None or not entry.get("release_tag"):
            continue
        have = done["days"].get(d)
        if (
            have is None
            or have.get("agency_alerts_version") != AGENCY_ALERTS_VERSION
            or have.get("raw_sha256") != info["sha256"]
            or have.get("crosswalk") != crosswalk_of(static, d)
        ):
            out.append(date.fromisoformat(d))
    return sorted(out)


def main() -> int:
    ap = argparse.ArgumentParser(description="Parse Island Transit's own rider alerts.")
    ap.add_argument("--date", action="append", type=date.fromisoformat, help="a specific day")
    ap.add_argument("--pending", action="store_true", help="every archived day not yet parsed")
    ap.add_argument("--raw-manifest", type=Path, default=Path("work/manifest/raw.json"))
    ap.add_argument("--static-manifest", type=Path, default=Path("work/manifest/static.json"))
    ap.add_argument("--crosswalk-dir", type=Path, default=Path("work/crosswalk"))
    ap.add_argument("--manifest", type=Path, default=Path("work/manifest/agency-alerts.json"))
    ap.add_argument("--json-dir", type=Path, default=Path("work/alerts/agency"))
    ap.add_argument("--raw-dir", type=Path, default=Path("work/files"))
    ap.add_argument("--out", type=Path, default=Path("work/agency-alerts"))
    ap.add_argument("--release", action="store_true", help="upload to GitHub Releases")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", REPO))
    ap.add_argument("--max-days", type=int, default=100000)
    ap.add_argument(
        "--budget-min",
        type=float,
        default=None,
        help="start no new day after this many minutes (the first always starts)",
    )
    args = ap.parse_args()

    raw = load_json(args.raw_manifest, empty_manifest())
    static = load_json(args.static_manifest, {"days": {}})
    manifest = load_json(args.manifest, empty_manifest())
    days = list(args.date or [])
    if args.pending:
        days += pending(raw, manifest, static)
    days = run_order(days, manifest["days"], args.max_days)
    if not days:
        print("no rider alerts to parse")
        return 0

    failed = False
    budget = Budget(args.budget_min)
    for day in days:
        if not budget.more():
            print(budget_note(budget, len(days)))
            break
        d = day.isoformat()
        try:
            entry = raw["days"][d]
            info = raw_info({"service_date": d, **entry})
            if info is None:
                raise RuntimeError("the day has no archived rider alerts")
            path = release.fetch(entry["release_tag"], args.repo, info["name"], args.raw_dir,
                                 info["sha256"])  # fmt: skip
            folder = crosswalk_of(static, d)
            cw = args.crosswalk_dir / folder if folder else None
            table, counts = build(read_file(path), route_map(cw))
            done = write(day, table, counts, args.out)
            done["raw_sha256"] = info["sha256"]
            done["crosswalk"] = folder
            day_json = summary(day, table, counts, short_names(cw))
            if args.release:
                tag = f"parsed-{day:%Y-%m}"
                release.ensure_release(
                    tag, args.repo, title=f"Parsed tables, {day:%B %Y}",
                    notes=(
                        "Vehicle positions, trip updates, trip-update stop predictions "
                        "and alerts, one Parquet file per table per service day, decoded "
                        "from the raw archive (raw-YYYY-MM releases). See docs/codebook.md."
                    ),
                )  # fmt: skip
                release.upload(tag, args.repo, args.out, done["files"])
                done["release_tag"] = tag
                done["built_at"] = stamp()
                done["code_sha"] = code_sha()
                manifest["days"][d] = done
                save_manifest(args.manifest, manifest)
            args.json_dir.mkdir(parents=True, exist_ok=True)
            (args.json_dir / f"{d}.json").write_text(
                json.dumps(day_json, indent=1, ensure_ascii=False) + "\n", encoding="utf-8"
            )
            print(f"{d}: {done['rows']} alert runs, {day_json['alerts_seen']} alerts seen")
        except Exception as exc:  # measurement only: report and go on
            failed = True
            print(f"{d}: FAILED: {exc!r}", file=sys.stderr)
            traceback.print_exc()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
