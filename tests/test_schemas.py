"""I14 (gate/0.7.0): the summary files the site reads match their JSON
Schemas in ``schemas/``."""

import json
import shutil
from pathlib import Path

import jsonschema
import pytest

from pipeline import invariants

ROOT = Path(__file__).resolve().parents[1]
GOLDEN = ROOT / "tests" / "golden" / "data-branch"


def test_every_schema_is_a_valid_draft_2020_12_schema_and_is_listed():
    files = sorted(p.name for p in (ROOT / "schemas").glob("*.schema.json"))
    assert files == sorted(invariants.SCHEMAS.values())
    for name in files:
        schema = json.loads((ROOT / "schemas" / name).read_text())
        jsonschema.Draft202012Validator.check_schema(schema)


def test_the_golden_files_pass():
    res = invariants.Result()
    invariants.check_schemas(res, GOLDEN)
    assert res.problems == []


def _broken(tmp_path: Path, path: str, change) -> list[str]:
    data = tmp_path / "data"
    shutil.copytree(GOLDEN, data)
    doc = json.loads((data / path).read_text())
    change(doc)
    (data / path).write_text(json.dumps(doc))
    res = invariants.Result()
    invariants.check_schemas(res, data)
    return res.problems


def _set(keys, value):
    def change(doc):
        for k in keys[:-1]:
            doc = doc[k]
        doc[keys[-1]] = value

    return change


def _drop(keys):
    def change(doc):
        for k in keys[:-1]:
            doc = doc[k]
        del doc[keys[-1]]

    return change


# fmt: off
CASES = [
        ("ontime/headline.json", _drop(["current"]), "'current' is a required property"),
        ("ontime/headline.json", _set(["current", "on_time_share_of_observed"], 1.2),
         "1.2 is greater than the maximum of 1"),
        ("ontime/headline.json", _set(["current", "observed"], "21"), "'21' is not of type"),
        ("ontime/headline.json", _set(["last_service_date"], "Nov 26"), "does not match"),
        ("ontime/periods.json", _set(["grains", "day", 0, "observed_share"], 1.2),
         "1.2 is greater than the maximum of 1"),
        ("ontime/periods.json", _drop(["grains", "week"]), "'week' is a required property"),
        ("compare/summary.json", _set(["island_transit", "headline_on_time_share"], -0.1),
         "-0.1 is less than the minimum of 0"),
        ("compare/summary.json", _set(["peers"], {}), "is not of type 'array'"),
        ("predictions/summary.json", _drop(["window"]), "'window' is a required property"),
        ("predictions/summary.json", _set(["by_band", "3-5", "within_1min_share"], 1.2),
         "1.2 is greater than the maximum of 1"),
        ("predictions/summary.json", _set(["phantom", "phantom_trips"], 1.5),
         "1.5 is not of type 'integer'"),
        # DUE-21: the schema follows what pipeline/predictions.py writes.
        ("predictions/summary.json", _drop(["by_band", "3-5", "median_s"]),
         "'median_s' is a required property"),
        ("predictions/summary.json",
         _set(["by_band", "3-5", "median_interval95"], {"low": "a", "high": 1}),
         "'a' is not of type"),
        ("predictions/summary.json", _set(["counts"], ["n", "slots"]), "was expected"),
        ("predictions/summary.json", _set(["by_hour", "morning", "3-5"], [1, 2]), "is too short"),
        ("predictions/summary.json", _drop(["window", "days_without_service"]),
         "'days_without_service' is a required property"),
]
# fmt: on


@pytest.mark.parametrize(("path", "change", "expected"), CASES)
def test_a_broken_file_fails_i14(tmp_path, path, change, expected):
    problems = _broken(tmp_path, path, change)
    assert problems, path
    assert all(p.startswith(f"I14 {path}: ") for p in problems)
    assert any(expected in p for p in problems), problems


def test_a_missing_file_is_left_to_the_other_rules(tmp_path):
    data = tmp_path / "data"
    shutil.copytree(GOLDEN, data)
    (data / "compare" / "summary.json").unlink()
    res = invariants.Result()
    invariants.check_schemas(res, data)
    assert res.problems == []


def test_the_light_gate_runs_i14():
    res = invariants.Result()
    invariants.light(res, GOLDEN, invariants.current_versions(), allow_old=True)
    assert "I14" in res.ran


def test_the_fixture_of_the_site_passes_too():
    res = invariants.Result()
    invariants.check_schemas(res, ROOT / "tests" / "site" / "fixture" / "data")
    assert res.problems == []


def test_the_checker_never_changes_a_file():
    before = {p: p.read_bytes() for p in GOLDEN.rglob("*.json")}
    invariants.check_schemas(invariants.Result(), GOLDEN)
    assert before == {p: p.read_bytes() for p in GOLDEN.rglob("*.json")}
