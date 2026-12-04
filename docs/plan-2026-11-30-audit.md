# Audit of the plan of November 30 (the error budget), December 3, 2026

The plan of November 30 (`docs/plan-2026-11-30.md`, EB1 to EB7) was
parked until Island Transit and Passio answered. Island Transit answered on
December 3 (Nathan Schultz, Associate Transit Planner), and Davin lifted
the hold. This file checks each item of that plan against the answers and
against the data as published through December 2, and proposes a new
order. It changes nothing by itself: the new order needs Davin's approval.

## 1. What we know now that we did not know on November 30

| What | Source | What it changes |
|---|---|---|
| Island Transit tracks on-time performance with our window, 1 minute early to 5 minutes late, and offers to compare figures | Nathan Schultz, December 3 | The strongest validation available. Before, the only outside check was the field check (5 moments, one trip, one day) |
| Dispatch keeps a record of canceled and missed trips; deadheads show on their internal CAD/AVL system | Nathan Schultz | The trips that sent nothing can be split into "did not run" and "tracking failed", if they share the record |
| Buses are powered down at layovers and recovery time, Harbor Station included; the signal also drops in rural areas | Nathan Schultz | Confirms DQ2 and the November 28 field check. The `layover` quiet spells have a known cause; nonresponse at first stops is structural, not random |
| Cama Beach and Russell Rd at Sunrise Blvd are on request; the 1C and 2C on-request areas vary trip to trip | Nathan Schultz | Confirms the on-request rule of `events/0.9.0`. No change |
| The Passio file is the official schedule; Trillium is legacy. Where the printed guide and the file differ, the file is correct | Nathan Schultz | Confirms the Passio pin and the use of Passio times at printed timepoints. The printed-time check stays a check of the guide, not of the file |
| The feed shows the new trips from the morning of December 27; the file's end date is always set past the next change | Nathan Schultz | The `feed_end_date` worry of EB1 and EB6 is closed (it also rolls daily, `docs/decisions.md`, December 1) |
| Route 9 follows its published path | Nathan Schultz | **Disagrees with our data**: over 13 service days through December 2, 29 of 93 departures at Barrington Dr at Post Office and 28 of 93 at SE Ireland St at SE 8th Ave were timed, against 73 or 74 of 93 at every other route 9 timepoint. A question for the call |
| Route 60 serves South Whidbey High School both ways on every trip, by Maxwelton Rd | Nathan Schultz | **Agrees with our data**: the bus passed the high school stops on 282 of 283 and 274 of 275 tracked trips (`quality/roads.json`). What remains is the route shape, which draws Maxwelton Rd twice near Castle Park (1,700 m never driven): a shape question, not a service one |
| The public feed's alert channel has been empty on every fetch since November 19 (4,048 fetches, 15 bytes each: a header and no alert) | Our fetch log, checked December 3 | Cancellations reach riders by social media, text and email, never through the feed. The feed cannot tell a canceled trip from a lost one; only the dispatch record can |
| Trips that sent nothing are not spread evenly: 17 trips sent no report under their own id on November 30 and 14 on December 1, against 64 over the 9 days November 19 to 27 (and 3 on December 2). Untimed `no_reports` departures: 117 and 78 on those two days, 2 to 73 on other service days | `ontime/days`, `scripts/stale_trip_ids.py` | Losses come in groups by day. This is the reason EB2 exists, now with a clear example. Those two days are worth asking about (cancellations?) |
| Passio's general guidance: a vehicle's trip id should change when the next trip starts; GPS may or may not stop with the engine, by device; a Not in Service bus may show no trip | Passio, December 2 | Our stale trip id rule corrects a feed fault, as intended. No vehicle has ever appeared without a trip id, so a Not in Service bus either keeps an old trip id or goes dark; their CAD/AVL could tell which |

## 2. Item by item

Status: **Done** (by later work), **Open** (still worth doing as written),
**Changed** (still worth doing, differently), **Dropped**.

### EB1. Before the gaps model's first fit

