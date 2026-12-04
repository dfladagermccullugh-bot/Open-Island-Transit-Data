"""Where and why the feed goes quiet (pipeline/quality/quiet.py)."""

from collections import Counter
from datetime import UTC, datetime, timedelta

from pipeline.quality import quiet
from pipeline.quality.stops import stop_coverage

T0 = datetime(2026, 11, 24, 20, 0, tzinfo=UTC)  # 12:00 Pacific
START = datetime(2026, 11, 19, tzinfo=UTC)
LAT, LON = 48.30, -122.64
DLAT = 0.0009  # about 100 m north


def at(s: float) -> datetime:
    return T0 + timedelta(seconds=s)


STOPS = {
    "END": ("Harbor Station", LAT, LON),
    "MID": ("Main St", LAT + 30 * DLAT, LON),
    "FAR": ("Far stop", LAT + 60 * DLAT, LON),
}


def reports(bus, points, speed=8.0, trip="T1"):
    """(seconds, metres north of END) -> vehicle rows; seen 4 s after, listed once."""
    return [
        {"vehicle_key": bus, "trip_id": trip, "vehicle_ts": at(t), "lat": LAT + m / 100 * DLAT,
         "lon": LON, "speed": speed if t else 0.0, "first_requested_at": at(t + 4),
         "last_requested_at": at(t + 4)}
        for t, m in points
    ]  # fmt: skip


def event(trip, stop, seq, sched, status, before=None, after=None, bus="B1", first=False,
          last=False, route="R1"):  # fmt: skip
    return {"trip_id": trip, "route_id": route, "stop_id": stop, "stop_sequence": seq,
            "vehicle_key": bus, "is_first_stop": first, "is_last_stop": last,
            "is_timepoint": True, "scheduled_arrival": at(sched), "scheduled_departure": at(sched),
            "arrival_time": None, "departure_time": None,
            "arrival_status": status if last else "not_applicable",
            "departure_status": "not_applicable" if last else status,
            "report_before": at(before) if before is not None else None,
            "report_after": at(after) if after is not None else None}  # fmt: skip


def fetches(times, status=200):
    return [{"feed": "vehiclePositions", "requested_at": at(t), "http_status": status}
            for t in times]  # fmt: skip


EVERY_20 = fetches(range(-600, 3600, 20))


def other_bus():
    """A second bus reporting every 20 s all along, far away."""
    return reports("B2", [(t, 6000) for t in range(-600, 3600, 20)], trip="T9")


def test_a_bus_parked_at_the_end_of_its_route_goes_quiet_at_layover():
    # B1 stands at END from -300 s, last heard at 0, back at 900 s 300 m up the road.
    v = reports("B1", [(t, 0) for t in range(-300, 1, 20)], speed=0.0)
    v += reports("B1", [(900, 300), (920, 460)])
    ev = [event("T1", "END", 1, 600, "gap", before=0, after=900, first=True)]
    q = quiet.measure(ev, [], v + other_bus(), EVERY_20, STOPS, START)
    assert q["departures"] == 1 and q["by_class"]["layover"] == 1
    cols, rows = q["spells"]["columns"], q["spells"]["rows"]
    s = dict(zip(cols, rows[0], strict=True))
    assert s["class"] == "layover" and s["quiet_s"] == 900 and s["stop_name"] == "Harbor Station"
    assert s["at_route_end"] and s["others_before"] == 1 and s["others_after"] == 1
    assert s["first_seen_age_s"] == 4 and s["last_seen_age_s"] == 4
    assert s["moved_m"] is not None and 290 < s["moved_m"] < 310
    assert s["hour"] == 12 and s["departures"] == 1 and s["route_ids"] == ["R1"]


def test_reports_between_the_tracked_ones_mean_the_bus_kept_reporting():
    # Reports at 60 to 280 s exist but tracking used only 40 and 300 (they were off the shape).
    v = reports("B1", [(t, 20 * t) for t in range(0, 401, 20)])
    ev = [event("T1", "MID", 3, 200, "gap", before=40, after=300)]
    q = quiet.measure(ev, [], v + other_bus(), EVERY_20, STOPS, START)
    assert q["by_class"]["kept_reporting"] == 1 and q["spells"]["count"] == 0
    assert q["kept_reporting_by_route"] == {"R1": 1}


def test_not_reached_split_by_whether_the_bus_spoke_again_soon():
    soon = reports("B1", [(t, 20 * t) for t in range(0, 301, 20)])
    ev = [event("T1", "FAR", 5, 400, "not_reached", before=100, last=True)]
    q = quiet.measure(ev, [], soon + other_bus(), EVERY_20, STOPS, START)
    assert q["by_class"]["kept_reporting"] == 1  # next report 20 s later
    never = reports("B1", [(t, 20 * t) for t in range(0, 101, 20)])
    q = quiet.measure(ev, [], never + other_bus(), EVERY_20, STOPS, START)
    assert q["by_class"]["rest_of_day"] == 1
    s = dict(zip(q["spells"]["columns"], q["spells"]["rows"][0], strict=True))
    assert s["back_at"] is None and s["quiet_s"] is None


