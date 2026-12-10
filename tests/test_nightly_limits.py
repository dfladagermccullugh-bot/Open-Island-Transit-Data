"""The nightly job's time limits fit together (plan of December 10, session 2).

GitHub stops the whole job after its ``timeout-minutes`` (90). Each heavy
stage starts new days only until its ``--budget-min`` is spent, and then
finishes the day it is on (``pipeline/common.py`` Budget), so:

- each budget leaves at least ``FINISH_MIN`` minutes of its step's own
  limit to finish that day;
- all budgets together leave at least ``REST_MIN`` minutes of the job for
  the other steps, the publishing gate and the promotion, which must run
  for anything to reach ``data``.

Measured on December 10, 2026: a rebuild of all 15 days (run 47439031660)
took 6 minutes in all, the stop events 2.8 of them.
"""

import re
from pathlib import Path

import yaml

NIGHTLY = Path(__file__).resolve().parents[1] / ".github" / "workflows" / "nightly.yml"
FINISH_MIN = 3
REST_MIN = 30


def job():
    return yaml.safe_load(NIGHTLY.read_text(encoding="utf-8"))["jobs"]["archive"]


def budgets():
    out = []
    for step in job()["steps"]:
        m = re.search(r"--budget-min (\d+)", step.get("run", ""))
        if m:
            out.append((step["name"], int(m.group(1)), step.get("timeout-minutes")))
    return out


def test_every_budgeted_step_has_a_limit_with_room_to_finish_its_day():
    assert len(budgets()) >= 5
    for name, budget, limit in budgets():
        assert limit is not None, f"{name}: no timeout-minutes"
        assert budget + FINISH_MIN <= limit, f"{name}: budget {budget} min, limit {limit} min"


def test_the_budgets_leave_time_for_the_gate_and_the_promotion():
    total = sum(b for _, b, _ in budgets())
    assert total + REST_MIN <= job()["timeout-minutes"], f"budgets add up to {total} minutes"


def test_the_gate_comes_after_every_budgeted_step():
    names = [s.get("name", "") for s in job()["steps"]]
    gate = names.index("Check the published figures (publishing gate)")
    assert all(names.index(n) < gate for n, _, _ in budgets())
