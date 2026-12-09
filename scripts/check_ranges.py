"""Does a "95% range" contain the true share 95% of the time? (Session 4 of
the plan of December 4, 2026, safeguard 3.) Publishes nothing.

    python scripts/check_ranges.py [--sims 400] [--days 14 28] [--out FILE]
    python scripts/check_ranges.py --data <data-branch dir>   # also fit to the real days

Makes up many windows of service in which the true on-time share is known,
built like Island Transit's: the same weekday and weekend pattern, buses
that run several trips a day, and about as many timed departures per trip.
On each, it computes the trip, bus-day and day ranges with the code the
site uses (``pipeline.periods.block_interval``) and counts how often each
range contains the truth.

What "the truth" is here: the share a very long run of such days would give,
for the window's mix of weekdays and weekend days. That is the question a
reader asks of the headline ("how do the buses usually do?"). The shares of
the window's own days are not uncertain once every departure is timed; what
the window's days cannot say is how other days would go.

The made-up days vary in three ways, on the log-odds scale: from day to day
(``--sd-day``), from one bus's trips on a day to another's (``--sd-bus``),
and from trip to trip (``--sd-trip``). With ``--data``, the script first
reports the spread of the real days' shares and the real design effects, so
the made-up ones can be set to match. Three scenarios: ``like_the_real_days`` (the
defaults, set to give ranges as wide as the real window's),
``stronger_day_swings`` (a larger day-to-day spread), and ``independent``
(the first two set to zero: then every range should cover about 95%, which
checks the simulation itself).
"""

from __future__ import annotations

import argparse
import functools
import json
import math
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.common import weekday_or_weekend as day_type
from pipeline.periods import block_interval

START = date(2026, 11, 19)  # a Thursday, as the archive's first day
SHAPE = {  # per day type: buses, trips per bus, mean timed departures per trip
    "weekday": (26, 13, 7.35),
    "weekend": (13, 13, 7.35),
}
# Timed departures per trip: how many trips had each count over the 14
# service days through December 3, 2026 (on-time day files, by_trip).
DEPARTURES = {1: 30, 2: 42, 3: 267, 4: 299, 5: 166, 6: 644, 7: 223, 8: 810, 9: 311,
              10: 906, 11: 1, 12: 13, 13: 33, 14: 9, 15: 24}  # fmt: skip
SHARE = {"weekday": 0.724, "weekend": 0.836}  # the real window, through December 3


def mean_share(center: float, spread: float) -> float:
    """The long-run share E[expit(center + Z)], Z normal with sd ``spread``,
    by Gauss-Hermite quadrature (deterministic, exact to about 1e-12 here)."""
    import numpy as np

    x, w = np.polynomial.hermite_e.hermegauss(120)
    return float(np.sum(w / (1 + np.exp(-(center + spread * x)))) / math.sqrt(2 * math.pi))


@functools.cache
def center_for(share: float, spread: float) -> float:
    """The log-odds center whose long-run share is ``share`` (bisection)."""
    lo, hi = -10.0, 10.0
    for _ in range(200):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if mean_share(mid, spread) < share else (lo, mid)
    return (lo + hi) / 2


def _spread(sd: dict[str, float]) -> float:
    return math.sqrt(sd["day"] ** 2 + sd["bus"] ** 2 + sd["trip"] ** 2)


def simulate_window(rng: Any, n_days: int, sd: dict[str, float]) -> list[tuple]:
    """Rows (day, trip, bus, day type, observed, on time)."""
    import numpy as np

    rows = []
    for k in range(n_days):
        sd_date = (START + timedelta(days=k)).isoformat()
        kind = day_type(sd_date)
        buses, per_bus, _ = SHAPE[kind]
        sizes = np.array(sorted(DEPARTURES))
        weights = np.array([DEPARTURES[k] for k in sizes], dtype=float)
        deps = rng.choice(sizes, size=(buses, per_bus), p=weights / weights.sum())
        base = center_for(SHARE[kind], _spread(sd)) + rng.normal(0, sd["day"])
        bus_eff = rng.normal(0, sd["bus"], buses)
        trip_eff = rng.normal(0, sd["trip"], (buses, per_bus))
        p = 1 / (1 + np.exp(-(base + bus_eff[:, None] + trip_eff)))
        on = rng.binomial(deps, p)
        for b in range(buses):
            for t in range(per_bus):
                rows.append((sd_date, f"{b}-{t}", f"bus{b}", kind, int(deps[b, t]), int(on[b, t])))
    return rows


def truth(n_days: int, sd: dict[str, float]) -> float:
    """The long-run share for the window's mix of day types (every departure
    weighs the same, as every trip has as many). The centers are set so that
    each day type's long-run share is ``SHARE``."""
    num = den = 0.0
    for kind in ("weekday", "weekend"):
        days = sum(day_type((START + timedelta(days=k)).isoformat()) == kind for k in range(n_days))
        buses, per_bus, deps = SHAPE[kind]
        weight = days * buses * per_bus * deps
        num += weight * mean_share(center_for(SHARE[kind], _spread(sd)), _spread(sd))
        den += weight
    return num / den


def ranges(rows: list[tuple]) -> dict[str, dict[str, Any] | None]:
    return {
        "trip": block_interval(((d, t), k, o, n) for d, t, _, k, o, n in rows),
        "bus_day": block_interval(((d, b), k, o, n) for d, _, b, k, o, n in rows),
        "day": block_interval((d, k, o, n) for d, _, _, k, o, n in rows),
        "day_all_mixed": block_interval(((d, k, o, n) for d, _, _, k, o, n in rows), False),
    }


