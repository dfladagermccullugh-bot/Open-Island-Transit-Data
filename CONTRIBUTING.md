# Corrections and contributions

This project publishes numbers about a public service, so a wrong number
matters. If you find one, please tell us.

## Report a wrong number

Open an issue with the "Something looks wrong" form (the site's footer link
"Report an issue" leads there; it needs a free GitHub
account). Say which page or file shows the number, which service day and
route it is about, and what you think it should be and why. If you rode the bus or timed it yourself, say
so: timings taken in person are the best check we have.

Every figure is rebuilt from the saved feed by the code in this repository,
so a mistake is nearly always in the code or in one of the reference files
under `reference/`. When we fix one, we raise the version of the code that
changed, the nightly job rebuilds every affected day, and the change is
recorded in [`docs/decisions.md`](docs/decisions.md).

## Ask for data to be removed

Open an issue with the "Question about the data" form. The feeds
describe vehicles only and hold nothing about riders, but if you believe
something here should not be published, we want to hear it. The terms are
in [`LICENSE-DATA.md`](LICENSE-DATA.md).

## Change the code

```bash
pip install -e ".[dev]" -c constraints.txt
ruff check . && ruff format --check .
mypy
pytest
python scripts/check_versions.py
deno test --allow-read supabase/functions/collect/ supabase/functions/standby-prune/
```

If you change the site, also run `scripts/test_site.sh`, which builds it and
tries every page in a browser.

A change to how a number is computed needs:

- a test that fails without it;
- a higher version constant for the stage it touches (for example
  `QUALITY_VERSION`), recorded with `python scripts/check_versions.py --update`
  (CI fails until it is);
- a line in `docs/decisions.md` saying what changed and why, and one in
  `docs/corrections.md` when a published figure moves;
- `docs/methods.md` and `docs/codebook.md` saying what the code does.

You can run the whole nightly chain on your own machine, publishing nothing,
from the published Release files:
`python scripts/rehearse_nightly.py --replay <folder> --from-raw` (the
folder holds a copy of the `data` branch and the Release files; see
`python scripts/rehearse_nightly.py --help`). A rehearsal from the collector
itself, `python scripts/rehearse_nightly.py <date> <empty folder>`, needs the
collector's secret key in `SUPABASE_SECRET_KEY` and works only for the last
7 days.

This project is independent and has no connection to Island Transit. Please
send questions about the bus service itself to Island Transit.
