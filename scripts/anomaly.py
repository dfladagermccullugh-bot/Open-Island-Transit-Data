"""Does the latest service day need a person's attention? Three tiers.

    python scripts/anomaly.py --data data-branch                 # print, exit by tier
    python scripts/anomaly.py --data data-branch --write-notes   # also quality/notes.json

Each figure of the latest service day is compared with the same kind of day
(weekday, Saturday, Sunday) over the 28 service days before it: the median
and the median absolute deviation (MAD), with a floor so a run of identical
days does not make every small change look huge. Its distance from usual is
z = (value - median) / (1.4826 * MAD). With fewer than 5 such days, fixed
limits are used instead.

- Tier 1, problem (exit 4; the watchdog fails its run): a publishing rule
  fails (``pipeline/invariants.py``, light set); a service day without stop
  events; no scheduled trips; trip ids that stop matching the schedule
  (below 95%); trip coverage far below usual (z < -4, or 15 points); a day
  still unprocessed 36 hours after it ended; a scheduled workflow that
  GitHub turned off for inactivity; the dispatch token expiring within 7
  days; ``data-staging`` ahead of ``data`` for more than 26 hours (the
  publishing gate has held the new figures back that long).
- Tier 2, look (exit 1; a comment on the "Data check" issue): many more
  impossible jumps than usual (z > 4 and more than 20); position age (95th
  percentile) more than twice usual; off-shape share well above usual
  (z > 3); timepoint coverage well below usual (z < -3); on-time share far
  from usual (|z| > 4); a route whose trips run a steady few minutes off the
  timetable; feed agreement (check 2) below 90%; fewer printed timepoint
  names tied to a stop than the day before; the token expiring within 21
  days; an error code from the official validators that the schedule
  version or the week before did not have (``pipeline/feed_validation.py``);
  the publishing gate failed on ``data-staging`` (its failed rules are
  named); the weekly rebuild from raw (``scripts/reproduce.py``,
  ``checks/reproduce.json``) found a file that differs from the published one.
- Tier 3, information (exit 3; nothing fails): a new Passio schedule
  version (and the validator's errors in it), schedule downloads that
  disagreed, canceled trips, the holiday list running out, the first
  realtime validator report.

Exit 0: nothing to say; 2: the figures could not be read. ``--write-notes``
writes every finding to ``quality/notes.json`` for the site. Standard
library only (``tests/test_light_imports.py``).
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline.common import utcnow
from pipeline.config import PACIFIC
from pipeline.stats import median

NOTES_VERSION = "notes/0.1.0"
BASELINE_DAYS = 28
MIN_HISTORY = 5
MAD_SCALE = 1.4826
UNPROCESSED_AFTER = timedelta(hours=36)
TOKEN_PROBLEM_DAYS = 7
TOKEN_LOOK_DAYS = 21
STAGING_AHEAD = timedelta(hours=26)
GATE_REPORTS = ("checks/gate.json", "checks/gate-light.json")

# Metric: (daily.csv column, MAD floor, the check, fixed limit with little history).
# Each check names the tier and the direction that is a finding.
CHECKS = [
    ("trip_coverage", 0.02, ("problem", "low", 4.0), 0.80),
    ("impossible_jumps", 2.0, ("look", "high", 4.0), 20),
    ("off_shape_share", 0.005, ("look", "high", 3.0), 0.08),
    ("timepoint_coverage", 0.02, ("look", "low", 3.0), 0.60),
]
ON_TIME_FLOOR = 0.03
ON_TIME_Z = 4.0
JUMPS_MIN = 20
AGE_P95_RATIO = 2.0
AGE_P95_FIXED = 30.0
FEED_AGREEMENT_MIN = 0.90
MATCH_RATE_MIN = 0.95
COVERAGE_DROP = 0.15
RESOLVED_DROP = 0.005
END_STOP_GAP = 0.10  # a trip's first or last stops timed this much less often than its middle
PRINTED_EXACT_MIN = 0.95  # as pipeline.gtfs.printed.EXACT_NOTE_BELOW (light: not imported)


@dataclass
class Findings:
    problems: list[str] = field(default_factory=list)
    looks: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def add(self, tier: str, text: str) -> None:
        {"problem": self.problems, "look": self.looks, "note": self.notes}[tier].append(text)

    def exit_code(self) -> int:
        if self.problems:
            return 4
        if self.looks:
            return 1
        return 3 if self.notes else 0


def day_type(d: date) -> str:
    """As ``pipeline.common.schedule_day``, without the pipeline (standard library only)."""
    return {5: "saturday", 6: "sunday"}.get(d.weekday(), "weekday")


def _num(row: dict[str, str] | None, key: str) -> float | None:
    try:
        return float((row or {}).get(key) or "")
    except ValueError:
        return None


def _yes(value: str | None) -> bool:
    return (value or "").strip().lower() == "true"


def service_rows(rows: list[dict[str, str]]) -> list[dict[str, str]]:
    return [r for r in rows if _yes(r.get("service_expected", "true"))]


def baseline(
    history: list[dict[str, str]], key: str, floor: float
) -> tuple[float, float, int] | None:
    """(median, scaled MAD with its floor, days) of ``key`` over ``history``."""
    values = [v for r in history if (v := _num(r, key)) is not None]
    if not values:
        return None
    mid = median(values)
    assert mid is not None
    mad = median([abs(v - mid) for v in values])
    assert mad is not None
    return mid, max(MAD_SCALE * mad, floor), len(values)


def history_of(service: list[dict[str, str]], last: dict[str, str]) -> list[dict[str, str]]:
    """The same kind of day as ``last`` among the service days before it."""
    kind = day_type(date.fromisoformat(last["service_date"]))
    same = [r for r in service[:-1] if day_type(date.fromisoformat(r["service_date"])) == kind]
    return same[-BASELINE_DAYS:]


def check_figures(
    f: Findings, quality: list[dict[str, str]], ontime: list[dict[str, str]],
    ontime_day: dict[str, Any] | None,
) -> None:  # fmt: skip
    """The figures of the latest service day against usual."""
    service = service_rows(quality)
    if not service:
        return
    last, before = service[-1], history_of(service, service[-1])
    day = last["service_date"]
    if last.get("complete", "true").lower() == "false" or (
        last.get("timepoint_coverage", "x") == "" and "timepoint_coverage" in last
    ):
        f.add("problem", f"{day}: the quality file has no stop-event figures (stop events missing)")
    trips, match = _num(last, "scheduled_trips"), _num(last, "trip_id_match_rate")
    if trips == 0:
        f.add("problem", f"{day}: the schedule lists no trips, on a day when service is expected")
    if match is not None and match < MATCH_RATE_MIN:
        f.add("problem", f"{day}: only {match:.0%} of position reports carry a trip id found in "
              f"the schedule version used ({last.get('passio_version')}); if the schedule "
              "changed that day, add a row to reference/static-pin-overrides.csv")  # fmt: skip
    for key, floor, (tier, way, limit), fixed in CHECKS:
        x = _num(last, key)
        if x is None:
            continue
        base = baseline(before, key, floor)
        if base is None or base[2] < MIN_HISTORY:
            bad = x < fixed if way == "low" else x > fixed
            if bad:
                f.add(tier, f"{day}: {key} {x:g} is past the fixed limit {fixed:g} "
                      "(fewer than 5 days of the same kind to compare with)")  # fmt: skip
            continue
        mid, spread, n = base
        z = (x - mid) / spread
        bad = z < -limit if way == "low" else z > limit
        if key == "impossible_jumps":
            bad = bad and x > JUMPS_MIN
        if key == "trip_coverage":
            bad = bad or x < mid - COVERAGE_DROP
        if bad:
            f.add(tier, f"{day}: {key} {x:g}, usual {mid:g} over {n} days of the same kind "
                  f"(z = {z:+.1f})")  # fmt: skip
    age, base = _num(last, "position_age_s_p95"), baseline(before, "position_age_s_p95", 0.5)
    if age is not None:
        usual = base[0] if base and base[2] >= MIN_HISTORY else None
        if (usual is not None and age > AGE_P95_RATIO * usual) or (
            usual is None and age > AGE_P95_FIXED
        ):
            f.add(
                "look", f"{day}: position age (95th percentile) {age:g} s, usual {usual or 'n/a'}"
            )
    resolved = _num(last, "timepoint_names_resolved_share")
    prev = _num(service[-2], "timepoint_names_resolved_share") if len(service) > 1 else None
    if resolved is not None and prev is not None and resolved < prev - RESOLVED_DROP:
        f.add("look", f"{day}: {resolved:.1%} of printed timepoint names are tied to a stop, down "
              f"from {prev:.1%}; check the timetable list and its overrides")  # fmt: skip
    if len(service) > 1 and last.get("passio_version") != service[-2].get("passio_version"):
        f.add("note", f"{day} is the first day on a new Passio schedule version "
              f"{last.get('passio_version')}")  # fmt: skip
    if _yes(last.get("passio_changed_during_day")):
        f.add("note", f"{day}: the schedule downloads disagreed that day; pinned as "
              f"{last.get('passio_basis')}")  # fmt: skip
    if _num(last, "canceled_trips"):
        f.add(
            "note", f"{day}: the feed marked {_num(last, 'canceled_trips'):.0f} trips as canceled"
        )

    o_service = service_rows(ontime)
    if o_service:
        o_last = o_service[-1]
        o_before = history_of(o_service, o_last)
        share = _num(o_last, "on_time_share_of_observed")
        base = baseline(o_before, "on_time_share_of_observed", ON_TIME_FLOOR)
        if share is not None and base and base[2] >= MIN_HISTORY:
            z = (share - base[0]) / base[1]
            if abs(z) > ON_TIME_Z:
                f.add("look", f"{o_last['service_date']}: on time {share:.1%}, usual "
                      f"{base[0]:.1%} (z = {z:+.1f})")  # fmt: skip
        agree = _num(o_last, "feed_agreement_share")
        if agree is not None and agree < FEED_AGREEMENT_MIN:
            f.add("look", f"{o_last['service_date']}: only {agree:.1%} of inferred departures "
                  "agree with the feed (check 2)")  # fmt: skip
    flagged = (
        ((ontime_day or {}).get("validation") or {}).get("trip_offsets", {}).get("flagged_routes")
    )
    if flagged and ontime_day:
        f.add("look", f"{ontime_day['service_date']}: trips of routes {', '.join(flagged)} run a "
              "steady few minutes off the timetable; is the right schedule pinned?")  # fmt: skip


def check_processed(
    f: Findings, quality: list[dict[str, str]], first: str | None, now: datetime
) -> None:
    """A service day still not processed 36 hours after it ended."""
    if not first:
        return
    done = {r["service_date"] for r in quality if r.get("complete", "true").lower() != "false"}
    day = date.fromisoformat(first)
    today = now.astimezone(PACIFIC).date()
    while day < today:
        ended = datetime.combine(day + timedelta(days=1), time.min, tzinfo=PACIFIC)
        if now - ended > UNPROCESSED_AFTER and day.isoformat() not in done:
            f.add("problem", f"service day {day} is still not processed, "
                  f"{(now - ended).total_seconds() / 3600:.0f} hours after it ended")  # fmt: skip
        day += timedelta(days=1)


def _gate(folder: Path, name: str) -> dict[str, Any] | None:
    path = folder / name
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    except ValueError:
        return None


def check_staging(
    f: Findings, data: Path, staging: Path, heads: tuple[str | None, str | None], now: datetime
) -> None:
    """``data`` moves to ``data-staging`` only when the publishing gate
    passes (``scripts/promote_data.sh``). ``heads`` is (data, staging)
    commit. Staging ahead of data is normal for the minutes a run takes; a
    failed gate is something to look at, and new figures held back more than
    26 hours (since data last moved) a problem."""
    data_head, staging_head = heads
    if not data_head or not staging_head or data_head == staging_head:
        return
    for name in GATE_REPORTS:
        g = _gate(staging, name)
        if g and g.get("passed") is False:
            shown = "; ".join(g.get("problems", [])[:5])
            more = len(g.get("problems", [])) - 5
            f.add("look", f"the publishing gate ({g.get('mode', '?')}) failed on data-staging at "
                  f"{g.get('ran_at')}: {shown}{f' (and {more} more)' if more > 0 else ''}; the "
                  "data branch and the site stay at the last checked figures")  # fmt: skip
    moved = [_when(g.get("ran_at")) for n in GATE_REPORTS if (g := _gate(data, n))]
    last = max((m for m in moved if m), default=None)
    if last is not None and now - last > STAGING_AHEAD:
        f.add(
            "problem",
            f"data-staging has been ahead of data for more than "
            f"{STAGING_AHEAD.total_seconds() / 3600:.0f} hours (data last moved at "
            f"{last.isoformat(timespec='minutes')}); new figures are not reaching readers",
        )


def check_reproduce(f: Findings, data: Path) -> None:
    """The last weekly rebuild of published days from raw, on a fresh runner:
    every rebuilt file should equal the published one."""
    r = _gate(data, "checks/reproduce.json")
    if not r or not r.get("days_compared") or r.get("all_identical"):
        return
    bad = []
    for day in r.get("days", []):
        names = [x["name"] for x in day.get("files", []) + day.get("day_files", [])
                 if not x.get("same")]  # fmt: skip
        if names:
            bad.append(f"{day['service_date']} ({', '.join(names)})")
    f.add("look", f"the rebuild from raw on {r.get('ran_at')} ({r.get('machine')}) found files "
          f"that differ from the published ones: {'; '.join(bad)}; the same code should make "
          "the same bytes on any machine")  # fmt: skip


def _when(text: Any) -> datetime | None:
    try:
        return datetime.fromisoformat(str(text)) if text else None
    except ValueError:
        return None


def check_token(
    f: Findings, expires: datetime | None, now: datetime, status: int | None = None
) -> None:
    """The dispatch token's expiry, and since migration 0011 the HTTP status
    of the collector's last check of it: anything but a 2xx means GitHub
    refused it, and the jobs the collector starts on GitHub stop."""
    if status is not None and not 200 <= status < 300:
        f.add("problem", f"GitHub refused the dispatch token at its last check (HTTP {status}); "
              "make a new one and store it as github_dispatch_token")  # fmt: skip
    if expires is None:
        return
    days = (expires - now).total_seconds() / 86400
    if days <= TOKEN_PROBLEM_DAYS:
        f.add("problem", f"the dispatch token expires {expires:%B %d, %Y} ({days:.0f} days); "
              "make a new one and store it as github_dispatch_token")  # fmt: skip
    elif days <= TOKEN_LOOK_DAYS:
        f.add("look", f"the dispatch token expires {expires:%B %d, %Y} ({days:.0f} days)")


SITE_BEHIND_DAYS = 3


def check_site(f: Findings, data_through: date | None, now: datetime) -> None:
    """The live site's figures (``status_now.site_data_through``, read from
    the site every 6 hours since migration 0007) more than three days behind.
    Holidays add a day, so a day or two behind is ordinary."""
    if data_through is None:
        return
    behind = (now.astimezone(PACIFIC).date() - data_through).days
    if behind > SITE_BEHIND_DAYS:
        f.add("look", f"the live site's figures run through {data_through:%B %d, %Y}, "
              f"{behind} days ago; did the site job stop deploying?")  # fmt: skip


def check_workflows(f: Findings, states: dict[str, str]) -> None:
    for name, state in sorted(states.items()):
        if state == "disabled_inactivity":
            f.add("problem", f"GitHub turned off the scheduled workflow {name} for inactivity; "
                  "turn it on again in the Actions tab")  # fmt: skip


def check_positions(f: Findings, quality: list[dict[str, str]]) -> None:
    """A note when the latest service day timed a trip's first or last stops
    more than ``END_STOP_GAP`` less often than its middle stops (columns
    since quality/0.8.0)."""
    service = service_rows(quality)
    if not service:
        return
    last = service[-1]
    middle = _num(last, "middle_stop_timepoint_coverage")
    if middle is None:
        return
    for pos in ("first", "last"):
        x = _num(last, f"{pos}_stop_timepoint_coverage")
        if x is not None and x < middle - END_STOP_GAP:
            f.add("note", f"{last['service_date']}: {pos} stops timed {x:.1%}, middle stops "
                  f"{middle:.1%}")  # fmt: skip


def check_printed(f: Findings, data: Path) -> None:
    """A note when fewer than ``PRINTED_EXACT_MIN`` of the times printed in
    the timetable in effect match Passio's schedule to the minute
    (``timepoints/printed-check.json``, written by the static stage), or when
    that timetable's times have not been compared."""
    path = data / "timepoints" / "printed-check.json"
    if not path.exists():
        return
    doc = json.loads(path.read_text())
    current = doc.get("current")
    entry = next((e for e in doc.get("references", [])
                  if e.get("reference") == current and e.get("in_effect")), None)  # fmt: skip
    if entry is None:
        f.add("note", f"the printed times of the timetable in effect ({current}) are not "
              "in reference/, so they were not compared with the schedule")  # fmt: skip
        return
    exact = entry.get("exact_share")
    if exact is not None and exact < PRINTED_EXACT_MIN:
        f.add("note", f"printed timetable of {current}: {exact:.1%} of {entry['compared']} "
              f"printed times match the schedule to the minute (below "
              f"{PRINTED_EXACT_MIN:.0%}); see timepoints/printed-check.json")  # fmt: skip


