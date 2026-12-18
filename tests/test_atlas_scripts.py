"""The Replay view's scripts as served (scripts/atlas_scripts.py): the same
code without its comment lines.

The step works line by line. What judges it is a parser:
tests/site/atlas-equal.mjs reads the repository's file and the served file
with esbuild and fails unless they are the same program. The last tests
here run that guard on good and on damaged files."""

from __future__ import annotations

import json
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
            "   // inside a block comment: this line ends the comment, so it stays */",
            "const b = `one line ${a}`;",
            "",
            "export {a, b};",
        ]
    )
    # (Before the scanner the line that ends the block comment was taken out,
    # which left the comment open over the code after it.)
    assert atlas_scripts.served(text).split("\n") == [
        "const a = 1;  // kept: it follows code",
        "const url = 'https://example.org/x';",
        "/* a block",
        "   // inside a block comment: this line ends the comment, so it stays */",
        "const b = `one line ${a}`;",
        "",
        "export {a, b};",
    ]


def test_a_line_inside_a_template_literal_is_never_touched() -> None:
    shader = "const shader = `\n// a comment in the shader's own language\nvoid main() {}\n`;\n"
    assert atlas_scripts.served(shader + "// after\nconst x = 2;") == shader + "const x = 2;"


def test_a_backtick_in_a_string_or_a_comment_opens_no_template() -> None:
    """The independent review's case (b2case.py): a quoted backtick before a
    multiline string made the old count take a line of the string for a
    comment, and the served text lost it without a word."""
    text = (
        'const c = "`";\n'
        "const template = `introduction\n"
        "// text inside a string\n"
        "end`;\n"
        'const d = "`";\n'
    )
    assert atlas_scripts.served(text) == text
    for code in (
        "const a = '`';  // one ` here too\n// gone\nconst b = 2;",
        "const a = 1; /* a ` in a block comment */\n// gone\nconst b = 2;",
        'const a = "\\"`";\n// gone\nconst b = 2;',
    ):
        assert "// gone" not in atlas_scripts.served(code), code
        assert atlas_scripts.served(code).count("\n") == 1, code


def test_a_template_inside_a_template_is_followed() -> None:
    text = (
        "const a = `outer ${ok ? `inner\n"
        "// inside the inner template: stays\n"
        "` : {x: `}`}.x} text\n"
        "// inside the outer template: stays\n"
        "`;\n"
        "// code again: goes\n"
        "const b = 1;"
    )
    out = atlas_scripts.served(text)
    assert "inner template: stays" in out and "outer template: stays" in out
    assert "code again" not in out


def test_a_comment_line_with_a_notice_stays() -> None:
    text = "// Copyright 2026 Someone. @license MIT\n// an ordinary comment\nconst a = 1;"
    assert atlas_scripts.served(text) == "// Copyright 2026 Someone. @license MIT\nconst a = 1;"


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


# --- the guard: a parser reads both files (tests/site/atlas-equal.mjs) ----------------

GUARD = ROOT / "tests" / "site" / "atlas-equal.mjs"
needs_parser = pytest.mark.skipif(
    shutil.which("node") is None
    or not (ROOT / "tests" / "site" / "node_modules" / "esbuild").exists(),
    reason="needs Node and the pinned esbuild (npm ci in tests/site)",
)


def built(tmp_path: Path) -> Path:
    site = tmp_path / "site"
    (site / "atlas").mkdir(parents=True)
    for name in (*atlas_scripts.FILES, *atlas_scripts.STYLES):
        text = (ROOT / "site" / name).read_text(encoding="utf-8")
        (site / name).write_text(atlas_scripts.as_served(name, text), encoding="utf-8")
    return site


def guard(site: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["node", str(GUARD), str(site)], capture_output=True, text=True, check=False
    )


