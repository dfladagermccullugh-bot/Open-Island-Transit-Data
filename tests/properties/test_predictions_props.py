"""Properties of the prediction scores (``pipeline/predictions.py``): a
prediction equal to the time the bus left misses by 0, and moving every
prediction later by k seconds moves the median error by k the other way."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from hypothesis import given, settings
from hypothesis import strategies as st

from pipeline import predictions as p
from pipeline.invariants import predictions_day_problems

BASE = datetime(2026, 12, 9, 16, 0, tzinfo=UTC)


def _inputs(minutes: list[float], shift_s: float):
    events, runs = [], []
    for k, m in enumerate(minutes):
        t = BASE + timedelta(minutes=m)
        events.append({
            "trip_id": f"T{k}", "route_id": "R", "stop_id": "S", "stop_sequence": 2,
            "vehicle_key": f"B{k % 3}", "is_first_stop": False, "is_last_stop": False,
            "is_timepoint": True, "scheduled_arrival": t, "scheduled_departure": t,
            "arrival_time": t, "departure_time": t,
            "arrival_status": "observed", "departure_status": "observed",
        })  # fmt: skip
        predicted = t + timedelta(seconds=shift_s)
        runs.append({"trip_id": f"T{k}", "stop_sequence": 2, "arrival_time": predicted,
                     "departure_time": predicted, "first_requested_at": t - timedelta(hours=2),
                     "last_requested_at": t})  # fmt: skip
    tracks = [{"trip_id": f"T{k}", "route_id": "R", "position_reports": 5, "reports_relay": 0,
               "stale_trip_id_check": None, "scheduled_start": BASE, "scheduled_end": BASE}
              for k in range(len(minutes))]  # fmt: skip
    od = {"canceled": {"trip_ids": []}, "routes": {}, "by_route_stop": {}, "service_expected": True}
    return events, runs, tracks, od


times = st.lists(st.integers(0, 600), min_size=1, max_size=12, unique=True)


@settings(max_examples=60, deadline=None)
@given(times)
def test_a_prediction_equal_to_the_actual_time_misses_by_zero(minutes):
    day = p.score_day("2026-12-09", *_inputs([float(m) for m in minutes], 0.0))
    assert predictions_day_problems(day) == []
    for name in p.BAND_NAMES:
        b = day["by_band"][name]
        assert b["n"] == b["slots"] == len(minutes) * p.BAND_WIDTH[name]
        assert b["within_1min"] == b["n"] and b["predicted_late_over_1min"] == 0
        assert b["median_s"] == 0.0
        assert p.hist_quantile(b["hist"], 0.5) == 0.0


@settings(max_examples=60, deadline=None)
@given(times, st.integers(-900, 900))
def test_moving_every_prediction_moves_the_median_the_other_way(minutes, k):
    day = p.score_day("2026-12-09", *_inputs([float(m) for m in minutes], float(k)))
    for name in p.BAND_NAMES:
        b = day["by_band"][name]
        assert b["median_s"] == float(-k)
        # The half-minute histogram is within half a bin of it.
        assert abs(p.hist_quantile(b["hist"], 0.5) + k) <= p.BIN_S / 2
