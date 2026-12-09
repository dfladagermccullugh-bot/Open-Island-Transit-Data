"""How much do our own timing rules move the on-time figure? (EB3)

    python scripts/sensitivity.py --replay DIR --out sensitivity.json [--markdown table.md]
        [--days N] [--workers 4]

``DIR`` is a replay folder (``data-branch/`` and ``releases/<tag>/``, as for
``scripts/rehearse_nightly.py --replay``). Publishes nothing.

Over the headline's window (the last 28 service days, ``pipeline/periods.py``)
the script reruns stop-event inference once per rule variant, changing one
rule at a time (``VARIANTS``), and counts the departures as
``pipeline/events/ontime.py`` does. The control run uses today's rules; its
counts must equal the published day files, or the script stops.

From the control run's stop events, with no new inference, it also counts:

- clock shifts: every timed departure moved by -30, -15, +15 and +30 seconds,
  as if the trackers' clocks were off by that much;
- interpolation bounds: a timed departure lies between two reports of its
  bus. The lowest share counts it on time only when the whole span between
  them is on time; the highest counts it on time when any part is. Where the
  two reports cannot be found among the bus's positions, the span is taken as
  the time plus or minus the gap between them (wider, so safer).

The on-time window itself stays fixed (a standing decision).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from collections.abc import Iterable, Iterator
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pipeline.release as rel
from pipeline.common import DayFiles, local_release_file
from pipeline.config import COLLECTION_START
from pipeline.events.__main__ import day_inputs
from pipeline.events.infer import infer_day
from pipeline.events.ontime import EARLY_S, LATE_S, classify, not_requested, summarize
from pipeline.events.params import infer_params
from pipeline.periods import WINDOW
from pipeline.stats import share

VARIANTS: list[tuple[str, dict[str, float]]] = [
    ("control", {}),
    ("departure distance 30 m", {"STOP_RADIUS_M": 30.0}),
    ("departure distance 50 m", {"STOP_RADIUS_M": 50.0}),
    ("report gap 90 s", {"MAX_GAP_S": 90.0}),
    ("report gap 180 s", {"MAX_GAP_S": 180.0}),
    ("terminal circle 75 m", {"TERMINAL_RADIUS_M": 75.0}),
    ("terminal circle 150 m", {"TERMINAL_RADIUS_M": 150.0}),
    ("near-stop check 75 m", {"NEAR_STOP_M": 75.0}),
    ("near-stop check 150 m", {"NEAR_STOP_M": 150.0}),
]
SHIFTS_S = (-30, -15, 0, 15, 30)
COUNTS = ("scheduled", "observed", "on_time", "early", "late")
MATCH_S = 0.5  # a report this close to the expected time is the one the gap ends at


# --- counting ------------------------------------------------------------------


def counted(
    events: Iterable[dict[str, Any]], collection_start: datetime, canceled: set[str]
) -> Iterator[tuple[dict[str, Any], str, float | None]]:
    """The events ``ontime.summarize`` counts, with their category and
    deviation: timepoints scheduled after collection began, not on a canceled
    trip, not an on-request stop nobody asked for."""
    for e in events:
        if not e["is_timepoint"]:
            continue
        cat, dev, scheduled = classify(e)
        if scheduled is None or scheduled < collection_start:
            continue
        if canceled and e["trip_id"] in canceled:
            continue
        if not_requested(e):
            continue
        yield e, cat, dev


def on_time(dev: float, last: bool) -> bool:
    """The on-time rule of ``ontime.classify``: at a last stop an early
    arrival counts as on time."""
    return dev <= LATE_S and (last or dev >= EARLY_S)


def shifted(rows: Iterable[tuple[dict[str, Any], str, float | None]], shift_s: float) -> int:
    """On-time departures if every measured time were ``shift_s`` later."""
    return sum(dev is not None and on_time(dev + shift_s, e["is_last_stop"]) for e, _, dev in rows)


def report_times(vehicles: Iterable[dict[str, Any]]) -> dict[str, list[float]]:
    """Each bus's report times, sorted (epoch seconds)."""
    out: dict[str, list[float]] = defaultdict(list)
    for v in vehicles:
        if v.get("vehicle_key") and v.get("vehicle_ts") is not None:
            out[v["vehicle_key"]].append(v["vehicle_ts"].timestamp())
    return {k: sorted(set(ts)) for k, ts in out.items()}


