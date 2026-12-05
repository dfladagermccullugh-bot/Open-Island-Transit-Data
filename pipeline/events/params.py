"""Run the stop-event inference with other rule constants, then put them back.

``scripts/sensitivity.py`` (EB3 of the plan of December 4, 2026) reruns
``pipeline/events/infer.py`` with one constant changed at a time: the
departure radius, the longest gap between two reports, the terminal circle
and the near-stop distance. Those constants are module globals that
``infer.py`` reads when it runs, so a change made here reaches every
function there. Modules that copied a value at import (``quality/quiet.py``,
``quality/roads.py`` and ``events/validate.py``) are not changed; the
sensitivity script reads none of them.

The values are always restored, also after an exception, so one variant can
never leak into the next run or into a published figure.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from pipeline.events import infer

# The constants a sensitivity run may change. Others are refused, so a typo
# cannot pass silently as a new module attribute.
TUNABLE = ("STOP_RADIUS_M", "MAX_GAP_S", "TERMINAL_RADIUS_M", "NEAR_STOP_M")


@contextmanager
def infer_params(**overrides: float) -> Iterator[dict[str, float]]:
    """Set ``infer.<NAME>`` to each value given, yield the values in force,
    and restore the old values on exit."""
    unknown = sorted(set(overrides) - set(TUNABLE))
    if unknown:
        raise KeyError(f"not a tunable inference constant: {', '.join(unknown)}")
    for name, value in overrides.items():
        if not isinstance(value, int | float) or isinstance(value, bool) or value <= 0:
            raise ValueError(f"{name}: expected a positive number, got {value!r}")
    saved = {name: getattr(infer, name) for name in TUNABLE}
    try:
        for name, value in overrides.items():
            setattr(infer, name, float(value))
        yield {name: getattr(infer, name) for name in TUNABLE}
    finally:
        for name, value in saved.items():
            setattr(infer, name, value)
