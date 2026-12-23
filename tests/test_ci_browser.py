"""scripts/ci_browser.sh: a stalled package download is given up and tried again."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "ci_browser.sh"


def run(tmp: Path, stalls: int) -> tuple[subprocess.CompletedProcess[str], list[str]]:
    """The script with stand-ins for sudo, dpkg and playwright: the first
    `stalls` tries at the packages hang."""
    log, count = tmp / "log", tmp / "count"
    tools = tmp / "tools"
    bin_ = tmp / "node_modules" / ".bin"
    for d in (tools, bin_):
        d.mkdir(parents=True)
    files = {
        tools / "sudo": 'exec "$@"',
        tools / "dpkg": f'echo "dpkg $*" >> "{log}"',
        bin_ / "playwright": f'echo "$*" >> "{log}"\n'
        f'[ "$1" = install-deps ] || exit 0\necho x >> "{count}"\n'
        f'[ "$(wc -l < "{count}")" -gt {stalls} ] || sleep 30',
    }
    for path, body in files.items():
        path.write_text(f"#!/usr/bin/env bash\n{body}\n")
        path.chmod(0o755)
    env = {**os.environ, "PATH": f"{tools}:{os.environ['PATH']}", "INSTALL_LIMIT_S": "1"}
    done = subprocess.run(
        [str(SCRIPT)], cwd=tmp, env=env, capture_output=True, text=True, timeout=25
    )
    return done, log.read_text().splitlines()


def test_a_stalled_try_is_given_up_and_the_next_one_installs(tmp_path: Path) -> None:
    done, log = run(tmp_path, stalls=1)
    assert done.returncode == 0, done.stderr
    assert log == [
        "install-deps chromium",
        "dpkg --configure -a",
        "install-deps chromium",
        "install chromium",
    ]
    assert "try 1 of 3" in done.stderr


def test_three_stalled_tries_fail_the_job(tmp_path: Path) -> None:
    done, log = run(tmp_path, stalls=3)
    assert done.returncode == 1
    assert log.count("install-deps chromium") == 3
    assert "install chromium" not in log
