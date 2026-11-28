"""Compare the printed timetable times with a Passio schedule zip.

    python scripts/check_printed_times.py PASSIO_ZIP [EFFECTIVE_DATE] [--from DATE]

Reads ``reference/timetable-times-<date>.csv`` (the latest one unless a date
is given), matches the timetable's printed stops to the zip
(``pipeline/gtfs/timepoints.py``) and compares every printed time with the
zip's schedule (``pipeline/gtfs/printed.py``), on the first weekday,
Saturday and Sunday on or after ``--from`` (default: the effective date).
Prints the shares, the counts by route and the largest differences. The
nightly job writes the same comparison to ``timepoints/printed-check.json``;
this is for checking a new schedule by hand, for example on the day of a
service change.
"""

from __future__ import annotations

import argparse
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.gtfs import printed, timepoints
from pipeline.gtfs.zipread import read_zip


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Compare printed timetable times with a schedule.")
    ap.add_argument("zip", type=Path)
    ap.add_argument("effective", nargs="?", type=date.fromisoformat)
    ap.add_argument("--from", dest="start", type=date.fromisoformat)
    args = ap.parse_args(argv)
    with_times = [e for e in timepoints.references() if printed.times_path(e).exists()]
    effective = args.effective or max(with_times)
    contents = read_zip(args.zip.read_bytes())
    built = timepoints.build(contents, effective)
    times = printed.load_times(printed.times_path(effective))
    res = printed.compare(contents, times, built["matched"], args.start or effective)
    print(f"timetable of {effective}: {res['printed_times']} printed times, "
          f"{res['compared']} compared on {res['compared_on']}")  # fmt: skip
    print(f"  exact {res['exact']} ({res['exact_share']:.1%}), within a minute "
          f"{res['within_1_min']} ({res['within_1_min_share']:.1%}); "
          f"not compared {res['not_compared']}")  # fmt: skip
    for r in res["by_route"]:
        share = r["exact"] / r["compared"] if r["compared"] else 0
        print(f"  route {r['route'] or 'NAS':5} {r['compared_on']:8} compared {r['compared']:4} "
              f"exact {r['exact']:4} ({share:.0%})")  # fmt: skip
    print("largest differences (Passio minus printed, minutes):")
    for w in res["worst"]:
        print(f"  {w['diff_min']:+4}  route {w['route'] or 'NAS'} {w['day_type']} {w['direction']} "
              f"row {w['trip']}, {w['printed_stop']}: printed {w['printed']}, Passio {w['passio']} "
              f"({w['compared_on']}, trip {w['passio_trip_id']})")  # fmt: skip
    return 0


if __name__ == "__main__":
    sys.exit(main())
