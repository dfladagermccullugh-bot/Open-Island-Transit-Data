import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("check_site", ROOT / "scripts" / "check_site.py")
check_site = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check_site)

PAGE = """<!DOCTYPE html><html lang="en-US"><head>
<meta name="description" content="A description long enough to count.">
<meta property="og:title" content="A page">
<meta property="og:image" content="https://example.org/card.png">
<link rel="canonical" href="https://example.org/{name}.html">
{extra}</head><body><h1>Title</h1><a href="./routes.html#60">a route</a></body></html>"""
DATASET = '<script type="application/ld+json">{"@type": "Dataset"}</script>'


def nav_html(top=None) -> str:
    """A navbar as Quarto 1.11 renders it: a row of links, then the status
    pill, whose text is markup and is not one of the navbar's pages."""
    top = check_site.NAVBAR if top is None else top
    links = "".join(
        f'<li class="nav-item"><a class="nav-link" href="./{p}.html"> \n'
        f'<span class="menu-text">{t.replace("&", "&amp;")}</span></a></li>'
        for p, t in top
    )
    pill = (
        '<li class="nav-item"><a class="nav-link" href="./quality.html"> \n'
        '<span class="menu-text"><span class="status-pill">Collecting</span></span></a></li>'
    )
    return (
        '<nav><div class="collapse navbar-collapse" id="navbarCollapse"><ul>'
        f"{links}{pill}</ul></div></nav>"
    )


def tabs_html(items=None, cls="docs-nav") -> str:
    """The row of data and docs tabs (site/_docs-nav.qmd), or the methods and
    limits pair (site/_docs-pair.qmd)."""
    items = check_site.DOCS_NAV if items is None else items
    links = "".join(f'<li><a href="{p}.html">{t.replace("&", "&amp;")}</a></li>' for p, t in items)
    return f'<nav class="{cls}" aria-label="x"><ul>{links}</ul></nav>'


def docs_extra(page: str) -> str:
    if page not in check_site.DOCS_PAGES:
        return ""
    pair = tabs_html(check_site.DOCS_PAIR, "docs-pair") if page in ("methods", "limits") else ""
    return tabs_html() + pair


ENGINE = b"the query engine"