def test_our_failed_requests_or_a_silent_feed_are_told_apart_from_one_bus():
    v = reports("B1", [(t, 20 * t) for t in range(0, 101, 20)] + [(700, 9000)])
    ev = [event("T1", "MID", 3, 300, "gap", before=100, after=700)]
    # Our requests failed from 100 to 400 s.
    bad = [f for f in EVERY_20 if not 100 < (f["requested_at"] - T0).total_seconds() < 400]
    q = quiet.measure(ev, [], v + other_bus(), bad, STOPS, START)
    assert q["by_class"]["our_requests"] == 1
    # Every other bus fell silent too.
    others = reports("B2", [(t, 6000) for t in range(-600, 101, 20)], trip="T9")
    q = quiet.measure(ev, [], v + others, EVERY_20, STOPS, START)
    assert q["by_class"]["feed_wide"] == 1
    # Only this bus: a moving bus that came back far away, along the route.
    q = quiet.measure(ev, [], v + other_bus(), EVERY_20, STOPS, START)
    assert q["by_class"]["along_route"] == 1


def test_a_relay_bus_and_an_unknown_report_are_handled():
    v = reports("B7", [(0, 0), (20, 160), (700, 5000)])
    ev = [event("T1", "MID", 3, 300, "gap", before=20, after=700, bus="B1")]
    tracks = [{"trip_id": "T1", "relay_vehicle_key": "B7"}]
    q = quiet.measure(ev, tracks, v + other_bus(), EVERY_20, STOPS, START)
    assert q["by_class"]["along_route"] == 1
    q = quiet.measure(ev, [], v + other_bus(), EVERY_20, STOPS, START)
    assert q["by_class"]["unmatched"] == 1


def test_counts_match_stop_coverage_and_one_spell_holds_several_departures():
    v = reports("B1", [(t, 20 * t) for t in range(0, 101, 20)] + [(900, 9000)])
    ev = [
        event("T1", "MID", 3, 300, "gap", before=100, after=900),
        event("T1", "MID", 4, 360, "gap", before=100, after=900),
        event("T1", "FAR", 5, 400, "skipped"),
        event("T0", "FAR", 5, -10 * 86400, "gap", before=100, after=900),  # before collection
    ]
    q = quiet.measure(ev, [], v + other_bus(), EVERY_20, STOPS, START)
    reasons = stop_coverage(ev, START)["timepoints"]["not_observed_by_reason"]
    assert q["departures"] == reasons["gap"] + reasons["not_reached"] == 2
    assert sum(q["by_class"].values()) == q["departures"]
    assert q["spells"]["count"] == 1 and q["spells"]["rows"][0][-1] == 2


def test_pool_ranks_places_and_names_their_pattern():
    def block(rows):
        cols = list(quiet.SPELL_COLUMNS)
        empty = dict.fromkeys(quiet.CLASSES, 0)
        return {"by_class": {**empty, "layover": len(rows)},
                "by_reason": {r: dict(empty) for r in quiet.REASONS},
                "kept_reporting_by_route": {"R1": 1},
                "spells": {"columns": cols, "rows": [[r.get(c) for c in cols] for r in rows]},
                "all_reports_first_seen_age_s_median": 4.0}  # fmt: skip

    def spell(bus, name, cls, hour=12, moved=300.0, departures=1):
        return {"vehicle_key": bus, "stop_name": name, "stop_id": name[:3], "class": cls,
                "hour": hour, "moved_m": moved, "quiet_s": 600.0, "departures": departures,
                "route_ids": ["R1"], "first_seen_age_s": 9.0, "last_seen_age_s": 110.0}  # fmt: skip

    blocks = {
        f"2026-11-2{k}": block(
            [
                spell(f"B{k}", "Harbor", "layover", departures=2),
                spell(f"B{k}", "Hill", "along_route", hour=19, moved=2000.0),
            ]
        )
        for k in range(3)
    }
    p = quiet.pool(blocks)
    assert [x["stop_name"] for x in p["places"]] == ["Harbor", "Hill"]
    harbor, hill = p["places"]
    assert harbor["pattern"] == "layover" and harbor["departures"] == 6 and harbor["buses"] == 3
    assert hill["pattern"] == "dead_spot" and hill["by_hour_band"]["evening"] == 3
    assert p["spells"] == 6 and p["kept_reporting_by_route"] == {"R1": 3}
    assert quiet.pattern(Counter(along_route=1), 1, 1, 1, 1) == "mixed"


def test_minutes_the_standby_filled_count_as_answers(tmp_path):
    """Since quality/0.13.0 (outside review of December 2): the standby
    collector's answers that the archive kept for minutes the main collector
    missed are good answers too. The quality stage reads them from the
    day's standby file and adds them to the main fetches."""
    import pyarrow as pa
    import pyarrow.parquet as pq

    from pipeline.common import sha256_file
    from pipeline.quality.__main__ import FETCH_COLUMNS, standby_answers

    v = reports("B1", [(t, 20 * t) for t in range(0, 101, 20)] + [(700, 9000)])
    ev = [event("T1", "MID", 3, 300, "gap", before=100, after=700)]
    main = [f for f in EVERY_20 if not 100 < (f["requested_at"] - T0).total_seconds() < 400]
    filled = [{**f, "fetch_id": -k} for k, f in enumerate(fetches(range(120, 400, 60)), 1)]
    day = "2026-11-24"
    path = tmp_path / f"standby-{day}.parquet"
    cols = {c: [f.get(c) for f in filled] for c in FETCH_COLUMNS}
    pq.write_table(pa.table(cols), path)
    raw = {"service_date": day, "release_tag": "raw-2026-11",
           "files": [{"name": path.name, "sha256": sha256_file(path)}],
           "standby": {"status": "ok", "files": [path.name]}}  # fmt: skip
    standby = standby_answers(raw, tmp_path, "owner/repo")
    assert len(standby) == len(filled)
    q = quiet.measure(ev, [], v + other_bus(), main + standby, STOPS, START)
    assert q["by_class"]["our_requests"] == 0
    assert standby_answers({**raw, "standby": {"status": "ok", "files": []}}, tmp_path, "x") == []
