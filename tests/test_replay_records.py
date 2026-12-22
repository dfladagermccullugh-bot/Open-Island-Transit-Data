"""The replay's stop records and the stop rows' marks (``views/0.3.0``,
Service Atlas P2 commit E, ``scripts/site_views.py``).

Each replay day gets ``<day>.records.json`` beside it, bound to it by SHA-256
and size in ``replay/index.json``; each stop row of a replay day that the stop
views count gets a ninth value, its record's mark. The build check
(``check_publication``) reads the files as written. Codex's review of
December 18, 2026 (handoff Section 18) found five inconsistent publications
that the scratch check accepted; each has a test here that fails without its
check (``scripts/check_mutants.py``, mutants ``E-*``).
"""

from __future__ import annotations

import hashlib
import io
import json
import shutil
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path

import pytest

from pipeline.config import PACIFIC
from tests.test_golden import replay  # noqa: F401  (fixture)

REPO_ROOT = Path(__file__).resolve().parents[1]
EIGHT = ["service_date", "route_id", "trip_id", "scheduled", "minutes_late", "result",
         "report_source", "stop_sequence"]  # fmt: skip


@pytest.fixture
def site_views(monkeypatch):
    monkeypatch.syspath_prepend(str(REPO_ROOT / "scripts"))
    import site_views

    return site_views


@pytest.fixture
def built(tmp_path, replay, site_views):  # noqa: F811
    """The golden world, and its views built with the default windows."""
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 0
    return data, releases, out / "views"


def load(path: Path):
    return json.loads(path.read_bytes())


def marked_row(views: Path) -> tuple[str, list]:
    """A stop and one of its marked rows (a timed one when there is one)."""
    index = load(views / "stops" / "index.json")
    marked = set(index["mark"]["days"])
    best = None
    for s in index["stops"]:
        for r in load(views / "stops" / f"{s['stop_id']}.json")["rows"]:
            if r[0] in marked:
                if r[4] is not None:
                    return s["stop_id"], r
                best = best or (s["stop_id"], r)
    assert best, "no marked row"
    return best


# --- The publication ---------------------------------------------------------


def test_each_replay_day_has_its_record_file_bound_by_sha256(built, site_views):
    data, _, views = built
    index = load(views / "replay" / "index.json")
    days = index["days"]
    assert days and index["records"]["views_version"] == site_views.VIEWS_VERSION == "views/0.3.1"
    assert sorted(index["records"]["days"]) == days
    for d in days:
        entry = index["records"]["days"][d]
        replay_b = (views / "replay" / f"{d}.json").read_bytes()
        rec_b = (views / "replay" / f"{d}.records.json").read_bytes()
        assert entry["replay"] == {
            "sha256": hashlib.sha256(replay_b).hexdigest(),
            "bytes": len(replay_b),
        }
        sha = hashlib.sha256(rec_b).hexdigest()
        assert entry["records"] == {"file": f"{d}.records.json", "sha256": sha, "bytes": len(rec_b)}
        rec = load(views / "replay" / f"{d}.records.json")
        assert rec["pair"] == {
            "replay_sha256": entry["replay"]["sha256"],
            "replay_bytes": len(replay_b),
        }
        # The production denominator: the on-time day file's own totals.
        day = load(data / "ontime" / "days" / f"{d}.json")
        assert rec["counts"]["counted"] == day["scheduled"] == entry["counted"]
        assert rec["counts"]["timed"] == day["observed"] == entry["timed"]
        left = sum(
            (day.get(k) or {}).get("timepoint_events_left_out", 0)
            for k in ("on_request", "canceled")
        )
        assert rec["counts"]["excluded"] == left == len(rec["excluded"]["rows"])
        # Every mark is the SHA-256 prefix of its record's canonical fields.
        for trip, rows in rec["by_trip"].items():
            assert len({r[0] for r in rows}) == len(rows)
            for r in rows:
                bus = rec["buses"][r[9]] if r[9] >= 0 else None
                fields = site_views.canonical(
                    d, r[1], trip, r[0], rec["routes"][r[2]]["route_id"], r[6], r[3], r[4], r[7],
                    rec["results"][r[5]], rec["report_sources"][r[8]] if r[8] >= 0 else None, bus,
                    rec["bus_problems"].get(f"{trip}~{r[0]}"),
                )  # fmt: skip
                assert hashlib.sha256(fields).hexdigest()[:8] == r[10]
    assert site_views.check_publication(views) == []


