"""How much the on-time share depends on the rules that time a departure
(EB3 of the plan of December 4, 2026). Publishes nothing.

    python scripts/sensitivity.py --replay <dir> [--days 2026-11-24 ...] [--out FILE]

``<dir>`` is a replay (``scripts/rehearse_nightly.py --replay``): its
``data-branch/`` and the inputs under ``work/files`` and ``work/tables``
(Release files are downloaded when no local copy has the listed SHA-256).

Three kinds of check, each against the published counts:

1. Rule variants. The day's inference (``pipeline/events/infer.py``) runs
   again with one constant changed (``pipeline/events/params.py``): the
   departure radius (40 m: 30 and 50), the longest gap between two reports
   (120 s: 90 and 180), the terminal circle (100 m: 75 and 150) and the
   near-stop distance (100 m: 75 and 150). The counts come from the same
   ``pipeline/events/ontime.py`` ``summarize`` that writes the day files.
   A control run with no change must give the published stop events, row
   for row; the script fails if it does not.
2. Clock shifts. Every measured time in the published stop events is moved
   by -30, -15, +15 and +30 seconds, then counted again. A shift of 0 must
   give the published counts.
3. Interpolation bounds. A timed departure is interpolated between two
   position reports ``departure_gap_s`` apart (``arrival_gap_s`` at a
   trip's last stop), so the true time lies within that many seconds of the
   published time, if the bus moved forward between the reports. The low
   bound moves each time to an end of that interval that is not on time,
   where there is one; the high bound moves it to the nearest on-time point
   inside the interval, where there is one. No departure changes from timed
   to untimed.

Exit 0 when every control run and every zero shift equals the published
figures, 1 otherwise. The results are written as JSON (default
``<dir>/sensitivity.json``).
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import date, timedelta
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pyarrow as pa
import pyarrow.parquet as pq

from pipeline import release
from pipeline.common import load_json
from pipeline.common import sha_of as _sha
from pipeline.config import COLLECTION_START, REPO
from pipeline.events.__main__ import EVENT_SCHEMA, day_inputs, infer_inputs
from pipeline.events.ontime import EARLY_S, LATE_S, UNTIMED_REASONS, summarize
from pipeline.events.params import infer_params

SENSITIVITY_VERSION = "sensitivity/0.1.0"

# (label, overrides). The control run must come first.
VARIANTS: tuple[tuple[str, dict[str, float]], ...] = (
    ("control", {}),
    ("radius_30m", {"STOP_RADIUS_M": 30.0}),
    ("radius_50m", {"STOP_RADIUS_M": 50.0}),
    ("max_gap_90s", {"MAX_GAP_S": 90.0}),
    ("max_gap_180s", {"MAX_GAP_S": 180.0}),
    ("terminal_75m", {"TERMINAL_RADIUS_M": 75.0}),
    ("terminal_150m", {"TERMINAL_RADIUS_M": 150.0}),
    ("near_stop_75m", {"NEAR_STOP_M": 75.0}),
    ("near_stop_150m", {"NEAR_STOP_M": 150.0}),
)
SHIFTS_S = (-30, -15, 0, 15, 30)
# ``on_request_left_out``: printed on-request times the bus did not come near
# (``ontime.not_requested``); a rule that changes "near" changes this count
# and so the number of scheduled departures.
COUNTS = ("scheduled", "observed", "on_time", "early", "late", "on_request_left_out")


def counts(summary: dict[str, Any]) -> dict[str, Any]:
    """The figures a variant is judged by, from ``ontime.summarize``."""
    out = {k: summary[k] for k in COUNTS if k != "on_request_left_out"}
    out["on_request_left_out"] = summary["on_request"]["timepoint_events_left_out"]
    out["untimed"] = {r: summary["untimed"]["by_reason"].get(r, 0) for r in UNTIMED_REASONS}
    return out


def _measured_key(e: dict) -> str:
    return "arrival_time" if e["is_last_stop"] else "departure_time"


def shifted(events: list[dict], seconds: float) -> list[dict]:
    """The events with every measured time moved by ``seconds``."""
    step = timedelta(seconds=seconds)
    out = []
    for e in events:
        e = dict(e)
        for k in ("arrival_time", "departure_time"):
            if e[k] is not None:
                e[k] = e[k] + step
        out.append(e)
    return out


def bounded(events: list[dict], high: bool) -> list[dict]:
    """Each measured time moved inside its interpolation interval: to an end
    that is not on time (``high`` False) or to the nearest on-time point
    (``high`` True), where there is one. Only the time that is counted (the
    arrival at a last stop, the departure elsewhere) moves."""
    out = []
    for e in events:
        k = _measured_key(e)
        gap = e["arrival_gap_s" if e["is_last_stop"] else "departure_gap_s"]
        sched = e["scheduled_arrival" if e["is_last_stop"] else "scheduled_departure"]
        if e[k] is None or sched is None or not gap:
            out.append(e)
            continue
        dev = (e[k] - sched).total_seconds()
        low_ok = -float("inf") if e["is_last_stop"] else EARLY_S
        lo, hi = dev - gap, dev + gap

        def on_time(x: float, low_ok: float = low_ok) -> bool:
            return low_ok <= x <= LATE_S

        if high:
            target = min(max(dev, low_ok), LATE_S)
            new = target if lo <= target <= hi else dev
        else:
            new = lo if not on_time(lo) else hi if not on_time(hi) else dev
        if new != dev:
            e = dict(e)
            e[k] = e[k] + timedelta(seconds=new - dev)
        out.append(e)
    return out


def _table(rows: list[dict]) -> pa.Table:
    return pa.table({c: [r[c] for r in rows] for c in EVENT_SCHEMA.names}, schema=EVENT_SCHEMA)


def _published_events(data: Path, d: str, events_dir: Path, repo: str) -> pa.Table:
    entry = load_json(data / "manifest" / "events.json", {"days": {}})["days"][d]
    name = f"stop-events-{d}.parquet"
    tag = entry.get("release_tag") or f"parsed-{d[:7]}"
    path = release.fetch(tag, repo, name, events_dir, _sha(entry, name))
    return pq.read_table(path).replace_schema_metadata(None)


def run_day(job: tuple[str, str, str, str, str, str]) -> dict[str, Any]:
    d, data_s, raw_s, tables_s, events_s, repo = job
    data, day = Path(data_s), date.fromisoformat(d)
    x = day_inputs(day, data, Path(raw_s), Path(tables_s), repo)
    canceled = set(x.canceled)
    published_table = _published_events(data, d, Path(events_s), repo)
    published = published_table.to_pylist()
    day_file = load_json(data / "ontime" / "days" / f"{d}.json", {})

    result: dict[str, Any] = {"service_date": d, "published": counts(day_file)}
    for label, overrides in VARIANTS:
        with infer_params(**overrides):
            events, _ = infer_inputs(day, x)
        result[label] = counts(summarize(events, COLLECTION_START, None, canceled))
        if label == "control":
            result["control_matches_published_events"] = _table(events).equals(published_table)
    result["shift"] = {
        str(s): counts(summarize(shifted(published, s), COLLECTION_START, None, canceled))
        for s in SHIFTS_S
    }
    result["bounds"] = {
        name: counts(summarize(bounded(published, high), COLLECTION_START, None, canceled))
        for name, high in (("low", False), ("high", True))
    }
    return result


def _add(total: dict[str, Any], c: dict[str, Any]) -> None:
    for k in COUNTS:
        total[k] = total.get(k, 0) + c[k]
    u = total.setdefault("untimed", Counter())
    u.update(c["untimed"])


def pooled(days: list[dict[str, Any]], pick) -> dict[str, Any]:
    total: dict[str, Any] = {}
    for r in days:
        _add(total, pick(r))
    total["untimed"] = dict(total.get("untimed", {}))
    obs = total.get("observed", 0)
    total["on_time_share_of_observed"] = round(total["on_time"] / obs, 6) if obs else None
    sch = total.get("scheduled", 0)
    total["observed_share"] = round(obs / sch, 6) if sch else None
    return total


def summarize_runs(days: list[dict[str, Any]]) -> dict[str, Any]:
    days = sorted(days, key=lambda r: r["service_date"])
    control = pooled(days, lambda r: r["control"])

    def vs_control(t: dict[str, Any]) -> dict[str, Any]:
        t = dict(t)
        t["on_time_share_change_pp"] = round(
            100 * (t["on_time_share_of_observed"] - control["on_time_share_of_observed"]), 2
        )
        t["observed_change"] = t["observed"] - control["observed"]
        return t

    return {
        "sensitivity_version": SENSITIVITY_VERSION,
        "service_dates": [r["service_date"] for r in days],
        "window_s": [EARLY_S, LATE_S],
        "checks": {
            "control_matches_published_events": all(
                r["control_matches_published_events"] for r in days
            ),
            "control_counts_match_day_files": all(
                {k: r["control"][k] for k in COUNTS} == {k: r["published"][k] for k in COUNTS}
                for r in days
            ),
            "zero_shift_matches_day_files": all(
                {k: r["shift"]["0"][k] for k in COUNTS} == {k: r["published"][k] for k in COUNTS}
                for r in days
            ),
        },
        "variants": {
            label: vs_control(pooled(days, lambda r, lab=label: r[lab])) for label, _ in VARIANTS
        },
        "overrides": dict(VARIANTS),
        "shift": {
            str(s): vs_control(pooled(days, lambda r, s=s: r["shift"][str(s)])) for s in SHIFTS_S
        },
        "bounds": {
            b: vs_control(pooled(days, lambda r, b=b: r["bounds"][b])) for b in ("low", "high")
        },
        "days": days,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--replay", type=Path, required=True)
    ap.add_argument("--days", nargs="*", default=None)
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--repo", default=REPO)
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args(argv)

    data = args.replay / "data-branch"
    work = args.replay / "work"
    days = args.days or sorted(load_json(data / "manifest" / "events.json", {"days": {}})["days"])
    jobs = [
        (d, str(data), str(work / "files"), str(work / "tables"), str(work / "events"), args.repo)
        for d in days
    ]
    with ProcessPoolExecutor(max_workers=max(1, args.workers)) as pool:
        results = list(pool.map(run_day, jobs))
    report = summarize_runs(results)
    out = args.out or args.replay / "sensitivity.json"
    out.write_text(json.dumps(report, indent=1, default=str) + "\n", encoding="utf-8")

    c = report["variants"]["control"]
    print(f"{len(days)} days, control: {c['on_time']} on time of {c['observed']} timed "
          f"({100 * c['on_time_share_of_observed']:.2f}%)")  # fmt: skip
    for group in ("variants", "shift", "bounds"):
        for label, t in report[group].items():
            print(f"  {group:8} {label:15} {100 * t['on_time_share_of_observed']:6.2f}% "
                  f"({t['on_time_share_change_pp']:+.2f} pp), timed {t['observed']} "
                  f"({t['observed_change']:+d}), on request left out "
                  f"{t['on_request_left_out']}")  # fmt: skip
    print("checks:", report["checks"])
    print(f"written to {out}")
    return 0 if all(report["checks"].values()) else 1


if __name__ == "__main__":
    sys.exit(main())