def span(e: dict[str, Any], times: dict[str, list[float]]) -> tuple[float, float, bool]:
    """(earliest, latest, exact): the two reports the measured time was
    interpolated between. ``exact`` is False when they could not be found,
    and the span is then the time plus or minus the gap."""
    last = e["is_last_stop"]
    t = (e["arrival_time"] if last else e["departure_time"]).timestamp()
    gap = e["arrival_gap_s"] if last else e["departure_gap_s"]
    if not gap:
        return t, t, True
    ts = times.get(e.get("vehicle_key") or "", [])
    k = bisect_right(ts, t + 1e-6) - 1
    if k >= 0:
        t0 = ts[k]
        j = bisect_left(ts, t0 + gap - MATCH_S)
        if j < len(ts) and abs(ts[j] - (t0 + gap)) <= MATCH_S and t0 <= t <= ts[j]:
            return t0, ts[j], True
    return t - gap, t + gap, False


def bounds(
    rows: Iterable[tuple[dict[str, Any], str, float | None]], times: dict[str, list[float]]
) -> dict[str, int]:
    """Timed departures surely on time and possibly on time, over the span
    between each one's two reports."""
    sure = possible = exact = wide = 0
    for e, _, dev in rows:
        if dev is None:
            continue
        last = e["is_last_stop"]
        t0, t1, ok = span(e, times)
        t = (e["arrival_time"] if last else e["departure_time"]).timestamp()
        d0, d1 = dev - (t - t0), dev + (t1 - t)
        exact += ok
        wide += not ok
        sure += on_time(d0, last) and on_time(d1, last)
        possible += d0 <= LATE_S and (last or d1 >= EARLY_S)
    return {"surely_on_time": sure, "possibly_on_time": possible, "spans_exact": exact,
            "spans_widened": wide}  # fmt: skip


def summary_counts(s: dict[str, Any]) -> dict[str, Any]:
    return {
        **{k: s[k] for k in COUNTS},
        "untimed": dict(s["untimed"]["by_reason"]),
        "on_request_left_out": s["on_request"]["timepoint_events_left_out"],
    }


# --- one day -------------------------------------------------------------------


def use_replay(root: Path) -> None:
    """Read Release files from ``root/releases`` instead of GitHub."""
    store = root / "releases"

    def fetch(tag: str, repo: str, name: str, dest: Path, sha256: str) -> Path:
        path = dest / name
        if not (path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == sha256):
            dest.mkdir(parents=True, exist_ok=True)
            shutil.copy(local_release_file(store, tag, name, sha256), path)
        if hashlib.sha256(path.read_bytes()).hexdigest() != sha256:
            raise RuntimeError(f"{name}: SHA-256 differs from the manifest")
        return path

    rel.fetch = fetch


def run_day(root: Path, d: str, variants: list[tuple[str, dict[str, float]]]) -> dict[str, Any]:
    use_replay(root)
    day = date.fromisoformat(d)
    work = root / "work"
    out: dict[str, Any] = {"service_date": d, "variants": {}}
    for label, overrides in variants:
        x = day_inputs(day, root / "data-branch", work / "files", work / "tables", "replay")
        canceled = set(x.canceled)
        with infer_params(**overrides):
            events, _ = infer_day(day, x.passio, x.vehicles, x.pairs, named=x.named,
                                  canceled=canceled, on_request=x.on_request)  # fmt: skip
            s = summarize(events, COLLECTION_START, {}, canceled)
        out["variants"][label] = summary_counts(s)
        if label == "control":
            rows = list(counted(events, COLLECTION_START, canceled))
            out["shifts"] = {str(sh): shifted(rows, sh) for sh in SHIFTS_S}
            out["bounds"] = bounds(rows, report_times(x.vehicles))
    return out


# --- the window ------------------------------------------------------------------


def window_days(data: Path) -> list[str]:
    """The headline's days: the last ``WINDOW`` service days with a day file."""
    files = DayFiles(data / "ontime" / "days")
    service = [d for d in files.days() if (files.read(d) or {}).get("service_expected", True)]
    return service[-WINDOW:]


def check_control(days: list[dict[str, Any]], data: Path) -> list[str]:
    """Differences between the control run and the published day files."""
    files = DayFiles(data / "ontime" / "days")
    problems = []
    for r in days:
        pub = files.read(r["service_date"]) or {}
        ctl = r["variants"]["control"]
        for k in COUNTS:
            if ctl[k] != pub.get(k):
                problems.append(
                    f"{r['service_date']} {k}: control {ctl[k]}, published {pub.get(k)}"
                )
    return problems


