from pathlib import Path

from pipeline.gtfs.zipread import read_zip

FIXTURES = Path(__file__).parent / "fixtures"


def test_complete_zip_is_valid():
    z = read_zip((FIXTURES / "gtfs_complete.zip").read_bytes())
    assert z.has_directory
    assert z.problems == []
    assert z.missing_required == []
    assert z.is_valid_gtfs
    assert z.files["routes.txt"].startswith(b"route_id,")


def test_zip_without_directory_is_recovered_and_flagged():
    """Reproduces the Passio zip of 2026-11-18: entries intact, no calendar,
    no central directory."""
    z = read_zip((FIXTURES / "gtfs_no_directory.zip").read_bytes())
    assert not z.has_directory
    assert not z.is_valid_gtfs
    assert sorted(z.files) == [
        "agency.txt",
        "routes.txt",
        "stop_times.txt",
        "stops.txt",
        "trips.txt",
    ]
    assert z.missing_required == ["calendar.txt or calendar_dates.txt"]
    assert any("central directory" in p for p in z.problems)
    # Recovered content is byte-identical to the complete zip's.
    full = read_zip((FIXTURES / "gtfs_complete.zip").read_bytes())
    for name, body in z.files.items():
        assert body == full.files[name]


def test_entry_cut_off_mid_stream_is_reported_not_returned():
    data = (FIXTURES / "gtfs_no_directory.zip").read_bytes()
    z = read_zip(data[:-20])
    assert "stop_times.txt" not in z.files
    assert any("cut off" in p or "corrupt" in p for p in z.problems)
    assert "agency.txt" in z.files


def test_non_zip_bytes():
    z = read_zip(b"<html>502 Bad Gateway</html>")
    assert z.files == {}
    assert not z.is_valid_gtfs
    assert z.problems


# DUE-41: limits on what a zip may expand to. The limits are lowered here so
# the tests stay small; the code reads them when it runs.


def _bomb(entries: dict[str, bytes], drop_directory: bool = False) -> bytes:
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, body in entries.items():
            z.writestr(name, body)
    data = buf.getvalue()
    if drop_directory:  # keep only the local entries, as in the Passio zip of 2026-11-18
        data = data[: data.find(b"PK\x01\x02")]
    return data


def test_entry_over_the_size_limit_is_not_read(monkeypatch):
    import pipeline.gtfs.zipread as zr

    monkeypatch.setattr(zr, "MAX_ENTRY_BYTES", 1000)
    for drop in (False, True):
        z = zr.read_zip(_bomb({"agency.txt": b"a\n", "stop_times.txt": b"0" * 5000}, drop))
        assert "stop_times.txt" not in z.files
        assert z.files["agency.txt"] == b"a\n"
        assert any("stop_times.txt: larger than 1000 bytes" in p for p in z.problems), z.problems
        assert not z.is_valid_gtfs


def test_total_and_ratio_and_count_limits(monkeypatch):
    import pipeline.gtfs.zipread as zr

    monkeypatch.setattr(zr, "MAX_TOTAL_BYTES", 1500)
    z = zr.read_zip(_bomb({"a.txt": b"x" * 1000, "b.txt": b"y" * 1000}))
    assert list(z.files) == ["a.txt"]
    assert any("b.txt: the zip passes 1500 bytes" in p for p in z.problems)

    monkeypatch.setattr(zr, "MAX_TOTAL_BYTES", 10**9)
    monkeypatch.setattr(zr, "RATIO_FLOOR_BYTES", 100)
    for drop in (False, True):
        z = zr.read_zip(_bomb({"shapes.txt": b"0" * 100_000}, drop))
        assert z.files == {}
        assert any("expands more than 200 to 1" in p for p in z.problems), z.problems

    monkeypatch.setattr(zr, "MAX_ENTRIES", 3)
    for drop in (False, True):
        z = zr.read_zip(_bomb({f"f{i}.txt": b"r\n" for i in range(5)}, drop))
        assert sorted(z.files) == ["f0.txt", "f1.txt", "f2.txt"]
        assert any("only the first 3 read" in p for p in z.problems)


def test_a_directory_that_understates_an_entry_is_caught(monkeypatch):
    """The sizes in the central directory are only a claim: a zip that says
    an entry is small must still stop at the limit while it is unpacked."""
    import io
    import zipfile

    import pipeline.gtfs.zipread as zr

    monkeypatch.setattr(zr, "MAX_ENTRY_BYTES", 1000)
    data = bytearray(_bomb({"stop_times.txt": b"0" * 50_000}))
    cd = data.find(b"PK\x01\x02")
    data[cd + 24 : cd + 28] = (10).to_bytes(4, "little")  # uncompressed size in the directory
    with zipfile.ZipFile(io.BytesIO(bytes(data))) as z:
        assert z.infolist()[0].file_size == 10
    z = zr.read_zip(bytes(data))
    assert "stop_times.txt" not in z.files
    assert z.problems


def test_every_archived_schedule_reads_as_before():
    """The limits change nothing for a real schedule: the fixtures, and every
    archived zip a replay folder holds when OITD_ZIP_DIR names one."""
    import os

    paths = sorted(FIXTURES.glob("*.zip"))
    if os.environ.get("OITD_ZIP_DIR"):
        paths += sorted(Path(os.environ["OITD_ZIP_DIR"]).rglob("*.zip"))
    for path in paths:
        z = read_zip(path.read_bytes())
        assert not any("not read" in p or "only the first" in p for p in z.problems), path
