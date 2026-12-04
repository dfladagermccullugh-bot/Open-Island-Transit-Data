"""Stops buses leave out, and the roads they drive (pipeline/quality/roads.py)."""

from datetime import UTC, datetime, timedelta

import pytest

from pipeline.events.geometry import _KX, _KY, Shape
from pipeline.events.infer import StaticData
from pipeline.quality import roads

LAT, LON = 48.2, -122.5
T0 = datetime(2026, 11, 24, 20, 0, tzinfo=UTC)


def ll(x: float, y: float) -> tuple[float, float]:
    """(lat, lon) of a point x metres east and y metres north of (LAT, LON)."""
    return LAT + y / _KY, LON + x / _KX


def shape(*xy: tuple[float, float]) -> Shape:
    pts = [ll(x, y) for x, y in xy]
    return Shape.from_latlon([p[0] for p in pts], [p[1] for p in pts])


def drive(points, bearing, every=20.0, speed=10.0, t0=0.0):
    """Reports at each (x, y), ``every`` seconds apart."""
    return [(t0 + k * every, *ll(x, y), bearing, speed) for k, (x, y) in enumerate(points)]


# A road east from 0 to 2000 m, a spur 500 m north and back at 2000 m, then
# the road on east to 4000 m: 5000 m of shape, the spur from 2000 to 3000.
SPUR = shape((0, 0), (2000, 0), (2000, 500), (2000, 0), (4000, 0))
EAST = [(x, 0) for x in range(0, 4001, 200)]


def test_runs_round_trip():
    states = list("wwwnnua")
    assert roads._runs(states) == "w3n2u1a1"
    assert roads.unruns("w3n2u1a1") == states
    assert roads.unruns("w12") == ["w"] * 12


def test_chain_keeps_one_pass_per_position_and_goes_forward():
    # Position 0 lies on the shape at 0 and at 3000 (a loop); positions 1 and
    # 2 at 500 and 900. The chain takes 0 for position 0, not 3000.
    cands = [(0, 3000.0), (0, 0.0), (1, 500.0), (2, 900.0)]
    assert roads._chain(cands) == {0: 0.0, 1: 500.0, 2: 900.0}


def test_whole_shape_driven():
    sh = shape((0, 0), (4000, 0))
    states, off = roads.trip_bins(sh, drive(EAST, 90))
    assert states == ["w"] * 40
    assert off == []


def test_spur_left_out_is_not_driven():
    states, off = roads.trip_bins(SPUR, drive(EAST, 90))
    assert states[:20] == ["w"] * 20
    assert set(states[21:30]) == {"n"}
    assert states[30:] == ["w"] * 20
    assert off == []


def test_spur_driven_is_driven():
    pts = [(x, 0) for x in range(0, 2001, 200)]
    out = drive(pts, 90)
    out += drive([(2000, y) for y in range(100, 501, 100)], 0, t0=out[-1][0] + 10, every=10)
    out += drive([(2000, y) for y in range(400, -1, -100)], 180, t0=out[-1][0] + 10, every=10)
    out += drive([(x, 0) for x in range(2200, 4001, 200)], 90, t0=out[-1][0] + 20)
    states, _ = roads.trip_bins(SPUR, out)
    assert states == ["w"] * 50


def test_driven_the_other_way():
    sh = shape((0, 0), (4000, 0))
    states, _ = roads.trip_bins(sh, drive(EAST, 90)[:10] + drive(EAST[::-1], 270, t0=500)[:5])
    # The bus drove east to 1800 m, then west from 4000 to 3200 m.
    assert states[:19] == ["w"] * 19
    assert set(states[32:]) <= {"a", "u"} and "a" in states[32:]


def test_loop_run_out_of_order():
    # Two parallel roads: the shape drives the south one east (0 to 2000),
    # crosses north, then the north one east (2500 to 4500 along). The bus
    # drives the north road first and the south road after.
    sh = shape((0, 0), (2000, 0), (0, 1000), (2000, 1000))
    north = drive([(x, 1000) for x in range(0, 2001, 200)], 90)
    south = drive([(x, 0) for x in range(0, 2001, 200)], 90, t0=600)
    states, _ = roads.trip_bins(sh, north + south)
    assert "o" in states
    assert states.count("w") >= 15


def test_positions_off_every_shape():
    sh = shape((0, 0), (4000, 0))
    pts = [*EAST[:10], (1800, 300), (1800, 400), *EAST[10:]]
    _, off = roads.trip_bins(sh, drive(pts, 90))
    assert len(off) == 2


