"""Properties of the stop-event inference on generated bus tracks.

``tests/helpers/tracks.py`` draws a trip along a bent route, a bus that
drives it with its own speeds, waits at stops, GPS noise, report intervals,
silences and relays, and the true time the bus left each stop. These
properties hold for every such track (docs/property-tests.md, "Generated
bus tracks"):

- every departure the pipeline times at a middle stop is within one report
  interval (plus 5 seconds for GPS noise) of when the bus really left, and
  within 5 seconds at one steady speed (interpolation);
- a stop passed during a silence longer than ``MAX_GAP_S`` is never timed;
- with no silence, every middle stop is timed, also when a second bus took
  over the trip (a relay the rule joins);
- departures are timed in stop order;
- the first stop's departure and the last stop's arrival are within one
  report interval (plus noise) of the truth;
- a stop too far from the route is left unplaced with no time, and the other
  stops keep theirs (bug 12);
- a trip whose schedule names a missing stop does not stop the day (bug 13).
"""

from __future__ import annotations

import math
from dataclasses import replace

from hypothesis import given
from hypothesis import strategies as st

from pipeline.events.continuity import RELAY_M, RELAY_S
from pipeline.events.infer import MAX_GAP_S, STOP_RADIUS_M, infer_day
from pipeline.gtfs.zipread import read_zip
from tests.helpers.tracks import DAY, ORIGIN, World, worlds

NOISE_S = 5.0  # 8 m of GPS noise either way, at 6 m/s or faster, is under 3 s


def events_of(w: World, extra_trip: bool = False):
    events, trips = infer_day(DAY, read_zip(w.zip_bytes(extra_trip)), w.vehicle_rows())
    return {(e["trip_id"], e["stop_id"]): e for e in events}, {t["trip_id"]: t for t in trips}


def seconds(e) -> float:
    return (e["departure_time"] - ORIGIN).total_seconds()


def middle(w: World) -> range:
    """The stops with both an arrival and a departure (first and last stops
    have their own terminal rules)."""
    return range(1, len(w.stop_at) - 1)


def in_silence(w: World, t: float) -> bool:
    return w.silence is not None and w.silence[0] - w.every <= t <= w.silence[1] + w.every


def relay_joined(w: World) -> bool:
    """True when there is no relay, or the two buses' reports meet within
    the relay rule's time and distance (``pipeline/events/continuity.py``)."""
    first = [r for r in w.reports if r[0] == "B1"]
    second = [r for r in w.reports if r[0] == "B2"]
    if not first or not second:
        return True
    a, b = first[-1], second[0]
    return b[1] - a[1] <= RELAY_S and math.hypot(b[2] - a[2], b[3] - a[3]) <= RELAY_M


@given(worlds())
def test_every_timed_departure_is_within_one_report_interval_of_the_truth(w):
    by, _ = events_of(w)
    for i in middle(w):
        e = by[("T1", f"S{i}")]
        if e["departure_status"] == "observed":
            assert abs(seconds(e) - w.truth[i]) <= w.every + NOISE_S, (i, e["report_source"])


@given(worlds(gaps=False, steady=True))
def test_at_a_steady_speed_the_departure_is_interpolated_within_gps_noise(w):
    """At one speed with no waits, the time the bus passed a point lies
    between two reports in proportion to the distance, not at either report.
    Across a change of speed or a wait, interpolation is off by up to a
    report interval; the first property bounds that."""
    by, _ = events_of(w)
    for i in middle(w):
        e = by[("T1", f"S{i}")]
        if e["departure_status"] == "observed":
            assert abs(seconds(e) - w.truth[i]) <= NOISE_S, (i, e["report_source"])


@given(worlds(gaps=False, relays=False))
def test_the_first_departure_and_the_last_arrival_are_within_one_report_interval(w):
    """The trip's ends: it leaves the first stop when it is 40 m past it,
    and reaches the last when it is 40 m short of it."""
    by, _ = events_of(w)
    first, last = by[("T1", "S0")], by[("T1", f"S{len(w.stop_at) - 1}")]
    assert first["departure_status"] == "observed" and last["arrival_status"] == "observed"
    arrived = w.when_at(w.line.length - STOP_RADIUS_M)
    assert abs(seconds(first) - w.truth[0]) <= w.every + NOISE_S
    assert abs((last["arrival_time"] - ORIGIN).total_seconds() - arrived) <= w.every + NOISE_S


@given(worlds(relays=False))
def test_a_stop_passed_during_a_long_silence_is_never_timed(w):
    by, _ = events_of(w)
    for i in middle(w):
        quiet = w.silence is not None and w.silence[0] <= w.truth[i] <= w.silence[1]
        if quiet and w.silence[1] - w.silence[0] > MAX_GAP_S:
            assert by[("T1", f"S{i}")]["departure_status"] != "observed"


@given(worlds(gaps=False))
def test_without_silence_every_middle_stop_is_timed_also_across_a_relay(w):
    if not relay_joined(w):
        return
    by, _ = events_of(w)
    for i in middle(w):
        assert by[("T1", f"S{i}")]["departure_status"] == "observed", i


@given(worlds())
def test_departures_are_timed_in_stop_order(w):
    by, _ = events_of(w)
    times = [
        seconds(by[("T1", f"S{i}")])
        for i in middle(w)
        if by[("T1", f"S{i}")]["departure_status"] == "observed"
    ]
    assert times == sorted(times)


@given(worlds(gaps=False, relays=False), st.data())
def test_a_stop_far_from_the_route_gets_no_time_and_the_others_keep_theirs(w, data):
    """Bug 12: an unplaceable stop once got the previous stop's time."""
    far = data.draw(st.sampled_from(list(middle(w))))
    moved = replace(w, stop_side=[400.0 if i == far else s for i, s in enumerate(w.stop_side)])
    before, _ = events_of(w)
    after, _ = events_of(moved)
    e = after[("T1", f"S{far}")]
    assert (e["arrival_status"], e["departure_status"]) == ("unplaced", "unplaced")
    assert e["arrival_time"] is None and e["departure_time"] is None
    for i in middle(w):
        if i != far:
            assert (
                after[("T1", f"S{i}")]["departure_time"]
                == before[("T1", f"S{i}")]["departure_time"]
            )


@given(worlds(gaps=False, relays=False))
def test_a_trip_naming_a_missing_stop_does_not_stop_the_day(w):
    """Bug 13: one unreadable trip once stopped the whole day."""
    alone, _ = events_of(w)
    with_bad, trips = events_of(w, extra_trip=True)
    assert trips["T2"]["problem"] and not trips["T1"]["problem"]
    assert {k: v for k, v in with_bad.items() if k[0] == "T1"} == alone
