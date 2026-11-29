"""Step 7 of the events stage: near-pass checks and on-request stops
(pipeline/events/infer.py::_near_checks, pipeline/events/onrequest.py;
DQ3 decisions of November 29, 2026)."""

from datetime import UTC, date, datetime, timedelta

from pipeline.events import infer, onrequest
from pipeline.events.geometry import _KX, _KY, Shape
from pipeline.events.ontime import not_requested, summarize, untimed_reason
from pipeline.quality.stops import stop_coverage

LAT, LON = 48.2, -122.5
T0 = datetime(2026, 11, 24, 20, 0, tzinfo=UTC)  # noon Pacific
START = datetime(2026, 11, 19, tzinfo=UTC)


def ll(x, y):
    return LAT + y / _KY, LON + x / _KX


def shape(*xy):
    pts = [ll(x, y) for x, y in xy]
    return Shape.from_latlon([p[0] for p in pts], [p[1] for p in pts])


# A road east from 0 to 2000 m, a spur 500 m north and back, then east to
# 4000 m: 5000 m of shape, the spur's tip at 2500 m along.
SPUR = shape((0, 0), (2000, 0), (2000, 500), (2000, 0), (4000, 0))


def drive(points, every=20.0, t0=0.0):
    return [
        (T0.timestamp() + t0 + k * every, *ll(x, y), 90.0, 10.0) for k, (x, y) in enumerate(points)
    ]


def row(stop, along, status, t=None, first=False, last=False, tp=True, route="R1", source=None):
    r = {"trip_id": "T1", "route_id": route, "stop_id": stop, "stop_distance_m": along,
         "is_first_stop": first, "is_last_stop": last, "is_timepoint": tp,
         "report_source": source, "scheduled_arrival": T0, "scheduled_departure": T0,
         "report_before": None, "report_after": None, "stop_sequence": 1}  # fmt: skip
    for kind in ("arrival", "departure"):
        skip = (kind == "arrival" and first) or (kind == "departure" and last)
        r[f"{kind}_status"] = "not_applicable" if skip else status
        r[f"{kind}_time"] = None if skip or t is None else T0 + timedelta(seconds=t)
        r[f"{kind}_gap_s"] = None if skip or t is None else 20.0
    return r


EAST = [(x, 0) for x in range(0, 4001, 200)]  # the bus never goes up the spur


def test_a_time_drawn_across_a_stretch_the_bus_left_out_is_dropped():
    rows = [row("S1", 0.0, "observed", 0, first=True), row("SPUR", 2500.0, "observed", 200),
            row("S3", 5000.0, "observed", 400, last=True)]  # fmt: skip
    infer._near_checks(rows, SPUR, drive(EAST), None, [(None, 0)] * 3, set())
    assert rows[1]["departure_status"] == "not_near" and rows[1]["departure_time"] is None
    assert rows[1]["arrival_status"] == "not_near"
    assert untimed_reason(rows[1]) == "not_near"
    assert rows[0]["departure_status"] == "observed" and rows[2]["arrival_status"] == "observed"


def test_a_stop_the_terminal_rule_timed_keeps_its_time():
    rows = [row("S1", 2500.0, "observed", 0, first=True, source="terminal_own")]
    infer._near_checks(rows, SPUR, drive(EAST), None, [(None, 0)], set())
    assert rows[0]["departure_status"] == "observed"


def test_a_skipped_stop_the_bus_passed_is_timed_at_its_nearest_pass():
    # The stop sits where the bus comes back onto the shape (3000 m along,
    # the spur's foot), as South Whidbey High School on route 60 does.
    rows = [row("S1", 0.0, "observed", 0, first=True), row("FOOT", 2990.0, "skipped"),
            row("S3", 5000.0, "observed", 400, last=True)]  # fmt: skip
    infer._near_checks(rows, SPUR, drive(EAST), None, [(None, 0)] * 3, set())
    assert rows[1]["departure_status"] == "observed"
    assert rows[1]["report_source"] == "nearest_own"
    # The bus passes 2000 m east 200 s after the start; the point 40 m past
    # the stop (3030 m along) lies 30 m east of the spur's foot.
    t = (rows[1]["departure_time"] - T0).total_seconds()
    assert 200 <= t <= 205


