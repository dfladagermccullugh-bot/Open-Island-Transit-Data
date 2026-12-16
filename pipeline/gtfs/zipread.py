"""Read a GTFS zip even when it arrives without its central directory.

On 2026-11-18 the Passio static GTFS for Island Transit was served five times
as a zip that stopped after the last file entry: no ``calendar.txt``, no
``calendar_dates.txt`` and no central directory. Standard zip tools refuse
such a file, but every entry that did arrive is intact and can be recovered by
walking the local file headers. This module does that and reports exactly
what was wrong, so the defect is recorded instead of hidden.

Both readers stop at fixed limits (DUE-41): a crafted or broken zip could
otherwise expand into more memory than the runner has. The limits sit far
above any real schedule: the largest entry archived through December 15,
2026 was 1.8 MB, the largest zip 3.9 MB unpacked in 24 entries, the highest
compression ratio 13 to 1. An entry over a limit is not returned, and the
reason goes into ``problems``, so the zip is never valid GTFS.
"""

from __future__ import annotations

import functools
import io
import struct
import zipfile
import zlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

LOCAL_HEADER = b"PK\x03\x04"
DATA_DESCRIPTOR = b"PK\x07\x08"

# GTFS requires these, plus at least one of calendar.txt / calendar_dates.txt.
REQUIRED_FILES = ("agency.txt", "stops.txt", "routes.txt", "trips.txt", "stop_times.txt")
CALENDAR_FILES = ("calendar.txt", "calendar_dates.txt")

MAX_ENTRIES = 1000  # entries read from one zip
MAX_ENTRY_BYTES = 256 * 2**20  # one entry, unpacked
MAX_TOTAL_BYTES = 512 * 2**20  # all entries, unpacked
MAX_RATIO = 200  # unpacked to packed, for entries over RATIO_FLOOR_BYTES
RATIO_FLOOR_BYTES = 10 * 2**20


@dataclass
class ZipContents:
    files: dict[str, bytes] = field(default_factory=dict)
    has_directory: bool = False
    problems: list[str] = field(default_factory=list)
    # Parsed text tables, filled by ``pipeline.gtfs.tables.rows``.
    tables: dict[str, list[dict[str, str]]] = field(default_factory=dict, repr=False, compare=False)
    # Anything else worked out from the files once and reused, by name (the
    # shapes and stop placements of ``pipeline.events.infer.StaticData``).
    derived: dict[str, Any] = field(default_factory=dict, repr=False, compare=False)

    @property
    def missing_required(self) -> list[str]:
        missing = [name for name in REQUIRED_FILES if name not in self.files]
        if not any(name in self.files for name in CALENDAR_FILES):
            missing.append("calendar.txt or calendar_dates.txt")
        return missing

    @property
    def is_valid_gtfs(self) -> bool:
        return self.has_directory and not self.problems and not self.missing_required


def _limit_problem(name: str, size: int, packed: int, total: int) -> str | None:
    """Why an entry of ``size`` unpacked bytes (``packed`` packed) may not be
    kept after ``total`` bytes already kept; None when it may."""
    if size > MAX_ENTRY_BYTES:
        return f"{name}: larger than {MAX_ENTRY_BYTES} bytes unpacked, not read"
    if total + size > MAX_TOTAL_BYTES:
        return f"{name}: the zip passes {MAX_TOTAL_BYTES} bytes unpacked, not read"
    if size > RATIO_FLOOR_BYTES and size > MAX_RATIO * max(packed, 1):
        return f"{name}: expands more than {MAX_RATIO} to 1, not read"
    return None


