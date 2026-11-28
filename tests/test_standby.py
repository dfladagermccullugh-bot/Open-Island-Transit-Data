"""The standby collector's gap filler (pipeline/archive/standby.py)."""

from __future__ import annotations

import hashlib
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq
import pytest

from pipeline.archive import standby as sb
from pipeline.archive.build import write_fetch_log

T0 = datetime(2026, 11, 29, 20, 0, 0, tzinfo=UTC)  # 12:00 PM Pacific


def row(fid: int, feed: str, at: datetime, status: Any = 200, error: str | None = None,
        sha: str | None = "s") -> dict[str, Any]:  # fmt: skip
    return {"fetch_id": fid, "feed": feed, "requested_at": at.isoformat(),
            "http_status": status, "error_class": error, "sha256": sha and f"{sha}{fid}",
            "bytes": 3}  # fmt: skip


def main_rows(minutes_down: set[int]) -> list[dict[str, Any]]:
    """Main collector: three ticks a minute for 6 minutes, both feeds; in
    ``minutes_down`` every tick timed out."""
    out, fid = [], 1
    for m in range(6):
        for s in (9, 29, 49):
            at = T0 + timedelta(minutes=m, seconds=s)
            for feed in sb.FEEDS:
                if m in minutes_down:
                    out.append(row(fid, feed, at, status="", error="timeout", sha=None))
                else:
                    out.append(row(fid, feed, at))
                fid += 1
    return out


def standby_rows() -> list[dict[str, Any]]:
    out, fid = [], 1
    for m in range(6):
        at = T0 + timedelta(minutes=m, seconds=1)
        for feed in sb.FEEDS:
            out.append(row(fid, feed, at))
            fid += 1
    return out


def test_only_missed_minutes_are_filled():
    used, minutes = sb.choose(main_rows({2, 3}), standby_rows())
    assert [(r["feed"], r["requested_at"][11:16]) for r in used] == [
        ("vehiclePositions", "20:02"), ("tripUpdates", "20:02"),
        ("vehiclePositions", "20:03"), ("tripUpdates", "20:03"),
    ]  # fmt: skip
    assert minutes == {"vehiclePositions": 2, "tripUpdates": 2}


def test_nothing_is_used_when_the_main_collector_saw_every_minute():
    assert sb.choose(main_rows(set()), standby_rows()) == ([], dict.fromkeys(sb.FEEDS, 0))


def test_a_minute_missed_by_one_feed_only_fills_that_feed():
    main = [r for r in main_rows(set())
            if not (r["feed"] == "tripUpdates" and r["requested_at"][14:16] == "04")]  # fmt: skip
    used, minutes = sb.choose(main, standby_rows())
    assert [(r["feed"], r["requested_at"][14:16]) for r in used] == [("tripUpdates", "04")]
    assert minutes == {"vehiclePositions": 0, "tripUpdates": 1}


def test_failed_standby_responses_are_never_used():
    bad = [{**r, "http_status": 503, "error_class": "http"} for r in standby_rows()]
    assert sb.choose(main_rows({1}), bad)[0] == []


def test_csv_strings_from_the_archived_fetch_log_count_as_good(tmp_path: Path):
    """The main log comes back from fetch-log-D.csv, where every value is text."""
    path = tmp_path / "log.csv"
    write_fetch_log(main_rows({5}), path)
    main = sb.read_fetch_log(path)
    assert main[0]["http_status"] == "200"
    _, minutes = sb.choose(main, standby_rows())
    assert minutes == {"vehiclePositions": 1, "tripUpdates": 1}


def test_digest_matches_the_database_rule():
    rows = [{"fetch_id": 2, "sha256": "b"}, {"fetch_id": 1, "sha256": None}]
    assert sb.standby_digest(rows) == hashlib.md5(b"1:-,2:b").hexdigest()
    assert sb.standby_digest([]) == hashlib.md5(b"").hexdigest()


def test_pending_days():
    manifest = {"days": {
        "2026-11-27": {"release_tag": "raw-2026-11"},
        "2026-11-28": {"release_tag": "raw-2026-11"},
        "2026-11-29": {"release_tag": "raw-2026-11", "standby": {"status": "ok"}},
        "2026-11-30": {"release_tag": "raw-2026-11"},
        "2026-12-01": {},
    }}  # fmt: skip
    assert sb.pending(manifest, date(2026, 12, 2)) == [date(2026, 11, 28), date(2026, 11, 30)]
    # Today is never complete.
    assert sb.pending(manifest, date(2026, 11, 30)) == [date(2026, 11, 28)]


class FakeStandby:
    def __init__(self, rows: list[dict[str, Any]], digest: str | None = None) -> None:
        self.rows, self.digest = rows, digest

    def fetch_log(self, day: date) -> list[dict[str, Any]]:
        return self.rows

    def standby_digest(self, day: date) -> dict[str, Any]:
        return {"fetch_rows": len(self.rows), "raw_rows": len(self.rows),
                "digest": self.digest or sb.standby_digest(self.rows)}  # fmt: skip

    def raw_by_ids(self, ids: list[int]) -> dict[int, bytes]:
        return dict.fromkeys(ids, b"abc")


def test_build_block_writes_the_files_and_the_block(tmp_path: Path, monkeypatch):
    log = tmp_path / "fetch-log-2026-11-29.csv"
    write_fetch_log(main_rows({2}), log)
    monkeypatch.setattr(sb.release, "fetch", lambda tag, repo, name, dest, sha: log)
    log_file = {"name": "fetch-log-2026-11-29.csv", "bytes": 1, "sha256": "x"}
    entry = {"release_tag": "raw-2026-11", "files": [log_file]}
    block, files = sb.build_block(
        date(2026, 11, 29), entry, FakeStandby(standby_rows()), tmp_path / "out", tmp_path, "r"
    )  # type: ignore[arg-type]
    assert block["status"] == "ok"
    assert block["source"] == "standby"
    assert (block["fetch_rows"], block["used_rows"]) == (12, 2)
    assert block["minutes_used"] == {"vehiclePositions": 1, "tripUpdates": 1}
    assert block["files"] == ["standby-fetch-log-2026-11-29.csv", "standby-2026-11-29.parquet"]
    table = pq.read_table(tmp_path / "out" / "standby-2026-11-29.parquet").to_pylist()
    assert [r["fetch_id"] for r in table] == [5, 6]
    assert table[0]["body"] == b"abc"
    sb.record(entry, block, files)
    assert [f["name"] for f in entry["files"]] == [
        "fetch-log-2026-11-29.csv",
        "standby-fetch-log-2026-11-29.csv",
        "standby-2026-11-29.parquet",
    ]
    assert entry["standby"] is block


def test_a_partial_read_of_the_standby_is_refused(tmp_path: Path):
    with pytest.raises(RuntimeError, match="do not match"):
        sb.build_block(date(2026, 11, 29), {"files": []}, FakeStandby(standby_rows(), "other"),
                       tmp_path, tmp_path, "r")  # type: ignore[arg-type]  # fmt: skip


def test_an_empty_standby_day(tmp_path: Path):
    block, files = sb.build_block(date(2026, 11, 29), {"files": []}, FakeStandby([]),
                                  tmp_path, tmp_path, "r")  # type: ignore[arg-type]  # fmt: skip
    assert (block["status"], block["files"], files) == ("empty", [], [])
