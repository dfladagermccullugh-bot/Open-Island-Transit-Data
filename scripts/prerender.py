"""Write the latest headline figure into the rendered site, before it is deployed.

    python scripts/prerender.py site/_site

Quarto renders the pages once, without data; the figures are drawn in the
reader's browser. A link preview, a search engine or a reader with
JavaScript off sees none of them. This step, run after ``quarto render``,
reads ``data/ontime/headline.json`` from the rendered site and:

1. puts the headline sentence ("74% of Island Transit's timed bus departures left
   on time ...") at the front of every page's ``description``,
   ``og:description`` and ``twitter:description``;
2. writes the days covered, the number, its counts, the split bar and the two
   ways on into the home page's ``.slot-days`` and ``.slot-headline`` as plain
   HTML, which the page's own cells replace once they have run (the stylesheet
   hides the plain copy then);
3. if ``tests/site/make-icons.mjs --card-from`` drew a link-preview card
   with that same figure (``social-card-figure.png`` and its ``.json``),
   renames it by its SHA-256, so a preview service that keeps old images
   asks for the new one, and points ``og:image`` and ``twitter:image`` at
   it. Otherwise the fixed card stays.

The numbers are formatted as ``site/lib.js`` formats them (``pct``,
``count``, ``longDate``), so the plain copy and the drawn one agree.
``scripts/check_site.py`` checks the result. Changes nothing when the site
has no headline file. Running it twice gives the same pages.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from html import escape, unescape
from pathlib import Path
from typing import Any

PRERENDER_VERSION = "prerender/0.3.0"
HEADLINE = Path("data") / "ontime" / "headline.json"
CARD = "social-card-figure.png"
CARD_INFO = "social-card-figure.json"
CARD_CURRENT = "social-card-current.json"
FIXED_CARD = "social-card.png"
WINDOW = "1 minute early to 5 minutes late"
# Marks the sentence this script put in front of a page's description, so a
# second run replaces it instead of adding another.
MARK = " "
PARTS = (("on-time", "On time", "on_time"), ("late", "Late", "late"), ("early", "Early", "early"))
SLOT = '<div class="slot-headline">'
DAYS_SLOT = '<div class="slot-days">'
STATIC_START = "<!-- prerendered headline -->"
STATIC_END = "<!-- /prerendered headline -->"


def pct(x: float, digits: int = 0) -> str:
    """``pct`` of site/lib.js: ``(100 * x).toFixed(digits)``, halves away
    from zero as JavaScript rounds them (Python rounds them to even)."""
    q = Decimal(1).scaleb(-digits)
    text = str(Decimal(100 * x).quantize(q, rounding=ROUND_HALF_UP))
    return f"{text.replace('-', '') if float(text) == 0 else text}%"


def count(n: int) -> str:
    return f"{int(n):,}"


def long_date(value: str) -> str:
    d = date.fromisoformat(value)
    return f"{d:%B} {d.day}, {d.year}"


def short_date(value: str) -> str:
    d = date.fromisoformat(value)
    return f"{d:%b} {d.day}"


def days_covered(head: dict[str, Any]) -> tuple[str, str] | None:
    """The line over the title (site/index.qmd): "28 service days", "Nov 23 –
    Dec 21, 2026"."""
    first, last, n = (
        head.get("first_service_date"),
        head["last_service_date"],
        head["current"]["days"],
    )
    if not first:
        return None
    from_ = short_date(first) + ("" if first[:4] == last[:4] else f", {first[:4]}")
    return (
        f"{count(n)} service {'day' if n == 1 else 'days'}",
        f"{from_} – {short_date(last)}, {last[:4]}",
    )


def period(head: dict[str, Any]) -> str:
    """The period words of the home headline (site/index.qmd, ``period``)."""
    days, last = head["current"]["days"], long_date(head["last_service_date"])
    return f"on {last}" if days == 1 else f"over the last {days} service days, through {last}"


