"""Check a rendered site before it is deployed.

    python scripts/check_site.py site/_site

Exits 1 if a page or a file a page loads is missing, if a page lacks what a
search engine or a link preview reads (description, canonical address, title
and image for previews), if the page language is not set, if a link to
another page of the site points nowhere, or if the map library copied into
the site is not byte for byte the published one, or if a page's description
and preview do not carry the headline figure (scripts/prerender.py).

This reads the files only. Whether the pages run is checked in a browser by
the tests in tests/site/.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
from html import unescape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import atlas_scripts
import prerender

# Headings of the Methods page that figures link to ("How we measured this").
# Quarto makes each id from the heading's words, so renaming a heading breaks
# its links; this list makes that fail the site check.
METHOD_ANCHORS = ("collection", "feed-quality-metrics", "arrival-and-departure-times",
                  "on-time-performance", "how-sure-we-are",
                  "running-late-and-the-ferry-terminals", "validation",
                  "comparisons", "prediction-accuracy")  # fmt: skip
PAGES = (
    "index",
    "routes",
    "ontime",
    "docs",
    "quality",
    "data",
    "methods",
    "codebook",
    "glossary",
    "limits",
    "compare",
    "stops",
    "replay",
    "predictions",
    "explore",
    "tracking",
    "404",
)
# The navbar, in order (site/_quarto.yml). "Trends" is the On time page,
# renamed in S6; its address stays ontime.html so that old links keep working.
# "Data & docs" opens the hub (site/docs.qmd) of the eight data and docs pages,
# which share a list of links (site/_docs-nav.qmd). Every page in PAGES is
# reached from these, except the 404 page and the tracking comparison, which
# Compare and Methods link to (site/tracking.qmd; tests/site/tracking.spec.mjs).
NAVBAR = (("index", "Overview"), ("routes", "Routes"), ("stops", "Stops"),
          ("ontime", "Trends"), ("compare", "Compare"), ("replay", "Replay"),
          ("docs", "Data & docs"))  # fmt: skip
DOCS_NAV = (("quality", "Data quality"), ("predictions", "Predictions"),
            ("explore", "Explore with SQL"), ("data", "Download data"), ("methods", "Methods"),
            ("limits", "Limits & corrections"),
            ("codebook", "Codebook"), ("glossary", "Glossary"))  # fmt: skip
DOCS_PAGES = ("quality", "predictions", "explore", "data", "methods", "limits", "codebook",
              "glossary")  # fmt: skip
OFF_NAVBAR = ("404", "tracking")
FILES = (
    "lib.js",
    "charts.js",
    "map.js",
    "scorecard.js",
    "routes-screen.js",
    "page.js",
    "explore.js",
    "explore-presets.json",
    "jump.js",
    "select.js",
    "docs-search.js",
    "docs-search.json",
    "replay-clock.js",
    "atlas/atlas.js",
    "atlas/host.js",
    "atlas/atlas.css",
    "atlas/summary.js",
    "atlas/summary.css",
    "atlas/scene.js",
    "atlas/relief.js",
    "atlas/labels.js",
    "atlas/timeline.js",
    "atlas/project.js",
    "atlas/network.js",
    "pacific.js",
    "atlas/record-reader.js",
    "atlas/record-io.js",
    "atlas/record-nav.js",
    "atlas/record-view.js",
    "atlas/record.css",
    "atlas/about.js",
    "atlas/about.css",
    "atlas/lost.css",
    "atlas/stories/index.json",
    "favicon.svg",
    "favicon-32.png",
    "apple-touch-icon.png",
    "social-card.png",
    "sitemap.xml",
    "robots.txt",
    "llms.txt",
    "data/build.json",
    "data/ontime/recent.json",
    "data/ontime/daily.csv",
    "data/quality/daily.csv",
    "data/manifest/raw.json",
    "data/predictions/summary.json",
    "data/explore/index.json",
)
# Leaflet 1.9.4 as published on npm (dist/leaflet.js and dist/leaflet.css).
# The site serves its own copy, so the copy is pinned here.
VENDORED = {
    "vendor/leaflet-1.9.4/leaflet.js": (
        "db49d009c841f5ca34a888c96511ae936fd9f5533e90d8b2c4d57596f4e5641a"
    ),
    "vendor/leaflet-1.9.4/leaflet.css": (
        "a7837102824184820dfa198d1ebcd109ff6d0ff9a2672a074b9a1b4d147d04c6"
    ),
    # The chart library: the parts of Observable Plot 0.6.11 and d3 7.8.5 the
    # pages use, built by tests/site/make-plot.mjs (rerun it, then update these).
    "vendor/plot-0.6.11/plot.js": (
        "dc5f1cb2ac893763890f117a5ab3c70924a45d6ca50f1215c8bbf893a76b59e1"
    ),
    "vendor/plot-0.6.11/LICENSE": (
        "2c3b44516eaa6a3ef8964ac46d7db232807cf04afc48937b4d5913c8b6c7b14b"
    ),
    # The two typefaces, the Latin files of @fontsource-variable 5.3.0 (SIL Open
    # Font License), served from the site so no font host is ever asked.
    "vendor/plus-jakarta-sans-5.3.0/plus-jakarta-sans-latin-wght-normal.woff2": (
        "153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79"
    ),
    "vendor/plus-jakarta-sans-5.3.0/plus-jakarta-sans-latin-wght-italic.woff2": (
        "bb113d8f5be89636a9a31ffa0966762126546b98be171d6fa81115abb2cd5352"
    ),
    "vendor/plus-jakarta-sans-5.3.0/LICENSE": (
        "e07fd1167c2aaaa6fb965dd66e1e73b13c9c95b76b2d648b6e938780f30b37af"
    ),
    "vendor/jetbrains-mono-5.3.0/jetbrains-mono-latin-wght-normal.woff2": (
        "18be452724bfdc236c074ca94a249a7f41a86752c7d04ab258ce9ed5651f6a7e"
    ),
    "vendor/jetbrains-mono-5.3.0/LICENSE": (
        "403581b69dac5cff4079205e01c6b467e56af449ecbd7247693ddb1baafa005b"
    ),
    # The query engine's browser module for the Explore page: DuckDB-WASM and
    # Apache Arrow, built by tests/site/make-duckdb.mjs (rerun it, then update
    # these). Loaded on the first Run, never at page load.
    "vendor/duckdb-wasm-1.33.1-dev57.0/duckdb.js": (
        "01042e3c96cfbfb77fc4b0e1b485b2ce89a753f73c64702cf9c5f2a61e179579"
    ),
    "vendor/duckdb-wasm-1.33.1-dev57.0/LICENSE": (
        "12911f677025226e43c5d35162fafcfe65b243923575c8f07a285afa5dfa18cc"
    ),
    # The 3D view of the Replay page (site/atlas/), loaded only when a reader
    # opens it. The drawing library: the parts of three.js 0.187.0 the scene
    # uses, built by tests/site/make-three.mjs (rerun it, then update these).
    "vendor/three-0.187.0/three.js": (
        "7bb3ff3ec3cecc06bd970f5fc77c64a0f517bb5775d9dd8008a1df963e07ea28"
    ),
    "vendor/three-0.187.0/LICENSE": (
        "8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc"
    ),
    # Its ground: the shaded surface, the height field and the roads, trees and
    # buildings (tests/site/make-atlas-geo.mjs; sources in CREDITS.txt).
    "vendor/atlas-geo-1/earth.jpg": (
        "4c5432c00492f1d26e1996fff4c37c75fa1f54abfbb7ef8aa93bcb66a2f63e2d"
    ),
    "vendor/atlas-geo-1/earth.png": (
        "dbf054c4808c00296be27676ac4537d9c0e370cb380da0133eb9ce826136ad3a"
    ),
    "vendor/atlas-geo-1/scene.json": (
        "b7b72e10052950db8d482832c44624357323f706ab2dc842369f0b3fb9d0558d"
    ),
    "vendor/atlas-geo-1/CREDITS.txt": (
        "7559835e99afcbedf63fab6cd32a2563c0ed7eb55634e881da8f400e4389c52e"
    ),
    # The flat relief map of the same view (site/atlas/relief.js): two smaller
    # copies of earth.jpg and the numbers that place things on them, written
    # by scripts/atlas_relief.py (rerun it, then update these).
    "vendor/atlas-relief-1/relief-1920.webp": (
        "9f28c0854c9ebd05e70731462601381995f683c6ade498d8ef087c40de3ad6a4"
    ),
    "vendor/atlas-relief-1/relief-1280.webp": (
        "f6ec34ac6e2a9795b606902bccf54c09610df2e77a1d9a1e564bdfbe6cc59e97"
    ),
    # The base map of a trip story's opening screen (site/atlas/summary.js).
    "vendor/atlas-relief-1/front-1260.webp": (
        "aa9c8ee312091005f8b49bf5215799f90ade8806e7d3a7ba9b6494d61bf15b4e"
    ),
    # The same picture, smaller, for the Overview on a phone (site/index.qmd).
    "vendor/atlas-relief-1/front-1008.webp": (
        "ac4245e5db05805e76ff8e80cbe69935d0873594e928ebe58baed26f58f6cc23"
    ),
    "vendor/atlas-relief-1/relief.json": (
        "ffc3d5895fe1f200a57fd6da2f0212904fa9ace33634f1795e1fdc5401e1f75b"
    ),
    # The detail tiles of a stop record's close framing, and their list with
    # each tile's SHA-256 (also written by scripts/atlas_relief.py). The list
    # is pinned here; `detail_problems` holds every tile to it.
    "vendor/atlas-relief-1/detail.json": (
        "9b9398f055de97821c2b9899402d9e586e9dbeaef7e76bf253b10aa0f0819af2"
    ),
    "vendor/atlas-relief-1/CREDITS.txt": (
        "90da35f0280f5ee5d542f90b0ea35970ac86cf8794ca59ebedb2509616d43373"
    ),
    # Its typefaces (SIL Open Font License). DM Sans is one variable file,
    # made from @fontsource-variable/dm-sans by scripts/make_atlas_font.py;
    # the other two are the Latin files of @fontsource, copied by
    # tests/site/make-three.mjs.
    "vendor/dm-sans-variable-5.3.1/dm-sans-latin-opsz-wght400-700-normal.woff2": (
        "7365f41010646d3bd6a10f964c2a3240285a3a5600630f99fc4d15fb84a87d94"
    ),
    "vendor/dm-sans-variable-5.3.1/LICENSE": (
        "6fbd040a29c2037a765dfb9f2561e9965b5c95c6dcb5dce516089d63d5f17af7"
    ),
    "vendor/ibm-plex-mono-5.3.2/ibm-plex-mono-latin-500-normal.woff2": (
        "6e618344335cc436ffd25deba4f4cb5a60ca6c3a4832e67f236ca43922f74eea"
    ),
    "vendor/ibm-plex-mono-5.3.2/LICENSE": (
        "23b0a9d0c6d3f140a0b77e483c5cfa6bba574325ef5cb189ed9f2fec4884533f"
    ),
    "vendor/instrument-serif-5.3.1/instrument-serif-latin-400-italic.woff2": (
        "5a51946dfffa82972bc98745359c46761515641fda557c25116459a9f83da4a7"
    ),
    "vendor/instrument-serif-5.3.1/LICENSE": (
        "b6106a757902d2d412e09d94dc4a226fe3da80485208a98003969f1b8b6b1d74"
    ),
}
ATLAS_FONTS = ("vendor/dm-sans-", "vendor/ibm-plex-mono-", "vendor/instrument-serif-")
# The site theme's typefaces since the Service Atlas shell (P3): the same three
# files, which Quarto also copies next to the compiled theme. Plus Jakarta Sans
# stays vendored for the link-preview card (tests/site/make-icons.mjs);
# JetBrains Mono is no longer loaded by any page.
THEME_FONTS = (
    "vendor/dm-sans-variable-5.3.1/dm-sans-latin-opsz-wght400-700-normal.woff2",
    "vendor/ibm-plex-mono-5.3.2/ibm-plex-mono-latin-500-normal.woff2",
    "vendor/instrument-serif-5.3.1/instrument-serif-latin-400-italic.woff2",
)
# The engine's worker and WebAssembly file, about 36 MB, are not kept in git:
# tests/site/copy-duckdb.mjs copies them from the pinned npm package into the
# built site, and these are their SHA-256 there.
BUILT = {
    "vendor/duckdb-wasm-1.33.1-dev57.0/duckdb-browser-eh.worker.js": (
        "fa889e6068c40426dea67c08cf16ce0cad7404eae94f6a2522adcabb5898eb93"
    ),
    "vendor/duckdb-wasm-1.33.1-dev57.0/duckdb-eh.wasm": (
        "3abdec74989dcc54d2f2ea5621f611f3c45db1e7dff2f408476014d82beb2029"
    ),
}
# The functions that bundle holds, as its entry file lists them.
PLOT_ENTRY = Path(__file__).resolve().parents[1] / "tests" / "site" / "build" / "plot-entry.js"


def bundled(entry: Path = PLOT_ENTRY) -> dict[str, set[str]]:
    """``{"Plot": {...}, "d3": {...}}``: the names each export of the bundle holds."""
    text = entry.read_text(encoding="utf-8")
    out = {}
    for name in ("Plot", "d3"):
        m = re.search(r"export const " + name + r" = \{([^}]*)\}", text)
        out[name] = set(re.findall(r"[A-Za-z]+", m.group(1))) if m else set()
    return out


def chart_problems(site: Path) -> list[str]:
    """A page that draws with Plot or reads with d3 loads the trimmed bundle,
    and calls only what the bundle holds; otherwise it would fail, or fall
    back to the full libraries from the CDN."""
    have = bundled()
    out = []
    for page in sorted(site.glob("*.html")):
        text = page.read_text(encoding="utf-8")
        for lib in ("Plot", "d3"):
            called = set(re.findall(rf"\b{lib}\.([A-Za-z]+)\(", text))
            if not called:
                continue
            if "vendor/plot-0.6.11/plot.js" not in text:
                out.append(f"{page.name}: uses {lib} without importing vendor/plot-0.6.11/plot.js")
            for fn in sorted(called - have[lib]):
                out.append(
                    f"{page.name}: calls {lib}.{fn}, which the chart bundle does not hold "
                    "(add it to tests/site/build/plot-entry.js and rerun make-plot.mjs)"
                )
    return out


HEAD = {
    "description": r'<meta name="description" content="[^"]{20,}"',
    "page language": r'<html[^>]*\blang="en-US"',
    "preview title": r'<meta property="og:title" content="[^"]+"',
    "preview image": r'<meta property="og:image" content="https://[^"]+"',
}


def latest_service_day(daily: Path) -> str | None:
    """The last day in a daily table on which buses were scheduled."""
    with daily.open(encoding="utf-8", newline="") as fh:
        days = [
            r["service_date"]
            for r in csv.DictReader(fh)
            if r.get("service_expected", "true").strip().lower() != "false"
        ]
    return days[-1] if days else None


def page_problems(site: Path, page: str) -> list[str]:
    path = site / f"{page}.html"
    if not path.exists():
        return [f"missing {page}.html"]
    html = path.read_text(encoding="utf-8")
    out = [
        f"{page}.html: no {what}" for what, pattern in HEAD.items() if not re.search(pattern, html)
    ]
    if page != "404" and not re.search(r'<link rel="canonical" href="https://[^"]+"', html):
        out.append(f"{page}.html: no canonical address")
    if len(re.findall(r"<h1[\s>]", html)) != 1:
        out.append(f"{page}.html: expected exactly one top heading")
    for href in re.findall(r'href="(?:\./)?([a-z0-9-]+\.html)(?:#[^"]*)?"', html):
        if not (site / href).exists():
            out.append(f"{page}.html: link to missing page {href}")
    for block in re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S):
        try:
            json.loads(block)
        except ValueError as exc:
            out.append(f"{page}.html: structured data is not valid JSON ({exc})")
    return out


def navbar(html: str) -> list[tuple[str, str]]:
    """The navbar's links, as (page, text) pairs in order, read from a page
    Quarto rendered. Items whose text is markup (the status pill, the GitHub
    mark) are not counted."""
    start = html.find('id="navbarCollapse"')
    nav = html[start : html.find("</nav>", start)] if start >= 0 else ""
    link = r'href="(?:\./)?([a-z0-9-]+)\.html"[^>]*>\s*<span class="menu-text">([^<]*)</span>'
    return [(p, unescape(t)) for p, t in re.findall(link, nav)]


def tabs(html: str, cls: str) -> list[tuple[str, str]]:
    """The links of the first ``<nav class="{cls}">`` (or element with that
    class) on a rendered page, as (page, text) pairs in order."""
    m = re.search(rf'<(nav|p|div)[^>]*class="[^"]*\b{cls}\b[^"]*"[^>]*>(.*?)</\1>', html, re.S)
    if not m:
        return []
    found = re.findall(r'href="(?:\./)?([a-z0-9-]+)\.html"[^>]*>([^<]*)</a>', m.group(2))
    return [(p, unescape(t)) for p, t in found]


def navbar_problems(site: Path) -> list[str]:
    home = site / "index.html"
    if not home.exists():
        return []
    top = navbar(home.read_text(encoding="utf-8"))
    out = []
    if top != list(NAVBAR):
        out.append(f"index.html: navbar links are {top}, expected {list(NAVBAR)}")
    reached = {p for p, _ in top} | set(OFF_NAVBAR)
    for page in DOCS_PAGES:
        path = site / f"{page}.html"
        if not path.exists():
            continue
        html = path.read_text(encoding="utf-8")
        docs = tabs(html, "docs-nav")
        if docs != list(DOCS_NAV):
            out.append(f"{page}.html: data and docs tabs are {docs}, expected {list(DOCS_NAV)}")
        reached |= {p for p, _ in docs}
    out += [f"{p}.html is not in the navbar" for p in PAGES if p not in reached]
    return out


def data_problems(site: Path) -> list[str]:
    """The files the pages ask for by a name they work out from other files."""
    out = []
    data = site / "data"
    recent = data / "ontime" / "recent.json"
    if recent.exists():
        key = json.loads(recent.read_text(encoding="utf-8")).get("timepoints")
        if key and not (data / "maps" / f"{key}.json").exists():
            out.append(f"missing the route map data/maps/{key}.json")
    for folder in ("ontime", "quality"):
        daily = data / folder / "daily.csv"
        day = latest_service_day(daily) if daily.exists() else None
        if day and not (data / folder / "days" / f"{day}.json").exists():
            out.append(f"missing the latest day's file data/{folder}/days/{day}.json")
    return out


def report_problems(site: Path) -> list[str]:
    """A page for every closed month in ``data/reports/index.json``
    (``scripts/site_reports.py``), each a proper page; the Download page links
    to them."""
    index = site / "data" / "reports" / "index.json"
    if not index.exists():
        return []
    out = []
    for entry in json.loads(index.read_text(encoding="utf-8")):
        out += page_problems(site, f"report-{entry['month']}")
    return out


def prerender_problems(site: Path) -> list[str]:
    """Every page's description, and its preview's, opens with the figure
    of ``data/ontime/headline.json`` (scripts/prerender.py); the home page
    holds a plain copy of it; the preview image is a file of the site."""
    path = site / prerender.HEADLINE
    fig = prerender.figure(json.loads(path.read_text(encoding="utf-8"))) if path.exists() else None
    if fig is None:
        return []
    out = []
    for page in PAGES:
        file = site / f"{page}.html"
        if not file.exists():
            continue
        html = file.read_text(encoding="utf-8")
        for attr, name in (
            ("name", "description"),
            ("property", "og:description"),
            ("name", "twitter:description"),
        ):
            got = prerender.content(html, attr, name)
            if got is None or not unescape(got).startswith(fig["sentence"]):
                out.append(f"{page}.html: {name} does not open with the figure {fig['share']}")
        image = prerender.content(html, "property", "og:image")
        if image and not (site / image.rsplit("/", 1)[-1]).exists():
            out.append(f"{page}.html: preview image {image} is not in the site")
    home = site / "index.html"
    if home.exists():
        html = home.read_text(encoding="utf-8")
        if prerender.static_block(fig) not in html:
            out.append("index.html: no plain copy of the headline in .slot-headline")
    return out


SITE_URL = "https://islandtransitdata.org/"
LLMS_LINK = re.compile(r"\]\((https?://[^)\s]+)\)")


def llms_links(text: str) -> list[str]:
    """The addresses of the Markdown links in ``llms.txt``."""
    return LLMS_LINK.findall(text)


def llms_problems(site: Path) -> list[str]:
    """Every link in ``llms.txt`` to this site names a file of the site,
    and a heading on the page when it names one. Links elsewhere are not
    checked."""
    path = site / "llms.txt"
    if not path.exists():
        return []
    out = []
    for url in llms_links(path.read_text(encoding="utf-8")):
        if not url.startswith(SITE_URL):
            continue
        name, _, anchor = url.removeprefix(SITE_URL).partition("#")
        file = site / name
        if not file.is_file():
            out.append(f"llms.txt: {name} is not in the site")
            continue
        if anchor:
            html = file.read_text(encoding="utf-8")
            if f'id="{anchor}"' not in html and f'data-anchor-id="{anchor}"' not in html:
                out.append(f"llms.txt: {name} has no heading #{anchor}")
    return out


def docs_search_problems(site: Path) -> list[str]:
    """The docs search index (scripts/docs_search.py): every data and docs
    page has entries, and every result opens a heading that is there."""
    path = site / "docs-search.json"
    if not path.exists():
        return []
    try:
        items = json.loads(path.read_text(encoding="utf-8"))["items"]
    except (ValueError, KeyError, TypeError):
        return ["docs-search.json is not an index of items"]
    out = []
    pages = {str(i.get("href", "")).split("#")[0] for i in items}
    missing = [p for p in DOCS_PAGES if f"{p}.html" not in pages]
    out += [f"docs-search.json: no entry for {p}.html" for p in missing]
    texts: dict[str, str] = {}
    for item in items:
        page, _, anchor = str(item.get("href", "")).partition("#")
        if not anchor:
            continue
        if page not in texts:
            file = site / page
            texts[page] = file.read_text(encoding="utf-8") if file.exists() else ""
        if f'id="{anchor}"' not in texts[page] and f'data-anchor-id="{anchor}"' not in texts[page]:
            out.append(f"docs-search.json: {page} has no heading #{anchor}")
    return out


DETAIL = "vendor/atlas-relief-1/detail.json"


def detail_problems(site: Path) -> list[str]:
    """Every detail tile that detail.json (pinned in VENDORED) lists is there
    with its SHA-256, and the folder holds no other file."""
    listing = site / DETAIL
    if not listing.exists():
        return []
    folder = listing.parent
    tiles = json.loads(listing.read_text()).get("tiles", [])
    out = []
    for t in tiles:
        path = folder / t["file"]
        if not path.exists():
            out.append(f"missing {path.relative_to(site)}")
        elif hashlib.sha256(path.read_bytes()).hexdigest() != t["sha256"]:
            out.append(
                f"{path.relative_to(site)} is not the tile that detail.json lists "
                "(its SHA-256 differs)"
            )
    listed = {t["file"] for t in tiles}
    out += [
        f"{p.relative_to(site)} is not listed in detail.json"
        for p in sorted((folder / "detail").glob("*"))
        if f"detail/{p.name}" not in listed
    ]
    return out


# Addresses inside a page that were published before the Service Atlas gave a
# title or a section another name: a saved link must still find its place.
KEPT_ANCHORS = {
    "compare": ["agencies", "one-rule", "same-way", "head-to-head-ranking"],
    "explore": ["explore"],
    "index": ["how-often-are-island-transits-buses-on-time", "running-late", "how-it-works"],
    "limits": ["limits", "untimed", "how-sure"],
    "ontime": ["trends", "over-time", "on-time-by-hour-and-day-of-the-week"],
    "routes": ["routes"],
}


def anchor_problems(site: Path) -> list[str]:
    """Published addresses inside a page that the page no longer has."""
    found = []
    for page, ids in KEPT_ANCHORS.items():
        path = site / f"{page}.html"
        if not path.exists():
            continue  # said by page_problems
        html = path.read_text(encoding="utf-8")
        found += [f"{page}.html: nothing has the id {i}" for i in ids if f'id="{i}"' not in html]
    return found


def problems(site: Path) -> list[str]:
    out = [f"missing {f}" for f in (*FILES, *VENDORED, *BUILT) if not (site / f).exists()]
    out += detail_problems(site)
    for name, sha in BUILT.items():
        path = site / name
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() != sha:
            out.append(f"{name} is not the published file (its SHA-256 differs)")
    for name, sha in VENDORED.items():
        # Quarto also copies the theme's fonts next to the compiled theme, and
        # the pages load that copy, so it is pinned too. The 3D view's
        # stylesheet loads the same files from vendor/.
        themed = name in THEME_FONTS
        copies = [name, f"site_libs/bootstrap/{name}"] if themed else [name]
        if themed and not (site / copies[1]).exists():
            out.append(f"missing {copies[1]}")
        for copy in copies:
            path = site / copy
            if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() != sha:
                out.append(f"{copy} is not the published file (its SHA-256 differs)")
    for page in PAGES:
        out += page_problems(site, page)
    home = site / "index.html"
    if home.exists() and "application/ld+json" not in home.read_text(encoding="utf-8"):
        out.append("index.html: no structured data describing the dataset")
    methods = site / "methods.html"
    if methods.exists():
        text = methods.read_text(encoding="utf-8")
        for a in METHOD_ANCHORS:
            if f'id="{a}"' not in text and f'data-anchor-id="{a}"' not in text:
                out.append(f"methods.html: no heading #{a}, which the Methods links point to")
    return (
        out
        + chart_problems(site)
        + data_problems(site)
        + report_problems(site)
        + navbar_problems(site)
        + prerender_problems(site)
        + llms_problems(site)
        + docs_search_problems(site)
        + anchor_problems(site)
        # The Replay view's scripts are served without their comment lines.
        + atlas_scripts.problems(site)
    )


def main() -> int:
    found = problems(Path(sys.argv[1]))
    for p in found:
        print(p, file=sys.stderr)
    print(f"site check: {len(found)} problems")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
