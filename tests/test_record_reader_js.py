"""The stop-record reader's tests (``tests/reader/``, Node's own test runner),
run from pytest so that CI's Python job and ``scripts/check_mutants.py`` run
them: the reader (``site/atlas/record-reader.js``), its browser adapter
(``record-io.js``) and the Pacific clock (``pacific.js``) on the fixture that
E's build wrote (``tests/record_fixture.py``)."""

import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_the_record_reader_tests_pass():
    node = shutil.which("node")
    assert node, "Node is needed for tests/reader/ (CI's Python job sets it up)"
    tests = sorted(str(p) for p in (ROOT / "tests" / "reader").glob("*.test.mjs"))
    # Eight files since the F2 correction round (view.test.mjs, portable.test.mjs).
    assert len(tests) == 8, tests
    run = subprocess.run(
        [node, "--test", *tests], cwd=ROOT, capture_output=True, text=True, timeout=900
    )
    failed = [line for line in run.stdout.splitlines() if line.startswith("not ok")]
    assert run.returncode == 0, "\n".join(failed) or run.stdout[-4000:] + run.stderr[-2000:]
    assert "# fail 0" in run.stdout
