# Hidden assumptions, written down and checked

Part B2 of the plan of December 2, 2026 (`docs/plan-2026-12-02.md`).

The publishing gate (`pipeline/invariants.py`, rules I1 to I14) checks rules
the code states. This page lists the rules the code relies on but did not
state. Each one is checked in one of three ways:

- **Data**: `scripts/check_assumptions.py` checks it against every archived
  day and every Passio schedule file. The weekly deep-tests workflow runs it
  and puts the result in its run summary.
- **Property**: a Hypothesis test in `tests/properties/` tries it on
  generated inputs (`docs/property-tests.md`).
- **Contract**: CrossHair explores the paths through a small function with a
  solver (`tests/contracts/contracts.py`). "Holds" means it found no
  counterexample within its time limit and the bounds the contract states.
  That is a bounded search, not a complete proof.

A broken assumption is reported to Davin with its counterexample. If fixing
it would change a published figure, it waits for his decision. If it changes
no figure, it is fixed, and a byte-identical replay proves that.

## Results of December 2, 2026

These results cover the archive of November 19 to 30, 2026: 12 days, 26
schedule downloads, about 389,000 bus reports and 102,000 fetches.

| Assumption | Where the code relies on it | Check | Result |
|---|---|---|---|
| No scheduled time is 24:00 or later, so a service day is one Pacific date | `pipeline/archive/days.py`; `events/__main__.py` reads one day's table; `ontime.py` puts a 24:xx time in hour 0 | Data | Holds: 879,604 times |
| Each trip id appears once in a schedule | `schedule.py` and `infer.py` key trips by id and would silently drop a duplicate | Data | Holds: 14,894 trips |
| Along each trip, stop_sequence rises and times never go back | `infer.py` orders stops by stop_sequence and compares times in that order | Data | **Broken: 462 trips in the files.** These are route 6's trips near West Beach in Passio's schedule. The error is in Passio's file and was reported to Passio on November 30; the departures were fixed that day. No new figure is affected: the departure times we compare are in order since November 30 |
| At each stop the arrival is not after the departure | `ontime.classify` measures the arrival at a last stop and the departure elsewhere | Data | **Broken: 22 stop times**, the 4 route 6 trips at West Beach at Norcliffe (stop 178484), still wrong in Passio's file of December 2. Reported to Passio again on December 2. The stop is not a trip's last stop, so the departure is what we measure there |
| Every bus report's own time falls on the Pacific day it is archived under | Days are cut by request time; `infer.py` reads one day's reports | Data | Holds: 388,830 reports |
| A later fetch id was always requested later | `quality/metrics.py` and `tables/build.py` keep a report's first fetch | Data | **Broken twice**: on November 22 at about 8:08 PM Pacific, fetches 29250 and 29251 were requested 25 seconds before fetches 29248 and 29249 (the scheduler ran one request late). All four answers were empty, so no figure is affected |
| The feed's header time equals the request time | Was stated in `CLAUDE.md`; no code reads `header_ts` | Data | **Broken 8 times, by 3 to 5 seconds**, always around 9:27 PM Pacific, when the server answers slowly. The header is the server's answer time. Nothing uses it, so nothing changes |
| A bus never reports two places for the same timestamp | `glitch.timelines` and `continuity` keep the first report seen for a bus and timestamp | Data | **Broken 4 times** on November 24 (buses 17467 twice, 20390, 21513): the feed sent a new position, up to about 700 meters (about 2,300 feet) away, with an old timestamp. We keep the first. A different choice could move a stop time by a few seconds on those trips. **Waiting for Davin** |
| Each bus keeps one label all day, and no two buses share one | Continuity, relays and gate rule I10 follow buses by key | Data | Holds: 243 bus days |
| A share lies between 0 and 1, and is missing when nothing was counted | `stats.share`; seven places round a share inline (`ontime.py` twice, `events/field.py` twice, `quality/__main__.py`, `gaps.py`, `invariants.py`) | Property, contract | Holds |
| A quantile stays within the values, rises with q, and the median of two is their mean | `stats.quantile`, used for every median and range of a day file; pooled prediction medians come from histograms (`predictions.hist_quantile`), bootstrap ranges from `np.quantile` | Property, contract | Holds for deviations of up to a day either way. For integers far beyond any float the function overflows, which no deviation reaches |
| The on-time window is 1 minute early to 5 minutes late, both ends included, and a last-stop arrival is never early | `ontime.classify` | Property, contract | Holds. With the late edge changed to "5 minutes or later", CrossHair finds the counterexample (exactly 300 seconds) at once |
| Every hour falls in exactly one hour band, and the on-time and gaps bands agree | `ontime.HOUR_BANDS` and `gaps.HOUR_BANDS`, two copies of one definition | Property, contract | Holds |
| A clock time reads the same in both parsers | `gtfs/tables.seconds` and `onrequest._seconds` | Contract | Holds for every time of day |
| A content-addressed name keeps the extension and carries 8 hash characters | `common.asset_name`, behind every Release download address | Property, contract | Holds |
| The comparisons' window of 1 and 5 minutes counts exactly what the on-time rule counts | `compare.share_within` against `ontime.classify` | Property | Holds, both ends included |
| A day's figures do not depend on the order of its events | `ontime.summarize`; `stop_sequence_median` is an upper median taken from a sorted list | Property | Holds |
| A zip cut off before its central directory gives the same files | `gtfs/zipread.read_zip` | Property | Holds since December 2. Before that, a stored entry followed by a data descriptor was lost. No archived zip had one (`docs/property-tests.md`) |

## Known and left as they are

- **Banker's rounding.** Deviations are rounded with Python's `round`
  (banker's rounding) before the comparisons recount them. That is already
  a known limit in `CLAUDE.md`: 15 of 13,095 departures fall inside a limit
  by rounding.
- **The upper median.** `stop_sequence_median` is the upper middle value, not
  the shared median of `pipeline/stats.py`. It only orders stops on the
  route pages. Changing it would change published files, so it waits for
  Davin.
- **The zip cache.** `zipread.load_zip` keys its cache by path and hash, but
  does not hash the bytes again. Every caller passes the hash from a manifest
  that was checked when the file was stored.

## How to run the checks

```bash
python scripts/check_assumptions.py --data <copy of the data branch> --cache <dir>
python -m pytest -q tests/properties
crosshair check --analysis_kind=asserts --per_condition_timeout=20 tests/contracts/contracts.py
```
