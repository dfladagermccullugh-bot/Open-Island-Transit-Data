"""A second, independent computation of the headline's clustered ranges
(session 4 of the plan of December 4, 2026, safeguard 1).

Written from the description in ``docs/methods.md`` and ``docs/codebook.md``,
not from ``pipeline/periods.py``: plain Python loops over the day files. Only
the random draws come from numpy (``default_rng(20261127).integers``), so that
the two computations resample the same blocks and must agree to the last
digit. Everything else (the blocks, the day types, the sums, the shares, the
2.5th and 97.5th percentiles, the design effects, the weighted shares) is
computed here again.

    python tests/reference_ranges.py <data-branch dir>

Exit 0 when every published range, block count and day-type count of
``ontime/headline.json`` equals this computation, 1 otherwise.
"""

from __future__ import annotations

import json
import math
import sys
from datetime import date
from pathlib import Path
from typing import Any

SEED = 20261127
RESAMPLES = 2000
CHUNK = 200
MIN_BLOCKS = 2


def kind_of_day(service_date: str) -> str:
    return "weekend" if date.fromisoformat(service_date).weekday() in (5, 6) else "weekday"


def block_key(level: str, service_date: str, trip: str, bus: str) -> Any:
    if level == "trip":
        return (service_date, trip)
    if level == "bus_day":
        return (service_date, "bus:" + bus) if bus else (service_date, "trip:" + trip)
    return service_date


def percentile(sorted_values: list[float], q: float) -> float:
    """The linear-interpolation percentile (numpy's default)."""
    h = (len(sorted_values) - 1) * q
    lo = math.floor(h)
    hi = min(lo + 1, len(sorted_values) - 1)
    return sorted_values[lo] + (h - lo) * (sorted_values[hi] - sorted_values[lo])


def population_sd(values: list[float]) -> float:
    m = math.fsum(values) / len(values)
    return math.sqrt(math.fsum((v - m) ** 2 for v in values) / len(values))


def arrange(blocks: dict[str, dict[Any, Any]]) -> tuple[list[tuple[str, list[Any]]], bool]:
    """Strata in name order, each with its blocks in key order; the day types
    are kept apart only when each has at least MIN_BLOCKS blocks."""
    blocks = {s: b for s, b in blocks.items() if b}
    if all(len(b) >= MIN_BLOCKS for b in blocks.values()):
        return [(s, [blocks[s][k] for k in sorted(blocks[s])]) for s in sorted(blocks)], True
    union: dict[Any, Any] = {}
    for s in blocks:
        union.update(blocks[s])
    return [("all", [union[k] for k in sorted(union)])], False


def draws(strata_sizes: list[int]) -> list[list[list[int]]]:
    """For each resample, for each stratum, the block numbers drawn."""
    import numpy as np  # only for the random numbers

    rng = np.random.default_rng(SEED)
    out: list[list[list[int]]] = []
    for start in range(0, RESAMPLES, CHUNK):
        k = min(CHUNK, RESAMPLES - start)
        per_stratum = [rng.integers(0, n, size=(k, n)).tolist() for n in strata_sizes]
        for i in range(k):
            out.append([picks[i] for picks in per_stratum])
    return out


def summary(shares: list[float]) -> tuple[float, float, float]:
    ordered = sorted(shares)
    return (
        round(percentile(ordered, 0.025), 4),
        round(percentile(ordered, 0.975), 4),
        population_sd(shares),
    )


def on_time_range(window: list[dict[str, Any]], level: str) -> dict[str, Any]:
    blocks: dict[str, dict[Any, list[int]]] = {}
    for d in window:
        sd = d["service_date"]
        for trip, (observed, on_time) in d["by_trip"].items():
            if observed <= 0:
                continue
            bus = d["trip_vehicle"].get(trip, "")
            b = blocks.setdefault(kind_of_day(sd), {}).setdefault(
                block_key(level, sd, trip, bus), [0, 0]
            )
            b[0] += observed
            b[1] += on_time
    strata, apart = arrange(blocks)
    shares = []
    for picks in draws([len(b) for _, b in strata]):
        observed = on_time = 0
        for (_, stratum_blocks), chosen in zip(strata, picks, strict=True):
            for j in chosen:
                observed += stratum_blocks[j][0]
                on_time += stratum_blocks[j][1]
        shares.append(on_time / observed)
    low, high, sd = summary(shares)
    return {"low": low, "high": high, "blocks": sum(len(b) for _, b in strata),
            "blocks_by_stratum": {s: len(b) for s, b in strata}, "stratified": apart,
            "sd": sd}  # fmt: skip


