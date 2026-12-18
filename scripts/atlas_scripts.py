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
are "//", outside a template literal. A line inside a template literal (the
3D scene's shader text spans lines) is never touched. Whether a line is
inside one is told by counting backticks, which is right as long as no
backtick stands in a plain string, a regular expression or a comment on a
line of code; `served` refuses a file that ends inside a template literal,
and tests/test_atlas_scripts.py holds the files to that. Block comments and
comments at the end of a line of code stay: there are few, and taking them
out safely needs a parser.

The stylesheet (site/atlas/atlas.css) has its own budget (12 KB, tests/site/
atlas.spec.mjs). It is served without its comments, which in a stylesheet
are /* ... */ only, and without the lines that are then empty. A "/*" inside
a quoted string is not a comment and is kept (`served_css` reads strings).
"""

from __future__ import annotations

import gzip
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
    "atlas/timeline.js",
)


def served(text: str) -> str:
    """`text` without its comment-only lines. Idempotent."""
    out: list[str] = []
    inside = False
    for line in text.split("\n"):
        if not inside and line.lstrip().startswith("//"):
            continue
        out.append(line)
        if line.count("`") % 2:
            inside = not inside
    if inside:
        raise ValueError("the file ends inside a template literal: its backticks do not pair")
    return "\n".join(out)


STYLES = ("atlas/atlas.css",)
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
