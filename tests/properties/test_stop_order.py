"""Stop placement is optimal (plan of December 4, 2026, session 3; outside
review of December 2): ``order_stops`` returns a placement whose distances
never decrease and whose cost (offsets of placed stops plus
``UNPLACED_COST_M`` per stop left out) is the smallest of all such
placements, checked against every placement of small random inputs.

Before ``events/0.10.0`` a stop left out carried only the cheapest earlier
state forward, which could lock later stops out on a loop."""

from __future__ import annotations

import itertools

from hypothesis import example, given, settings
from hypothesis import strategies as st

from pipeline.events.infer import UNPLACED_COST_M, order_stops

candidate = st.tuples(st.integers(0, 20).map(lambda d: d * 100.0), st.integers(0, 50).map(float))
stops = st.lists(st.lists(candidate, max_size=3), min_size=1, max_size=5)


def cost(placement: list[tuple[float | None, float | None]]) -> float:
    return sum(UNPLACED_COST_M if d is None else off for d, off in placement)  # type: ignore[misc]


def valid(placement: list[tuple[float | None, float | None]]) -> bool:
    dists = [d for d, _ in placement if d is not None]
    return all(a <= b + 1e-6 for a, b in itertools.pairwise(dists))


def best_cost(cands: list[list[tuple[float, float]]]) -> float:
    options = [[*c, (None, None)] for c in cands]
    return min(cost(list(p)) for p in itertools.product(*options) if valid(list(p)))


@settings(max_examples=400)
@given(stops)
@example([[(900.0, 5.0), (100.0, 20.0)], [], [(200.0, 5.0)]])
def test_order_stops_is_the_cheapest_valid_placement(cands):
    placed = order_stops(cands)
    assert len(placed) == len(cands)
    assert valid(placed)
    for (d, off), opts in zip(placed, cands, strict=True):
        assert d is None or (d, off) in opts
    assert cost(placed) == best_cost(cands)
