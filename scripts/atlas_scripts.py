"""The Replay view's own scripts and stylesheet as the site serves them:
without their comments.

The view's code (site/atlas/*.js) is written to be read: about a third of
it is comment. A reader's browser gets no use from that third, and the view
has a budget for what it loads on its first opening (tests/site/
atlas-flat.spec.mjs: 60 KB of script for a trip story on the flat map, 350 KB
in all on a phone). So the built site serves each of these files with its
comment-only lines taken out, and nothing else changed: every other line is
kept byte for byte, in its place.

    python scripts/atlas_scripts.py site/_site           rewrite the built files
    python scripts/atlas_scripts.py site/_site --check   only compare; exit 1 if one differs

Run after every `quarto render` (scripts/test_site.sh, .github/workflows/
pages.yml). scripts/check_site.py fails a site whose files are not exactly
what this makes of the repository's, so a site built without this step, or
with a file edited after it, is not deployed.

What counts as a comment line: a line whose first characters, after spaces,
are "//", in code. A line inside a template literal (the 3D scene's shader
text spans lines) is never touched. `served` reads each line as a scanner
does: it knows a quoted string, a template literal with its ${...} parts, a
line comment and a block comment, so a backtick inside a quoted string or a
comment does not count. It does not know a regular expression from a
division. That is why it is not the judge of its own work: after every build
tests/site/atlas-equal.mjs reads the repository's file and the served file
with a real parser (esbuild, the pinned version) and fails the build unless
the two are the same program (scripts/test_site.sh runs it in every mode,
so the site tests and the Pages job both have it). `served` also refuses a
file that ends inside a template literal. Block comments and comments at
the end of a line of code stay. A comment line that carries a notice
(a license, a copyright) stays too.

The stylesheet (site/atlas/atlas.css) has its own budget (12 KB, tests/site/
atlas.spec.mjs). It is served without its comments, which in a stylesheet
are /* ... */ only, and without the lines that are then empty. A "/*" inside
a quoted string is not a comment and is kept (`served_css` reads strings).
"""

from __future__ import annotations

import gzip
import re
import sys
from pathlib import Path

SOURCE = Path(__file__).resolve().parent.parent / "site"
FILES = (
    "atlas/atlas.js",
    "atlas/host.js",
    "atlas/relief.js",
    "atlas/scene.js",
    "atlas/labels.js",
    "atlas/project.js",
    # The island network of the Overview and Routes, and the street map that
    # both pages load with it: the same step keeps those pages in their budget.
    "atlas/network.js",
    "map.js",
    "scorecard.js",
    # The first screen of Routes, and the helpers that every page loads.
    "routes-screen.js",
    "lib.js",
    # The charts of every page that draws one.
    "charts.js",
    "atlas/timeline.js",
    "atlas/summary.js",
    # The stop-record reader (Service Atlas P2, F1), the Pacific clock of the
    # page's labels, and the record view behind the page's switch (F2).
    "atlas/record-reader.js",
    "atlas/record-io.js",
    "atlas/record-nav.js",
    "atlas/record-view.js",
    "atlas/about.js",
)


# A comment that must reach the reader's browser with the code.
NOTICE = re.compile(r"@license|@preserve|copyright|\(c\)|spdx-license", re.IGNORECASE)


def scan(line: str, stack: list[str]) -> None:
    """Read one line of JavaScript and update `stack`: what the next line
    starts inside. "`" is the text of a template literal, "{" an expression
    inside its ${...} (or a brace inside that expression), "*" a block
    comment. A quoted string ends with its line."""
    i, n, quote = 0, len(line), ""
    while i < n:
        c, two = line[i], line[i : i + 2]
        top = stack[-1] if stack else ""
        if top == "*":
            end = line.find("*/", i)
            if end < 0:
                return
            stack.pop()
            i = end + 2
        elif top == "`":
            if c == "\\":
                i += 2
            elif c == "`":
                stack.pop()
                i += 1
            elif two == "${":
                stack.append("{")
                i += 2
            else:
                i += 1
        elif quote:
            if c == "\\":
                i += 2
            else:
                quote = "" if c == quote else quote
                i += 1
        elif two == "//":
            return
        elif two == "/*":
            stack.append("*")
            i += 2
        else:
            if c in "'\"":
                quote = c
            elif c == "`":
                stack.append("`")
            elif c == "{" and top == "{":
                stack.append("{")
            elif c == "}" and top == "{":
                stack.pop()
            i += 1


def served(text: str) -> str:
    """`text` without its comment-only lines. Idempotent."""
    out: list[str] = []
    stack: list[str] = []
    for line in text.split("\n"):
        # In code (not in a template's text, not in a block comment): a line
        # that is only a comment goes, unless it carries a notice.
        code = not stack or stack[-1] == "{"
        if code and line.lstrip().startswith("//") and not NOTICE.search(line):
            continue
        out.append(line)
        scan(line, stack)
    if stack:
        raise ValueError("the file ends inside a template literal or a block comment")
    return "\n".join(out)


STYLES = (
    "atlas/atlas.css",
    "atlas/summary.css",
    "atlas/record.css",
    "atlas/about.css",
    "atlas/lost.css",
)
HOW = "run scripts/atlas_scripts.py after the render"


def served_css(text: str) -> str:
    """A stylesheet without its comments and without empty lines. Idempotent."""
    out: list[str] = []
    i, quote = 0, ""
    while i < len(text):
        c = text[i]
        if quote:
            out.append(c)
            if c == "\\" and i + 1 < len(text):
                out.append(text[i + 1])
                i += 1
            elif c == quote:
                quote = ""
        elif c in "\"'":
            quote = c
            out.append(c)
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            if end < 0:
                raise ValueError("a comment of the stylesheet does not end")
            i = end + 1
        else:
            out.append(c)
        i += 1
    if quote:
        raise ValueError("a string of the stylesheet does not end")
    return "\n".join(line.rstrip() for line in "".join(out).split("\n") if line.strip()) + "\n"


def as_served(name: str, text: str) -> str:
    return served_css(text) if name in STYLES else served(text)


def problems(site: Path, source: Path = SOURCE) -> list[str]:
    """What is wrong with the built copies: each must be exactly what this
    file makes of the repository's file."""
    out = []
    for name in (*FILES, *STYLES):
        built, mine = site / name, source / name
        if not built.exists() or not mine.exists():
            continue  # a missing file is reported by scripts/check_site.py
        if built.read_text(encoding="utf-8") != as_served(name, mine.read_text(encoding="utf-8")):
            out.append(f"{name} is not the repository's file without its comments ({HOW})")
    return out


def main(argv: list[str]) -> int:
    if not argv or argv[0].startswith("-"):
        print(__doc__, file=sys.stderr)
        return 2
    site = Path(argv[0])
    if "--check" in argv[1:]:
        found = problems(site)
        for p in found:
            print(p, file=sys.stderr)
        print(f"atlas scripts: {len(found)} problems")
        return 1 if found else 0
    before = after = 0
    for name in (*FILES, *STYLES):
        text = (SOURCE / name).read_text(encoding="utf-8")
        out = as_served(name, text)
        (site / name).write_text(out, encoding="utf-8")
        before += len(gzip.compress(text.encode("utf-8"), 9))
        after += len(gzip.compress(out.encode("utf-8"), 9))
    n = len(FILES) + len(STYLES)
    print(f"atlas scripts: {n} files without their comments, {before:,} to {after:,} bytes (gzip)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
