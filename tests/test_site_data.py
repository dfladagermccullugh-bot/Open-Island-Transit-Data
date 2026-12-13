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


def alert_day(root, day, *alerts):
    path = root / "alerts" / "agency" / f"{day}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({
        "service_date": day, "fetches": {"attempted": 288, "parsed": 288},
        "alerts_seen": len(alerts), "alerts_active": len(alerts),
        "alerts": [{"entity_id": e, "header": h, "effect": "DETOUR", "routes": ["60"],
                    "active_periods": []} for e, h in alerts],
    }))  # fmt: skip


def test_rider_alerts_are_listed_once_with_their_first_and_last_day(tmp_path):
    alert_day(tmp_path, "2026-12-03", ("a", "Parade detour"))
    alert_day(tmp_path, "2026-12-04", ("a", "Parade detour, updated"), ("b", "Snow"))
    out = site_data.agency_alerts_recent(tmp_path)
    assert (out["first_day"], out["last_day"]) == ("2026-12-03", "2026-12-04")
    assert [d["alerts_seen"] for d in out["days"]] == [1, 2]
    a, b = out["alerts"]
    assert (a["entity_id"], a["header"], a["first_day"], a["last_day"], a["days_seen"]) == (
        "a", "Parade detour, updated", "2026-12-03", "2026-12-04", 2)  # fmt: skip
    assert (b["first_day"], b["days_seen"]) == ("2026-12-04", 1)


def test_rider_alerts_keep_only_the_last_28_days(tmp_path):
    for n in range(1, 31):
        alert_day(tmp_path, f"2026-12-{n:02d}")
    out = site_data.agency_alerts_recent(tmp_path)
    assert len(out["days"]) == 28 and out["first_day"] == "2026-12-03"


def test_rider_alerts_file_is_written_before_the_first_day(tmp_path):
    """The page always finds the file, so the smoke test sees no 404."""
    root = branch(tmp_path / "src")
    assert site_data.agency_alerts_recent(root) == {
        "first_day": None, "last_day": None, "days": [], "alerts": []}  # fmt: skip
    import sys

    argv = sys.argv
    sys.argv = ["site_data.py", str(root), str(tmp_path / "out")]
    try:
        assert site_data.main() == 0
    finally:
        sys.argv = argv
    assert (
        json.loads((tmp_path / "out" / "alerts" / "agency-recent.json").read_text())["days"] == []
    )


def test_the_predictions_summary_is_written_before_the_first_day(tmp_path):
    """The Predictions page always finds its file, with the stage's own empty shape."""
    import sys

    from pipeline.predictions import empty_summary

    assert empty_summary() == site_data.EMPTY_PREDICTIONS
    root = branch(tmp_path / "src")
    argv = sys.argv
    sys.argv = ["site_data.py", str(root), str(tmp_path / "out")]
    try:
        assert site_data.main() == 0
    finally:
        sys.argv = argv
    out = json.loads((tmp_path / "out" / "predictions" / "summary.json").read_text())
    assert out == empty_summary()


def test_each_closed_month_report_is_copied_for_its_page(tmp_path):
    root = branch(tmp_path)
    (root / "reports").mkdir()
    (root / "reports" / "index.json").write_text(json.dumps([{"month": "2026-11"}]))
    (root / "reports" / "2026-11.md").write_text("# Report\n")
    (root / "reports" / "2026-11.json").write_text("{}")
    files, _ = site_data.wanted(root)
    assert "reports/2026-11.md" in files
    assert "reports/2026-11.json" not in files
