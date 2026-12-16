"""scripts/atlas_story.py: the frozen trip story of the Replay page's 3D view.

The story file is built from published Release files and committed. These
tests hold the builder's rules and the facts of the committed file. With the
published inputs at hand (``OITD_STORY_DATA`` and ``OITD_STORY_RELEASES``, a
copy of the ``data`` branch and of the Release files), the last test builds
the file again and compares it byte for byte."""

import importlib.util
import json
import os
from pathlib import Path

import pytest

from pipeline.events.ontime import EARLY_S, LATE_S

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("atlas_story", ROOT / "scripts" / "atlas_story.py")
atlas_story = importlib.util.module_from_spec(spec)
spec.loader.exec_module(atlas_story)

STORY_ID = "2026-12-14-1155179"
STORY_FILE = ROOT / "site" / "atlas" / "stories" / f"{STORY_ID}.json"


@pytest.fixture(scope="module")
def story():
    return json.loads(STORY_FILE.read_text(encoding="utf-8"))


def stop(story, stop_id, trip=None):
    stops = (
        story["trip"]["stops"]
        if trip is None
        else next(n for n in story["nearby"] if n["trip_id"] == trip)["stops"]
    )
    return next(s for s in stops if s["stop_id"] == stop_id)


# --- the builder's rules -------------------------------------------------------------


def test_along_places_a_point_on_a_path():
    # A path 1 km north, then about 1 km east; a point 20 m off its second leg.
    path = [[-122.5, 48.0], [-122.5, 48.009046], [-122.4866, 48.009046]]
    off, at = atlas_story.along(path, [-122.4933, 48.009227])
    assert 15 < off < 25
    assert 1450 < at < 1550
    assert atlas_story.along(path, path[0]) == (0.0, 0.0)
    assert atlas_story.path_length(path) == pytest.approx(2000, rel=0.01)


def test_choose_shape_wants_every_stop_on_the_path_and_in_order():
    north = [[-122.5, 48.0], [-122.5, 48.02]]
    south = list(reversed(north))
    aside = [[-122.48, 48.0], [-122.48, 48.02]]
    stops = [[-122.5, 48.002], [-122.5, 48.01], [-122.5, 48.018]]
    # The reversed path passes the stops in the wrong order; the third is 1.5 km away.
    index, length, off = atlas_story.choose_shape([south, aside, north], stops, 2200)
    assert index == 2
    assert length == pytest.approx(2211, abs=5)
    assert off < 1
    with pytest.raises(SystemExit, match="no route shape"):
        atlas_story.choose_shape([south, aside], stops, 2200)


def test_durations_and_segments():
    assert atlas_story._duration(50) == "50 seconds"
    assert atlas_story._duration(465) == "7 min 45 sec"
    assert atlas_story._duration(11) == "11 seconds"
    assert atlas_story._clock(30900) == "8:35"
    assert atlas_story._segments("a **b** c") == [{"t": "a "}, {"b": "b"}, {"t": " c"}]


def _stops(deviations, results=None):
    out = []
    for i, d in enumerate(deviations):
        result = (results or {}).get(i) or (
            "late" if d > LATE_S else "early" if d < EARLY_S else "on_time"
        )
        out.append(
            {
                "stop_id": str(i),
                "stop_sequence": i + 1,
                "scheduled_s": 30000 + i * 600,
                "observed_s": 30000 + i * 600 + d,
                "deviation_s": d,
                "result": result,
            }
        )
    return out