def coverage(n_days: int, sims: int, sd: dict[str, float], seed: int) -> dict[str, Any]:
    import numpy as np

    rng = np.random.default_rng(seed)
    true = truth(n_days, sd)
    hits: dict[str, int] = {}
    widths: dict[str, list[float]] = {}
    for _ in range(sims):
        found = ranges(simulate_window(rng, n_days, sd))
        bd, day = found["bus_day"], found["day"]
        assert bd is not None and day is not None
        # The recommendation: whichever of the two grouped ranges is wider.
        found["wider_of_bus_day_and_day"] = max(bd, day, key=lambda r: r["high"] - r["low"])
        for level, r in found.items():
            assert r is not None
            hits[level] = hits.get(level, 0) + (r["low"] <= true <= r["high"])
            widths.setdefault(level, []).append(r["high"] - r["low"])
    return {
        "days": n_days,
        "sims": sims,
        "truth": round(true, 4),
        "coverage": {k: round(v / sims, 3) for k, v in hits.items()},
        "median_width_points": {k: round(100 * float(np.median(v)), 2) for k, v in widths.items()},
        "binomial_sd_of_coverage": round(math.sqrt(0.95 * 0.05 / sims), 3),
    }


def real_spread(data: Path) -> dict[str, Any]:
    """The real window's day shares by day type, and its published ranges."""
    head = json.loads((data / "ontime" / "headline.json").read_text(encoding="utf-8"))
    out: dict[str, Any] = {"days": {}, "published": head["current"].get("interval_by_cluster")}
    for f in sorted((data / "ontime" / "days").glob("*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        if (
            d.get("service_expected", True)
            and head["first_service_date"] <= d["service_date"] <= head["last_service_date"]
        ):
            out["days"][d["service_date"]] = round(d["on_time"] / d["observed"], 4)
    # The first day is partial (collection began at 1:24 PM Pacific).
    full = {k: v for k, v in out["days"].items() if k != head["first_service_date"]}
    out["weekday_share_sd_full_days"] = _weekday_sd(full)
    return out


def _weekday_sd(shares: dict[str, float]) -> float:
    import numpy as np

    vals = [v for d, v in shares.items() if day_type(d) == "weekday"]
    return round(float(np.std(vals, ddof=1)), 4)


def sim_spread(n_days: int, sd: dict[str, float], seed: int) -> dict[str, Any]:
    """Over 20 made-up windows: the spread of weekday shares from day to day,
    and each range's squared width over the trip range's (about its design
    effect), to compare with the real window."""
    import numpy as np

    rng = np.random.default_rng(seed)
    out: dict[str, list[float]] = {}
    for _ in range(20):
        rows = simulate_window(rng, n_days, sd)
        r = ranges(rows)
        base = (r["trip"]["high"] - r["trip"]["low"]) ** 2  # type: ignore[index]
        for level in ("bus_day", "day"):
            w = (r[level]["high"] - r[level]["low"]) ** 2  # type: ignore[index]
            out.setdefault(level, []).append(w / base)
        days: dict[str, list[int]] = {}
        for d, _, _, _, o, n in rows:
            acc = days.setdefault(d, [0, 0])
            acc[0] += o
            acc[1] += n
        out.setdefault("weekday_share_sd", []).append(
            _weekday_sd({d: v[1] / v[0] for d, v in days.items()})
        )
    return {k: round(float(np.mean(v)), 4) for k, v in out.items()}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Check how often each range holds the truth.")
    ap.add_argument("--sims", type=int, default=400)
    ap.add_argument("--days", type=int, nargs="+", default=[14, 28])
    ap.add_argument("--sd-day", type=float, default=0.20)
    ap.add_argument("--sd-bus", type=float, default=1.5)
    ap.add_argument("--sd-trip", type=float, default=2.4)
    ap.add_argument("--seed", type=int, default=20261204)
    ap.add_argument("--data", type=Path, help="a data branch, to compare with the real days")
    ap.add_argument("--out", type=Path, help="write the results as JSON")
    ap.add_argument("--only", help="run one scenario (by name) instead of all three")
    args = ap.parse_args(argv)
    sd = {"day": args.sd_day, "bus": args.sd_bus, "trip": args.sd_trip}
    result: dict[str, Any] = {"model": {"sd_log_odds": sd, "shape": SHAPE, "share": SHARE}}
    if args.data:
        result["real"] = real_spread(args.data)
        result["made_up_14_days"] = sim_spread(14, sd, args.seed)
    scenarios = {
        # Set to match the real window through December 3, 2026, whose ranges
        # are 2.13, 3.83 and 4.19 points wide (trip within day type,
        # bus-day, day).
        "like_the_real_days": sd,
        # Good and bad days matter more than they seem to so far.
        "stronger_day_swings": {**sd, "day": 0.35},
        # Nothing moves together: every range should cover about 95%.
        "independent": {"day": 0.0, "bus": 0.0, "trip": args.sd_trip},
    }
    for i, (name, s) in enumerate(scenarios.items()):
        if args.only and name != args.only:
            continue
        result[name] = {
            "sd_log_odds": s,
            "windows": [coverage(n, args.sims, s, args.seed + 1000 * i + n) for n in args.days],
        }
    text = json.dumps(result, indent=1)
    print(text)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
