"""Rule sensitivity (EB3): ``pipeline/events/params.py`` and ``scripts/sensitivity.py``."""

import importlib.util
from datetime import datetime
from pathlib import Path

import pytest

from pipeline.events import infer, validate
from pipeline.events.ontime import summarize
from pipeline.events.params import infer_params
from pipeline.quality import quiet, roads
from tests.test_continuity import STOPS, run, two_trips_zip
from tests.test_events import DAY

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("sensitivity", ROOT / "scripts" / "sensitivity.py")
assert spec and spec.loader
sens = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sens)

START = datetime(2026, 1, 1).astimezone()
KEYS = {("R1", "*", s) for s, _ in STOPS}


def day(reports=None):
    contents = two_trips_zip()
    reports = reports if reports is not None else run(0, "T1") + run(1800, "T2")
    events, _ = infer.infer_day(DAY, contents, reports, KEYS)
    return events, reports


# --- infer_params ------------------------------------------------------------------


def test_overrides_reach_infer_and_every_copy_then_go_back():
    with infer_params(STOP_RADIUS_M=50.0, MAX_GAP_S=90.0, NEAR_STOP_M=75.0):
        assert infer.STOP_RADIUS_M == 50.0 and validate.STOP_RADIUS_M == 50.0
        assert infer.MAX_GAP_S == 90.0 and quiet.MAX_GAP_S == 90.0
        assert roads.MAX_GAP_S == 90.0 and roads.PAIR_S == 90.0
        assert roads.PARAMS["pair_s"] == 90.0 and roads.PARAMS["stop_near_m"] == 75.0
        assert infer.NEAR_STOP_M == 75.0 and roads.STOP_NEAR_M == 75.0
    assert infer.STOP_RADIUS_M == 40.0 and validate.STOP_RADIUS_M == 40.0
    assert infer.MAX_GAP_S == quiet.MAX_GAP_S == roads.PAIR_S == roads.PARAMS["pair_s"] == 120.0
    assert infer.NEAR_STOP_M == roads.STOP_NEAR_M == roads.PARAMS["stop_near_m"] == 100.0


def test_constants_are_restored_after_an_exception():
    with pytest.raises(RuntimeError), infer_params(TERMINAL_RADIUS_M=150.0):
        assert infer.TERMINAL_RADIUS_M == 150.0
        raise RuntimeError("boom")
    assert infer.TERMINAL_RADIUS_M == 100.0


@pytest.mark.parametrize("name", ["STOP_PASS_M", "MAX_STOP_OFFSET_M", "UNPLACED_COST_M"])
def test_cached_placement_constants_are_refused(name):
    with pytest.raises(ValueError, match="cached"), infer_params(**{name: 1.0}):
        pass


def test_unknown_names_are_refused():
    with pytest.raises(ValueError, match="not an inference constant"), infer_params(FOO=1.0):
        pass
    assert infer.STOP_RADIUS_M == 40.0


def test_no_override_is_the_published_rule():
    plain, reports = day()
    with infer_params():
        again, _ = day(reports)
    assert again == plain


def test_an_override_changes_the_times_it_should():
    plain, reports = day()
    with infer_params(STOP_RADIUS_M=50.0):
        wider, _ = day(reports)
    middle = [
        (a, b) for a, b in zip(plain, wider, strict=True)
        if a["departure_time"] and not a["is_first_stop"] and not a["is_last_stop"]
    ]  # fmt: skip
    assert middle
    # 10 m further at 10 m/s: one second later.
    assert all((b["departure_time"] - a["departure_time"]).total_seconds() == 1.0
               for a, b in middle)  # fmt: skip


# --- counting --------------------------------------------------------------------


def test_counted_events_are_the_ones_summarize_counts():
    events, _ = day()
    s = summarize(events, START, {}, {"T2"})
    rows = list(sens.counted(events, START, {"T2"}))
    assert len(rows) == s["scheduled"]
    assert sum(dev is not None for _, _, dev in rows) == s["observed"]
    assert sens.shifted(rows, 0) == s["on_time"]


def test_a_clock_shift_moves_departures_across_the_limit():
    events, _ = day()
    rows = list(sens.counted(events, START, set()))
    on_time = sens.shifted(rows, 0)
    assert sens.shifted(rows, 3600) == 0
    # An hour early is early, except at a last stop, where an early arrival is on time.
    lasts = sum(e["is_last_stop"] and dev is not None for e, _, dev in rows)
    assert sens.shifted(rows, -3600) == lasts
    assert on_time >= lasts


def test_bounds_with_no_gap_equal_the_count():
    events, _ = day()
    for e in events:
        e["departure_gap_s"] = 0.0 if e["departure_time"] else e["departure_gap_s"]
        e["arrival_gap_s"] = 0.0 if e["arrival_time"] else e["arrival_gap_s"]
    rows = list(sens.counted(events, START, set()))
    b = sens.bounds(rows, {})
    assert b["surely_on_time"] == b["possibly_on_time"] == sens.shifted(rows, 0)


def test_spans_are_found_among_the_bus_reports():
    events, reports = day()
    times = sens.report_times(reports)
    timed = [e for e in events if e["departure_time"] and e["departure_gap_s"]]
    assert timed
    for e in timed:
        t0, t1, exact = sens.span(e, times)
        assert exact
        assert t0 <= e["departure_time"].timestamp() <= t1
        assert t1 - t0 == pytest.approx(e["departure_gap_s"])


def test_a_span_not_among_the_reports_is_widened():
    events, _ = day()
    e = next(e for e in events if e["departure_time"] and e["departure_gap_s"])
    t = e["departure_time"].timestamp()
    assert sens.span(e, {}) == (t - e["departure_gap_s"], t + e["departure_gap_s"], False)


def test_bounds_hold_the_count_between_them():
    events, reports = day()
    rows = list(sens.counted(events, START, set()))
    b = sens.bounds(rows, sens.report_times(reports))
    assert b["surely_on_time"] <= sens.shifted(rows, 0) <= b["possibly_on_time"]
    assert b["spans_widened"] == 0


def test_the_report_puts_variants_next_to_the_control():
    def v(observed, on_time):
        return {"scheduled": 10, "observed": observed, "on_time": on_time, "early": 0,
                "late": observed - on_time, "untimed": {"gap": 10 - observed},
                "on_request_left_out": 0}  # fmt: skip

    days = [
        {"service_date": "2026-12-01", "variants": {"control": v(8, 6), "report gap 90 s": v(7, 6)},
         "shifts": {"-30": 5, "0": 6}, "bounds": {"surely_on_time": 5, "possibly_on_time": 7,
                                                  "spans_exact": 8, "spans_widened": 0}},
    ]  # fmt: skip
    r = sens.report(days)
    assert r["variants"]["control"]["on_time_share"] == 0.75
    assert r["variants"]["report gap 90 s"]["change_points"] == pytest.approx(10.71)
    assert r["interpolation_bounds"]["low_share"] == 0.625
    assert r["clock_shifts_s"]["0"]["on_time"] == 6
    assert "| control | 8 | 6 | 75.00% | +0.00 | 2 |" in sens.markdown(r)
