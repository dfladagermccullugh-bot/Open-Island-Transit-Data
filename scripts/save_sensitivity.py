"""Save the results of the rule tests (EB3) on the data branch.

    python scripts/save_sensitivity.py SENSITIVITY.json ARRIVAL.json DATA_BRANCH

``SENSITIVITY.json`` is the ``--out`` of ``scripts/sensitivity.py`` and
``ARRIVAL.json`` that of ``scripts/arrival_recount.py``, both run on a replay
of the published inputs. The script writes ``checks/sensitivity.json`` in
``DATA_BRANCH`` (a checkout of ``data-staging``): the two results side by
side, with when they were saved and from which commit, so that later work
(the error budget, the comparison with Island Transit) reads published
figures instead of running the tests again. Commit it with
``scripts/publish_data.sh data-staging``; the next gate promotes it.

Both results must cover the same service days, and each must have passed its
own control (the scripts stop otherwise). Nothing here is recomputed.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.common import code_sha, stamp

SAVED_VERSION = "sensitivity-check/0.1.0"
WINDOW = ("first_service_date", "last_service_date", "service_days", "window_s")


def combine(sensitivity: dict[str, Any], arrival: dict[str, Any]) -> dict[str, Any]:
    """The file's content. Raises ValueError when the two cover different days."""
    if any(sensitivity[k] != arrival[k] for k in WINDOW):
        raise ValueError(
            "the two results cover different windows: "
            + ", ".join(f"{k} {sensitivity[k]} / {arrival[k]}" for k in WINDOW)
        )
    if arrival["rules"]["ours"]["on_time"] != sensitivity["variants"]["control"]["on_time"]:
        raise ValueError("the arrival recount's own rule differs from the control run")
    return {
        "version": SAVED_VERSION,
        "saved_at": stamp(),
        "code_sha": code_sha(),
        **{k: sensitivity[k] for k in WINDOW},
        "sources": {
            "sensitivity": "scripts/sensitivity.py",
            "arrival_recount": "scripts/arrival_recount.py",
        },
        "sensitivity": sensitivity,
        "arrival_recount": arrival,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Save the rule tests on the data branch.")
    ap.add_argument("sensitivity", type=Path)
    ap.add_argument("arrival", type=Path)
    ap.add_argument("data", type=Path)
    args = ap.parse_args(argv)
    out = combine(
        *(json.loads(p.read_text(encoding="utf-8")) for p in (args.sensitivity, args.arrival))
    )
    path = args.data / "checks" / "sensitivity.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    print(f"{path}: {out['service_days']} service days, {out['first_service_date']} "
          f"through {out['last_service_date']}")  # fmt: skip
    return 0


if __name__ == "__main__":
    sys.exit(main())
