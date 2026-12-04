"""Island Transit's own rider alerts, parsed (pipeline/agency_alerts.py)."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq
from google.transit import gtfs_realtime_pb2 as rt

from pipeline import agency_alerts as pa_
from pipeline.tables.build import SPECS

FIXTURE = Path(__file__).parent / "fixtures" / "simplifytransit_agencyAlerts_20261204T0055.pb"
DAY = date(2026, 12, 5)
T = datetime(2026, 12, 5, 20, 0, tzinfo=UTC)
ROUTES = {"32474": ["9404"], "32479": ["7922"], "76271": ["9430", "9431", "9432"]}


def alert_feed(*alerts: tuple[str, str, list[str]], ts: int = 1796500000) -> bytes:
    """A Service Alerts message: (entity id, header, Trillium route ids)."""
    msg = rt.FeedMessage()
    msg.header.gtfs_realtime_version = "2.0"
    msg.header.timestamp = ts
    for entity_id, header, routes in alerts:
        e = msg.entity.add()
        e.id = entity_id
        a = e.alert
        p = a.active_period.add()
        p.start, p.end = 1796500000, 1796600000
        a.cause = rt.Alert.HOLIDAY
        a.effect = rt.Alert.DETOUR
        a.header_text.translation.add(text=header, language="en")
        for r in routes:
            a.informed_entity.add(route_id=r)
    return msg.SerializeToString()


def fetch(fid: int, body: bytes | None, status: int | None = 200) -> dict[str, Any]:
    return {"alert_fetch_id": fid, "requested_at": T.replace(minute=fid), "http_status": status,
            "error_class": None if status == 200 else "http", "body": body}  # fmt: skip


def test_unchanged_alert_is_one_row_with_passio_routes():
    body = alert_feed(("a", "Detour", ["32474", "32479"]))
    table, counts = pa_.build([fetch(1, body), fetch(2, body), fetch(3, body)], ROUTES)
    rows = table.to_pylist()
    assert len(rows) == 1
    assert rows[0]["times_seen"] == 3
    assert rows[0]["route_ids"] == ["32474", "32479"]  # as sent
    assert rows[0]["passio_route_ids"] == ["7922", "9404"]
    assert counts == {"attempted": 3, "parsed": 3, "failed": 0, "decode_errors": 0}


def test_a_new_header_time_alone_does_not_split_a_run():
    """The feed's own timestamp changes on every fetch; the alert does not."""
    rows = [fetch(1, alert_feed(("a", "Detour", []), ts=1)),
            fetch(2, alert_feed(("a", "Detour", []), ts=2))]  # fmt: skip
    table, _ = pa_.build(rows, ROUTES)
    assert table.num_rows == 1


def test_an_edited_alert_and_a_failed_fetch_start_new_runs():
    one = alert_feed(("a", "Detour", ["32474"]))
    edited = alert_feed(("a", "Detour, updated", ["32474"]))
    rows = [fetch(1, one), fetch(2, None, status=503), fetch(3, one), fetch(4, edited)]
    table, counts = pa_.build(rows, ROUTES)
    assert [(r["first_fetch_id"], r["header"]) for r in table.to_pylist()] == [
        (1, "Detour"), (3, "Detour"), (4, "Detour, updated"),
    ]  # fmt: skip
    assert counts["failed"] == 1


def test_one_trillium_route_can_be_several_passio_routes():
    table, _ = pa_.build([fetch(1, alert_feed(("a", "NAS", ["76271"])))], ROUTES)
    assert table.to_pylist()[0]["passio_route_ids"] == ["9430", "9431", "9432"]


def test_columns_are_passios_alerts_columns_plus_passio_route_ids():
    alerts = next(s for s in SPECS if s.name == "alerts")
    run_columns = alerts.schema.names[len(alerts.fields) :]
    own = [n for n, _ in alerts.fields]
    assert pa_.SPEC.schema.names == [*own, "passio_route_ids", *run_columns]


