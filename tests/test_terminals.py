"""First and last stops, and relays (events/0.6.0).

Buses lay over in bays a little away from where the schedule puts the
terminal stop, so the 40 m (about 130 feet) rule along the shape misses
them; the terminal rule (``pipeline/events/infer.py``, ``_terminal``) times
the bus entering or leaving a 100 m (about 330 feet) circle around the stop.
A relay is a second bus taking over a trip on the way
(``pipeline/events/continuity.py``, ``relay``).
"""

import io
import zipfile
from datetime import UTC, datetime

import pytest

from pipeline.events.infer import TERMINAL_RADIUS_M, infer_day
from pipeline.geo import meters_between
from pipeline.gtfs.zipread import read_zip
from tests.test_continuity import STOPS, events_of, two_trips_zip
from tests.test_events import DAY, LAT, T0, lon_at

NORTH = 1 / 111_320  # degrees of latitude per meter, near enough


def at(t, meters, north=0.0, trip="T1", vehicle="V1", bearing=90.0, speed=8.0):
    return {"vehicle_key": vehicle, "trip_id": trip, "lat": LAT + north * NORTH,
            "lon": lon_at(meters), "vehicle_ts": datetime.fromtimestamp(T0 + t, UTC),
            "bearing": bearing, "speed": speed}  # fmt: skip


def drive(t0, m0, m1, step_m=200, step_s=20, **kw):
    """Reports every ``step_s`` from ``m0`` to ``m1`` meters, ``step_m`` apart."""
    out, k = [], 0
    while m0 + step_m * k <= m1:
        out.append(at(t0 + step_s * k, m0 + step_m * k, **kw))
        k += 1
    return out


def distance_to(stop, report):
    meters = dict(STOPS)[stop]
    return meters_between(LAT, lon_at(meters), report["lat"], report["lon"])


def test_a_bus_laying_over_short_of_the_last_stop():
    # The bus runs to 5,800 m, then pulls into a bay 60 m north of the road,
    # 50 m short of S3 (about 78 m from it), and waits there.
    run = drive(0, 0, 5800, speed=10.0)
    bay = [at(600 + 20 * k, 5950, north=60, speed=0.0) for k in range(10)]
    events, tracks = infer_day(DAY, two_trips_zip(), run + bay)
    last = events_of(events, "T1")["S3"]
    assert last["arrival_status"] == "observed"
    assert last["report_source"] == "terminal_own"
    # Inside the circle between 580 s (5,800 m, 200 m away) and 600 s.
    t = last["arrival_time"].timestamp() - T0
    assert 580 < t < 600
    assert last["arrival_gap_s"] == 20.0
    track = next(x for x in tracks if x["trip_id"] == "T1")
    assert track["last_report_used"].timestamp() - T0 == 780  # the bay, along the shape


def test_the_old_rule_left_that_arrival_untimed():
    """The 40 m rule along the shape alone: the bay is not reached."""
    run = drive(0, 0, 5800, speed=10.0)
    bay = [at(600 + 20 * k, 5950, north=60, speed=0.0) for k in range(10)]
    events, _ = infer_day(DAY, two_trips_zip(), run + bay)
    last = events_of(events, "T1")["S3"]
    assert distance_to("S3", bay[0]) <= TERMINAL_RADIUS_M
    assert last["stop_distance_m"] - 40 > 5950  # short of the 40 m point


def test_the_next_trips_reports_time_the_arrival():
    # The bus already shows T2 once it is in the bay.
    run = drive(0, 0, 5800, speed=10.0)
    bay = [at(600 + 20 * k, 5950, north=60, trip="T2", speed=0.0) for k in range(10)]
    events, _ = infer_day(DAY, two_trips_zip(), run + bay)
    last = events_of(events, "T1")["S3"]
    assert last["arrival_status"] == "observed"
    assert last["report_source"] == "terminal_borrowed_after"


def test_a_bus_waiting_beyond_the_first_stop():
    # The bus waits 60 m past S0 (beyond the 40 m point, inside the circle),
    # then leaves at 06:00:40.
    wait = [at(-120 + 20 * k, 60, speed=0.0) for k in range(9)]
    run = drive(60, 260, 6000, speed=10.0)
    events, _ = infer_day(DAY, two_trips_zip(), wait + run)
    first = events_of(events, "T1")["S0"]
    assert first["departure_status"] == "observed"
    assert first["report_source"] == "terminal_own"
    t = first["departure_time"].timestamp() - T0
    assert 40 < t < 60


