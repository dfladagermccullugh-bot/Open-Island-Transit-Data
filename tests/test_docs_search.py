"""The docs search index (scripts/docs_search.py, DUE-56)."""

import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("docs_search", ROOT / "scripts" / "docs_search.py")
assert spec and spec.loader
docs_search = importlib.util.module_from_spec(spec)
spec.loader.exec_module(docs_search)

PAGE = """<html><body><nav class="docs-nav"><a href="x.html">Tab</a></nav>
<main><div class="docs-bar"><label for="q">Search the data and docs pages</label></div>
<h1>Methods</h1><p>How it is done &amp; why.</p>
<div class="cell hidden"><pre class="sourceCode js">
<code>import {csv} from "./lib.js"</code></pre></div>
<section id="on-time" class="level2">
<h2 class="anchored" data-anchor-id="on-time">On-time <em>window</em></h2>
<p>1 minute early to 5 minutes late.</p><script>var hidden = 1;</script>
<section id="sub" class="level3"><h3 id="sub">Timepoints</h3>
<p>Printed stops.</p></section></section>
<h2>No id here</h2><p>Kept with nothing.</p>
</main><footer>Footer text</footer></body></html>"""


@pytest.fixture
def site(tmp_path: Path) -> Path:
    for name, _ in docs_search.PAGES:
        (tmp_path / f"{name}.html").write_text(PAGE, encoding="utf-8")
    return tmp_path


def test_one_entry_per_page_and_per_section_with_an_id(site):
    items = docs_search.build(site)
    methods = [i for i in items if i["href"].startswith("methods.html")]
    assert [i["href"] for i in methods] == [
        "methods.html",
        "methods.html#on-time",
        "methods.html#sub",
    ]
    assert [i["title"] for i in methods] == ["Methods", "On-time window", "Timepoints"]
    assert methods[0]["text"] == "Methods How it is done & why."
    assert methods[1]["text"] == "1 minute early to 5 minutes late."
    assert {i["page"] for i in methods} == {"Methods"}


def test_code_scripts_tabs_search_box_and_footer_are_left_out(site):
    text = " ".join(i["text"] for i in docs_search.build(site))
    for left_out in ("import", "hidden = 1", "Tab", "Search the data", "Footer"):
        assert left_out not in text


def test_two_builds_write_the_same_bytes(site):
    first = docs_search.write(site).read_bytes()
    assert docs_search.write(site).read_bytes() == first
    assert len(json.loads(first)["items"]) == 3 * len(docs_search.PAGES)


def test_a_missing_page_stops_the_build(site):
    (site / "glossary.html").unlink()
    with pytest.raises(SystemExit, match=r"glossary\.html is missing"):
        docs_search.build(site)


def test_the_pages_are_the_docs_tabs():
    check = importlib.util.spec_from_file_location("check_site", ROOT / "scripts" / "check_site.py")
    assert check and check.loader
    module = importlib.util.module_from_spec(check)
    check.loader.exec_module(module)
    assert [name for name, _ in docs_search.PAGES] == list(module.DOCS_PAGES)