def test_long_silence_leaves_bins_unseen():
    sh = shape((0, 0), (4000, 0))
    out = drive(EAST[:6], 90) + drive(EAST[15:], 90, t0=600)
    states, _ = roads.trip_bins(sh, out)
    assert set(states[11:29]) == {"u"}


def test_closest_uses_the_line_between_reports():
    out = drive([(0, 0), (400, 0)], 90)
    lat, lon = ll(200, 30)
    assert roads.closest(out, [(lat, lon)])[0] == pytest.approx(30, abs=0.5)
    # Two reports more than PAIR_S apart: only the reports themselves count.
    far = drive([(0, 0), (400, 0)], 90, every=roads.PAIR_S + 1)
    assert roads.closest(far, [(lat, lon)])[0] == pytest.approx((200**2 + 30**2) ** 0.5, abs=1)
    assert roads.closest([], [(lat, lon)]) == [float("inf")]


def _static() -> StaticData:
    stops = {
        "S1": ("Start", *ll(0, 0)),
        "S2": ("Spur end", *ll(2000, 500)),
        "S3": ("End", *ll(4000, 0)),
    }
    times = [{"trip_id": "T1", "stop_id": s, "stop_sequence": str(i + 1)}
             for i, s in enumerate(stops)]  # fmt: skip
    return StaticData(
        shapes={"SH": SPUR},
        trips={"T1": {"trip_id": "T1", "route_id": "R1", "shape_id": "SH"}},
        stop_times={"T1": times},
        stops={s: {"stop_id": s, "stop_name": n, "stop_lat": str(a), "stop_lon": str(b)}
               for s, (n, a, b) in stops.items()},
    ), stops  # type: ignore[return-value]  # fmt: skip


def _event(stop, along, status, tp=True, last=False):
    return {"trip_id": "T1", "route_id": "R1", "stop_id": stop, "is_timepoint": tp,
            "is_first_stop": stop == "S1", "is_last_stop": last, "stop_distance_m": along,
            "arrival_status": status if last else "not_applicable",
            "departure_status": "not_applicable" if last else status}  # fmt: skip


def _track():
    end = T0 + timedelta(seconds=400)
    return {"trip_id": "T1", "route_id": "R1", "shape_id": "SH", "vehicle_key": "B1",
            "reports_used": 21, "first_report_used": T0, "last_report_used": end,
            "relay_vehicle_key": None, "relay_from": None, "relay_to": None}  # fmt: skip


def _vehicles():
    return [{"vehicle_key": "B1", "vehicle_ts": T0 + timedelta(seconds=t), "lat": a, "lon": b,
             "bearing": br, "speed": sp} for t, a, b, br, sp in drive(EAST, 90)]  # fmt: skip


def test_trip_reports_leave_glitches_out():
    """Since quality/0.13.0: a GPS glitch (a report far off for one moment)
    is not one of the bus's positions, as in the stop events."""
    vehicles = _vehicles()
    spike = {**vehicles[5], "vehicle_ts": vehicles[5]["vehicle_ts"] + timedelta(seconds=10),
             "lat": vehicles[5]["lat"] + 0.05}  # fmt: skip
    reports = roads.trip_reports([_track()], [*vehicles, spike])
    assert len(reports["T1"]) == 21
    assert all(abs(r[1] - LAT) < 0.01 for r in reports["T1"])


def test_skipped_stops_and_the_near_check():
    static, stops = _static()
    tracks = [_track()]
    reports = roads.trip_reports(tracks, _vehicles())
    assert len(reports["T1"]) == 21
    events = [
        _event("S1", 0.0, "observed"),
        _event("S2", 2500.0, "skipped"),  # the bus never went up the spur
        _event("S3", 5000.0, "observed", last=True),
    ]
    out = roads.skipped_stops(events, tracks, reports, static, stops)
    rows = {r[1]: dict(zip(out["columns"], r, strict=True)) for r in out["rows"]}
    assert rows["S2"]["skipped"] == 1 and rows["S2"]["came_near"] == 0
    assert rows["S2"]["trip_ids"] == ["T1"]
    assert rows["S1"]["came_near"] == 1 and rows["S1"]["timed_not_near"] == 0
    assert out["timepoint_departures_skipped"] == 1
    assert out["stop_names"] == {"S2": "Spur end"}
    # A stop timed although the bus never came near it is counted.
    events[1] = _event("S2", 2500.0, "observed")
    out = roads.skipped_stops(events, tracks, reports, static, stops)
    rows = {r[1]: dict(zip(out["columns"], r, strict=True)) for r in out["rows"]}
    assert rows["S2"]["timed_not_near"] == 1


