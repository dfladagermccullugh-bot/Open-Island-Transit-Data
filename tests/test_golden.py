"""The whole nightly chain on a made-up archive, compared with a kept copy.

``tests/helpers/synthetic.py`` builds three service days. This test runs every
stage after the archive over them, exactly as ``scripts/rehearse_nightly.py
--replay`` does, with the clock fixed, and compares everything the stages
would publish with ``tests/golden/``.

A change that is meant to leave the published files alone (a speed-up, a
tidier function) must pass this test untouched. A change that is meant to
alter them is made visible by it: run

    pytest tests/test_golden.py --update-golden

and the difference in ``tests/golden/`` is the review of what the change does
to the output.

Two things are evened out before comparing, because they depend on the
library versions and not on our code: SHA-256 values and byte counts in the
text files, and the bytes of Parquet files (their rows and column types are
compared instead).
"""

import hashlib
import json
import os
import re
import sys
from pathlib import Path

import pyarrow.parquet as pq
import pytest

from tests.helpers.synthetic import build_world

REPO_ROOT = Path(__file__).resolve().parents[1]
GOLDEN = Path(__file__).parent / "golden"
NOW = "2026-12-08T09:00:00+00:00"
TEXT = {".json", ".csv", ".md", ".txt"}


def even_out(text: str) -> str:
    text = re.sub(r"\b[0-9a-f]{64}\b", "<sha256>", text)
    text = re.sub(r'"bytes": \d+', '"bytes": 0', text)
    return re.sub(r"\b\d+(\.\d+)? (MB|KB|bytes)\b", r"0 \2", text)


def parquet_summary(path: Path) -> dict:
    table = pq.read_table(path)
    rows = json.dumps(table.to_pylist(), default=str, sort_keys=True)
    return {
        "rows": table.num_rows,
        "columns": {f.name: str(f.type) for f in table.schema},
        "content": hashlib.sha256(rows.encode()).hexdigest(),
    }


def published(root: Path) -> dict[str, str]:
    """Everything the stages would publish, as text keyed by relative path."""
    out: dict[str, str] = {}
    for path in sorted((root / "data-branch").rglob("*")):
        if path.is_file():
            out[path.relative_to(root).as_posix()] = even_out(path.read_text(encoding="utf-8"))
    releases: dict[str, object] = {}
    for path in sorted((root / "releases").rglob("*")):
        if not path.is_file():
            continue
        name = path.relative_to(root / "releases").as_posix()
        if path.suffix == ".parquet":
            releases[name] = parquet_summary(path)
        elif path.suffix in TEXT and not path.name.startswith("fetch-log-"):
            out[f"releases/{name}"] = even_out(path.read_text(encoding="utf-8"))
        else:
            releases[name] = hashlib.sha256(path.read_bytes()).hexdigest()
    out["releases.json"] = json.dumps(releases, indent=1) + "\n"
    return out


@pytest.fixture
def replay(tmp_path, monkeypatch):
    """Run the chain; put back everything the rehearsal script replaces."""
    import pipeline.archive.build as archive_build
    import pipeline.release as rel

    for name in ("ensure_release", "upload", "fetch", "assets", "set_notes"):
        monkeypatch.setattr(rel, name, getattr(rel, name))
    monkeypatch.setattr(archive_build, "build_day", archive_build.build_day)
    monkeypatch.setattr(sys, "argv", sys.argv)
    monkeypatch.setenv("OITD_NOW", NOW)
    monkeypatch.delenv("GITHUB_SHA", raising=False)
    monkeypatch.delenv("GITHUB_REPOSITORY", raising=False)
    monkeypatch.syspath_prepend(str(REPO_ROOT / "scripts"))
    import rehearse_nightly

    def run(root: Path) -> int:
        world = build_world(root)
        reference = world["reference"]
        return rehearse_nightly.main(
            ["--replay", str(root), "--max-days", "100", "--now", NOW,
             "--reference-dir", str(reference),
             "--observations", str(reference / "field-observations.csv")]
        )  # fmt: skip

    return run


def test_nightly_chain_matches_golden(tmp_path, replay, update_golden, capsys):
    assert replay(tmp_path / "world") == 0
    got = published(tmp_path / "world")
    if update_golden:
        for old in sorted(GOLDEN.rglob("*"), reverse=True):
            old.unlink() if old.is_file() else old.rmdir()
        for name, text in got.items():
            (GOLDEN / name).parent.mkdir(parents=True, exist_ok=True)
            (GOLDEN / name).write_text(text, encoding="utf-8")
        return
    want = {
        p.relative_to(GOLDEN).as_posix(): p.read_text(encoding="utf-8")
        for p in sorted(GOLDEN.rglob("*"))
        if p.is_file()
    }
    assert sorted(got) == sorted(want), "the set of published files changed"
    changed = [name for name in want if got[name] != want[name]]
    assert not changed, (
        f"published output changed in {changed}; if that is intended, run "
        "pytest tests/test_golden.py --update-golden and review the diff"
    )


