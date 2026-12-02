"""Put each fixed bug back, one at a time, and check that a test catches it.

A property test that still passes with its bug put back proves nothing. This
script makes each change in MUTANTS (one line of the code, written the way it
was when the bug was there, or the simplest way to bring the bug back), runs
the tests named for it, and puts the code back. Every mutant must make at
least one of its tests fail. docs/property-tests.md lists the same bugs.

    python scripts/check_mutants.py            # every mutant
    python scripts/check_mutants.py 19 26      # only these bug numbers

Exit 0 when every mutant is caught, 1 when one survives.
"""

from __future__ import annotations

import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Mutant:
    bug: str  # the number in docs/property-tests.md
    path: str
    old: str
    new: str
    tests: str  # a pytest node id or -k expression, run from the repo root


MUTANTS = (
    Mutant("19", "pipeline/stats.py",
           "    return v[lo] + (v[hi] - v[lo]) * (pos - lo)",
           "    return v[hi]",
           "tests/properties/test_shared_helpers.py"),
    Mutant("share", "pipeline/stats.py",
           "    return round(num / den, digits) if den else None",
           "    return round(num / max(den, 1), digits)",
           "tests/properties/test_shared_helpers.py"),
    Mutant("28", "pipeline/common.py",
           '        if "e" in text or "E" in text:',
           "        if False:",
           "tests/properties/test_shared_helpers.py"),
    Mutant("26", "pipeline/common.py",
           "    return (new + again)[:limit]",
           "    return (again + new)[:limit]",
           "tests/properties/test_shared_helpers.py"),
    Mutant("30", "pipeline/monthly.py",
           "        return [_without_stamps(v) for v in value]",
           "        return value",
           "tests/properties/test_shared_helpers.py"),
    Mutant("window", "pipeline/events/ontime.py",
           "    if dev > LATE_S:",
           "    if dev >= LATE_S:",
           "tests/properties/test_ontime_and_zip.py"),
    Mutant("I13", "pipeline/events/ontime.py",
           "    if dev < EARLY_S and not last:",
           "    if dev < EARLY_S:",
           "tests/properties/test_ontime_and_zip.py"),
    Mutant("36", "pipeline/events/ontime.py",
           '        if canceled and e["trip_id"] in canceled:',
           "        if False:",
           "tests/properties/test_day_accounting.py"),
    Mutant("44", "pipeline/events/ontime.py",
           "        if not_requested(e):",
           "        if False:",
           "tests/properties/test_day_accounting.py"),
    Mutant("zip", "pipeline/gtfs/zipread.py",
           "                end = _stored_end(data, start)",
           "                end = None",
           "tests/properties/test_ontime_and_zip.py"),
    Mutant("3", "pipeline/events/geometry.py",
           "        while len(keep) >= 4 and near(keep[-4], keep[-2])"
           " and near(keep[-3], keep[-1]):",
           "        while False:",
           "tests/properties/test_part2.py"),
    Mutant("33", "pipeline/glitch.py",
           "MAX_KMH = 130.0",
           "MAX_KMH = 1e9",
           "tests/properties/test_part2.py"),
    Mutant("20", "pipeline/gtfs/holidays.py",
           "    return no_service(day, path) is None",
           "    return True",
           "tests/properties/test_part2.py"),
    Mutant("25", "scripts/watchdog.py",
           '    if all(not r.get("entity_count") for r in ok):',
           '    if any(not r.get("entity_count") for r in ok):',
           "tests/properties/test_part2.py"),
    Mutant("42", "pipeline/compare.py",
           "    return share(sum(lo <= x <= hi for x in devs), len(devs), 4)",
           "    return share(sum(lo < x <= hi for x in devs), len(devs), 4)",
           "tests/properties/test_part2.py"),
    Mutant("47", ".github/workflows/compare.yml",
           "        if: env.STAGING_BASE == env.DATA_BASE\n"
           "        run: scripts/light_gate_promote.sh",
           "        run: scripts/light_gate_promote.sh",
           "tests/properties/test_part2.py"),
    Mutant("budget", "pipeline/common.py",
           "        ok = self.started == 0 or self.limit is None"
           " or self.clock() - self.start < self.limit",
           "        ok = self.limit is None or self.clock() - self.start < self.limit",
           "tests/properties/test_budget.py"),
)  # fmt: skip


def run(m: Mutant) -> bool:
    """True when the mutant is caught (its tests fail)."""
    path = ROOT / m.path
    original = path.read_text(encoding="utf-8")
    if original.count(m.old) != 1:
        raise SystemExit(f"bug {m.bug}: the line to change is not found once in {m.path}")
    path.write_text(original.replace(m.old, m.new), encoding="utf-8")
    try:
        env = {**os.environ, "HYPOTHESIS_PROFILE": "ci"}
        result = subprocess.run(
            [sys.executable, "-m", "pytest", "-q", "-x", "-p", "no:cacheprovider", m.tests],
            cwd=ROOT, env=env, capture_output=True, text=True,
        )  # fmt: skip
    finally:
        path.write_text(original, encoding="utf-8")
    return result.returncode != 0


def main(argv: list[str]) -> int:
    chosen = [m for m in MUTANTS if not argv or m.bug in argv]
    survived = []
    for m in chosen:
        caught = run(m)
        print(f"bug {m.bug:>7}  {m.path:<28} {'caught' if caught else 'SURVIVED'}")
        if not caught:
            survived.append(m.bug)
    print(f"{len(chosen) - len(survived)} of {len(chosen)} mutants caught")
    return 1 if survived else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
