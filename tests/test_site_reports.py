"""scripts/site_reports.py: one site page for each closed month's report."""

import importlib.util
import json
import re
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "site_reports", Path(__file__).resolve().parents[1] / "scripts" / "site_reports.py"
)
site_reports = importlib.util.module_from_spec(spec)
spec.loader.exec_module(site_reports)

REPORT = """# Island Transit real-time feeds: November 2026

Service days November 19, 2026 to November 30, 2026.

## Collection

| Feed | Uptime |
|---|---:|
| vehiclePositions | 99.83% |
"""


def site(tmp_path, months=("2026-11",), reports=None):
    data = tmp_path / "data" / "reports"
    data.mkdir(parents=True)
    (data / "index.json").write_text(json.dumps([{"month": m} for m in months]))
    for m in months if reports is None else reports:
        (data / f"{m}.md").write_text(REPORT)
    return tmp_path


def test_a_page_for_each_month_with_the_report_heading_as_its_title(tmp_path):
    root = site(tmp_path)
    assert site_reports.write(root) == ["2026-11"]
    page = (root / "report-2026-11.qmd").read_text(encoding="utf-8")
    head, body = page.split("\n---\n", 1)
    assert 'pagetitle: "Island Transit real-time feeds: November 2026"' in head
    assert "description:" in head
    # The report's heading is the page's one title, after the list of links.
    assert body.count("# Island Transit") == 1
    assert body.index("_docs-nav.qmd") < body.index("# Island Transit")
    assert "| vehiclePositions | 99.83% |" in body
    assert "](data.qmd#monthly-reports)" in body


def test_old_pages_are_removed_and_a_month_without_its_report_is_skipped(tmp_path):
    root = site(tmp_path, months=("2026-11", "2026-12"), reports=("2026-11",))
    (root / "report-2026-10.qmd").write_text("old")
    assert site_reports.write(root) == ["2026-11"]
    assert sorted(p.name for p in root.glob("*.qmd")) == ["report-2026-11.qmd"]


def test_no_closed_month_writes_no_page(tmp_path):
    root = site(tmp_path, months=())
    assert site_reports.write(root) == []
    assert list(root.glob("*.qmd")) == []


def test_a_month_name_that_is_not_a_month_is_refused(tmp_path):
    root = site(tmp_path, months=("../x",), reports=())
    assert site_reports.write(root) == []


def test_each_table_scrolls_in_a_labeled_box_that_takes_keyboard_focus(tmp_path):
    """On a phone a wide table scrolls sideways; a reader on a keyboard must
    be able to reach and scroll it (axe: scrollable-region-focusable)."""
    root = site(tmp_path)
    site_reports.write(root)
    body = (root / "report-2026-11.qmd").read_text(encoding="utf-8")
    opening = '::: {.report-table tabindex="0" role="region" aria-label="Collection"}'
    assert opening in body
    after = body.split(opening, 1)[1].lstrip("\n").splitlines()
    assert after[0] == "| Feed | Uptime |"
    assert after[3] == ":::"


def test_markup_in_a_report_shows_as_text_on_the_page(tmp_path):
    """DUE-39: a second guard. Even an unescaped route name cannot add HTML,
    a Quarto shortcode or a citation to the page."""
    root = site(tmp_path)
    bad = "| X<img src=x onerror=alert(1)> {{< include /etc/passwd >}} @cite | 1 |\n"
    (root / "data" / "reports" / "2026-11.md").write_text(REPORT + bad)
    site_reports.write(root)
    body = (root / "report-2026-11.qmd").read_text(encoding="utf-8").split("\n---\n", 1)[1]
    # The page's one shortcode is its own list of links.
    own = "{{< include _docs-nav.qmd >}}"
    assert body.count(own) == 1 and "{{<" not in body.replace(own, "")
    assert "<img" not in body and "@cite" not in body
    assert "&lt;img src=x onerror=alert(1)&gt;" in body
    assert "&#123;&#123;&lt; include" in body
    # The report's own lines are unchanged.
    assert "| vehiclePositions | 99.83% |" in body


# The published report of November 2026, as pipeline/monthly.py wrote it.
NOVEMBER = (
    Path(__file__).resolve().parent / "site" / "fixture" / "data" / "reports" / "2026-11.md"
).read_text(encoding="utf-8")


def strip(page: str) -> list[str]:
    line = next(x for x in page.splitlines() if 'class="report-strip"' in x)
    return re.findall(r'<span class="(\w+)">', line)


def test_the_first_screen_says_what_the_report_says():
    page = site_reports.page("2026-11", NOVEMBER)
    assert "# November 2026 []{#island-transit-real-time-feeds-november-2026}" in page
    assert "<strong>12 of 30</strong>" in page
    assert strip(page) == ["off"] * 18 + ["part"] + ["kept"] * 6 + ["closed"] + ["kept"] * 4
    assert (
        "Collection began Nov 19 at 1:24 PM Pacific, after 180 scheduled trips had ended." in page
    )
    assert "Nov 26 had no service." in page
    assert "No dates were missing from Nov 19 to Nov 30." in page
    # The three feeds and nothing else: a route's on-time row is not a feed.
    assert page.count("requests succeeded") == 3
    assert "49,344 of 49,426 requests succeeded" in page
    # Every line of the report is still on the page, the opening ones in the fold.
    for line in NOVEMBER.splitlines()[1:]:
        assert site_reports.inert(line) in page.splitlines()


def test_missing_days_are_marked_and_named():
    gone = "Missing days: November 21, 2026; November 23, 2026."
    text = NOVEMBER.replace("Missing days: none.", gone)
    text = text.replace("12 archived of 30", "10 archived of 30")
    page = site_reports.page("2026-11", text)
    assert [i + 1 for i, c in enumerate(strip(page)) if c == "gap"] == [21, 23]
    assert "Nov 21 and Nov 23 are missing." in page
    assert "No dates were missing" not in page


def test_a_report_that_does_not_add_up_or_reads_otherwise_gets_no_first_screen():
    for text in (
        NOVEMBER.replace("12 archived of 30", "11 archived of 30"),
        NOVEMBER.replace("Missing days: none.", "Missing: unknown."),
        NOVEMBER.replace("## Coverage", "## Trips"),
        NOVEMBER.replace("November 19, 2026 to", "October 19, 2026 to"),
    ):
        page = site_reports.page("2026-11", text)
        assert "report-strip" not in page
        assert "requests succeeded" not in page
        assert "# Island Transit real-time feeds: November 2026" in page


def test_a_feed_without_a_share_is_never_dropped_from_the_first_screen():
    # A feed that was never due prints "n/a": two feeds in place of three would
    # say, without a word, that the third does not exist.
    row = next(x for x in NOVEMBER.splitlines() if x.startswith("| serviceAlerts |"))
    page = site_reports.page(
        "2026-11", NOVEMBER.replace(row, "| serviceAlerts | 0 | 0 | n/a | n/a |")
    )
    assert "report-strip" not in page
    assert "| serviceAlerts | 0 | 0 | n/a | n/a |" in page


def test_a_day_or_month_length_that_cannot_be_gets_no_first_screen():
    for text in (
        NOVEMBER.replace("12 archived of 30", "12 archived of 31"),
        NOVEMBER.replace("12 archived of 30", "12 archived of 29"),
        NOVEMBER.replace("November 30, 2026: 12", "November 31, 2026: 12"),
    ):
        assert text != NOVEMBER
        assert "report-strip" not in site_reports.page("2026-11", text)
