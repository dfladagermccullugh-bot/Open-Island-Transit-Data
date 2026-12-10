"""Can this job read the collector's raw bodies? (D2, plan of December 10, 2026)

    python scripts/check_read_key.py            # the read key must see raw rows
    python scripts/check_read_key.py --closed   # also: the publishable key must not

The nightly job archives the raw bodies with a secret key
(``SUPABASE_SECRET_KEY``, a repository secret; ``pipeline.config.
SUPABASE_READ_KEY``). Since migration 0016 the publishable key cannot read
them. This asks ``raw_export`` for one row with each key and says what it
found, never the key. Exit 1 when the read key sees no row (a missing or
wrong secret), or with ``--closed`` when the publishable key still does.
The collector keeps 3 days of bodies, so a working key always sees a row.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.config import SUPABASE_PUBLISHABLE_KEY, SUPABASE_READ_KEY, SUPABASE_URL, USER_AGENT


def rows_seen(key: str, url: str = SUPABASE_URL) -> tuple[int, int]:
    """(HTTP status, rows returned) for one row of raw_export."""
    r = requests.get(
        f"{url.rstrip('/')}/rest/v1/raw_export",
        params={"select": "fetch_id", "limit": "1"},
        headers={"apikey": key, "User-Agent": USER_AGENT},
        timeout=60,
    )
    body = r.json() if r.headers.get("content-type", "").startswith("application/json") else None
    return r.status_code, len(body) if r.ok and isinstance(body, list) else 0


def verdict(kind: str, read: tuple[int, int], public: tuple[int, int] | None) -> list[str]:
    """The problems, if any. ``public`` is checked only with --closed."""
    problems = []
    if read[1] == 0:
        problems.append(f"the {kind} key read no raw row (HTTP {read[0]})")
    if public is not None and public[1] > 0:
        problems.append("the publishable key still reads raw rows")
    return problems


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Check the key the archive reads raw bodies with.")
    ap.add_argument("--closed", action="store_true", help="the publishable key must see no row")
    args = ap.parse_args(argv)
    kind = "secret" if os.environ.get("SUPABASE_SECRET_KEY") else "publishable"
    read = rows_seen(SUPABASE_READ_KEY)
    public = rows_seen(SUPABASE_PUBLISHABLE_KEY) if args.closed else None
    print(f"read key: {kind}; raw_export: HTTP {read[0]}, {read[1]} row")
    if public is not None:
        print(f"publishable key: raw_export: HTTP {public[0]}, {public[1]} row")
    problems = verdict(kind, read, public)
    for p in problems:
        print(f"PROBLEM {p}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