def test_a_chapter_whose_claim_is_no_longer_true_stops_the_build():
    chapter = lambda stop_id, title, text: {"chapters": [(stop_id, title, text)]}  # noqa: E731
    ok = _stops([50, 289, 465, 549, 527])
    made = atlas_story.chapters(
        chapter("1", "Just inside the window", "It is **{inside}** inside."), ok, "127"
    )
    assert made[0]["at_s"] == ok[1]["observed_s"]
    assert made[0]["text"] == [{"t": "It is "}, {"b": "11 seconds"}, {"t": " inside."}]
    # The stop is late in the data: "inside the window" has nothing to say.
    with pytest.raises(SystemExit, match="no longer supports"):
        atlas_story.chapters(
            chapter("2", "Just inside the window", "It is **{inside}** inside."), ok, "127"
        )
    # The first late stop and the largest gap must be the stops the story names.
    assert (
        atlas_story.chapters(chapter("2", "The first late stop", "{gap}"), ok, "127")[0]["stop_id"]
        == "2"
    )
    with pytest.raises(SystemExit, match="first late stop"):
        atlas_story.chapters(chapter("3", "The first late stop", "{gap}"), ok, "127")
    assert (
        atlas_story.chapters(chapter("3", "The largest gap", "{gap}"), ok, "127")[0]["stop_id"]
        == "3"
    )
    with pytest.raises(SystemExit, match="largest gap"):
        atlas_story.chapters(chapter("2", "The largest gap", "{gap}"), ok, "127")
    # "It has recovered" needs a smaller gap than at the stop before.
    assert atlas_story.chapters(chapter("4", "The last mile", "{recovered}"), ok, "127")[0][
        "text"
    ] == [{"t": "22 seconds"}]
    with pytest.raises(SystemExit, match="no longer supports"):
        atlas_story.chapters(chapter("3", "The last mile", "{recovered}"), ok, "127")
    # A chapter cannot sit on a stop that has no time.
    untimed = [dict(s) for s in ok]
    untimed[1].update(observed_s=None, deviation_s=None, result="gap")
    with pytest.raises(SystemExit, match="has no time"):
        atlas_story.chapters(chapter("1", "Through Freeland", "{gap}"), untimed, "127")


DAY = {
    "service_date": "2026-12-14",
    "scale": 100000,
    "trips": [
        {"trip_id": "a", "route_id": "1", "timed": [[100, 1, 0]]},
        {"trip_id": "b", "route_id": "1", "timed": []},
        {"trip_id": "c", "route_id": "2", "timed": []},
    ],
    "buses": [
        {
            "bus": "10",
            "t": [100, 20, 20, 20],
            "lat": [4800000, 1, 1, 1],
            "lon": [-12200000, 2, 2, 2],
            "trips": [[0, 0], [2, 2]],
        },
        {
            "bus": "11",
            "t": [500, 20],
            "lat": [4800000, 1],
            "lon": [-12200000, 2],
            "trips": [[0, 1]],
        },
        {
            "bus": "12",
            "t": [900, 20],
            "lat": [4800000, 1],
            "lon": [-12200000, 2],
            "trips": [[0, 2]],
        },
    ],
}


def test_story_replay_keeps_the_story_trips_and_one_report_on_each_side():
    out = atlas_story.story_replay(DAY, ["a"])
    assert [b["bus"] for b in out["buses"]] == ["10"]
    bus = out["buses"][0]
    # The two reports made under trip a and one report after them, which the
    # clock needs to know where the trip ended; still delta-coded. The report
    # after keeps its own trip (c), so the bus does not move toward it.
    assert bus["t"] == [100, 20, 20]
    assert bus["lat"] == [4800000, 1, 1]
    assert [t["trip_id"] for t in out["trips"]] == ["a", "c"]
    assert bus["trips"] == [[0, 0], [2, 1]]
    assert out["scale"] == 100000


def test_story_replay_adds_every_bus_inside_the_window():
    out = atlas_story.story_replay(DAY, ["a"], window=(500, 900))
    # Bus 11 reports twice inside the window; bus 12 once, at its edge.
    assert [b["bus"] for b in out["buses"]] == ["10", "11", "12"]
    assert [t["trip_id"] for t in out["trips"]] == ["a", "c", "b"]
    by_bus = {b["bus"]: b for b in out["buses"]}
    assert by_bus["11"]["t"] == [500, 20]
    assert by_bus["11"]["trips"] == [[0, 2]]
    assert by_bus["12"]["t"] == [900]
    assert by_bus["12"]["trips"] == [[0, 1]]
    # The story's own trips come first, in the order asked for.
    assert atlas_story.story_replay(DAY, ["b", "a"], window=(0, 2000))["trips"][0]["trip_id"] == "b"


# --- the committed story ---------------------------------------------------------------