def test_no_terminal_time_without_a_timed_stop_on_the_trip():
    # Seen only in the bay at the end: nothing else of the trip was timed,
    # so nothing ties the bay visit to this trip.
    bay = [at(600 + 20 * k, 5950, north=60, speed=0.0) for k in range(10)]
    approach = [at(560, 5700, north=0), at(580, 5850, north=0)]
    events, _ = infer_day(DAY, two_trips_zip(), approach + bay)
    assert events_of(events, "T1")["S3"]["arrival_status"] != "observed"


def test_no_terminal_time_across_a_long_silence():
    # The bus goes quiet 400 m out and is next seen in the bay 5 minutes later.
    run = drive(0, 0, 5600, speed=10.0)
    bay = [at(860 + 20 * k, 5950, north=60, speed=0.0) for k in range(10)]
    events, _ = infer_day(DAY, two_trips_zip(), run + bay)
    assert events_of(events, "T1")["S3"]["arrival_status"] != "observed"


@pytest.mark.parametrize("handover_s, apart_m, relayed", [(60, 0, True), (400, 0, False),
                                                          (60, 500, False)])  # fmt: skip
def test_a_relay(handover_s, apart_m, relayed):
    # V1 drives T1 to 2,800 m, V2 takes over from there (or 500 m on).
    first = drive(-60, 0, 2800, speed=10.0)
    second = drive(280 + handover_s, 2800 + apart_m, 6000, vehicle="V2", speed=10.0)
    # V2 sends more reports, so it is the chosen vehicle.
    end = 280 + handover_s + 20 * len(second)
    second += [at(end + 20 * k, 6000, vehicle="V2", speed=0.0) for k in range(8)]
    events, tracks = infer_day(DAY, two_trips_zip(), first + second)
    track = next(x for x in tracks if x["trip_id"] == "T1")
    trip = events_of(events, "T1")
    assert track["vehicle_key"] == "V2"
    assert track["vehicles_with_trip_id"] == 2
    if relayed:
        assert track["relay_vehicle_key"] == "V1"
        assert track["reports_relay"] == len(first)
        assert trip["S0"]["departure_status"] == "observed"
        assert trip["S1"]["report_source"] == "relay"
        assert trip["S3"]["report_source"] == "own"
    else:
        assert track["relay_vehicle_key"] is None
        assert track["reports_relay"] == 0
        assert trip["S0"]["departure_status"] != "observed"


def test_two_buses_at_once_are_not_a_relay():
    # V2 shows T1's id while V1 is still driving it: a wrong id, not a relay.
    first = drive(-60, 0, 6000, speed=10.0)
    other = drive(100, 0, 1000, vehicle="V2", speed=10.0)
    _, tracks = infer_day(DAY, two_trips_zip(), first + other)
    track = next(x for x in tracks if x["trip_id"] == "T1")
    assert track["vehicle_key"] == "V1" and track["relay_vehicle_key"] is None


