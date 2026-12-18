"""The Replay view's scripts as served (scripts/atlas_scripts.py): the same
code without its comment lines."""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import atlas_scripts  # noqa: E402


def test_only_comment_lines_go_and_every_other_line_stays_in_place() -> None:
    text = "\n".join(
        [
            "// The top.",
            "const a = 1;  // kept: it follows code",
            "  // indented",
            "const url = 'https://example.org/x';",
            "/* a block",
            "   // inside a block comment: also only a comment */",
            "const b = `one line ${a}`;",
            "",
            "export {a, b};",
        ]
    )
    assert atlas_scripts.served(text).split("\n") == [
        "const a = 1;  // kept: it follows code",
        "const url = 'https://example.org/x';",
        "/* a block",
        "const b = `one line ${a}`;",
        "",
        "export {a, b};",
    ]


def test_a_line_inside_a_template_literal_is_never_touched() -> None:
    shader = "const shader = `\n// a comment in the shader's own language\nvoid main() {}\n`;\n"
    assert atlas_scripts.served(shader + "// after\nconst x = 2;") == shader + "const x = 2;"


def test_it_is_idempotent_and_refuses_unpaired_backticks() -> None:
    for name in atlas_scripts.FILES:
        once = atlas_scripts.served((ROOT / "site" / name).read_text(encoding="utf-8"))
        assert atlas_scripts.served(once) == once, name
    with pytest.raises(ValueError):
        atlas_scripts.served("const a = `never closed;\n// x")


@pytest.mark.parametrize("name", atlas_scripts.FILES)
def test_each_file_keeps_its_code(name: str) -> None:
    """What goes is comment and nothing else: every line that goes starts with
    "//", no line that stays is changed, and the lines that stay are in order."""
    text = (ROOT / "site" / name).read_text(encoding="utf-8")
    out = atlas_scripts.served(text)
    kept = iter(out.split("\n"))
    gone = []
    nxt = next(kept, None)
    for line in text.split("\n"):
        if line == nxt:
            nxt = next(kept, None)
        else:
            gone.append(line)
    assert nxt is None, f"{name}: a line of the served file is not a line of the source, in order"
    assert gone, f"{name} has comment lines"
    assert all(line.lstrip().startswith("//") for line in gone), name
    # A backtick on a code line always opens or closes a template literal in
    # these files: none stands in a plain string or in a comment at a line's end.
    for i, line in enumerate(text.split("\n"), 1):
        code = line.split("//")[0] if "://" not in line else line
        for quote in ("'", '"'):
            for part in code.split(quote)[1::2]:
                assert "`" not in part, f"{name}:{i} has a backtick inside a plain string"


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")
@pytest.mark.parametrize("name", atlas_scripts.FILES)
def test_each_served_file_is_a_module_that_parses(name: str, tmp_path: Path) -> None:
    out = tmp_path / "served.mjs"
    source = (ROOT / "site" / name).read_text(encoding="utf-8")
    out.write_text(atlas_scripts.served(source), encoding="utf-8")
    done = subprocess.run(
        ["node", "--check", str(out)], capture_output=True, text=True, check=False
    )
    assert done.returncode == 0, done.stderr


def test_the_stylesheet_loses_its_comments_and_nothing_else() -> None:
    text = """/* The top,
   on two lines. */
.a { color: red; } /* after a rule */

.b::after { content: "/* not a comment */"; }
.c { background: url('x/*y*/z.png'); }
"""
    assert (
        atlas_scripts.served_css(text)
        == """.a { color: red; }
.b::after { content: "/* not a comment */"; }
.c { background: url('x/*y*/z.png'); }
"""
    )
    with pytest.raises(ValueError):
        atlas_scripts.served_css(".a { color: red; } /* never closed")
    css = (ROOT / "site" / "atlas" / "atlas.css").read_text(encoding="utf-8")
    out = atlas_scripts.served_css(css)
    assert atlas_scripts.served_css(out) == out
    assert "/*" not in out

    # Every rule is still there, in order: the text between comments is the
    # same, spaces at line ends aside.
    def squeeze(s: str) -> str:
        return " ".join(s.split())

    assert squeeze(out) == squeeze(re.sub(r"/\*.*?\*/", "", css, flags=re.S))
    assert out.count("{") == css.count("{") and out.count("}") == css.count("}")


def test_the_site_check_fails_a_built_file_that_is_not_the_served_one(tmp_path: Path) -> None:
    site = tmp_path / "site"
    (site / "atlas").mkdir(parents=True)
    for name in (*atlas_scripts.FILES, *atlas_scripts.STYLES):
        text = (ROOT / "site" / name).read_text(encoding="utf-8")
        (site / name).write_text(atlas_scripts.as_served(name, text), encoding="utf-8")
    assert atlas_scripts.problems(site) == []
    # Built without the step: the repository's own file, comments and all.
    shutil.copy(ROOT / "site" / "atlas" / "host.js", site / "atlas" / "host.js")
    assert atlas_scripts.problems(site) == [
        f"atlas/host.js is not the repository's file without its comments ({atlas_scripts.HOW})"
    ]
    # Edited after the step.
    host = (ROOT / "site" / "atlas" / "host.js").read_text(encoding="utf-8")
    (site / "atlas" / "host.js").write_text(
        atlas_scripts.served(host) + "\nalert(1);", encoding="utf-8"
    )
    assert len(atlas_scripts.problems(site)) == 1
