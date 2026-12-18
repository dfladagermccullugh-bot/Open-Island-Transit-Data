"""Make the Service Atlas's one variable DM Sans file from the pinned package.

    pip install -r scripts/font-requirements.txt
    python scripts/make_atlas_font.py           # write site/vendor/dm-sans-variable-5.3.1/
    python scripts/make_atlas_font.py --check   # rebuild in memory, compare with the files there

The Atlas sets its text in DM Sans ("Atlas Sans" in site/atlas/atlas.css).
It used to load four static files (weights 400, 500, 600 and 700, each fixed
at optical size 14). The design's frames set large text at the text's own
optical size, which a static file cannot do. This script makes one file
that can:

    source   @fontsource-variable/dm-sans 5.3.1 (tests/site/package.json),
             files/dm-sans-latin-opsz-normal.woff2: the Latin subset, 222
             characters, axes opsz 9 to 40 and wght 100 to 1000, 62,724 bytes
    output   the same characters and the whole opsz axis, with the weight
             axis limited to 400 to 700 (the weights the Atlas uses):
             dm-sans-latin-opsz-wght400-700-normal.woff2, about 36 KB

The weight range is cut with fontTools' instancer. Nothing else changes: the
glyphs, the character map, the kerning and the opsz axis are the source's.
The source's own date is kept in the file (no new timestamp), so the same
pinned versions of fontTools and Brotli (scripts/font-requirements.txt)
give the same bytes on every machine. The file and the font's license are
kept in git and pinned in scripts/check_site.py (VENDORED): a build of the
site does not run this script. Run it after a change of the package's
version or of the weight range, then update the pins.

The method, the weight range and the source follow the independent review
of December 18, 2026 (handoff Section 15; its c3font.py made the same
glyphs with today's date in the file).
"""

from __future__ import annotations

import argparse
import hashlib
import io
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "tests" / "site" / "node_modules" / "@fontsource-variable" / "dm-sans"
SOURCE = PACKAGE / "files" / "dm-sans-latin-opsz-normal.woff2"
# The pinned source (npm @fontsource-variable/dm-sans 5.3.1).
SOURCE_SHA256 = "ca72d2bcea8f4daa783dbdfa2d9b46068c3ce38168e05918fb867aa453b4f890"
OUT = ROOT / "site" / "vendor" / "dm-sans-variable-5.3.1"
NAME = "dm-sans-latin-opsz-wght400-700-normal.woff2"
WEIGHTS = (400, 700)
# The versions that make the pinned bytes (scripts/font-requirements.txt).
FONTTOOLS = "4.63.0"
BROTLI = "1.2.1"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def versions() -> tuple[str, str]:
    import brotli
    import fontTools

    return fontTools.version, brotli.__version__


def build() -> bytes:
    """The variable file, as bytes."""
    from fontTools.ttLib import TTFont
    from fontTools.varLib.instancer import instantiateVariableFont

    data = SOURCE.read_bytes()
    if sha256(data) != SOURCE_SHA256:
        raise SystemExit(f"{SOURCE}: not the pinned source (run npm ci in tests/site)")
    # recalcTimestamp=False: the file keeps the source's own date, not today's.
    font = TTFont(io.BytesIO(data), recalcTimestamp=False)
    cut = instantiateVariableFont(font, {"wght": WEIGHTS})
    out = io.BytesIO()
    cut.save(out)
    return out.getvalue()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument(
        "--check", action="store_true", help="compare with the kept files; write nothing"
    )
    args = parser.parse_args()
    have = versions()
    if have != (FONTTOOLS, BROTLI):
        need = f"fontTools {FONTTOOLS} and Brotli {BROTLI}"
        print(
            f"fontTools {have[0]}, Brotli {have[1]}: the pinned bytes need {need}", file=sys.stderr
        )
        print("(pip install -r scripts/font-requirements.txt)", file=sys.stderr)
        return 2
    made = build()
    license_ = (PACKAGE / "LICENSE").read_bytes()
    if args.check:
        problems = [
            n
            for n, b in ((NAME, made), ("LICENSE", license_))
            if not (OUT / n).is_file() or (OUT / n).read_bytes() != b
        ]
        for n in problems:
            print(f"{OUT / n}: differs from a fresh build", file=sys.stderr)
        verdict = "differs" if problems else "identical"
        print(f"{NAME}: {len(made):,} bytes, SHA-256 {sha256(made)}; {verdict}")
        return 1 if problems else 0
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / NAME).write_bytes(made)
    shutil.copyfile(PACKAGE / "LICENSE", OUT / "LICENSE")
    print(f"{NAME}: {len(made):,} bytes, SHA-256 {sha256(made)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
