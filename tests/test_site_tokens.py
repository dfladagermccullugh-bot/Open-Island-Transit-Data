"""The site's colors keep their contrast, and the on-time bands stay apart.

The two theme files (``site/styles.scss`` and ``site/styles-dark.scss``) name
every color the pages use. This test reads the names straight from those
files and checks three promises, so that a later change of palette cannot
quietly break them:

1. Text can be read: every text color has a WCAG contrast of at least 4.5 to 1
   against the surface, the card and the panel.
2. Marks can be seen: every color that carries meaning in a chart or on the
   map has at least 3 to 1 against the same backgrounds (WCAG 1.4.11).
3. The four on-time bands can be told apart by readers with the three common
   kinds of color blindness. The bands also differ in shape, but the colors
   alone should not collapse into one.
"""

import itertools
import re
from pathlib import Path

import pytest

SITE = Path(__file__).resolve().parents[1] / "site"
THEMES = {"light": SITE / "styles.scss", "dark": SITE / "styles-dark.scss"}
BACKGROUNDS = ("surface", "card", "panel")
TEXT = ("text-primary", "text-secondary", "text-muted", "link")
MARKS = ("series-1", "rule", "range", "focus", "status-good", "status-warning",
         "status-critical", "status-none")  # fmt: skip
BANDS = ("status-good", "status-warning", "status-critical", "status-none")
# The least difference (CIE76) between any two bands under simulated color
# blindness. About 10 is where two colors side by side start to look alike.
MIN_BAND_DISTANCE = 15

# How colors appear with no working L, M or S cones (Machado, Oliveira and
# Fernandes, 2009, severity 1.0), applied to linear RGB.
VISION = {
    "protanopia": ((0.152286, 1.052583, -0.204868), (0.114503, 0.786281, 0.099216),
                   (-0.003882, -0.048116, 1.051998)),
    "deuteranopia": ((0.367322, 0.860646, -0.227968), (0.280085, 0.672501, 0.047413),
                     (-0.011820, 0.042940, 0.968881)),
    "tritanopia": ((1.255528, -0.076749, -0.178779), (-0.078411, 0.930809, 0.147602),
                   (0.004733, 0.691367, 0.303900)),
}  # fmt: skip


def tokens(path: Path) -> dict[str, str]:
    """The ``--name: #rrggbb`` pairs in a theme file's ``:root`` block."""
    root = re.search(r":root\s*\{(.*?)\}", path.read_text(encoding="utf-8"), re.S)
    assert root, f"{path.name} has no :root block"
    return dict(re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;", root.group(1)))


def linear(hex_color: str) -> tuple[float, float, float]:
    channels = (int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5))
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels)


def luminance(hex_color: str) -> float:
    r, g, b = linear(hex_color)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: str, b: str) -> float:
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def lab(rgb: tuple[float, float, float]) -> tuple[float, float, float]:
    r, g, b = (min(1.0, max(0.0, c)) for c in rgb)
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    fx, fy, fz = (t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116 for t in (x, y, z))
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def seen_as(hex_color: str, vision: str) -> tuple[float, float, float]:
    rgb = linear(hex_color)
    return lab(tuple(sum(m * c for m, c in zip(row, rgb, strict=True)) for row in VISION[vision]))


def distance(a: str, b: str, vision: str) -> float:
    return (
        sum((p - q) ** 2 for p, q in zip(seen_as(a, vision), seen_as(b, vision), strict=True))
        ** 0.5
    )


@pytest.mark.parametrize("theme", THEMES)
def test_both_themes_name_the_same_colors(theme):
    assert set(tokens(THEMES[theme])) == set(tokens(THEMES["light"]))


@pytest.mark.parametrize("theme", THEMES)
@pytest.mark.parametrize("name", TEXT)
@pytest.mark.parametrize("background", BACKGROUNDS)
def test_text_can_be_read(theme, name, background):
    t = tokens(THEMES[theme])
    assert contrast(t[name], t[background]) >= 4.5, (theme, name, background)


@pytest.mark.parametrize("theme", THEMES)
def test_links_can_be_read_on_the_tinted_panel(theme):
    t = tokens(THEMES[theme])
    assert contrast(t["link"], t["panel-accent"]) >= 4.5
    assert contrast(t["text-secondary"], t["panel-accent"]) >= 4.5


@pytest.mark.parametrize("theme", THEMES)
@pytest.mark.parametrize("name", MARKS)
@pytest.mark.parametrize("background", BACKGROUNDS)
def test_marks_can_be_seen(theme, name, background):
    t = tokens(THEMES[theme])
    assert contrast(t[name], t[background]) >= 3.0, (theme, name, background)


@pytest.mark.parametrize("theme", THEMES)
@pytest.mark.parametrize("vision", VISION)
def test_bands_stay_apart_for_color_blind_readers(theme, vision):
    t = tokens(THEMES[theme])
    closest = min(distance(t[a], t[b], vision) for a, b in itertools.combinations(BANDS, 2))
    assert closest >= MIN_BAND_DISTANCE, (theme, vision, round(closest, 1))


