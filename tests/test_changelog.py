"""CHANGELOG.md names every stage version in force, and the gate's."""

import json
import re
from pathlib import Path

from pipeline.invariants import GATE_VERSION

ROOT = Path(__file__).resolve().parents[1]
TEXT = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")


def test_every_stage_version_in_the_lock_is_in_the_changelog():
    stages = json.loads((ROOT / "pipeline" / "versions.lock.json").read_text())["stages"]
    missing = [s["version"] for s in stages.values() if f"`{s['version']}`" not in TEXT]
    assert missing == [], f"add an entry to CHANGELOG.md for {missing}"


def test_the_gate_version_is_in_the_changelog():
    assert f"`{GATE_VERSION}`" in TEXT


def test_days_are_newest_first_and_each_appears_once():
    days = re.findall(r"^## (\d{4}-\d{2}-\d{2})$", TEXT, re.M)
    assert days == sorted(set(days), reverse=True)
