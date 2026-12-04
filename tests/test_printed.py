"""Printed timetable times compared with the Passio schedule."""

import io
import zipfile
from datetime import date

from pipeline.gtfs import printed
from pipeline.gtfs.zipread import read_zip

STOPS = ("Harbor Station", "Midway Mall", "Ferry Terminal")


def make_zip(trips: dict[str, tuple[str, list[str]]]) -> bytes:
    """trips: trip id -> (service id, departure times "HH:MM" at the three stops,
    "" where the trip does not stop)."""
    calendar = (
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
        "WK,1,1,1,1,1,0,0,20260101,20271231\n"
        "SA,0,0,0,0,0,1,0,20260101,20271231\n"
        "SU,0,0,0,0,0,0,1,20260101,20271231\n"
    )
    stop_times = "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
    for tid, (_, times) in trips.items():
        for i, t in enumerate(times):
            if t:
                stop_times += f"{tid},{t}:00,{t}:00,S{i},{i + 1}\n"
    files = {
        "routes.txt": "route_id,route_short_name\nR1,1\n",
        "calendar.txt": calendar,
        "trips.txt": "route_id,service_id,trip_id,direction_id\n"
        + "".join(f"R1,{svc},{tid},0\n" for tid, (svc, _) in trips.items()),
        "stops.txt": "stop_id,stop_name\n" + "".join(f"S{i},{n}\n" for i, n in enumerate(STOPS)),
        "stop_times.txt": stop_times,
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return buf.getvalue()


MATCHED = [
    {
        "route_short_name": "1",
        "day_type": "weekday",
        "direction": "eastbound",
        "order": str(i + 1),
        "printed_stop": n,
        "passio_route_id": "R1",
        "passio_direction_id": "0",
        "passio_stop_id": f"S{i}",
    }
    for i, n in enumerate(STOPS)
]


def times(day_type: str, rows: list[list[str]]) -> list[dict]:
    return [
        {
            "route_short_name": "1",
            "day_type": day_type,
            "direction": "eastbound",
            "trip": str(trip),
            "column": str(col),
            "printed_stop": STOPS[col - 1],
            "time": t,
            "note": "",
            "source_pdf": "guide.pdf",
        }
        for trip, row in enumerate(rows, 1)
        for col, t in enumerate(row, 1)
        if t
    ]


def test_each_printed_time_is_compared_with_its_own_trip():
    z = read_zip(
        make_zip(
            {
                "A": ("WK", ["06:00", "06:10", "06:20"]),
                "B": ("WK", ["07:00", "07:10", "07:21"]),
                "C": ("WK", ["08:00", "08:10", "08:20"]),
            }
        )
    )
    # The second row's last time is a minute early in print; the third row's
    # middle time has the wrong hour, a misprint that must not lose the row.
    printed_rows = [
        ["06:00", "06:10", "06:20"],
        ["07:00", "07:10", "07:20"],
        ["08:00", "09:10", "08:20"],
    ]
    res = printed.compare(z, times("weekday", printed_rows), MATCHED, date(2026, 11, 19))
    assert res["compared_on"] == {"weekday": "2026-11-19"}
    assert (res["compared"], res["exact"], res["within_1_min"]) == (9, 7, 8)
    assert res["exact_share"] == round(7 / 9, 4)
    assert res["printed_rows_tied_to_a_trip"] == 3
    assert [(w["passio_trip_id"], w["printed_stop"], w["diff_min"]) for w in res["worst"]] == [
        ("C", "Midway Mall", -60),
        ("B", "Ferry Terminal", 1),
    ]


def test_a_weekend_timetable_is_compared_with_saturday_and_sunday():
    z = read_zip(
        make_zip(
            {"SA1": ("SA", ["09:00", "09:10", "09:20"]), "SU1": ("SU", ["09:00", "09:10", "09:25"])}
        )
    )
    res = printed.compare(
        z, times("weekend", [["09:00", "09:10", "09:20"]]), MATCHED, date(2026, 11, 19)
    )
    assert res["compared_on"] == {"saturday": "2026-11-21", "sunday": "2026-11-22"}
    assert (res["printed_times"], res["comparisons"], res["exact"]) == (3, 6, 5)
    assert [(r["route"], r["compared_on"], r["exact"]) for r in res["by_route"]] == [
        ("1", "saturday", 3),
        ("1", "sunday", 2),
    ]


def test_rows_and_stops_without_a_trip_are_counted_not_guessed():
    z = read_zip(make_zip({"A": ("WK", ["06:00", "", "06:20"])}))
    rows = [["06:00", "06:10", "06:20"], ["11:00", "11:10", "11:20"]]
    res = printed.compare(z, times("weekday", rows), MATCHED, date(2026, 11, 19))
    assert res["not_compared"] == {"no matching trip": 3, "stop not on the trip": 1}
    assert (res["compared"], res["exact"]) == (2, 2)


def test_kinds_of_day():
    assert printed.kinds_of("weekday AM") == ["weekday"]
    assert printed.kinds_of("weekend") == ["saturday", "sunday"]
    assert printed.kinds_of("sunday") == ["sunday"]
    assert printed.kinds_of("saturday") == ["saturday"]
    assert printed.first_day("saturday", date(2026, 12, 27)) == date(2027, 1, 2)
    assert printed.first_day("weekday", date(2026, 12, 27)) == date(2026, 12, 28)
    assert printed.first_day("weekday", date(2026, 11, 19)) == date(2026, 11, 19)


def test_the_committed_times_files_are_well_formed():
    for effective in (date(2026, 9, 27), date(2026, 12, 27)):
        rows = printed.load_times(printed.times_path(effective))
        assert rows, effective
        seen = set()
        for r in rows:
            h, m = (int(x) for x in r["time"].split(":"))
            assert 3 <= h <= 21 and 0 <= m < 60, r
            key = (r["route_short_name"], r["day_type"], r["direction"], r["trip"], r["column"])
            assert key not in seen, r
            seen.add(key)


def test_a_weekend_label_with_more_words_covers_only_weekends():
    """printed/0.2.0 (outside review of December 2): "weekend AM" was read
    as covering weekdays too; only "daily" and "every day" do. No such
    label is in the reference files yet."""
    assert printed.kinds_of("weekend AM") == ["saturday", "sunday"]
    assert printed.kinds_of("Weekend") == ["saturday", "sunday"]
    assert printed.kinds_of("daily") == ["saturday", "sunday", "weekday"]
    assert printed.kinds_of("weekday AM and PM") == ["weekday"]
