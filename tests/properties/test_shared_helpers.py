"""Properties of the helpers every stage shares (pipeline/stats.py,
pipeline/common.py, pipeline/monthly.py). Each test names the fixed bug it
guards (the numbers of docs/property-tests.md); scripts/check_mutants.py puts
each bug back and checks that its property then fails."""

from __future__ import annotations

import csv
import io
import math
from datetime import date, timedelta

import numpy as np
from hypothesis import assume, given
from hypothesis import strategies as st

from pipeline import monthly
from pipeline.common import asset_name, csv_cell, run_order
from pipeline.stats import median, quantile, rounded, share

finite = st.floats(min_value=-1e9, max_value=1e9, allow_nan=False, allow_infinity=False)
values = st.lists(finite, min_size=1, max_size=60)
probs = st.floats(min_value=0, max_value=1)


# --- bug 19: three different median rules --------------------------------------


@given(values, probs)
def test_quantile_is_numpys_linear_interpolation(v, q):
    assert math.isclose(quantile(v, q), float(np.quantile(v, q)), rel_tol=1e-9, abs_tol=1e-6)


@given(values)
def test_the_median_of_an_even_count_is_the_mean_of_the_middle_two(v):
    s = sorted(v)
    n = len(s)
    want = s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2
    assert math.isclose(median(v), want, rel_tol=1e-9, abs_tol=1e-6)


@given(values, probs, probs)
def test_quantile_rises_with_q_and_stays_within_the_values(v, a, b):
    lo, hi = sorted((a, b))
    assert min(v) - 1e-6 <= quantile(v, lo) <= quantile(v, hi) + 1e-6 <= max(v) + 2e-6


@given(st.permutations(list(range(9))), probs)
def test_quantile_does_not_depend_on_the_order_of_the_values(p, q):
    assert quantile(p, q) == quantile(sorted(p), q)


def test_quantile_of_nothing_is_none():
    assert quantile([], 0.5) is None and median([]) is None


# --- shares: always between 0 and 1, never a division by zero ------------------


@given(st.integers(0, 10**7), st.integers(0, 10**7), st.integers(0, 8))
def test_a_share_of_a_part_lies_between_0_and_1(a, b, digits):
    num, den = sorted((a, b))
    s = share(num, den, digits)
    if den == 0:
        assert s is None
    else:
        assert 0 <= s <= 1
        assert abs(s - num / den) <= 0.5 * 10**-digits + 1e-12


@given(st.one_of(st.none(), finite), st.integers(0, 6))
def test_rounded_keeps_a_missing_value_missing(x, digits):
    r = rounded(x, digits)
    assert (r is None) == (x is None)


# --- bug 28: CSV cells as other tools read them ---------------------------------


@given(
    st.one_of(
        st.none(), st.booleans(), st.integers(-(10**12), 10**12), finite, st.text(max_size=20)
    )
)
def test_a_csv_cell_reads_back_as_the_same_value(value):
    buf = io.StringIO()
    csv.writer(buf).writerow([csv_cell(value)])
    text = next(csv.reader(io.StringIO(buf.getvalue())), [""])[0]
    if value is None:
        assert text == ""
    elif isinstance(value, bool):
        assert text == ("true" if value else "false")
    elif isinstance(value, float):
        assert "e" not in text.lower() and float(text) == value
    elif isinstance(value, int):
        assert int(text) == value
    else:
        assert text == value


# --- bug 26: a new day goes ahead of a rebuild backlog ---------------------------

days = st.lists(st.integers(0, 400), max_size=40).map(
    lambda xs: [date(2026, 11, 19) + timedelta(days=x) for x in xs]
)


@given(days, st.sets(st.integers(0, 400), max_size=40), st.integers(0, 50))
def test_run_order_puts_new_days_first_oldest_first_then_rebuilds_newest_first(ds, done, limit):
    processed = {(date(2026, 11, 19) + timedelta(days=x)).isoformat() for x in done}
    order = run_order(ds, processed, limit)
    assert len(order) == min(limit, len(set(ds)))
    assert len(set(order)) == len(order) and set(order) <= set(ds)
    new = [d for d in order if d.isoformat() not in processed]
    again = [d for d in order if d.isoformat() in processed]
    assert order == new + again
    assert new == sorted(new) and again == sorted(again, reverse=True)
    # Every new day is taken before any day is rebuilt.
    left_out_new = {d for d in ds if d.isoformat() not in processed} - set(order)
    assert not (left_out_new and again)


# --- content-addressed names ----------------------------------------------------


@given(st.from_regex(r"[a-z][a-z0-9-]{0,20}(\.[a-z]{1,7})?", fullmatch=True),
       st.from_regex(r"[0-9a-f]{64}", fullmatch=True))  # fmt: skip
def test_an_asset_name_keeps_the_extension_and_carries_8_hash_characters(name, sha):
    out = asset_name(name, sha)
    stem, dot, ext = name.rpartition(".")
    assert sha[:8] in out
    if dot:
        assert out == f"{stem}-{sha[:8]}.{ext}"
    assert asset_name(name, sha) != asset_name(name, sha[::-1]) or sha[:8] == sha[::-1][:8]


# --- bug 30: the monthly digest leaves stamps out --------------------------------

json_leaf = st.one_of(st.none(), st.booleans(), st.integers(-100, 100), st.text(max_size=5))
json_tree = st.recursive(
    json_leaf,
    lambda kids: st.one_of(
        st.lists(kids, max_size=3),
        st.dictionaries(
            st.sampled_from(["a", "b", "n", *sorted(monthly.STAMPS)]), kids, max_size=4
        ),
    ),
    max_leaves=12,
)


def _restamp(value, tag):
    if isinstance(value, dict):
        return {k: (tag if k in monthly.STAMPS else _restamp(v, tag)) for k, v in value.items()}
    if isinstance(value, list):
        return [_restamp(v, tag) for v in value]
    return value


@given(json_tree, st.text(min_size=1, max_size=8))
def test_changing_only_the_stamps_leaves_what_the_digest_reads_unchanged(tree, tag):
    assume(tag)
    assert monthly._without_stamps(_restamp(tree, tag)) == monthly._without_stamps(tree)


@given(json_tree)
def test_no_stamp_is_left_at_any_depth(tree):
    def keys(v):
        if isinstance(v, dict):
            return set(v) | set().union(*(keys(x) for x in v.values()))
        if isinstance(v, list):
            return set().union(*(keys(x) for x in v)) if v else set()
        return set()

    assert not keys(monthly._without_stamps(tree)) & monthly.STAMPS
