"""The flat relief pictures of the Service Atlas (scripts/atlas_relief.py).

They are copies of the 3D view's terrain picture, so the flat map and the
3D model show the same land in the same place. These tests hold that tie:
the numbers of relief.json are the 3D scene's own, the pictures have the
original's shape, and the original is still the pinned file.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import struct
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
GEO = ROOT / "site" / "vendor" / "atlas-geo-1"
RELIEF = ROOT / "site" / "vendor" / "atlas-relief-1"


def load(name: str):  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def webp_size(data: bytes) -> tuple[int, int]:
    """Width and height of a lossy WebP file, from its header."""
    assert data[:4] == b"RIFF" and data[8:16] == b"WEBPVP8 ", "a lossy WebP file"
    assert data[23:26] == b"\x9d\x01\x2a", "the VP8 start code"
    width, height = struct.unpack("<HH", data[26:30])
    return width & 0x3FFF, height & 0x3FFF


def jpeg_size(data: bytes) -> tuple[int, int]:
    """Width and height of a JPEG file, from its first frame header."""
    i = 2
    while i < len(data):
        assert data[i] == 0xFF
        marker, length = data[i + 1], struct.unpack(">H", data[i + 2 : i + 4])[0]
        if marker in (0xC0, 0xC1, 0xC2):
            height, width = struct.unpack(">HH", data[i + 5 : i + 9])
            return width, height
        i += 2 + length
    raise AssertionError("no frame header")


def test_the_original_is_the_pinned_picture() -> None:
    relief, site = load("atlas_relief"), load("check_site")
    pinned = site.VENDORED["vendor/atlas-geo-1/earth.jpg"]
    assert pinned == relief.EARTH_SHA256
    assert hashlib.sha256((GEO / "earth.jpg").read_bytes()).hexdigest() == pinned
    meta = json.loads((RELIEF / "relief.json").read_text())
    assert meta["source"]["sha256"] == pinned


def test_the_numbers_are_the_3d_scenes_own() -> None:
    meta = json.loads((RELIEF / "relief.json").read_text())
    scene = json.loads((GEO / "scene.json").read_text())
    assert meta["projection"] == scene["projection"]
    width, height = jpeg_size((GEO / "earth.jpg").read_bytes())
    extent = meta["extent"]
    assert (extent["x0"], extent["y0"]) == (scene["x0"], scene["y0"])
    assert extent["width"] == pytest.approx(width / scene["scale"], rel=1e-12)
    assert extent["height"] == pytest.approx(height / scene["scale"], rel=1e-12)
    # The projection's own window (the reference design's map box) is inside.
    w, h = scene["projection"]["size"]
    assert extent["x0"] < 0 and extent["x0"] + extent["width"] > w
    assert extent["y0"] < 0 and extent["y0"] + extent["height"] > h


def test_each_picture_has_the_originals_shape_and_its_stated_size() -> None:
    meta = json.loads((RELIEF / "relief.json").read_text())
    width, height = jpeg_size((GEO / "earth.jpg").read_bytes())
    assert [p["width"] for p in meta["pictures"]] == [1920, 1280]
    for p in meta["pictures"]:
        data = (RELIEF / p["file"]).read_bytes()
        assert webp_size(data) == (p["width"], p["height"])
        assert p["height"] == round(height * p["width"] / width)
    # What a reader pays: a desk picture under 300 KB, a phone picture under 160 KB.
    assert (RELIEF / "relief-1920.webp").stat().st_size <= 300_000
    assert (RELIEF / "relief-1280.webp").stat().st_size <= 160_000


def test_the_opening_screens_picture_is_the_designs_base_map_over_the_window() -> None:
    relief = load("atlas_relief")
    meta = json.loads((RELIEF / "relief.json").read_text())
    front, (w, h) = meta["front"], meta["projection"]["size"]
    # The design's picture, kept as a build input, is the pinned one.
    source = ROOT / front["source"]["file"]
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    assert digest == front["source"]["sha256"] == relief.FRONT_SHA256
    # It covers the projection's own window and nothing else: a place of the
    # window is the same place on it as on the flat map and in the 3D model.
    assert front["extent"] == {"x0": 0, "y0": 0, "width": w, "height": h}
    [picture] = front["pictures"]
    data = (RELIEF / picture["file"]).read_bytes()
    assert webp_size(data) == (picture["width"], picture["height"])
    assert webp_size(data) == jpeg_size(source.read_bytes())
    assert picture["width"] * h == picture["height"] * w
    # What a reader pays for the opening screen's map, at a desk and on a phone.
    assert len(data) <= 160_000


def test_every_file_is_pinned() -> None:
    site = load("check_site")
    for f in sorted(RELIEF.iterdir()):
        name = f"vendor/atlas-relief-1/{f.name}"
        assert site.VENDORED.get(name) == hashlib.sha256(f.read_bytes()).hexdigest(), name
