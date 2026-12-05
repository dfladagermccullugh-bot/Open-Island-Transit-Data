"""Recount a day's on-time counts, its untimed reasons by hour and the bus of
each trip straight from its published stop-event file, in SQL (DuckDB), not
through ``pipeline/events/ontime.py``. Session 4 of the plan of December 4,
2026, safeguard 2. Publishes nothing.

    pip install duckdb   # a checking tool only, not a dependency of the pipeline
    python scripts/recount_day.py <data-branch dir> <releases dir> 2026-11-24 2026-11-28 ...

The rules, from ``docs/methods.md`` section 4: a timepoint event counts when
its scheduled time (the arrival at a trip's last stop, the departure
elsewhere) is at or after the start of collection, its trip is not one the
feed canceled (the day file lists them), and its status is not
``on_request``. It is timed when its measured time exists; on time from 60
seconds early to 300 seconds late, inclusive, and at a last stop any
arrival up to 300 seconds late. The hour is the Pacific hour of the
scheduled time. A trip's bus is the ``vehicle_key`` of most of its timed
departures; a tie goes to the smaller key; none named gives an empty key.

Exit 0 when every count, every hour's reasons and every trip's bus equal the
day file, 1 otherwise.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.config import COLLECTION_START

SQL = """
with ev as (
    select
        trip_id,
        coalesce(vehicle_key, '') as bus,
        case when is_last_stop then scheduled_arrival else scheduled_departure end as sched,
        case when is_last_stop then arrival_time else departure_time end as measured,
        coalesce(case when is_last_stop then arrival_status else departure_status end,
                 'unknown') as status,
        is_last_stop as last
    from read_parquet($file)
    where is_timepoint
),
counted as (
    select *, epoch(measured) - epoch(sched) as dev,
           hour(timezone('America/Los_Angeles', sched)) as hr
    from ev
    where sched is not null and sched >= $start
      and not list_contains($canceled, trip_id)
      and status <> 'on_request'
)
select * from counted
"""


def recount(stop_events: Path, day: dict) -> dict:
    import duckdb

    con = duckdb.connect()
    con.execute("create temp table c as " + SQL, {
        "file": str(stop_events),
        "start": COLLECTION_START,
        "canceled": (day.get("canceled") or {}).get("trip_ids") or [],
    })  # fmt: skip
    one = con.execute("""
        select count(*),
               count(measured),
               count(*) filter (where measured is not null and dev <= 300
                                and (dev >= -60 or last))
        from c""").fetchone()  # fmt: skip
    assert one is not None
    hours = con.execute("""
        select hr, status, count(*) from c where measured is null
        group by hr, status order by hr, status""").fetchall()  # fmt: skip
    buses = con.execute("""
        with votes as (
            select trip_id, bus, count(*) as n from c
            where measured is not null and trip_id is not null group by trip_id, bus
        ),
        named as (
            select trip_id, bus, n,
                   row_number() over (partition by trip_id order by n desc, bus) as k
            from votes where bus <> ''
        )
        select t.trip_id, coalesce(named.bus, '')
        from (select distinct trip_id from votes) t
        left join named on named.trip_id = t.trip_id and named.k = 1
        order by t.trip_id""").fetchall()  # fmt: skip
    by_hour: dict[str, dict[str, int]] = {}
    for hr, status, n in hours:
        by_hour.setdefault(str(hr), {})[status] = n
    return {
        "scheduled": one[0],
        "observed": one[1],
        "on_time": one[2],
        "by_hour": by_hour,
        "trip_vehicle": dict(buses),
    }


def compare(day: dict, again: dict) -> list[str]:
    out = []
    for k in ("scheduled", "observed", "on_time"):
        if day[k] != again[k]:
            out.append(f"{k}: day file {day[k]}, SQL {again[k]}")
    published = {
        h: {r: n for r, n in rs.items() if n} for h, rs in day["untimed"]["by_hour"].items()
    }
    if published != again["by_hour"]:
        out.append(f"untimed by hour: day file {published}, SQL {again['by_hour']}")
    if day["trip_vehicle"] != again["trip_vehicle"]:
        diff = {t for t in set(day["trip_vehicle"]) | set(again["trip_vehicle"])
                if day["trip_vehicle"].get(t) != again["trip_vehicle"].get(t)}  # fmt: skip
        out.append(f"trip_vehicle differs for {len(diff)} trips, e.g. {sorted(diff)[:5]}")
    return out


def main(argv: list[str]) -> int:
    data, releases, dates = Path(argv[0]), Path(argv[1]), argv[2:]
    problems = 0
    for d in dates:
        day = json.loads((data / "ontime" / "days" / f"{d}.json").read_text(encoding="utf-8"))
        files = sorted(releases.glob(f"parsed-*/stop-events-{d}*.parquet"))
        if len(files) != 1:
            print(f"{d}: expected one stop-event file, found {files}")
            problems += 1
            continue
        again = recount(files[0], day)
        found = compare(day, again)
        problems += len(found)
        hours = sum(sum(v.values()) for v in again["by_hour"].values())
        print(f"{d}: {again['scheduled']} scheduled, {again['observed']} timed, "
              f"{again['on_time']} on time, {hours} untimed over {len(again['by_hour'])} hours, "
              f"{len(again['trip_vehicle'])} trips with a bus: "
              + ("identical" if not found else "; ".join(found)))  # fmt: skip
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
