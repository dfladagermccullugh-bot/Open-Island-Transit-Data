"""Island Transit's own rider alerts, archived a day at a time
(pipeline/archive/agency_alerts.py)."""

from __future__ import annotations

import gzip
import hashlib
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from pipeline.archive import agency_alerts as aa

DAY = date(2026, 12, 5)


def stored(fid: int, body: bytes | None, *, same_as: int | None = None, keep: bool = True,
           status: int | None = 200, error: str | None = None) -> dict[str, Any]:  # fmt: skip
    """One row as the REST interface sends it: ``body_gz`` as hex text."""
    row: dict[str, Any] = {
        "alert_fetch_id": fid, "source": "simplifytransit", "url": "u",
        "requested_at": f"2026-12-05T20:{fid % 60:02d}:00+00:00",
        "logged_at": f"2026-12-05T20:{fid % 60:02d}:00.1+00:00",
        "http_status": status, "error_class": error, "collector_version": "collect/0.4.0",
        "bytes": None, "sha256": None, "body_gz": None, "same_as": same_as,
    }  # fmt: skip
    if body is not None:
        row["bytes"] = len(body)
        row["sha256"] = hashlib.sha256(body).hexdigest()
        if keep:
            row["body_gz"] = "\\x" + gzip.compress(body).hex()
    return row


class FakeCollector:
    def __init__(self, rows: list[dict[str, Any]], earlier: list[dict[str, Any]] = (),  # type: ignore[assignment]
                 digest: str | None = None) -> None:  # fmt: skip
        self.rows, self.earlier, self.digest = rows, list(earlier), digest
        self.asked: list[int] = []

    def agency_alerts(self, day: date) -> list[dict[str, Any]]:
        return self.rows

    def agency_alert_digest(self, day: date) -> dict[str, Any]:
        return {"fetch_rows": len(self.rows),
                "bodies": sum(r["body_gz"] is not None for r in self.rows),
                "digest": self.digest or aa.alerts_digest(self.rows)}  # fmt: skip

    def agency_alerts_by_ids(self, ids: list[int]) -> list[dict[str, Any]]:
        self.asked += ids
        return [r for r in self.earlier if r["alert_fetch_id"] in ids]


def build(tmp_path: Path, collector: FakeCollector, day: date = DAY):
    return aa.build_block(day, collector, tmp_path)  # type: ignore[arg-type]


def test_every_good_row_carries_its_bytes(tmp_path: Path):
    rows = [stored(10, b"A"), stored(11, b"A", same_as=10, keep=False), stored(12, b"B")]
    block, files = build(tmp_path, FakeCollector(rows))
    assert block["status"] == "ok"
    assert (block["fetch_rows"], block["bodies"], block["carried"]) == (3, 2, 0)
    assert block["files"] == ["raw-agency-alerts-2026-12-05.parquet"]
    assert [f["name"] for f in files] == block["files"]
    out = aa.read_file(tmp_path / block["files"][0])
    assert [(r["alert_fetch_id"], r["body"], r["body_kept"], r["same_as"]) for r in out] == [
        (10, b"A", True, None), (11, b"A", False, 10), (12, b"B", True, None),
    ]  # fmt: skip


def test_a_body_from_an_earlier_day_is_carried_into_the_day_file(tmp_path: Path):
    """The day file needs no other day: the bytes a row points to are read by id."""
    earlier = [stored(3, b"old")]
    rows = [stored(20, b"old", same_as=3, keep=False), stored(21, b"old", same_as=3, keep=False)]
    collector = FakeCollector(rows, earlier)
    block, _ = build(tmp_path, collector)
    assert (block["bodies"], block["carried"]) == (0, 1)
    assert collector.asked == [3]
    out = aa.read_file(tmp_path / block["files"][0])
    assert [r["body"] for r in out] == [b"old", b"old"]
    assert [r["body_kept"] for r in out] == [False, False]


def test_a_failed_fetch_is_kept_without_a_body(tmp_path: Path):
    rows = [stored(1, b"A"), stored(2, None, status=None, error="timeout")]
    block, _ = build(tmp_path, FakeCollector(rows))
    assert block["good_rows"] == 1
    out = aa.read_file(tmp_path / block["files"][0])
    assert out[1]["body"] is None and out[1]["error_class"] == "timeout"


def test_a_day_that_differs_from_the_database_is_refused(tmp_path: Path):
    rows = [stored(1, b"A"), stored(2, b"B")]
    with pytest.raises(RuntimeError, match="do not match"):
        build(tmp_path, FakeCollector(rows, digest="0" * 32))
    assert not list(tmp_path.iterdir())


def test_a_body_that_does_not_match_its_hash_is_refused(tmp_path: Path):
    bad = stored(1, b"A")
    bad["body_gz"] = "\\x" + gzip.compress(b"not A").hex()
    with pytest.raises(ValueError, match="does not match"):
        build(tmp_path, FakeCollector([bad]))


def test_a_missing_target_body_is_refused(tmp_path: Path):
    rows = [stored(5, b"A", same_as=2, keep=False)]
    with pytest.raises(RuntimeError, match="not stored"):
        build(tmp_path, FakeCollector(rows, earlier=[]))


def test_an_empty_day(tmp_path: Path):
    block, files = build(tmp_path, FakeCollector([]))
    assert block["status"] == "empty"
    assert (block["fetch_rows"], block["files"], files) == (0, [], [])
    assert block["digest"] == hashlib.md5(b"").hexdigest()


def test_the_first_day_says_it_is_partial(tmp_path: Path):
    block, _ = build(tmp_path, FakeCollector([stored(1, b"A")]), day=aa.FIRST_DAY)
    assert block["partial"] == "collection began 2026-12-03T23:20:00Z"
    later, _ = build(tmp_path, FakeCollector([stored(1, b"A")]))
    assert "partial" not in later


def test_digest_matches_the_database_rule():
    rows = [{"alert_fetch_id": 2, "sha256": "b"}, {"alert_fetch_id": 1, "sha256": None}]
    assert aa.alerts_digest(rows) == hashlib.md5(b"1:-,2:b").hexdigest()


def test_pending_days():
    manifest = {"days": {
        "2026-12-02": {"release_tag": "raw-2026-12"},
        "2026-12-03": {"release_tag": "raw-2026-12"},
        "2026-12-04": {"release_tag": "raw-2026-12", "agency_alerts": {"status": "ok"}},
        "2026-12-05": {"release_tag": "raw-2026-12", "agency_alerts": {"status": "empty"}},
        "2026-12-06": {"release_tag": "raw-2026-12"},
        "2026-12-07": {},
    }}  # fmt: skip
    assert aa.pending(manifest, date(2026, 12, 8)) == [date(2026, 12, 3), date(2026, 12, 6)]
    assert aa.pending(manifest, date(2026, 12, 6)) == [date(2026, 12, 3)]


def test_record_adds_the_file_once(tmp_path: Path):
    block, files = build(tmp_path, FakeCollector([stored(1, b"A")]))
    entry: dict[str, Any] = {
        "files": [{"name": "raw-2026-12-05.parquet", "bytes": 1, "sha256": "x"}]
    }
    aa.record(entry, block, files)
    aa.record(entry, block, files)
    assert [f["name"] for f in entry["files"]] == [
        "raw-2026-12-05.parquet", "raw-agency-alerts-2026-12-05.parquet",
    ]  # fmt: skip
    assert entry["agency_alerts"]["status"] == "ok"