def figure(head: dict[str, Any] | None) -> dict[str, Any] | None:
    """The pieces of the headline, or None when there is no figure to show."""
    c = (head or {}).get("current") or {}
    if not c.get("observed") or c.get("on_time_share_of_observed") is None:
        return None
    assert head is not None
    share = pct(c["on_time_share_of_observed"])
    when = period(head)
    return {
        "share": share,
        "period": when,
        "last_service_date": head["last_service_date"],
        "sentence": (
            f"{share} of Island Transit's timed bus departures left on time ({WINDOW}) {when}."
        ),
        "counts": (
            f"That is {count(c['on_time'])} of the {count(c['observed'])} timed departures, "
            f"out of {count(c['scheduled'])} scheduled."
        ),
        # The Overview's first screen (Service Atlas P4, Figma 4:3): the figure
        # with one decimal and its sentence, as the page's cell draws them.
        "big": pct(c["on_time_share_of_observed"], 1),
        "were": f"{count(c['on_time'])} of {count(c['observed'])} timed departures were on time.",
        "days": days_covered(head),
        "parts": [
            (key, word, c[f"{name}_share_of_observed"])
            for key, word, name in PARTS
            if c.get(f"{name}_share_of_observed") is not None
        ],
        "missed": max(0, c["scheduled"] - c["observed"]),
        "schedules": schedules(head),
    }


def schedules(head: dict[str, Any]) -> tuple[int, str, int] | None:
    """How many timetables the figure's days have, the first day of the newest
    one and the number of days, or None for one timetable (``twoSchedules`` of
    site/index.qmd)."""
    tables = head.get("timetables") or []
    first, last = head.get("first_service_date"), head["last_service_date"]
    if len(tables) < 2 or not first or not first < tables[-1] <= last:
        return None
    return len(tables), tables[-1], head["current"]["days"]


ARROW = '<span class="ov-arrow" aria-hidden="true">→</span>'
# The two ways on, as ``overviewActions`` of site/index.qmd draws them.
ACTIONS = (
    f'<p class="ov-actions"><a class="ov-btn ov-ink" href="routes.html">Explore routes{ARROW}</a>'
    '<a class="ov-btn ov-green" href="replay.html?story=2026-12-14-1155179">'
    '<span class="ov-wide">Replay a morning</span>'
    f'<span class="ov-narrow">Replay the 8:35 from Clinton</span>{ARROW}</a></p>'
    '<p class="ov-story">On December 14, 2026, one Route 1 bus left Coupeville with '
    "eleven seconds to spare.</p>"
)


def days_block(fig: dict[str, Any]) -> str:
    """The plain copy of the days covered, or nothing without a first day."""
    if fig["days"] is None:
        return ""
    words, dates = (escape(x) for x in fig["days"])
    return (
        f'{STATIC_START}<p class="ov-eyebrow days-static"><span class="ov-dot" aria-hidden="true">'
        f'</span><span>{words}</span><span class="ov-sep" aria-hidden="true">/</span>'
        f"<span>{dates}</span></p>{STATIC_END}"
    )


def split(parts: list[tuple[str, str, float]]) -> str:
    """The split bar and its legend, when all three shares are known."""
    if len(parts) != len(PARTS):
        return ""
    bar = "".join(
        f'<span class="ov-part {k}" style="width: {pct(x, 2)};"></span>' for k, _, x in parts
    )
    key = "".join(
        f'<li class="{k}"><span class="ov-key" aria-hidden="true"></span>'
        f'<span class="ov-word">{word}</span> <strong class="ov-value">{pct(x, 1)}</strong></li>'
        for k, word, x in parts
    )
    return (
        f'<div class="ov-bar" aria-hidden="true">{bar}</div>'
        f'<ul class="ov-legend" aria-label="Timed departures">{key}</ul>'
    )


def periods_block(fig: dict[str, Any]) -> str:
    """The closed line about two timetables, with its first paragraph."""
    if fig.get("schedules") is None:
        return ""
    n, began, days = fig["schedules"]
    return (
        f'<details class="ov-periods"><summary>{"Two" if n == 2 else n} schedules in this figure'
        f"</summary><div><p>This figure counts {count(days)} service days. The newest schedule "
        f"began on {long_date(began)}. Routes starts counting again from that day.</p>"
        '<p><a class="ov-changed" href="quality.html#schedule-change">What changed in tracking?'
        '<span aria-hidden="true"> →</span></a></p></div></details>'
    )


def static_block(fig: dict[str, Any]) -> str:
    """The plain copy of the headline, in the same markup the cell draws, so
    it looks the same and the page does not move when the cell replaces it."""
    missed = (
        f'<p class="ov-missed">{count(fig["missed"])} scheduled departures were untimed. '
        '<a href="limits.html#untimed">See how that affects the estimate'
        '<span aria-hidden="true"> →</span></a></p>'
        if fig["missed"]
        else ""
    )
    return (
        f'{STATIC_START}<div class="headline-block ov-figure headline-static">'
        f'<div class="headline">'
        f'<div class="big">{escape(fig["big"])}</div>'
        f'<div class="big-text"><p class="big-label">{escape(fig["were"])}</p></div>'
        f"</div>{split(fig['parts'])}{missed}{periods_block(fig)}{ACTIONS}</div>{STATIC_END}"
    )


