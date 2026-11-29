"""Trips that sent nothing, run by a bus showing another trip's id.

Implements the stale trip id rule of docs/methods.md, section 3 (since
``events/0.7.0``; DQ1 of ``docs/plan-2026-11-29.md``). A bus sometimes keeps
one trip's id through the trips that follow it, or shows its next trip's id
for the whole of the trip it is on, so a trip it ran has no report under its
own id at all. On November 25, 2026, bus 17465 showed trip 1155108 from
about 3:45 to 6:10 PM while the trip updates assigned it five later Camano
trips.

For such a trip (no report carries its id, and the feed does not mark it
canceled), ``pipeline/events/infer.py`` takes each bus the trip updates
name for it and the reports that bus sent from 30 minutes before the
trip's start to 30 minutes after its end that no other trip used, and
tracks the trip over them exactly as over its own reports. The times count
only if every check here passes:

- ``few_stops``: at least ``MIN_TIMED_SHARE`` of the trip's stops are
  timed, and tracking reached ``MIN_REACH`` of the shape's length. Tracking
  keeps stops in order along the shape, so the bus passed them in order.
- ``off_shape``: at most ``MAX_OFF_SHAPE_SHARE`` of the reports between the
  first and last report tracked were off the shape or going the other way.
- ``off_schedule``: the median deviation of the timed departures lies from
  ``EARLIEST_S`` to ``LATEST_S`` of the schedule.
- ``rival_trip``: no other scheduled trip, of any route, fits the same
  stretch of reports about as well (at least the trip's share of stops less
  ``RIVAL_MARGIN``, with a median deviation no farther from the schedule).
  Camano routes 1C, 2C, 3C and 411C share roads, and routes 58 and 60 run
  the same roads every half hour, so being on a trip's shape is not enough.
- ``overlap``: the stretch does not enclose the reports another trip used.

A bus with no free report in the window is ``not_reporting``. A trip timed
this way gets ``report_source`` ``stale_trip_id`` (``terminal_stale_trip_id``
at a first or last stop timed by the terminal rule) and the bus's
``vehicle_key``; its trip track counts the reports in
``reports_stale_trip_id`` and the outcome in ``stale_trip_id_check``.
Trips are taken in order of their scheduled start, and the stretch a timed
trip used is no longer free for the next.
"""

from __future__ import annotations

from collections import Counter
from typing import NamedTuple

from pipeline.common import Row
from pipeline.stats import median

SOURCE = "stale_trip_id"

MIN_TIMED_SHARE = 0.6
MIN_REACH = 0.9
MAX_OFF_SHAPE_SHARE = 0.2
EARLIEST_S = -600.0  # 10 minutes early
LATEST_S = 1800.0  # 30 minutes late
RIVAL_MARGIN = 0.1

# The outcomes, in the order the checks are made; "timed" when all pass.
CHECKS = ("not_reporting", "few_stops", "off_shape", "off_schedule", "rival_trip", "overlap")


class Fit(NamedTuple):
    """How well one trip fits a stretch of one bus's reports."""

    timed_share: float  # stops with a time, of all the trip's stops
    reach: float  # how far along the shape tracking got, of its length
    off_share: float  # reports off the shape or going the wrong way, of those tracked over
    deviation_s: float | None  # median deviation of the timed departures


def measure(events: list[Row], track: Row) -> Fit:
    """The fit of a trip's stop events and trip track (``infer._one_trip``)."""
    timed, devs = 0, []
    for e in events:
        kind = "arrival" if e["is_last_stop"] else "departure"
        t, s = e[f"{kind}_time"], e[f"scheduled_{kind}"]
        if t is None:
            continue
        timed += 1
        if s is not None and (not e["is_last_stop"] or len(events) == 1):
            devs.append((t - s).total_seconds())
    if not devs:  # only the last stop was timed
        devs = [
            (e["arrival_time"] - e["scheduled_arrival"]).total_seconds()
            for e in events
            if e["is_last_stop"] and e["arrival_time"] and e["scheduled_arrival"]
        ]
    used = track.get("reports_used") or 0
    dropped = (track.get("off_shape_reports") or 0) + (track.get("wrong_direction_reports") or 0)
    length = track.get("shape_length_m") or 0.0
    return Fit(
        timed_share=timed / len(events) if events else 0.0,
        reach=(track.get("max_distance_m") or 0.0) / length if length else 0.0,
        off_share=dropped / (used + dropped) if used + dropped else 0.0,
        deviation_s=median(devs),
    )


def check(fit: Fit) -> str | None:
    """The first check the fit fails, or None if it passes them all (the
    rival and overlap checks are made by the caller)."""
    if fit.timed_share < MIN_TIMED_SHARE or fit.reach < MIN_REACH:
        return "few_stops"
    if fit.off_share > MAX_OFF_SHAPE_SHARE:
        return "off_shape"
    if fit.deviation_s is None or not EARLIEST_S <= fit.deviation_s <= LATEST_S:
        return "off_schedule"
    return None


def rivals(fit: Fit, other: Fit) -> bool:
    """Does another trip fit the same reports about as well?"""
    if fit.deviation_s is None or other.deviation_s is None:
        return False
    return other.timed_share >= fit.timed_share - RIVAL_MARGIN and abs(other.deviation_s) <= abs(
        fit.deviation_s
    )


def summary(tracks: list[Row], events: list[Row]) -> dict[str, object]:
    """What the rule did on a day, for the on-time day file: trips checked
    (no report under their id, a bus named), the outcome of each, and the
    timepoint events it timed."""
    outcomes = Counter(t["stale_trip_id_check"] for t in tracks if t.get("stale_trip_id_check"))
    timed = {t["trip_id"] for t in tracks if t.get("stale_trip_id_check") == "timed"}
    return {
        "trips_checked": sum(outcomes.values()),
        "trips_timed": outcomes["timed"],
        "outcomes": {k: outcomes[k] for k in ("timed", *CHECKS)},
        "timepoint_events_timed": sum(
            1
            for e in events
            if e["is_timepoint"]
            and e["trip_id"] in timed
            and (e["report_source"] or "").endswith(SOURCE)
        ),
    }
