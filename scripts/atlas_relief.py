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

A stop record frames its stop and bus closely, about 3 pixels of screen a
scene unit, where relief-1920.webp is enlarged 2.4 times (4.7 times on a
screen of twice the density) and looks soft. So the record view also draws
the source surface itself, at its own resolution, near the record:

    detail/CC-RR.webp  earth.jpg cut into tiles of 256 by 256 pixels (1.8
                       pixels a scene unit), column CC and row RR, only the
                       tiles with land in them; each a few kilobytes. At this
                       scale the source's coastline shows its pixels as
                       steps, so along the coast each tile is drawn again:
                       the land edge of the height field (earth.png, same
                       pixels), smoothed and cut at a quarter pixel
                       (coast_edge), with the land's and the water's own
                       colors carried to it (smooth_coast). Away from the
                       coast every pixel is the source's. A
                       record asks for the few that its map shows, after the
                       base picture, and only while the base is enlarged
                       (site/atlas/relief.js, the detail layer). Their list,
                       with each tile's SHA-256, is detail.json. The story,
                       the fleet and the opening screen never ask for them.

A trip story opens on a quieter map: the reference design's own base map
(pale relief with contour bands, slate-blue water), which the design's
generator made from the same sources (Mapzen terrain, U.S. Census
shoreline). The design's picture is kept as a build input,
tests/site/build/atlas-front-relief.jpg, and is served as WebP copies:

    front-1260.webp    the story's opening screen, for a desk and a phone:
                       the projection's own window (840 by 760 scene units)
                       at one and a half pixels a unit
    front-1008.webp    the same picture for the Overview on a phone, which
                       shows it about 400 points wide (site/index.qmd,
                       site/atlas/network.js): two and a half pixels a point,
                       at two fifths fewer bytes. relief.json names it apart
                       (`front.small`), so the story's screen never picks it.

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
# The record's detail tiles: the source's own pixels, cut and packed.
DETAIL_TILE = 256
DETAIL_QUALITY = 85
# The base map of the story's opening screen, as the reference design has it.
FRONT = ROOT / "tests" / "site" / "build" / "atlas-front-relief.jpg"
FRONT_SHA256 = "151fecd92548cf189bfd97f49face8cacee5bcc07506701823d2ebd78908a9a5"
FRONT_QUALITY = 86
FRONT_SMALL = 1008
FRONT_SMALL_QUALITY = 82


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
    small = front.resize(
        (FRONT_SMALL, round(front.height * FRONT_SMALL / front.width)), Image.Resampling.LANCZOS
    )
    packed = io.BytesIO()
    small.save(packed, "WEBP", quality=FRONT_SMALL_QUALITY, method=6)
    small_name = f"front-{small.width}.webp"
    out[small_name] = packed.getvalue()
    meta["front"] = {
        "about": "The base map of a trip story's opening screen: the design's own picture.",
        "source": {"file": "tests/site/build/atlas-front-relief.jpg", "sha256": FRONT_SHA256},
        "extent": {"x0": 0, "y0": 0, "width": window[0], "height": window[1]},
        "pictures": [{"file": name, "width": front.width, "height": front.height}],
        "small": {"file": small_name, "width": small.width, "height": small.height},
    }
    # The detail tiles: earth.jpg at its own resolution, cut where the height
    # field (earth.png, same pixels) has land; open water is the base's. Each
    # tile's coast is drawn from a margin around it, so two tiles meet.
    import numpy as np

    heights = Image.open(SOURCE / "earth.png").convert("L")
    if heights.size != picture.size:
        raise SystemExit("earth.png and earth.jpg do not have the same pixels")
    rgb_all = np.asarray(picture, dtype=np.float64)
    land_all = (np.asarray(heights) > 0).astype(np.float64)
    margin = 12
    tiles = []
    for row, y in enumerate(range(0, picture.height, DETAIL_TILE)):
        for col, x in enumerate(range(0, picture.width, DETAIL_TILE)):
            box = (x, y, min(x + DETAIL_TILE, picture.width), min(y + DETAIL_TILE, picture.height))
            if heights.crop(box).getbbox() is None:
                continue
            x0, y0 = max(0, x - margin), max(0, y - margin)
            x1, y1 = min(picture.width, box[2] + margin), min(picture.height, box[3] + margin)
            drawn = smooth_coast(rgb_all[y0:y1, x0:x1], land_all[y0:y1, x0:x1])[
                y - y0 : box[3] - y0, x - x0 : box[2] - x0
            ]
            packed = io.BytesIO()
            Image.fromarray(drawn, "RGB").save(packed, "WEBP", quality=DETAIL_QUALITY, method=6)
            name = f"detail/{col:02d}-{row:02d}.webp"
            out[name] = packed.getvalue()
            tiles.append(
                {
                    "file": name,
                    "x": x,
                    "y": y,
                    "width": box[2] - x,
                    "height": box[3] - y,
                    "sha256": sha256(out[name]),
                }
            )
    # Their list is a file of its own, read by a record only: relief.json, which
    # every flat map reads on its first opening, stays as it was.
    detail = {
        "about": "The source surface at its own resolution, in tiles, for the close framing "
        "of a stop record (scripts/atlas_relief.py).",
        "source": {"file": "../atlas-geo-1/earth.jpg", "sha256": EARTH_SHA256},
        # Tile pixel (x, y) is scene (extent.x0 + x / scale, extent.y0 + y / scale),
        # with relief.json's extent.
        "scale": picture.width / meta["extent"]["width"],
        "size": DETAIL_TILE,
        "tiles": tiles,
    }
    out["detail.json"] = (json.dumps(detail, indent=1) + "\n").encode()
    out["relief.json"] = (json.dumps(meta, indent=2) + "\n").encode()
    return out


