"""Write one site page for each closed month's report.

    python scripts/site_reports.py site

Reads ``<site>/data/reports/index.json`` and ``<site>/data/reports/<month>.md``
(copied there by ``scripts/site_data.py``, or from the test fixture) and
writes ``<site>/report-<month>.qmd`` for Quarto to render. The pages sit
at the site's top level, beside the others, so that the shared header,
footer and scripts, which use relative addresses, work unchanged. The report's top
heading becomes the page title; the rest of the report is kept as written by
``pipeline/monthly.py``. Over it stands a first screen (Figma 31:361): the days
archived as a strip and each feed's requests, read from the report's own lines
(``month_facts``); a report written another way gets no first screen, only its
text. The pages are made at every build and are not in
git (``.gitignore``), like the rest of Quarto's input from the data. Old
pages are removed first, so a page never outlives its report. The Download
page's table of monthly reports links to these pages.
"""

from __future__ import annotations

import json
import re
import sys
from calendar import monthrange
from datetime import date, datetime
from html import escape
from pathlib import Path
from typing import Any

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


DAY = r"[A-Z][a-z]+ \d{1,2}, \d{4}"
SPAN = re.compile(rf"Service days ({DAY}) to ({DAY}): (\d+) archived of (\d+) in the month\.")
MISSING = re.compile(rf"Missing days: (none|{DAY}(?:; {DAY})*)\.")
CLOSED = re.compile(rf"Days with no service .*: ({DAY}(?:; {DAY})*)\.")
PARTIAL = re.compile(
    rf"Partial day: ({DAY}), collection from (.+?) \((\d[\d,]*) "
    r"scheduled trips ended before that\)\."
)
FEED = re.compile(r"\| (\w+) \| ([\d,]+) \| ([\d,]+) \| ([\d.]+%) \|.*")
FEED_NAMES = {
    "vehiclePositions": "Bus positions",
    "tripUpdates": "Trip updates",
    "serviceAlerts": "Service alerts",
}


def _day(text: str) -> date:
    return datetime.strptime(text, "%B %d, %Y").date()


def _days(text: str) -> list[date]:
    return [_day(t) for t in text.split("; ")]


def month_facts(month: str, lines: list[str]) -> dict[str, Any] | None:
    """What the report says of its days and feeds, or None when its lines are
    not the ones this page knows, or do not agree with each other."""
    try:
        return _facts(month, lines)
    except ValueError:  # a day that no calendar has
        return None


def _facts(month: str, lines: list[str]) -> dict[str, Any] | None:
    span = next((m for line in lines if (m := SPAN.fullmatch(line))), None)
    gone = next((m for line in lines if (m := MISSING.fullmatch(line))), None)
    # Only the collection table: the routes' table below has rows of the same shape.
    if "## Collection" not in lines or "## Coverage" not in lines:
        return None
    table = lines[lines.index("## Collection") : lines.index("## Coverage")]
    feeds = [m.groups() for line in table if (m := FEED.fullmatch(line))]
    # Every row under the header and its rule must be read: a feed without a
    # share ("n/a") would otherwise be left out without a word.
    if span is None or gone is None or not feeds:
        return None
    if len(feeds) != sum(line.startswith("|") for line in table) - 2:
        return None
    first, last, n, size = _day(span[1]), _day(span[2]), int(span[3]), int(span[4])
    missing = [] if gone[1] == "none" else _days(gone[1])
    closed = [d for line in lines if (m := CLOSED.fullmatch(line)) for d in _days(m[1])]
    partial = [
        (_day(m[1]), m[2], m[3]) for line in lines if (m := PARTIAL.fullmatch(line)) is not None
    ]
    inside = [d for d in missing if first <= d <= last]
    if {first.strftime("%Y-%m"), last.strftime("%Y-%m")} != {month}:
        return None
    if size != monthrange(first.year, first.month)[1]:
        return None
    if (last - first).days + 1 - len(inside) != n:
        return None
    return {
        "first": first, "last": last, "archived": n, "size": size, "missing": missing,
        "closed": closed, "partial": partial, "feeds": feeds,
    }  # fmt: skip


