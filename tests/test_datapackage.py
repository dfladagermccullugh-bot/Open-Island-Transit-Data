"""The data dictionary says what the code writes and the codebook explains.

``datapackage.json`` takes each table's columns from the definitions the
pipeline writes its files with, and each column's explanation from
``docs/codebook.md``. These tests hold the three together: a column added in
code must be explained in the codebook, an explanation of a column that no
longer exists must go, and the package must list the published files as
Frictionless expects.
"""

import csv
import json
import re
from datetime import date
from pathlib import Path

import pytest

from pipeline import datapackage

ROOT = Path(__file__).resolve().parents[1]
GOLDEN = ROOT / "tests" / "golden" / "data-branch"
FIXTURE = ROOT / "tests" / "site" / "fixture" / "data"
BOOK = datapackage.codebook_columns(datapackage.CODEBOOK.read_text(encoding="utf-8"))
BOOK["files.csv"] = datapackage._files_section()
EVERY = [*datapackage.tables(), *datapackage.versioned_tables()]


@pytest.mark.parametrize("table", EVERY, ids=lambda t: t.name)
def test_every_column_is_explained_in_the_codebook(table):
    unexplained = [name for name, text in datapackage.describe(table, BOOK).items() if not text]
    assert unexplained == [], (
        f"{table.path}: add these columns to the table under "
        f"'{table.sections[0]}' in docs/codebook.md"
    )


@pytest.mark.parametrize("table", EVERY, ids=lambda t: t.name)
def test_the_codebook_explains_no_column_that_is_gone(table):
    written = {name for name, _ in table.fields}
    stale = sorted(set(BOOK.get(table.sections[0], {})) - written)
    # The raw table's section also serves the two fetch logs, which lack `body`.
    if table.name in ("fetch-log", "standby-fetch-log"):
        stale = [c for c in stale if c != "body"]
    assert stale == [], f"docs/codebook.md, '{table.sections[0]}': no such column in {table.path}"


def test_no_copy_is_kept_in_the_repository():
    """Since dictionary/0.2.0 the package lists the published files, so it
    exists only on the data branch, beside files.csv."""
    assert not (ROOT / "datapackage.json").exists()


PACKAGE = datapackage.build(data=GOLDEN)


def test_it_is_a_data_package_other_tools_can_read():
    """dictionary/0.2.0: every table is a standard resource. Tables on the
    data branch have one path; tables with one file a day list every file's
    address (from files.csv); a table written for each schedule version
    points at the current version's file."""
    package = PACKAGE
    assert package["profile"] == "data-package" and package["name"] == "open-island-transit-data"
    assert "dailyTables" not in package and "versionedTables" not in package
    names = [r["name"] for r in package["resources"]]
    assert len(names) == len(set(names))
    assert names[:2] == ["raw", "fetch-log"]
    assert {"quality-daily", "ontime-daily", "ontime-routes", "files", "timepoints"} <= set(names)
    with (GOLDEN / "files.csv").open(encoding="utf-8") as f:
        index = list(csv.DictReader(f))
    for resource in package["resources"]:
        # TIDES's own schemas also read "NA" and "NaN" as missing.
        assert resource["schema"]["fields"] and "" in resource["schema"]["missingValues"]
        assert resource["description"].startswith("One row is ")
        assert "oneRowIs" not in resource
        versioned = resource["name"].startswith(("timepoints", "crosswalk"))
        assert ("pathPattern" in resource) == versioned
        if "release" in resource:
            urls = [r["url"] for r in index if r["table"] == resource["name"]]
            assert resource["path"] == urls and urls, resource["name"]
            assert resource["urlPattern"].startswith("https://github.com/")
        else:
            path = resource["path"]
            assert isinstance(path, str) and "<" not in path and "YYYY" not in path
            assert (GOLDEN / path).is_file(), path
    allowed = {"string", "integer", "number", "boolean", "date", "datetime", "array", "object"}
    allowed.add("any")  # binary: the response bodies of the raw tables
    every = package["resources"]
    assert {f["type"] for t in every for f in t["schema"]["fields"]} <= allowed


def test_response_bodies_are_typed_any_not_string():
    """Frictionless rejects bytes in a string column (found when the daily
    tables were first validated, dictionary/0.2.0)."""
    raw = next(r for r in PACKAGE["resources"] if r["name"] == "raw")
    assert next(f for f in raw["schema"]["fields"] if f["name"] == "body")["type"] == "any"


def test_a_daily_table_with_no_file_yet_is_left_out(tmp_path):
    """Frictionless refuses a resource with no path, so a daily table is
    listed only once one of its files is published."""
    names = [r["name"] for r in datapackage.build("o/r", data=tmp_path)["resources"]]
    assert "vehicles" not in names and "raw" not in names
    assert "quality-daily" in names