def test_replay_days_keep_their_bytes(built, site_views):
    """A replay day is written exactly as before views/0.3.0."""
    data, releases, views = built
    events, vehicles = site_views.replay_inputs(data, releases)
    assert sorted(events) == load(views / "replay" / "index.json")["days"]
    for d in events:
        before = (
            json.dumps(site_views.replay_day(d, vehicles[d], events[d]), separators=(",", ":"))
            + "\n"
        )
        assert (views / "replay" / f"{d}.json").read_bytes() == before.encode()


def test_stop_rows_keep_eight_values_and_get_a_mark_on_replay_days_only(built, site_views):
    data, releases, views = built
    index = load(views / "stops" / "index.json")
    replay_days = load(views / "replay" / "index.json")["days"]
    assert index["columns"] == [*EIGHT, "mark"]
    assert index["mark"] == {
        "version": "s1",
        "hex": 8,
        "days": sorted(set(replay_days) & set(index["days"])),
    }
    # The rows as views/0.2.2 wrote them: same values, same order.
    files = site_views.stop_event_files(data, releases)
    window = sorted(set(site_views.window_days(data)) & set(files))
    _, before, _ = site_views.build(data, files, 1, window)
    marked = set(index["mark"]["days"])
    n_marked = 0
    for s in index["stops"]:
        rows = load(views / "stops" / f"{s['stop_id']}.json")["rows"]
        assert [r[:8] for r in rows] == before[s["stop_id"]]
        for r in rows:
            assert len(r) == (9 if r[0] in marked else 8)
            n_marked += len(r) == 9
    assert n_marked > 0


def test_current_readers_read_the_new_rows_as_before(built, site_views):
    """The Stops page names each value by the index's columns (site/stops.qmd:
    ``Object.fromEntries(cols.map((c, i) => [c, r[i]]))``); the Replay page
    reads ``index.days`` only. With the new files, with an index cached from
    before and a stop file from after, and the other way round, every reader
    sees the eight values it saw before."""
    _, _, views = built
    index = load(views / "stops" / "index.json")

    def page(cols, row):  # the page's mapping: a missing value is undefined
        return {c: row[i] if i < len(row) else None for i, c in enumerate(cols)}

    for s in index["stops"][:20]:
        for r in load(views / "stops" / f"{s['stop_id']}.json")["rows"]:
            old = page(EIGHT, r[:8])
            new = page(index["columns"], r)
            assert {k: new[k] for k in EIGHT} == old
            assert page(EIGHT, r) == old  # an old index with a new file
            assert {
                k: page(index["columns"], r[:8])[k] for k in EIGHT
            } == old  # new index, old file
    replay_index = load(views / "replay" / "index.json")
    assert all(isinstance(d, str) and not d.endswith("records") for d in replay_index["days"])


# --- Windows, missing days and timetable changes -----------------------------


def test_a_replay_day_without_service_gets_records_and_no_stop_rows(built, site_views):
    data, _, views = built
    recent = load(data / "ontime" / "recent.json")
    off = set(recent["days_without_service"])
    replay_days = load(views / "replay" / "index.json")["days"]
    held = sorted(off & set(replay_days))
    assert held, "the golden world's replay holds Thanksgiving, a day without service"
    stops = load(views / "stops" / "index.json")
    for d in held:
        rec = load(views / "replay" / f"{d}.records.json")
        day = load(data / "ontime" / "days" / f"{d}.json")
        assert (
            rec["counts"]["counted"] == day["scheduled"]
            and rec["counts"]["timed"] == day["observed"]
        )
        assert d not in stops["days"] and d not in stops["mark"]["days"]


