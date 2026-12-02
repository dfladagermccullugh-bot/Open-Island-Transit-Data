"""Properties of the on-time rule (pipeline/events/ontime.py) and of the zip
reader that recovers a schedule file without its central directory
(pipeline/gtfs/zipread.py). Bug numbers refer to docs/property-tests.md."""

from __future__ import annotations

import io
import zipfile
from datetime import datetime, timedelta

from hypothesis import given
from hypothesis import strategies as st

from pipeline.events import ontime
from pipeline.gtfs.zipread import read_zip
from pipeline.quality import gaps

BASE = datetime(2026, 11, 20, 12, 0, 0)
seconds = st.integers(-4 * 3600, 4 * 3600)


def event(dev_s, *, last=False, measured=True, scheduled=True):
    when = BASE + timedelta(seconds=dev_s)
    return {
        "is_last_stop": last,
        "is_first_stop": False,
        "arrival_time": when if measured else None,
        "departure_time": when if measured else None,
        "scheduled_arrival": BASE if scheduled else None,
        "scheduled_departure": BASE if scheduled else None,
    }


# --- the window: 1 minute early to 5 minutes late, both ends included -----------


@given(seconds, st.booleans())
def test_a_departure_is_late_early_or_on_time_by_its_deviation_alone(dev, last):
    cat, d, _ = ontime.classify(event(dev, last=last))
    assert d == dev
    if dev > 300:
        assert cat == "late"
    elif dev < -60 and not last:
        assert cat == "early"
    else:
        assert cat == "on_time"


def test_the_window_includes_both_ends():
    assert ontime.classify(event(300))[0] == "on_time"
    assert ontime.classify(event(-60))[0] == "on_time"
    assert ontime.classify(event(301))[0] == "late"
    assert ontime.classify(event(-61))[0] == "early"


@given(seconds)
def test_an_arrival_at_the_last_stop_is_never_early(dev):
    # Arriving early at the end of a trip makes no rider miss the bus; the
    # comparisons recount those arrivals apart (invariant I13).
    assert ontime.classify(event(dev, last=True))[0] != "early"


@given(seconds, st.booleans(), st.booleans(), st.booleans())
def test_a_missing_time_is_never_counted_as_on_time_early_or_late(dev, last, m, s):
    cat, d, _ = ontime.classify(event(dev, last=last, measured=m, scheduled=s))
    assert (cat == "not_observed") == (not (m and s))
    assert (d is None) == (cat == "not_observed")


@given(st.lists(st.tuples(seconds, st.booleans(), st.booleans()), max_size=200))
def test_on_time_early_and_late_add_up_to_the_departures_timed(rows):
    cats = [ontime.classify(event(d, last=last, measured=m))[0] for d, last, m in rows]
    timed = sum(m for _, _, m in rows)
    assert cats.count("on_time") + cats.count("early") + cats.count("late") == timed
    assert cats.count("not_observed") == len(rows) - timed


# --- hour bands: every hour in exactly one, the same in both files ---------------


def test_every_hour_falls_in_exactly_one_band():
    for hour in range(24):
        hits = [name for name, lo, hi in ontime.HOUR_BANDS if lo <= hour < hi]
        assert hits == [ontime.hour_band(hour)]


def test_the_on_time_and_gaps_hour_bands_have_the_same_edges():
    # Two copies of one definition (ontime.HOUR_BANDS, gaps.HOUR_BANDS) must
    # agree, or the weighting cells and the gaps model would cut the day
    # differently (docs/invariants.md).
    edges = lambda bands: [(b[-2], b[-1]) for b in bands]  # noqa: E731
    assert edges(ontime.HOUR_BANDS) == edges(gaps.HOUR_BANDS)


@given(st.text(min_size=1, max_size=8).filter(lambda t: "|" not in t), st.integers(0, 23),
       st.sampled_from(ontime.POSITIONS))  # fmt: skip
def test_a_cell_names_its_route_band_and_position(route, hour, pos):
    assert ontime.cell_of(route, hour, pos).split("|") == [route, ontime.hour_band(hour), pos]


# --- the zip reader: a file without its central directory gives the same files ---

names = st.lists(
    st.from_regex(r"[a-z_]{1,12}\.txt", fullmatch=True), min_size=1, max_size=8, unique=True
)
contents = st.binary(max_size=3000)


class _Unseekable(io.RawIOBase):
    """A stream zipfile cannot seek back in, so it writes a data descriptor
    after each entry, as a server streaming a zip does."""

    def __init__(self):
        self.buf = bytearray()

    def writable(self):
        return True

    def write(self, b):
        self.buf += b
        return len(b)


def _zip(files, method, stream):
    out = _Unseekable() if stream else io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=method) as z:
        for name, data in files.items():
            z.writestr(name, data)
    return bytes(out.buf) if stream else out.getvalue()


@given(names.flatmap(lambda ns: st.fixed_dictionaries(dict.fromkeys(ns, contents))),
       st.sampled_from([zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED]), st.booleans())  # fmt: skip
def test_a_zip_cut_off_before_its_central_directory_gives_the_same_files(files, method, stream):
    whole = _zip(files, method, stream)
    cut = whole[: whole.index(b"PK\x01\x02")]
    full, recovered = read_zip(whole), read_zip(cut)
    assert full.has_directory and full.files == files and full.problems == []
    assert not recovered.has_directory
    assert recovered.files == files
    assert recovered.problems[0].startswith("no usable central directory")
