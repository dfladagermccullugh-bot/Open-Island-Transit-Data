"""Validate ``datapackage.json`` with Frictionless without downloading every file.

    python scripts/validate_package.py data-branch --files work/files --files work/tables

The package lists every day's file of the daily tables by its address in the
Releases, so ``frictionless validate datapackage.json`` would download all of
them. This script validates instead:

- the whole descriptor, with Frictionless;
- every CSV table, with Frictionless: the data branch's tables at their own
  paths, and the newest local day of the daily CSV tables;
- the newest local day of each daily Parquet table, with pyarrow: its
  columns, in order, and their types must be the schema's. Frictionless 5.21
  reads Parquet through pandas, which turns an integer column with empty
  cells into decimals, so it reports every empty cell as an error.

A day is local when its file is in one of the ``--files`` folders, under its
plain or its Release name. A daily table with no local file is skipped, with
a line saying so. For Frictionless the script writes a copy of the
descriptor with the CSV paths swapped in and the chosen files copied beside
it under ``.validate/`` (it refuses absolute paths), then removes both.
Exits 1 on any error.
"""

from __future__ import annotations

import argparse
import csv
import json
import shutil
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

WORK = ".validate"
LIMIT_ROWS = 200_000


def newest_local(data: Path, table: str, folders: list[Path]) -> tuple[str, Path] | None:
    """The newest day's file of ``table`` found in one of ``folders``, by the
    names ``files.csv`` gives it."""
    with (data / "files.csv").open(encoding="utf-8", newline="") as fh:
        rows = [r for r in csv.DictReader(fh) if r["table"] == table]
    for row in sorted(rows, key=lambda r: r["service_date"], reverse=True):
        for folder in folders:
            for name in (row["asset"], row["name"]):
                if (folder / name).is_file():
                    return row["service_date"], folder / name
    return None


def parquet_problems(resource: dict[str, Any], path: Path) -> list[str]:
    """Columns and types of a Parquet file against the resource's schema."""
    import pyarrow.parquet as pq

    from pipeline.datapackage import arrow_type

    got = [(f.name, arrow_type(f.type)) for f in pq.read_schema(path)]
    want = [(f["name"], f["type"]) for f in resource["schema"]["fields"]]
    if got == want:
        return []
    return [f"{resource['name']}: {path.name} has columns {got}, the schema says {want}"]


def local_descriptor(
    data: Path, folders: list[Path]
) -> tuple[dict[str, Any], dict[str, Path], list[str]]:
    """The descriptor to validate, the files to copy under ``.validate/``
    (by their path in it), and one line for each table skipped."""
    package = json.loads((data / "datapackage.json").read_text(encoding="utf-8"))
    kept, copies, skipped = [], {}, []
    for resource in package["resources"]:
        if "release" not in resource:
            kept.append(resource)
            continue
        found = newest_local(data, resource["name"], folders)
        if found is None:
            skipped.append(f"{resource['name']}: no local file, not validated")
            continue
        day, path = found
        rel = f"{WORK}/{path.name}"
        copies[rel] = path
        kept.append(resource | {"path": rel})
        skipped.append(f"{resource['name']}: newest local day {day}")
    return package | {"resources": kept}, copies, skipped


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("data", type=Path, help="data branch checkout holding datapackage.json")
    ap.add_argument("--files", type=Path, action="append", default=[],
                    help="a folder of Release files (repeatable)")  # fmt: skip
    args = ap.parse_args()
    from frictionless import Package, validate

    full = json.loads((args.data / "datapackage.json").read_text(encoding="utf-8"))
    meta = Package.validate_descriptor(full)
    print(f"descriptor: {'valid' if meta.valid else 'INVALID'}")
    for error in meta.flatten(["type", "note"]):
        print("  ", *error)
    descriptor, copies, lines = local_descriptor(args.data, args.files)
    for line in lines:
        print(line)
    problems = []
    for resource in [r for r in descriptor["resources"] if r.get("format") == "parquet"]:
        problems += parquet_problems(resource, copies[resource["path"]])
    for line in problems:
        print("  ", line)
    descriptor["resources"] = [r for r in descriptor["resources"] if r.get("format") != "parquet"]
    copies = {rel: src for rel, src in copies.items() if not rel.endswith(".parquet")}
    work = args.data / WORK
    target = args.data / "datapackage.validate.json"
    try:
        work.mkdir(exist_ok=True)
        for rel, src in copies.items():
            shutil.copyfile(src, args.data / rel)
        target.write_text(json.dumps(descriptor), encoding="utf-8")
        # A month's TIDES vehicle locations hold about a million rows; the
        # first LIMIT_ROWS of each table are enough to check its columns.
        report = validate(str(target.name), basepath=str(args.data), limit_rows=LIMIT_ROWS)
    finally:
        shutil.rmtree(work, ignore_errors=True)
        target.unlink(missing_ok=True)
    for task in report.tasks:
        print(f"{task.name}: {'valid' if task.valid else 'INVALID'}")
    for error in report.flatten(["taskNumber", "rowNumber", "fieldName", "type", "note"]):
        print("  ", *error)
    ok = meta.valid and report.valid and not problems
    print("package valid" if ok else "package INVALID")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