@pytest.mark.parametrize(
    ("replay_days", "first_service_date"),
    [(14, None), (2, None), (1, None), (14, "2026-11-25"), (2, "2026-11-25")],
)
def test_marks_follow_both_windows(tmp_path, replay, site_views, replay_days, first_service_date):  # noqa: F811
    """The stop views count the route tables' days (after a timetable change,
    only the days since it); the replay holds the last days with stop events.
    Only the days in both get a mark, whichever window is shorter."""
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    if first_service_date:
        recent = load(data / "ontime" / "recent.json")
        recent["first_service_date"] = first_service_date
        (data / "ontime" / "recent.json").write_text(json.dumps(recent))
    args = [str(data), str(out), "--releases", str(releases), "--replay-days", str(replay_days)]
    assert site_views.main(args) == 0
    views = out / "views"
    rdays = load(views / "replay" / "index.json")["days"]
    sindex = load(views / "stops" / "index.json")
    assert sindex["mark"]["days"] == sorted(set(rdays) & set(sindex["days"]))
    assert len(rdays) <= replay_days
    for s in sindex["stops"]:
        for r in load(views / "stops" / f"{s['stop_id']}.json")["rows"]:
            assert len(r) == (9 if r[0] in sindex["mark"]["days"] else 8)
    assert site_views.check_publication(views) == []


def test_a_day_missing_from_the_archive_is_skipped(tmp_path, replay, site_views):  # noqa: F811
    """A day with no stop-event file (a collector outage) is not a replay day;
    a day with stop events but no vehicle file is not one either."""
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    stops_days = set(site_views.window_days(data))
    events, _ = site_views.replay_inputs(data, releases)
    # A day outside the stop views, and one inside them, whose rows then keep
    # eight values.
    gone = next(d for d in sorted(events, reverse=True) if d not in stops_days)
    no_bus = next(d for d in sorted(events, reverse=True) if d in stops_days)
    rows = (data / "files.csv").read_text().splitlines()
    keep = [r for r in rows if not (r.startswith(f"{gone},") and ",stop-events," in r)
            and not (r.startswith(f"{no_bus},") and ",vehicles," in r)]  # fmt: skip
    assert len(keep) == len(rows) - 2
    (data / "files.csv").write_text("\n".join(keep) + "\n")
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 0
    views = out / "views"
    days = load(views / "replay" / "index.json")["days"]
    assert gone not in days and no_bus not in days
    assert not (views / "replay" / f"{gone}.records.json").exists()
    sindex = load(views / "stops" / "index.json")
    assert no_bus in sindex["days"] and no_bus not in sindex["mark"]["days"]
    assert site_views.check_publication(views) == []


def test_records_take_each_days_own_timetable(built, site_views):
    """A day counted under another timetable version takes its stops' places
    from that version's route map; a day whose map is missing gets no place,
    never another day's."""
    data, releases, _ = built
    events, vehicles = site_views.replay_inputs(data, releases)
    d = sorted(events)[-1]
    day_file = data / "ontime" / "days" / f"{d}.json"
    day = load(day_file)
    replay_d = site_views.replay_day(d, vehicles[d], events[d])
    rb = site_views.compact(replay_d)
    before, marks_before = site_views.replay_records(data, d, vehicles[d], events[d], replay_d, rb)
    assert any(s["geometry"] == "dated" for s in before["stops"].values())

    old_map = load(data / "maps" / f"{day['timepoints']}.json")
    moved = {
        **old_map,
        "timepoint_stops": [{**s, "lat": s["lat"] + 0.5} for s in old_map["timepoint_stops"]],
    }
    (data / "maps" / "new-timetable.json").write_text(json.dumps(moved))
    day_file.write_text(json.dumps({**day, "timepoints": "new-timetable"}))
    after, marks_after = site_views.replay_records(data, d, vehicles[d], events[d], replay_d, rb)
    assert after["sources"]["timepoints"] == "new-timetable"
    for sid, s in after["stops"].items():
        if s["geometry"] == "dated":
            assert s["lat"] == pytest.approx(before["stops"][sid]["lat"] + 0.5)
    assert marks_after == marks_before  # the place is not part of a record

    day_file.write_text(json.dumps({**day, "timepoints": "no-such-timetable"}))
    gone, _ = site_views.replay_records(data, d, vehicles[d], events[d], replay_d, rb)
    assert all(s["geometry"] is None and "lat" not in s for s in gone["stops"].values())
    assert site_views._schema_problems("replay-records.schema.json", gone, "x") == []