def read_zip(data: bytes) -> ZipContents:
    """Return every recoverable file in ``data`` plus a list of defects."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            out = ZipContents(has_directory=True)
            entries = [info for info in z.infolist() if not info.is_dir()]
            if len(entries) > MAX_ENTRIES:
                out.problems.append(f"{len(entries)} entries, more than {MAX_ENTRIES}; "
                                    f"only the first {MAX_ENTRIES} read")  # fmt: skip
            total = 0
            for info in entries[:MAX_ENTRIES]:
                name = info.filename
                # The sizes in the directory can lie, so they are checked
                # before reading and again on what the entry really holds.
                if problem := _limit_problem(name, info.file_size, info.compress_size, total):
                    out.problems.append(problem)
                    continue
                try:  # reading an entry to its end checks its CRC
                    with z.open(info) as f:
                        body = f.read(MAX_ENTRY_BYTES + 1)
                        if len(body) <= MAX_ENTRY_BYTES:
                            f.read(1)  # past the end: the CRC check runs here
                except (zipfile.BadZipFile, zlib.error):
                    out.problems.append(f"CRC mismatch in {name}")
                    continue
                if len(body) != info.file_size and (
                    problem := _limit_problem(name, len(body), info.compress_size, total)
                ):
                    out.problems.append(problem)
                    continue
                out.files[name] = body
                total += len(body)
            return out
    except zipfile.BadZipFile as exc:
        out = _walk_local_headers(data)
        out.problems.insert(0, f"no usable central directory ({exc})")
        return out


@functools.lru_cache(maxsize=8)
def _load(path: str, sha256: str) -> ZipContents:
    return read_zip(Path(path).read_bytes())


def load_zip(path: Path, sha256: str) -> ZipContents:
    """The contents of the zip at ``path``, read once per process.

    The same schedule file serves many days and several stages, and reading
    it means unzipping it and, on first use, parsing its tables. ``sha256``
    is the file's recorded hash: it is part of the key, so a different file
    at the same path is never mistaken for this one. The contents are
    shared, so callers must not change them."""
    return _load(str(path), sha256)


def _stored_end(data: bytes, start: int) -> int | None:
    """Where a stored entry written with a data descriptor ends: the first
    signed descriptor after ``start`` whose compressed size equals the bytes
    before it and whose CRC is theirs. None when there is no such descriptor
    (found by a property test, tests/properties/test_ontime_and_zip.py)."""
    at = start
    while (j := data.find(DATA_DESCRIPTOR, at)) >= 0 and j + 16 <= len(data):
        crc, size = struct.unpack("<II", data[j + 4 : j + 12])
        if size == j - start and zlib.crc32(data[start:j]) == crc:
            return j
        at = j + 1
    return None


def _walk_local_headers(data: bytes) -> ZipContents:
    out = ZipContents(has_directory=False)
    pos = 0
    total = 0
    while data[pos : pos + 4] == LOCAL_HEADER:
        if len(out.files) >= MAX_ENTRIES:
            out.problems.append(
                f"more than {MAX_ENTRIES} entries; only the first {MAX_ENTRIES} read"
            )
            break
        if pos + 30 > len(data):
            out.problems.append(f"truncated local header at byte {pos}")
            break
        (_ver, flags, method, _time, _date, crc, comp_size, _size, name_len, extra_len) = (
            struct.unpack("<HHHHHIIIHH", data[pos + 4 : pos + 30])
        )
        name = data[pos + 30 : pos + 30 + name_len].decode("utf-8", errors="replace")
        start = pos + 30 + name_len + extra_len
        has_descriptor = bool(flags & 0x08)

        if method == 0:  # stored
            if has_descriptor:
                # The size comes after the data, in the descriptor. Take the
                # first descriptor whose size and checksum fit what precedes it.
                end = _stored_end(data, start)
                if end is None:
                    out.problems.append(f"{name}: stored entry with data descriptor, cannot size")
                    break
                body = data[start:end]
                consumed = end - start
                complete = True
            else:
                body = data[start : start + comp_size]
                consumed = comp_size
                complete = len(body) == comp_size
        elif method == 8:  # deflate
            inflater = zlib.decompressobj(-zlib.MAX_WBITS)
            try:  # never more than one byte past the limit
                body = inflater.decompress(data[start:], MAX_ENTRY_BYTES + 1)
            except zlib.error as exc:
                out.problems.append(f"{name}: corrupt deflate stream ({exc})")
                break
            if len(body) > MAX_ENTRY_BYTES:
                out.problems.append(
                    f"{name}: larger than {MAX_ENTRY_BYTES} bytes unpacked, not read"
                )
                break
            complete = inflater.eof
            consumed = len(data) - start - len(inflater.unused_data)
        else:
            out.problems.append(f"{name}: unsupported compression method {method}")
            break

        if not complete:
            out.problems.append(f"{name}: entry is cut off")
            break
        if problem := _limit_problem(name, len(body), consumed, total):
            out.problems.append(problem)
            break

        pos = start + consumed
        if has_descriptor:
            if data[pos : pos + 4] == DATA_DESCRIPTOR:
                pos += 4
            if pos + 12 > len(data):
                out.problems.append(f"{name}: data descriptor is cut off")
                break
            (crc,) = struct.unpack("<I", data[pos : pos + 4])
            pos += 12
        if zlib.crc32(body) != crc:
            out.problems.append(f"{name}: CRC mismatch")
            continue
        out.files[name] = body
        total += len(body)

    if not out.files and not out.problems:
        out.problems.append("not a zip file")
    return out
