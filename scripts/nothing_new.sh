#!/usr/bin/env bash
# Did this run change anything on the data branch apart from the gate's reports?
#
#   scripts/nothing_new.sh
#
# Run in the nightly job after the last stage has published to data-staging.
# Compares ./data-branch's HEAD with DATA_BASE, the commit `data` was at when
# the run began (scripts/get_data_branch.sh), ignoring checks/. When nothing
# else differs, the run found no new day and rebuilt nothing: it records
# NOTHING_NEW=1 in $GITHUB_ENV, and the job then skips the gate's commit, the
# promotion and the Site run. The gate itself still runs, and the outside
# monitor is still told how the run ended (plan of December 4, 2026, EB1.5).
#
# Without DATA_BASE (the first run on an empty data branch) the run counts as
# new.
set -euo pipefail
cd data-branch
if [ -z "${DATA_BASE:-}" ]; then
  echo "no data commit to compare with: the run counts as new"
  exit 0
fi
if git diff --quiet "$DATA_BASE" HEAD -- . ':(exclude)checks'; then
  echo "nothing new since data ${DATA_BASE:0:7} apart from checks/: no gate commit, promotion or Site run"
  if [ -n "${GITHUB_ENV:-}" ]; then echo "NOTHING_NEW=1" >> "$GITHUB_ENV"; fi
else
  echo "new files since data ${DATA_BASE:0:7}"
fi
