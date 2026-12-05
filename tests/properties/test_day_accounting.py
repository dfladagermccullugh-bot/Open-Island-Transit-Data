"""The day's on-time file adds up, for any mix of departures
(pipeline/events/ontime.py ``summarize``): the same identities the publishing
gate checks on the real days (invariants I2 and I3), here on days made up at
random, with canceled trips (bug 36) and on-request stops (bug 44) mixed in."""

from __future__ import annotations

import random
from datetime import UTC, datetime, timedelta

from hypothesis import given
from hypothesis import strategies as st

from pipeline.events import ontime

START = datetime(2026, 11, 20, 11, 0, tzinfo=UTC)  # 3 AM Pacific
STATUSES = (None, "gap", "skipped", "not_reached", "no_reports", "past_when_first_seen",
            "not_near", "on_request")  # fmt: skip


@st.composite
def departure(draw):
    trip = draw(st.sampled_from([f"T{i}" for i in range(8)]))
    sched = START + timedelta(minutes=draw(st.integers(-30, 17 * 60)))
    timed = draw(st.booleans())
    dev = draw(st.integers(-900, 1800))
    last = draw(st.booleans())
    status = None if timed else draw(st.sampled_from(STATUSES[1:]))
    when = sched + timedelta(seconds=dev) if timed else None
    return {
        "trip_id": trip,
        "vehicle_key": draw(st.sampled_from(["17462", "20390", "", None])),
        "route_id": draw(st.sampled_from(["1", "60", "411C"])),
        "stop_id": draw(st.sampled_from(["A", "B", "C", "D"])),
        "stop_sequence": draw(st.integers(1, 40)),
        "is_timepoint": True,
        "is_first_stop": not last and draw(st.booleans()),
        "is_last_stop": last,
        "scheduled_arrival": sched,
        "scheduled_departure": sched,
        "arrival_time": when,
        "departure_time": when,
        "arrival_status": status,
        "departure_status": status,
    }


days = st.tuples(
    st.lists(departure(), max_size=120),
    st.sets(st.sampled_from([f"T{i}" for i in range(8)]), max_size=3),
)


def _counted(events, canceled):
    return [e for e in events
            if e["scheduled_departure"] >= START and e["trip_id"] not in canceled
            and ontime.untimed_reason(e) != "on_request"]  # fmt: skip


@given(days)
def test_on_time_early_and_late_add_up_and_untimed_is_the_rest(day):
    events, canceled = day
    s = ontime.summarize(events, START, canceled=frozenset(canceled))
    assert s["on_time"] + s["early"] + s["late"] == s["observed"] <= s["scheduled"]
    assert s["untimed"]["departures"] == s["scheduled"] - s["observed"]
    assert sum(s["untimed"]["by_reason"].values()) == s["untimed"]["departures"]
    assert s["scheduled"] == len(_counted(events, canceled))


@given(days)
def test_every_breakdown_adds_up_to_the_day(day):
    events, canceled = day
    s = ontime.summarize(events, START, canceled=frozenset(canceled))
    for part in ("by_route", "by_hour", "by_position"):
        for k in ("scheduled", "observed", "on_time", "early", "late"):
            assert sum(b[k] for b in s[part].values()) == s[k], (part, k)
    cells = list(s["by_cell"].values())
    assert [sum(c[i] for c in cells) for i in range(3)] == [
        s["scheduled"],
        s["observed"],
        s["on_time"],
    ]
    # Since ontime/0.10.0: the reasons by hour add up to each hour and to the
    # day, and every timed trip (and no other) has its bus.
    by_hour = s["untimed"]["by_hour"]
    for hour, reasons in by_hour.items():
        assert (
            sum(reasons.values())
            == s["by_hour"][hour]["scheduled"] - s["by_hour"][hour]["observed"]
        )
    assert all(b["scheduled"] == b["observed"] for h, b in s["by_hour"].items() if h not in by_hour)
    for r, n in s["untimed"]["by_reason"].items():
        assert sum(h.get(r, 0) for h in by_hour.values()) == n, r
    assert set(s["trip_vehicle"]) == set(s["by_trip"])
    stops = [b for route in s["by_route_stop"].values() for b in route.values()]
    assert sum(b["scheduled"] for b in stops) == s["scheduled"]
    assert sum(v[0] for v in s["by_trip"].values()) == s["observed"]


@given(days)
def test_canceled_trips_and_on_request_stops_are_left_out_and_counted_apart(day):
    events, canceled = day
    s = ontime.summarize(events, START, canceled=frozenset(canceled))
    later = [e for e in events if e["scheduled_departure"] >= START]
    assert s["canceled"]["timepoint_events_left_out"] == sum(
        e["trip_id"] in canceled for e in later
    )
    asked = [
        e
        for e in later
        if e["trip_id"] not in canceled and ontime.untimed_reason(e) == "on_request"
    ]
    assert s["on_request"]["timepoint_events_left_out"] == len(asked)
    assert not set(s["by_trip"]) & canceled


@given(days, st.randoms(use_true_random=False))
def test_the_order_of_the_events_does_not_change_the_day(day, rnd: random.Random):
    events, canceled = day
    shuffled = list(events)
    rnd.shuffle(shuffled)
    a = ontime.summarize(events, START, canceled=frozenset(canceled))
    b = ontime.summarize(shuffled, START, canceled=frozenset(canceled))
    # The upper median of stop sequences (docs/invariants.md) is taken from a
    # sorted list, so it too is the same; everything is.
    assert a == b
