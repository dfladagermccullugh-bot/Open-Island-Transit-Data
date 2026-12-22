# Open Island Transit Data

[![CI](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/actions/workflows/ci.yml/badge.svg)](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/actions/workflows/ci.yml)
[![Nightly archive](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/actions/workflows/nightly.yml/badge.svg)](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/actions/workflows/nightly.yml)
[![Site](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/actions/workflows/pages.yml/badge.svg)](https://islandtransitdata.org/)

How often are Island Transit's buses on time? Every few seconds, each bus on
Whidbey and Camano Islands in Washington reports where it is, and each
report vanishes as soon as the next one arrives. This project checks the
feed every 20 seconds, day and night, and saves what it says. From that it
figures out how often each bus left its stops on time, and checks how
trustworthy the tracking data is. Everything is free to download.

You can see the results at
<https://islandtransitdata.org/>.

[![Open Island Transit Data: how on time are Island Transit's buses?](site/social-card.png)](https://islandtransitdata.org/)

If you came for the data, the [Download](https://islandtransitdata.org/data.html)
page links straight to every file, and [Use the data](#use-the-data) below
shows how to read them. If you have five minutes and want to see how the
project holds up, [`DEMO.md`](DEMO.md) is a short guided tour.

We have been collecting since November 19, 2026, every 20 seconds, around
the clock. The site's [Methods](https://islandtransitdata.org/methods.html) page gives the exact
definition behind every number, and its [Codebook](https://islandtransitdata.org/codebook.html)
describes every file.

## What you can find here

The Overview (home) page gives the share of departures that left on time over the
last 28 service days (fewer while the archive is younger), says how sure we are of it, names the routes and
times of day that ran late, and has a box where you can type a route or a
stop to jump straight to it. Routes shows a map of every route, colored by
how often its buses left on time, and lets you open any route to see the
stops where its buses fall behind. Stops shows one stop at a time, with
every bus that left it. Trends follows the whole system by hour, day, week
and month. Compare sets Island Transit beside two Washington neighbors,
Skagit Transit and Intercity Transit, timed with the same method. Replay
plays back one service day on the map, each bus colored by how far it ran
from the timetable.

The "Data & docs" link opens the rest: a short index, and
eight pages that share one list of links.

- **Data quality** asks whether the tracking data can be trusted. It shows
  how often the feed misses buses, drops out, goes stale, puts buses off
  their route or predicts arrivals wrongly, and why some departures are
  untimed.
- **Predictions** checks the arrival times that trip-planning apps show
  against when each bus actually left.
- **Explore with SQL** answers set questions about every scheduled departure at a
  timepoint, with SQL you can edit, run in your own browser.
- **Download data** holds every saved update and every table we build from
  them, one file per day. Each complete month also gets a report and
  checksums you can use to check your copies.
- **Methods** gives the exact definition behind every number.
- **Limits & corrections** says plainly what the figures can and can't tell
  you, and lists every correction we have made.
- **Codebook** describes every file and column, and **Glossary** defines
  the terms the site uses.

A departure counts as on time when the bus leaves from 1 minute early to
5 minutes late. We measure it at the stops printed in Island
Transit's timetables, because those are the times riders are promised. When
the tracking can't see a departure, we count it separately and never count
it as late, and the home page shows how far those missing departures could
move the figure.

## How it works

```mermaid
flowchart LR
  B[The bus<br/>GPS reports its location] --> F[Island Transit's live feed<br/>each update replaces the last]
  F -->|every 20 s, day and night| C[Collector<br/>saves what the feed says]
  C -->|each night| N[Nightly checks<br/>stop times, on-time figures,<br/>data quality grades]
  N --> S[Site and free downloads]
```

A small program, the collector, asks the feed for bus locations and arrival
predictions every 20 seconds, and for service alerts every 5 minutes. Every
5 minutes it also saves Island Transit's own rider alerts, the ones on its
website, from a second feed (Simplify Transit). It saves exactly what comes back
and keeps a log of every request, and it runs on a free hosted database
(`supabase/`). A second copy of the collector runs on another free
database in another part of the country and checks the feed once a minute.
It is a spare: each night our script uses its answers only for the minutes
in which the main collector got no good answer. Each night, the previous
day's saved data goes to
[GitHub Releases](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/releases),
one file per day for each table. A list on the `data` branch gives every
file's SHA-256, a fingerprint you can check a download against.

The feed tells us where a bus is, but it never says when the bus left a
stop. So each night our script traces every bus along its route and figures
out when it passed each stop (`pipeline/events/`). The script checks that
work every day against the stop changes the feed itself reports, and we
also time buses in person on route 60 to compare. It also checks the
schedule itself: we copied the times printed in Island Transit's service
guides, and each night our script compares them with the schedule the feed
follows (`timepoints/printed-check.json`).

Our scripts then grade the feed the way survey researchers grade any source
of data (`pipeline/quality/`). Coverage asks whether every scheduled trip
appears at all. Nonresponse looks for gaps and failed requests. Measurement
error covers GPS wobble, stale locations and wrong predictions. Processing
error catches IDs that don't match the schedule, and paradata is the log of
the collection itself.

Each night's new figures go first to a holding branch, `data-staging`. A set
of automatic rules, the publishing gate (`pipeline/invariants.py`), then
checks that every total adds up from the day files, that the stop events
recount to the same on-time figures, and that every file the lists point to
is in the Releases with the same SHA-256. Only when every rule passes does
the `data` branch move forward to what was checked, and only then does the
site rebuild itself with the new numbers (`site/`). So the `data` branch
only ever holds checked figures, and `checks/gate.json` on it says which
rules they passed and when. Each parsed table and stop-event file in the
Releases gets a name that ends in the first 8 characters of its SHA-256, so
a rebuilt file is added beside the old one instead of replacing a file the
`data` branch still points to. The raw files keep plain names, since they
are never rebuilt. Once a week a fresh GitHub computer rebuilds three past
days from raw and checks that every file comes out the same
(`checks/reproduce.json`); `python scripts/reproduce.py --date 2026-11-20`
runs the same check on your own machine.

## Data

| Where | What |
|---|---|
| Releases `raw-YYYY-MM` | Every response from the feed, exactly as received; the request log; the schedule files; the standby collector's answers for the minutes the main collector missed, with its request log; Island Transit's rider alerts as received |
| Releases `parsed-YYYY-MM` | Tables of bus locations, arrival predictions, alerts, Island Transit's rider alerts, and inferred stop arrivals and departures (Parquet); for each complete month, the same departures in the TIDES format (CSV) |
| [`data` branch](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/tree/data) | Daily quality and on-time figures (JSON and CSV), prediction scores, the rider alerts of each day, route shapes, the printed timepoints matched to the schedule's stops, a crosswalk between the two schedule files, monthly reports, the comparisons with Skagit and Intercity, the reports of the official feed validators, the check of the printed timetable against the schedule, `files.csv` listing every Release file with its size, SHA-256 and address, `datapackage.json` describing every table and column for programs, and `checks/gate.json`, the report of the publishing gate every figure on the branch passed, `checks/reproduce.json`, the latest weekly rebuild, and `checks/sensitivity.json`, how much the timing rules move the figures. [`docs/data-branch-readme.md`](docs/data-branch-readme.md) lists every folder |

The [codebook](docs/codebook.md) describes every file and column, the
[methods](docs/methods.md) give the exact definition behind every number,
and the [decisions](docs/decisions.md) log records every design choice and
the reason for it.

## Use the data

The daily figures are small CSV files you can read straight from the `data`
branch. The larger tables are Parquet files in the monthly Releases, one per
day, and `files.csv` on the `data` branch lists each of them with its
address. This reads the on-time table, finds the latest day's stop events,
downloads them and counts what happened at the timepoints:

```python
import urllib.request

import pandas as pd

BASE = "https://raw.githubusercontent.com/dfladagermccullugh-bot/Open-Island-Transit-Data/data"

ontime = pd.read_csv(f"{BASE}/ontime/daily.csv", parse_dates=["service_date"])
print(ontime[["service_date", "observed_share", "on_time_share_of_observed"]].tail())

files = pd.read_csv(f"{BASE}/files.csv")
latest = files[files["table"] == "stop-events"].iloc[-1]
urllib.request.urlretrieve(latest["url"], latest["name"])

events = pd.read_parquet(latest["name"])
print(events[events["is_timepoint"]]["departure_status"].value_counts())
```

The same thing in R and in DuckDB is in [`examples/`](examples/), with a
script that decodes the raw feed answers and a notebook that goes from raw
answers to on time for one route. A workflow runs them all against the
published data every week so they keep working. Every timestamp is in UTC, a service day is a calendar date in
Pacific time, and shares are fractions from 0 to 1.

To check that a download is complete, compare its SHA-256 with the `sha256`
column of `files.csv`. [`datapackage.json`](https://raw.githubusercontent.com/dfladagermccullugh-bot/Open-Island-Transit-Data/data/datapackage.json)
on the `data` branch describes every table and column in a form programs
can read (a Frictionless Data Package that lists every published file); the
[codebook](docs/codebook.md) says the same in words.

To see whether the collector is running right now, ask it for its status:

```bash
curl -s "https://ekczqlmunyumtgtthppb.supabase.co/rest/v1/status_now" \
  -H "apikey: sb_publishable_AWlvBYVrlTz7dEaf7RwwzA_5zRN3af-"
```

## Repository layout

| Path | Contents |
|---|---|
| `supabase/` | The collector: database tables, scheduler, public read-only views, and the collecting function |
| `pipeline/` | Archive, parsing, stop-time inference, quality metrics, monthly reports (Python) |
| `site/` | The public site (Quarto with Observable Plot and Leaflet) |
| `reference/` | Timepoints and times from Island Transit's printed timetables, holidays, the ferry terminal stops, the peer agencies, field observations |
| `scripts/` | Health check, feed check, a local rehearsal of the nightly run and a comparison of two rehearsals, the site's build checks and browser tests, a check of the examples |
| `examples/` | Short scripts that read the data in Python, R and DuckDB, a raw-feed decoder and a raw-to-on-time notebook |
| `.github/workflows/` | The nightly archive, the site build, the watchdog, the comparisons, the official validators, the weekly rebuild, the Zenodo deposit, the weekly run of the examples, the weekly deep tests, a test of the Release uploads, and the tests |
| `schemas/` | JSON Schemas of the summary files that the publishing gate checks |
| `constraints.txt` | The exact library versions every workflow installs, so a library update cannot change a figure unnoticed |
| `tests/` | Tests and fixtures; `tests/site/` holds the browser tests of the site; `tests/golden/` holds what the whole nightly chain writes for a small made-up archive |
| `docs/` | Methods, codebook, decisions, collector setup, field-check guide, the notes from the first checks of the feed, and the README shown on the `data` branch |

## Run the checks yourself

```bash
pip install -e ".[dev]" -c constraints.txt
ruff check . && ruff format --check .
mypy
pytest
python scripts/watchdog.py
python scripts/verify_feed.py
```

```bash
deno test --allow-read supabase/functions/collect/ supabase/functions/standby-prune/
```

```bash
scripts/test_site.sh
```

Once the libraries are installed, `ruff`, `mypy` and `pytest` need no
network. `scripts/test_site.sh` builds the site from a kept copy of the data
and tries every page in a browser, at a desk and on a phone, in the light
and dark themes; it needs Quarto 1.11.9 (`pip install quarto-cli==1.11.9`)
and Node. `watchdog.py` asks the live collector whether it is healthy. Run `verify_feed.py` between about 6 AM and
7 PM Pacific, when buses are sure to be on the road for it to check (weekday
service itself runs from about 3:35 AM to 8:25 PM).

## How this was built

Davin Fladager-McCullough designed this project. He chose the question,
the on-time rule and the stops it is measured at, made or approved every decision
recorded in the [decisions log](docs/decisions.md), and timed buses in
person for the field check. Claude, an AI model made by Anthropic, wrote
the code and the documentation under his direction, which is why the
commits carry Claude as their author. Nothing is published on trust in
either of us: the tests, the publishing gate and the weekly rebuild check
every figure before it reaches the site, and anyone can run the same checks
(see [Run the checks yourself](#run-the-checks-yourself)).

## How to cite

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25140926.svg)](https://doi.org/10.5281/zenodo.25140926)

The archive is on Zenodo:
[https://doi.org/10.5281/zenodo.25140926](https://doi.org/10.5281/zenodo.25140926).
The DOI always points to the newest version. Each closed month adds a
version with its own DOI.

If you use the data or the figures, please credit them as "Open Island
Transit Data, derived from Island Transit's public GTFS feeds," with the
date you downloaded them. [`CITATION.cff`](CITATION.cff) has the same
information in a form reference managers can read. Corrections are welcome:
[`CONTRIBUTING.md`](CONTRIBUTING.md) explains how to report a wrong number
or ask for data to be removed. [`CHANGELOG.md`](CHANGELOG.md) lists every
change to the code behind the figures, with the version that each file
carries.

## Licenses

The code is released under the MIT license ([`LICENSE`](LICENSE)). The data
terms are in [`LICENSE-DATA.md`](LICENSE-DATA.md): Island Transit published
no license for the source feeds, and the tables we derive from them are
CC BY 4.0. The map background on the site is © OpenStreetMap contributors © CARTO.
The feeds describe vehicles only and contain no information about
individual riders.

This project is independent and has no connection to Island Transit or
Passio Technologies. Every number on the site comes from code in this
repository, run on Island Transit's public data.
