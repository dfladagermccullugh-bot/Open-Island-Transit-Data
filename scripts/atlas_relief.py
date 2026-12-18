"""Make the flat relief pictures of the Service Atlas from its terrain picture.

    python scripts/atlas_relief.py           # write site/vendor/atlas-relief-1/
    python scripts/atlas_relief.py --check   # compare with the files that are there

The flat map of the Service Atlas (site/atlas/relief.js) draws the islands
from one picture. It is the 3D view's own shaded surface,
site/vendor/atlas-geo-1/earth.jpg, made smaller: the same land, the same
coast, the same projection. The original is 1.7 MB and is not changed.

    relief-1920.webp   for a desk: 1,920 pixels wide
    relief-1280.webp   for a phone: 1,280 pixels wide
    relief.json        the numbers that tie longitude and latitude to scene
                       coordinates and scene coordinates to the pictures
                       (copied from the 3D view's scene.json, which also
                       holds 1.4 MB of roads, trees and buildings that the
                       flat map does not need)

A trip story opens on a quieter map: the reference design's own base map
(pale relief with contour bands, slate-blue water), which the design's
generator made from the same sources (Mapzen terrain, U.S. Census
shoreline). The design's picture is kept as a build input,
tests/site/build/atlas-front-relief.jpg, and is served as one WebP copy:

    front-1260.webp    the story's opening screen, for a desk and a phone:
                       the projection's own window (840 by 760 scene units)
                       at one and a half pixels a unit

The files are kept in git and pinned in scripts/check_site.py
(VENDORED): a build of the site does not run this script. WebP bytes depend
on the encoder's version, so `--check` compares the pictures by their pixels
and the JSON by its bytes, and names the library versions it ran with.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "site" / "vendor" / "atlas-geo-1"
OUT = ROOT / "site" / "vendor" / "atlas-relief-1"
# The pinned original (scripts/check_site.py holds the same value).
EARTH_SHA256 = "4c5432c00492f1d26e1996fff4c37c75fa1f54abfbb7ef8aa93bcb66a2f63e2d"
WIDTHS = (1920, 1280)
QUALITY = 82
# The base map of the story's opening screen, as the reference design has it.
FRONT = ROOT / "tests" / "site" / "build" / "atlas-front-relief.jpg"
FRONT_SHA256 = "151fecd92548cf189bfd97f49face8cacee5bcc07506701823d2ebd78908a9a5"
FRONT_QUALITY = 86


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def build() -> dict[str, bytes]:
    """The files, by name."""
    from PIL import Image

    earth = (SOURCE / "earth.jpg").read_bytes()
    if sha256(earth) != EARTH_SHA256:
        raise SystemExit("site/vendor/atlas-geo-1/earth.jpg is not the pinned terrain picture")
    scene = json.loads((SOURCE / "scene.json").read_text())
    picture = Image.open(io.BytesIO(earth)).convert("RGB")
    out: dict[str, bytes] = {}
    pictures = []
    for width in WIDTHS:
        height = round(picture.height * width / picture.width)
        small = picture.resize((width, height), Image.Resampling.LANCZOS)
        packed = io.BytesIO()
        small.save(packed, "WEBP", quality=QUALITY, method=6)
        name = f"relief-{width}.webp"
        out[name] = packed.getvalue()
        pictures.append({"file": name, "width": width, "height": height})
    meta = {
        "about": "Flat relief of the Service Atlas (scripts/atlas_relief.py).",
        "source": {"file": "../atlas-geo-1/earth.jpg", "sha256": EARTH_SHA256},
        # Longitude and latitude to scene coordinates (site/atlas/project.js).
        "projection": scene["projection"],
        # The pictures cover scene x from x0 to x0 + width and z from y0 to
        # y0 + height (scene units; one unit is about 92 meters).
        "extent": {
            "x0": scene["x0"],
            "y0": scene["y0"],
            "width": picture.width / scene["scale"],
            "height": picture.height / scene["scale"],
        },
        "pictures": pictures,
    }
    # The opening screen's picture covers the projection's window exactly:
    # scene x from 0 to its width and z from 0 to its height.
    design = FRONT.read_bytes()
    if sha256(design) != FRONT_SHA256:
        raise SystemExit(f"{FRONT.relative_to(ROOT)} is not the pinned base map of the design")
    front = Image.open(io.BytesIO(design)).convert("RGB")
    window = scene["projection"]["size"]
    if abs(front.width / front.height - window[0] / window[1]) > 1e-9:
        raise SystemExit("the design's base map does not have the shape of the projection's window")
    packed = io.BytesIO()
    front.save(packed, "WEBP", quality=FRONT_QUALITY, method=6)
    name = f"front-{front.width}.webp"
    out[name] = packed.getvalue()
    meta["front"] = {
        "about": "The base map of a trip story's opening screen: the design's own picture.",
        "source": {"file": "tests/site/build/atlas-front-relief.jpg", "sha256": FRONT_SHA256},
        "extent": {"x0": 0, "y0": 0, "width": window[0], "height": window[1]},
        "pictures": [{"file": name, "width": front.width, "height": front.height}],
    }
    out["relief.json"] = (json.dumps(meta, indent=2) + "\n").encode()
    return out


def same_pixels(a: bytes, b: bytes) -> bool:
    from PIL import Image, ImageChops

    one, two = (Image.open(io.BytesIO(x)).convert("RGB") for x in (a, b))
    return one.size == two.size and ImageChops.difference(one, two).getbbox() is None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare, write nothing")
    args = parser.parse_args()
    import PIL
    from PIL import features

    files = build()
    print(f"Pillow {PIL.__version__}, libwebp {features.version('webp')}")
    if not args.check:
        OUT.mkdir(parents=True, exist_ok=True)
        for name, data in files.items():
            (OUT / name).write_bytes(data)
            print(f"{name}  {len(data):>7} bytes  {sha256(data)}")
        return 0
    problems = []
    for name, data in files.items():
        have = (OUT / name).read_bytes() if (OUT / name).exists() else None
        if have is None:
            problems.append(f"{name}: missing")
        elif have == data:
            print(f"{name}: identical bytes")
        elif name.endswith(".webp") and same_pixels(have, data):
            print(f"{name}: identical pixels (the encoder packed them differently)")
        else:
            problems.append(f"{name}: differs from what this script makes")
    for line in problems:
        print(line, file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
