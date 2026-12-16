# Data branch

The jobs of [Open Island Transit Data](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data) write this branch: the nightly job, and during the day the comparisons, the official validators and the weekly rebuild.
Nothing here is edited by hand, and nothing arrives here unchecked: the
jobs write to the `data-staging` branch first, and this branch moves forward
to what they wrote only when every rule of the publishing gate passes. The
gate's report is `checks/gate.json`. The large files (the raw archive and the
parsed tables) are in the repository's [Releases](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/releases); this
branch holds the small ones and the lists of what the Releases contain.

| File or folder | Contents |
|---|---|
| `files.csv` | Every file in the Releases, one row each: its service day, the table it holds, its plain name, its name in the Release (for parsed tables and stop events uploaded since November 28, 2026, the plain name with the first 8 characters of its SHA-256 added), its size, its SHA-256 and the address to download it from |
| `checks/` | `gate.json`: the report of the publishing gate this branch passed (the rules, what they found, the commit checked and when). `gate-light.json`: the same for the light gate run when comparisons or validator reports are added during the day. `reproduce.json`: the last weekly rebuild of three days from raw on a fresh machine, file by file. `sensitivity.json`: how much each timing rule moves the figures |
| `datapackage.json` | Every table and column, with types and units, in the [Data Package](https://datapackage.org) format that R, Python and other tools can read |
| `manifest/` | `raw.json`, `parsed.json` and `events.json` list every archived service day with its files in Releases, their sizes and SHA-256 hashes. `agency-alerts.json` does the same for Island Transit's rider alerts, and `tides.json` for each month's TIDES files. `static.json` lists the schedule versions and the one pinned to each day |
| `quality/` | Daily feed-quality figures: one JSON file per day in `days/`, `daily.csv` with the headline figures, `periods.json` by hour, day, week and month, `notes.json` with the automatic checks' notes, `gaps.json` on whether missed trips happen at random, and in `roads/` and `roads.json` the stops buses skipped and the roads they drove instead |
| `ontime/` | Daily on-time summaries: one JSON file per day in `days/`, `daily.csv`, `routes.csv`, the headline in `headline.json`, the routes and times of day that ran worst in `highlights.json`, figures by period in `periods.json`, the 28-day route tables in `recent.json`, and the field check in `field-check.json` |
| `predictions/` | How close the feed's arrival predictions came: one JSON file per day and `summary.json` for the last 28 service days |
| `timepoints/` | The stops printed in Island Transit's timetables, matched to the schedule's stops |
| `crosswalk/` | Links between the Passio and Trillium schedule files |
| `maps/` | Route shapes and timepoint stops for the site's map |
| `reports/` | One report for each complete month |
| `alerts/agency/` | Island Transit's own rider alerts, one JSON file per day (measurement only) |
| `compare/` | The samples from Skagit Transit and Intercity Transit, timed with the same method, and `summary.json` |
| `validation/` | The reports of the official GTFS validators: `static/` for the schedule, `realtime/` for the live feed |

Every file and column is described in the [codebook](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/blob/main/docs/codebook.md),
and every definition in the [methods](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/blob/main/docs/methods.md). The
terms of use are in [LICENSE-DATA.md](https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/blob/main/LICENSE-DATA.md).
