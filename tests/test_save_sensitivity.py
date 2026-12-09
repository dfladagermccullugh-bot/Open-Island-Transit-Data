"""``scripts/save_sensitivity.py`` puts the two rule tests side by side and
refuses results that do not belong together."""

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import save_sensitivity as ss

WINDOW = {"first_service_date": "2026-11-19", "last_service_date": "2026-12-08",
          "service_days": 19, "window_s": [-60, 300]}  # fmt: skip


def results(on_time: int = 10, last: str = "2026-12-08") -> tuple[dict, dict]:
    sens = {**WINDOW, "last_service_date": last, "variants": {"control": {"on_time": on_time}}}
    arrival = {**WINDOW, "rules": {"ours": {"on_time": 10}}}
    return sens, arrival


def test_it_writes_both_results_with_their_window(tmp_path):
    sens, arrival = results()
    (tmp_path / "s.json").write_text(json.dumps(sens))
    (tmp_path / "a.json").write_text(json.dumps(arrival))
    assert ss.main([str(tmp_path / "s.json"), str(tmp_path / "a.json"), str(tmp_path)]) == 0
    out = json.loads((tmp_path / "checks" / "sensitivity.json").read_text())
    assert out["version"] == ss.SAVED_VERSION and out["service_days"] == 19
    assert out["sensitivity"] == sens and out["arrival_recount"] == arrival


def test_results_of_different_windows_are_refused():
    with pytest.raises(ValueError, match="different windows"):
        ss.combine(*results(last="2026-12-07"))


def test_a_recount_that_disagrees_with_the_control_run_is_refused():
    with pytest.raises(ValueError, match="control run"):
        ss.combine(*results(on_time=11))