def weighted_range(window: list[dict[str, Any]], adjusted: dict[str, Any], level: str) -> dict:
    into = {m: c["cell"] for c in adjusted["cells"] for m in c["members"]}
    blocks: dict[str, dict[Any, dict[str, list[int]]]] = {}
    for d in window:
        sd = d["service_date"]
        for trip, cells in d["by_trip_cell"].items():
            bus = d["trip_vehicle"].get(trip, "")
            b = blocks.setdefault(kind_of_day(sd), {}).setdefault(
                block_key(level, sd, trip, bus), {}
            )
            for cell, (s, o, k) in cells.items():
                acc = b.setdefault(into[cell], [0, 0, 0])
                acc[0] += s
                acc[1] += o
                acc[2] += k
    strata, apart = arrange(blocks)
    shares = []
    for picks in draws([len(b) for _, b in strata]):
        total: dict[str, list[int]] = {}
        for (_, stratum_blocks), chosen in zip(strata, picks, strict=True):
            for j in chosen:
                for cell, (s, o, k) in stratum_blocks[j].items():
                    acc = total.setdefault(cell, [0, 0, 0])
                    acc[0] += s
                    acc[1] += o
                    acc[2] += k
        num = den = 0.0
        for s, o, k in total.values():
            if o > 0:
                num += s * (k / o)
                den += s
        shares.append(num / den)
    low, high, sd = summary(shares)
    return {"low": low, "high": high, "blocks": sum(len(b) for _, b in strata),
            "blocks_by_stratum": {s: len(b) for s, b in strata}, "stratified": apart,
            "sd": sd}  # fmt: skip


def with_design_effects(levels: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    base = levels["trip"]["sd"]
    out = {}
    for name, r in levels.items():
        r = dict(r)
        sd = r.pop("sd")
        r["design_effect"] = round((sd / base) ** 2, 2) if base else None
        out[name] = r
    return out


def day_types(window: list[dict[str, Any]]) -> dict[str, Any]:
    out = {}
    for kind in ("weekday", "weekend"):
        mine = [d for d in window if kind_of_day(d["service_date"]) == kind]
        observed = sum(d["observed"] for d in mine)
        on_time = sum(d["on_time"] for d in mine)
        out[kind] = {"days": len(mine), "observed": observed, "on_time": on_time,
                     "on_time_share_of_observed": round(on_time / observed, 4)
                     if observed else None}  # fmt: skip
    return out


def window_of(data: Path, head: dict[str, Any]) -> list[dict[str, Any]]:
    days = []
    for f in sorted((data / "ontime" / "days").glob("*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        if d.get("service_expected", True) and (
            head["first_service_date"] <= d["service_date"] <= head["last_service_date"]
        ):
            days.append(d)
    return days


def compute(window: list[dict[str, Any]], adjusted: dict[str, Any] | None) -> dict[str, Any]:
    levels = ("trip", "bus_day", "day")
    out: dict[str, Any] = {
        "interval_by_cluster": with_design_effects(
            {lv: on_time_range(window, lv) for lv in levels}
        ),
        "by_day_type": day_types(window),
    }
    if adjusted is not None:
        out["weighted"] = with_design_effects(
            {lv: weighted_range(window, adjusted, lv) for lv in levels}
        )
    return out


def main(argv: list[str]) -> int:
    data = Path(argv[0])
    head = json.loads((data / "ontime" / "headline.json").read_text(encoding="utf-8"))
    cur = head["current"]
    window = window_of(data, head)
    assert len(window) == cur["days"], (len(window), cur["days"])
    ref = compute(window, cur["adjusted"])
    problems = 0
    published = {
        "interval_by_cluster": {
            k: cur["interval_by_cluster"][k] for k in ref["interval_by_cluster"]
        },
        "by_day_type": cur["by_day_type"],
        "weighted": cur["adjusted"]["interval95_by_cluster"],
    }
    for part, mine in ref.items():
        for key, value in mine.items():
            theirs = published[part][key]
            same = value == theirs
            problems += not same
            print(f"{'same' if same else 'DIFFERENT'}  {part}.{key}: {value}"
                  + ("" if same else f"  published {theirs}"))  # fmt: skip
    print(f"{problems} differences")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