@pytest.fixture
def site(tmp_path, monkeypatch):
    """A rendered site with everything the check asks for. The engine's
    built files (``BUILT``) stand in as a few bytes, pinned by their hash."""
    import hashlib

    sha = hashlib.sha256(ENGINE).hexdigest()
    monkeypatch.setattr(check_site, "BUILT", dict.fromkeys(check_site.BUILT, sha))
    for name in check_site.BUILT:
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(ENGINE)
    for page in check_site.PAGES:
        extra = DATASET + nav_html() if page == "index" else ""
        if page == "methods":
            extra = "".join(f'<h2 id="{a}">x</h2>' for a in check_site.METHOD_ANCHORS)
        extra += docs_extra(page)
        (tmp_path / f"{page}.html").write_text(PAGE.format(name=page, extra=extra))
    for name in check_site.FILES:
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("x")
    # As the build does after the render: the Replay view's own files without
    # their comments (scripts/atlas_scripts.py).
    served = check_site.atlas_scripts
    for name in (*served.FILES, *served.STYLES):
        source = (ROOT / "site" / name).read_text(encoding="utf-8")
        (tmp_path / name).write_text(served.as_served(name, source), encoding="utf-8")
    for name in check_site.VENDORED:
        copies = [name, f"site_libs/bootstrap/{name}"] if name.endswith(".woff2") else [name]
        for copy in copies:
            path = tmp_path / copy
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((ROOT / "site" / name).read_bytes())
    # The record's detail tiles, which the pinned detail.json lists (check_site.detail_problems).
    listing = ROOT / "site" / check_site.DETAIL
    for tile in json.loads(listing.read_text())["tiles"]:
        path = tmp_path / check_site.DETAIL.rsplit("/", 1)[0] / tile["file"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes((listing.parent / tile["file"]).read_bytes())
    pages = check_site.DOCS_PAGES
    index = [{"page": p, "title": p, "href": f"{p}.html", "text": ""} for p in pages]
    (tmp_path / "docs-search.json").write_text(json.dumps({"items": index}))
    data = tmp_path / "data"
    (data / "ontime" / "recent.json").write_text(json.dumps({"timepoints": "p__t"}))
    (data / "maps").mkdir()
    (data / "maps" / "p__t.json").write_text("{}")
    for folder in ("ontime", "quality"):
        (data / folder / "daily.csv").write_text(
            "service_date,service_expected\n2026-11-25,true\n2026-11-26,false\n"
        )
        (data / folder / "days").mkdir()
        (data / folder / "days" / "2026-11-25.json").write_text("{}")
    return tmp_path


def test_a_complete_site_passes(site):
    assert check_site.problems(site) == []


def test_a_site_built_without_the_step_that_serves_the_view_without_comments_fails(site):
    """A deploy that skipped scripts/atlas_scripts.py, or changed a file after
    it, is caught: the built file must be the repository's without comments."""
    source = (ROOT / "site" / "atlas" / "atlas.js").read_text(encoding="utf-8")
    (site / "atlas" / "atlas.js").write_text(source, encoding="utf-8")
    found = check_site.problems(site)
    assert len(found) == 1 and found[0].startswith("atlas/atlas.js is not the repository's file")


def test_the_real_copies_of_the_map_library_are_the_published_files():
    for name, sha in check_site.VENDORED.items():
        import hashlib

        assert hashlib.sha256((ROOT / "site" / name).read_bytes()).hexdigest() == sha, name


def test_a_changed_copy_of_the_map_library_is_caught(site):
    (site / "vendor/leaflet-1.9.4/leaflet.js").write_text("alert(1)")
    assert any("not the published file" in p for p in check_site.problems(site))


@pytest.mark.parametrize("missing", ["charts.js", "page.js", "robots.txt", "data/build.json"])
def test_a_missing_file_is_named(site, missing):
    (site / missing).unlink()
    assert f"missing {missing}" in check_site.problems(site)


def test_the_latest_service_days_file_must_be_there_and_a_holiday_is_not_the_latest(site):
    # The holiday (2026-11-26) has no day file and none is asked for.
    assert check_site.problems(site) == []
    (site / "data/quality/days/2026-11-25.json").unlink()
    assert check_site.problems(site) == [
        "missing the latest day's file data/quality/days/2026-11-25.json"
    ]


def test_python_style_booleans_in_older_tables_are_still_read(site):
    (site / "data/ontime/daily.csv").write_text(
        "service_date,service_expected\n2026-11-25,True\n2026-11-26,False\n"
    )
    assert check_site.problems(site) == []


def test_a_missing_route_map_is_caught(site):
    (site / "data/maps/p__t.json").unlink()
    assert "missing the route map data/maps/p__t.json" in check_site.problems(site)


@pytest.mark.parametrize(
    ("remove", "expected"),
    [
        (
            '<meta name="description" content="A description long enough to count.">',
            "no description",
        ),
        ('lang="en-US"', "no page language"),
        ('<meta property="og:image" content="https://example.org/card.png">', "no preview image"),
        ('<link rel="canonical" href="https://example.org/routes.html">', "no canonical address"),
        ("<h1>Title</h1>", "expected exactly one top heading"),
    ],
)
def test_what_a_page_must_carry(site, remove, expected):
    page = site / "routes.html"
    page.write_text(page.read_text().replace(remove, ""))
    assert any(p == f"routes.html: {expected}" for p in check_site.problems(site))


def test_the_404_page_needs_no_canonical_address(site):
    page = site / "404.html"
    page.write_text(
        page.read_text().replace('<link rel="canonical" href="https://example.org/404.html">', "")
    )
    assert check_site.problems(site) == []


def test_a_link_to_a_page_that_does_not_exist_is_caught(site):
    (site / "routes.html").unlink()
    found = check_site.problems(site)
    assert "missing routes.html" in found
    assert "index.html: link to missing page routes.html" in found


def test_broken_structured_data_is_caught(site):
    (site / "index.html").write_text(
        PAGE.format(name="index", extra='<script type="application/ld+json">{oops</script>')
    )
    assert any("structured data is not valid JSON" in p for p in check_site.problems(site))


def test_the_home_page_must_describe_the_dataset(site):
    (site / "index.html").write_text(PAGE.format(name="index", extra=""))
    assert "index.html: no structured data describing the dataset" in check_site.problems(site)


def test_a_renamed_methods_heading_breaks_its_links(site):
    page = site / "methods.html"
    page.write_text(page.read_text().replace('id="validation"', 'id="checks"'))
    assert check_site.problems(site) == [
        "methods.html: no heading #validation, which the Methods links point to"
    ]


def _with_cell(site, page, code):
    path = site / f"{page}.html"
    path.write_text(path.read_text().replace("</body>", f"<script>{code}</script></body>"))


def test_a_page_drawing_charts_must_load_the_trimmed_bundle(site):
    _with_cell(site, "ontime", "ch = makeCharts({Plot}); Plot.plot({marks: [Plot.dot([])]})")
    assert check_site.problems(site) == [
        "ontime.html: uses Plot without importing vendor/plot-0.6.11/plot.js"
    ]


def test_a_plot_function_the_bundle_leaves_out_is_caught(site):
    _with_cell(site, "quality", 'import {Plot} from "./vendor/plot-0.6.11/plot.js"; '
               "Plot.plot({marks: [Plot.areaY([]), Plot.dot([])]})")  # fmt: skip
    problems = check_site.problems(site)
    assert len(problems) == 1 and "calls Plot.areaY" in problems[0]


def test_the_bundle_holds_what_its_entry_file_lists():
    have = check_site.bundled()
    assert {"plot", "dot", "tip", "lineY"} <= have["Plot"] and have["d3"] == {"csv", "autoType"}


def test_the_rendered_navbar_is_read_in_order():
    assert check_site.navbar(nav_html()) == list(check_site.NAVBAR)


def test_the_tabs_are_read_in_order():
    assert check_site.tabs(tabs_html(), "docs-nav") == list(check_site.DOCS_NAV)
    pair = tabs_html(check_site.DOCS_PAIR, "docs-pair")
    assert check_site.tabs(pair, "docs-pair") == list(check_site.DOCS_PAIR)


def test_a_page_moved_out_of_the_navbar_or_renamed_is_caught(site):
    top = [*check_site.NAVBAR[:3], ("ontime", "On time"), *check_site.NAVBAR[4:]]
    html = (site / "index.html").read_text()
    (site / "index.html").write_text(html.replace(nav_html(), nav_html(top)))
    found = check_site.problems(site)
    assert any(p.startswith("index.html: navbar links are") for p in found)


def test_a_page_left_out_of_the_tabs_is_caught(site):
    short = check_site.DOCS_NAV[:-1]
    for page in check_site.DOCS_PAGES:
        path = site / f"{page}.html"
        path.write_text(path.read_text().replace(tabs_html(), tabs_html(short)))
    found = check_site.problems(site)
    assert "quality.html: data and docs tabs are" in " ".join(found)
    assert "glossary.html is not in the navbar" in found


def test_limits_is_reached_through_the_methods_and_limits_pair(site):
    path = site / "methods.html"
    pair = tabs_html(check_site.DOCS_PAIR, "docs-pair")
    path.write_text(path.read_text().replace(pair, ""))
    found = check_site.problems(site)
    assert any(p.startswith("methods.html: methods and limits links are") for p in found)


def test_every_page_is_reached_from_the_navbar_or_named_as_off_it():
    reached = {p for p, _ in (*check_site.NAVBAR, *check_site.DOCS_NAV, *check_site.DOCS_PAIR)}
    assert set(check_site.PAGES) == reached | set(check_site.OFF_NAVBAR)


def test_the_font_the_pages_load_is_pinned_too(site):
    name = next(n for n in check_site.VENDORED if n.endswith(".woff2"))
    (site / "site_libs" / "bootstrap" / name).write_bytes(b"not the font")
    assert check_site.problems(site) == [
        f"site_libs/bootstrap/{name} is not the published file (its SHA-256 differs)"
    ]


def test_the_engine_copied_at_build_time_is_checked(site):
    wasm = next(n for n in check_site.BUILT if n.endswith(".wasm"))
    (site / wasm).write_bytes(b"not the engine")
    assert check_site.problems(site) == [f"{wasm} is not the published file (its SHA-256 differs)"]
    (site / wasm).unlink()
    assert check_site.problems(site) == [f"missing {wasm}"]


def test_the_engine_files_sit_beside_its_module_and_match_the_pinned_package():
    """The worker and WebAssembly file (copied by tests/site/copy-duckdb.mjs)
    are in the same folder as the committed module (make-duckdb.mjs), named
    after the version that tests/site/package.json pins."""
    pinned = json.loads((ROOT / "tests" / "site" / "package.json").read_text())
    version = pinned["devDependencies"]["@duckdb/duckdb-wasm"]
    folder = f"vendor/duckdb-wasm-{version}/"
    assert set(check_site.BUILT) == {
        folder + "duckdb-browser-eh.worker.js",
        folder + "duckdb-eh.wasm",
    }
    assert folder + "duckdb.js" in check_site.VENDORED
    dist = ROOT / "tests" / "site" / "node_modules" / "@duckdb" / "duckdb-wasm" / "dist"
    if not dist.exists():
        pytest.skip("tests/site/node_modules not installed")
    import hashlib

    for name, sha in check_site.BUILT.items():
        got = hashlib.sha256((dist / name.rsplit("/", 1)[1]).read_bytes()).hexdigest()
        assert got == sha, name


SITE_HOST = "https://islandtransitdata.org/"


def test_every_link_in_llms_txt_is_a_page_or_a_file_the_site_serves():
    """llms.txt (session 7 of the December 10 plan) points agents at pages
    and data files; each must be a page of PAGES or a file the site copies."""
    spec = importlib.util.spec_from_file_location("site_data", ROOT / "scripts" / "site_data.py")
    site_data = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(site_data)
    served = {f"data/{f}" for f in (*site_data.REQUIRED, *site_data.OPTIONAL)}
    served |= {"data/build.json", "data/explore/index.json"}
    links = check_site.llms_links((ROOT / "site" / "llms.txt").read_text(encoding="utf-8"))
    assert len(links) >= 10
    own = [u.removeprefix(SITE_HOST).split("#")[0] for u in links if u.startswith(SITE_HOST)]
    assert own, "llms.txt names none of the site's own pages"
    for path in own:
        assert path.removesuffix(".html") in check_site.PAGES or path in served, path


def test_llms_txt_follows_the_format():
    """An H1 first, then a blockquote summary (llmstxt.org)."""
    lines = (ROOT / "site" / "llms.txt").read_text(encoding="utf-8").splitlines()
    assert lines[0].startswith("# ")
    assert next(x for x in lines[1:] if x.strip()).startswith("> ")


def test_a_link_in_llms_txt_to_a_missing_file_or_heading_is_caught(site):
    (site / "limits.html").write_text('<h2 id="corrections">x</h2>')
    (site / "llms.txt").write_text(
        "# T\n\n> s\n\n"
        f"- [a]({SITE_HOST}limits.html#corrections): ok\n"
        f"- [b]({SITE_HOST}data/nothing.json): missing\n"
        f"- [c]({SITE_HOST}limits.html#gone): no such heading\n"
        "- [d](https://github.com/x/y): elsewhere, not checked\n"
    )
    found = check_site.llms_problems(site)
    assert found == [
        "llms.txt: data/nothing.json is not in the site",
        "llms.txt: limits.html has no heading #gone",
    ]


def test_a_closed_month_needs_its_report_page(site):
    reports = site / "data" / "reports"
    reports.mkdir()
    (reports / "index.json").write_text(json.dumps([{"month": "2026-11"}]))
    assert "missing report-2026-11.html" in check_site.problems(site)
    (site / "report-2026-11.html").write_text(PAGE.format(name="report-2026-11", extra=""))
    assert check_site.problems(site) == []


def test_the_docs_search_must_cover_every_docs_page_and_open_real_headings(site):
    """DUE-56: a result that opens no heading, or a docs page with no entry."""
    index = [{"page": "Methods", "title": "Gone", "href": "methods.html#gone", "text": ""}]
    (site / "docs-search.json").write_text(json.dumps({"items": index}))
    found = check_site.problems(site)
    assert "docs-search.json: methods.html has no heading #gone" in found
    assert "docs-search.json: no entry for glossary.html" in found
    (site / "docs-search.json").write_text("[]")
    assert "docs-search.json is not an index of items" in check_site.problems(site)
