"""Trips run by a bus showing another trip's id (pipeline/events/stale.py)."""

import io
import zipfile

from pipeline.events import stale
from pipeline.events.infer import infer_day
from pipeline.gtfs.zipread import read_zip
from tests.test_continuity import STOPS, events_of, run
from tests.test_events import DAY, LAT, lon_at


def trips_zip(starts: dict[str, int]) -> bytes:
    """Trips on one shape, S0 to S3 in 12 minutes, each leaving S0 at
    06:00 plus the minutes given."""
    times = []
    for trip, start in starts.items():
        for i, ((s, _), m) in enumerate(zip(STOPS, (0, 4, 8, 12), strict=True)):
            h, mm = divmod(start + m, 60)
            times.append(f"{trip},{6 + h:02d}:{mm:02d}:00,{6 + h:02d}:{mm:02d}:00,{s},{i + 1}\n")
    files = {
        "agency.txt": "agency_id,agency_name\n1,IT\n",
        "routes.txt": "route_id,route_short_name\nR1,1\n",
        "calendar.txt": (
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,"
            "start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20271231\n"
        ),
        "trips.txt": "route_id,service_id,trip_id,shape_id\n"
        + "".join(f"R1,WK,{t},SH\n" for t in starts),
        "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n"
        + "".join(f"SH,{LAT},{lon_at(d)},{i}\n" for i, d in enumerate((0, 3000, 6000))),
        "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\n"
        + "".join(f"{s},{s},{LAT},{lon_at(d)}\n" for s, d in STOPS),
        "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
        + "".join(times),
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return read_zip(buf.getvalue())


def track_of(tracks, trip):
    return next(t for t in tracks if t["trip_id"] == trip)


# November 25, 2026, bus 17465 in miniature: it runs T1, then T2, showing
# T1's id all the while; the trip updates name the bus for T2.
KEPT_ID = run(-60, trip="T1") + run(1740, trip="T1")


def test_a_trip_run_under_the_previous_trip_id_is_timed_from_that_bus():
    events, tracks = infer_day(DAY, trips_zip({"T1": 0, "T2": 30}), KEPT_ID, named={"T2": {"V1"}})
    t2 = events_of(events, "T2")
    assert all(e["report_source"] == stale.SOURCE for e in t2.values())
    assert t2["S0"]["departure_status"] == "observed" and t2["S3"]["arrival_status"] == "observed"
    # The bus left S0 about a minute after 06:30, as it did for T1 at 06:00.
    assert abs((t2["S0"]["departure_time"] - t2["S0"]["scheduled_departure"]).total_seconds()) < 70
    tr = track_of(tracks, "T2")
    assert tr["vehicle_key"] == "V1" and tr["position_reports"] == 0
    assert tr["reports_stale_trip_id"] > 0 and tr["stale_trip_id_check"] == "timed"
    # T1 keeps its own reports, and only them.
    assert all(e["report_source"] == "own" for e in events_of(events, "T1").values())
    assert track_of(tracks, "T1")["stale_trip_id_check"] is None


def test_without_a_named_bus_the_trip_sent_nothing():
    events, tracks = infer_day(DAY, trips_zip({"T1": 0, "T2": 30}), KEPT_ID)
    assert events_of(events, "T2")["S1"]["departure_status"] == "no_reports"
    assert track_of(tracks, "T2")["stale_trip_id_check"] is None


def test_a_canceled_trip_is_left_alone():
    events, tracks = infer_day(
        DAY, trips_zip({"T1": 0, "T2": 30}), KEPT_ID, named={"T2": {"V1"}}, canceled={"T2"}
    )
    assert events_of(events, "T2")["S1"]["departure_status"] == "no_reports"
    assert track_of(tracks, "T2")["stale_trip_id_check"] is None


def test_a_bus_that_did_not_report_in_the_window():
    events, tracks = infer_day(
        DAY, trips_zip({"T1": 0, "T2": 30}), run(-60, trip="T1"), named={"T2": {"V1"}}
    )
    assert events_of(events, "T2")["S1"]["departure_status"] == "no_reports"
    assert track_of(tracks, "T2")["stale_trip_id_check"] == "not_reporting"


def test_two_trips_that_fit_the_same_driving_are_both_left_untimed():
    """T2 and T3 are scheduled at the same time on the same road: the
    reports cannot tell which one the bus ran."""
    events, tracks = infer_day(
        DAY,
        trips_zip({"T1": 0, "T2": 30, "T3": 30}),
        KEPT_ID,
        named={"T2": {"V1"}, "T3": {"V1"}},
    )
    for trip in ("T2", "T3"):
        assert track_of(tracks, trip)["stale_trip_id_check"] == "rival_trip"
        assert events_of(events, trip)["S1"]["departure_time"] is None


def test_one_run_is_not_given_to_two_trips():
    """The bus ran once after T1, at 06:30; T3 at 07:00 is named too, but
    that run is T2's, and is the bus's only one."""
    events, tracks = infer_day(
        DAY,
        trips_zip({"T1": 0, "T2": 30, "T3": 60}),
        KEPT_ID,
        named={"T2": {"V1"}, "T3": {"V1"}},
    )
    assert track_of(tracks, "T2")["stale_trip_id_check"] == "timed"
    assert track_of(tracks, "T3")["stale_trip_id_check"] in {"not_reporting", "few_stops"}
    assert events_of(events, "T3")["S1"]["departure_time"] is None


def test_a_run_far_from_the_trip_schedule_is_not_taken():
    """The bus runs T2's road 15 minutes early, before T2 was due."""
    vehicles = run(-60, trip="T1") + run(840, trip="T1")
    events, tracks = infer_day(DAY, trips_zip({"T1": 0, "T2": 30}), vehicles, named={"T2": {"V1"}})
    assert track_of(tracks, "T2")["stale_trip_id_check"] == "off_schedule"
    assert events_of(events, "T2")["S1"]["departure_time"] is None


def test_a_bus_on_another_road_is_not_taken():
    """The named bus drives 2 km north of the route: off the shape."""
    away = [dict(v, lat=LAT + 0.02) for v in run(1740, trip="T1")]
    _, tracks = infer_day(
        DAY, trips_zip({"T1": 0, "T2": 30}), run(-60, trip="T1") + away, named={"T2": {"V1"}}
    )
    assert track_of(tracks, "T2")["stale_trip_id_check"] == "few_stops"


def test_the_day_summary():
    events, tracks = infer_day(
        DAY,
        trips_zip({"T1": 0, "T2": 30, "T3": 60}),
        KEPT_ID,
        named={"T2": {"V1"}, "T3": {"V1"}},
    )
    s = stale.summary(tracks, events)
    assert s["trips_checked"] == 2 and s["trips_timed"] == 1
    assert sum(s["outcomes"].values()) == 2
    assert s["timepoint_events_timed"] == 0  # no timepoints in this schedule


def test_the_checks():
    good = stale.Fit(timed_share=1.0, reach=1.0, off_share=0.0, deviation_s=120.0)
    assert stale.check(good) is None
    assert stale.check(good._replace(timed_share=0.5)) == "few_stops"
    assert stale.check(good._replace(reach=0.8)) == "few_stops"
    assert stale.check(good._replace(off_share=0.3)) == "off_shape"
    assert stale.check(good._replace(deviation_s=-700.0)) == "off_schedule"
    assert stale.check(good._replace(deviation_s=1900.0)) == "off_schedule"
    assert stale.rivals(good, good._replace(timed_share=0.95))
    assert not stale.rivals(good, good._replace(timed_share=0.85))
    assert not stale.rivals(good, good._replace(deviation_s=-300.0))
