"""Properties for more of the fixed bugs (docs/property-tests.md, part 2):
retraced shapes (3), GPS glitches (33), holidays (20), the watchdog's empty
feed (25), the comparisons' window (42), stale trip ids before collection
began (43), and promotion by writers other than the nightly job (47)."""

from __future__ import annotations

import importlib.util
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import yaml
from hypothesis import assume, example, given
from hypothesis import strategies as st

from pipeline import compare, glitch
from pipeline.events import ontime
from pipeline.events.geometry import RETRACE_TOL_M, drop_retraced
from pipeline.gtfs import holidays

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("watchdog", ROOT / "scripts" / "watchdog.py")
watchdog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watchdog)

# Points about 100 meters (about 330 feet) apart or more, along a wandering
# line near Coupeville: no two non-neighbors closer than the retrace tolerance.
steps = st.lists(st.tuples(st.integers(-3, 3), st.integers(1, 3)), min_size=2, max_size=30)


def _path(moves):
    lat, lon, lats, lons = 48.2, -122.68, [], []
    for dlat, dlon in moves:
        lat += dlat * 0.001
        lon += dlon * 0.0013  # always eastward, so the line never returns
        lats.append(lat)
        lons.append(lon)
    return lats, lons


# --- bug 3: shapes drawn forth, back and forth again --------------------------


@given(steps)
def test_a_shape_that_never_retraces_is_left_as_it_is(moves):
    lats, lons = _path(moves)
    a, b, removed = drop_retraced(lats, lons)
    assert (a, b, removed) == (lats, lons, 0.0)


@given(steps, st.integers(1, 3))
def test_a_shape_drawn_over_and_over_collapses_to_one_pass(moves, times):
    lats, lons = _path(moves)
    # Every segment drawn forth, back and forth again, `times` over.
    rl, rn = [lats[0]], [lons[0]]
    for i in range(1, len(lats)):
        for _ in range(times):
            rl += [lats[i], lats[i - 1]]
            rn += [lons[i], lons[i - 1]]
        rl.append(lats[i])
        rn.append(lons[i])
    a, b, removed = drop_retraced(rl, rn)
    assert (a, b) == (lats, lons)
    assert removed > 0


@given(steps)
def test_dropping_retraces_twice_changes_nothing_more(moves):
    lats, lons = _path(moves)
    rl = lats[:2] + lats[:2] + lats[2:]
    rn = lons[:2] + lons[:2] + lons[2:]
    a, b, _ = drop_retraced(rl, rn)
    assert drop_retraced(a, b)[:2] == (a, b)
    assert RETRACE_TOL_M > 0


# --- bug 33: GPS glitches --------------------------------------------------------

T0 = datetime(2026, 11, 20, 20, 0, tzinfo=UTC)


def _reports(key, points):
    return [{"vehicle_key": key, "vehicle_ts": T0 + timedelta(seconds=20 * i), "lat": la, "lon": lo}
            for i, (la, lo) in enumerate(points)]  # fmt: skip


smooth = st.lists(st.tuples(st.integers(-2, 2), st.integers(-2, 2)), min_size=5, max_size=40).map(
    # At most about 220 meters (about 720 feet) per 20 seconds: under 40 km/h.
    lambda ds: [
        (
            48.2 + 0.001 * sum(d[0] for d in ds[: i + 1]),
            -122.68 + 0.001 * sum(d[1] for d in ds[: i + 1]),
        )
        for i in range(len(ds))
    ]
)


@given(smooth)
def test_a_bus_moving_at_road_speed_loses_no_report(points):
    assert glitch.flag(_reports("bus", points)).removed == set()


@given(smooth, st.data())
def test_one_far_jump_is_removed_and_nothing_else(points, data):
    k = data.draw(st.integers(1, len(points) - 2))
    spiked = list(points)
    spiked[k] = (points[k][0] + 0.5, points[k][1])  # 55 km (34 miles) north
    removed = glitch.flag(_reports("bus", spiked)).removed
    assert removed == {("bus", T0 + timedelta(seconds=20 * k))}


