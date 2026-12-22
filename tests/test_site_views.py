"""Stop and trip views for the site (``scripts/site_views.py``)."""

import json
from pathlib import Path

import pytest

from pipeline.common import schedule_day
from tests.test_golden import replay  # noqa: F401  (fixture)

REPO_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def site_views(monkeypatch):
    monkeypatch.syspath_prepend(str(REPO_ROOT / "scripts"))
    import site_views

    return site_views


def test_views_match_the_day_files_and_refuse_a_changed_file(tmp_path, replay, site_views):  # noqa: F811
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 0

    index = json.loads((out / "views" / "stops" / "index.json").read_text())
    assert index["stops"], "no stop in the index"
    total = 0
    for s in index["stops"]:
        rows = json.loads((out / "views" / "stops" / f"{s['stop_id']}.json").read_text())["rows"]
        assert len(rows) == s["departures"]
        total += len(rows)
    by_route_stop = 0
    for d in index["days"]:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        by_route_stop += sum(
            b["scheduled"] for ss in day.get("by_route_stop", {}).values() for b in ss.values()
        )
    assert total == by_route_stop
    trips = list((out / "views" / "trips").glob("*.json"))
    assert trips and all(json.loads(p.read_text())["trips"] for p in trips)

    # A departure missing from the views is a problem the build stops on.
    files = site_views.stop_event_files(data, releases)
    _, stops, _ = site_views.build(data, files)
    first = next(iter(stops))
    stops[first] = stops[first][1:]
    assert site_views.check(data, files, stops)

    # A Release file that is not the published one is refused. Change a file
    # the views read (every copy of its day's file): the first file that rglob
    # lists depends on the machine and may be one they never read.
    day = sorted(files)[0]
    names = sorted(releases.rglob(f"stop-events-{day}*.parquet"))
    assert names
    for name in names:
        name.write_bytes(name.read_bytes() + b"x")
    with pytest.raises(SystemExit, match="SHA-256"):
        site_views.stop_event_files(data, releases)


def test_replay_keeps_every_report_but_glitches_and_every_timed_stop(tmp_path, replay, site_views):  # noqa: F811
    import io
    from itertools import accumulate

    import pyarrow.parquet as pq

    from pipeline import glitch
    from pipeline.events.ontime import classify

    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases = world / "data-branch", world / "releases"
    views = site_views.replay_views(data, releases)
    assert views, "no replay"
    vehicles = site_views.release_files(data, releases, "vehicles", 0, set(views))
    events = site_views.release_files(data, releases, "stop-events", 0, set(views))
    for d, v in views.items():
        rows = [
            r for r in pq.read_table(io.BytesIO(vehicles[d])).to_pylist() if r["lat"] is not None
        ]
        removed = glitch.flag(rows).removed
        kept = {(r["vehicle_key"], r["vehicle_ts"]) for r in rows} - removed
        assert sum(len(b["t"]) for b in v["buses"]) == len(kept)
        for b in v["buses"]:
            t = list(accumulate(b["t"]))
            assert t == sorted(t) and len(set(t)) == len(t)
            lat = [x / v["scale"] for x in accumulate(b["lat"])]
            assert all(47 < x < 49 for x in lat)
            assert b["trips"][0][0] == 0
        timed = sum(
            1
            for e in pq.read_table(io.BytesIO(events[d])).to_pylist()
            if e["is_timepoint"]
            and classify(e)[1] is not None
            and any(tr["trip_id"] == e["trip_id"] for tr in v["trips"])
        )
        assert sum(len(tr["timed"]) for tr in v["trips"]) == timed


def test_views_leave_out_on_request_stops_as_the_day_files_do(tmp_path, replay, site_views):  # noqa: F811
    import io

    import pyarrow as pa
    import pyarrow.parquet as pq

    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases = world / "data-branch", world / "releases"
    files = site_views.stop_event_files(data, releases)
    _, before, _ = site_views.build(data, files)
    d = sorted(files)[0]
    table = pq.read_table(io.BytesIO(files[d]))
    events = table.to_pylist()
    e = next(e for e in events if e["is_timepoint"] and not e["is_last_stop"]
             and e["departure_status"] == "observed")  # fmt: skip
    e["departure_status"], e["departure_time"] = "on_request", None
    buf = io.BytesIO()
    pq.write_table(pa.Table.from_pylist(events, schema=table.schema), buf)
    _, after, _ = site_views.build(data, {**files, d: buf.getvalue()})
    assert len(after[e["stop_id"]]) == len(before[e["stop_id"]]) - 1