def loop_zip() -> bytes:
    """Out 6,000 m east, then back west on a road 80 m (about 260 feet) north,
    to S3 at 3,000 m: on the way out the bus passes 80 m from S3."""
    north = 80 * NORTH
    stops = [("S0", LAT, lon_at(0)), ("S1", LAT, lon_at(2000)), ("S2", LAT, lon_at(6000)),
             ("S3", LAT + north, lon_at(3000))]  # fmt: skip
    shape = [(LAT, lon_at(0)), (LAT, lon_at(6000)), (LAT + north, lon_at(6000)),
             (LAT + north, lon_at(3000))]  # fmt: skip
    minutes = (0, 4, 10, 15)
    times = [f"T1,06:{m:02d}:00,06:{m:02d}:00,{s},{i + 1}\n"
             for i, ((s, _, _), m) in enumerate(zip(stops, minutes, strict=True))]  # fmt: skip
    files = {
        "agency.txt": "agency_id,agency_name\n1,IT\n",
        "routes.txt": "route_id,route_short_name\nR1,1\n",
        "calendar.txt": (
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,"
            "start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20271231\n"
        ),
        "trips.txt": "route_id,service_id,trip_id,shape_id\nR1,WK,T1,SH\n",
        "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n"
        + "".join(f"SH,{a},{b},{i}\n" for i, (a, b) in enumerate(shape)),
        "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\n"
        + "".join(f"{s},{s},{a},{b}\n" for s, a, b in stops),
        "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
        + "".join(times),
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return read_zip(buf.getvalue())


def test_a_pass_by_the_last_stop_on_the_way_out_is_not_the_arrival():
    # Out at 10 m/s, silent for 3 minutes around S2 (so S2 has no time), back
    # along the north road and into a bay 50 m short of S3, 50 m north of it.
    out = [
        r
        for r in drive(0, 0, 6000, speed=10.0)
        if not 500 <= r["vehicle_ts"].timestamp() - T0 <= 680
    ]
    back = [at(620 + 20 * k, 6000 - 200 * k, north=80, bearing=270.0, speed=10.0)
            for k in range(1, 15)]  # fmt: skip
    bay = [at(920 + 20 * k, 3050, north=130, speed=0.0) for k in range(6)]
    events, _ = infer_day(DAY, loop_zip(), out + back + bay)
    trip = events_of(events, "T1")
    assert trip["S2"]["departure_status"] != "observed"
    last = trip["S3"]
    assert last["arrival_status"] == "observed" and last["report_source"] == "terminal_own"
    # Not about 290 s, when the bus passed 80 m from S3 on the way out.
    assert last["arrival_time"].timestamp() - T0 > 880


# Relays, plan of December 4, 2026, session 3 (outside review of December 2).


def test_a_relays_span_is_the_reports_it_actually_used():
    """``relay_from`` and ``relay_to`` (and ``reports_relay``) count only the
    relay bus's reports that tracking used. Here V1, the relay, first sends
    T1's id from 1 km off the route (on its way from the depot): those
    reports are never compared with the shape and were wrongly counted."""
    away = [at(t, 3000, north=1000) for t in (-400, -380, -360)]
    first = drive(-60, 0, 2800, speed=10.0)
    second = drive(340, 2800, 6000, vehicle="V2", speed=10.0)
    end = 340 + 20 * len(second)
    second += [at(end + 20 * k, 6000, vehicle="V2", speed=0.0) for k in range(12)]
    _, tracks = infer_day(DAY, two_trips_zip(), away + first + second)
    track = next(x for x in tracks if x["trip_id"] == "T1")
    assert track["vehicle_key"] == "V2" and track["relay_vehicle_key"] == "V1"
    assert track["relay_from"] == first[0]["vehicle_ts"]
    assert track["relay_to"] == first[-1]["vehicle_ts"]
    assert track["reports_relay"] == len(first)


def test_after_a_relay_the_first_bus_is_free_from_its_own_last_report():
    """V1 drives T1 to 2,800 m and hands it to V2. V1's next trip may borrow
    its reports from its own last report on T1 on, not from V2's last
    report: V1 drives back to the start, waits, and leaves on T2 (06:12),
    whose id it shows only from 2,000 m on, so T2's first departure needs
    those reports. Before ``events/0.10.0`` V2's last report (06:13) closed
    that window."""
    t1 = drive(-60, 0, 2800, speed=10.0)
    t1 += [at(240 + 20 * k, 2800, speed=0.0) for k in range(10)]  # most reports: chosen
    relay = drive(460, 2800, 6000, vehicle="V2", speed=10.0)
    back = [at(440 + 20 * k, 2800 - 300 * k, trip=None, bearing=270.0, speed=15.0)
            for k in range(10)]  # fmt: skip
    back += [at(t, 0, trip=None, speed=0.0) for t in range(640, 740, 20)]
    back += drive(740, 200, 1800, trip=None, speed=10.0)
    t2 = drive(920, 2000, 6000, trip="T2", speed=10.0)
    events, tracks = infer_day(DAY, two_trips_zip(second_start=12), t1 + relay + back + t2)
    track = next(x for x in tracks if x["trip_id"] == "T1")
    assert track["vehicle_key"] == "V1" and track["relay_vehicle_key"] == "V2"
    s0 = events_of(events, "T2")["S0"]
    assert s0["departure_status"] == "observed" and s0["report_source"] == "borrowed_before"


def test_a_stop_timed_at_the_relay_buses_nearest_pass_is_the_relay_buses():
    from pipeline import invariants

    assert "nearest_relay" in invariants.RELAY_SOURCES


# First stops where the bus waits (plan of December 10, 2026; Davin's question
# of December 10 about early departures). The GPS showed buses parked a few
# meters past the first stop's mapped point, or in a bay 118 m (about 390
# feet) from it, timed as leaving when they arrived: "early" by 5 to 10
# minutes. Since events/0.11.0, a bus that lingers in the circle after the
# route-line time leaves when it last leaves the circle.


def test_a_bus_parked_just_past_the_first_stop_leaves_when_it_drives_off():
    # Arrives from the west at 05:51:40, parks 60 m past S0 (beyond the 40 m
    # point), waits until 06:00:00 and drives off.
    approach = [at(-600 + 20 * k, -1000 + 200 * k) for k in range(6)]
    parked = [at(-480 + 20 * k, 60, speed=0.0) for k in range(25)]
    run = drive(20, 260, 6000, speed=10.0)
    events, _ = infer_day(DAY, two_trips_zip(), approach + parked + run)
    first = events_of(events, "T1")["S0"]
    assert first["departure_status"] == "observed"
    assert first["report_source"] == "terminal_own"
    t = first["departure_time"].timestamp() - T0
    assert 0 < t < 20  # leaves the 100 m circle between 06:00:00 and 06:00:20


def test_a_bus_waiting_in_a_bay_outside_the_100_m_circle():
    # As at the Coupeville ferry: the bay is 120 m north of the road, so
    # about 124 m from S0, outside the 100 m circle and inside the 160 m one.
    approach = [at(-600 + 20 * k, -1000 + 200 * k) for k in range(6)] + [at(-490, 30)]
    bay = [at(-470 + 20 * k, 30, north=120, speed=0.0) for k in range(24)]
    run = drive(20, 200, 6000, speed=10.0)
    events, _ = infer_day(DAY, two_trips_zip(), approach + bay + run)
    first = events_of(events, "T1")["S0"]
    assert first["departure_status"] == "observed"
    assert first["report_source"] == "terminal_own"
    t = first["departure_time"].timestamp() - T0
    assert 0 < t < 20


def test_a_bus_that_drives_straight_off_keeps_the_route_line_time():
    events, _ = infer_day(DAY, two_trips_zip(), drive(-60, -600, 6000, speed=10.0))
    first = events_of(events, "T1")["S0"]
    assert first["departure_status"] == "observed" and first["report_source"] == "own"
    assert abs(first["departure_time"].timestamp() - T0 - 4) < 1  # the 40 m point


def test_a_short_stop_near_the_first_stop_is_not_a_wait():
    # Leaves on time, then stands 40 s at a light 150 m out: still the route-line time.
    start = drive(-60, -600, 40, speed=10.0)
    light = [at(20 + 20 * k, 150, speed=0.0) for k in range(3)]
    run = drive(80, 350, 6000, speed=10.0)
    events, _ = infer_day(DAY, two_trips_zip(), start + light + run)
    first = events_of(events, "T1")["S0"]
    assert first["report_source"] == "own"
    assert first["departure_time"].timestamp() - T0 < 20


# The bus's report just outside the trip's window (events/0.15.0, December 14,
# 2026). At loop terminals the trip's window closes when the bus leaves its
# next trip's first stop (or opens at the last report its previous trip used),
# 100 to 155 m (about 330 to 510 feet) from the stop, while the bus's very next
# report, under the next trip's id, lies inside the 100 m circle.


def turn_back_zip() -> bytes:
    """T1 runs S0 to S3 eastward, 06:00 to 06:12; T2 runs back west from S3,
    06:13 to 06:25, on a shape that starts at S3."""
    times = []
    for i, ((s, _), m) in enumerate(zip(STOPS, (0, 4, 8, 12), strict=True)):
        times.append(f"T1,06:{m:02d}:00,06:{m:02d}:00,{s},{i + 1}\n")
    for i, ((s, _), m) in enumerate(zip(STOPS[::-1], (13, 17, 21, 25), strict=True)):
        times.append(f"T2,06:{m:02d}:00,06:{m:02d}:00,{s},{i + 1}\n")
    files = {
        "agency.txt": "agency_id,agency_name\n1,IT\n",
        "routes.txt": "route_id,route_short_name\nR1,1\n",
        "calendar.txt": (
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,"
            "start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20271231\n"
        ),
        "trips.txt": "route_id,service_id,trip_id,shape_id\nR1,WK,T1,SH\nR1,WK,T2,SB\n",
        "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n"
        + "".join(f"SH,{LAT},{lon_at(d)},{i}\n" for i, d in enumerate((0, 3000, 6000)))
        + "".join(f"SB,{LAT},{lon_at(d)},{i}\n" for i, d in enumerate((6000, 3000, 0))),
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


def end_of_t1(next_t: float = 605, north: float = 0.0):
    """T1 to 5,600 m, then a report 120 m short of S3 at 580 s; the bus's next
    report, already T2's, at ``next_t`` 50 m short of S3 (and ``north``),
    then T2 westward."""
    t1 = [*drive(0, 0, 5600, speed=10.0), at(580, 5880, speed=10.0)]
    t2 = [at(next_t, 5950, north=north, trip="T2", bearing=270.0, speed=5.0)]
    t2 += [at(next_t + 20 * k, 5950 - 200 * k, trip="T2", bearing=270.0, speed=10.0)
           for k in range(1, 25)]  # fmt: skip
    return t1 + t2


def test_the_next_report_beyond_the_window_times_the_last_arrival():
    events, _ = infer_day(DAY, turn_back_zip(), end_of_t1())
    last = events_of(events, "T1")["S3"]
    assert last["arrival_status"] == "observed"
    assert last["report_source"] == "terminal_borrowed_after"
    # Inside 100 m between 580 s (120 m out) and 605 s (50 m out).
    t = last["arrival_time"].timestamp() - T0
    assert t == pytest.approx(580 + 20 / 70 * 25, abs=0.01)
    assert last["arrival_gap_s"] == 25.0


def test_no_borrowed_edge_across_a_long_silence():
    events, _ = infer_day(DAY, turn_back_zip(), end_of_t1(next_t=580 + 130))
    assert events_of(events, "T1")["S3"]["arrival_status"] != "observed"


def test_no_borrowed_edge_outside_the_100_m_circle():
    # The next report is 120 m north of the road: about 130 m from S3.
    vehicles = end_of_t1(north=120)
    assert distance_to("S3", vehicles[-25]) > 125
    events, _ = infer_day(DAY, turn_back_zip(), vehicles)
    assert events_of(events, "T1")["S3"]["arrival_status"] != "observed"


def test_the_previous_report_before_the_window_times_the_first_departure():
    # T1's window opens 30 minutes before its start. The bus waited 40 m from
    # S0 until 20 s before that (under no trip id), and T1's first report is
    # 110 m out: the bus left the 100 m circle in between.
    lo = -1800
    wait = [at(lo - 15 - 20 * k, 40, trip=None, speed=0.0) for k in range(4)]
    run = [at(lo + 5, 110), *drive(lo + 25, 310, 6000, speed=10.0)]
    events, _ = infer_day(DAY, two_trips_zip(), wait + run)
    first = events_of(events, "T1")["S0"]
    assert first["departure_status"] == "observed"
    assert first["report_source"] == "terminal_borrowed_before"
    t = first["departure_time"].timestamp() - T0
    assert t == pytest.approx(lo - 15 + 60 / 70 * 20, abs=0.01)


def test_a_trip_without_a_bus_gets_no_borrowed_edge():
    # T2 has no report of its own: the bus's reports after T1 time nothing of it.
    t1 = [*drive(0, 0, 5600, speed=10.0), at(580, 5880, speed=10.0)]
    after = [at(605 + 20 * k, 5950 - 200 * k, trip=None, bearing=270.0) for k in range(25)]
    events, tracks = infer_day(DAY, turn_back_zip(), t1 + after)
    assert all(e["arrival_status"] != "observed" and e["departure_status"] != "observed"
               for e in events if e["trip_id"] == "T2")  # fmt: skip
    assert next(x for x in tracks if x["trip_id"] == "T2")["vehicle_key"] is None
