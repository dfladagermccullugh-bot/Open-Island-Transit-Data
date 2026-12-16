"""Build the frozen, dated file behind a Service Atlas trip story.

    python scripts/atlas_story.py <data branch dir> --releases <dir> \
        --story 2026-12-14-1155179 --out site/atlas/stories

A story follows one trip of one service day. The replay and trip views keep
14 and 7 days, so a story would lose its data as the archive rolls forward.
This script copies what the story needs out of the published files, once,
into ``site/atlas/stories/<id>.json``, which the site then serves for good.

Nothing here is a new definition. Every row is a stop event of the published
``stop-events`` file, classified by ``pipeline/events/ontime.classify`` as the
on-time figures are, and every bus report comes through
``scripts/site_views.replay_day``, as the replay views do (the same glitch
filter). A stop is identified by its trip, stop sequence and stop id, never
by its place in a list or by a rounded delay.

The file holds:

- ``trip``: the story's trip, every stop with its sequence, id, name,
  scheduled time, estimated time (or none), result and report source;
- ``nearby``: the other trips of the same route between the same first and
  last stops that start within ``NEARBY_S`` of it, the same way;
- ``axis``: where each timetable stop lies along the story trip's own route
  shape (``stop_distance_m`` of the story trip). A stop of a nearby trip that
  the story trip does not serve lies on another branch of the route; it is
  placed by its share of the way between the two shared stops around it, on
  its own trip's shape, and marked ``branch``;
- ``shape``: the route shape of the story trip, from the route map of that
  day's schedule, chosen as the path that passes every timetable stop of the
  trip in order and whose length is nearest the trip's;
- ``replay``: the bus reports of these trips, and of every bus of the day
  while the story runs, in the form of a replay view
  (``scripts/site_views.replay_day``), so the page reads them with the same
  code;
- ``chapters``: the story's text, with every figure computed here from the
  rows above. A sentence the data no longer supports stops the build.

Run it again on the same published files and the output is the same, byte
for byte (``tests/test_atlas_story.py``).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import sys
from datetime import date, datetime, time
from itertools import accumulate, pairwise
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from site_views import release_files, replay_day, stop_names

from pipeline.config import PACIFIC
from pipeline.events.ontime import EARLY_S, LATE_S, classify, position

STORY_VERSION = "atlas-story/0.1.0"
# Trips that start within this many seconds of the story's trip are "nearby".
NEARBY_S = 95 * 60
# How long a report is held on the Replay page (site/replay-clock.js, HOLD_S).
HOLD_S = 300
# A stop counts as on a route shape when the shape passes this close to it.
ON_SHAPE_M = 60.0

# The stories, by id: the trip, and the text of each chapter. A chapter is
# tied to a stop of the trip by its stop id; ``{…}`` are filled from the data
# (``_chapter_values``) and ``**…**`` marks the words set in bold.
STORIES: dict[str, dict[str, Any]] = {
    "2026-12-14-1155179": {
        "service_date": "2026-12-14",
        "trip_id": "1155179",
        "title": "Eleven seconds to spare.",
        "question": "Where did the Clinton bus fall behind?",
        "places": ["Clinton", "Oak Harbor"],
        "shortcuts": [["Clinton", "178409"], ["Coupeville", "178316"], ["Oak Harbor", "178398"]],
        "short_names": {
            "178409": "Clinton Ferry",
            "197242": "Clinton Park & Ride",
            "197245": "Langley Road",
            "178413": "Bayview",
            "178249": "Freeland",
            "178369": "Classic Road",
            "178316": "Coupeville P&R",
            "178197": "Arnold Road",
            "197231": "Erie Street",
            "178398": "Harbor Station",
            "178422": "Smugglers Cove Road",
        },
        "chapters": [
            (
                "178409",
                "A nearly punctual start",
                "The {start} leaves Clinton **{behind} behind** the timetable. "
                "It is inside the on-time window.",
            ),
            (
                "178249",
                "Through Freeland",
                "At Freeland the gap reaches **{minutes} minutes**. "
                "The next timed departure, at Classic Road, is closer to schedule.",
            ),
            (
                "178316",
                "Just inside the window",
                "At Coupeville the bus is **{inside}** inside the five-minute limit. "
                "What happens before the next timed stop?",
            ),
            (
                "178197",
                "The first late stop",
                "At Arnold Road the gap is **{gap}**. "
                "This is the first recorded late departure on this trip.",
            ),
            (
                "197231",
                "The largest gap",
                "At Erie Street the bus leaves **{gap}** behind schedule, "
                "its largest measured delay.",
            ),
            (
                "178398",
                "The last mile",
                "Bus {bus} reaches Harbor Station **{gap} late**. "
                "It has recovered {recovered} since Erie Street.",
            ),
        ],
    },
}


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _meters(a: list[float], b: list[float]) -> float:
    """Meters between two [lon, lat] points close together."""
    lat = math.radians((a[1] + b[1]) / 2)
    return math.hypot((b[0] - a[0]) * 111_320 * math.cos(lat), (b[1] - a[1]) * 110_540)


def along(path: list[list[float]], point: list[float]) -> tuple[float, float]:
    """(meters from the path to the point, meters along the path there)."""
    best, at, run = math.inf, 0.0, 0.0
    for a, b in pairwise(path):
        seg = _meters(a, b)
        lat = math.radians(a[1])
        bx, by = (b[0] - a[0]) * 111_320 * math.cos(lat), (b[1] - a[1]) * 110_540
        px, py = (point[0] - a[0]) * 111_320 * math.cos(lat), (point[1] - a[1]) * 110_540
        u = max(0.0, min(1.0, (px * bx + py * by) / ((bx * bx + by * by) or 1.0)))
        off = math.hypot(px - u * bx, py - u * by)
        if off < best:
            best, at = off, run + u * seg
        run += seg
    return best, at


def path_length(path: list[list[float]]) -> float:
    return sum(_meters(a, b) for a, b in pairwise(path))


def choose_shape(
    paths: list[list[list[float]]], stops: list[list[float]], trip_m: float
) -> tuple[int, float, float]:
    """(index, length, largest distance to a stop) of the path that passes
    every stop within ``ON_SHAPE_M`` in order and is nearest ``trip_m`` long."""
    fits = []
    for i, path in enumerate(paths):
        placed = [along(path, s) for s in stops]
        if max(off for off, _ in placed) > ON_SHAPE_M:
            continue
        if any(a[1] >= b[1] for a, b in pairwise(placed)):
            continue
        length = path_length(path)
        fits.append((abs(length - trip_m), i, length, max(off for off, _ in placed)))
    if not fits:
        raise SystemExit("no route shape passes every timetable stop of the trip in order")
    _, i, length, off = min(fits)
    return i, length, off


def _seconds(day: str, moment: datetime | None) -> int | None:
    if moment is None:
        return None
    origin = datetime.combine(date.fromisoformat(day), time(0), PACIFIC)
    return round((moment - origin).total_seconds())


def stop_row(day: str, e: dict[str, Any], names: dict[str, str]) -> dict[str, Any]:
    """One stop event as the story keeps it."""
    row: dict[str, Any] = {
        "stop_sequence": e["stop_sequence"],
        "stop_id": e["stop_id"],
        "name": names.get(e["stop_id"], f"Stop {e['stop_id']}"),
        "timepoint": bool(e["is_timepoint"]),
        "position": position(e),
        "shape_m": e["stop_distance_m"],
        "scheduled_arrival_s": _seconds(day, e["scheduled_arrival"]),
        "scheduled_departure_s": _seconds(day, e["scheduled_departure"]),
        "arrival_s": _seconds(day, e["arrival_time"]),
        "departure_s": _seconds(day, e["departure_time"]),
        "source": e["report_source"],
    }
    if e["is_timepoint"]:
        cat, dev, scheduled = classify(e)
        last = e["is_last_stop"]
        status = e["arrival_status"] if last else e["departure_status"]
        row["measure"] = "arrival" if last else "departure"
        row["scheduled_s"] = _seconds(day, scheduled)
        row["deviation_s"] = None if dev is None else round(dev)
        row["observed_s"] = None if dev is None else row["scheduled_s"] + round(dev)
        row["result"] = status if dev is None else cat
    return row


def _duration(seconds: int) -> str:
    """ "50 seconds", "7 min 45 sec"."""
    if seconds < 60:
        return f"{seconds} seconds"
    return f"{seconds // 60} min {seconds % 60} sec"


def _clock(seconds: int) -> str:
    """ "8:35" from seconds after midnight."""
    return f"{(seconds // 3600 + 11) % 12 + 1}:{seconds // 60 % 60:02d}"


def _chapter_values(stops: list[dict[str, Any]], stop_id: str, bus: str) -> dict[str, str]:
    """The figures a chapter's sentence may use, for the stop it is tied to.
    Each is checked where the sentence makes a claim about the whole trip."""
    timed = [s for s in stops if s.get("observed_s") is not None]
    here = next(s for s in timed if s["stop_id"] == stop_id)
    dev = here["deviation_s"]
    k = timed.index(here)
    values = {
        "start": _clock(timed[0]["scheduled_s"]),
        "bus": bus,
        "behind": _duration(dev),
        "minutes": f"{dev / 60:.1f}",
        "gap": _duration(dev),
        "inside": _duration(LATE_S - dev) if 0 <= dev <= LATE_S else "",
        "recovered": _duration(timed[k - 1]["deviation_s"] - dev)
        if k and timed[k - 1]["deviation_s"] > dev
        else "",
    }
    return values


def _segments(text: str) -> list[dict[str, str]]:
    """ "a **b** c" as [{"t": "a "}, {"b": "b"}, {"t": " c"}]: the page builds
    the sentence from text nodes, never from markup."""
    out = []
    for i, part in enumerate(text.split("**")):
        if part:
            out.append({"b" if i % 2 else "t": part})
    return out


def chapters(spec: dict[str, Any], stops: list[dict[str, Any]], bus: str) -> list[dict[str, Any]]:
    timed = [s for s in stops if s.get("observed_s") is not None]
    out = []
    for stop_id, title, template in spec["chapters"]:
        here = next((s for s in timed if s["stop_id"] == stop_id), None)
        if here is None:
            raise SystemExit(f"chapter {title!r}: stop {stop_id} has no time in the published data")
        values = _chapter_values(stops, stop_id, bus)
        text = template.format(**values)
        used = [k for k in values if "{" + k + "}" in template]
        if any(values[k] == "" for k in used):
            raise SystemExit(f"chapter {title!r}: the data no longer supports its sentence")
        out.append(
            {
                "stop_id": stop_id,
                "stop_sequence": here["stop_sequence"],
                "at_s": here["observed_s"],
                "title": title,
                "text": _segments(text),
            }
        )
    # Claims about the whole trip, checked against it.
    late = [s for s in timed if s["result"] == "late"]
    by_title = {c["title"]: c for c in out}
    first_late = by_title.get("The first late stop")
    if first_late and (not late or late[0]["stop_id"] != first_late["stop_id"]):
        raise SystemExit("the first late stop is not the one the story names")
    largest = by_title.get("The largest gap")
    if largest and max(timed, key=lambda s: s["deviation_s"])["stop_id"] != largest["stop_id"]:
        raise SystemExit("the largest gap is not at the stop the story names")
    inside = by_title.get("Just inside the window")
    if (
        inside
        and next(s for s in timed if s["stop_id"] == inside["stop_id"])["result"] != "on_time"
    ):
        raise SystemExit("the stop the story calls inside the window is not on time")
    return out


def story_replay(
    day_view: dict[str, Any], trip_ids: list[str], window: tuple[int, int] | None = None
) -> dict[str, Any]:
    """The part of a replay view (``replay_day``) that a story needs: every
    report made under one of ``trip_ids``, one report on either side of each
    such run, and, with ``window`` (seconds after midnight, both ends
    included), every report of every bus inside it. Each kept report keeps
    its own trip, so the page's clock still sees where a trip changes. Same
    form as the view, so the page reads both alike. ``trip_ids`` come first
    in the list of trips, in the order given."""
    index = {t["trip_id"]: i for i, t in enumerate(day_view["trips"])}
    story = {index[t] for t in trip_ids if t in index}
    # Place in the day's list of trips -> place in the story's list.
    order = {index[t]: k for k, t in enumerate(t for t in trip_ids if t in index)}
    buses = []
    for b in day_view["buses"]:
        ts, lat, lon = (list(accumulate(b[k])) for k in ("t", "lat", "lon"))
        trip_at = [-1] * len(ts)
        for j, (start, k) in enumerate(b["trips"]):
            end = b["trips"][j + 1][0] if j + 1 < len(b["trips"]) else len(ts)
            trip_at[start:end] = [k] * (end - start)
        keep_set = {
            j
            for i, k in enumerate(trip_at)
            if k in story
            for j in (i - 1, i, i + 1)
            if 0 <= j < len(ts)
        }
        if window is not None:
            keep_set |= {i for i, t in enumerate(ts) if window[0] <= t <= window[1]}
        keep = sorted(keep_set)
        if not keep:
            continue
        runs: list[list[int]] = []
        for n, i in enumerate(keep):
            k = order.setdefault(trip_at[i], len(order)) if trip_at[i] >= 0 else -1
            if not runs or runs[-1][1] != k:
                runs.append([n, k])
        delta = lambda xs: [b - a for a, b in zip([0, *xs[:-1]], xs, strict=True)]  # noqa: E731
        buses.append(
            {
                "bus": b["bus"],
                "t": delta([ts[i] for i in keep]),
                "lat": delta([lat[i] for i in keep]),
                "lon": delta([lon[i] for i in keep]),
                "trips": runs,
            }
        )
    trips = [day_view["trips"][v] for v, _ in sorted(order.items(), key=lambda kv: kv[1])]
    return {
        "service_date": day_view["service_date"],
        "scale": day_view["scale"],
        "trips": trips,
        "buses": buses,
    }


def build(data: Path, releases: Path | None, story_id: str) -> dict[str, Any]:
    spec = STORIES[story_id]
    day, trip_id = spec["service_date"], spec["trip_id"]
    manifest = json.loads((data / "manifest" / "events.json").read_text())["days"][day]
    events_file = release_files(data, releases, "stop-events", 1, {day})[day]
    vehicles_file = release_files(data, releases, "vehicles", 1, {day})[day]

    import io

    import pyarrow.parquet as pq

    events = pq.read_table(io.BytesIO(events_file)).to_pylist()
    for e in events:  # the files hold the flag as text
        e["is_timepoint"] = str(e["is_timepoint"]).lower() == "true"
    names = stop_names(data)
    by_trip: dict[str, list[dict[str, Any]]] = {}
    for e in events:
        by_trip.setdefault(e["trip_id"], []).append(e)
    for rows in by_trip.values():
        rows.sort(key=lambda e: e["stop_sequence"])
    mine = by_trip[trip_id]
    route_id = mine[0]["route_id"]
    ends = (mine[0]["stop_id"], mine[-1]["stop_id"])

    def first_departure(t: str) -> int:
        """A trip's scheduled start, seconds after midnight (every trip has one)."""
        s = _seconds(day, by_trip[t][0]["scheduled_departure"])
        if s is None:
            raise SystemExit(f"trip {t} has no scheduled time at its first stop")
        return s

    start = first_departure(trip_id)
    nearby_ids = sorted(
        (
            t
            for t, rows in by_trip.items()
            if t != trip_id
            and rows[0]["route_id"] == route_id
            and (rows[0]["stop_id"], rows[-1]["stop_id"]) == ends
            and abs(first_departure(t) - start) <= NEARBY_S
        ),
        key=first_departure,
    )

    trip_stops = [stop_row(day, e, names) for e in mine]
    timepoints = [s for s in trip_stops if s["timepoint"]]
    # The shared axis: a stop the story trip serves lies at the story trip's
    # own distance, found by its stop id.
    axis = {s["stop_id"]: {"axis_m": s["shape_m"], "branch": False} for s in timepoints}
    nearby = []
    for t in nearby_ids:
        rows = [stop_row(day, e, names) for e in by_trip[t] if e["is_timepoint"]]
        shared = [
            i
            for i, s in enumerate(rows)
            if s["stop_id"] in axis and not axis[s["stop_id"]]["branch"]
        ]
        for i, s in enumerate(rows):
            if s["stop_id"] in axis:
                continue
            before = max((j for j in shared if j < i), default=None)
            after = min((j for j in shared if j > i), default=None)
            if before is None or after is None:
                raise SystemExit(f"trip {t}: stop {s['stop_id']} has no shared stop on both sides")
            a, b = rows[before], rows[after]
            share = (s["shape_m"] - a["shape_m"]) / (b["shape_m"] - a["shape_m"])
            lo, hi = axis[a["stop_id"]]["axis_m"], axis[b["stop_id"]]["axis_m"]
            axis[s["stop_id"]] = {
                "axis_m": round(lo + share * (hi - lo), 1),
                "branch": True,
                "between": [a["stop_id"], b["stop_id"]],
                "share": round(share, 4),
            }
        vehicle = by_trip[t][0]["vehicle_key"]
        nearby.append(
            {
                "trip_id": t,
                "vehicle_key": vehicle,
                "same_stops": [s["stop_id"] for s in rows] == [s["stop_id"] for s in timepoints],
                "stops": rows,
            }
        )

    key = manifest["timepoints"]
    map_bytes = (data / "maps" / f"{key}.json").read_bytes()
    route_map = json.loads(map_bytes)
    route = next(r for r in route_map["routes"] if r["route_id"] == route_id)
    where = {s["stop_id"]: [s["lon"], s["lat"]] for s in route_map["timepoint_stops"]}
    i, length, off = choose_shape(
        route["paths"], [where[s["stop_id"]] for s in timepoints], mine[-1]["stop_distance_m"]
    )
    shape = route["paths"][i]
    for s in axis:
        if s in where:
            d, _ = along(shape, where[s])
            axis[s]["lon"], axis[s]["lat"] = where[s]
            axis[s]["off_shape_m"] = round(d, 1)
            if not axis[s]["branch"] and d > ON_SHAPE_M:
                raise SystemExit(f"stop {s} of the story trip is {d:.0f} m from its route shape")

    view = replay_day(day, vehicles_file, events_file)
    # Every bus of the day while the story runs, with the 300 seconds a held
    # report can last on either side, so the story shows the buses around its
    # own as the fleet replay would.
    timed = [r["observed_s"] for r in timepoints if r["observed_s"] is not None]
    replay = story_replay(
        view, [trip_id, *nearby_ids], window=(timed[0] - HOLD_S, timed[-1] + HOLD_S)
    )
    labels: dict[int, str] = {}
    for b in view["buses"]:
        for _, k in b["trips"]:
            if k >= 0:
                labels.setdefault(view["trips"][k]["trip_id"], b["bus"])
    bus = labels.get(trip_id, mine[0]["vehicle_key"])
    for n in nearby:
        n["bus"] = labels.get(n["trip_id"])

    with (data / "files.csv").open(newline="", encoding="utf-8") as fh:
        files = [
            {
                "table": r["table"],
                "name": r["name"],
                "sha256": r["sha256"],
                "release_tag": r["release_tag"],
            }
            for r in csv.DictReader(fh)
            if r["service_date"] == day and r["table"] in ("stop-events", "vehicles")
        ]
    first, last = timepoints[0], timepoints[-1]
    return {
        "story_version": STORY_VERSION,
        "id": story_id,
        "service_date": day,
        "timezone": "America/Los_Angeles",
        "title": spec["title"],
        "question": spec["question"],
        "places": spec["places"],
        "route": {
            "route_id": route_id,
            "short_name": route.get("short_name"),
            "long_name": route.get("long_name"),
        },
        "direction": {"from": first["name"], "to": last["name"]},
        "bus": bus,
        "vehicle_key": mine[0]["vehicle_key"],
        "window": {"early_s": int(EARLY_S), "late_s": int(LATE_S)},
        "sources": {
            "events_version": manifest["events_version"],
            "ontime_version": manifest["ontime_version"],
            "passio_version": manifest["passio_version"],
            "timepoints": key,
            "map_version": route_map.get("map_version"),
            "map_sha256": _sha(map_bytes),
            "files": sorted(files, key=lambda f: f["table"]),
        },
        "shape": {
            "route_path": i,
            "length_m": round(length, 1),
            "trip_length_m": mine[-1]["stop_distance_m"],
            "largest_stop_distance_m": round(off, 1),
            "lonlat": shape,
        },
        "axis": axis,
        "short_names": spec["short_names"],
        "shortcuts": [{"label": label, "stop_id": sid} for label, sid in spec["shortcuts"]],
        "trip": {"trip_id": trip_id, "stops": trip_stops},
        "nearby": nearby,
        "chapters": chapters(spec, timepoints, bus),
        "replay": replay,
    }


