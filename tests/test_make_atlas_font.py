"""The Service Atlas's variable DM Sans file (scripts/make_atlas_font.py).

What the kept file holds is checked with fontTools wherever it is installed
(pip install -r scripts/font-requirements.txt); its bytes are pinned in
scripts/check_site.py either way. With the pinned versions and the npm
package installed, a fresh build must give the same bytes.
"""

from __future__ import annotations

import hashlib
import importlib.util
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import check_site  # noqa: E402
import make_atlas_font  # noqa: E402

KEPT = make_atlas_font.OUT / make_atlas_font.NAME
fonttools = pytest.mark.skipif(
    importlib.util.find_spec("fontTools") is None, reason="fontTools is not installed"
)


def test_the_kept_file_is_the_pinned_one_and_the_old_static_files_are_gone() -> None:
    rel = f"vendor/{make_atlas_font.OUT.name}/{make_atlas_font.NAME}"
    assert hashlib.sha256(KEPT.read_bytes()).hexdigest() == check_site.VENDORED[rel]
    assert (
        (make_atlas_font.OUT / "LICENSE")
        .read_bytes()
        .startswith(b"Copyright 2014 The DM Sans Project Authors")
    )
    assert not [n for n in check_site.VENDORED if n.startswith("vendor/dm-sans-5.3.1/")]
    assert not (ROOT / "site" / "vendor" / "dm-sans-5.3.1").exists()
    # The stylesheet asks for this file and for no other DM Sans file.
    css = (ROOT / "site" / "atlas" / "atlas.css").read_text(encoding="utf-8")
    assert css.count("dm-sans-variable-5.3.1/") == 1 and make_atlas_font.NAME in css
    assert "dm-sans-5.3.1" not in css


@fonttools
def test_the_kept_file_has_every_character_the_whole_optical_axis_and_weights_400_to_700() -> None:
    from fontTools.ttLib import TTFont

    font = TTFont(KEPT)
    assert font.flavor == "woff2"
    axes = {a.axisTag: (a.minValue, a.maxValue) for a in font["fvar"].axes}
    assert axes == {"opsz": (9.0, 40.0), "wght": (400.0, 700.0)}
    assert len(font.getBestCmap()) == 222
    # No date of the build in the file: the source's own (June 2023),
    # so a rebuild gives the same bytes.
    assert font["head"].modified == 3769578055


@fonttools
def test_a_fresh_build_gives_the_kept_bytes() -> None:
    if not make_atlas_font.SOURCE.is_file():
        pytest.skip("the npm package is not installed (npm ci in tests/site)")
    if make_atlas_font.versions() != (make_atlas_font.FONTTOOLS, make_atlas_font.BROTLI):
        pytest.skip("not the pinned fontTools and Brotli")
    assert make_atlas_font.build() == KEPT.read_bytes()
