"""The period files (``pipeline/periods.py``) and their publishing rule (I8)."""

import json
import shutil
from datetime import date, timedelta
from pathlib import Path

from pipeline import invariants as inv
from pipeline import periods

GOLDEN = Path(__file__).resolve().parent / "golden" / "data-branch"


def day(d: date, on_time=8, late=2, service=True, timetable="2026-09-27"):
    devs = [30] * on_time + [600] * late
    block = {"scheduled": 12, "observed": on_time + late, "on_time": on_time, "early": 0,
             "late": late}  # fmt: skip
    return {
        "service_date": d.isoformat(), "service_expected": service, **block,
        "on_time_share_of_observed": round(on_time / (on_time + late), 4),
        "observed_share": round((on_time + late) / 12, 4),
        "timepoints": f"passio-x__timetable-{timetable}-abc",
        "by_hour": {"7": {**block, "deviations_s": devs}},
        "by_route_stop": {"R": {"S": {**block, "deviations_s": devs}}},
    }  # fmt: skip


def run_of(n, start=date(2026, 11, 2), **kw):
    return [day(start + timedelta(days=k), **kw) for k in range(n)]


def test_headline_waits_for_14_days_before_comparing():
    h = periods.headline(run_of(30))
    assert h["current"]["days"] == 28 and h["previous"] is None and h["change_points"] is None
    h = periods.headline(run_of(28, on_time=6, late=4) + run_of(28, start=date(2026, 11, 30)))
    assert h["previous"]["days"] == 28
    assert h["change_points"] == 20.0  # 60% then 80%


def test_headline_spans_a_timetable_change_and_skips_holidays():
    days = run_of(10) + run_of(10, start=date(2026, 11, 12), timetable="2026-12-27")
    days[5]["service_expected"] = False
    h = periods.headline(days)
    assert h["current"]["days"] == 19
    assert h["timetables"] == ["2026-09-27", "2026-12-27"]
    assert h["days_without_service"] == ["2026-11-07"]


def test_weeks_start_on_monday_and_are_marked_partial():
    p = periods.ontime_periods(run_of(10, start=date(2026, 11, 4)))  # Wednesday to Friday
    weeks = p["grains"]["week"]
    assert [w["period"] for w in weeks] == ["2026-11-02", "2026-11-09"]
    assert [w["partial"] for w in weeks] == [True, True]
    assert weeks[0]["days"] == 5 and weeks[0]["scheduled"] == 60
    assert p["grains"]["month"][0]["partial"] is True


def test_hour_medians_come_from_the_pooled_deviations():
    p = periods.ontime_periods(run_of(3))
    row = p["grains"]["hour"]["pooled"]["rows"][0]
    assert (
        row["hour"] == 7 and row["deviations_counted"] == 30 and row["deviation_s_median"] == 30.0
    )


def test_the_golden_period_files_pass_and_a_changed_headline_fails(tmp_path):
    data = tmp_path / "data-branch"
    shutil.copytree(GOLDEN, data)
    assert [p for p in inv.run(data, light_only=True).problems if p.startswith("I8")] == []
    path = data / "ontime" / "headline.json"
    h = json.loads(path.read_text())
    h["current"]["on_time"] += 1
    path.write_text(json.dumps(h))
    assert any(p.startswith("I8") for p in inv.run(data, light_only=True).problems)


def _with_trips(d, trips):
    return {**d, "by_trip": {f"T{k}": list(c) for k, c in enumerate(trips)}}


def test_the_headline_interval_resamples_whole_trips_and_repeats_exactly():
    days = [_with_trips(x, [(4, 4), (4, 0), (2, 1)] * 10) for x in run_of(10)]
    a, b = periods.trip_interval(days), periods.trip_interval(days)
    assert a == b and a["method"] == "bootstrap over trips" and a["trips"] == 300
    share = sum(c[1] for d in days for c in d["by_trip"].values()) / sum(
        c[0] for d in days for c in d["by_trip"].values())  # fmt: skip
    assert a["low"] < share < a["high"]
    # Fewer trips, a wider interval.
    few = periods.trip_interval(days[:1])
    assert few["high"] - few["low"] > a["high"] - a["low"]


