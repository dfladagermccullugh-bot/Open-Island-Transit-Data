"""The error budget of the headline on-time share (plan of December 10, 2026,
session 3; EB4 of the plan of November 30).

Six sources of error, named as in survey methodology, each measured on its
own and shown side by side. They are never added together: they measure
different things, over different windows, and some are ranges while others
are counts.

- ``sampling``: chance. The trip, bus-day and day 95% ranges of the headline
  (``pipeline/periods.py`` ``interval_by_cluster``), with the widest design
  effect. ``low`` and ``high`` span all three.
- ``nonresponse``: the untimed departures. The hard limits (``bounds``),
  which are shares of scheduled departures, not of timed ones, the untimed
  count by reason, and the adjusted share.
- ``measurement``: how each departure is timed. The interpolation bounds
  (``low`` and ``high``), the share with every tracker clock 15 and 30
  seconds off, and the field check against timings in person.
- ``specification``: the timing rules. ``low`` and ``high`` span the rule
  variants of ``scripts/sensitivity.py``; ``arrival`` gives Island Transit's
  arrival rule under its three readings (``scripts/arrival_recount.py``).
- ``coverage``: what the counts leave out by design or cannot see: trips
  that sent nothing, on-request departures excluded, trips the feed marks as
  canceled.
- ``processing``: the last weekly rebuild of published days from raw
  (``scripts/reproduce.py``).

Measurement and specification come from ``checks/sensitivity.json``, which is
run by hand; their ``window`` says which days they cover. A source whose
input is missing is null. Standard library only: the publishing gate reads it.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

SOURCES = ("sampling", "nonresponse", "measurement", "specification", "coverage", "processing")
LEVELS = ("trip", "bus_day", "day")


def _window(first: str, last: str, days: int) -> dict[str, Any]:
    return {"first_service_date": first, "last_service_date": last, "service_days": days}


def sampling(current: dict[str, Any]) -> dict[str, Any] | None:
    ranges = current.get("interval_by_cluster") or {}
    found = {k: ranges[k] for k in LEVELS if ranges.get(k)}
    if not found:
        return None
    return {
        "low": min(r["low"] for r in found.values()),
        "high": max(r["high"] for r in found.values()),
        "design_effect_max": max(r.get("design_effect") or 1.0 for r in found.values()),
        "ranges": {
            k: {"low": r["low"], "high": r["high"], "design_effect": r.get("design_effect")}
            for k, r in found.items()
        },
    }


def nonresponse(current: dict[str, Any]) -> dict[str, Any] | None:
    b, u = current.get("bounds"), current.get("untimed")
    if not b or not u:
        return None
    adj = current.get("adjusted") or {}
    return {
        "low": b["low"],
        "high": b["high"],
        "base": "scheduled",
        "untimed": u["departures"],
        "by_reason": dict(u.get("by_reason") or {}),
        "adjusted": adj.get("value") if adj.get("shown") else None,
    }


def _sens_window(s: dict[str, Any]) -> dict[str, Any]:
    return _window(s["first_service_date"], s["last_service_date"], s["service_days"])


def measurement(s: dict[str, Any] | None, field: dict[str, Any] | None) -> dict[str, Any] | None:
    if not s:
        return None
    sv = s["sensitivity"]
    shifts = {k: v["on_time_share"] for k, v in sv["clock_shifts_s"].items()}
    ib = sv["interpolation_bounds"]
    f = (field or {}).get("overall")
    return {
        "low": ib["low_share"],
        "high": ib["high_share"],
        "clock_15s": {"low": shifts["15"], "high": shifts["-15"]},
        "clock_30s": {"low": shifts["30"], "high": shifts["-30"]},
        "field_check": (
            {"n": f["n"], "mae_s": f["mae_s"], "bias_s": f["bias_s"]} if f and f.get("n") else None
        ),
        "window": _sens_window(s),
    }


def specification(s: dict[str, Any] | None) -> dict[str, Any] | None:
    if not s:
        return None
    shares = [v["on_time_share"] for v in s["sensitivity"]["variants"].values()]
    arrival = {
        k: v["on_time_share"] for k, v in s["arrival_recount"]["rules"].items() if k != "ours"
    }
    return {
        "low": min(shares),
        "high": max(shares),
        "rules_tested": len(shares),
        "arrival": {
            "low": min(arrival.values()),
            "high": max(arrival.values()),
            "by_rule": arrival,
        },
        "window": _sens_window(s),
    }


def coverage(
    window: list[dict[str, Any]], quality: Iterable[dict[str, Any]]
) -> dict[str, Any] | None:
    if not window:
        return None
    dates = {d["service_date"] for d in window}
    cov = [q["coverage"] for q in quality if q["service_date"] in dates and q.get("coverage")]
    return {
        "trips_scheduled": sum(c["scheduled_trips"] for c in cov),
        "trips_not_seen": sum(c["scheduled_trips"] - c["observed_scheduled_trips"] for c in cov),
        "on_request_excluded": sum(
            (d.get("on_request") or {}).get("timepoint_events_left_out", 0) for d in window
        ),
        "canceled_in_feed": sum(len((d.get("canceled") or {}).get("trip_ids", [])) for d in window),
        "canceled_departures_excluded": sum(
            (d.get("canceled") or {}).get("timepoint_events_left_out", 0) for d in window
        ),
        "window": _window(window[0]["service_date"], window[-1]["service_date"], len(window)),
    }


def processing(reproduce: dict[str, Any] | None) -> dict[str, Any] | None:
    if not reproduce or not reproduce.get("ran_at"):
        return None
    return {
        "rebuilt_on": reproduce["ran_at"][:10],
        "days_compared": reproduce.get("days_compared"),
        "all_identical": reproduce.get("all_identical"),
    }


def build(
    current: dict[str, Any],
    window: list[dict[str, Any]],
    quality: Iterable[dict[str, Any]],
    sensitivity: dict[str, Any] | None,
    field: dict[str, Any] | None,
    reproduce: dict[str, Any] | None,
) -> dict[str, Any]:
    """``current``: the headline's ``current`` block as computed so far;
    ``window``: its on-time day files; ``quality``: quality day files (only
    the window's days are read); the rest: the files of the same name on the
    data branch, or None."""
    return {
        "headline": current.get("on_time_share_of_observed"),
        "sources": {
            "sampling": sampling(current),
            "nonresponse": nonresponse(current),
            "measurement": measurement(sensitivity, field),
            "specification": specification(sensitivity),
            "coverage": coverage(window, quality),
            "processing": processing(reproduce),
        },
        "note": "Each source is measured on its own; they are shown side by side, never added.",
    }
