"""The class B shift search (``pipeline.compare._shift_to``) counts the
deviations inside the window by binary search since the plan of December 4,
2026 (session 3; outside review of December 2). It must give exactly what
the linear count gave: checked here against that count on random inputs."""

from __future__ import annotations

from collections.abc import Sequence

from hypothesis import given, settings
from hypothesis import strategies as st

from pipeline.compare import _shift_to


def linear(devs: Sequence[float], scale: float, window: tuple[float, float], target: float):
    """The search as it was before, with the linear count."""
    lo, hi = -60 * window[0], 60 * window[1]
    xs = sorted(scale * x for x in devs)
    if not xs:
        return None

    def at(delta: float) -> float:
        return sum(lo <= x + delta <= hi for x in xs) / len(xs)

    grid = [10.0 * k for k in range(-720, 721)]
    peak = max(grid, key=at)
    if at(peak) < target:
        return None
    a, b = peak, peak + 4 * 3600.0
    for _ in range(60):
        m = (a + b) / 2
        if at(m) >= target:
            a = m
        else:
            b = m
    return a


devs = st.lists(st.floats(-3600, 7200, allow_nan=False).map(lambda x: round(x, 3)), max_size=60)


@settings(max_examples=60, deadline=None)
@given(
    devs,
    st.sampled_from([0.5, 1.0, 1.25, 2.0]),
    st.sampled_from([(1, 5), (0, 5), (5, 5), (3, 3)]),
    st.floats(0.0, 1.0),
)
def test_the_binary_search_count_gives_the_same_shift(xs, scale, window, target):
    assert _shift_to(xs, scale, window, target) == linear(xs, scale, window, target)