def test_no_interval_when_a_day_has_no_counts_per_trip():
    days = [_with_trips(x, [(4, 4), (4, 0)]) for x in run_of(3)]
    days[1].pop("by_trip")
    assert periods.trip_interval(days) is None
    assert periods.headline(days)["current"]["on_time_share_interval95"] is None


# --- how sure the headline is (periods/0.3.0) --------------------------------------


def test_the_worst_case_range_counts_every_untimed_departure_late_then_on_time():
    b = periods.bounds({"scheduled": 12, "observed": 10, "on_time": 8})
    assert (b["low"], b["high"], b["untimed"]) == (round(8 / 12, 4), round(10 / 12, 4), 2)


def test_small_cells_merge_into_their_route_and_band_then_route_then_all():
    cells = {"R|midday|middle": [20, 15, 12], "R|midday|first": [5, 4, 4],
             "R|midday|last": [8, 7, 7], "R|early|middle": [3, 2, 2],
             "S|midday|middle": [3, 0, 0]}  # fmt: skip
    t = periods.merge_cells(cells)
    assert t["R|midday|middle"] == "R|midday|middle"
    # 4 + 7 timed: enough together for their route and band.
    assert t["R|midday|first"] == t["R|midday|last"] == "R|midday|*"
    # 2 timed on route R in the early band and nothing on route S: all left over.
    assert t["R|early|middle"] == t["S|midday|middle"] == "*|*|*"


def test_the_weighted_share_counts_a_cell_by_what_was_scheduled():
    # 90% on time where everything was timed, 50% where one in ten was:
    # unweighted 70%, weighted (10 * 0.9 + 100 * 0.5) / 110.
    value, top, left_out = periods.weighted_share({"A": [10, 10, 9], "B": [100, 10, 5]})
    assert round(value, 4) == round(59 / 110, 4) and top == 10 and left_out == 0


def test_a_cell_with_nothing_timed_is_left_out_and_counted():
    value, top, left_out = periods.weighted_share({"A": [10, 0, 0], "B": [20, 10, 5]})
    assert (value, top, left_out) == (0.5, 2.0, 10)
    assert periods.weighted_share({"A": [10, 0, 0]}) == (None, None, 10)


def _with_cells(d, trips):
    """A day whose departures fall in cells: ``trips`` maps a trip to its
    cells' [scheduled, observed, on_time]."""
    by_cell: dict = {}
    for cells in trips.values():
        for c, v in cells.items():
            by_cell[c] = [a + b for a, b in zip(by_cell.get(c, [0, 0, 0]), v, strict=True)]
    sched, seen, on_time = (sum(v[i] for v in by_cell.values()) for i in range(3))
    untimed = sched - seen
    return {**d, "scheduled": sched, "observed": seen, "on_time": on_time, "late": seen - on_time,
            "early": 0, "by_cell": by_cell, "by_trip_cell": trips,
            "by_trip": {t: [sum(v[1] for v in c.values()), sum(v[2] for v in c.values())]
                        for t, c in trips.items() if any(v[1] for v in c.values())},
            "by_position": {"first": {"scheduled": 0, "observed": 0},
                            "middle": {"scheduled": sched, "observed": seen},
                            "last": {"scheduled": 0, "observed": 0}},
            "untimed": {"departures": untimed, "by_reason": {"gap": untimed},
                        "by_position": {"first": {}, "middle": {"gap": untimed},
                                        "last": {}}}}  # fmt: skip


def test_the_headline_says_how_sure_it_is_three_ways_and_repeats_exactly():
    trips = {f"T{k}": {"R|midday|middle": [4, 4, 3]} for k in range(20)}
    trips |= {f"U{k}": {"R|evening|middle": [4, 2, 1]} for k in range(20)}
    days = [_with_cells(x, trips) for x in run_of(5)]
    cur = periods.headline(days)["current"]
    assert cur["untimed"]["departures"] == 5 * 40 and cur["untimed"]["by_reason"]["gap"] == 200
    assert (cur["bounds"]["low"], cur["bounds"]["high"]) == (0.5, 0.75)
    # Midday 75% on time, evening 50%, half the schedule each: 62.5% weighted,
    # where the timed departures alone give 400 / 600 = 66.7%.
    a = cur["adjusted"]
    assert a["value"] == 0.625 and cur["on_time_share_of_observed"] == 0.6667
    assert a["max_weight"] == 2 and a["shown"] is True
    assert a["interval95"]["low"] <= 0.625 <= a["interval95"]["high"]
    assert periods.headline(days)["current"]["adjusted"] == a
    res = inv.Result()
    inv.check_headline_ranges(res, cur, days)
    assert res.problems == []
    cur["adjusted"]["value"] = 0.4
    inv.check_headline_ranges(res, cur, days)
    assert any("weighted share" in p for p in res.problems)


