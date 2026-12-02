"""The time budget of a stage's run (pipeline/common.py ``Budget``, part B4 of
the plan of December 2): the first day always starts, later days start only
while time is left, and with no budget every day starts."""

from __future__ import annotations

from hypothesis import given
from hypothesis import strategies as st

from pipeline.common import Budget, budget_note


class Clock:
    def __init__(self, times):
        self.times = list(times)
        self.i = 0

    def __call__(self):
        t = self.times[min(self.i, len(self.times) - 1)]
        self.i += 1
        return t


steps = st.lists(st.floats(0, 120, allow_nan=False), min_size=1, max_size=40)


@given(steps, st.floats(0, 30, allow_nan=False))
def test_days_start_while_time_is_left_and_the_first_always_starts(gaps, minutes):
    times = [0.0]
    for g in gaps:
        times.append(times[-1] + g)
    budget = Budget(minutes, clock=Clock(times))
    started = []
    for k in range(len(gaps)):
        if not budget.more():
            break
        started.append(k)
    assert started[:1] == [0]
    # Every day after the first started before the minutes ran out.
    for k in started[1:]:
        assert times[k] < 60 * minutes
    # A day was refused only once the minutes had run out.
    if len(started) < len(gaps):
        assert times[len(started)] >= 60 * minutes


@given(st.integers(0, 200))
def test_with_no_budget_every_day_starts(n):
    budget = Budget(None, clock=Clock([0.0, 1e9]))
    assert all(budget.more() for _ in range(n))
    assert budget.started == n


def test_the_note_says_how_many_days_are_left():
    budget = Budget(0, clock=Clock([0.0, 5.0]))
    assert budget.more() and not budget.more()
    assert budget_note(budget, 10) == "time budget used after 1 days: 9 left for the next run"