def test_route_views_add_up_to_the_day_files_and_to_the_stops(tmp_path, replay, site_views):  # noqa: F811
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 0
    index = json.loads((out / "views" / "stops" / "index.json").read_text())
    routes = {p.stem: json.loads(p.read_text()) for p in (out / "views" / "routes").glob("*.json")}
    assert routes, "no route view"
    keys = ("scheduled", "observed", "on_time", "early", "late")
    want = dict.fromkeys(keys, 0)
    for d in index["days"]:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        for k in keys:
            want[k] += day[k]
    for k in keys:
        assert sum(r[k] for r in routes.values()) == want[k], k
        assert sum(s[k] for s in index["stops"]) == want[k], k
    for r in routes.values():
        assert r["on_time"] + r["early"] + r["late"] == r["observed"] <= r["scheduled"]
        for part in ("by_day_type", "by_hour"):
            assert sum(b["scheduled"] for b in r[part].values()) == r["scheduled"], part
            assert sum(b["on_time"] for b in r[part].values()) == r["on_time"], part
        assert sum(r["minutes_late"]["counts"]) == r["observed"]
        for b in r["by_day_type"].values():
            assert sum(b["minutes_late"]["counts"]) == b["observed"]
        assert sum(s["scheduled"] for d in r["directions"] for s in d["stops"]) == r["scheduled"]
        for t, b in r["by_day_type"].items():
            for k in ("scheduled", "observed", "on_time"):
                parts = (s["by_day_type"].get(t, {}) for d in r["directions"] for s in d["stops"])
                assert sum(x.get(k, 0) for x in parts) == b[k], (t, k)
        for d in r["directions"]:
            for s in d["stops"]:
                # views/0.3.1: a stop's days add up to its own counts.
                for k in ("scheduled", "observed", "on_time"):
                    assert sum(b[k] for b in s["by_day_type"].values()) == s[k], k
                med = s["minutes_late_median"]
                if med is not None:
                    assert s["minutes_late_p25"] <= med <= s["minutes_late_p75"]

    trend = json.loads((out / "views" / "trends" / "hour-weekday.json").read_text())
    for k in ("scheduled", "observed", "on_time"):
        assert sum(c[k] for hours in trend["cells"].values() for c in hours.values()) == want[k]

    # Every hour of every day, and the departures behind it (views/0.4.0).
    grid = json.loads((out / "views" / "trends" / "hour-date.json").read_text())
    assert grid["days"] == index["days"] == sorted(grid["hours"])
    for d in grid["days"]:
        listed = json.loads((out / "views" / "trends" / "hours" / f"{d}.json").read_text())
        rows = [dict(zip(listed["columns"], r, strict=True)) for r in listed["rows"]]
        assert len({(r["trip_id"], r["stop_sequence"]) for r in rows}) == len(rows)
        for hour, cell in grid["hours"][d].items():
            due = [r for r in rows if int(r["scheduled"][:2]) == int(hour)]
            results = [r["result"] for r in due]
            timed = [r for r in due if r["minutes_late"] is not None]
            assert cell == [
                len(due), len(timed), *(results.count(k) for k in ("on_time", "early", "late"))
            ]  # fmt: skip

    # A route figure that no longer matches the day files stops the build.
    files = site_views.stop_event_files(data, releases)
    _, stops, _ = site_views.build(data, files)
    names = {s["stop_id"]: s["name"] for s in index["stops"]}
    views = site_views.route_views(stops, names)
    first = next(iter(views))
    views[first]["on_time"] += 1
    assert site_views.check_routes(data, sorted(files), views)
    cells, lists = site_views.hour_views(stops)
    assert site_views.check_hours(data, index["days"], cells, lists) == []
    day = index["days"][0]
    next(iter(cells["hours"][day].values()))[2] += 1
    lists[day] = lists[day][1:]
    assert len(site_views.check_hours(data, index["days"], cells, lists)) == 2


def test_day_types_follow_the_calendar(site_views):
    assert schedule_day("2026-11-20") == "weekday"  # a Friday
    assert schedule_day("2026-11-21") == "saturday"
    assert schedule_day("2026-11-22") == "sunday"


def test_the_stop_index_places_each_stop_from_the_route_map(tmp_path, replay, site_views):  # noqa: F811
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 0
    index = json.loads((out / "views" / "stops" / "index.json").read_text())
    key = json.loads((data / "ontime" / "recent.json").read_text())["timepoints"]
    stops = json.loads((data / "maps" / f"{key}.json").read_text())["timepoint_stops"]
    where = {s["stop_id"]: (s["lon"], s["lat"]) for s in stops}
    for s in index["stops"]:
        if s["stop_id"] in where:
            assert (s["lon"], s["lat"]) == where[s["stop_id"]]
    assert any("lon" in s for s in index["stops"])


