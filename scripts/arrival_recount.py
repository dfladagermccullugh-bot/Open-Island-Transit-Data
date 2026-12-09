"""Our departures recounted under Island Transit's rule: arrival at timepoints.

    python scripts/arrival_recount.py --replay DIR --out recount.json [--markdown table.md]

Island Transit scores on-time performance at a bus's arrival at its main
timepoints (Nathan Schultz, December 8, 2026); we score the departure, and
the arrival only at a trip's last stop. This script recounts the published
stop events of the headline's window (the last 28 service days) under three
rules, with the same window (1 minute early to 5 minutes late) and the same
exclusions as ``pipeline/events/ontime.py`` (timepoints only, scheduled after
collection began, canceled trips and on-request stops nobody asked for left
out):

- ``ours``: departure, and arrival at the last stop, where an early arrival
  counts as on time. Must equal the published counts, or the script stops.
- ``arrival``: arrival at every timepoint but the first, which has none.
  Early is early at every stop.
- ``arrival_first_by_departure``: the same, with the first stop timed by
  its departure.
- ``arrival_early_ok``: arrival at every timepoint but the first, an early
  arrival counting as on time (a bus that arrives early can wait for its
  time), as our rule does at the last stop.

Island Transit's written definition (asked in the public records request of
December 7) decides which arrival rule matches theirs. Publishes nothing.
``DIR`` is a replay folder, as for ``scripts/sensitivity.py``.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from collections.abc import Iterable
from datetime import datetime
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pipeline.release as rel
from pipeline.common import DayFiles, load_json
from pipeline.common import weekday_or_weekend as day_type
from pipeline.config import COLLECTION_START
from pipeline.events.ontime import EARLY_S, LATE_S, classify, not_requested
from pipeline.stats import share

RULES = ("ours", "arrival", "arrival_first_by_departure", "arrival_early_ok")
COUNTS = ("scheduled", "observed", "on_time", "early", "late")


def measure(e: dict[str, Any], rule: str) -> tuple[str, float | None, datetime | None] | None:
    """(category, deviation, scheduled time) of one timepoint event under a
    rule, or None when the rule does not score this stop."""
    if rule == "ours":
        return classify(e)
    first = bool(e.get("is_first_stop"))
    if first and rule in ("arrival", "arrival_early_ok"):
        return None
    kind = "departure" if first else "arrival"
    measured, scheduled = e[f"{kind}_time"], e[f"scheduled_{kind}"]
    if measured is None or scheduled is None:
        return "not_observed", None, scheduled
    dev = (measured - scheduled).total_seconds()
    early_ok = rule == "arrival_early_ok"
    cat = "late" if dev > LATE_S else "early" if dev < EARLY_S and not early_ok else "on_time"
    return cat, dev, scheduled


def recount(
    events: Iterable[dict[str, Any]],
    rule: str,
    collection_start: datetime,
    canceled: set[str],
) -> tuple[Counter, dict[str, Counter]]:
    """Counts for the day, and by route, under ``rule``."""
    total: Counter = Counter()
    by_route: dict[str, Counter] = defaultdict(Counter)
    for e in events:
        if not e["is_timepoint"] or (canceled and e["trip_id"] in canceled) or not_requested(e):
            continue
        # The same events are in scope under every rule: those that
        # summarize counts (scheduled after collection began, by our rule).
        ours_scheduled = classify(e)[2]
        if ours_scheduled is None or ours_scheduled < collection_start:
            continue
        m = measure(e, rule)
        if m is None or m[2] is None:
            continue
        cat = m[0]
        for c in (total, by_route[e["route_id"]]):
            c["scheduled"] += 1
            if cat != "not_observed":
                c["observed"] += 1
                c[cat] += 1
    return total, by_route


def block(c: Counter) -> dict[str, Any]:
    return {
        **{k: c[k] for k in COUNTS},
        "observed_share": share(c["observed"], c["scheduled"], 4),
        "on_time_share": share(c["on_time"], c["observed"], 4),
    }


def stop_events(data: Path, d: str) -> list[dict[str, Any]]:
    entry = load_json(data / "manifest" / "events.json", {"days": {}})["days"][d]
    tag = load_json(data / "manifest" / "parsed.json", {"days": {}})["days"][d]["release_tag"]
    f = next(x for x in entry["files"] if x["name"].startswith("stop-events-"))
    path = rel.fetch(tag, "replay", f["name"], data.parent / "work" / "events", f["sha256"])
    return pq.read_table(path).to_pylist()


def run(root: Path) -> dict[str, Any]:
    sens = _sensitivity()
    sens.use_replay(root)
    data = root / "data-branch"
    files = DayFiles(data / "ontime" / "days")
    days = sens.window_days(data)
    totals: dict[str, Counter] = {r: Counter() for r in RULES}
    routes: dict[str, dict[str, Counter]] = {r: defaultdict(Counter) for r in RULES}
    by_day: dict[str, dict[str, Any]] = {}
    by_type: dict[str, dict[str, Counter]] = {r: defaultdict(Counter) for r in RULES}
    problems = []
    for d in days:
        pub = files.read(d) or {}
        canceled = set(pub.get("canceled", {}).get("trip_ids", []))
        events = stop_events(data, d)
        by_day[d] = {}
        for rule in RULES:
            t, br = recount(events, rule, COLLECTION_START, canceled)
            totals[rule].update(t)
            by_type[rule][day_type(d)].update(t)
            for route, c in br.items():
                routes[rule][route].update(c)
            by_day[d][rule] = block(t)
        ours = by_day[d]["ours"]
        problems += [
            f"{d} {k}: recount {ours[k]}, published {pub.get(k)}"
            for k in COUNTS
            if ours[k] != pub.get(k)
        ]
    if problems:
        raise SystemExit("the recount under our rule differs:\n  " + "\n  ".join(problems))
    return {
        "first_service_date": days[0],
        "last_service_date": days[-1],
        "service_days": len(days),
        "window_s": [EARLY_S, LATE_S],
        "rules": {r: block(totals[r]) for r in RULES},
        "by_day_type": {r: {k: block(c) for k, c in sorted(by_type[r].items())} for r in RULES},
        "by_route": {r: {k: block(c) for k, c in sorted(routes[r].items())} for r in RULES},
        "by_day": by_day,
    }


def _sensitivity() -> Any:
    import importlib.util

    path = Path(__file__).with_name("sensitivity.py")
    spec = importlib.util.spec_from_file_location("sensitivity", path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def pct(x: float | None) -> str:
    return "n/a" if x is None else f"{100 * x:.2f}%"


def markdown(r: dict[str, Any]) -> str:
    lines = [
        f"Over {r['service_days']} service days, {r['first_service_date']} through "
        f"{r['last_service_date']}:",
        "",
        "| Rule | Scored | Timed | On time | On-time share | Weekday | Weekend |",
        "|---|---|---|---|---|---|---|",
    ]
    for rule, x in r["rules"].items():
        t = r["by_day_type"][rule]
        wd, we = (pct(t.get(k, {}).get("on_time_share")) for k in ("weekday", "weekend"))
        lines.append(
            f"| {rule} | {x['scheduled']:,} | {x['observed']:,} | {x['on_time']:,} | "
            f"{pct(x['on_time_share'])} | {wd} | {we} |"
        )
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Recount our departures by arrival at timepoints.")
    ap.add_argument("--replay", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--markdown", type=Path)
    args = ap.parse_args(argv)
    r = run(args.replay)
    args.out.write_text(json.dumps(r, indent=1) + "\n", encoding="utf-8")
    table = markdown(r)
    if args.markdown:
        args.markdown.write_text(table, encoding="utf-8")
    print(table)
    return 0


if __name__ == "__main__":
    sys.exit(main())
