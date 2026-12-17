"""No page needs a Markdown library from another server.

Quarto's Observable runtime draws a hidden note for every `import` cell with
the cell-language function `md`. The built-in `md` loads two libraries from
cdn.jsdelivr.net on first use. Each page with cells therefore defines a plain
`md` of its own, which puts the note's text in a `<span>`.

That is safe only while no page writes real Markdown in a cell: a page that
did would show its Markdown as plain text. These tests fail before that can
happen without notice. The browser tests check the other half: no page asks
another server for a script (tests/site/behavior.spec.mjs, "weight").
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

SITE = Path(__file__).resolve().parent.parent / "site"
STUB = (
    'md = (s, ...v) => Object.assign(document.createElement("span"), '
    "{textContent: String.raw(s, ...v)})"
)
CELL = re.compile(r"^```\{ojs\}\n(.*?)^```", re.M | re.S)


def pages() -> list[Path]:
    return sorted(p for p in SITE.glob("*.qmd") if "```{ojs}" in p.read_text())


def test_there_are_pages_with_cells() -> None:
    assert len(pages()) >= 11


@pytest.mark.parametrize("page", pages(), ids=lambda p: p.name)
def test_a_page_with_cells_defines_the_plain_note_before_its_first_import(page: Path) -> None:
    cells = "\n".join(CELL.findall(page.read_text()))
    assert cells.count(STUB) == 1, "one plain `md` in each page with cells"
    first_import = re.search(r"^import \{", cells, re.M)
    assert first_import is not None
    assert cells.index(STUB) < first_import.start()


@pytest.mark.parametrize("page", pages(), ids=lambda p: p.name)
def test_no_cell_writes_markdown(page: Path) -> None:
    for cell in CELL.findall(page.read_text()):
        lines = [line for line in cell.splitlines() if not line.lstrip().startswith("//")]
        code = "\n".join(lines).replace(STUB, "")
        # The plain note would show real Markdown as text.
        assert not re.search(r"(?<![\w.$])md\s*[`(]", code), "a cell uses `md`"
        # `tex` loads a library from another server.
        assert not re.search(r"(?<![\w.$])tex\s*[`(.]", code), "a cell uses `tex`"


def test_included_files_have_no_cells() -> None:
    # A cell in an included file would be on a page this list does not see.
    for part in SITE.glob("_*.qmd"):
        assert "```{ojs}" not in part.read_text(), part.name