# --- The builder refuses -----------------------------------------------------


def test_the_builder_refuses_a_duplicate_before_it_can_overwrite(built, site_views):
    import pyarrow as pa
    import pyarrow.parquet as pq

    data, releases, _ = built
    events, vehicles = site_views.replay_inputs(data, releases)
    d = sorted(events)[-2]
    table = pq.read_table(io.BytesIO(events[d]))
    rows = table.to_pylist()
    e = next(e for e in rows if e["is_timepoint"] and e["departure_status"] == "observed")
    buf = io.BytesIO()
    pq.write_table(pa.Table.from_pylist([*rows, dict(e)], schema=table.schema), buf)
    replay_d = site_views.replay_day(d, vehicles[d], events[d])
    with pytest.raises(site_views.RecordError, match="two records"):
        site_views.replay_records(
            data, d, vehicles[d], buf.getvalue(), replay_d, site_views.compact(replay_d)
        )


def test_the_builder_refuses_counts_that_are_not_the_day_files(built, site_views):
    data, releases, _ = built
    events, vehicles = site_views.replay_inputs(data, releases)
    d = sorted(events)[-2]
    path = data / "ontime" / "days" / f"{d}.json"
    path.write_text(json.dumps({**load(path), "scheduled": load(path)["scheduled"] + 1}))
    replay_d = site_views.replay_day(d, vehicles[d], events[d])
    with pytest.raises(site_views.RecordError, match="counted records"):
        site_views.replay_records(
            data, d, vehicles[d], events[d], replay_d, site_views.compact(replay_d)
        )


# --- The build check refuses -------------------------------------------------
#
# Each case changes one thing in a copy of a correct build. The first five are
# Codex's (Section 18): the scratch check accepted each of them.


def _stop(views, sid, edit):
    p = views / "stops" / f"{sid}.json"
    body = json.loads(p.read_text())
    edit(body)
    p.write_text(json.dumps(body) + "\n")


def _row(body, row):
    return next(r for r in body["rows"] if r[0] == row[0] and r[2] == row[2] and r[7] == row[7])


def _rewrite_records(site_views, views, day, edit):
    """Change a record file and give the index its new SHA-256 and size, so
    that only the change itself can be refused."""
    rp = views / "replay" / f"{day}.records.json"
    rec = load(rp)
    edit(rec)
    body = site_views.compact(rec)
    rp.write_bytes(body)
    _index(site_views, views, lambda i: i["records"]["days"][day]["records"].update(
        sha256=hashlib.sha256(body).hexdigest(), bytes=len(body)))  # fmt: skip


def _index(site_views, views, edit):
    ip = views / "replay" / "index.json"
    index = load(ip)
    edit(index)
    ip.write_bytes(site_views.compact(index))


def _scheduled_minute(sv, v, sid, row):
    _stop(v, sid, lambda b: _row(b, row).__setitem__(3, "23:59" if row[3] != "23:59" else "00:01"))


def _stop_id(sv, v, sid, row):
    _stop(v, sid, lambda b: b.update(stop_id=f"{sid}9"))


def _duplicate(sv, v, sid, row):
    def dup(rec):
        rows = rec["by_trip"][row[2]]
        rows.append(next(r for r in rows if r[0] == row[7]))

    _rewrite_records(sv, v, row[0], dup)


