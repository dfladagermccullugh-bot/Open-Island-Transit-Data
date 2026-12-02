"""Contracts for CrossHair (docs/invariants.md, part B2 of the plan of
December 2, 2026).

Each function states a rule as asserts: the first asserts limit the inputs,
the asserts after the call are what must then hold. CrossHair explores the
paths through the code with a solver and either finds an input that breaks
a rule or finds none within its time limit:

    crosshair check --analysis_kind=asserts --per_condition_timeout=20 tests/contracts/contracts.py

These are not run by pytest; the weekly deep-tests workflow runs them.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from pipeline.common import asset_name
from pipeline.events import ontime
from pipeline.events.onrequest import _seconds as clock_seconds
from pipeline.gtfs.tables import seconds
from pipeline.stats import quantile, rounded, share

BASE = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)


def share_of_a_part_is_a_share(num: int, den: int, digits: int) -> None:
    assert 0 <= num <= den and 0 <= digits <= 8
    s = share(num, den, digits)
    if den == 0:
        assert s is None
    else:
        assert s is not None and 0 <= s <= 1


def rounding_keeps_missing_missing(x: float | None, digits: int) -> None:
    assert 0 <= digits <= 6
    assert (rounded(x, digits) is None) == (x is None)


def quantile_stays_within_the_values(a: int, b: int, c: int, q: float) -> None:
    # Deviations are seconds: a day either way is far more than any of them.
    assert 0 <= q <= 1 and all(-86_400 <= x <= 86_400 for x in (a, b, c))
    v = quantile([a, b, c], q)
    assert v is not None and min(a, b, c) <= v <= max(a, b, c)


def median_of_two_is_their_mean(a: int, b: int) -> None:
    assert -(10**6) <= a <= 10**6 and -(10**6) <= b <= 10**6
    assert quantile([a, b], 0.5) == (a + b) / 2


def the_on_time_window(dev: int, last: bool) -> None:
    assert -86_400 <= dev <= 86_400
    when = BASE + timedelta(seconds=dev)
    event = {"is_last_stop": last, "departure_time": when, "arrival_time": when,
             "scheduled_departure": BASE, "scheduled_arrival": BASE}  # fmt: skip
    cat, d, _ = ontime.classify(event)
    assert d == dev
    if dev > 300:
        assert cat == "late"
    elif dev < -60 and not last:
        assert cat == "early"
    else:
        assert cat == "on_time"


def every_hour_has_one_band(hour: int) -> None:
    assert 0 <= hour <= 23
    name = ontime.hour_band(hour)
    assert [b[0] for b in ontime.HOUR_BANDS if b[1] <= hour < b[2]] == [name]


def clock_times_read_the_same_both_ways(h: int, m: int) -> None:
    assert 0 <= h <= 23 and 0 <= m <= 59
    assert seconds(f"{h:02d}:{m:02d}:00") == clock_seconds(f"{h:02d}:{m:02d}") == 3600 * h + 60 * m


def an_asset_name_carries_its_hash(stem: str, sha: str) -> None:
    assert stem.isalnum() and len(stem) <= 8 and len(sha) == 64
    out = asset_name(f"{stem}.parquet", sha)
    assert out == f"{stem}-{sha[:8]}.parquet"