STANDBY_FIRST_DAY = "2026-11-28"  # as pipeline/archive/standby.py (kept light here)


def check_standby(f: Findings, raw: dict[str, Any], now: datetime) -> None:
    """The standby collector, from the ``standby`` blocks of
    ``manifest/raw.json``: a look when the latest archived day was not read
    from it a day after it was archived, or could not be read at all; a note
    when it filled minutes the main collector missed."""
    days = sorted(d for d in raw.get("days", {}) if d >= STANDBY_FIRST_DAY)
    if not days:
        return
    last = days[-1]
    block = raw["days"][last].get("standby") or {}
    status = block.get("status")
    age = now.astimezone(PACIFIC).date() - date.fromisoformat(last)
    if status is None and age > timedelta(days=2):
        f.add("look", f"{last}: the standby collector has not been read for this day")
    elif status == "unavailable":
        f.add("look", f"{last}: the standby collector could not be read for this day")
    for d in days[-7:]:
        used = (raw["days"][d].get("standby") or {}).get("minutes_used") or {}
        if any(used.values()):
            parts = ", ".join(f"{n} of {feed}" for feed, n in used.items() if n)
            f.add(
                "note", f"{d}: the standby collector filled minutes the main one missed ({parts})"
            )


def check_holidays(
    f: Findings, last_holiday: date | None, today: date, warn_days: int = 60
) -> None:
    if last_holiday is not None and (last_holiday - today).days <= warn_days:
        f.add("note", f"the list of no-service holidays ends on {last_holiday.isoformat()}: "
              "add next year's dates to reference/no-service-days.csv")  # fmt: skip


