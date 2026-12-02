"""Check the assumptions the code makes about the data, on every archived day.

    python scripts/check_assumptions.py --data <data branch> [--cache <dir>] [--json <file>]

Each assumption in docs/invariants.md that is about the data rather than the
code is checked here against every day in ``files.csv`` and every Passio
schedule file in ``manifest/static.json``. Release files are read from
``--cache`` (``<cache>/<asset or name>``) or downloaded there, and each is
checked against its SHA-256. Nothing is written but the cache and the report.

For each assumption the script prints how many cases it checked and how many
broke it, with the first few counterexamples and their ids. A broken
assumption is reported, not fixed: whether it changes a figure is decided
by hand (docs/invariants.md says what each one would change).

Exit 0 when nothing broke, 1 when something did.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import sys
import urllib.request
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from itertools import pairwise
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.config import PACIFIC
from pipeline.gtfs.zipread import read_zip

SHOW = 5  # counterexamples shown per assumption


@dataclass
class Result:
    name: str
    text: str
    checked: int = 0
    broken: list[str] = field(default_factory=list)

    def fail(self, example: str) -> None:
        self.broken.append(example)


def fetch(cache: Path, url: str, name: str, sha256: str) -> bytes:
    path = cache / name
    if not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=120) as resp:
            path.write_bytes(resp.read())
    body = path.read_bytes()
    if hashlib.sha256(body).hexdigest() != sha256:
        raise SystemExit(f"{name}: not the published file (SHA-256 differs)")
    return body


def _seconds(hms: str) -> int:
    h, m, s = (int(x) for x in hms.split(":"))
    return 3600 * h + 60 * m + s


def check_schedules(zips: dict[str, bytes]) -> list[Result]:
    midnight = Result(
        "no-trip-crosses-midnight",
        "No scheduled time is 24:00:00 or later, so a service day is one Pacific date.",
    )
    unique = Result("trip-ids-unique", "Each trip id appears once in a schedule's trips.txt.")
    order = Result(
        "stop-sequence-rises", "Along each trip, stop_sequence rises and times never go back."
    )
    dwell = Result(
        "arrival-before-departure", "At each stop, the arrival is not after the departure."
    )
    for name, body in sorted(zips.items()):
        z = read_zip(body)
        trips = z.files.get("trips.txt")
        if trips:
            seen: set[str] = set()
            for r in csv.DictReader(io.StringIO(trips.decode("utf-8-sig"))):
                unique.checked += 1
                if r["trip_id"] in seen:
                    unique.fail(f"{name}: trip {r['trip_id']} twice")
                seen.add(r["trip_id"])
        times = z.files.get("stop_times.txt")
        if not times:
            continue
        per_trip: dict[str, list[tuple[int, int, int]]] = defaultdict(list)
        for r in csv.DictReader(io.StringIO(times.decode("utf-8-sig"))):
            a, d = r.get("arrival_time") or "", r.get("departure_time") or ""
            for t in (a, d):
                if not t:
                    continue
                midnight.checked += 1
                if _seconds(t) >= 24 * 3600:
                    midnight.fail(f"{name}: trip {r['trip_id']} stop {r['stop_id']} at {t}")
            if a and d:
                dwell.checked += 1
                if _seconds(a) > _seconds(d):
                    dwell.fail(
                        f"{name}: trip {r['trip_id']} stop {r['stop_id']} arrives {a}, departs {d}"
                    )
            seq = int(r["stop_sequence"]) if r.get("stop_sequence") else -1
            per_trip[r["trip_id"]].append(
                (seq, _seconds(a or d) if (a or d) else -1, _seconds(d or a) if (a or d) else -1)
            )
        for trip, stops in per_trip.items():
            order.checked += 1
            seqs = [s[0] for s in stops]
            ordered = sorted(stops)
            ok = len(set(seqs)) == len(seqs) and all(
                later[1] >= earlier[2] or later[1] < 0 or earlier[2] < 0
                for earlier, later in pairwise(ordered)
            )
            if not ok:
                order.fail(f"{name}: trip {trip}")
    return [midnight, unique, order, dwell]


def check_days(days: dict[str, dict[str, bytes]]) -> list[Result]:
    import pyarrow.parquet as pq

    inside = Result(
        "vehicle-time-in-its-day",
        "Every bus report's own time falls on the Pacific day it is archived under.",
    )
    fetch_order = Result(
        "fetch-ids-in-request-order", "For each feed, a later fetch id was always requested later."
    )
    header = Result(
        "header-time-is-request-time",
        "The feed header's timestamp is within 2 seconds of the request time.",
    )
    one = Result(
        "one-report-per-bus-and-time",
        "A bus never reports two different places for the same timestamp.",
    )
    stable = Result(
        "bus-label-stable", "Each bus key keeps one label all day, and no two keys share one."
    )
    for day, files in sorted(days.items()):
        if "vehicles" in files:
            rows = pq.read_table(io.BytesIO(files["vehicles"])).to_pylist()
            where: dict[tuple[str, datetime], tuple[float, float]] = {}
            labels: dict[str, set[str]] = defaultdict(set)
            for v in rows:
                ts = v["vehicle_ts"]
                if ts is not None:
                    inside.checked += 1
                    if ts.astimezone(PACIFIC).date().isoformat() != day:
                        inside.fail(f"{day}: bus {v['vehicle_key']} at {ts.isoformat()}")
                    if v["lat"] is not None and v["lon"] is not None:
                        k = (v["vehicle_key"], ts)
                        one.checked += 1
                        if k in where and where[k] != (v["lat"], v["lon"]):
                            one.fail(f"{day}: bus {v['vehicle_key']} at {ts.isoformat()}")
                        where.setdefault(k, (v["lat"], v["lon"]))
                if v["vehicle_label"]:
                    labels[v["vehicle_key"]].add(v["vehicle_label"])
            owners: dict[str, set[str]] = defaultdict(set)
            for key, names in labels.items():
                stable.checked += 1
                if len(names) > 1:
                    stable.fail(f"{day}: bus {key} labelled {sorted(names)}")
                for n in names:
                    owners[n].add(key)
            for n, keys in owners.items():
                if len(keys) > 1:
                    stable.fail(f"{day}: label {n} used by {sorted(keys)}")
        if "fetch-log" in files:
            log = list(csv.DictReader(io.StringIO(files["fetch-log"].decode("utf-8"))))
            by_feed: dict[str, list[dict[str, str]]] = defaultdict(list)
            for r in log:
                by_feed[r["feed"]].append(r)
                if r.get("header_ts") and r.get("requested_at"):
                    header.checked += 1
                    h = datetime.fromisoformat(r["header_ts"])
                    q = datetime.fromisoformat(r["requested_at"])
                    if abs((h - q).total_seconds()) > 2:
                        asked = r["requested_at"]
                        header.fail(
                            f"{day}: fetch {r['fetch_id']} header {r['header_ts']}, asked {asked}"
                        )
            for feed, rs in by_feed.items():
                rs.sort(key=lambda r: int(r["fetch_id"]))
                for a, b in pairwise(rs):
                    fetch_order.checked += 1
                    if b["requested_at"] < a["requested_at"]:
                        fetch_order.fail(
                            f"{day} {feed}: fetch {b['fetch_id']} asked before {a['fetch_id']}"
                        )
    return [inside, fetch_order, header, one, stable]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, required=True, help="a copy of the data branch")
    ap.add_argument("--cache", type=Path, default=Path(".cache/assumptions"))
    ap.add_argument("--json", type=Path, help="write the results here too")
    args = ap.parse_args(argv)
    with (args.data / "files.csv").open(newline="", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    days: dict[str, dict[str, bytes]] = defaultdict(dict)
    for r in rows:
        if r["table"] in ("vehicles", "fetch-log"):
            name = r.get("asset") or r["name"]
            days[r["service_date"]][r["table"]] = fetch(args.cache, r["url"], name, r["sha256"])
    static = json.loads((args.data / "manifest" / "static.json").read_text())
    repo = static.get("repo") or "dfladagermccullugh-bot/Open-Island-Transit-Data"
    zips = {}
    for d in static["downloads"].values():
        if d.get("source") != "passio":
            continue
        url = f"https://github.com/{repo}/releases/download/{d['release_tag']}/{d['file']}"
        zips[d["file"]] = fetch(args.cache, url, d["file"], d["sha256"])
    results = check_schedules(zips) + check_days(days)
    report: list[dict[str, Any]] = []
    for res in results:
        mark = "holds" if not res.broken else f"BROKEN {len(res.broken)} times"
        print(f"{res.name:<30} {res.checked:>9,} checked  {mark}")
        print(f"    {res.text}")
        for ex in res.broken[:SHOW]:
            print(f"      {ex}")
        report.append({"name": res.name, "text": res.text, "checked": res.checked,
                       "broken": len(res.broken), "examples": res.broken[:SHOW]})  # fmt: skip
    if args.json:
        args.json.write_text(json.dumps({"days": sorted(days), "schedules": sorted(zips),
                                         "assumptions": report}, indent=1) + "\n")  # fmt: skip
    return 1 if any(r.broken for r in results) else 0


if __name__ == "__main__":
    sys.exit(main())
