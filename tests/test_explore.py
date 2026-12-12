"""The departures table of the Explore page (``scripts/site_views.py``).

One row per scheduled timepoint departure, every service day, in one CSV
file a month under ``<site data>/explore/``, with ``index.json`` naming the
files and their SHA-256. The rows are the departures the on-time day files
count, so they must add up to ``by_route_stop`` in every day file.
"""

import csv
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

import pytest

from pipeline.common import schedule_day
from tests.test_golden import replay  # noqa: F401  (fixture)

REPO_ROOT = Path(__file__).resolve().parents[1]
TIMED = ("on_time", "early", "late")


@pytest.fixture
def site_views(monkeypatch):
    monkeypatch.syspath_prepend(str(REPO_ROOT / "scripts"))
    import site_views

    return site_views


@pytest.fixture
def built(tmp_path, replay, site_views):  # noqa: F811
    world = tmp_path / "world"
    assert replay(world) == 0
    data, releases, out = world / "data-branch", world / "releases", tmp_path / "site"
    assert site_views.main([str(data), str(out), "--releases", str(releases)]) == 0
    return data, releases, out


def _rows(out: Path) -> tuple[dict, list[dict[str, str]]]:
    index = json.loads((out / "explore" / "index.json").read_text())
    rows = []
    for f in index["files"]:
        with (out / "explore" / f["name"]).open(newline="", encoding="utf-8") as fh:
            rows += list(csv.DictReader(fh))
    return index, rows


def test_the_table_adds_up_to_every_day_file(built, site_views):
    data, _, out = built
    index, rows = _rows(out)
    days = site_views.service_days(data)
    assert days, "no service day in the replay"
    assert index["service_days"] == len(days)
    assert (index["first_service_date"], index["last_service_date"]) == (days[0], days[-1])
    assert index["views_version"] == site_views.VIEWS_VERSION
    got: dict[tuple[str, str, str], Counter] = defaultdict(Counter)
    for r in rows:
        c = got[(r["service_date"], r["route_id"], r["stop_id"])]
        c["scheduled"] += 1
        if r["result"] in TIMED:
            c["observed"] += 1
            c[r["result"]] += 1
    want: dict[tuple[str, str, str], Counter] = {}
    for d in days:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text())
        for route, stops in day.get("by_route_stop", {}).items():
            for sid, b in stops.items():
                want[(d, route, sid)] = Counter(
                    {k: b[k] for k in ("scheduled", "observed", *TIMED) if b[k]}
                )
    assert got == want


def test_the_columns_and_values_are_as_documented(built, site_views):
    _, _, out = built
    index, rows = _rows(out)
    assert index["columns"] == list(site_views.DEPARTURE_COLUMNS)
    assert rows
    for r in rows:
        assert list(r) == list(site_views.DEPARTURE_COLUMNS)
        assert r["day_type"] == schedule_day(r["service_date"])
        assert r["stop_position"] in ("first", "middle", "last")
        hh, mm = r["scheduled"].split(":")
        assert len(hh) == len(mm) == 2 and int(r["hour"]) == int(hh)
        assert r["route"] and r["stop_name"]
        if r["result"] in TIMED:
            minutes = float(r["minutes_late"])
            assert (r["result"] == "late") == (minutes > 5)
        else:
            assert r["minutes_late"] == "" and r["result"]


def test_one_file_a_month_named_with_its_hash(built):
    _, _, out = built
    index, _ = _rows(out)
    assert index["files"]
    for f in index["files"]:
        body = (out / "explore" / f["name"]).read_bytes()
        assert f["name"] == f"departures-{f['month']}.csv"
        assert f["sha256"] == hashlib.sha256(body).hexdigest()
        assert f["bytes"] == len(body)
        with (out / "explore" / f["name"]).open(newline="", encoding="utf-8") as fh:
            dates = [r["service_date"] for r in csv.DictReader(fh)]
        assert len(dates) == f["rows"]
        assert {d[:7] for d in dates} == {f["month"]}
    assert sorted(f["month"] for f in index["files"]) == [f["month"] for f in index["files"]]


def test_a_table_that_disagrees_with_the_day_files_stops_the_build(built, site_views):
    data, releases, _ = built
    files = site_views.stop_event_files(data, releases)
    table: list[list] = []
    site_views.build(data, files, table=table)
    assert site_views.check_departures(data, files, table) == []
    assert site_views.check_departures(data, files, table[1:])
    col = site_views.DEPARTURE_COLUMNS.index("result")
    i = next(i for i, r in enumerate(table) if r[col] == "on_time")
    changed = [*table[:i], [*table[i][:col], "late", *table[i][col + 1 :]], *table[i + 1 :]]
    assert site_views.check_departures(data, files, changed)


def test_routes_are_labeled_as_the_site_labels_them(site_views):
    assert site_views.route_label("7922", {"short_name": "60", "long_name": "Freeland"}) == "60"
    # The NAS Whidbey shuttles have no number: the short names of lib.js.
    assert site_views.route_label("9431", {"short_name": "", "long_name": "Naswi Am"}) == "NAS AM"
    assert site_views.route_label("9432", {"short_name": "", "long_name": "Naswi Pm "}) == "NAS PM"
    weekend = {"short_name": "", "long_name": "Naswi Wkend"}
    assert site_views.route_label("9430", weekend) == "NAS Wknd"
    assert site_views.route_label("1", {"short_name": "", "long_name": "New Loop"}) == "New Loop"
    assert site_views.route_label("1", {}) == "1"
