"""Build the search index of the Data & Docs pages (DUE-56).

Usage: python scripts/docs_search.py site/_site

Reads the eight rendered data and docs pages and writes ``docs-search.json``
next to them: one entry for each page and one for each section with an id
(``h2`` and ``h3``), with the section's plain text. Code blocks (the pages'
hidden scripts and the download examples) and the search box itself are left
out. The search box under the
tabs (``site/docs-search.js``) loads it on first use only. The output depends
only on the rendered pages, so two builds of the same site write the same
bytes.
"""

from __future__ import annotations

import html
import json
import re
import sys
from pathlib import Path

# The pages, in the order of their tabs (site/_docs-nav.qmd), with the name
# each result shows.
PAGES = (
    ("quality", "Data quality"),
    ("predictions", "Predictions"),
    ("explore", "Explore"),
    ("data", "Download data"),
    ("methods", "Methods"),
    ("limits", "Limits"),
    ("codebook", "Codebook"),
    ("glossary", "Glossary"),
)
OUT = "docs-search.json"
# The most text kept for one section: enough to match its words, small
# enough that the index stays a quick download.
MAX_TEXT = 3000

HEADING = re.compile(
    r"<h([23])\b([^>]*)>(.*?)</h\1>",
    re.S | re.I,
)
ANCHOR = re.compile(r'\b(?:id|data-anchor-id)="([^"]+)"')
DROP = re.compile(
    r"<(script|style|nav|svg|template|button|label|pre)\b.*?</\1>|<!--.*?-->",
    re.S | re.I,
)


def plain(fragment: str) -> str:
    """The text of an HTML fragment on one line."""
    text = re.sub(r"<[^>]+>", " ", DROP.sub(" ", fragment))
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def main_part(page: str) -> str:
    start = page.find("<main")
    end = page.rfind("</main>")
    return page[start:end] if start >= 0 and end > start else ""


def entries(name: str, label: str, page: str) -> list[dict[str, str]]:
    body = DROP.sub(" ", main_part(page))
    heads = list(HEADING.finditer(body))
    first = heads[0].start() if heads else len(body)
    top = plain(body[:first])[:MAX_TEXT]
    out = [{"page": label, "title": label, "href": f"{name}.html", "text": top}]
    for k, m in enumerate(heads):
        anchor = ANCHOR.search(m.group(2))
        if anchor is None:
            continue
        end = heads[k + 1].start() if k + 1 < len(heads) else len(body)
        title = plain(m.group(3))
        if not title:
            continue
        out.append({
            "page": label,
            "title": title,
            "href": f"{name}.html#{anchor.group(1)}",
            "text": plain(body[m.end() : end])[:MAX_TEXT],
        })  # fmt: skip
    return out


def build(site: Path) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for name, label in PAGES:
        path = site / f"{name}.html"
        if not path.exists():
            raise SystemExit(f"docs_search: {path} is missing; render the site first")
        out += entries(name, label, path.read_text(encoding="utf-8"))
    return out


def write(site: Path) -> Path:
    path = site / OUT
    items = build(site)
    path.write_text(
        json.dumps({"items": items}, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    return path


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    done = write(Path(sys.argv[1]))
    print(f"docs_search: wrote {done} ({done.stat().st_size:,} bytes)")
