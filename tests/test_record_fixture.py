"""The record reader's fixture is what E's build writes (``tests/record_fixture.py``)."""

import json
import shutil

from tests.record_fixture import FIXTURE, STATES, build, files
from tests.test_golden import replay  # noqa: F401  (fixture)


def test_the_record_fixture_is_what_the_views_build_writes(tmp_path, replay, update_golden):  # noqa: F811
    world = tmp_path / "world"
    assert replay(world) == 0
    out = tmp_path / "built"
    build(world, out)
    if update_golden:
        for state in STATES:
            target = FIXTURE / state
            shutil.rmtree(target, ignore_errors=True)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(out / state, target)
    got, want = files(out), files(FIXTURE)
    assert sorted(got) == sorted(want), "run pytest tests/test_record_fixture.py --update-golden"
    changed = [k for k in got if got[k] != want[k]]
    assert not changed, (
        f"changed: {changed}; run pytest tests/test_record_fixture.py --update-golden"
    )


def test_the_states_hold_what_the_reader_tests_expect():
    def days(state):
        return json.loads((FIXTURE / state / "views" / "replay" / "index.json").read_text())["days"]

    assert days("A") == ["2026-11-24", "2026-11-25"]
    assert days("B") == days("B-replace") == days("B-sibling") == ["2026-11-25", "2026-11-26"]
    marks = {}
    for state in STATES:
        rec = json.loads(
            (FIXTURE / state / "views" / "replay" / "2026-11-25.records.json").read_text()
        )
        marks[state] = {(t, r[0]): r[10] for t, rows in rec["by_trip"].items() for r in rows}
    # A and B hold the same November 25; each variant changed exactly one record.
    assert marks["A"] == marks["B"]
    for state, key in (("B-replace", ("T2", 3)), ("B-sibling", ("T4", 3))):
        assert [k for k in marks["B"] if marks["B"][k] != marks[state][k]] == [key]
