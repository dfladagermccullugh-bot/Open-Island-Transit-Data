"""The version lock matches the code, and catches a change in the code behind
a stage's numbers that came without a new version (``scripts/check_versions.py``)."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import check_versions as cv  # noqa: E402


@pytest.fixture
def tree(tmp_path):
    """A copy of the pipeline, its lock and the other inputs the lock names."""
    shutil.copytree(ROOT / "pipeline", tmp_path / "pipeline",
                    ignore=shutil.ignore_patterns("__pycache__"))  # fmt: skip
    shutil.copytree(ROOT / "reference", tmp_path / "reference")
    # The views' JSON Schemas are sources of the views stage (views/0.3.0).
    shutil.copytree(ROOT / "schemas", tmp_path / "schemas")
    (tmp_path / "scripts").mkdir()
    shutil.copy(ROOT / "scripts" / "site_views.py", tmp_path / "scripts")
    shutil.copy(ROOT / "constraints.txt", tmp_path)
    return tmp_path


def lock_of(root: Path) -> dict:
    return json.loads((root / "pipeline" / "versions.lock.json").read_text())


def edit(path: Path, old: str, new: str) -> None:
    text = path.read_text()
    assert old in text
    path.write_text(text.replace(old, new, 1))


def test_the_lock_is_current():
    assert cv.check(lock_of(ROOT)) == []


def test_every_version_constant_and_source_exists():
    for stage in lock_of(ROOT)["stages"].values():
        cv.version_of(stage["constant"])
        for source in stage["sources"]:
            cv.source_hash(source)


def test_a_change_in_shared_code_without_a_bump_fails(tree):
    edit(tree / "pipeline" / "stats.py", "pos = (len(v) - 1) * q", "pos = (len(v) - 1) * q * 1")
    problems = cv.check(lock_of(tree), tree)
    stages = {p.split(":")[0] for p in problems}
    assert {"events", "ontime", "quality", "routes", "monthly"} <= stages
    assert "tables" not in stages


def test_comments_docstrings_and_the_version_line_do_not_count(tree):
    path = tree / "pipeline" / "events" / "ontime.py"
    edit(path, '"""Daily on-time summary', '"""A reworded daily on-time summary')
    edit(path, "LATE_S = 300", "LATE_S = 300  # five minutes")
    assert cv.check(lock_of(tree), tree) == []


def test_a_bump_must_be_recorded(tree):
    path = tree / "pipeline" / "events" / "ontime.py"
    edit(path, 'ONTIME_VERSION = "ontime/', 'ONTIME_VERSION = "ontime/9.')
    problems = cv.check(lock_of(tree), tree)
    assert len(problems) == 1 and "--update" in problems[0]
    lock = cv.update(lock_of(tree), tree)
    assert cv.check(lock, tree) == []


def test_a_change_with_a_bump_passes_once_recorded(tree):
    path = tree / "pipeline" / "events" / "ontime.py"
    edit(path, "LATE_S = 300", "LATE_S = 301")
    assert cv.check(lock_of(tree), tree)
    edit(path, 'ONTIME_VERSION = "ontime/', 'ONTIME_VERSION = "ontime/9.')
    assert cv.check(cv.update(lock_of(tree), tree), tree) == []


def test_the_script_runs_with_the_standard_library_only():
    done = subprocess.run(
        [sys.executable, "-I", str(ROOT / "scripts" / "check_versions.py")],
        capture_output=True, text=True, timeout=60,
    )  # fmt: skip
    assert done.returncode == 0, done.stdout + done.stderr


# Files in reference/ that no stage reads: notes, the OCR of the guides (the
# CSVs hold what the code uses) and the output of scripts/check_timepoints.py.
NOT_INPUTS = {"README.md", "timetable-timepoints-matched.csv"}


def test_every_reference_file_is_behind_a_stage():
    """A reference file the pipeline reads can change a figure as surely as
    code can (a holiday added, a pin override, a peer's definition)."""
    covered = {
        f for stage in lock_of(ROOT)["stages"].values() for s in stage["sources"]
        for f in cv.expand(s)
    }  # fmt: skip
    every = {
        p for p in (ROOT / "reference").rglob("*")
        if p.is_file() and p.name not in NOT_INPUTS and not p.name.endswith(".ocr.md")
    }  # fmt: skip
    missing = sorted(str(p.relative_to(ROOT)) for p in every - covered)
    assert missing == []


def test_a_change_in_a_reference_file_without_a_bump_fails(tree):
    path = tree / "reference" / "no-service-days.csv"
    path.write_text(path.read_text() + "2027-12-31,New Year's Eve (test)\n")
    stages = {p.split(":")[0] for p in cv.check(lock_of(tree), tree)}
    assert {"events", "quality", "compare"} <= stages
    assert "tables" not in stages


def test_a_new_timetable_file_is_a_change(tree):
    shutil.copy(tree / "reference" / "timetable-times-2026-12-27.csv",
                tree / "reference" / "timetable-times-2027-03-01.csv")  # fmt: skip
    stages = {p.split(":")[0] for p in cv.check(lock_of(tree), tree)}
    assert {"events", "printed"} <= stages


def test_a_library_change_reaches_every_stage(tree):
    edit(tree / "constraints.txt", "numpy==", "numpy==0")
    problems = cv.check(lock_of(tree), tree)
    assert {p.split(":")[0] for p in problems} == set(lock_of(tree)["stages"])


def test_the_site_views_are_locked(tree):
    edit(tree / "scripts" / "site_views.py", "DAYS = 28", "DAYS = 29")
    assert [p.split(":")[0] for p in cv.check(lock_of(tree), tree)] == ["views"]