VALIDATION_FRESH = timedelta(hours=36)


def _errors(report: dict[str, Any] | None) -> dict[str, int]:
    """Error codes of a validator summary (``pipeline/feed_validation.py``)."""
    if not report:
        return {}
    if "notices" in report:
        return {n["code"]: n["count"] for n in report["notices"] if n["severity"] == "ERROR"}
    return {r["code"]: r["occurrences"] for feed in report.get("feeds", {}).values()
            for r in feed.get("rules", []) if r["severity"] == "ERROR"}  # fmt: skip


def _codes(errors: dict[str, int]) -> str:
    return ", ".join(f"{c} ({n})" for c, n in sorted(errors.items()))


def check_validation(f: Findings, data: Path, quality: list[dict[str, str]], now: datetime) -> None:
    """What the industry's validators said. A schedule version is compared
    with the one before it on the day it is first used; a weekly realtime
    report with the report before it, while it is fresh."""
    folder = data / "validation"
    service = service_rows(quality)
    if service and len(service) > 1:
        new, old = service[-1].get("passio_version"), service[-2].get("passio_version")
        path = folder / "static" / f"{new}.json"
        if new != old and path.exists():
            errors = _errors(json.loads(path.read_text()))
            before_path = folder / "static" / f"{old}.json"
            before = _errors(json.loads(before_path.read_text())) if before_path.exists() else None
            added = {c: n for c, n in errors.items() if before is not None and c not in before}
            day = service[-1]["service_date"]
            if added:
                f.add("look", f"{day}: the schedule validator finds errors in the new Passio "
                      f"schedule that the one before did not have: {_codes(added)}")  # fmt: skip
            elif errors:
                f.add("note", f"{day}: the schedule validator's errors in "
                      f"the new Passio schedule: {_codes(errors)}")  # fmt: skip
    reports = sorted((folder / "realtime").glob("*.json")) if (folder / "realtime").exists() else []
    if not reports:
        return
    latest = json.loads(reports[-1].read_text())
    checked = datetime.fromisoformat(latest.get("checked_at", "1970-01-01T00:00:00+00:00"))
    if now - checked > VALIDATION_FRESH:
        return
    errors = _errors(latest)
    before = _errors(json.loads(reports[-2].read_text())) if len(reports) > 1 else None
    added = {c: n for c, n in errors.items() if before is not None and c not in before}
    day = latest.get("service_date", reports[-1].stem)
    if added:
        f.add("look", f"{day}: the realtime validator finds errors in the live feed that it "
              f"did not find the week before: {_codes(added)}")  # fmt: skip
    elif errors and before is None:
        f.add("note", f"{day}: the realtime validator's errors in the live feed: {_codes(errors)}")


