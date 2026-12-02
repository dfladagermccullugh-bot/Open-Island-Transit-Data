import importlib.util
import json
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "site_data", Path(__file__).resolve().parents[1] / "scripts" / "site_data.py"
)
site_data = importlib.util.module_from_spec(spec)
spec.loader.exec_module(site_data)


def branch(root, days=("2026-11-25", "2026-11-26"), holiday="2026-11-26", key="p__t"):
    def write(rel, text):
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    rows = "".join(f"{d},{d != holiday}\n" for d in days)
    for folder in ("ontime", "quality"):
        write(f"{folder}/daily.csv", "service_date,service_expected\n" + rows)
        for d in days:
            write(f"{folder}/days/{d}.json", "{}")
    write("ontime/recent.json", json.dumps({"timepoints": key, "last_service_date": days[0]}))
    write("manifest/raw.json", "{}")
    write(f"maps/{key}.json", "{}")
    write("maps/older.json", "{}")
    return root


def test_only_what_the_pages_read_is_copied(tmp_path):
    files, missing = site_data.wanted(branch(tmp_path))
    assert missing == []
    # The latest day with service, not the holiday after it; one map, not every map.
    assert "ontime/days/2026-11-25.json" in files and "quality/days/2026-11-25.json" in files
    assert not any("2026-11-26" in f for f in files)
    assert [f for f in files if f.startswith("maps/")] == ["maps/p__t.json"]


def test_a_missing_required_file_or_map_is_reported(tmp_path):
    root = branch(tmp_path)
    (root / "ontime" / "recent.json").unlink()
    assert "ontime/recent.json" in site_data.wanted(root)[1]
    root = branch(tmp_path / "b")
    (root / "maps" / "p__t.json").unlink()
    assert site_data.wanted(root)[1] == ["maps/p__t.json"]


def test_the_gate_summary_shows_only_a_passed_gate(tmp_path):
    root = branch(tmp_path)
    assert site_data.gate_summary(root) is None
    (root / "checks").mkdir()
    report = {"passed": True, "rules_count": 13, "ran_at": "2026-11-28T09:02:11+00:00",
              "latest_service_date": "2026-11-27", "rules": ["I1", "I2"],
              "notes": ["one"]}  # fmt: skip
    (root / "checks" / "gate.json").write_text(json.dumps(report))
    assert site_data.gate_summary(root) == {
        "rules": 13,
        "ran_at": "2026-11-28T09:02:11+00:00",
        "latest_service_date": "2026-11-27",
        "names": ["I1", "I2"],
        "notes": 1,
    }
    (root / "checks" / "gate.json").write_text(json.dumps({**report, "passed": False}))
    assert site_data.gate_summary(root) is None


def test_the_rebuild_summary_needs_a_compared_day(tmp_path):
    root = branch(tmp_path)
    (root / "checks").mkdir()
    path = root / "checks" / "reproduce.json"
    path.write_text(json.dumps({"days_compared": 0, "days": []}))
    assert site_data.reproduce_summary(root) is None
    path.write_text(
        json.dumps(
            {
                "days_compared": 2,
                "all_identical": True,
                "ran_at": "2026-11-29T13:31:00+00:00",
                "days": [{"service_date": "2026-11-20"}, {"service_date": "2026-11-24"}],
                "command": "python scripts/reproduce.py --date 2026-11-20 --date 2026-11-24",
            }
        )
    )
    got = site_data.reproduce_summary(root)
    assert got["days"] == ["2026-11-20", "2026-11-24"] and got["all_identical"] is True


def test_the_printed_summary_is_the_timetable_in_effect(tmp_path):
    root = branch(tmp_path)
    assert site_data.printed_summary(root) is None
    (root / "timepoints").mkdir()
    path = root / "timepoints" / "printed-check.json"
    entry = {
        "reference": "2026-09-27",
        "in_effect": True,
        "printed_times": 3665,
        "compared": 4638,
        "exact": 4488,
        "within_1_min": 4603,
        "exact_share": 0.9677,
        "within_1_min_share": 0.9925,
        "passio_version_of": "2026-11-27",
        "worst": [],
    }
    preview = entry | {"reference": "2026-12-27", "in_effect": False, "exact_share": 0.8632}
    path.write_text(json.dumps({"current": "2026-09-27", "references": [entry, preview]}))
    got = site_data.printed_summary(root)
    assert got["reference"] == "2026-09-27" and got["exact_share"] == 0.9677
    assert "worst" not in got
    path.write_text(json.dumps({"current": "2026-12-27", "references": [entry, preview]}))
    assert site_data.printed_summary(root) is None