def test_the_story_says_what_was_published(story):
    assert story["id"] == STORY_ID
    assert story["story_version"] == atlas_story.STORY_VERSION
    assert story["service_date"] == "2026-12-14"
    assert story["trip"]["trip_id"] == "1155179"
    assert story["bus"] == "127"
    assert story["window"] == {"early_s": EARLY_S, "late_s": LATE_S}
    # Section 08 of the handoff: Coupeville 9:18:00 scheduled, 9:22:49 estimated, 289 s, on time.
    coupeville = stop(story, "178316")
    assert (coupeville["stop_sequence"], coupeville["scheduled_s"], coupeville["observed_s"]) == (
        44,
        33480,
        33769,
    )
    assert (coupeville["deviation_s"], coupeville["result"], coupeville["measure"]) == (
        289,
        "on_time",
        "departure",
    )
    arnold = stop(story, "178197")
    assert (arnold["observed_s"], arnold["deviation_s"], arnold["result"]) == (34785, 465, "late")
    harbor = stop(story, "178398")
    assert (harbor["observed_s"], harbor["deviation_s"], harbor["result"], harbor["measure"]) == (
        35627,
        527,
        "late",
        "arrival",
    )


def test_every_result_follows_the_published_window(story):
    for trip in [story["trip"], *story["nearby"]]:
        for s in trip["stops"]:
            if not s.get("timepoint", True) or s["observed_s"] is None:
                continue
            dev = s["observed_s"] - s["scheduled_s"]
            assert s["deviation_s"] == dev
            if s["result"] not in ("on_time", "early", "late"):
                continue
            # The last stop is timed by arrival, and an early arrival is on time.
            want = (
                "late"
                if dev > LATE_S
                else "early"
                if dev < EARLY_S and s["measure"] != "arrival"
                else "on_time"
            )
            assert s["result"] == want, (trip["trip_id"], s["stop_id"])


def test_the_missing_clinton_departure_stays_a_scheduled_point(story):
    # Trip 1155124, the 8:05: no time at Clinton Ferry Terminal, first timed at the next stop.
    clinton = stop(story, "178409", trip="1155124")
    assert (
        clinton["stop_sequence"],
        clinton["scheduled_s"],
        clinton["observed_s"],
        clinton["result"],
    ) == (1, 29100, None, "gap")
    nxt = stop(story, "197242", trip="1155124")
    assert (nxt["scheduled_s"], nxt["observed_s"]) == (29160, 29209)


def test_nearby_trips_keep_their_own_stops(story):
    assert len(story["nearby"]) == 6
    timed = {
        n["trip_id"]: tuple(s["stop_id"] for s in n["stops"] if s["observed_s"] is not None)
        for n in story["nearby"]
    }
    assert len(set(timed.values())) == 3
    # Every stop of every trip has a place on the shared axis, by its stop id.
    for n in story["nearby"]:
        for s in n["stops"]:
            assert s["stop_id"] in story["axis"], (n["trip_id"], s["stop_id"])
    branch = story["axis"]["178422"]
    assert branch["branch"] is True
    assert story["axis"]["178249"]["axis_m"] < branch["axis_m"] < story["axis"]["178316"]["axis_m"]
    assert "branch" not in story["axis"]["178316"] or story["axis"]["178316"]["branch"] is False


def test_the_story_names_its_sources(story):
    src = story["sources"]
    assert src["events_version"].startswith("events/")
    assert src["ontime_version"].startswith("ontime/")
    assert len(src["map_sha256"]) == 64
    assert {f["name"].split("-2026")[0] for f in src["files"]} >= {"stop-events"}
    assert all(len(f["sha256"]) == 64 for f in src["files"])
    assert story["shape"]["route_path"] == 5
    assert story["shape"]["largest_stop_distance_m"] < atlas_story.ON_SHAPE_M
    index = json.loads((STORY_FILE.parent / "index.json").read_text(encoding="utf-8"))
    assert [s["id"] for s in index["stories"]] == sorted(atlas_story.STORIES)


def test_the_page_links_to_a_story_that_exists():
    page = (ROOT / "site" / "replay.qmd").read_text(encoding="utf-8")
    assert f'href="replay.html?story={STORY_ID}"' in page
    assert f'export const DEFAULT_STORY = "{STORY_ID}"' in (
        ROOT / "site" / "atlas" / "atlas.js"
    ).read_text(encoding="utf-8")


def test_a_fresh_build_from_the_published_files_is_identical():
    data, releases = os.environ.get("OITD_STORY_DATA"), os.environ.get("OITD_STORY_RELEASES")
    if not data or not releases:
        pytest.skip(
            "needs OITD_STORY_DATA and OITD_STORY_RELEASES: "
            "a copy of the data branch and of the Release files"
        )
    text = atlas_story.dumps(atlas_story.build(Path(data), Path(releases), STORY_ID))
    assert text == STORY_FILE.read_text(encoding="utf-8")