def test_a_nearest_pass_out_of_order_is_not_taken():
    rows = [row("S1", 0.0, "observed", 300, first=True), row("FOOT", 2990.0, "skipped"),
            row("S3", 5000.0, "observed", 400, last=True)]  # fmt: skip
    infer._near_checks(rows, SPUR, drive(EAST), None, [(None, 0)] * 3, set())
    assert rows[1]["departure_status"] == "skipped"


def test_an_on_request_stop_nobody_asked_for_is_not_served():
    rows = [row("S1", 0.0, "observed", 0, first=True), row("SPUR", 2500.0, "skipped"),
            row("S3", 5000.0, "observed", 400, last=True)]  # fmt: skip
    sched = [(None, 0), (43200, 43260), (43500, None)]
    asked = {("R1", "SPUR", 43260 + 60)}  # printed a minute after the schedule file
    infer._near_checks(rows, SPUR, drive(EAST), None, sched, asked)
    assert rows[1]["departure_status"] == "on_request" and not_requested(rows[1])
    # Another route, or a time more than two minutes off, is not on request.
    for other in ({("R2", "SPUR", 43260)}, {("R1", "SPUR", 43260 + 121)}):
        rows[1] = row("SPUR", 2500.0, "skipped")
        infer._near_checks(rows, SPUR, drive(EAST), None, sched, other)
        assert rows[1]["departure_status"] == "skipped"


def test_an_on_request_stop_the_bus_drove_to_is_timed_as_usual():
    up = drive([(x, 0) for x in range(0, 2001, 200)])
    up += drive([(2000, y) for y in (100, 250, 400, 500, 400, 250, 100)], every=10, t0=210)
    up += drive([(x, 0) for x in range(2200, 4001, 200)], t0=290)
    rows = [row("S1", 0.0, "observed", 0, first=True), row("SPUR", 2500.0, "observed", 240),
            row("S3", 5000.0, "observed", 500, last=True)]  # fmt: skip
    infer._near_checks(
        rows, SPUR, up, None, [(None, 0), (0, 43260), (0, None)], {("R1", "SPUR", 43260)}
    )
    assert rows[1]["departure_status"] == "observed"


def test_on_request_times_come_from_the_starred_printed_times():
    matched = [
        {"route_short_name": "1C", "day_type": "weekday", "direction": "loop",
         "printed_stop": "Cama Beach at Welcome Center", "passio_route_id": "6737",
         "passio_stop_id": "178124"},
        {"route_short_name": "1C", "day_type": "weekday", "direction": "loop",
         "printed_stop": "Lost Lake", "passio_route_id": "6737", "passio_stop_id": "178500"},
    ]  # fmt: skip
    times = [
        {"route_short_name": "1C", "day_type": "weekday", "direction": "loop",
         "printed_stop": "Cama Beach at Welcome Center", "time": "05:05", "note": "*"},
        {"route_short_name": "1C", "day_type": "weekend", "direction": "loop",
         "printed_stop": "Cama Beach at Welcome Center", "time": "09:05", "note": "*"},
        {"route_short_name": "1C", "day_type": "weekday", "direction": "loop",
         "printed_stop": "Lost Lake", "time": "05:11", "note": ""},
    ]  # fmt: skip
    # A Tuesday: the weekday time only; a Saturday: the weekend time, though
    # the timepoints file lists the stop under the weekday table alone.
    assert onrequest.on_request_times(matched, times, date(2026, 11, 24)) == {
        ("6737", "178124", 18300)
    }
    assert onrequest.on_request_times(matched, times, date(2026, 11, 21)) == {
        ("6737", "178124", 32700)
    }
    assert onrequest.timetable_date("passio-9b1e__timetable-2026-09-27-d7e09c5d") == "2026-09-27"
    assert onrequest.timetable_date(None) is None


def test_the_on_time_and_quality_counts_leave_on_request_stops_out():
    timed = row("S1", 0.0, "observed", 30, first=True)
    timed["scheduled_departure"] = T0
    asked = row("SPUR", 2500.0, "on_request")
    lost = row("S9", 100.0, "not_near")
    events = [timed, asked, lost]
    day = summarize(events, START)
    assert day["scheduled"] == 2 and day["observed"] == 1
    assert day["on_request"] == {"timepoint_events_left_out": 1, "by_route": {"R1": 1}}
    assert day["untimed"]["by_reason"]["not_near"] == 1
    cov = stop_coverage(events, START)["timepoints"]
    assert cov["scheduled"] == 2 and cov["on_request_left_out"] == 1
    assert cov["not_observed_by_reason"]["not_near"] == 1