def total(days: list[dict[str, Any]], label: str) -> dict[str, Any]:
    c: Counter = Counter()
    untimed: Counter = Counter()
    for r in days:
        v = r["variants"][label]
        c.update({k: v[k] for k in COUNTS})
        c["on_request_left_out"] += v["on_request_left_out"]
        untimed.update(v["untimed"])
    return {**dict(c), "on_time_share": share(c["on_time"], c["observed"], 4),
            "observed_share": share(c["observed"], c["scheduled"], 4),
            "untimed": dict(sorted(untimed.items()))}  # fmt: skip


def report(days: list[dict[str, Any]]) -> dict[str, Any]:
    labels = [label for label, _ in VARIANTS if label in days[0]["variants"]]
    variants = {label: total(days, label) for label in labels}
    ctl = variants["control"]
    for v in variants.values():
        v["change_points"] = (
            round(100 * (v["on_time_share"] - ctl["on_time_share"]), 2)
            if v["on_time_share"] is not None and ctl["on_time_share"] is not None
            else None
        )
    observed = ctl["observed"]
    # Summed key by key: adding Counters would drop the keys that sum to zero.
    shifts = {}
    for sh in days[0]["shifts"]:
        n = sum(r["shifts"][sh] for r in days)
        shifts[sh] = {"on_time": n, "on_time_share": share(n, observed, 4)}
    b = {k: sum(r["bounds"][k] for r in days) for k in days[0]["bounds"]}
    return {
        "first_service_date": days[0]["service_date"],
        "last_service_date": days[-1]["service_date"],
        "service_days": len(days),
        "window_s": [EARLY_S, LATE_S],
        "variants": variants,
        "overrides": {label: o for label, o in VARIANTS if label in labels},
        "clock_shifts_s": dict(sorted(shifts.items(), key=lambda kv: int(kv[0]))),
        "interpolation_bounds": {
            **dict(b),
            "low_share": share(b["surely_on_time"], observed, 4),
            "high_share": share(b["possibly_on_time"], observed, 4),
        },
        "days": days,
    }


def pct(x: float | None) -> str:
    return "n/a" if x is None else f"{100 * x:.2f}%"


def markdown(r: dict[str, Any]) -> str:
    v = r["variants"]
    lines = [
        f"Over {r['service_days']} service days, {r['first_service_date']} through "
        f"{r['last_service_date']}:",
        "",
        "| Rule | Timed | On time | On-time share | Change (points) | Untimed |",
        "|---|---|---|---|---|---|",
    ]
    for label, x in v.items():
        untimed = x["scheduled"] - x["observed"]
        share_text, change = pct(x["on_time_share"]), f"{x['change_points']:+.2f}"
        lines.append(
            f"| {label} | {x['observed']:,} | {x['on_time']:,} | {share_text} | {change} "
            f"| {untimed:,} |"
        )
    lines += ["", "| Clock shift | On-time share |", "|---|---|"]
    for sh, x in r["clock_shifts_s"].items():
        lines.append(f"| {int(sh):+d} s | {pct(x['on_time_share'])} |")
    b = r["interpolation_bounds"]
    lines += [
        "",
        f"Interpolation bounds: {pct(b['low_share'])}–{pct(b['high_share'])} "
        f"({b['spans_exact']:,} spans found exactly, {b['spans_widened']:,} widened).",
    ]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Rule sensitivity of the on-time figure (EB3).")
    ap.add_argument("--replay", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--markdown", type=Path)
    ap.add_argument("--days", type=int, help="only the last N days of the window")
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args(argv)
    data = args.replay / "data-branch"
    days = window_days(data)
    if args.days:
        days = days[-args.days :]
    with ProcessPoolExecutor(args.workers) as pool:
        results = list(pool.map(run_day, [args.replay] * len(days), days, [VARIANTS] * len(days)))
    problems = check_control(results, data)
    if problems:
        print("control run differs from the published day files:", *problems, sep="\n  ")
        return 1
    r = report(results)
    args.out.write_text(json.dumps(r, indent=1) + "\n", encoding="utf-8")
    table = markdown(r)
    if args.markdown:
        args.markdown.write_text(table, encoding="utf-8")
    print(table)
    return 0


if __name__ == "__main__":
    sys.exit(main())
