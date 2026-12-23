#!/usr/bin/env bash
# Build the site and test it in a browser.
#
#   scripts/test_site.sh         Every test, at a desk and on a phone, light
#                                and dark, on the kept copy of the data in
#                                tests/site/fixture/, so results do not change
#                                when new days are published.
#   scripts/test_site.sh smoke   Only "every page runs clean", on the site
#                                already rendered in site/_site (the one about
#                                to be deployed, built from the live data, its
#                                card drawn and scripts/prerender.py run).
#   scripts/test_site.sh lighthouse
#                                Lighthouse on every page of the site already
#                                rendered in site/_site: accessibility, SEO
#                                and best-practices scores of at least 0.95,
#                                at most 450 KB of JavaScript
#                                (tests/site/lighthouserc.json). Set CHROME_PATH
#                                where no Chrome is installed.
#   scripts/test_site.sh render  Only build the site from the kept copy of the
#                                data into site/_site, as the default does, with
#                                no test (CI renders once and shares it).
#   scripts/test_site.sh tests [PLAYWRIGHT ARGS...]
#                                Every browser test on the site already in
#                                site/_site, with any arguments passed on (CI
#                                runs one --project per job, side by side).
#   scripts/test_site.sh live [URL]
#                                The same "runs clean" tests on the published
#                                site, plus the two that load the map pages
#                                the way a page reader does. Builds nothing.
#                                Needs network access to the site's host.
#
# Needs Python with quarto-cli 1.11.9 and Node. On a machine without the
# browser (GitHub's runners), set PLAYWRIGHT_INSTALL=1 to download it.
set -euo pipefail
cd "$(dirname "$0")/.."

what="${1:-all}"

if [ "$what" = "live" ]; then
  export SITE_URL="${2:-https://islandtransitdata.org/}"
  cd tests/site
  npm ci --no-audit --no-fund
  npx playwright test smoke.spec.mjs behavior.spec.mjs \
    --grep "runs clean|opened by its address|tile server|without stylesheets"
  exit
fi

if [ "$what" = "lighthouse" ]; then
  cd tests/site
  npm ci --no-audit --no-fund
  rm -rf lighthouse-report .lighthouseci
  npx lhci autorun
  exit
fi

(
  cd tests/site
  npm ci --no-audit --no-fund
  if [ -n "${PLAYWRIGHT_INSTALL:-}" ]; then
    # The site-tests runners already have Chromium's runtime libraries.
    # Avoid repeating apt updates and optional font downloads in every
    # shard. Keep the full dependency install for other environments.
    if [[ "$what" == tests && "${GITHUB_JOB:-}" == site-tests ]]; then
      npx playwright install chromium
    else
      npx playwright install --with-deps chromium
    fi
  fi
)
if [ "$what" != "smoke" ] && [ "$what" != "tests" ]; then
  rm -rf site/data
  cp -r tests/site/fixture/data site/data
  python scripts/site_reports.py site
  quarto render site
  # As the Pages job does: the Replay view's scripts without their comment
  # lines (scripts/atlas_scripts.py), then the index of the docs search
  # (scripts/docs_search.py).
  python scripts/atlas_scripts.py site/_site
  python scripts/docs_search.py site/_site
  # As the Pages job does: the query engine's worker and WebAssembly file,
  # too large for git, copied from the pinned package (tests/site/copy-duckdb.mjs).
  node tests/site/copy-duckdb.mjs site/_site
  # As the Pages job does: the card with the figure, then the figure in the
  # pages' descriptions and in the home page before its script runs.
  node tests/site/make-icons.mjs --card-from site/_site/data/ontime/headline.json --out site/_site
  python scripts/prerender.py site/_site
fi
python scripts/check_site.py site/_site
# The Replay view's files are served without their comments: a parser reads
# the repository's file and the served one, and the two must be the same
# program (tests/site/atlas-equal.mjs). In every mode, so also in the Pages
# job's smoke step, before a deploy.
node tests/site/atlas-equal.mjs site/_site
if [ "$what" = "render" ]; then
  exit
fi

cd tests/site
if [ "$what" = "tests" ]; then
  shift
  # GL_PROBE=1 (CI): first say which WebGL renderer the browser uses here, and how fast.
  if [ -n "${GL_PROBE:-}" ]; then node gl-probe.mjs; fi
  npx playwright test "$@"
elif [ "$what" = "smoke" ]; then
  npx playwright test smoke.spec.mjs --project=desktop-light --project=phone-dark
else
  npx playwright test
fi