def test_the_weighted_share_is_hidden_when_a_weight_reaches_ten():
    trips = {f"T{k}": {"R|midday|middle": [1, 1, 1]} for k in range(20)}
    trips |= {f"U{k}": {"R|evening|middle": [10, 1, 0]} for k in range(10)}
    cur = periods.headline([_with_cells(x, trips) for x in run_of(1)])["current"]
    assert cur["adjusted"]["max_weight"] == 10 and cur["adjusted"]["shown"] is False


def test_reasons_and_cells_need_the_new_day_files():
    days = run_of(3)
    cur = periods.headline(days)["current"]
    assert cur["untimed"] is None and cur["adjusted"] is None
    assert cur["bounds"]["low"] == round(24 / 36, 4)


def test_one_list_of_untimed_reasons():
    from pipeline.columns import QUALITY_HEADLINE
    from pipeline.events.ontime import UNTIMED_REASONS

    cols = [n.removeprefix("untimed_") for n, _ in QUALITY_HEADLINE if n.startswith("untimed_")]
    assert tuple(cols) == UNTIMED_REASONS == periods.UNTIMED_REASONS
    assert set(UNTIMED_REASONS) < set(periods.REASON_NAMES)


# --- highlights and since (periods/0.4.0) ------------------------------------------


def _late_days(n=5):
    """Route A on time 9 of 10 at midday, route B 2 of 10 in the evening."""
    trips = {f"A{k}": {"A|midday|middle": [10, 10, 9]} for k in range(10)}
    trips |= {f"B{k}": {"B|evening|middle": [10, 10, 2]} for k in range(10)}
    days = []
    for x in run_of(n):
        d = _with_cells(x, trips)
        d["by_route"] = {"A": {"observed": 100, "on_time": 90},
                         "B": {"observed": 100, "on_time": 20}}  # fmt: skip
        d["routes"] = {"A": {"short_name": "1", "long_name": "One"},
                       "B": {"short_name": "58", "long_name": "Fifty-eight"}}  # fmt: skip
        d["by_route_stop"] = {"B": {"FERRY": {"scheduled": 10, "observed": 8, "on_time": 6,
                                              "position": "last"}}}  # fmt: skip
        days.append(d)
    return days


FERRY = [{"stop_id": "FERRY", "stop_name": "Ferry", "terminal": "Clinton",
          "ferry_route": "Mukilteo/Clinton", "bus_routes": "58 99"}]  # fmt: skip


def test_highlights_name_what_is_clearly_below_the_system_and_repeat_exactly():
    days = _late_days()
    h = periods.highlights(days, FERRY)
    assert h == periods.highlights(days, FERRY)
    assert h["system"] == {"observed": 1000, "on_time": 550, "on_time_share_of_observed": 0.55}
    late = h["running_late"]
    # Route B (20%) and the evening (the same departures) are named; route A
    # and midday (90%) are not.
    named = [(i["kind"], i["key"]) for i in late["items"]]
    assert named == [("route", "B"), ("time_of_day", "evening")]
    assert late["items"][0]["short_name"] == "58" and late["items"][1]["hours"] == [18, 24]
    assert all(i["interval95"]["high"] < 0.55 for i in late["items"])
    assert {g["key"]: g["below_system"] for g in late["groups"]} == {
        "A": False, "B": False, "midday": False, "evening": True} | {"B": True}  # fmt: skip


def test_highlights_need_enough_departures_and_name_at_most_three():
    trips = {f"T{r}{k}": {f"{r}|midday|middle": [1, 1, 0 if r != "OK" else 1]}
             for r in ("OK", "W", "X", "Y", "Z") for k in range(30)}  # fmt: skip
    trips |= {"S": {"S|evening|middle": [9, 9, 0]}}  # 9 departures: too few to name
    days = [_with_cells(x, trips) for x in run_of(1)]
    late = periods.highlights(days, [])["running_late"]
    assert len(late["items"]) == 3
    assert all(i["kind"] == "route" and i["key"] in "WXYZ" for i in late["items"])
    assert "S" not in {g["key"] for g in late["groups"]}