| Item | Status | Why |
|---|---|---|
| Deadline December 4, 08:35 UTC | **Dropped** | The model is held (`gaps/0.6.1`, `HELD`, Davin, December 2). No deadline now |
| 1. Gaps model made sound (clustered errors, Rao–Scott, fit guard, coarser routes) | **Open, changed** | Still needed before `HELD` goes false. Add the Firth test fix from the December 2 review (penalty of the null fit). Add a covariate for the confirmed cause: first stop after a layover. Move it after EB2, which builds the day clusters it needs |
| 2. Outreach: follow-up, call sheet, Public Records Act draft | **Done / changed** | The follow-up went out on December 2 and was answered. The call list is in `docs/data-access.md`. The records request is a fallback only, now that there is a willing contact |
| 3. Honest copy pass | **Partly done** | The copy passes of December 3 named all six untimed reasons and rewrote Limits. Still open: the "Chance" line says "other days would give a slightly different share", but the range resamples trips, not days; the field check's size (one trip, one day) is not stated; tracker clocks and GPS are assumed right without saying so. New: say that the feed carries no alerts, so cancellations are invisible in it |
| 4. Byte-neutral constants refactor | **Open** | `pipeline/quality/roads.py` still repeats `STOP_NEAR_M = 100.0` and `PAIR_S = 120.0` |
| 5. Quieter operations (no empty gate commits or Site deploys) | **Open** | Still six Nightly runs a day, each with a gate commit and a Site deploy. Also remove the stale "floating-point tie" paragraph from `CLAUDE.md` |
| 6. Checks of the day | **Done** | December 1 and December 3 checks |

### EB2. Clustering, untimed reasons by hour, evidence pack

**Open, higher priority.** November 30 and December 1 show losses grouped by
day, so the trip-level range is too narrow. The evidence pack becomes the
call pack: Nathan asked exactly what we need, and these CSVs answer that.
Build the evidence-pack script first (it publishes nothing and needs no
version bump); the rest of EB2 follows as planned.

### EB3. Departure-rule sensitivity

**Open, reordered.** If Island Transit's figures differ from ours, the first
question is how much our own choices (40 m, 120 s, 100 m circles) move the
result. So EB3 comes before the comparison, not after.

### EB4. The error budget on the page

**Open, changed.** The rows stay the same, but the "Measurement" row should
show the agency comparison once there is one, and the "Coverage" row should
say that cancellations are invisible in the feed. It comes last, after the
data it reports.

### EB5. Answers, the call, the field check

| Item | Status | Why |
|---|---|---|
| Record answers | **Done** | `docs/decisions.md` and `docs/data-access.md`, December 3 |
| The call | **Open** | Nathan Schultz, reminder on December 4. The call list needs two more topics (below) |
| `field/0.4.0` with `pull_out` and `pull_in`, and about 20 field moments | **Changed: deferred** | Agency records, if shared, are far stronger ground truth than moments timed by hand. Keep the field check as it is unless the agency shares nothing |
| Records request about December 11 | **Changed** | Only if the call brings nothing |

### EB6. December 27 readiness

**Open, smaller.** The `feed_end_date` item is closed. Still to do: look at
Island Transit's December page, the December Whidbey guide OCR, the
on-request marks for December 27. The scheduled tasks of December 27, 28
and 31 stay.

### EB7. Reminders

**Open, D1 sooner.** The database grows about 4 MB a day (99 MB on
November 27, 124 MB on December 3; `fetch_log` 21 MB to 44 MB). At that
rate the watchdog's 300 MB warning comes about mid-January and the 500 MB
limit about early March, not April.

### Findings of the outside review (December 2) that change a figure

**Open, unchanged by the answers.** None of them depends on Island
Transit or Passio. Each needs a version bump and a rebuild, so they are best
done together, in one rebuild, before EB2's rebuild or with it:
`shape_fit` denominator, stop placement on loops, relays, monthly versions
line, the "weekend" printed label, secondary modules before the glitch
filter, integer types. The Firth test fix goes with EB1.

## 3. New items