def test_the_made_up_days_hold_what_their_story_says(tmp_path, replay):
    """Guards the fixture itself: a golden file full of empty days would
    compare equal forever and prove nothing."""
    assert replay(tmp_path / "world") == 0
    data = tmp_path / "world" / "data-branch"
    first = json.loads((data / "quality" / "days" / "2026-11-24.json").read_text())
    second = json.loads((data / "quality" / "days" / "2026-11-25.json").read_text())
    holiday = json.loads((data / "ontime" / "days" / "2026-11-26.json").read_text())
    assert first["coverage"]["trip_coverage"] == 0.75  # T4 never reported
    assert second["coverage"]["trip_coverage"] == 1.0
    assert holiday["service_expected"] is False
    ontime = json.loads((data / "ontime" / "days" / "2026-11-24.json").read_text())
    assert ontime["early"] > 0 and ontime["late"] > 0 and ontime["on_time"] > 0
    assert (data / "reports" / "2026-11.json").exists()
    # Day two: a layover bay, a relay and a drive back between trips.
    tag = tmp_path / "world" / "releases" / "parsed-2026-11"
    events = pq.read_table(next(tag.glob("stop-events-2026-11-25*.parquet"))).to_pylist()
    tracks = pq.read_table(next(tag.glob("trip-tracks-2026-11-25*.parquet"))).to_pylist()
    end = next(e for e in events if e["trip_id"] == "T3" and e["is_last_stop"])
    assert end["arrival_status"] == "observed" and end["report_source"] == "terminal_own"
    t4 = next(t for t in tracks if t["trip_id"] == "T4")
    assert (t4["vehicle_key"], t4["relay_vehicle_key"]) == ("B2", "B3")
    t4_first = next(e for e in events if e["trip_id"] == "T4" and e["is_first_stop"])
    assert t4_first["report_source"] == "relay"
    between = second["events"]["between_trips"]
    assert between["deadhead_by"]["between_two_trips"] > 30 and between["unassigned"] == 0
    assert second["events"]["stop_coverage"]["timepoints"]["by_position"]["last"]["coverage"] == 1.0
    assert os.environ["OITD_NOW"] == NOW


def test_frictionless_finds_the_package_valid(tmp_path, replay):
    """The package of the made-up archive, with the newest local day of each
    daily table (scripts/validate_package.py). CI installs Frictionless for
    this test; it is skipped where Frictionless is not installed."""
    pytest.importorskip("frictionless")
    import subprocess

    root = tmp_path / "world"
    assert replay(root) == 0
    folders = [p for p in (root / "releases").iterdir() if p.is_dir()]
    args = [a for f in folders for a in ("--files", str(f))]
    out = subprocess.run(
        [sys.executable, str(REPO_ROOT / "scripts" / "validate_package.py"),
         str(root / "data-branch"), *args],
        capture_output=True, text=True, check=False,
    )  # fmt: skip
    assert out.returncode == 0, out.stdout + out.stderr
    assert "package valid" in out.stdout
    assert "vehicles: newest local day 2026-11-26" in out.stdout
    assert "descriptor: valid" in out.stdout


def test_tides_files_match_the_on_time_counts_and_the_tides_schemas(tmp_path, replay):
    """monthly/0.4.0: November is closed on the fixed clock, so its TIDES
    files are written. Per day, the timepoint stop visits not Skipped are the
    day's scheduled departures and those with a time are the timed ones; with
    Frictionless installed, every file validates against the pinned schemas."""
    import csv
    import gzip

    from pipeline import tides

    root = tmp_path / "world"
    assert replay(root) == 0
    data = root / "data-branch"
    manifest = json.loads((data / "manifest" / "tides.json").read_text())
    entry = manifest["days"]["2026-11-30"]
    assert entry["release_tag"] == "parsed-2026-11" and entry["tides"] == "v1.0"
    files = {f["name"]: f for f in entry["files"]}
    folder = root / "releases" / "parsed-2026-11"
    visits = folder / "tides-stop-visits-2026-11-30.csv.gz"
    assert set(files) == {tides.file_name(t, "2026-11-30") for t in tides.TABLES}
    for table in tides.TABLES:
        assert tides.problems(folder / tides.file_name(table, "2026-11-30"), table) == []
    with gzip.open(visits, "rt", encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))
    for day in sorted({r["service_date"] for r in rows}):
        day_file = json.loads((data / "ontime" / "days" / f"{day}.json").read_text())
        mine = [r for r in rows if r["service_date"] == day and r["timepoint"] == "true"]
        counted = [r for r in mine if r["schedule_relationship"] != "Skipped"]
        timed = [r for r in counted if r["schedule_relationship"] == "Scheduled"]
        assert (len(counted), len(timed)) == (day_file["scheduled"], day_file["observed"]), day
    report = json.loads((data / "reports" / "2026-11.json").read_text())
    assert {f["name"] for f in report["tides"]["files"]} == set(files)
    sums = (folder / "SHA256SUMS-parsed-2026-11.txt").read_text()
    assert all(name in sums for name in files)
    frictionless = pytest.importorskip("frictionless")
    for table in tides.TABLES:
        name = tides.file_name(table, "2026-11-30")
        spec = tides.schema(table)
        result = frictionless.validate(
            {"name": table.replace("_", "-"), "path": name, "schema": spec},
            basepath=str(folder),
        )
        assert result.valid, result.flatten(["rowNumber", "fieldName", "type", "note"])[:5]
