"""The error budget (plan of December 10, session 3; EB4): six sources of error
side by side, each with its own window, never added together."""

from pipeline import error_budget as eb

CURRENT = {
    "on_time_share_of_observed": 0.7422,
    "scheduled": 40791,
    "observed": 37417,
    "interval_by_cluster": {
        "trip": {"low": 0.7327, "high": 0.7513, "design_effect": 1.0},
        "bus_day": {"low": 0.7244, "high": 0.7593, "design_effect": 3.35},
        "day": {"low": 0.7257, "high": 0.7609, "design_effect": 3.48},
    },
    "untimed": {"departures": 3374, "by_reason": {"gap": 1427, "no_reports": 769}},
    "bounds": {"low": 0.6808, "high": 0.7635},
    "adjusted": {"value": 0.7379, "shown": True},
}
WINDOW = [
    {
        "service_date": "2026-12-07",
        "on_request": {"timepoint_events_left_out": 50},
        "canceled": {"trip_ids": ["a"], "timepoint_events_left_out": 4},
    },
    {
        "service_date": "2026-12-08",
        "on_request": {"timepoint_events_left_out": 55},
        "canceled": {"trip_ids": [], "timepoint_events_left_out": 0},
    },
]


def _q(day, scheduled, seen):
    return {
        "service_date": day,
        "coverage": {"scheduled_trips": scheduled, "observed_scheduled_trips": seen},
    }


QUALITY = [_q("2026-12-07", 340, 330), _q("2026-12-08", 341, 326), _q("2026-12-06", 999, 0)]
SENSITIVITY = {
    "first_service_date": "2026-11-19",
    "last_service_date": "2026-12-08",
    "service_days": 19,
    "sensitivity": {
        "variants": {
            "control": {"on_time_share": 0.7422},
            "departure distance 30 m": {"on_time_share": 0.7374},
            "departure distance 50 m": {"on_time_share": 0.7439},
        },
        "clock_shifts_s": {
            "-30": {"on_time_share": 0.768},
            "-15": {"on_time_share": 0.7556},
            "0": {"on_time_share": 0.7422},
            "15": {"on_time_share": 0.7257},
            "30": {"on_time_share": 0.7073},
        },
        "interpolation_bounds": {"low_share": 0.7248, "high_share": 0.7555, "spans_widened": 370},
    },
    "arrival_recount": {
        "rules": {
            "ours": {"on_time_share": 0.7422},
            "arrival": {"on_time_share": 0.6958},
            "arrival_first_by_departure": {"on_time_share": 0.7104},
            "arrival_early_ok": {"on_time_share": 0.759},
        },
    },
}
FIELD = {"overall": {"n": 5, "mae_s": 3.8, "bias_s": 3.8}}
REPRODUCE = {"ran_at": "2026-12-06T21:24:09+00:00", "days_compared": 3, "all_identical": True}


def build(**kw):
    args = {
        "current": CURRENT,
        "window": WINDOW,
        "quality": QUALITY,
        "sensitivity": SENSITIVITY,
        "field": FIELD,
        "reproduce": REPRODUCE,
    } | kw
    return eb.build(**args)


def test_the_six_sources_are_listed_in_order_and_never_added():
    b = build()
    assert list(b["sources"]) == list(eb.SOURCES)
    assert b["headline"] == 0.7422
    assert "total" not in b and all("total" not in s for s in b["sources"].values())


def test_chance_spans_the_three_ranges():
    s = build()["sources"]["sampling"]
    assert (s["low"], s["high"]) == (0.7244, 0.7609)
    assert s["design_effect_max"] == 3.48 and s["ranges"]["bus_day"]["low"] == 0.7244


def test_untimed_departures_give_the_hard_limits_of_scheduled_departures():
    s = build()["sources"]["nonresponse"]
    assert (s["low"], s["high"], s["base"]) == (0.6808, 0.7635, "scheduled")
    assert s["untimed"] == 3374 and s["by_reason"]["gap"] == 1427 and s["adjusted"] == 0.7379


def test_measurement_and_rules_come_from_the_rule_tests_with_their_own_window():
    src = build()["sources"]
    m, r = src["measurement"], src["specification"]
    assert (m["low"], m["high"]) == (0.7248, 0.7555)
    assert m["clock_15s"] == {"low": 0.7257, "high": 0.7556}
    assert m["clock_30s"] == {"low": 0.7073, "high": 0.768}
    assert m["field_check"] == {"n": 5, "mae_s": 3.8, "bias_s": 3.8}
    assert (
        m["window"]
        == r["window"]
        == {
            "first_service_date": "2026-11-19",
            "last_service_date": "2026-12-08",
            "service_days": 19,
        }
    )
    assert (r["low"], r["high"], r["rules_tested"]) == (0.7374, 0.7439, 3)
    assert r["arrival"] == {
        "low": 0.6958,
        "high": 0.759,
        "by_rule": {
            "arrival": 0.6958,
            "arrival_first_by_departure": 0.7104,
            "arrival_early_ok": 0.759,
        },
    }


def test_coverage_counts_come_from_the_window_only():
    c = build()["sources"]["coverage"]
    assert c == {
        "trips_scheduled": 681,
        "trips_not_seen": 25,
        "on_request_excluded": 105,
        "canceled_in_feed": 1,
        "canceled_departures_excluded": 4,
        "window": {
            "first_service_date": "2026-12-07",
            "last_service_date": "2026-12-08",
            "service_days": 2,
        },
    }


def test_processing_is_the_last_weekly_rebuild():
    p = build()["sources"]["processing"]
    assert p == {"rebuilt_on": "2026-12-06", "days_compared": 3, "all_identical": True}


def test_a_missing_input_leaves_its_source_empty_not_guessed():
    src = build(sensitivity=None, field=None, reproduce=None)["sources"]
    assert src["measurement"] is None and src["specification"] is None
    assert src["processing"] is None and src["sampling"] is not None
    assert build(field=None)["sources"]["measurement"]["field_check"] is None