def blur(a, sigma: float):
    """A Gaussian blur, by rows then columns, edges held. Plain float64 sums
    in a fixed order, so every machine gets the same numbers."""
    import numpy as np

    r = max(1, int(3 * sigma))
    k = np.exp(-(np.arange(-r, r + 1) ** 2) / (2 * sigma * sigma))
    k /= k.sum()
    for axis in (0, 1):
        pad = [(r, r) if i == axis else (0, 0) for i in range(2)]
        p = np.pad(a, pad, mode="edge")
        n = a.shape[axis]
        a = sum(k[i] * (p[i : i + n] if axis == 0 else p[:, i : i + n]) for i in range(2 * r + 1))
    return a


def coast_edge(land, up: int = 4):
    """The share of each pixel that is land, along a smooth edge: the land
    mask blurred by under a pixel, enlarged `up` times, cut at one half and
    averaged back to whole pixels."""
    import numpy as np
    from PIL import Image

    soft = blur(land, 0.9).astype(np.float32)
    h, w = soft.shape
    big = np.asarray(Image.fromarray(soft, "F").resize((w * up, h * up), Image.Resampling.BICUBIC))
    return (big > 0.5).astype(np.float64).reshape(h, up, w, up).mean(axis=(1, 3))


def smooth_coast(rgb, land):
    """The picture with its coast drawn again along a smooth edge, so that an
    enlarged tile shows no steps. Each side keeps its own color: land the
    land's, carried across the edge, and water the water's. Pixels away from
    the edge are not changed."""
    import numpy as np

    def side(mask):
        weight = blur(mask, 2.0) + 1e-6
        return np.stack([blur(rgb[..., c] * mask, 2.0) / weight for c in range(3)], axis=-1)

    near = blur(land, 1.2)
    edge = (near > 0.02) & (near < 0.98)
    f = coast_edge(land)[..., None]
    out = np.where(edge[..., None], f * side(land) + (1 - f) * side(1 - land), rgb)
    return np.clip(np.rint(out), 0, 255).astype(np.uint8)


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
            (OUT / name).parent.mkdir(parents=True, exist_ok=True)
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
    # A tile that this script does not make is not served by mistake.
    extra = (
        sorted(
            f"detail/{p.name}"
            for p in (OUT / "detail").glob("*")
            if f"detail/{p.name}" not in files
        )
        if (OUT / "detail").exists()
        else []
    )
    problems += [f"{name}: not made by this script" for name in extra]
    for line in problems:
        print(line, file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