def test_real_sample_from_island_transit():
    table, _ = pa_.build([fetch(1, FIXTURE.read_bytes())], ROUTES)
    rows = table.to_pylist()
    assert len(rows) == 3
    assert {r["effect"] for r in rows} == {"DETOUR"}
    assert all(r["passio_route_ids"] for r in rows)


def test_summary_and_files(tmp_path: Path):
    body = alert_feed(("a", "Detour", ["32474"]), ("b", "Old", ["32479"]))
    table, counts = pa_.build([fetch(1, body), fetch(2, body)], ROUTES)
    out = pa_.summary(DAY, table, counts, {"9404": "1", "7922": "60"})
    assert out["agency_alerts_version"] == pa_.AGENCY_ALERTS_VERSION
    assert (out["alerts_seen"], out["alerts_active"]) == (2, 2)
    a = out["alerts"][0]
    assert (a["entity_id"], a["routes"], a["times_seen"], a["runs"]) == ("a", ["1"], 2, 1)
    assert a["first_seen"] == "2026-12-05T20:01:00Z" and a["last_seen"] == "2026-12-05T20:02:00Z"
    json.dumps(out)  # plain JSON
    entry = pa_.write(DAY, table, counts, tmp_path)
    assert [f["name"] for f in entry["files"]] == ["agency-alerts-2026-12-05.parquet"]
    meta = pq.read_schema(tmp_path / "agency-alerts-2026-12-05.parquet").metadata
    assert meta[b"agency_alerts_version"] == pa_.AGENCY_ALERTS_VERSION.encode()


def test_active_on_the_pacific_day():
    day = date(2026, 12, 5)  # 08:00 UTC December 5 to 08:00 UTC December 6
    at = lambda h: datetime(2026, 12, 5, h, tzinfo=UTC)  # noqa: E731
    assert pa_.active_on([], day)
    assert pa_.active_on([{"start": at(9), "end": at(10)}], day)
    assert not pa_.active_on([{"start": at(1), "end": at(7)}], day)
    assert pa_.active_on([{"start": None, "end": at(9)}], day)


def test_route_map_from_the_crosswalk(tmp_path: Path):
    (tmp_path / "routes.csv").write_text(
        "passio_route_id,passio_route_short_name,trillium_route_id\n"
        "9404,1,32474\n9431,,76271\n9430,,76271\n7920,2,\n"
    )
    assert pa_.route_map(tmp_path) == {"32474": ["9404"], "76271": ["9430", "9431"]}
    assert pa_.short_names(tmp_path) == {"9404": "1", "7920": "2"}
    assert pa_.route_map(None) == {}


def test_pending_and_crosswalk_choice():
    raw = {"days": {
        "2026-12-02": {"release_tag": "raw-2026-12", "files": []},
        "2026-12-03": {"release_tag": "raw-2026-12", "agency_alerts": {"status": "ok"},
                       "files": [{"name": "raw-agency-alerts-2026-12-03.parquet", "bytes": 1,
                                  "sha256": "s3"}]},
        "2026-12-04": {"release_tag": "raw-2026-12", "agency_alerts": {"status": "empty"},
                       "files": []},
    }}  # fmt: skip
    static = {"days": {"2026-12-01": {"crosswalk": "cw1"}, "2026-12-02": {}}}
    assert pa_.crosswalk_of(static, "2026-12-03") == "cw1"
    done = {"days": {}}
    assert pa_.pending(raw, done, static) == [date(2026, 12, 3)]
    done["days"]["2026-12-03"] = {"agency_alerts_version": pa_.AGENCY_ALERTS_VERSION,
                                  "raw_sha256": "s3", "crosswalk": "cw1"}  # fmt: skip
    assert pa_.pending(raw, done, static) == []
    static["days"]["2026-12-03"] = {"crosswalk": "cw2"}  # a new pin rebuilds the day
    assert pa_.pending(raw, done, static) == [date(2026, 12, 3)]
