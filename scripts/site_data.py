"""Copy what the site reads from a data branch checkout into ``site/data``.

    python scripts/site_data.py data-branch site/data

Only the files the pages load are copied (the data branch also holds one
file per day and per schedule version, which the site does not need), and a
small ``build.json`` says which service day the figures run through and, from
``checks/gate.json``, how many rules of the publishing gate they passed and
when (shown in every page's footer), from ``checks/reproduce.json`` the
last weekly rebuild from raw, and from ``timepoints/printed-check.json`` how
the printed timetable in effect compares with the schedule (both shown on
the Limits page). Exits 1
if a file the home page depends on is missing, so a broken checkout cannot
replace the live site with an empty one.
"""

from __future__ import annotations

import csv
import json
import shutil
import sys
from datetime import UTC, datetime
from pathlib import Path

REQUIRED = ("ontime/recent.json", "ontime/daily.csv", "quality/daily.csv", "manifest/raw.json")
OPTIONAL = (
    "ontime/field-check.json",
    "quality/gaps.json",
    "reports/index.json",
    "files.csv",
    "datapackage.json",
    "ontime/headline.json",
    "ontime/highlights.json",
    "ontime/periods.json",
    "quality/periods.json",
    "quality/notes.json",
    "compare/summary.json",
)


def latest_service_day(daily: Path) -> str | None:
    """The last day in a daily table on which buses were scheduled."""
    with daily.open(encoding="utf-8", newline="") as fh:
        days = [
            r["service_date"]
            for r in csv.DictReader(fh)
            # "False" in the first files, "false" since the tables write lowercase.
            if r.get("service_expected", "true").strip().lower() != "false"
        ]
    return days[-1] if days else None


def wanted(src: Path) -> tuple[list[str], list[str]]:
    """(files to copy, required files that are missing), relative to ``src``."""
    missing = [f for f in REQUIRED if not (src / f).exists()]
    files = [f for f in (*REQUIRED, *OPTIONAL) if (src / f).exists()]
    for folder in ("ontime", "quality"):
        daily = src / folder / "daily.csv"
        day = latest_service_day(daily) if daily.exists() else None
        if day and (src / folder / "days" / f"{day}.json").exists():
            files.append(f"{folder}/days/{day}.json")
    recent = src / "ontime" / "recent.json"
    if recent.exists():
        key = json.loads(recent.read_text(encoding="utf-8")).get("timepoints")
        if key and (src / "maps" / f"{key}.json").exists():
            files.append(f"maps/{key}.json")
        elif key:
            missing.append(f"maps/{key}.json")
    return files, missing


def gate_summary(src: Path) -> dict[str, object] | None:
    """The full publishing gate's report, as the footer shows it: only a
    passed gate is ever on the data branch, but a report that says otherwise
    is not shown."""
    path = src / "checks" / "gate.json"
    try:
        gate = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    except ValueError:
        return None
    if not gate or gate.get("passed") is not True:
        return None
    # Since the plan of December 2 (A7): the rules' names, for the health card
    # on the Data quality page, and how many notes the gate left.
    names, notes = list(gate.get("rules") or []), len(gate.get("notes") or [])
    return {"rules": gate.get("rules_count"), "ran_at": gate.get("ran_at"),
            "latest_service_date": gate.get("latest_service_date"),
            "names": names, "notes": notes}  # fmt: skip


def reproduce_summary(src: Path) -> dict[str, object] | None:
    """The last weekly rebuild from raw (``checks/reproduce.json``), as the
    Limits page shows it."""
    path = src / "checks" / "reproduce.json"
    try:
        r = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    except ValueError:
        return None
    if not r or not r.get("days_compared"):
        return None
    return {
        "ran_at": r.get("ran_at"),
        "days": [d["service_date"] for d in r.get("days", [])],
        "all_identical": r.get("all_identical") is True,
        "command": r.get("command"),
    }


def printed_summary(src: Path) -> dict[str, object] | None:
    """The printed timetable in effect compared with the schedule
    (``timepoints/printed-check.json``), as the Limits page shows it."""
    path = src / "timepoints" / "printed-check.json"
    try:
        doc = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    except ValueError:
        return None
    if not doc:
        return None
    current = doc.get("current")
    entries = [e for e in doc.get("references", []) if e.get("in_effect")]
    entry = next((e for e in entries if e.get("reference") == current), None)
    if not entry or not entry.get("compared"):
        return None
    keys = ("reference", "printed_times", "compared", "exact", "within_1_min",
            "exact_share", "within_1_min_share", "passio_version_of")  # fmt: skip
    return {k: entry.get(k) for k in keys}


def main() -> int:
    src, dst = Path(sys.argv[1]), Path(sys.argv[2])
    files, missing = wanted(src)
    if missing:
        print("missing from the data branch: " + ", ".join(missing), file=sys.stderr)
        return 1
    if dst.exists():
        shutil.rmtree(dst)
    for f in files:
        (dst / f).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(src / f, dst / f)
    reports = dst / "reports" / "index.json"
    if not reports.exists():  # no month is complete yet: an empty list, not a missing file
        reports.parent.mkdir(parents=True, exist_ok=True)
        reports.write_text("[]\n", encoding="utf-8")
    recent = json.loads((src / "ontime" / "recent.json").read_text(encoding="utf-8"))
    build = {
        "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "data_through": recent.get("last_service_date"),
        "gate": gate_summary(src),
        "reproduce": reproduce_summary(src),
        "printed": printed_summary(src),
    }
    (dst / "build.json").write_text(json.dumps(build) + "\n", encoding="utf-8")
    size = sum((dst / f).stat().st_size for f in files)
    print(f"{len(files)} files, {size / 1e6:.2f} MB, data through {build['data_through']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