@given(smooth, smooth)
def test_one_bus_never_decides_what_is_removed_from_another(a, b):
    alone = glitch.flag(_reports("a", a)).removed
    both = glitch.flag(_reports("a", a) + _reports("b", b)).removed
    assert {r for r in both if r[0] == "a"} == alone


# --- bug 20: days without service --------------------------------------------------


@given(st.dates(min_value=date(2026, 11, 1), max_value=date(2027, 12, 31)))
def test_a_day_is_expected_to_have_service_unless_it_is_listed(day):
    assert holidays.service_expected(day) == (holidays.no_service(day) is None)


def test_thanksgiving_2026_is_listed():
    assert not holidays.service_expected(date(2026, 11, 26))


# --- bug 25: the watchdog and an empty feed ------------------------------------------

NOON = datetime(2026, 11, 20, 20, 0, tzinfo=UTC)  # Friday, 12:00 Pacific


def _fetch(i, ok, entities):
    at = NOON - timedelta(seconds=20 * i)
    newest = (at - timedelta(seconds=5)).isoformat() if ok and entities else None
    return {"requested_at": at.isoformat(), "http_status": 200 if ok else None,
            "error_class": None if ok else "timeout", "entity_count": entities if ok else None,
            "newest_entity_ts": newest}  # fmt: skip


@given(st.lists(st.tuples(st.booleans(), st.integers(0, 3)), max_size=40))
def test_the_feed_is_called_empty_only_after_a_run_of_empty_answers(seq):
    fetches = [_fetch(i, ok, n) for i, (ok, n) in enumerate(seq)]
    answered = [n for ok, n in seq if ok][: watchdog.EMPTY_RUN]
    problems = watchdog.position_problems(fetches, NOON)
    empty = len(answered) == watchdog.EMPTY_RUN and not any(answered)
    assert any("empty" in p for p in problems) == empty


# --- bug 42: the comparisons count with the same window --------------------------------

devs = st.lists(st.integers(-1200, 2400), max_size=200)


@given(devs)
@example([-60, 300])  # both ends of the window are on time
@example([-61, 301])
def test_the_comparisons_window_of_1_and_5_minutes_is_the_on_time_rule(ds):
    assume(ds)
    on = sum(ontime.classify(_event(d))[0] == "on_time" for d in ds)
    assert compare.share_within(ds, 1, 5) == round(on / len(ds), 4)


@given(devs, st.floats(0, 10), st.floats(0, 10), st.floats(0, 5), st.floats(0, 5))
def test_a_wider_window_never_counts_fewer_departures(ds, early, late, more_e, more_l):
    assume(ds)
    assert compare.share_within(ds, early + more_e, late + more_l) >= compare.share_within(
        ds, early, late
    )


def _event(dev):
    base = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)
    return {"is_last_stop": False, "departure_time": base + timedelta(seconds=dev),
            "scheduled_departure": base, "arrival_time": None,
            "scheduled_arrival": None}  # fmt: skip


# --- bug 47: only a writer level with `data` promotes ------------------------------------


def test_every_writer_but_the_nightly_job_promotes_only_when_staging_is_level():
    for name in ("compare.yml", "validators.yml", "reproduce.yml"):
        flow = yaml.safe_load((ROOT / ".github" / "workflows" / name).read_text())
        steps = [s for job in flow["jobs"].values() for s in job.get("steps", [])]
        promote = [s for s in steps if "light_gate_promote.sh" in str(s.get("run", ""))]
        assert promote, name
        for s in promote:
            assert "env.STAGING_BASE == env.DATA_BASE" in str(s.get("if")), (name, s.get("if"))
        assert not any("promote_data.sh" in str(s.get("run", "")) for s in steps), name