def test_nothing_is_named_when_nothing_is_clearly_worse():
    trips = {f"T{k}": {f"{'AB'[k % 2]}|midday|middle": [4, 4, 3]} for k in range(40)}
    late = periods.highlights([_with_cells(x, trips) for x in run_of(3)], [])["running_late"]
    assert late["items"] == [] and len(late["groups"]) == 3


def test_ferry_terminals_sum_their_routes_and_say_which_are_missing():
    (t,) = periods.highlights(_late_days(), FERRY)["ferry_terminals"]
    assert (t["observed"], t["on_time"], t["on_time_share_of_observed"]) == (40, 30, 0.75)
    assert t["routes"] == [{"route_id": "B", "short_name": "58", "position": "last",
                            "scheduled": 50, "observed": 40, "on_time": 30}]  # fmt: skip
    assert t["routes_not_found"] == ["99"]


def test_the_reference_list_of_ferry_terminals():
    rows = periods.read_ferry_terminals()
    assert {r["terminal"]: r["bus_routes"].split() for r in rows} == {
        "Clinton": ["1", "58", "60"], "Coupeville": ["6"]}  # fmt: skip


def test_since_covers_the_whole_archive():
    days = run_of(30)
    days[3]["service_expected"] = False
    raw = {d["service_date"]: {"ok_rows": 100} for d in days} | {"2027-01-01": {"ok_rows": 7}}
    s = periods.headline(days, raw)["since"]
    assert s == {"first_service_date": "2026-11-02", "last_service_date": "2026-12-01",
                 "days": 30, "service_days": 29, "departures_scheduled": 29 * 12,
                 "departures_timed": 290, "departures_on_time": 232,
                 "feed_responses_archived": 3000}  # fmt: skip


def test_i8_checks_the_highlights_and_since(tmp_path):
    data = tmp_path / "data-branch"
    shutil.copytree(GOLDEN, data)
    assert (data / "ontime" / "highlights.json").exists()
    assert [p for p in inv.run(data, light_only=True).problems if p.startswith("I8")] == []

    def broken(path, change):
        shutil.rmtree(data)
        shutil.copytree(GOLDEN, data)
        obj = json.loads((data / path).read_text())
        change(obj)
        (data / path).write_text(json.dumps(obj))
        return [p for p in inv.run(data, light_only=True).problems if p.startswith("I8")]

    def more_timed(h):
        h["since"]["departures_timed"] += 1

    def wrong_group(h):
        h["running_late"]["groups"][0]["on_time"] += 1

    def named_anyway(h):
        g = h["running_late"]["groups"][0]
        h["running_late"]["items"] = [{**g, "below_system": True}]

    def ferry_off(h):
        h["ferry_terminals"][0]["on_time"] += 1

    assert any("since" in p for p in broken("ontime/headline.json", more_timed))
    assert any("not the sum" in p for p in broken("ontime/highlights.json", wrong_group))
    assert broken("ontime/highlights.json", named_anyway)
    assert any("ferry" in p for p in broken("ontime/highlights.json", ferry_off))


# --- clustered ranges (periods/0.6.0) ----------------------------------------------
# Trips do not run independently: a bad day or a bus that falls behind moves
# many trips together. The ranges below resample whole trips, whole buses on
# a day, or whole days, each within its day type (weekday or weekend).


def _with_buses(d, trips):
    """``trips``: one (observed, on_time, bus) per trip; the day's totals follow."""
    observed, on_time = sum(o for o, _, _ in trips), sum(t for _, t, _ in trips)
    return {**d, "observed": observed, "on_time": on_time, "late": observed - on_time,
            "early": 0, "scheduled": observed,
            "by_trip": {f"T{k}": [o, t] for k, (o, t, _) in enumerate(trips)},
            "trip_vehicle": {f"T{k}": bus for k, (_, _, bus) in enumerate(trips)}}  # fmt: skip