def content(html: str, attr: str, name: str) -> str | None:
    m = re.search(rf'<meta {attr}="{re.escape(name)}" content="([^"]*)"', html)
    return m.group(1) if m else None


def _attr(value: str) -> str:
    return escape(value, quote=False).replace('"', "&quot;")


def _set(html: str, attr: str, name: str, value: str) -> str:
    pattern = rf'(<meta {attr}="{re.escape(name)}" content=")[^"]*(")'
    return re.sub(pattern, lambda m: m.group(1) + _attr(value) + m.group(2), html)


def own_description(text: str) -> str:
    """A page's description without a sentence an earlier run put in front."""
    earlier = (
        r"^\d+(?:\.\d+)?% of Island Transit's (?:timed )?bus departures left on time .*?, \d{4}\. "
    )
    return re.sub(earlier, "", text)


def _same(meta: dict[str, Any], fig: dict[str, str]) -> bool:
    return meta.get("share") == fig["share"] and meta.get("period") == fig["period"]


def card(site: Path, fig: dict[str, str]) -> tuple[str, str] | None:
    """(file name, alt text) of the drawn card, renamed by its hash, or None
    when no card was drawn or it shows another figure than the headline."""
    png, info, current = site / CARD, site / CARD_INFO, site / CARD_CURRENT
    if not png.exists() or not info.exists():
        # A second run: the card was renamed by the first.
        if current.exists():
            meta = json.loads(current.read_text(encoding="utf-8"))
            if (site / meta["file"]).exists() and _same(meta, fig):
                return meta["file"], meta["alt"]
        return None
    meta = json.loads(info.read_text(encoding="utf-8"))
    if not _same(meta, fig):
        print(
            f"prerender: the card shows {meta.get('share')} {meta.get('period')}, "
            f"the headline {fig['share']} {fig['period']}; keeping the fixed card",
            file=sys.stderr,
        )
        return None
    sha = hashlib.sha256(png.read_bytes()).hexdigest()[:12]
    name = f"social-card-{sha}.png"
    png.replace(site / name)
    info.unlink()
    alt = fig["sentence"]
    current.write_text(
        json.dumps({"file": name, "alt": alt, "share": fig["share"], "period": fig["period"]})
        + "\n",
        encoding="utf-8",
    )
    return name, alt


def prerender_page(html: str, fig: dict[str, str], image: tuple[str, str] | None) -> str:
    for attr, name in (
        ("name", "description"),
        ("property", "og:description"),
        ("name", "twitter:description"),
    ):
        old = content(html, attr, name)
        if old is None:
            continue
        mine = own_description(unescape(old))
        html = _set(html, attr, name, f"{fig['sentence']}{MARK}{mine}")
    if image is not None:
        file, alt = image
        for attr, name in (("property", "og:image"), ("name", "twitter:image")):
            old = content(html, attr, name)
            if old is not None:
                html = _set(html, attr, name, old.rsplit("/", 1)[0] + "/" + file)
        for attr, name in (("property", "og:image:alt"), ("name", "twitter:image:alt")):
            html = _set(html, attr, name, alt)
    if SLOT in html:
        old_block = "\n" + re.escape(STATIC_START) + ".*?" + re.escape(STATIC_END)
        html = re.sub(old_block, "", html, flags=re.S)
        html = html.replace(SLOT, SLOT + "\n" + static_block(fig), 1)
        if days_block(fig):
            html = html.replace(DAYS_SLOT, DAYS_SLOT + "\n" + days_block(fig), 1)
    return html


def prerender(site: Path) -> int:
    """Rewrites the pages of a rendered site; returns how many changed."""
    path = site / HEADLINE
    if not path.exists():
        print("prerender: no headline file, pages left as rendered")
        return 0
    fig = figure(json.loads(path.read_text(encoding="utf-8")))
    if fig is None:
        print("prerender: the headline has no figure yet, pages left as rendered")
        return 0
    image = card(site, fig)
    changed = 0
    for page in sorted(site.glob("*.html")):
        text = page.read_text(encoding="utf-8")
        new = prerender_page(text, fig, image)
        if new != text:
            page.write_text(new, encoding="utf-8")
            changed += 1
    which = image[0] if image else FIXED_CARD
    print(f"prerender: “{fig['sentence']}” ({changed} pages changed); preview image {which}")
    return changed


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    prerender(Path(sys.argv[1]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
