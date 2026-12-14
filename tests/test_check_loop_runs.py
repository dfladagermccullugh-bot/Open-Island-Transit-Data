"""scripts/check_loop_runs.py counts loop trips whose run tracking lost."""

from datetime import UTC, datetime, timedelta

import pyarrow as pa
import pyarrow.parquet as pq

from scripts.check_loop_runs import check

T0 = datetime(2026, 12, 9, 17, 15, tzinfo=UTC)


def stop(trip, seq, stop_id, dep="observed", arr="observed", arrival=None, timepoint=True):
    return {"trip_id": trip, "stop_sequence": seq, "stop_id": stop_id,
            "is_timepoint": timepoint, "departure_status": dep, "arrival_status": arr,
            "scheduled_arrival": T0 + timedelta(minutes=30), "arrival_time": arrival}  # fmt: skip


def write(folder, events, tracks):
    pq.write_table(pa.Table.from_pylist(events), folder / "stop-events-2026-12-09-abcd1234.parquet")
    pq.write_table(pa.Table.from_pylist(tracks), folder / "trip-tracks-2026-12-09-abcd1234.parquet")


def track(trip, reports, used, route="6743"):
    return {"trip_id": trip, "route_id": route, "vehicle_key": "17467",
            "position_reports": reports, "reports_used": used}  # fmt: skip


def test_a_loop_trip_that_lost_its_run_is_counted_with_its_false_arrival(tmp_path):
    events = [
        # A loop (A ... A) that lost its run, its last arrival at its start.
        stop("L1", 1, "A", arr="not_applicable"),
        stop("L1", 2, "B", dep="gap", arr="gap"),
        stop("L1", 3, "A", dep="not_applicable", arrival=T0),
        # A loop tracked well.
        stop("L2", 1, "A", arr="not_applicable"),
        stop("L2", 2, "B"),
        stop("L2", 3, "A", dep="not_applicable", arrival=T0 + timedelta(minutes=31)),
        # Not a loop, with few reports used: not counted.
        stop("N1", 1, "A", arr="not_applicable"),
        stop("N1", 2, "C", dep="not_applicable", arr="gap"),
    ]
    write(tmp_path, events, [track("L1", 101, 9), track("L2", 100, 95), track("N1", 100, 5)])
    out = check(tmp_path)
    assert out["loop_trips"] == 2
    assert [t["trip_id"] for t in out["trips"]] == ["L1"]
    assert out["timepoint_departures_on_lost_trips"] == {"gap": 1, "observed": 1}
    assert out["last_arrivals_more_than_10_min_early"] == 1
    assert out["trips"][0]["last_arrival_early_min"] == 30.0


def test_nothing_lost_is_nothing_counted(tmp_path):
    events = [stop("L2", 1, "A", arr="not_applicable"), stop("L2", 2, "B"),
              stop("L2", 3, "A", dep="not_applicable", arrival=T0)]  # fmt: skip
    write(tmp_path, events, [track("L2", 39, 1)])  # under MIN_REPORTS
    assert check(tmp_path)["lost_trips"] == 0
