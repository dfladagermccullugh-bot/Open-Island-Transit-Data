"""EB3 of the plan of December 4, 2026: the rule-sensitivity script
(``scripts/sensitivity.py``) and the context manager that changes the
inference constants (``pipeline/events/params.py``)."""

from __future__ import annotations

import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from pipeline.events import infer
from pipeline.events.ontime import summarize
from pipeline.events.params import TUNABLE, infer_params

spec = importlib.util.spec_from_file_location(
    "sensitivity", Path(__file__).resolve().parents[1] / "scripts" / "sensitivity.py"
)
assert spec and spec.loader
sensitivity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sensitivity)

ORIGIN = datetime(2026, 11, 20, 8, 0, tzinfo=UTC)  # midnight Pacific


def ev(trip, minute, dev_s=None, gap=20.0, last=False, status=None):
    """A timepoint event ``dev_s`` seconds off its schedule (None: untimed)."""
    s = ORIGIN + timedelta(minutes=minute)
    a = s + timedelta(seconds=dev_s) if dev_s is not None else None
    return {
        "trip_id": trip,
        "route_id": "R1",
        "vehicle_key": "17462",
        "stop_id": "S1",
        "stop_sequence": 1,
        "is_timepoint": True,
        "is_first_stop": False,
        "is_last_stop": last,
        "scheduled_arrival": s,
        "scheduled_departure": s,
        "arrival_time": a,
        "departure_time": a,
        "arrival_gap_s": gap if a else None,
        "departure_gap_s": gap if a else None,
        "arrival_status": status if a is None else "observed",
        "departure_status": status if a is None else "observed",
    }


def counted(events):
    return sensitivity.counts(summarize(events, ORIGIN))


# --- infer_params -----------------------------------------------------------


def test_params_are_set_inside_and_restored_after():
    before = {n: getattr(infer, n) for n in TUNABLE}
    with infer_params(STOP_RADIUS_M=30, MAX_GAP_S=90.0) as now:
        assert infer.STOP_RADIUS_M == 30.0 and infer.MAX_GAP_S == 90.0
        assert now["TERMINAL_RADIUS_M"] == before["TERMINAL_RADIUS_M"]
    assert {n: getattr(infer, n) for n in TUNABLE} == before


def test_params_are_restored_after_an_exception():
    before = infer.NEAR_STOP_M
    with pytest.raises(RuntimeError), infer_params(NEAR_STOP_M=150):
        assert infer.NEAR_STOP_M == 150.0
        raise RuntimeError("a variant failed")
    assert before == infer.NEAR_STOP_M


@pytest.mark.parametrize("bad", [{"STOP_RADIUS": 30}, {"MAX_SPEED_MS": 10}])
def test_unknown_constants_are_refused(bad):
    with pytest.raises(KeyError), infer_params(**bad):
        pass


@pytest.mark.parametrize("value", [0, -5, True, "40"])
def test_values_must_be_positive_numbers(value):
    before = infer.STOP_RADIUS_M
    with pytest.raises(ValueError), infer_params(STOP_RADIUS_M=value):
        pass
    assert before == infer.STOP_RADIUS_M


def test_the_control_run_comes_first_and_changes_nothing():
    assert sensitivity.VARIANTS[0] == ("control", {})
    labels = [label for label, _ in sensitivity.VARIANTS]
    assert len(labels) == len(set(labels))
    for _, overrides in sensitivity.VARIANTS[1:]:
        assert len(overrides) == 1 and set(overrides) <= set(TUNABLE)


# --- clock shifts -------------------------------------------------------------


EVENTS = [
    ev("T1", 360, 0),
    ev("T1", 370, 290),  # on time, 10 s inside the late edge
    ev("T1", 380, 310),  # late, 10 s outside it
    ev("T2", 400, -50),  # on time, 10 s inside the early edge
    ev("T2", 410, -70),  # early
    ev("T2", 420, -200, last=True),  # an early arrival at a last stop is on time
    ev("T3", 430, status="gap"),
]


def test_on_request_departures_are_counted_apart():
    c = counted([*EVENTS, ev("T4", 440, status="on_request")])
    assert c["on_request_left_out"] == 1
    assert c["scheduled"] == counted(EVENTS)["scheduled"]


def test_a_zero_shift_gives_the_published_counts():
    assert counted(sensitivity.shifted(EVENTS, 0)) == counted(EVENTS)


def test_shifts_move_departures_across_the_window_edges():
    later = counted(sensitivity.shifted(EVENTS, 15))
    assert (later["on_time"], later["late"], later["early"]) == (4, 2, 0)
    earlier = counted(sensitivity.shifted(EVENTS, -15))
    assert (earlier["on_time"], earlier["late"], earlier["early"]) == (4, 0, 2)
    for c in (later, earlier):
        assert c["observed"] == counted(EVENTS)["observed"]  # no departure loses its time


def test_shifts_leave_the_input_unchanged():
    copy = [dict(e) for e in EVENTS]
    sensitivity.shifted(EVENTS, 30)
    sensitivity.bounded(EVENTS, high=True)
    assert copy == EVENTS


# --- interpolation bounds -------------------------------------------------------


def test_the_low_bound_moves_each_time_to_an_end_that_is_not_on_time():
    low = counted(sensitivity.bounded(EVENTS, high=False))
    # 290 s can be 310 s; -50 s can be -70 s; 0 s stays on time either way;
    # the last stop's early arrival stays on time at any time before 300 s.
    assert (low["on_time"], low["late"], low["early"]) == (2, 2, 2)


def test_the_high_bound_moves_each_time_to_the_nearest_on_time_point():
    high = counted(sensitivity.bounded(EVENTS, high=True))
    assert (high["on_time"], high["late"], high["early"]) == (6, 0, 0)


def test_bounds_hold_the_published_share_between_them_and_keep_the_timed_count():
    pub, low, high = (
        counted(EVENTS),
        counted(sensitivity.bounded(EVENTS, False)),
        counted(sensitivity.bounded(EVENTS, True)),
    )
    assert low["on_time"] <= pub["on_time"] <= high["on_time"]
    assert low["observed"] == pub["observed"] == high["observed"]


def test_a_gap_too_short_to_reach_the_edge_changes_nothing():
    narrow = [ev("T1", 370, 290, gap=5.0), ev("T1", 380, 310, gap=5.0)]
    for high in (False, True):
        assert counted(sensitivity.bounded(narrow, high)) == counted(narrow)


def test_a_departure_with_no_gap_is_left_where_it_is():
    e = [ev("T1", 370, 295, gap=None)]
    assert sensitivity.bounded(e, high=False)[0]["departure_time"] == e[0]["departure_time"]


# --- pooling ------------------------------------------------------------------


def _day(on_time, observed, label="control"):
    c = {"scheduled": observed + 1, "observed": observed, "on_time": on_time, "early": 0,
         "late": observed - on_time, "on_request_left_out": 0, "untimed": {"gap": 1}}  # fmt: skip
    return {label: c}


def test_pooled_shares_are_ratios_of_summed_counts_not_means_of_shares():
    days = [_day(9, 10), _day(1, 90)]
    t = sensitivity.pooled(days, lambda r: r["control"])
    assert (t["on_time"], t["observed"]) == (10, 100)
    assert t["on_time_share_of_observed"] == 0.1  # the mean of shares would be 0.455
    assert t["untimed"] == {"gap": 2}
