"""scripts/site_reports.py: one site page for each closed month's report."""

import importlib.util
import json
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
