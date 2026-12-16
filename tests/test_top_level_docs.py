"""The top-level docs follow the code (DUE-19, sprint 9).

README.md, CONTRIBUTING.md, DEMO.md, SECURITY.md, CITATION.cff, site/llms.txt
and docs/data-branch-readme.md had drifted: missing pages and folders, a
footer label that had changed, a command flag that no longer existed. Each
test below compares a doc with the file that is the source of truth, offline.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import check_site  # noqa: E402

from pipeline.config import CONCEPT_DOI  # noqa: E402

SITE = "https://islandtransitdata.org/"


def text(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def footer() -> str:
    doc = yaml.safe_load(text("site/_quarto.yml"))
    return doc["website"]["page-footer"]["center"]


def test_the_data_branch_guide_names_every_folder_and_manifest():
    """Source of truth: the golden data branch the whole nightly chain writes,
    plus the folders that only the live jobs write."""
    guide = text("docs/data-branch-readme.md")
    golden = ROOT / "tests" / "golden" / "data-branch"
    names = {p.name for p in golden.iterdir()} | {"checks", "alerts", "validation"}
    names |= {p.name for p in (golden / "manifest").glob("*.json")}
    names |= {"agency-alerts.json", "tides.json"}
    missing = sorted(n for n in names if f"`{n}" not in guide)
    assert not missing, f"docs/data-branch-readme.md does not name {missing}"


def test_llms_txt_links_every_page_of_the_site():
    llms = text("site/llms.txt")
    for page in check_site.PAGES:
        if page in check_site.OFF_NAVBAR:
            continue
        url = f"{SITE}{page}.html"
        assert f"({url})" in llms, f"site/llms.txt has no link to {url}"


def test_the_readme_names_every_navbar_page_and_tab():
    readme = text("README.md")
    labels = [label for _, label in check_site.NAVBAR + check_site.DOCS_NAV]
    for label in labels:
        name = "home page" if label == "Home" else label
        assert name in readme, f"README.md does not name the {label} page"


def test_the_map_credit_names_every_holder_the_footer_names():
    credit = footer().split("Map")[-1]
    holders = [h.strip() for h in re.split(r"&copy;|©", credit) if h.strip()]
    assert holders, "no map credit in the footer"
    readme = text("README.md")
    for holder in holders:
        assert holder in readme, f"README.md's map credit lacks {holder}"


def test_footer_links_quoted_in_the_docs_exist():
    links = set(re.findall(r"\[([^\]]+)\]\(", footer()))
    for doc in ("CONTRIBUTING.md", "README.md"):
        for quoted in re.findall(r'footer link\s+"([^"]+)"', text(doc)):
            assert quoted in links, f'{doc} quotes the footer link "{quoted}"; it has {links}'


COMMAND = re.compile(r"python (?:-m (pipeline(?:\.[a-z_]+)+)|(scripts/[a-z_]+\.py))([^`\n]*)")


@pytest.mark.parametrize("doc", ["README.md", "CONTRIBUTING.md", "DEMO.md"])
def test_commands_in_the_docs_exist_with_their_flags(doc):
    found = COMMAND.findall(text(doc))
    assert found, doc
    for module, script, rest in found:
        if module:
            path = ROOT / (module.replace(".", "/") + ".py")
            if not path.exists():
                path = ROOT / module.replace(".", "/") / "__main__.py"
        else:
            path = ROOT / script
        assert path.exists(), f"{doc}: {module or script} does not exist"
        source = path.read_text(encoding="utf-8")
        for flag in set(re.findall(r"(?<![\w-])(--[a-z][a-z-]*)", rest)) - {"--help"}:
            assert f'"{flag}"' in source, f"{doc}: {module or script} takes no {flag}"


def test_the_doi_is_the_same_everywhere():
    cff = yaml.safe_load(text("CITATION.cff"))
    assert cff["doi"] == CONCEPT_DOI
    for doc in ("README.md", "site/llms.txt"):
        assert CONCEPT_DOI in text(doc), doc
    assert CONCEPT_DOI in footer()


def test_security_says_the_standby_bodies_are_open_while_they_are():
    """DUE-43: until standby migration 0004 leaves pending/, the standby's
    publishable key still reads its raw bodies, and SECURITY.md says so."""
    pending = ROOT / "supabase" / "standby" / "pending" / "0004_close_raw_reads.sql"
    security = text("SECURITY.md")
    if pending.exists():
        assert "standby" in security and "supabase/standby/pending/" in security
    else:
        assert "supabase/standby/pending/" not in security