def test_the_trip_range_keeps_its_random_draws_exactly():
    # Values from periods/0.5.0: the published range must not move.
    pairs = [[4, 4], [4, 0], [2, 1], [3, 3], [5, 2], [1, 0], [6, 6], [2, 2]] * 7
    want = {"low": 0.5549, "high": 0.773, "trips": 56, "resamples": 2000,
            "method": "bootstrap over trips"}  # fmt: skip
    assert periods.pair_interval(pairs) == want
    assert periods.pair_interval([[3, 1], [3, 3]])["low"] == 0.3333
    rows = [((k,), "all", o, t) for k, (o, t) in enumerate(pairs)]
    b = periods.block_interval(rows, stratify=False)
    assert (b["low"], b["high"], b["blocks"]) == (0.5549, 0.773, 56)


def test_identical_days_add_nothing_to_the_day_range():
    trips = [(4, 4, "A"), (4, 0, "B"), (2, 1, "C"), (3, 3, "D")] * 5
    days = [_with_buses(x, trips) for x in run_of(14)]
    c = periods.interval_by_cluster(days)
    assert c["day"]["low"] == c["day"]["high"] == round(8 * 5 / 13 / 5, 4)
    assert c["trip"]["high"] - c["trip"]["low"] > 0
    assert c["day"]["design_effect"] == 0


def test_good_and_bad_days_widen_the_day_range():
    good = [(4, 4, f"B{k}") for k in range(10)]
    bad = [(4, 1, f"B{k}") for k in range(10)]
    days = [_with_buses(x, good if k % 3 else bad) for k, x in enumerate(run_of(21))]
    c = periods.interval_by_cluster(days)
    width = {k: c[k]["high"] - c[k]["low"] for k in ("trip", "bus_day", "day")}
    assert width["day"] > 1.5 * width["trip"]
    assert c["day"]["design_effect"] > 2
    assert c["day"]["blocks"] == 21 and c["trip"]["blocks"] == 210


def test_a_bus_late_on_every_trip_widens_the_bus_day_range():
    trips = [(4, 4, f"B{k % 5}") for k in range(20)]
    trips = [(o, 0 if bus == "B0" else t, bus) for o, t, bus in trips]
    days = [_with_buses(x, trips) for x in run_of(14)]
    c = periods.interval_by_cluster(days)
    assert c["bus_day"]["blocks"] == 14 * 5
    assert c["bus_day"]["high"] - c["bus_day"]["low"] > 1.5 * (c["trip"]["high"] - c["trip"]["low"])
    assert c["bus_day"]["design_effect"] > 2


def test_weekdays_and_weekends_are_resampled_apart():
    # Every weekday 60% on time, every weekend day 90%: no chance in it at the
    # day level, once the two kinds of day are kept apart.
    wk = [(10, 6, f"B{k}") for k in range(3)]
    we = [(10, 9, f"B{k}") for k in range(3)]
    days = [_with_buses(x, we if date.fromisoformat(x["service_date"]).weekday() >= 5 else wk)
            for x in run_of(14)]  # fmt: skip
    c = periods.interval_by_cluster(days)
    assert c["day"]["stratified"] is True
    assert c["day"]["blocks_by_stratum"] == {"weekday": 10, "weekend": 4}
    assert c["day"]["low"] == c["day"]["high"]
    mixed = periods.block_interval([((x["service_date"],), "all", 30, sum(t for _, t, _ in
        (we if date.fromisoformat(x["service_date"]).weekday() >= 5 else wk))) for x in days],
        stratify=False)  # fmt: skip
    assert mixed["high"] - mixed["low"] > 0.05
    t = periods.headline(days)["current"]["by_day_type"]
    assert t["weekday"] == {"days": 10, "observed": 300, "on_time": 180,
                            "on_time_share_of_observed": 0.6}  # fmt: skip
    assert t["weekend"]["on_time_share_of_observed"] == 0.9


def test_a_day_type_with_one_block_is_not_kept_apart():
    days = [_with_buses(x, [(4, 4, "A"), (4, 0, "B"), (2, 1, "C")]) for x in run_of(6)]
    c = periods.interval_by_cluster(days)  # Monday to Saturday: one weekend day
    assert c["day"]["stratified"] is False and c["day"]["blocks_by_stratum"] == {"all": 6}
    assert c["trip"]["stratified"] is True
    assert c["trip"]["blocks_by_stratum"] == {"weekday": 15, "weekend": 3}


