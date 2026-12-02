"""The synthetic fixtures in tests/fixtures/ are exactly what
scripts/make_fixtures.py builds, so the script stays their source."""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "make_fixtures", ROOT / "scripts" / "make_fixtures.py"
)
make_fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(make_fixtures)


def test_the_committed_fixtures_are_what_the_script_builds():
    built = {
        "synthetic_feed.pb": make_fixtures.synthetic_feed(),
        "empty_feed_20261118.pb": make_fixtures.empty_feed(),
        "gtfs_complete.zip": make_fixtures.gtfs_zip(True),
        "gtfs_no_directory.zip": make_fixtures.gtfs_zip(False),
    }
    for name, body in built.items():
        assert (ROOT / "tests" / "fixtures" / name).read_bytes() == body, name