| Item | What | When |
|---|---|---|
| N1. Agency comparison | Compare our on-time figures with Island Transit's, by route and day or month. First learn their method: departure or arrival, which stops, how they treat missing AVL data and canceled trips. A script first, then a page section if the figures hold up | After the call; needs their figures |
| N2. Canceled and missed trips | If dispatch shares its record, a reviewed `reference/canceled-trips.csv`. Trips that did not run would be excluded and reported separately, as feed-marked cancellations are now (`pipeline/canceled.py`). This changes a definition: Davin decides, with numbers | After the call; needs their record |
| N3. Call pack | An updated list of trips that sent nothing, through December 2 (the November 30 and December 1 groups included), and the route 9 counts, as CSVs Davin can send after the call | Before the call |
| N4. Feed alerts on the page | One plain sentence on Limits and Data quality: Passio's feed has carried no alerts since collection began | With the copy items of EB1.3 |
| N5. Archive Island Transit's own alerts | **Collection started December 3, 23:20 UTC** (`collect/0.4.0`, `agency_alert_fetch`); archiving to the Releases and parsing still to do. Found December 3: Simplify Transit publishes Island Transit's rider alerts as a GTFS-Realtime feed (`docs/decisions.md`). Collect it every 5 minutes with the bus feeds (`collect` redeploy, instrument change), then parse it and match its Trillium route ids through the crosswalk. Gives detours and, if posted, canceled trips, which the bus feed never carries | Soon: the feed keeps only current alerts, and the parade detours of December 5 and 6 are in it now. Needs Davin |

**Two topics added to the call list** (`docs/data-access.md`, December 3): how they
compute their on-time figures (for N1), and what happened on November 30
and December 1 (17 and 14 trips sent nothing).

## 4. Proposed order

| Phase | Work | Changes a figure? | Needs Davin |
|---|---|---|---|
| 0. Before the call (December 4) | N3 call pack (the two call topics are already added) | No | Send the CSVs to Nathan after the call, if he wants them |
| 1. Cleanups | EB1.3 copy items and N4; EB1.4 constants; EB1.5 quieter nightly | No | Final wording |
| 2. Correctness rebuild | The outside review's findings that change a figure, in one rebuild | Yes, small | Approve the batch, with before and after figures |
| 3. Uncertainty | EB2 (day and bus-day ranges, reasons by hour), then EB1.1 (gaps model, `HELD` false) | Ranges only; the headline value does not move | Which range to publish as "chance" |
| 4. Validation | EB3 sensitivity, then N1 agency comparison, N2 canceled trips if the records come | N2 does | N2 rule; how to show N1 |
| 5. The budget | EB4 on Limits and Methods | No | Placement and wording |
| Alongside | EB6 December 27 readiness (week of December 20); D1 `fetch_log` before mid-January | No | D1 |

## 5. Decisions for Davin

1. Approve this order (or change it).
2. Phase 0: shall Claude build the call pack before the call?
3. D1 (`fetch_log` pruning): now due before mid-January, earlier than thought.
4. Later, with numbers: the phase 2 batch; the "chance" range; the N2 rule.

## 6. Davin's answers (December 3)

- N5 alerts feed: **approved and done** (`collect/0.4.0`, collection from
  December 3, 23:20 UTC). Archiving and parsing still to do.
- EB1.4 constants cleanup, EB1.5 quieter nightly, the correctness rebuild,
  EB3 rule sensitivity, EB4 the limits table, EB6 December 27 (week of
  December 20): agreed.
- EB1.3 copy fixes: agreed.
- Field check: only route 60 is practical for Davin; it stays a route 60
  spot check.
- Open, explained to Davin the same day: the gaps model's value (EB1.1),
  why trips fail in groups (EB2), what the agency comparison is for (N1),
  how often a canceled-trip record needs to come (N2), the call itself (N3).
- D1 storage: Davin asked about moving old data to an outside archive. The
  raw responses and the daily fetch logs are already copied to GitHub
  Releases each night; only the database copy of the fetch log grows. Answer
  pending.

## 7. Davin's decisions (December 3, evening)

Davin took the three recommendations:

1. **The new order (section 4) is approved.** A fresh plan built on it comes
   next, for a new session.
2. **The gaps model is parked.** It stays held (`gaps/0.6.1`, `HELD`); the
   site keeps the descriptive tables and the weighted share. EB1.1 leaves the
   plan; revisit only if agency data raise new questions.
3. **D1 approved:** delete a day's `fetch_log` rows from the database once a
   ranged GET confirms its `fetch-log-<date>.csv` in the Release, like
   `prune_raw`, logged to `prune_log`; due before mid-January. The working
   rule "never delete `fetch_log` rows" is rewritten with it.

Set aside for later (Davin): Zenodo (D4), the one-bus-two-places choice
(B2, kept as is), closing anonymous raw reads (D2), GitHub settings, README
wording, moving the repository.

Call pack for the December 4 call: `island-transit-call-pack.xlsx` (66 trips
with no usable locations, November 19 from 1:24 PM to December 2; counts by
day; route 9 timepoints), sent to Davin privately, not in the repository.
