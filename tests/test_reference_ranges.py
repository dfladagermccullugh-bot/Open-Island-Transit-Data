"""Safeguard 1 of session 4: the clustered ranges of ``pipeline/periods.py``
equal a second computation written apart from it (``tests/reference_ranges.py``)."""

from __future__ import annotations

import random

from pipeline import periods
from tests import reference_ranges as ref
from tests.test_periods import GOLDEN, _with_buses, _with_cells, run_of


def _window(seed: int, n_days: int):
    rnd = random.Random(seed)
    days = []
    for x in run_of(n_days):
        trips = {}
        for k in range(rnd.randint(3, 12)):
            route = rnd.choice(["1", "60", "411C"])
            band = rnd.choice(["early", "midday", "evening"])
            sched = rnd.randint(1, 5)
            seen = rnd.randint(0, sched)
            trips[f"{route}-{k}"] = {f"{route}|{band}|middle": [sched, seen, rnd.randint(0, seen)]}
        d = _with_cells(x, trips)
        buses = ["17462", "20390", "21513", ""]
        d["trip_vehicle"] = {t: rnd.choice(buses) for t in d["by_trip"]}
        days.append(d)
    return days


def _check(days):
    cur = periods.headline(days)["current"]
    mine = ref.compute(days, cur["adjusted"])
    assert mine["interval_by_cluster"] == {
        k: cur["interval_by_cluster"][k] for k in ("trip", "bus_day", "day")
    }
    assert mine["by_day_type"] == cur["by_day_type"]
    if cur["adjusted"] is not None:
        assert mine["weighted"] == cur["adjusted"]["interval95_by_cluster"]
    else:
        assert "weighted" not in mine


def test_two_computations_agree_on_made_up_windows():
    for seed, n in ((1, 3), (2, 6), (3, 9), (4, 14), (5, 28)):
        _check(_window(seed, n))


def test_two_computations_agree_with_buses_that_run_late():
    trips = [(4, 4, "A"), (4, 0, "B"), (2, 1, ""), (3, 3, "A"), (5, 2, "C")]
    _check([_with_buses(x, trips[: 1 + k % 5]) for k, x in enumerate(run_of(20))])


def test_two_computations_agree_on_the_golden_data():
    assert ref.main([str(GOLDEN)]) == 0