def test_the_license_is_cc_by_and_the_raw_archive_is_noted():
    [lic] = PACKAGE["licenses"]
    assert lic["name"] == "CC-BY-4.0"
    assert lic["path"] == "https://creativecommons.org/licenses/by/4.0/"
    assert "as received" in PACKAGE["description"]


def test_the_version_is_the_last_archived_day_and_stage_versions_are_listed():
    with (GOLDEN / "files.csv").open(encoding="utf-8") as f:
        last = max(r["service_date"] for r in csv.DictReader(f))
    assert PACKAGE["version"] == last.replace("-", ".")
    assert PACKAGE["dictionaryVersion"] == datapackage.DICTIONARY_VERSION
    lock = json.loads((ROOT / "pipeline" / "versions.lock.json").read_text())["stages"]
    assert PACKAGE["stageVersions"] == {k: v["version"] for k, v in lock.items()}


def test_units_come_from_the_names_and_timestamps_are_utc():
    fields = {
        (t["name"], f["name"]): f for t in PACKAGE["resources"] for f in t["schema"]["fields"]
    }
    assert fields["quality-daily", "trip_coverage"]["unit"] == "fraction from 0 to 1"
    assert fields["quality-daily", "position_age_s_median"]["unit"] == "seconds"
    assert fields["quality-daily", "jitter_m_p95"]["unit"] == "meters"
    assert fields["quality-daily", "vehicle_latency_ms_median"]["unit"] == "milliseconds"
    assert fields["vehicles", "speed"]["unit"] == "meters per second"
    assert fields["stop-events", "stop_distance_m"]["unit"] == "meters"
    assert fields["stop-events", "arrival_time"]["timezone"] == "UTC"
    assert "unit" not in fields["quality-daily", "scheduled_trips"]
    assert "unit" not in fields["vehicles", "route_id"]


def _parses(value: str, kind: str) -> bool:
    if value == "":
        return True
    try:
        if kind == "integer":
            int(value)
        elif kind == "number":
            float(value)
        elif kind == "date":
            date.fromisoformat(value)
        elif kind == "boolean":
            return value in ("true", "false", "True", "False")
    except ValueError:
        return False
    return True


CSV_FILES = [
    ("quality-daily", FIXTURE / "quality" / "daily.csv"),
    ("ontime-daily", FIXTURE / "ontime" / "daily.csv"),
    ("quality-daily", GOLDEN / "quality" / "daily.csv"),
    ("ontime-daily", GOLDEN / "ontime" / "daily.csv"),
    ("ontime-routes", GOLDEN / "ontime" / "routes.csv"),
    ("files", GOLDEN / "files.csv"),
    ("timepoints", next(GOLDEN.glob("timepoints/*/timepoints.csv"))),
    *((f"crosswalk-{n.replace('_', '-')}", next(GOLDEN.glob(f"crosswalk/*/{n}.csv")))
      for n in datapackage.CROSSWALK_COLUMNS),
]  # fmt: skip


