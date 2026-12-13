"""scripts/validate_package.py validates the package on the newest local
day of each daily table, without downloading every file."""

import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "validate_package", ROOT / "scripts" / "validate_package.py"
)
vp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vp)

INDEX = """service_date,table,release_tag,name,asset,bytes,sha256,url
2026-11-24,vehicles,parsed-2026-11,vehicles-2026-11-24.parquet,vehicles-2026-11-24-aaaaaaaa.parquet,1,a,u1
2026-11-25,vehicles,parsed-2026-11,vehicles-2026-11-25.parquet,vehicles-2026-11-25-bbbbbbbb.parquet,1,b,u2
2026-11-25,raw,raw-2026-11,raw-2026-11-25.parquet,raw-2026-11-25.parquet,1,c,u3
"""


def _data(tmp_path: Path) -> Path:
    data = tmp_path / "data"
    data.mkdir()
    (data / "files.csv").write_text(INDEX)
    package = {"resources": [
        {"name": "quality-daily", "path": "quality/daily.csv"},
        {"name": "vehicles", "path": ["u1", "u2"], "release": "parsed-2026-11"},
        {"name": "raw", "path": ["u3"], "release": "raw-2026-11"},
    ]}  # fmt: skip
    (data / "datapackage.json").write_text(json.dumps(package))
    return data


def test_the_newest_local_day_is_validated_and_a_table_with_none_is_skipped(tmp_path):
    data = _data(tmp_path)
    files = tmp_path / "files"
    files.mkdir()
    # Only November 24 is local, under its Release name; no raw file at all.
    (files / "vehicles-2026-11-24-aaaaaaaa.parquet").write_bytes(b"x")
    descriptor, copies, lines = vp.local_descriptor(data, [files])
    paths = {r["name"]: r["path"] for r in descriptor["resources"]}
    assert paths == {
        "quality-daily": "quality/daily.csv",
        "vehicles": ".validate/vehicles-2026-11-24-aaaaaaaa.parquet",
    }
    assert copies == {paths["vehicles"]: files / "vehicles-2026-11-24-aaaaaaaa.parquet"}
    assert lines == [
        "vehicles: newest local day 2026-11-24",
        "raw: no local file, not validated",
    ]


def test_the_plain_name_is_found_too_and_the_newest_day_wins(tmp_path):
    data = _data(tmp_path)
    files = tmp_path / "files"
    files.mkdir()
    (files / "vehicles-2026-11-24-aaaaaaaa.parquet").write_bytes(b"x")
    (files / "vehicles-2026-11-25.parquet").write_bytes(b"x")
    day, path = vp.newest_local(data, "vehicles", [files])
    assert (day, path.name) == ("2026-11-25", "vehicles-2026-11-25.parquet")


def test_a_parquet_file_whose_columns_differ_from_the_schema_is_caught(tmp_path):
    import pyarrow as pa
    import pyarrow.parquet as pq

    path = tmp_path / "v.parquet"
    pq.write_table(pa.table({"a": pa.array([1, None], pa.int32()), "b": ["x", None]}), path)
    good = {"name": "v", "schema": {"fields": [{"name": "a", "type": "integer"},
                                               {"name": "b", "type": "string"}]}}  # fmt: skip
    assert vp.parquet_problems(good, path) == []  # empty cells are fine
    bad = {"name": "v", "schema": {"fields": [{"name": "a", "type": "number"},
                                              {"name": "b", "type": "string"}]}}  # fmt: skip
    [problem] = vp.parquet_problems(bad, path)
    assert problem.startswith("v: v.parquet has columns")
