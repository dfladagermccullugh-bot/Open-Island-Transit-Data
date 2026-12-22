"""Write one site page for each closed month's report.

    python scripts/site_reports.py site

Reads ``<site>/data/reports/index.json`` and ``<site>/data/reports/<month>.md``
(copied there by ``scripts/site_data.py``, or from the test fixture) and
writes ``<site>/report-<month>.qmd`` for Quarto to render. The pages sit
at the site's top level, beside the others, so that the shared header,
footer and scripts, which use relative addresses, work unchanged. The report's top
heading becomes the page title; the rest of the report is kept as written by
``pipeline/monthly.py``. The pages are made at every build and are not in
git (``.gitignore``), like the rest of Quarto's input from the data. Old
pages are removed first, so a page never outlives its report. The Download
page's table of monthly reports links to these pages.
"""

from __future__ import annotations

import json
import re
import sys
from datetime import date
from pathlib import Path

MONTH = re.compile(r"\d{4}-\d{2}")


# The reports hold no HTML, Quarto shortcode or citation of their own, so any
# "<", "{{" or "@" in one came from outside (a route name) and is shown as
# text. ``pipeline/monthly.py`` (``md_cell``) escapes route names first; this
# is a second guard for the page (DUE-39).
_INERT = {"<": "&lt;", ">": "&gt;", "@": "&#64;"}


def inert(line: str) -> str:
    """``line`` with HTML, shortcodes and citations turned to plain text.
    A ">" that opens a line is kept (Markdown's quote); none is written now."""
    lead = len(line) - len(line.lstrip(">"))
    body = "".join(_INERT.get(c, c) for c in line[lead:])
    return line[:lead] + body.replace("{{", "&#123;&#123;").replace("}}", "&#125;&#125;")


def page(month: str, report: str) -> str:
    """The ``.qmd`` text of one month's page."""
    lines = [inert(line) for line in report.splitlines()]
    title = f"Monthly report: {month}"
    if lines and lines[0].startswith("# "):
        title, lines = lines[0][2:].strip(), lines[1:]
    named = date.fromisoformat(f"{month}-01").strftime("%B %Y")
    description = (
        f"Island Transit's real-time feeds in {named}: collection, trip coverage, "
        "on-time departures at timepoints, and the archived files."
    )
    head = [
        "---",
        f"pagetitle: {json.dumps(title)}",
        f"description: {json.dumps(description)}",
        "---",
    ]
    # In the frame of the data and docs pages (site/_docs-nav.qmd), as a page
    # under Download data; the report's own heading follows the list of links.
    opening = [
        "{{< include _docs-nav.qmd >}}",
        "",
        "[Monthly report]{.eyebrow .doc-eyebrow}",
        "",
        f"# {title} {{.doc-title}}",
        "",
        "[All monthly reports](data.qmd#monthly-reports)",
    ]
    return "\n".join([*head, "", *opening, *boxed(lines)]).rstrip("\n") + "\n"


def boxed(lines: list[str]) -> list[str]:
    """Each Markdown table inside a box that scrolls sideways on a phone and
    takes keyboard focus, named by the heading above it (axe's rule
    ``scrollable-region-focusable``; ``.report-table`` in
    ``site/_components.scss``)."""
    out: list[str] = []
    heading = "Table"
    inside = False
    for line in lines:
        is_row = line.startswith("|")
        if line.startswith("## "):
            heading = line[3:].strip()
        if is_row and not inside:
            label = heading.replace('"', "'")
            out += [f'::: {{.report-table tabindex="0" role="region" aria-label="{label}"}}']
            inside = True
        elif not is_row and inside:
            out.append(":::")
            inside = False
        out.append(line)
    if inside:
        out.append(":::")
    return out


def write(site: Path) -> list[str]:
    """Write the pages; returns the months written, oldest first."""
    for old in site.glob("report-*.qmd"):
        old.unlink()
    data = site / "data" / "reports"
    index = data / "index.json"
    entries = json.loads(index.read_text(encoding="utf-8")) if index.exists() else []
    written = []
    months = {str(e.get("month")) for e in entries if isinstance(e, dict)}
    for month in sorted(m for m in months if MONTH.fullmatch(m)):
        report = data / f"{month}.md"
        if not report.exists():
            continue
        text = page(month, report.read_text(encoding="utf-8"))
        (site / f"report-{month}.qmd").write_text(text, encoding="utf-8")
        written.append(month)
    return written


def main() -> int:
    months = write(Path(sys.argv[1]))
    print(f"{len(months)} monthly report pages" + (f": {', '.join(months)}" if months else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