def test_the_theme_passed_to_bootstrap_matches_the_named_link_color():
    for path in THEMES.values():
        text = path.read_text(encoding="utf-8")
        link = re.search(r"\$link-color:\s*(#[0-9a-fA-F]{6})", text).group(1)
        assert link.lower() == tokens(path)["link"].lower()


def test_contrast_of_black_on_white_is_21():
    assert round(contrast("#000000", "#ffffff"), 1) == 21.0


def test_every_css_variable_the_site_uses_is_defined():
    """DUE-54: ``var(--text)`` named no color, so the 95% range whiskers on
    Predictions were drawn with no stroke. Every ``var(--name)`` in the site's
    pages, scripts and styles must be defined in one of them (Bootstrap's own
    ``--bs-*`` variables aside)."""
    skip = {"vendor", "_site", "site_libs"}
    files = [p for p in SITE.rglob("*")
             if p.suffix in (".qmd", ".js", ".mjs", ".scss", ".css")
             and not skip & set(p.relative_to(SITE).parts)]  # fmt: skip
    files += list(SITE.glob("_*.html"))
    defined: set[str] = set()
    used: dict[str, set[str]] = {}
    for path in files:
        text = path.read_text(encoding="utf-8")
        defined |= set(re.findall(r"(--[A-Za-z][\w-]*)\s*:", text))
        defined |= set(re.findall(r"setProperty\(\s*['\"](--[\w-]+)", text))
        for name in re.findall(r"var\(\s*(--[A-Za-z][\w-]*)", text):
            used.setdefault(name, set()).add(path.name)
    missing = {
        n: sorted(w) for n, w in used.items() if n not in defined and not n.startswith("--bs-")
    }
    assert not missing, f"CSS variables used but never defined: {missing}"


# DUE-34 (December 16, 2026): the edges of inputs, selects, the query box and
# the filter chips, and a pressed chip's fill, keep 3 to 1 against the page
# (WCAG 2.2, 1.4.11). The translucent --border and --border-strong did not
# (1.2 and 1.9 to 1 in the light theme, 2.7 in the dark one), and the dark
# theme's pressed chip was 1.2 to 1 against its card.
CONTROL_RULES = (".jump input {", ".replay-bar button, .replay-bar select {",
                 ".route-picker select {", ".chip {", ".topbar select {",
                 ".dir-tools input, .dir-tools select {", ".explore .explore-sql {",
                 ".period-switch button {", ".form-select, .form-control {",
                 ".atlas-entry .atlas-open {",
                 ".fold-bar, .trend-fold > summary {", ".hour-sort select {",
                 ".rx-select select {", ".rx-more {")  # fmt: skip


@pytest.mark.parametrize("theme", THEMES)
@pytest.mark.parametrize("name", ("control-border", "control-active-bg"))
@pytest.mark.parametrize("background", (*BACKGROUNDS, "panel-accent"))
def test_controls_can_be_found(theme, name, background):
    colors = tokens(THEMES[theme])
    assert contrast(colors[name], colors[background]) >= 3.0, f"{theme}: --{name} on --{background}"


@pytest.mark.parametrize("theme", THEMES)
def test_a_pressed_chip_can_be_read(theme):
    colors = tokens(THEMES[theme])
    assert contrast(colors["control-active-text"], colors["control-active-bg"]) >= 4.5


@pytest.mark.parametrize("theme", THEMES)
def test_the_open_view_is_told_by_a_line_that_can_be_seen(theme):
    # The tabs of Compare are words over a line, not chips (Figma 16:39).
    text = (SITE / "_components.scss").read_text(encoding="utf-8")
    body = re.search(r"\.view-tab\[aria-selected=\"true\"\]\s*\{([^}]*)\}", text)
    assert body and "border-bottom-color: var(--accent)" in body.group(1)
    colors = tokens(THEMES[theme])
    page = re.search(r"\$body-bg: (#[0-9a-f]{6});", THEMES[theme].read_text(encoding="utf-8"))
    assert page and contrast(colors["accent"], page.group(1)) >= 3


def test_every_control_draws_its_edge_with_the_control_token():
    text = (SITE / "_components.scss").read_text(encoding="utf-8")
    rules = {}
    for start in CONTROL_RULES:
        at = text.find(start)
        assert at >= 0, f"no rule {start!r} in _components.scss"
        rules[start] = text[at : text.index("}", at)]
    wrong = [s for s, body in rules.items() if "var(--control-border)" not in body
             or re.search(r"var\(--(border|border-strong|rule)\)", body)]  # fmt: skip
    assert not wrong, f"controls whose edge is not --control-border: {wrong}"
    pressed = re.findall(r"\.chip[^{]*\[aria-(?:pressed|selected)=\"true\"\]\s*\{([^}]*)\}", text)
    assert pressed and all("var(--control-active-bg)" in p for p in pressed)
