"""What the stale trip id rule did on each day (DQ1, ``pipeline/events/stale.py``).

    python scripts/stale_trip_ids.py --replay DIR [--day YYYY-MM-DD ...] [--list]

``DIR`` holds ``data-branch/`` (a copy of the data branch) and
``releases/<tag>/`` (the Release files), as for
``scripts/rehearse_nightly.py --replay``. For each day it reads the trip
tracks (``stale_trip_id_check``, since ``events/0.7.0``) and prints how many
trips sent nothing under their own id, how many of those the trip updates
named a bus for, and the outcome of each check; with ``--list``, every
trip checked, with its route, scheduled start (Pacific), bus and outcome.
It publishes nothing and is not a stage.

Until ``events/0.7.0`` this was a first probe: it counted trips whose named
bus was reporting under another trip id during the trip, and found 34 of 64
over November 19 to 27, 2026.
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pyarrow.parquet as pq

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.common import load_json, local_release_file
from pipeline.events.stale import CHECKS

PACIFIC = ZoneInfo("America/Los_Angeles")


def trip_tracks(root: Path, events: dict[str, Any], day: str) -> list[dict[str, Any]]:
    entry = events["days"][day]
    name = f"trip-tracks-{day}.parquet"
    (f,) = (f for f in entry["files"] if f["name"] == name)
    path = local_release_file(root / "releases", entry["release_tag"], f["name"], f["sha256"])
    return pq.read_table(path).to_pylist()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument(
        "--replay", type=Path, required=True, help="folder with data-branch/ and releases/"
    )
    ap.add_argument("--day", action="append", help="service day (default: every day)")
    ap.add_argument("--list", action="store_true", help="list every trip checked")
    args = ap.parse_args(argv)
    events = load_json(args.replay / "data-branch" / "manifest" / "events.json")
    total: Counter[str] = Counter()
    for day in args.day or sorted(events["days"]):
        entry = events["days"][day]
        if entry.get("service_expected") is False:
            print(f"{day}: no service")
            continue
        made_by = entry.get("events_version", "events/0.0.0").split("/")[1]
        if tuple(int(x) for x in made_by.split(".")) < (0, 7, 0):
            print(f"{day}: made by {entry['events_version']}, before the rule")
            continue
        tracks = trip_tracks(args.replay, events, day)
        silent = [t for t in tracks if not t["position_reports"] and not t["reports_relay"]]
        out = Counter(t["stale_trip_id_check"] for t in silent if t["stale_trip_id_check"])
        line = ", ".join(f"{k} {out[k]}" for k in ("timed", *CHECKS) if out[k])
        print(f"{day}: {len(silent)} trips with no report under their id, "
              f"{sum(out.values())} with a bus named: {line or 'none'}")  # fmt: skip
        total["silent"] += len(silent)
        total.update(out)
        if args.list:
            for t in sorted(silent, key=lambda t: t["scheduled_start"]):
                if t["stale_trip_id_check"]:
                    start = t["scheduled_start"].astimezone(PACIFIC)
                    print(f"  {t['trip_id']} route {t['route_id']} {start:%H:%M} "
                          f"bus {t['vehicle_key'] or '-'}: {t['stale_trip_id_check']}")  # fmt: skip
    checked = sum(total[k] for k in ("timed", *CHECKS))
    found = ", ".join(f"{k} {total[k]}" for k in ("timed", *CHECKS) if total[k])
    print(f"all: {total['silent']} trips with no report under their id, "
          f"{checked} with a bus named: {found}")  # fmt: skip
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
