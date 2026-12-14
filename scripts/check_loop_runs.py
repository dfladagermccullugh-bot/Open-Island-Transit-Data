"""Loop trips whose run the tracking lost, in published stop events.

On a loop the first and last stop are one stop. When a bus waits at that
terminal with its tracker silent for many minutes, the first report after
the silence can be matched to the end of the loop instead of its start:
tracking then stops, the trip's run is lost (its stops are untimed), and its
last arrival may be timed at the moment the trip began (found December 14,
2026; route 9, December 9, trips 1155610 and 1155614; docs/build-notes.md).

This script counts, from the published Parquet files, the loop trips that
show it: at least ``MIN_REPORTS`` position reports, of which fewer than
``USED_SHARE`` were used. For those trips it counts the timepoint
departures by status and the last arrivals timed more than
``EARLY_MIN`` minutes before schedule. It reads files only; it changes
nothing.

    python scripts/check_loop_runs.py <folder of stop-events-*.parquet and trip-tracks-*.parquet>
    python scripts/check_loop_runs.py <folder> --json out.json

Exit 0 when no loop trip shows it, 1 when some do.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

MIN_REPORTS = 40
USED_SHARE = 0.25
EARLY_MIN = 10.0


def _day(path: Path, prefix: str) -> str:
    return path.name[len(prefix) : len(prefix) + 10]


def check(folder: Path) -> dict[str, Any]:
    events: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for p in sorted(folder.glob("stop-events-*.parquet")):
        day = _day(p, "stop-events-")
        for r in pq.read_table(p).to_pylist():
            events.setdefault((day, r["trip_id"]), []).append(r)
    loops = set()
    for key, rows in events.items():
        rows.sort(key=lambda r: r["stop_sequence"])
        if len(rows) > 1 and rows[0]["stop_id"] == rows[-1]["stop_id"]:
            loops.add(key)
    lost: list[dict[str, Any]] = []
    loop_trips = 0
    for p in sorted(folder.glob("trip-tracks-*.parquet")):
        day = _day(p, "trip-tracks-")
        for t in pq.read_table(p).to_pylist():
            key = (day, t["trip_id"])
            if key not in loops:
                continue
            loop_trips += 1
            n, used = t["position_reports"] or 0, t["reports_used"] or 0
            if n >= MIN_REPORTS and used < USED_SHARE * n:
                lost.append({"day": day, "trip_id": t["trip_id"], "route_id": t["route_id"],
                             "vehicle_key": t["vehicle_key"], "position_reports": n,
                             "reports_used": used})  # fmt: skip
    statuses: dict[str, int] = {}
    early = 0
    for trip in lost:
        rows = events[(trip["day"], trip["trip_id"])]
        for r in rows[:-1]:
            if r["is_timepoint"]:
                statuses[r["departure_status"]] = statuses.get(r["departure_status"], 0) + 1
        last = rows[-1]
        if last["arrival_status"] == "observed":
            ahead = (last["scheduled_arrival"] - last["arrival_time"]).total_seconds() / 60
            trip["last_arrival_early_min"] = round(ahead, 1)
            early += ahead > EARLY_MIN
    routes: dict[str, int] = {}
    for trip in lost:
        routes[trip["route_id"]] = routes.get(trip["route_id"], 0) + 1
    return {
        "days": len({d for d, _ in events}),
        "loop_trips": loop_trips,
        "lost_trips": len(lost),
        "lost_by_route": dict(sorted(routes.items())),
        "timepoint_departures_on_lost_trips": dict(sorted(statuses.items())),
        "last_arrivals_more_than_10_min_early": early,
        "trips": lost,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("folder", type=Path)
    ap.add_argument("--json", type=Path)
    a = ap.parse_args(argv)
    out = check(a.folder)
    if a.json:
        a.json.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    summary = {k: v for k, v in out.items() if k != "trips"}
    print(json.dumps(summary, indent=1))
    return 1 if out["lost_trips"] else 0


if __name__ == "__main__":
    sys.exit(main())