def test_the_clustered_ranges_repeat_exactly_and_hold_the_share():
    trips = [(4, 4, "A"), (4, 0, "B"), (2, 1, "C"), (3, 3, "A"), (5, 2, "B")]
    days = [_with_buses(x, trips[: 2 + k % 4]) for k, x in enumerate(run_of(15))]
    a, b = periods.interval_by_cluster(days), periods.interval_by_cluster(days)
    assert a == b
    obs = sum(v[0] for d in days for v in d["by_trip"].values())
    on = sum(v[1] for d in days for v in d["by_trip"].values())
    for level in ("trip", "bus_day", "day"):
        assert a[level]["low"] <= round(on / obs, 4) <= a[level]["high"], level
    assert a["trip"]["design_effect"] == 1


def test_a_trip_with_no_bus_is_a_block_of_its_own():
    days = [_with_buses(x, [(4, 4, ""), (4, 0, ""), (2, 1, "C"), (3, 3, "C")]) for x in run_of(7)]
    assert periods.interval_by_cluster(days)["bus_day"]["blocks"] == 7 * 3


def test_no_clustered_range_before_the_day_files_name_the_bus():
    days = [_with_buses(x, [(4, 4, "A"), (4, 0, "B")]) for x in run_of(3)]
    days[1].pop("trip_vehicle")
    assert periods.interval_by_cluster(days) is None
    assert periods.headline(days)["current"]["interval_by_cluster"] is None


def test_the_weighted_share_gets_clustered_ranges_too():
    trips = {f"T{k}": {"R|midday|middle": [4, 4, 3]} for k in range(20)}
    trips |= {f"U{k}": {"R|evening|middle": [4, 2, 1]} for k in range(20)}
    days = []
    for x in run_of(14):
        d = _with_cells(x, trips)
        d["trip_vehicle"] = {t: ("A" if t.startswith("T") else "B") for t in d["by_trip"]}
        days.append(d)
    a = periods.headline(days)["current"]["adjusted"]
    c = a["interval95_by_cluster"]
    for level in ("trip", "bus_day", "day"):
        assert c[level]["low"] <= a["value"] <= c[level]["high"], level
    assert c["day"]["low"] == c["day"]["high"]  # every day the same
    assert c["bus_day"]["blocks"] == 14 * 2 and c["trip"]["blocks"] == 14 * 40
    # Trip blocks with weekdays and weekends together give the published range.
    keys = sorted({cell["cell"] for cell in a["cells"]})
    target = {m: cell["cell"] for cell in a["cells"] for m in cell["members"]}
    same = periods.weighted_block_interval(days, target, keys, "trip", stratify=False)
    assert (same["low"], same["high"]) == (a["interval95"]["low"], a["interval95"]["high"])


def test_untimed_reasons_by_hour_reach_the_quality_periods():
    o = {"service_date": "2026-11-20", "scheduled": 12, "observed": 9,
         "by_hour": {"7": {"scheduled": 8, "observed": 6}, "8": {"scheduled": 4, "observed": 3}},
         "untimed": {"by_reason": {"gap": 2, "no_reports": 1},
                     "by_hour": {"7": {"gap": 2}, "8": {"no_reports": 1}}}}  # fmt: skip
    q = {"service_date": "2026-11-20", "schedule": {"service_expected": True}}
    hour = periods.quality_periods([q], {"2026-11-20": o})["grains"]["hour"]
    gap = hour["pooled"]["metrics"]["untimed_gap"]
    assert gap == [{"hour": 7, "value": 0.25, "numerator": 2, "denominator": 8},
                   {"hour": 8, "value": 0.0, "numerator": 0, "denominator": 4}]  # fmt: skip
    assert "untimed_gap" not in hour["not_measured_by_hour"]
    # A day made before ontime/0.10.0 has no reasons by hour: left out of
    # both the numerator and the denominator.
    old = {**o, "untimed": {"by_reason": {"gap": 2}}}
    hour = periods.quality_periods([q], {"2026-11-20": old})["grains"]["hour"]
    assert hour["pooled"]["metrics"]["untimed_gap"] == []


