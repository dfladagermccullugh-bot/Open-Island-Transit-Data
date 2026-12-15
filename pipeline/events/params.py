"""Run inference under other values of its rules, then put them back.

``infer_params(STOP_RADIUS_M=50.0)`` sets the constant in
``pipeline/events/infer.py`` and in every module that copied it when it was
imported (``validate``, ``quality/quiet``, ``quality/roads``), and restores
all of them on exit, also after an exception. ``scripts/sensitivity.py``
uses it to measure how much each rule moves the on-time figure (EB3 of
``docs/plan-2026-11-30.md``). Nothing in the nightly chain uses it.

Three constants are refused: ``STOP_PASS_M``, ``MAX_STOP_OFFSET_M`` and
``UNPLACED_COST_M`` decide where stops lie on their shapes, and those
placements are kept with each schedule for the whole process
(``StaticData.of``), so changing them here would silently do nothing.
"""

from __future__ import annotations

import importlib
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from pipeline.events import infer

TUNABLE = (
    "WINDOW_MIN",
    "OFF_SHAPE_M",
    "STOP_RADIUS_M",
    "MAX_GAP_S",
    "MAX_SPEED_MS",
    "BACKTRACK_M",
    "START_ZONE_M",
    "END_ZONE_M",
    "LATE_JOIN_S",
    "RESTART_M",
    "MOVING_MS",
    "WRONG_WAY_DEG",
    "REANCHOR_M",
    "REANCHOR_DEG",
    "TERMINAL_RADIUS_M",
    "TERMINAL_CLEAR_M",
    "NEAR_STOP_M",
)
CACHED = ("STOP_PASS_M", "MAX_STOP_OFFSET_M", "UNPLACED_COST_M")

# Copies made at import time: (module, attribute) for each infer constant,
# and the key of ``quality/roads.PARAMS`` that records it.
COPIES: dict[str, tuple[tuple[str, str], ...]] = {
    "STOP_RADIUS_M": (("pipeline.events.validate", "STOP_RADIUS_M"),),
    "MAX_GAP_S": (
        ("pipeline.quality.quiet", "MAX_GAP_S"),
        ("pipeline.quality.roads", "MAX_GAP_S"),
        ("pipeline.quality.roads", "PAIR_S"),
    ),
    "NEAR_STOP_M": (
        ("pipeline.quality.roads", "NEAR_STOP_M"),
        ("pipeline.quality.roads", "STOP_NEAR_M"),
    ),
    "MAX_SPEED_MS": (("pipeline.quality.roads", "MAX_SPEED_MS"),),
    "MOVING_MS": (("pipeline.quality.roads", "MOVING_MS"),),
}
ROADS_PARAMS = {
    "MAX_GAP_S": "pair_s",
    "NEAR_STOP_M": "stop_near_m",
    "MAX_SPEED_MS": "max_speed_ms",
    "MOVING_MS": "moving_ms",
}


@contextmanager
def infer_params(**overrides: float) -> Iterator[None]:
    """Set inference constants for the duration of the block."""
    for name in overrides:
        if name in CACHED:
            raise ValueError(f"{name} shapes cached stop placements; it cannot be overridden")
        if name not in TUNABLE:
            raise ValueError(f"{name} is not an inference constant")
    saved: list[tuple[Any, str, object]] = []
    saved_params: list[tuple[str, object]] = []
    roads = importlib.import_module("pipeline.quality.roads")
    try:
        for name, value in overrides.items():
            targets = [(infer, name)] + [
                (importlib.import_module(m), a) for m, a in COPIES.get(name, ())
            ]
            for module, attr in targets:
                saved.append((module, attr, getattr(module, attr)))
                setattr(module, attr, value)
            if name in ROADS_PARAMS:
                key = ROADS_PARAMS[name]
                saved_params.append((key, roads.PARAMS[key]))
                roads.PARAMS[key] = value
        yield
    finally:
        for module, attr, old in reversed(saved):
            setattr(module, attr, old)
        for key, old in reversed(saved_params):
            roads.PARAMS[key] = old
