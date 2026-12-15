"""Writers that change an input of the error budget rewrite the period files
before their gate.

The headline's error budget (``pipeline/error_budget.py``) quotes
``checks/reproduce.json`` and ``checks/sensitivity.json``, and the gate's
rule I8 checks that it follows them. A writer that replaces one of those
files without running ``pipeline.periods`` leaves a headline that no longer
follows its source, and its gate refuses (Reproduce, December 14, 2026,
run 49212657578).
"""

from pathlib import Path

import yaml

WORKFLOWS = Path(__file__).resolve().parents[1] / ".github" / "workflows"
BUDGET_INPUTS = ("checks/reproduce.json", "checks/sensitivity.json")
GATES = ("light_gate_promote.sh", "pipeline.invariants")


def steps_of(path: Path) -> list[tuple[str, str]]:
    doc = yaml.safe_load(path.read_text(encoding="utf-8"))
    out = []
    for job in doc["jobs"].values():
        for step in job.get("steps", []):
            out.append((step.get("name", ""), step.get("run", "") or ""))
    return out


def writes_budget_input(run: str) -> bool:
    return any(f"data-branch/{f}" in run for f in BUDGET_INPUTS)


def test_the_reproduce_workflow_writes_a_budget_input():
    # Keeps the next test from passing because nothing matched.
    assert any(writes_budget_input(r) for _, r in steps_of(WORKFLOWS / "reproduce.yml"))


def test_every_writer_of_a_budget_input_rewrites_the_period_files_before_its_gate():
    for path in sorted(WORKFLOWS.glob("*.yml")):
        steps = steps_of(path)
        writes = [i for i, (_, r) in enumerate(steps) if writes_budget_input(r)]
        if not writes:
            continue
        gates = [i for i, (_, r) in enumerate(steps) if any(g in r for g in GATES)]
        assert gates, f"{path.name}: writes a budget input but runs no gate"
        periods = [i for i, (_, r) in enumerate(steps) if "pipeline.periods" in r]
        first_gate = min(g for g in gates if g > max(writes))
        assert any(max(writes) <= p < first_gate for p in periods), (
            f"{path.name}: writes {BUDGET_INPUTS} but does not run pipeline.periods before its gate"
        )


# DUE-72 (December 15, 2026): the Compare publish job ran the light gate with
# no jsonschema, and I14 crashed (run 49625273778). Every job that runs a
# gate installs what the gate imports, before it.
INSTALLS_GATE_LIBS = ("pip install -e", "watchdog-requirements.txt", "jsonschema")


def test_every_job_that_runs_a_gate_installs_jsonschema_first():
    checked = 0
    for path in sorted(WORKFLOWS.glob("*.yml")):
        doc = yaml.safe_load(path.read_text(encoding="utf-8"))
        for name, job in doc["jobs"].items():
            runs = [s.get("run", "") or "" for s in job.get("steps", [])]
            gates = [i for i, r in enumerate(runs) if any(g in r for g in GATES)]
            if not gates:
                continue
            checked += 1
            first = min(gates)
            installs = [
                i for i, r in enumerate(runs[: first + 1])
                if "pip install" in r and any(x in r for x in INSTALLS_GATE_LIBS)
                # In the gate's own step, the install comes first.
                and (i < first or r.index("pip install") < min(r.find(g) for g in GATES if g in r))
            ]  # fmt: skip
            assert installs, (
                f"{path.name} job {name}: runs a gate without installing jsonschema first"
            )
    assert checked >= 4  # nightly, compare, validators, reproduce (and pages)
