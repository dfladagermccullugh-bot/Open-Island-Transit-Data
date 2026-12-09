"""Our departures recounted by arrival at timepoints (``scripts/arrival_recount.py``)."""

import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

from pipeline.events.ontime import summarize
from tests.test_sensitivity import START, day

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "arrival_recount", ROOT / "scripts" / "arrival_recount.py"
)
assert spec and spec.loader
ar = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ar)

T = datetime(2026, 12, 4, 16, 0, tzinfo=UTC)


def ev(seq, arr_dev=None, dep_dev=None, first=False, last=False, trip="A", status=None):
    """One timepoint event; deviations in seconds, None for untimed."""
    sched = T + timedelta(minutes=10 * seq)
    untimed = status or "gap"
    return {
        "trip_id": trip, "route_id": "R", "stop_id": f"S{seq}", "stop_sequence": seq,
        "is_timepoint": True, "is_first_stop": first, "is_last_stop": last,
        "scheduled_arrival": sched, "scheduled_departure": sched,
        "arrival_time": None if arr_dev is None else sched + timedelta(seconds=arr_dev),
        "departure_time": None if dep_dev is None else sched + timedelta(seconds=dep_dev),
        "arrival_status": "observed" if arr_dev is not None else untimed,
        "departure_status": "observed" if dep_dev is not None else untimed,
    }  # fmt: skip


def test_our_rule_equals_summarize():
    events, _ = day()
    s = summarize(events, START, {}, {"T2"})
    total, _ = ar.recount(events, "ours", START, {"T2"})
    assert {k: total[k] for k in ar.COUNTS} == {k: s[k] for k in ar.COUNTS}


def test_arrival_rules_counted_by_hand():
    trip = [
        ev(0, dep_dev=30, first=True),  # first stop: departs 30 s late
        ev(1, arr_dev=-90, dep_dev=10),  # arrives 90 s early, leaves on time
        ev(2, arr_dev=320, dep_dev=290),  # arrives late, leaves on time
        ev(3, arr_dev=-120, last=True),  # arrives 2 minutes early at the end
    ]
    ours, _ = ar.recount(trip, "ours", START, set())
    # Departures at 0, 1, 2 on time; the early last arrival counts as on time.
    assert (ours["scheduled"], ours["observed"], ours["on_time"]) == (4, 4, 4)
    arr, _ = ar.recount(trip, "arrival", START, set())
    # Stops 1, 2, 3 by arrival: early, late, early.
    assert (arr["scheduled"], arr["on_time"], arr["early"], arr["late"]) == (3, 0, 2, 1)
    both, _ = ar.recount(trip, "arrival_first_by_departure", START, set())
    assert (both["scheduled"], both["on_time"], both["early"], both["late"]) == (4, 1, 2, 1)
    ok, _ = ar.recount(trip, "arrival_early_ok", START, set())
    # Stops 1, 2, 3: early counts as on time; only stop 2 is late.
    assert (ok["scheduled"], ok["on_time"], ok["early"], ok["late"]) == (3, 2, 0, 1)


def test_exclusions_match_ours():
    trip = [
        ev(0, dep_dev=0, first=True),
        ev(1, status="on_request"),
        ev(2, arr_dev=0, dep_dev=0, last=True),
    ]
    other = [ev(0, dep_dev=0, first=True, trip="B"), ev(1, arr_dev=0, last=True, trip="B")]
    for rule in ar.RULES:
        total, by_route = ar.recount(trip + other, rule, START, {"B"})
        assert total["scheduled"] == (1 if rule in ("arrival", "arrival_early_ok") else 2)
        assert set(by_route) == {"R"}
    late_start = START.replace(year=2027)
    assert ar.recount(trip, "arrival", late_start, set())[0]["scheduled"] == 0


def test_untimed_arrivals_are_scored_and_untimed():
    trip = [ev(0, dep_dev=0, first=True), ev(1, dep_dev=0), ev(2, last=True)]
    arr, _ = ar.recount(trip, "arrival", START, set())
    assert (arr["scheduled"], arr["observed"]) == (2, 0)


def test_markdown_lists_every_rule():
    blk = ar.block(ar.Counter(scheduled=4, observed=3, on_time=2))
    r = {"service_days": 1, "first_service_date": "2026-12-04", "last_service_date": "2026-12-04",
         "rules": dict.fromkeys(ar.RULES, blk),
         "by_day_type": {rule: {"weekday": blk} for rule in ar.RULES}}  # fmt: skip
    text = ar.markdown(r)
    assert all(f"| {rule} | 4 | 3 | 2 | 66.67% | 66.67% | n/a |" in text for rule in ar.RULES)