# --- I8 and I2 on the new keys (gate/0.4.0) ----------------------------------------


def _clustered_window():
    trips = [(4, 4, "A"), (4, 0, "B"), (2, 1, "C"), (3, 3, "A"), (5, 2, "")]
    return [_with_buses(x, trips[: 2 + k % 4]) for k, x in enumerate(run_of(15))]


def test_i8_recounts_the_blocks_and_the_day_types():
    days = _clustered_window()
    cur = periods.headline(days)["current"]
    res = inv.Result()
    inv.check_headline_ranges(res, cur, days)
    assert res.problems == []
    for path, value in ((("interval_by_cluster", "bus_day", "blocks"), 99),
                        (("interval_by_cluster", "day", "blocks_by_stratum", "weekend"), 9),
                        (("interval_by_cluster", "day", "stratified"), False),
                        (("interval_by_cluster", "trip", "design_effect"), 2.0),
                        (("by_day_type", "weekend", "on_time"), 0)):  # fmt: skip
        broken = json.loads(json.dumps(cur))
        node = broken
        for key in path[:-1]:
            node = node[key]
        node[path[-1]] = value
        res = inv.Result()
        inv.check_headline_ranges(res, broken, days)
        assert res.problems, path


def test_i8_notes_a_range_that_misses_its_own_share():
    days = _clustered_window()
    cur = periods.headline(days)["current"]
    cur["interval_by_cluster"]["day"]["low"] = 0.99
    res = inv.Result()
    inv.check_headline_ranges(res, cur, days)
    assert any("day range" in n for n in res.notes) or any("day range" in p for p in res.problems)


def test_i2_checks_the_reasons_by_hour_and_the_buses_of_a_day():
    from pipeline.events.ontime import summarize
    from tests.test_ontime_summary import ORIGIN, ev

    events = [ev("T1", 400, 0, bus="A"), ev("T1", 410, status="gap"),
              ev("T2", 500, status="no_reports"), ev("T3", 600, 1, bus="B")]  # fmt: skip
    d = {**summarize(events, ORIGIN), "service_date": "2026-11-20"}
    res = inv.Result()
    inv.check_untimed_day(res, d)
    assert res.problems == []
    for change in (
        lambda x: x["untimed"]["by_hour"]["6"].__setitem__("gap", 2),
        lambda x: x["untimed"]["by_hour"].pop("8"),
        lambda x: x["trip_vehicle"].pop("T3"),
        lambda x: x["trip_vehicle"].__setitem__("T9", "C"),
        # The day's reasons still add up; only the hours are wrong. (A swap
        # of two reasons between hours keeps every count right: only the
        # recount from the stop events, I11, can see it.)
        lambda x: (
            x["untimed"]["by_hour"]["6"].__setitem__("gap", 0),
            x["untimed"]["by_hour"]["8"].__setitem__("gap", 1),
        ),
    ):
        broken = json.loads(json.dumps(d))
        change(broken)
        res = inv.Result()
        inv.check_untimed_day(res, broken)
        assert res.problems


def test_i8_recounts_the_hourly_reasons_of_the_quality_periods(tmp_path):
    from pipeline.events.ontime import summarize
    from tests.test_ontime_summary import ORIGIN, ev

    o = {**summarize([ev("T1", 400, 0, bus="A"), ev("T1", 410, status="gap")], ORIGIN),
         "service_date": "2026-11-20", "service_expected": True}  # fmt: skip
    q = {"service_date": "2026-11-20", "schedule": {"service_expected": True}}
    qp = periods.quality_periods([q], {"2026-11-20": o})
    res = inv.Result()
    inv.check_quality_hours(res, qp, [o])
    assert res.problems == []
    qp["grains"]["hour"]["pooled"]["metrics"]["untimed_gap"][0]["numerator"] = 0
    inv.check_quality_hours(res, qp, [o])
    assert any("untimed_gap" in p for p in res.problems)


