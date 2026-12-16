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


WRITE_SCOPES_AT_TOP_OK = ("nightly.yml", "reproduce.yml", "validators.yml", "release-selftest.yml",
                          "watchdog.yml")  # fmt: skip


def _writes(perms: object) -> list[str]:
    if perms in ("write-all",):
        return ["write-all"]
    if not isinstance(perms, dict):
        return []
    return sorted(k for k, v in perms.items() if v == "write")


def test_a_workflow_with_several_jobs_grants_write_scopes_only_per_job():
    """DUE-77: top-level permissions reach every job. In a workflow with more
    than one job, a write scope at the top would hand a write token to jobs
    that only read (Compare's sample job ran outside feeds for up to 150
    minutes with one)."""
    for path in sorted(WORKFLOWS.glob("*.yml")):
        doc = yaml.safe_load(path.read_text(encoding="utf-8"))
        if len(doc["jobs"]) > 1:
            top = doc.get("permissions")
            assert top is not None, f"{path.name}: no top-level permissions (defaults may write)"
            assert not _writes(top), f"{path.name}: top-level write scopes {_writes(top)}"


def test_single_job_workflows_with_write_scopes_are_the_known_writers():
    for path in sorted(WORKFLOWS.glob("*.yml")):
        doc = yaml.safe_load(path.read_text(encoding="utf-8"))
        assert doc.get("permissions") is not None, f"{path.name}: no top-level permissions"
        if _writes(doc.get("permissions")):
            assert path.name in WRITE_SCOPES_AT_TOP_OK, path.name


def test_only_compare_publish_job_writes():
    doc = yaml.safe_load((WORKFLOWS / "compare.yml").read_text(encoding="utf-8"))
    writers = {name for name, job in doc["jobs"].items() if _writes(job.get("permissions"))}
    assert writers == {"publish"}


def test_the_nightly_job_signs_exactly_the_files_it_uploaded():
    """DUE-71: the provenance step reads the list pipeline/release.py writes
    (every confirmed upload, all stages), and a signing failure fails the run."""
    from pipeline import release

    doc = yaml.safe_load((WORKFLOWS / "nightly.yml").read_text(encoding="utf-8"))
    job = doc["jobs"]["archive"]
    assert job["env"][release.UPLOADED_LIST_ENV].endswith("work/uploaded.sha256")
    attests = [s for s in job["steps"] if "attest-build-provenance" in s.get("uses", "")]
    assert len(attests) == 2
    for step in attests:
        assert "continue-on-error" not in step, step["name"]
        assert set(step["with"]) == {"subject-checksums"}
        assert step["with"]["subject-checksums"].startswith("work/uploaded-")
    last = job["steps"][-1]
    for sid in ("uploaded", "attest", "attest2"):
        assert f"steps.{sid}.outcome == 'failure'" in last["if"], sid