@pytest.mark.parametrize(
    ("name", "path"), CSV_FILES, ids=[f"{n} in {p.parts[-4]}" for n, p in CSV_FILES]
)
def test_real_files_have_the_columns_and_types_the_dictionary_gives(name, path):
    table = next(t for t in EVERY if t.name == name)
    with path.open(newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        rows = list(reader)
        assert reader.fieldnames == [c for c, _ in table.fields]
    assert rows, path
    for column, kind in table.fields:
        bad = [r[column] for r in rows if not _parses(r[column], kind)]
        assert bad == [], f"{path.name}: {column} is not always {kind}"


def test_the_file_index_lists_every_release_file_once():
    rows = datapackage.files_index(GOLDEN, "example/synthetic")
    names = [r[3] for r in rows]
    assert len(names) == len(set(names))
    released = json.loads((ROOT / "tests" / "golden" / "releases.json").read_text())
    expected = {n.split("/")[1] for n in released if "SHA256SUMS" not in n}
    assert set(names) == expected
    row = next(r for r in rows if r[3] == "vehicles-2026-11-24.parquet")
    assert row[:3] == ["2026-11-24", "vehicles", "parsed-2026-11"]
    # The golden archive's files carry no ``asset`` (they were "uploaded" by
    # the rehearsal's folder), so the Release name is the plain name.
    assert row[4] == "vehicles-2026-11-24.parquet"
    assert row[7] == (
        "https://github.com/example/synthetic/releases/download/parsed-2026-11/"
        "vehicles-2026-11-24.parquet"
    )
    assert rows == sorted(rows, key=lambda r: (r[0], r[2], r[3]))


@pytest.mark.parametrize(
    ("name", "table"),
    [
        ("vehicles-2026-11-20.parquet", "vehicles"),
        ("trip-update-stops-2026-11-20.parquet", "trip-update-stops"),
        ("raw-2026-11-20.parquet", "raw"),
        ("fetch-log-2026-11-20.csv", "fetch-log"),
        ("static-2026-11-20-passio-3.zip", "static-passio"),
        ("static-2026-11-19-trillium-2.zip", "static-trillium"),
        ("raw-agency-alerts-2026-12-03.parquet", "raw-agency-alerts"),
        ("agency-alerts-2026-12-03.parquet", "agency-alerts"),
    ],
)
def test_the_kind_of_table_is_read_from_the_file_name(name, table):
    assert datapackage.table_of(name) == table


def test_a_content_addressed_file_is_listed_under_its_release_name(tmp_path):
    entry = {"name": "stop-events-2026-11-24.parquet", "bytes": 5, "sha256": "ab12cd34" + "0" * 56,
             "asset": "stop-events-2026-11-24-ab12cd34.parquet"}  # fmt: skip
    (tmp_path / "manifest").mkdir()
    (tmp_path / "manifest" / "events.json").write_text(json.dumps(
        {"days": {"2026-11-24": {"release_tag": "parsed-2026-11", "files": [entry]}}}))  # fmt: skip
    [row] = datapackage.files_index(tmp_path, "o/r")
    assert row[3:5] == ["stop-events-2026-11-24.parquet", "stop-events-2026-11-24-ab12cd34.parquet"]
    assert row[7].endswith("/parsed-2026-11/stop-events-2026-11-24-ab12cd34.parquet")


def test_the_agency_alerts_manifest_is_indexed(tmp_path):
    """Island Transit's parsed alerts have their own manifest; files.csv, the
    coverage check and the release prune all read it."""
    entry = {"name": "agency-alerts-2026-12-03.parquet", "bytes": 5, "sha256": "ef" * 32,
             "asset": "agency-alerts-2026-12-03-efefefef.parquet"}  # fmt: skip
    (tmp_path / "manifest").mkdir()
    (tmp_path / "manifest" / "agency-alerts.json").write_text(json.dumps(
        {"days": {"2026-12-03": {"release_tag": "parsed-2026-12", "files": [entry]}}}))  # fmt: skip
    [row] = datapackage.files_index(tmp_path, "o/r")
    assert row[1:4] == ["agency-alerts", "parsed-2026-12", "agency-alerts-2026-12-03.parquet"]
    from pipeline import release

    assert release.named_files(tmp_path)["parsed-2026-12"] == {
        "agency-alerts-2026-12-03.parquet": {"agency-alerts-2026-12-03-efefefef.parquet"}
    }


def test_count_columns_of_the_daily_quality_table_are_integers():
    """dictionary/0.1.10 (outside review of December 2): eight counts in
    quality/daily.csv were typed number."""
    from pipeline.datapackage import INTEGERS

    for column in ("glitch_reports_removed", "unresolved_jumps", "untimed_gap",
                   "untimed_skipped", "untimed_not_reached", "untimed_no_reports",
                   "untimed_past_when_first_seen", "untimed_not_near"):  # fmt: skip
        assert column in INTEGERS


# Every file of one published day (December 8, 2026), as the live files.csv
# lists it: parsed tables under content-addressed names, raw files under
# their plain names.
LIVE_FILES = ROOT / "tests" / "fixtures" / "files-2026-12-08.csv"


def _url_regex(pattern: str) -> re.Pattern[str]:
    wild = {"YYYY": r"\d{4}", "MM": r"\d{2}", "DD": r"\d{2}", "<sha8>": r"[0-9a-f]{8}"}
    out, i = "", 0
    while i < len(pattern):
        key = next((k for k in wild if pattern.startswith(k, i)), None)
        out += wild[key] if key else re.escape(pattern[i])
        i += len(key) if key else 1
    return re.compile(out)


def test_every_published_address_matches_its_tables_url_pattern():
    patterns = {
        t["name"]: _url_regex(t["urlPattern"])
        for t in datapackage.build(data=GOLDEN)["resources"]
        if "urlPattern" in t
    }
    with LIVE_FILES.open(encoding="utf-8") as f:
        rows = [r for r in csv.DictReader(f) if r["table"] in patterns]
    assert {r["table"] for r in rows} >= {"raw", "fetch-log", "vehicles", "stop-events"}
    wrong = [r["url"] for r in rows if not patterns[r["table"]].fullmatch(r["url"])]
    assert wrong == []


def test_the_summary_files_name_their_json_schemas():
    """gate/0.7.0 checks these files against their schemas (I14)."""
    listed = {f["path"]: f["schema"] for f in PACKAGE["jsonFiles"]}
    assert set(listed) == {"ontime/headline.json", "ontime/periods.json",
                           "compare/summary.json", "predictions/summary.json"}  # fmt: skip
    for url in listed.values():
        name = url.rsplit("/", 1)[-1]
        assert (ROOT / "schemas" / name).is_file(), name
        assert url.endswith("/main/schemas/" + name)