def _record_bytes(sv, v, sid, row):
    _index(sv, v, lambda i: i["records"]["days"][row[0]]["records"].update(
        bytes=i["records"]["days"][row[0]]["records"]["bytes"] + 1))  # fmt: skip


def _replay_bytes(sv, v, sid, row):
    _index(sv, v, lambda i: i["records"]["days"][row[0]]["replay"].update(
        bytes=i["records"]["days"][row[0]]["replay"]["bytes"] - 1))  # fmt: skip


def _paired_replay_bytes(sv, v, sid, row):
    _rewrite_records(
        sv, v, row[0], lambda rec: rec["pair"].update(replay_bytes=rec["pair"]["replay_bytes"] + 1)
    )


def _filename(sv, v, sid, row):
    other = (date.fromisoformat(row[0]) + timedelta(days=1)).isoformat()
    _index(
        sv,
        v,
        lambda i: i["records"]["days"][row[0]]["records"].update(file=f"{other}.records.json"),
    )


def _delay(sv, v, sid, row):
    _stop(v, sid, lambda b: _row(b, row).__setitem__(4, 44))


def _orphan(sv, v, sid, row):
    (v / "replay" / "2026-11-01.records.json").write_bytes(b"{}\n")


def _swap(sv, v, sid, row):
    def swap(body):
        a, b = [r for r in body["rows"] if len(r) == 9][:2]
        a[8], b[8] = b[8], a[8]

    _stop(v, sid, swap)


def _no_mark(sv, v, sid, row):
    _stop(v, sid, lambda b: _row(b, row).pop())


def _changed_record(sv, v, sid, row):
    # A record changed without its mark made again (the limit of the mark).
    def change(rec):
        r = next(r for r in rec["by_trip"][row[2]] if r[0] == row[7])
        r[3] += 60

    _rewrite_records(sv, v, row[0], change)


def _extra_stop_file(sv, v, sid, row):
    shutil.copy(v / "stops" / f"{sid}.json", v / "stops" / "999999.json")


def _replay_changed(sv, v, sid, row):
    p = v / "replay" / f"{row[0]}.json"
    p.write_bytes(p.read_bytes().replace(b'"scale":100000', b'"scale":100001'))


def _schema(sv, v, sid, row):
    _rewrite_records(sv, v, row[0], lambda rec: rec.update(format="replay-records/2"))


def _counts(sv, v, sid, row):
    _rewrite_records(
        sv, v, row[0], lambda rec: rec["counts"].update(timed=rec["counts"]["timed"] + 1)
    )


def _marked_days(sv, v, sid, row):
    p = v / "stops" / "index.json"
    index = load(p)
    index["mark"]["days"] = index["mark"]["days"][1:]
    p.write_text(json.dumps(index) + "\n")


CASES = {
    "E1 scheduled minute": (_scheduled_minute, "the row shows"),
    "E2 stop id inside the file": (_stop_id, "the file says stop"),
    "E3 duplicate trip and position, digest updated": (_duplicate, "two records"),
    "E4a record size in the index": (_record_bytes, "the record file has"),
    "E4b replay size in the index": (_replay_bytes, "the replay day has"),
    "E4c paired replay size, digest updated": (
        _paired_replay_bytes,
        "not made for this replay day",
    ),
    "E5 record file named for another date": (_filename, "the record file is named"),
    "control: minutes late": (_delay, "the row shows"),
    "a file the index does not name": (_orphan, "is not a file the index names"),
    "two marks swapped": (_swap, "is not the record's"),
    "a marked row without its mark": (_no_mark, "no mark"),
    "a record changed, its mark not made again": (_changed_record, "the mark is not its fields'"),
    "a stop file the index does not name": (_extra_stop_file, "are not the index's stops"),
    "a replay day changed": (_replay_changed, "not the one the index names"),
    "a record file of another format": (_schema, "format"),
    "counts that are not the rows": (_counts, "timed records"),
    "marked days that are not the replay's": (_marked_days, "marked days"),
}


