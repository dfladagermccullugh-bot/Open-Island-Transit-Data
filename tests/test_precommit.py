"""The optional pre-commit hooks (``.pre-commit-config.yaml``) call commands
that exist, with flags they still take (DUE-74: the datapackage hook called
``--write``, removed in ``dictionary/0.2.0``, and failed every commit that
touched ``pipeline/``)."""

from __future__ import annotations

import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]


def hooks() -> list[dict]:
    doc = yaml.safe_load((ROOT / ".pre-commit-config.yaml").read_text(encoding="utf-8"))
    return [h for repo in doc["repos"] for h in repo["hooks"]]


@pytest.mark.parametrize("hook", hooks(), ids=lambda h: h["id"])
def test_every_hook_names_a_command_and_flags_that_exist(hook):
    words = shlex.split(hook["entry"])
    if words[0] == "python":
        assert words[1] == "-m", hook["entry"]
        module, args = words[2], words[3:]
        done = subprocess.run([sys.executable, "-m", module, "--help"], cwd=ROOT,
                              capture_output=True, text=True, timeout=120)  # fmt: skip
        assert done.returncode == 0, done.stderr[-500:]
        for flag in (a.split("=")[0] for a in args if a.startswith("--")):
            assert re.search(rf"{re.escape(flag)}\b", done.stdout), f"{module} has no {flag}"
        for path in (a for a in args if a.startswith("tests/")):
            assert (ROOT / path).exists(), path
    else:
        assert shutil.which(words[0]), f"{words[0]} is not installed with the dev extras"


@pytest.mark.parametrize("hook", hooks(), ids=lambda h: h["id"])
def test_a_hook_file_pattern_names_paths_that_exist(hook):
    pattern = hook.get("files", "").strip("^$").strip("()")
    for part in filter(None, pattern.split("|")):
        path = part.replace("\\.", ".")
        assert (ROOT / path).exists(), path