def _short(d: date) -> str:
    return f"{d.strftime('%b')} {d.day}"


def _listed(days: list[date]) -> str:
    names = [_short(d) for d in days]
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def first_screen(facts: dict[str, Any]) -> list[str]:
    """The strip of days, a sentence that says what it shows, and the feeds."""
    first, last, missing = facts["first"], facts["last"], facts["missing"]
    partial = {d for d, _, _ in facts["partial"]}
    cells = []
    for n in range(1, facts["size"] + 1):
        d = first.replace(day=n)
        kind = (
            "gap" if d in missing else "off" if not first <= d <= last
            else "part" if d in partial else "closed" if d in facts["closed"] else "kept"
        )  # fmt: skip
        cells.append(f'<span class="{kind}"></span>')
    said = [
        f"Collection began {_short(d)} at {escape(at)}, after {n} scheduled trips had ended."
        if d == first
        else f"{_short(d)} was collected in part, from {escape(at)}; "
        f"{n} scheduled trips had ended by then."
        for d, at, n in facts["partial"]
    ]
    if facts["closed"]:
        said.append(f"{_listed(facts['closed'])} had no service.")
    said.append(
        f"{_listed(missing)} {'is' if len(missing) == 1 else 'are'} missing."
        if missing
        else f"No dates were missing from {_short(first)} to {_short(last)}."
    )
    marks = sorted({1, first.day, facts["size"]})
    ticks = "".join(f'<span style="grid-column:{n}">{n}</span>' for n in marks)
    rows = "".join(
        f'<li><strong>{FEED_NAMES.get(feed, feed)}</strong><span class="report-share">{share}'
        f'</span><span class="report-asked">{ok} of {asked} requests succeeded</span></li>'
        for feed, asked, ok, share in facts["feeds"]
    )
    grid = f"--days:{facts['size']}"
    return [
        "```{=html}",
        '<div class="report-days">',
        f'<p class="report-count"><strong>{facts["archived"]} of {facts["size"]}</strong> '
        "<span>days archived</span></p>",
        f'<div class="report-strip" aria-hidden="true" style="{grid}">{"".join(cells)}</div>',
        f'<div class="report-ticks" aria-hidden="true" style="{grid}">{ticks}</div>',
        f'<p class="report-said">{" ".join(said)}</p>',
        "</div>",
        "```",
        "",
        "## Collection",
        "",
        "```{=html}",
        f'<ul class="report-feeds">{rows}</ul>',
        '<details class="fold-box"><summary><span>Daily collection details</span></summary>',
        "```",
    ]


def page(month: str, report: str) -> str:
    """The ``.qmd`` text of one month's page."""
    facts = month_facts(month, report.splitlines())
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
        f"[Monthly report / {month[:4]}]{{.eyebrow .doc-eyebrow}}",
        "",
        # The month alone, as in the frame; the report's own heading stays the
        # browser's title, and its address inside the page still works.
        f"# {named} []{{#{anchor(title)}}} {{.doc-title}}"
        if facts
        else f"# {title} {{.doc-title}}",
        "",
        '[All monthly reports[→]{aria-hidden="true"}](data.qmd#monthly-reports){.report-all}',
        "",
    ]
    if facts:
        # The report's own opening lines and its table go in the fold.
        at, end = lines.index("## Collection"), lines.index("## Coverage")
        ways = [
            "```{=html}", "</details>", "```", "",
            '[Trip coverage[→]{aria-hidden="true"}](#coverage){.report-all}', "",
        ]  # fmt: skip
        fold = [line for line in lines[:at] if line] + [""] + lines[at + 1 : end]
        lines = [*first_screen(facts), "", *fold, *ways, *lines[end:]]
    return "\n".join([*head, "", *opening, *boxed(lines)]).rstrip("\n") + "\n"


def anchor(title: str) -> str:
    """The address that Quarto gives a heading of these words."""
    return re.sub(r"\s+", "-", re.sub(r"[^\w\s.-]", "", title.lower()).strip())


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