@pytest.mark.parametrize("name", list(CASES))
def test_the_build_check_refuses(built, site_views, name):
    _, _, views = built
    assert site_views.check_publication(views) == []
    sid, row = marked_row(views)
    edit, words = CASES[name]
    edit(site_views, views, sid, row)
    found = site_views.check_publication(views)
    assert found, name
    assert any(words in p for p in found), found[:5]


def test_a_ninth_value_on_an_unmarked_day_is_refused(tmp_path, replay, site_views):  # noqa: F811
    """With a replay of two days, the first stop day is not a replay day: its
    rows keep eight values, and a ninth is refused."""
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    assert (
        site_views.main([str(data), str(out), "--releases", str(releases), "--replay-days", "2"])
        == 0
    )
    views = out / "views"
    index = load(views / "stops" / "index.json")
    unmarked = sorted(set(index["days"]) - set(index["mark"]["days"]))
    assert unmarked and index["mark"]["days"]
    for s in index["stops"]:
        r = next(
            (r for r in load(views / "stops" / f"{s['stop_id']}.json")["rows"] if r[0] in unmarked),
            None,
        )
        if r is not None:
            _stop(views, s["stop_id"], lambda b, r=r: _row(b, r).append("00000000"))
            break
    assert any("unmarked day has 9 values" in p for p in site_views.check_publication(views))


def test_a_refused_build_fails_main(tmp_path, replay, site_views, monkeypatch):  # noqa: F811
    """A builder fault that only the check of the written files can see (every
    mark written as another record's) fails the build."""
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    real = site_views.add_marks

    def wrong_marks(stops, marks):
        found = real(stops, marks)
        for rows in stops.values():
            for r in rows:
                if len(r) == 9:
                    r[8] = "00000000"
        return found

    monkeypatch.setattr(site_views, "add_marks", wrong_marks)
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 1


# --- Clock times ---------------------------------------------------------------


@pytest.mark.parametrize("day", ["2026-11-01", "2027-03-14", "2026-12-10"])
def test_the_checks_clock_is_the_stop_rows_on_days_the_clocks_change(site_views, day):
    """``scheduled_s`` counts real seconds from Pacific midnight, as the replay
    day does; a stop row shows the wall clock. On the two days a year when the
    clocks change they differ by an hour after 2 AM, and a time after midnight
    wraps. ``local_clock`` gives the row's time for every minute of the day."""
    origin = datetime.combine(date.fromisoformat(day), time(0), PACIFIC)
    start = origin.astimezone(UTC)
    for minute in range(0, 26 * 60, 1):
        scheduled = start + timedelta(minutes=minute)
        seconds = round((scheduled - origin).total_seconds())
        assert site_views.local_clock(day, seconds) == site_views.clock(scheduled)
    if day == "2026-11-01":  # an hour longer: 06:55 PST is 7 h 55 min after midnight
        assert site_views.local_clock(day, 7 * 3600 + 55 * 60) == "06:55"
    if day == "2027-03-14":  # an hour shorter
        assert site_views.local_clock(day, 5 * 3600 + 55 * 60) == "06:55"
    length = {"2026-11-01": 25, "2027-03-14": 23}.get(day, 24) * 3600
    assert site_views.local_clock(day, length + 30 * 60) == "00:30"  # after midnight


def test_the_view_schemas_are_valid_and_each_is_read_by_the_check():
    import jsonschema

    names = sorted(p.name for p in (REPO_ROOT / "schemas" / "views").glob("*.schema.json"))
    assert names == [
        "replay-index.schema.json",
        "replay-records.schema.json",
        "stops-index.schema.json",
    ]
    source = (REPO_ROOT / "scripts" / "site_views.py").read_text()
    for name in names:
        schema = json.loads((REPO_ROOT / "schemas" / "views" / name).read_text())
        jsonschema.Draft202012Validator.check_schema(schema)
        assert schema["$id"].endswith("/main/schemas/views/" + name)
        assert f'"{name}"' in source
