"""TIDES files for closed months (pipeline/tides.py, monthly/0.4.0)."""

import gzip
from datetime import UTC, datetime

from pipeline import tides

T = datetime(2026, 11, 24, 18, 0, tzinfo=UTC)


def _event(seq, *, first=False, last=False, dep=None, arr=None, status="observed", trip="t1"):
    return {
        "trip_id": trip, "route_id": "r", "vehicle_key": "v1", "stop_sequence": seq,
        "stop_id": f"s{seq}", "is_first_stop": first, "is_last_stop": last, "is_timepoint": True,
        "scheduled_arrival": T, "scheduled_departure": T, "arrival_time": arr,
        "departure_time": dep, "arrival_status": status, "departure_status": status,
    }  # fmt: skip


def test_schedule_relationship_says_timed_untimed_or_excluded():
    timed = _event(1, first=True, dep=T)
    untimed = _event(2, status="gap")
    on_request = _event(3, status="on_request")
    last_timed = _event(4, last=True, arr=T)  # the arrival counts at a last stop
    assert [tides.relationship(e, frozenset()) for e in (timed, untimed, on_request, last_timed)] \
        == ["Scheduled", "Missing", "Skipped", "Scheduled"]  # fmt: skip
    assert tides.relationship(timed, frozenset({"t1"})) == "Skipped"  # canceled trip


def test_trip_stop_sequence_counts_from_one_in_stop_order():
    rows = list(tides.stop_visits("2026-11-24", [_event(9), _event(3), _event(5)], frozenset()))
    assert [(r["trip_stop_sequence"], r["scheduled_stop_sequence"]) for r in rows] == [
        (1, 3), (2, 5), (3, 9)]  # fmt: skip


def test_a_trip_without_a_bus_is_not_a_trip_performed():
    tracks = [{"trip_id": "t1", "vehicle_key": None, "route_id": "r", "shape_id": "s",
               "scheduled_start": T, "scheduled_end": T}]  # fmt: skip
    assert list(tides.trips_performed("2026-11-24", tracks, [], frozenset())) == []


def test_a_report_seen_twice_is_one_location():
    r = {"vehicle_key": "v1", "vehicle_ts": T, "trip_id": "t1", "current_stop_sequence": 2,
         "stop_id": "s2", "lat": 48.0, "lon": -122.5, "bearing": 90.0, "speed": 5.0,
         "odometer": None}  # fmt: skip
    rows = list(tides.vehicle_locations("2026-11-24", [r, dict(r)]))
    assert len(rows) == 1 and rows[0]["location_ping_id"] == "v1@2026-11-24T18:00:00Z"


def test_files_are_the_same_bytes_every_time_and_have_every_tides_column(tmp_path):
    rows = list(tides.stop_visits("2026-11-24", [_event(1, first=True, dep=T)], frozenset()))
    a, b = tmp_path / "a.csv.gz", tmp_path / "b.csv.gz"
    tides.write(a, "stop_visits", rows)
    tides.write(b, "stop_visits", rows)
    assert a.read_bytes() == b.read_bytes()
    with gzip.open(a, "rt") as fh:
        header = fh.readline().strip().split(",")
    assert header == tides.columns("stop_visits")
    assert tides.problems(a, "stop_visits") == []


def test_a_missing_required_cell_or_a_bad_enum_is_caught(tmp_path):
    row = next(tides.stop_visits("2026-11-24", [_event(1, dep=T)], frozenset()))
    path = tmp_path / "x.csv.gz"
    tides.write(path, "stop_visits", [row | {"trip_id_performed": None}])
    assert any("trip_id_performed is empty" in p for p in tides.problems(path, "stop_visits"))
    tides.write(path, "stop_visits", [row | {"schedule_relationship": "Late"}])
    assert any("'Late' is not allowed" in p for p in tides.problems(path, "stop_visits"))


def test_the_pinned_schemas_are_the_tides_v1_tables():
    for table in tides.TABLES:
        spec = tides.schema(table)
        assert spec["fields"] and spec.get("primaryKey")


def test_stops_scheduled_before_collection_began_are_left_out():
    """As in the on-time counts: the archive began on November 19, 2026 at
    21:24:40 UTC, so earlier departures could not be timed."""
    before = datetime(2026, 11, 19, 21, 0, tzinfo=UTC)
    after = datetime(2026, 11, 19, 22, 0, tzinfo=UTC)
    early = _event(1, first=True) | {"scheduled_departure": before, "scheduled_arrival": before}
    late = _event(2, last=True) | {"scheduled_departure": after, "scheduled_arrival": after}
    assert tides.collected([early, late]) == [late]
    tracks = [{"trip_id": "a", "scheduled_end": before}, {"trip_id": "b", "scheduled_end": after}]
    assert [t["trip_id"] for t in tides.collected_trips(tracks)] == ["b"]


def test_a_day_without_service_is_left_out(tmp_path):
    import json

    (tmp_path / "ontime" / "days").mkdir(parents=True)
    for day, expected in (("2026-11-26", False), ("2026-11-27", True)):
        (tmp_path / "ontime" / "days" / f"{day}.json").write_text(
            json.dumps({"service_expected": expected})
        )
    assert not tides.has_service(tmp_path, "2026-11-26")
    assert tides.has_service(tmp_path, "2026-11-27")
