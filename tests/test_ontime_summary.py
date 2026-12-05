"""The on-time day file's keys of ``ontime/0.10.0`` (session 4 of the plan of
December 4, 2026): the reasons departures went untimed, by hour, and the bus
that timed each trip, which the clustered ranges of ``pipeline/periods.py``
group trips by."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from pipeline.events.ontime import UNTIMED_REASONS, summarize

ORIGIN = datetime(2026, 11, 20, 8, 0, tzinfo=UTC)  # midnight Pacific


def ev(trip, minute, actual=None, bus="17462", status=None, last=False, stop="S1"):
    """A timepoint departure ``minute`` minutes after midnight Pacific."""
    s = ORIGIN + timedelta(minutes=minute)
    a = s + timedelta(minutes=actual) if actual is not None else None
    return {
        "trip_id": trip,
        "route_id": "R1",
        "vehicle_key": bus,
        "stop_id": stop,
        "stop_sequence": 1,
        "is_timepoint": True,
        "is_first_stop": False,
        "is_last_stop": last,
        "scheduled_arrival": s,
        "scheduled_departure": s,
        "arrival_time": a,
        "departure_time": a,
        "arrival_status": status if a is None else "observed",
        "departure_status": status if a is None else "observed",
    }


def test_untimed_reasons_by_hour_add_up_to_the_hour_and_the_day():
    events = [
        ev("T1", 6 * 60 + 10, 0),
        ev("T1", 6 * 60 + 20, status="gap"),
        ev("T1", 6 * 60 + 40, status="gap"),
        ev("T2", 9 * 60 + 5, status="no_reports"),
        ev("T2", 9 * 60 + 50, status="not_reached", last=True),
        ev("T3", 13 * 60, 2),
    ]
    s = summarize(events, ORIGIN)
    by_hour = s["untimed"]["by_hour"]
    assert list(by_hour) == ["6", "9"]  # only hours with an untimed departure, in order
    assert by_hour["6"] == {**dict.fromkeys(UNTIMED_REASONS, 0), "gap": 2}
    assert by_hour["9"] == {**dict.fromkeys(UNTIMED_REASONS, 0), "no_reports": 1,
                            "not_reached": 1}  # fmt: skip
    for hour, reasons in by_hour.items():
        b = s["by_hour"][hour]
        assert sum(reasons.values()) == b["scheduled"] - b["observed"]
    for r in UNTIMED_REASONS:
        assert sum(h[r] for h in by_hour.values()) == s["untimed"]["by_reason"][r]


def test_the_hour_is_the_pacific_hour_of_the_scheduled_time():
    # 23:30 UTC on November 20 is 3:30 PM Pacific.
    e = ev("T1", 15 * 60 + 30, status="gap")
    assert e["scheduled_departure"].hour == 23
    s = summarize([e], ORIGIN)
    assert list(s["untimed"]["by_hour"]) == ["15"] == list(s["by_hour"])


def test_each_timed_trip_gets_the_bus_that_timed_most_of_it():
    events = [
        ev("T1", 360, 0, bus="A"),
        ev("T1", 370, 0, bus="B"),
        ev("T1", 380, 0, bus="B"),  # a relay: B timed two of three
        ev("T2", 400, 0, bus="C"),
        ev("T2", 410, status="gap", bus="D"),  # untimed departures do not vote
        ev("T3", 420, status="no_reports", bus=None),  # never timed: not in by_trip
    ]
    s = summarize(events, ORIGIN)
    assert s["trip_vehicle"] == {"T1": "B", "T2": "C"}
    assert set(s["trip_vehicle"]) == set(s["by_trip"])


def test_a_tie_goes_to_the_smaller_bus_key_whatever_the_order():
    a = [ev("T1", 360, 0, bus="20390"), ev("T1", 370, 0, bus="17462")]
    assert summarize(a, ORIGIN)["trip_vehicle"] == {"T1": "17462"}
    assert summarize(a[::-1], ORIGIN)["trip_vehicle"] == {"T1": "17462"}


def test_a_trip_whose_timed_departures_name_no_bus_gets_an_empty_key():
    s = summarize([ev("T1", 360, 0, bus=None), ev("T1", 370, 0, bus="")], ORIGIN)
    assert s["trip_vehicle"] == {"T1": ""}


def test_canceled_trips_and_on_request_stops_stay_out_of_both_keys():
    events = [
        ev("T1", 360, 0, bus="A"),
        ev("T2", 370, 0, bus="B"),
        ev("T1", 380, status="on_request"),
    ]
    s = summarize(events, ORIGIN, canceled={"T2"})
    assert s["trip_vehicle"] == {"T1": "A"}
    assert s["untimed"]["by_hour"] == {}
