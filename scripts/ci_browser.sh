#!/usr/bin/env bash
# Install the test browser and its system packages on a GitHub runner.
#
#   scripts/ci_browser.sh        run from tests/site, after npm ci
#
# On December 21 and 23, 2026 Ubuntu's package mirror stalled in the middle of a font
# for ten minutes, and a job used up its time before its first test. So the
# packages get INSTALL_LIMIT_S seconds a try (about 15 are usual) and up to
# three tries; what was already downloaded is kept between them. A last try
# that fails, fails the job.
set -euo pipefail

limit="${INSTALL_LIMIT_S:-100}"
playwright="$PWD/node_modules/.bin/playwright"
for try in 1 2 3; do
  if sudo env "PATH=$PATH" timeout --kill-after=5 "$limit" "$playwright" install-deps chromium; then
    exec "$playwright" install chromium
  fi
  echo "ci_browser: try $try of 3 did not finish in $limit s or failed" >&2
  # A try stopped while it unpacked leaves dpkg waiting for this.
  sudo dpkg --configure -a || true
done
exit 1