def test_driven_block_and_pool():
    static, stops = _static()
    tracks = [_track()]
    reports = roads.trip_reports(tracks, _vehicles())
    names = {s: v[0] for s, v in stops.items()}
    block = roads.driven(tracks, reports, static, names)
    (sh,) = block["shapes"]
    assert sh["shape_id"] == "SH" and sh["length_m"] == 5000.0
    assert [s for s, _ in sh["stops"]] == ["S1", "S2", "S3"]
    events = [_event("S1", 0.0, "observed"), _event("S2", 2500.0, "skipped"),
              _event("S3", 5000.0, "observed", last=True)]  # fmt: skip
    skipped = roads.skipped_stops(events, tracks, reports, static, stops)
    days = {f"2026-11-{d}": {"skipped": skipped, "driven": block} for d in range(20, 26)}
    full = roads.pool(days, {"R1": {"short_name": "9", "long_name": "Test"}})
    (route,) = full["routes"]
    (shp,) = route["shapes"]
    (stretch,) = [s for s in shp["stretches"] if s["class"] == "not_driven"]
    assert stretch["from_m"] == 2100.0 and stretch["length_m"] == 900.0
    assert stretch["trips_seen"] == 6 and stretch["trips_left_out"] == 6
    assert stretch["same_every_trip"] is True
    assert [s["stop_name"] for s in stretch["stops_inside"]] == ["Spur end"]
    (row,) = full["skipped_stops"]["rows"]
    assert row["stop_name"] == "Spur end" and row["pattern"] == "every_trip"
    assert row["skipped"] == 6 and row["came_near"] == 0
    assert row["shape_class_at_stop"] == {"not_driven": 6}
    assert row["trips_skipped"] == {"T1": sorted(days)}
    short = roads.summary(full)
    assert short["skipped_every_trip"] == 1
    assert short["stretches"][0]["class"] == "not_driven"


@pytest.mark.parametrize(
    ("counts", "cls"),
    [
        ({"w": 10}, "driven"),
        ({"w": 9, "n": 1}, "driven"),
        ({"n": 10}, "not_driven"),
        ({"w": 1, "n": 9}, "not_driven"),
        ({"w": 4, "n": 6}, "varies"),
        ({"a": 6, "w": 4}, "other_way"),
        ({"o": 5, "w": 5}, "out_of_order"),
        ({"w": 4, "u": 20}, "few_trips"),
    ],
)
def test_bin_classes(counts, cls):
    from collections import Counter

    assert roads._class(Counter(counts)) == cls


def test_trip_driven_only_the_other_way():
    sh = shape((0, 0), (4000, 0))
    states, _ = roads.trip_bins(sh, drive(EAST[::-1], 270))
    assert set(states) <= {"a", "u"} and states.count("a") >= 38


def test_no_position_on_the_shape():
    sh = shape((0, 0), (4000, 0))
    states, off = roads.trip_bins(sh, drive([(x, 1000) for x in range(0, 4001, 200)], 90))
    assert states == ["u"] * 40 and len(off) == 21


def test_shape_that_draws_a_road_twice():
    flags = roads.doubles_back(SPUR)
    assert flags[21] == "t" and flags[28] == "t"  # the spur's two legs lie on one road
    assert flags[5] == "f" and flags[45] == "f"
    straight = roads.doubles_back(shape((0, 0), (4000, 0)))
    assert set(straight) == {"f"}


def test_split_moves_the_blocks_to_their_own_file():
    m = {"service_date": "2026-11-24", "quality_version": "quality/0.11.0",
         "events": {"quiet": {}, "skipped": {"rows": []}, "driven": {"shapes": []}}}  # fmt: skip
    road = roads.split(m)
    assert road == {"service_date": "2026-11-24", "quality_version": "quality/0.11.0",
                    "skipped": {"rows": []}, "driven": {"shapes": []}}  # fmt: skip
    assert m["events"] == {"quiet": {}}
    assert roads.split({"service_date": "2026-11-19", "events": None}) is None


def test_an_on_request_stop_nobody_asked_for_counts_as_left_out():
    static, stops = _static()
    tracks = [_track()]
    reports = roads.trip_reports(tracks, _vehicles())
    events = [_event("S1", 0.0, "observed"), _event("S2", 2500.0, "on_request"),
              _event("S3", 5000.0, "observed", last=True)]  # fmt: skip
    out = roads.skipped_stops(events, tracks, reports, static, stops)
    rows = {r[1]: dict(zip(out["columns"], r, strict=True)) for r in out["rows"]}
    assert rows["S2"]["skipped"] == 1 and rows["S2"]["on_request"] == 1
    # Only tracking's own "skipped" counts as an untimed departure.
    assert out["timepoint_departures_skipped"] == 0