@needs_parser
def test_the_guard_passes_the_files_as_the_step_makes_them(tmp_path: Path) -> None:
    done = guard(built(tmp_path))
    assert done.returncode == 0, done.stderr
    n = len(atlas_scripts.FILES) + len(atlas_scripts.STYLES)
    assert f"{n} served files read with the parser (esbuild), 0 problems" in done.stdout


@needs_parser
@pytest.mark.parametrize(
    ("name", "damage", "says"),
    [
        # A line of a multiline string taken for a comment: the fault the review showed.
        ("atlas/scene.js", "template", "not the same program"),
        # A line of code lost.
        ("atlas/atlas.js", "code", "not the same program"),
        # A rule of a stylesheet lost.
        ("atlas/summary.css", "rule", "not the same program"),
        # A file that is no longer a program at all.
        ("atlas/timeline.js", "broken", "does not parse"),
    ],
)
def test_the_guard_fails_a_served_file_that_is_another_program(
    tmp_path: Path, name: str, damage: str, says: str
) -> None:
    site = built(tmp_path)
    text = (site / name).read_text(encoding="utf-8")
    lines = text.split("\n")
    if damage == "template":
        # Take one line out of the text of a template literal that spans lines.
        stack: list[str] = []
        for i, line in enumerate(lines):
            if stack and stack[-1] == "`" and line.strip() and "`" not in line and "${" not in line:
                del lines[i]
                break
            atlas_scripts.scan(line, stack)
        else:
            pytest.fail("no multiline template literal in the file")
        changed = "\n".join(lines)
    elif damage == "code":
        i = next(i for i, line in enumerate(lines) if line.startswith("const clamp"))
        changed = "\n".join(lines[:i] + lines[i + 1 :])
    elif damage == "rule":
        i = next(i for i, line in enumerate(lines) if line.startswith(".atlas-sum-place"))
        changed = "\n".join(lines[:i] + lines[i + 1 :])
    else:
        changed = text + "\n}"
    assert changed != text
    (site / name).write_text(changed, encoding="utf-8")
    done = guard(site)
    assert done.returncode == 1, done.stdout
    assert name in done.stderr and says in done.stderr, done.stderr


@needs_parser
def test_the_guard_wants_a_notice_word_for_word(tmp_path: Path) -> None:
    notice = "// Copyright 2026 Someone, MIT license"
    probe_lines = [
        f"import {{notices, problems}} from {GUARD.as_uri()!r};",
        f"const src = {notice + chr(10) + 'export const a = 1;' + chr(10)!r};",
        "const bare = 'export const a = 1;\\n';",
        "const out = [notices(src, 'x.js'), problems(src, bare, 'x.js')];",
        "out.push(problems(src, src, 'x.js'));",
        "console.log(JSON.stringify(out));",
    ]
    code = "\n".join(probe_lines) + "\n"
    probe = tmp_path / "probe.mjs"
    probe.write_text(code, encoding="utf-8")
    done = subprocess.run(
        ["node", str(probe)], capture_output=True, text=True, check=False, cwd=GUARD.parent
    )
    assert done.returncode == 0, done.stderr
    found, without, with_it = json.loads(done.stdout)
    assert found == ["// Copyright 2026 Someone, MIT license"]
    assert len(without) == 1 and "a notice is missing" in without[0]
    assert with_it == []


def test_the_site_script_runs_the_guard_in_every_mode() -> None:
    """After the site check and before any exit: so `render`, `tests`, the
    default and `smoke` (the Pages job's step before a deploy) all run it."""
    script = (ROOT / "scripts" / "test_site.sh").read_text(encoding="utf-8")
    check = script.index("python scripts/check_site.py site/_site")
    run = script.index("node tests/site/atlas-equal.mjs site/_site")
    assert check < run < script.index('if [ "$what" = "render" ]; then')
    pages = (ROOT / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
    assert "python scripts/atlas_scripts.py site/_site" in pages
    assert "scripts/test_site.sh smoke" in pages