def dumps(story: dict[str, Any]) -> str:
    return json.dumps(story, separators=(",", ":"), ensure_ascii=False, sort_keys=True) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="Build a Service Atlas trip story from the published files."
    )
    ap.add_argument("data", type=Path, help="a checkout of the data branch")
    ap.add_argument("--releases", type=Path, help="local Release files, <tag>/<name>")
    ap.add_argument("--story", default="2026-12-14-1155179", choices=sorted(STORIES))
    ap.add_argument("--out", type=Path, default=Path("site/atlas/stories"))
    ap.add_argument(
        "--check", action="store_true", help="compare with the file already there; write nothing"
    )
    args = ap.parse_args(argv)
    text = dumps(build(args.data, args.releases, args.story))
    path = args.out / f"{args.story}.json"
    if args.check:
        same = path.exists() and path.read_text(encoding="utf-8") == text
        print(f"{path}: {'identical' if same else 'DIFFERENT from a fresh build'}")
        return 0 if same else 1
    args.out.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    index = {
        "stories": [
            {
                "id": i,
                "service_date": s["service_date"],
                "trip_id": s["trip_id"],
                "title": s["title"],
            }
            for i, s in sorted(STORIES.items())
        ]
    }
    (args.out / "index.json").write_text(
        json.dumps(index, separators=(",", ":")) + "\n", encoding="utf-8"
    )
    print(f"{path}: {len(text):,} bytes, {len(build_summary(text))} timetable stops")
    return 0


def build_summary(text: str) -> list[dict[str, Any]]:
    return [s for s in json.loads(text)["trip"]["stops"] if s["timepoint"]]


if __name__ == "__main__":
    sys.exit(main())
