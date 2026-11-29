"""Probe: were "trips that sent nothing" run by a bus showing another trip id?

    python scripts/stale_trip_ids.py --replay DIR [--day YYYY-MM-DD ...] [--examples N]

``DIR`` holds ``data-branch/`` (a copy of the data branch) and
``releases/<tag>/`` (the Release files), as for
``scripts/rehearse_nightly.py --replay``. For every scheduled trip a day file
lists as not observed (``coverage.trips``), it reads the day's trip updates
and asks which buses they name for that trip, then reads the day's vehicle
positions and asks whether a named bus was reporting during the trip's
scheduled time under a different trip id. It prints the counts per day and a
few examples.

A first draft for DQ1 of ``docs/plan-2026-11-29.md``: it publishes nothing and
is not a stage. It does not yet check that the bus passed the trip's stops in
order; Camano routes 2, 3 and 411C share roads, so being near a trip's shape
is weak evidence on its own.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.common import load_json, local_release_file

# A named bus counts as "reporting under another id" with at least this many
# position runs in the trip's scheduled window (about 3 minutes at 20 s).
MIN_RUNS = 10


def release_table(root: Path, manifest: dict[str, Any], day: str, table: str) -> Any:
    """One parsed table of a day, as a pandas frame."""
    entry = manifest["days"][day]
    name = f"{table}-{day}.parquet"
    (f,) = (f for f in entry["files"] if f["name"] == name)
    path = local_release_file(root / "releases", entry["release_tag"], f["name"], f["sha256"])
    return pq.read_table(path).to_pandas()


def probe_day(
    root: Path, parsed: dict[str, Any], events: dict[str, Any], day: str
) -> dict[str, Any]:
    if events["days"].get(day, {}).get("service_expected") is False:
        return {"day": day, "skipped": "no service"}
    q = load_json(root / "data-branch" / "quality" / "days" / f"{day}.json", {})
    table = q["coverage"]["trips"]
    rows = [dict(zip(table["columns"], r, strict=True)) for r in table["rows"]]
    silent = sorted(
        str(r["trip_id"])
        for r in rows
        if r["scheduled_in_service"] and not r["observed"] and not r.get("canceled")
    )
    tu = release_table(root, parsed, day, "trip-updates")
    ve = release_table(root, parsed, day, "vehicles")
    tt = release_table(root, events, day, "trip-tracks")
    tt["trip_id"] = tt["trip_id"].astype(str)
    out: dict[str, Any] = {"day": day, "silent": len(silent), "bus_named": 0, "bus_on_other_id": 0}
    examples = []
    for tid in silent:
        named = tu.loc[tu["trip_id"].astype(str) == tid, "vehicle_id"]
        buses = sorted({str(v) for v in named if v})
        if not buses:
            continue
        out["bus_named"] += 1
        track = tt[tt["trip_id"] == tid]
        if track.empty:
            continue
        start, end = track["scheduled_start"].iloc[0], track["scheduled_end"].iloc[0]
        seen = ve[
            ve["vehicle_id"].astype(str).isin(buses)
            & (ve["first_requested_at"] <= end)
            & (ve["last_requested_at"] >= start)
            & (ve["trip_id"].astype(str) != tid)
        ]
        if len(seen) >= MIN_RUNS:
            out["bus_on_other_id"] += 1
            examples.append(
                f"  {tid} ({start:%H:%M}-{end:%H:%M} UTC): bus {', '.join(buses)} reported "
                f"trip {', '.join(sorted(set(seen['trip_id'].astype(str))))}"
            )
    out["examples"] = examples
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument(
        "--replay", type=Path, required=True, help="folder with data-branch/ and releases/"
    )
    ap.add_argument("--day", action="append", help="service day (default: every day)")
    ap.add_argument("--examples", type=int, default=3, help="examples per day")
    args = ap.parse_args(argv)
    data = args.replay / "data-branch"
    parsed = load_json(data / "manifest" / "parsed.json")
    events = load_json(data / "manifest" / "events.json")
    days = args.day or sorted(parsed["days"])
    total = {"silent": 0, "bus_named": 0, "bus_on_other_id": 0}
    for day in days:
        res = probe_day(args.replay, parsed, events, day)
        if "skipped" in res:
            print(f"{day}: {res['skipped']}")
            continue
        print(
            f"{day}: {res['silent']} trips sent nothing, {res['bus_named']} with a bus named, "
            f"{res['bus_on_other_id']} with that bus reporting another trip id"
        )
        for line in res["examples"][: args.examples]:
            print(line)
        for k in total:
            total[k] += res[k]
    print(
        f"all: {total['silent']} trips sent nothing, {total['bus_named']} with a bus named, "
        f"{total['bus_on_other_id']} with that bus reporting another trip id"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
