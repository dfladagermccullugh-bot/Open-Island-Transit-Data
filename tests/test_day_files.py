"""I7 since ``gate/0.8.0``: a day file that no manifest lists never reaches the
site (Davin's approval of January 1, 2027, DUE-134 gate 6).

Every summary pools all the day files in its folder. A file that no manifest
names was therefore counted, and the gate passed: each rule compared the
summary with the same files. These tests use the small archive in
``tests/golden`` and need no network:

    python -m pytest -q tests/test_day_files.py
"""

import json
import shutil
from pathlib import Path

import pytest

from pipeline import invariants as inv
from pipeline.common import DayFiles
from pipeline.events.__main__ import write_daily
from pipeline.events.routes import write_routes

GOLDEN = Path(__file__).parent / "golden" / "data-branch"
SERIES = dict(inv.DAY_SERIES)
NEW_DAY = "2026-11-27"  # the day after the golden archive's last


@pytest.fixture
def data(tmp_path):
    """The golden archive, with a rider-alert day and its manifest, which it lacks."""
    dst = tmp_path / "data"
    shutil.copytree(GOLDEN, dst)
    days = sorted(p.stem for p in (dst / "ontime" / "days").glob("*.json"))
    for folder, name in SERIES.items():
        (dst / folder).mkdir(parents=True, exist_ok=True)
        path = dst / "manifest" / f"{name}.json"
        if not path.exists():
            path.write_text(json.dumps({"days": {d: {} for d in days}}))
        for d in days:
            f = dst / folder / f"{d}.json"
            if not f.exists():
                f.write_text(json.dumps({"service_date": d}))
    return dst


def found(data):
    res = inv.Result()
    inv.check_day_files(res, data)
    return res.problems


def redate(src: Path, day: str) -> Path:
    obj = json.loads(src.read_text())
    obj["service_date"] = day
    dst = src.with_name(f"{day}.json")
    dst.write_text(json.dumps(obj))
    return dst


def last(data, folder) -> Path:
    return sorted((data / folder).glob("*.json"))[-1]


def test_the_clean_archive_has_no_problem(data):
    assert found(data) == []
    assert found(GOLDEN) == []


@pytest.mark.parametrize("folder", SERIES)
def test_an_extra_day_is_refused(data, folder):
    redate(last(data, folder), NEW_DAY)
    assert found(data) == [
        f"I7 {folder}/{NEW_DAY}.json: not a day of manifest/{SERIES[folder]}.json"
    ]


@pytest.mark.parametrize("folder", SERIES)
def test_as_many_days_but_one_swapped_is_refused(data, folder):
    old = last(data, folder)
    before = len(DayFiles(data / folder).days())
    redate(old, NEW_DAY)
    old.unlink()
    assert len(DayFiles(data / folder).days()) == before
    assert [p for p in found(data) if f"{NEW_DAY}.json: not a day" in p]


@pytest.mark.parametrize("folder", SERIES)
def test_a_file_that_holds_another_day_is_refused(data, folder):
    first, second = sorted((data / folder).glob("*.json"))[:2]
    first.write_text(second.read_text())
    assert found(data) == [f"I7 {folder}/{first.stem}.json: holds the day {second.stem}"]


@pytest.mark.parametrize("folder", SERIES)
def test_a_stray_copy_is_refused(data, folder):
    path = last(data, folder)
    shutil.copy(path, path.with_name(f"{path.stem} copy.json"))
    assert len(found(data)) == 1


@pytest.mark.parametrize("folder", SERIES)
def test_a_listed_day_without_a_file_is_not_this_checks_business(data, folder):
    """On-time and quality: ``check_complete`` reports it, as before. The other
    stages may be a night behind."""
    last(data, folder).unlink()
    assert found(data) == []


def test_a_series_without_its_manifest_is_refused(data):
    (data / "manifest" / "events.json").unlink()
    assert len(found(data)) == 3 * len(DayFiles(data / "ontime" / "days").days())


def test_the_light_gate_runs_it_before_a_changed_figure_is_published(data):
    """The false pass: an extra day's departures are in the pooled table, and
    the table agrees with the files it was made from."""
    versions = inv.current_versions()
    clean = inv.run(data, light_only=True, versions=versions, allow_old=True)
    assert not [p for p in clean.problems if "not a day of" in p]
    table = data / "ontime" / "daily.csv"
    rows = len(table.read_text().splitlines())
    redate(sorted((data / "ontime" / "days").glob("*.json"))[0], NEW_DAY)
    write_daily(data / "ontime")
    write_routes(data / "ontime")
    assert len(table.read_text().splitlines()) == rows + 1, "the extra day is counted"
    res = inv.run(data, light_only=True, versions=versions, allow_old=True)
    assert f"I7 ontime/days/{NEW_DAY}.json: not a day of manifest/events.json" in res.problems
    assert "I7" in res.ran