def read_rows(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def latest_service_day(ontime: list[dict[str, str]]) -> str | None:
    """The last day with service in ``ontime/daily.csv``: the day after a
    holiday, the last row is the holiday, which has no figures to check."""
    service = service_rows(ontime)
    return service[-1]["service_date"] if service else None


def evaluate(data: Path, now: datetime, last_holiday: date | None = None,
             token_expires: datetime | None = None, workflows: dict[str, str] | None = None,
             gate: bool = True, site_through: date | None = None,
             staging: Path | None = None,
             heads: tuple[str | None, str | None] = (None, None),
             token_status: int | None = None) -> Findings:  # fmt: skip
    """Every finding for a data branch checkout (and, with ``staging``, the
    data-staging checkout beside it)."""
    f = Findings()
    quality = read_rows(data / "quality" / "daily.csv")
    ontime_path = data / "ontime" / "daily.csv"
    ontime = read_rows(ontime_path) if ontime_path.exists() else []
    latest = latest_service_day(ontime)
    day_path = data / "ontime" / "days" / f"{latest}.json"
    ontime_day = json.loads(day_path.read_text()) if latest and day_path.exists() else None
    if gate:
        from pipeline import invariants

        res = invariants.run(data, light_only=True)
        for p in res.problems:
            f.add("problem", f"publishing rule {p}")
    check_figures(f, quality, ontime, ontime_day)
    raw = json.loads((data / "manifest" / "raw.json").read_text()) if (
        data / "manifest" / "raw.json").exists() else {"days": {}}  # fmt: skip
    check_processed(f, quality, min(raw["days"], default=None), now)
    check_token(f, token_expires, now, token_status)
    check_site(f, site_through, now)
    check_workflows(f, workflows or {})
    check_holidays(f, last_holiday, now.astimezone(PACIFIC).date())
    check_validation(f, data, quality, now)
    check_positions(f, quality)
    check_printed(f, data)
    check_reproduce(f, data)
    check_standby(f, raw, now)
    if staging is not None:
        check_staging(f, data, staging, heads, now)
    return f


def notes_file(f: Findings, quality_last: str | None) -> dict[str, Any]:
    """The findings for the site. No time stamp: the file changes only when
    a finding does, so a nightly run with nothing new publishes nothing."""
    tier = "problem" if f.problems else "look" if f.looks else "note" if f.notes else "ok"
    return {
        "notes_version": NOTES_VERSION,
        "latest_service_date": quality_last,
        "status": tier,
        "problems": f.problems,
        "looks": f.looks,
        "notes": f.notes,
    }


def report(f: Findings, now: datetime) -> str:
    lines = [f"Data check at {now.isoformat(timespec='seconds')}"]
    for title, items in (("Problem", f.problems), ("Look", f.looks), ("Note", f.notes)):
        lines += [f"- {title}: {x}" for x in items]
    if len(lines) == 1:
        lines.append("data OK")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Tiered checks of the latest service day.")
    ap.add_argument("--data", type=Path, default=Path("data-branch"))
    ap.add_argument("--write-notes", action="store_true", help="write quality/notes.json")
    args = ap.parse_args(argv)
    now = utcnow()
    if not (args.data / "quality" / "daily.csv").exists():
        print("quality/daily.csv could not be read")
        return 2
    from pipeline.gtfs.holidays import last_listed

    f = evaluate(args.data, now, last_listed())
    print(report(f, now))
    if args.write_notes:
        rows = read_rows(args.data / "quality" / "daily.csv")
        out = notes_file(f, rows[-1]["service_date"] if rows else None)
        path = args.data / "quality" / "notes.json"
        path.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    return f.exit_code()


if __name__ == "__main__":
    sys.exit(main())