def test_views_leave_out_days_without_service_and_follow_the_route_tables(
    tmp_path,
    replay,  # noqa: F811
    site_views,
):
    # Neon's review (December 2): the views took the last 28 archived days,
    # Thanksgiving included, so route 60's card said 15% not timed (666 of
    # 4,477) above 3,811 of 4,021. They now take the days of the route tables
    # (ontime/recent.json): days with service only, and from a timetable
    # change on, only the days since it.
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    recent = json.loads((data / "ontime" / "recent.json").read_text())
    assert "2026-11-26" in recent["days_without_service"]
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 0
    index = json.loads((out / "views" / "stops" / "index.json").read_text())
    assert "2026-11-26" not in index["days"]
    assert index["days"] == ["2026-11-24", "2026-11-25"]
    route = next((out / "views" / "routes").glob("*.json"))
    assert json.loads(route.read_text())["days"] == index["days"]
    # The trip views still offer the last days with service.
    both = {"2026-11-24", "2026-11-25"}
    assert {p.stem for p in (out / "views" / "trips").glob("*.json")} == both
    # Every stop of a trip is named, timepoint or not (from the crosswalk).
    trip_day = json.loads((out / "views" / "trips" / "2026-11-24.json").read_text())
    ids = {r[1] for rows in trip_day["trips"].values() for r in rows}
    assert ids and ids <= set(trip_day["stop_names"])

    # After a schedule change the route tables start over, and so do the views.
    recent["first_service_date"] = "2026-11-25"
    (data / "ontime" / "recent.json").write_text(json.dumps(recent))
    out2 = tmp_path / "site2"
    assert site_views.main([str(data), str(out2), "--releases", str(releases)]) == 0
    index2 = json.loads((out2 / "views" / "stops" / "index.json").read_text())
    assert index2["days"] == ["2026-11-25"]
    assert {p.stem for p in (out2 / "views" / "trips").glob("*.json")} == both


def test_stops_in_a_direction_follow_the_stop_order(site_views):
    # Neon's review: stops were ordered by their median scheduled time, which
    # can misorder a loop; the trips' own stop order comes first now.
    rows = {
        "A": [["2026-11-24", "R", "t1", "08:00", 0.0, "on_time", "own", 1]],
        "B": [["2026-11-24", "R", "t1", "08:30", 0.0, "on_time", "own", 3]],
        "C": [["2026-11-24", "R", "t1", "08:30", 0.0, "on_time", "own", 2]],
    }
    view = site_views.route_views(rows, {"A": "A", "B": "B", "C": "C"})
    assert [s["stop_id"] for s in view["R"]["directions"][0]["stops"]] == ["A", "C", "B"]


# DUE-42 (December 15, 2026): ids from the feed name view files, so an id
# that could leave the views folder stops the build instead of writing.


@pytest.mark.parametrize(
    "bad", ["../escape", "..", "a/b", "a\\b", "/etc/passwd", "", ".hidden", "x" * 200, "a b", "é"]
)
def test_an_unsafe_id_never_becomes_a_view_path(tmp_path, site_views, bad):
    folder = tmp_path / "views" / "stops"
    folder.mkdir(parents=True)
    with pytest.raises(ValueError):
        site_views.view_path(folder, bad)


def test_real_ids_and_dates_become_paths_inside_the_folder(tmp_path, site_views):
    folder = tmp_path / "views" / "routes"
    folder.mkdir(parents=True)
    for ok in ("178149", "9430", "1155190", "411C", "A.b_c-d~1"):
        assert site_views.view_path(folder, ok) == folder / f"{ok}.json"
    assert site_views.view_path(folder, "2026-11-20", date=True).name == "2026-11-20.json"
    for bad in ("2026-11-20/../x", "20261120", "../2026-11-20"):
        with pytest.raises(ValueError):
            site_views.view_path(folder, bad, date=True)


def test_a_hostile_stop_id_stops_the_build_and_writes_nothing_outside(
    tmp_path,
    replay,  # noqa: F811
    site_views,
    monkeypatch,
):
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    real_build = site_views.build

    def hostile(*args, **kwargs):
        index, stops, trips = real_build(*args, **kwargs)
        sid = next(iter(stops))
        stops["../../canary"] = stops.pop(sid)
        return index, stops, trips

    monkeypatch.setattr(site_views, "build", hostile)
    monkeypatch.setattr(site_views, "check", lambda *a: [])
    monkeypatch.setattr(site_views, "check_routes", lambda *a: [])
    # Since views/0.3.0 the marks find no record at the renamed stop, so the
    # build stops before it writes anything.
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 1
    assert not list(tmp_path.rglob("canary.json")) and not out.exists()
    # With that check silenced too, the path guard still refuses the id.
    monkeypatch.setattr(site_views, "add_marks", lambda *a: [])
    with pytest.raises(ValueError, match="unsafe id"):
        site_views.main([str(data), str(out), "--releases", str(releases)])
    assert not list(tmp_path.rglob("canary.json"))


def test_minutes_late_never_contradicts_the_result():
    """Sprint 7's open question (DUE-15/DUE-21): the result is decided on
    the unrounded seconds, so 300.2 s late rounds to 5.00 yet is late. The
    table shows 5.01 (and -1.01 for 60.2 s early), and nothing else moves."""
    from scripts.site_views import minutes_late

    assert minutes_late(300.2, "late") == 5.01
    assert minutes_late(300.0118, "late") == 5.01
    assert minutes_late(-60.2, "early") == -1.01
    assert minutes_late(300.0, "on_time") == 5.0
    assert minutes_late(-60.0, "on_time") == -1.0
    assert minutes_late(301.0, "late") == round(301 / 60, 2)
    assert minutes_late(-75.0, "on_time") == -1.25  # early at a last stop counts on time
    assert minutes_late(123.4, "on_time") == round(123.4 / 60, 2)