def test_i11_sees_two_reasons_swapped_between_hours():
    from pipeline.config import COLLECTION_START
    from pipeline.events.ontime import ONTIME_VERSION, summarize
    from tests.test_ontime_summary import ev

    events = [ev("T1", 400, 0, bus="A"), ev("T1", 410, status="gap"),
              ev("T2", 500, status="no_reports"), ev("T3", 600, 1, bus="B")]  # fmt: skip
    assert all(e["scheduled_departure"] >= COLLECTION_START for e in events)
    d = {**summarize(events, COLLECTION_START), "service_date": "2026-11-20",
         "ontime_version": ONTIME_VERSION}  # fmt: skip
    res = inv.Result()
    inv.recount(res, d, events)
    assert res.problems == []
    hours = d["untimed"]["by_hour"]
    hours["6"]["gap"], hours["6"]["no_reports"] = 0, 1
    hours["8"]["no_reports"], hours["8"]["gap"] = 0, 1
    inv.check_untimed_day(res, d)
    assert res.problems == []  # every count still adds up
    inv.recount(res, d, events)
    assert any("untimed.by_hour" in p for p in res.problems)


def test_the_headline_carries_the_error_budget_from_the_data_branch(tmp_path):
    """Session 3 of the December 10 plan: periods.write reads the rule tests,
    the field check and the weekly rebuild from the data branch and adds the
    error budget; a missing file leaves its source empty."""
    for sub in ("ontime/days", "quality/days", "checks"):
        (tmp_path / sub).mkdir(parents=True)
    for d in run_of(3):
        (tmp_path / "ontime" / "days" / f"{d['service_date']}.json").write_text(json.dumps(d))
        q = {"service_date": d["service_date"],
             "coverage": {"scheduled_trips": 4, "observed_scheduled_trips": 3}}  # fmt: skip
        (tmp_path / "quality" / "days" / f"{d['service_date']}.json").write_text(json.dumps(q))
    (tmp_path / "checks" / "reproduce.json").write_text(
        json.dumps(
            {"ran_at": "2026-11-08T13:29:00+00:00", "days_compared": 3, "all_identical": True}
        )
    )
    periods.write(tmp_path)
    head = json.loads((tmp_path / "ontime" / "headline.json").read_text())
    assert head["periods_version"] == "periods/0.7.0"
    budget = head["current"]["error_budget"]
    assert budget["sources"]["coverage"]["trips_not_seen"] == 3
    assert budget["sources"]["processing"]["rebuilt_on"] == "2026-11-08"
    assert budget["sources"]["measurement"] is None  # no checks/sensitivity.json


def _budget_branch(tmp_path):
    for sub in ("ontime/days", "quality/days", "checks"):
        (tmp_path / sub).mkdir(parents=True)
    days = run_of(3)
    quality = []
    for d in days:
        (tmp_path / "ontime" / "days" / f"{d['service_date']}.json").write_text(json.dumps(d))
        q = {"service_date": d["service_date"],
             "coverage": {"scheduled_trips": 4, "observed_scheduled_trips": 3}}  # fmt: skip
        quality.append(q)
        (tmp_path / "quality" / "days" / f"{d['service_date']}.json").write_text(json.dumps(q))
    sens = json.loads((GOLDEN.parents[1] / "fixtures" / "sensitivity-2026-12-08.json").read_text())
    (tmp_path / "checks" / "sensitivity.json").write_text(json.dumps(sens))
    periods.write(tmp_path)
    return days, quality


def _i8(tmp_path, days, quality):
    res = inv.Result()
    inv.check_error_budget(res, tmp_path, days, quality)
    return [p for p in res.problems if "error budget" in p]


def test_the_gate_recomputes_the_error_budget(tmp_path):
    days, quality = _budget_branch(tmp_path)
    assert _i8(tmp_path, days, quality) == []
    path = tmp_path / "ontime" / "headline.json"
    head = json.loads(path.read_text())
    for where, value in (("coverage", "trips_not_seen"), ("specification", "low"),
                         ("measurement", "high")):  # fmt: skip
        bad = json.loads(json.dumps(head))
        bad["current"]["error_budget"]["sources"][where][value] = 0.123
        path.write_text(json.dumps(bad))
        assert _i8(tmp_path, days, quality) == [f"I8 headline.json: error budget {where} {value} "
                                                "does not follow its source"]  # fmt: skip
    # A headline written before periods/0.7.0 has no budget: nothing to check.
    del head["current"]["error_budget"]
    path.write_text(json.dumps(head))
    assert _i8(tmp_path, days, quality) == []
