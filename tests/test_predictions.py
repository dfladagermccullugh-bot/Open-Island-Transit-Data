"""Prediction accuracy (``pipeline/predictions.py``, session 4 of the plan of
December 10): the prediction in force at each whole minute before a timed
departure, scored against the time our on-time figures use."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from pipeline import predictions as p
from pipeline.invariants import predictions_day_problems

DAY = "2026-12-09"  # a Wednesday
BASE = datetime(2026, 12, 9, 16, 0, tzinfo=UTC)  # 8:00 AM Pacific


def at(minute: float) -> datetime:
    return BASE + timedelta(minutes=minute)


def event(
    trip="A",
    seq=2,
    minute=60.0,
    sched=None,
    *,
    stop="S2",
    route="R1",
    bus="17001",
    last=False,
    timepoint=True,
    status="observed",
):
    sched = minute if sched is None else sched
    actual = None if status != "observed" else at(minute)
    return {
        "trip_id": trip,
        "route_id": route,
        "stop_id": stop,
        "stop_sequence": seq,
        "vehicle_key": bus,
        "is_first_stop": seq == 1,
        "is_last_stop": last,
        "is_timepoint": timepoint,
        "scheduled_arrival": at(sched),
        "scheduled_departure": at(sched),
        "arrival_time": actual if last else (at(minute - 0.5) if actual else None),
        "departure_time": None if last else actual,
        "arrival_status": status,
        "departure_status": "not_applicable" if last else status,
    }


def run(trip="A", seq=2, predicted=58.0, start=0.0, end=59.6, arrival=None):
    return {
        "trip_id": trip,
        "stop_sequence": seq,
        "arrival_time": at(predicted if arrival is None else arrival),
        "departure_time": at(predicted),
        "first_requested_at": at(start),
        "last_requested_at": at(end),
    }


def track(trip, reports=10, relay=0, check=None, route="R1"):
    return {
        "trip_id": trip,
        "route_id": route,
        "scheduled_start": at(0),
        "scheduled_end": at(90),
        "position_reports": reports,
        "reports_relay": relay,
        "stale_trip_id_check": check,
    }


def ontime_day(canceled=(), expected=True):
    return {
        "service_date": DAY,
        "service_expected": expected,
        "canceled": {"trip_ids": list(canceled)},
        "routes": {
            "R1": {"short_name": "1", "long_name": "One"},
            "R2": {"short_name": "2", "long_name": "Two"},
        },
        "by_route_stop": {
            "R1": {"S2": {"name": "Stop Two"}, "S3": {"name": "Stop Three"}},
            "R2": {"S9": {"name": "Stop Nine"}},
        },
    }


def score(events, runs, tracks=(), od=None):
    tracks = list(tracks) or [track(t) for t in sorted({e["trip_id"] for e in events})]
    return p.score_day(DAY, events, runs, tracks, od or ontime_day())


@pytest.mark.parametrize(
    "minute,band",
    [
        (0, None),
        (1, "1-2"),
        (2, "1-2"),
        (3, "3-5"),
        (5, "3-5"),
        (6, "6-10"),
        (10, "6-10"),
        (11, "11-20"),
        (20, "11-20"),
        (21, "21-30"),
        (30, "21-30"),
        (31, "31-60"),
        (60, "31-60"),
        (61, None),
    ],
)
def test_band_edges(minute, band):
    assert p.band_of(minute) == band


def test_every_minute_ahead_scores_the_prediction_in_force():
    day = score([event(minute=60)], [run(predicted=58, start=0, end=59.6)])
    b = day["by_band"]
    assert day["departures_timed"] == 1
    assert [b[k]["slots"] for k in p.BAND_NAMES] == [2, 3, 5, 10, 10, 30]
    assert all(b[k]["n"] == b[k]["slots"] for k in p.BAND_NAMES)
    # error = actual - predicted: the bus left 2 minutes after the prediction.
    assert b["3-5"]["median_s"] == 120.0
    assert b["3-5"]["within_1min"] == 0 and b["3-5"]["predicted_late_over_1min"] == 0


def test_a_run_stops_being_in_force_30_seconds_after_it_was_last_seen():
    runs = [run(predicted=58, start=0, end=40), run(predicted=59, start=50, end=59.6)]
    b = score([event(minute=60)], runs)["by_band"]
    # Minutes ahead 11 to 19 fall at minutes 41 to 49: the first run ended at
    # 40 (+30 s), the second starts at 50. Minute 20 ahead is minute 40.
    assert b["11-20"]["n"] == 1 and b["11-20"]["slots"] == 10
    assert b["6-10"]["n"] == 5 and b["6-10"]["median_s"] == 60.0
    assert b["21-30"]["n"] == 10 and b["21-30"]["median_s"] == 120.0


def test_no_prediction_before_the_first_run():
    b = score([event(minute=60)], [run(start=30, end=59.6)])["by_band"]
    assert b["31-60"]["n"] == 0 and b["21-30"]["n"] == 10


def test_the_last_stop_is_scored_by_arrival():
    ev = event(seq=9, stop="S3", minute=60, last=True)
    b = score([ev], [run(seq=9, predicted=50, arrival=59, start=0, end=59.6)])["by_band"]
    assert b["1-2"]["median_s"] == 60.0  # 60 - 59, the predicted arrival


def test_untimed_on_request_canceled_and_other_stops_are_left_out():
    events = [
        event("A", minute=60),
        event("B", minute=60, status="gap"),
        event("C", minute=60, status="on_request"),
        event("D", minute=60),
        event("E", minute=60, timepoint=False),
    ]
    runs = [run(t, predicted=60) for t in "ABCDE"]
    day = score(events, runs, od=ontime_day(canceled=["D"]))
    assert day["departures_timed"] == 1
    assert day["by_band"]["1-2"]["n"] == 2


def test_a_prediction_for_another_day_is_counted_apart():
    runs = [run(predicted=60 + 24 * 60)]
    b = score([event(minute=60)], runs)["by_band"]["3-5"]
    assert b["n"] == 0 and b["other_day"] == 3 and b["slots"] == 3


def test_closer_than_the_timetable_and_ties():
    # Scheduled 2 minutes before the bus left.
    closer = score([event(minute=60, sched=58)], [run(predicted=59)])["by_band"]["1-2"]
    tie = score([event(minute=60, sched=58)], [run(predicted=62)])["by_band"]["1-2"]
    assert closer["beats_timetable"] == 2 and closer["ties_timetable"] == 0
    assert tie["beats_timetable"] == 0 and tie["ties_timetable"] == 2


def test_an_app_time_too_late_and_whether_the_bus_was_early_too():
    # The app said 61:30; the bus left at 60:00. On time by the timetable
    # (scheduled 60:00), so the app was wrong, not the bus.
    on_time = score([event(minute=60)], [run(predicted=61.5)])["by_band"]["1-2"]
    assert on_time["predicted_late_over_1min"] == 2 and on_time["bus_early_too"] == 0
    # Scheduled 63:00: the bus also left 3 minutes early by the timetable.
    early = score([event(minute=60, sched=63)], [run(predicted=61.5)])["by_band"]["1-2"]
    assert early["predicted_late_over_1min"] == 2 and early["bus_early_too"] == 2
    # The bus left 3 minutes early and the app said so: not counted.
    right = score([event(minute=60, sched=63)], [run(predicted=60)])["by_band"]["1-2"]
    assert right["predicted_late_over_1min"] == 0 and right["bus_early_too"] == 0


def test_a_bus_that_leaves_before_the_prediction():
    b = score([event(minute=60)], [run(predicted=61.5)])["by_band"]["1-2"]
    assert b["predicted_late_over_1min"] == 2 and b["median_s"] == -90.0
    within = score([event(minute=60)], [run(predicted=61)])["by_band"]["1-2"]
    assert within["predicted_late_over_1min"] == 0 and within["within_1min"] == 2


def test_predicted_never_seen():
    events = [
        event("A", minute=60),
        event("B", minute=60, status="no_reports"),
        event("C", minute=60, status="no_reports"),
        event("D", minute=60, status="gap"),
    ]
    runs = [run(t) for t in ("A", "B", "C", "D", "X")]
    tracks = [
        track("A"),
        track("B", reports=0, check="not_reporting"),
        track("C", reports=0, check="timed"),
        track("D", reports=0),
    ]
    ph = score(events, runs, tracks, ontime_day(canceled=["D"]))["phantom"]
    assert ph["trips_with_predictions"] == 3  # A, B, C: scheduled and not canceled
    assert ph["phantom_trips"] == 1 and [t["trip_id"] for t in ph["trips"]] == ["B"]
    assert ph["trips"][0]["first_predicted"] == "08:00"
    assert ph["predicted_not_in_schedule"] == 1  # X


def test_counts_add_up_in_every_breakdown():
    events = [
        event("A", 2, 50, stop="S2", bus="17001"),  # 8:50 AM
        event("A", 3, 75, stop="S3", bus="17001"),
        event("B", 2, 200, route="R2", stop="S9", bus="17002"),
        event("F", 2, 640, stop="S2", bus=""),  # no bus: its own block
    ]
    runs = [
        run("A", 2, 51, 0, 49.9),
        run("A", 3, 74, 10, 74.9),
        run("B", 2, 190, 150, 199.9),
        run("F", 2, 642, 600, 639.9),
    ]
    day = score(events, runs)
    assert predictions_day_problems(day) == []
    assert set(day["by_route"]) == {"R1", "R2"}
    assert day["by_stop"]["S2"]["name"] == "Stop Two"
    assert set(day["by_hour"]) == {"morning", "midday", "evening"}
    on_schedule = [2, 2, 0, 0, 0, 0, 0, 0]  # COUNTS order; the timetable wins
    assert day["by_route"]["R2"]["by_band"]["1-2"] == on_schedule
    broken = {**day, "by_band": {**day["by_band"], "1-2": {**day["by_band"]["1-2"], "n": 99}}}
    assert predictions_day_problems(broken)
    hist = day["by_band"]["3-5"]["hist"]
    lost = {
        **day,
        "by_band": {
            **day["by_band"],
            "3-5": {**day["by_band"]["3-5"], "hist": [hist[0], *hist[2:]]},
        },
    }
    assert predictions_day_problems(lost) == [
        "predictions 2026-12-09 3-5: the histogram does not hold the 12 scored"
    ]


def test_quantile_from_the_half_minute_histogram():
    assert p.hist_quantile([0, 10], 0.5) == 0.0
    assert p.hist_quantile([4, 1, 0, 1], 0.5) == 135.0  # the top of bin 4
    assert p.hist_quantile([], 0.5) is None
    assert p.dense({-2: 1, 1: 3}) == [-2, 1, 0, 0, 3] and p.sparse([-2, 1, 0, 0, 3]) == {
        -2: 1,
        1: 3,
    }


def _day(date, n_bus=3, err=120.0, expected=True):
    events = [event(f"T{k}", 2, 60 + 30 * k, bus=f"1700{k}") for k in range(n_bus)]
    runs = [
        run(f"T{k}", 2, 60 + 30 * k - err / 60, 30 * k, 60 + 30 * k - 0.4) for k in range(n_bus)
    ]
    d = score(events, runs, od=ontime_day(expected=expected))
    return {**d, "service_date": date, "service_expected": expected}


def test_the_summary_pools_service_days_and_gives_ranges():
    days = [_day("2026-12-08"), _day("2026-12-09", err=60.0), _day("2026-12-10", expected=False)]
    s = p.summary(days)
    assert s["window"]["days"] == 2 and s["window"]["last"] == "2026-12-09"
    assert s["window"]["days_without_service"] == ["2026-12-10"]
    b = s["by_band"]["3-5"]
    assert b["n"] == 18 and b["slots"] == 18 and b["available_share"] == 1.0
    assert b["median_s"] == 75.0  # half at 60 s (bin 45-75 s), half at 120 s
    assert b["within_1min_share"] == 0.5
    assert b["within_1min_interval95"]["blocks"] == 2  # whole days
    assert b["median_interval95"]["low"] <= b["median_s"] <= b["median_interval95"]["high"]
    assert [d["service_date"] for d in s["daily"]] == ["2026-12-08", "2026-12-09"]
    assert s["by_route"]["R1"]["short_name"] == "1"
    assert s["by_route"]["R1"]["by_band"]["3-5"] == [18, 18, 0, 9, 0, 0, 0, 0]  # COUNTS order
    assert s["by_day_type"]["weekday"]["3-5"]["n"] == 18


def test_the_summary_before_the_first_day():
    s = p.summary([])
    assert s["window"]["days"] == 0 and s["by_band"] == {}
    assert s == p.empty_summary()
