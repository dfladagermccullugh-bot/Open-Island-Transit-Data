"""Put each fixed bug back, one at a time, and check that a test catches it.

A property test that still passes with its bug put back proves nothing. This
script makes each change in MUTANTS (one line of the code, written the way it
was when the bug was there, or the simplest way to bring the bug back), runs
the tests named for it, and puts the code back. Every mutant must make at
least one of its tests fail. docs/property-tests.md lists the same bugs.

    python scripts/check_mutants.py            # every mutant
    python scripts/check_mutants.py 19 26      # only these bug numbers

Exit 0 when every mutant is caught, 1 when one survives.
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Mutant:
    bug: str  # the number in docs/property-tests.md
    path: str
    old: str
    new: str
    tests: str  # a pytest node id or -k expression, run from the repo root


E_CHECK = "tests/test_replay_records.py::test_the_build_check_refuses"
# The stop-record reader's tests (tests/reader/, run in Node from pytest; Service Atlas P2, F1).
READER = "tests/test_record_reader_js.py"

MUTANTS = (
    Mutant("19", "pipeline/stats.py",
           "    return v[lo] + (v[hi] - v[lo]) * (pos - lo)",
           "    return v[hi]",
           "tests/properties/test_shared_helpers.py"),
    Mutant("share", "pipeline/stats.py",
           "    return round(num / den, digits) if den else None",
           "    return round(num / max(den, 1), digits)",
           "tests/properties/test_shared_helpers.py"),
    Mutant("28", "pipeline/common.py",
           '        if "e" in text or "E" in text:',
           "        if False:",
           "tests/properties/test_shared_helpers.py"),
    Mutant("26", "pipeline/common.py",
           "    return (new + again)[:limit]",
           "    return (again + new)[:limit]",
           "tests/properties/test_shared_helpers.py"),
    Mutant("30", "pipeline/monthly.py",
           "        return [_without_stamps(v) for v in value]",
           "        return value",
           "tests/properties/test_shared_helpers.py"),
    Mutant("window", "pipeline/events/ontime.py",
           "    if dev > LATE_S:",
           "    if dev >= LATE_S:",
           "tests/properties/test_ontime_and_zip.py"),
    Mutant("I13", "pipeline/events/ontime.py",
           "    if dev < EARLY_S and not last:",
           "    if dev < EARLY_S:",
           "tests/properties/test_ontime_and_zip.py"),
    Mutant("36", "pipeline/events/ontime.py",
           '        if canceled and e["trip_id"] in canceled:',
           "        if False:",
           "tests/properties/test_day_accounting.py"),
    Mutant("44", "pipeline/events/ontime.py",
           "        if not_requested(e):",
           "        if False:",
           "tests/properties/test_day_accounting.py"),
    Mutant("78", "pipeline/events/infer.py",
           "        if back is not None:",
           "        if False:",
           "tests/test_loop_restarts.py"),
    Mutant("zip-limit", "pipeline/gtfs/zipread.py",
           "    if size > MAX_ENTRY_BYTES:",
           "    if False:",
           "tests/test_zipread.py"),
    Mutant("zip", "pipeline/gtfs/zipread.py",
           "                end = _stored_end(data, start)",
           "                end = None",
           "tests/properties/test_ontime_and_zip.py"),
    Mutant("3", "pipeline/events/geometry.py",
           "        while len(keep) >= 4 and near(keep[-4], keep[-2])"
           " and near(keep[-3], keep[-1]):",
           "        while False:",
           "tests/properties/test_part2.py"),
    Mutant("33", "pipeline/glitch.py",
           "MAX_KMH = 130.0",
           "MAX_KMH = 1e9",
           "tests/properties/test_part2.py"),
    Mutant("20", "pipeline/gtfs/holidays.py",
           "    return no_service(day, path) is None",
           "    return True",
           "tests/properties/test_part2.py"),
    Mutant("25", "scripts/watchdog.py",
           '    if all(not r.get("entity_count") for r in ok):',
           '    if any(not r.get("entity_count") for r in ok):',
           "tests/properties/test_part2.py"),
    Mutant("42", "pipeline/compare.py",
           "    return share(sum(lo <= x <= hi for x in devs), len(devs), 4)",
           "    return share(sum(lo < x <= hi for x in devs), len(devs), 4)",
           "tests/properties/test_part2.py"),
    Mutant("47", ".github/workflows/compare.yml",
           "        if: env.STAGING_BASE == env.DATA_BASE\n"
           "        run: scripts/light_gate_promote.sh",
           "        run: scripts/light_gate_promote.sh",
           "tests/properties/test_part2.py"),
    Mutant("budget", "pipeline/common.py",
           "        ok = self.started == 0 or self.limit is None"
           " or self.clock() - self.start < self.limit",
           "        ok = self.limit is None or self.clock() - self.start < self.limit",
           "tests/properties/test_budget.py"),
    # Session 4 of the plan of December 4 (clustered ranges, reasons by hour).
    Mutant("s4-day-type", "pipeline/common.py",
           '    return "weekend" if _date(day).weekday() >= 5 else "weekday"',
           '    return "weekend" if _date(day).weekday() >= 6 else "weekday"',
           "tests/test_periods.py"),
    Mutant("s4-drop-block", "pipeline/periods.py",
           "    blocks = {s: {k: v for k, v in b.items() if v[0] > 0} for s, b in blocks.items()}",
           "    blocks = {s: {k: v for k, v in b.items() if v[0] > 1} for s, b in blocks.items()}",
           "tests/test_reference_ranges.py"),
    Mutant("s4-strata", "pipeline/periods.py",
           "    apart = stratify and all(len(b) >= MIN_BLOCKS for b in blocks.values())",
           "    apart = stratify",
           "tests/test_periods.py"),
    Mutant("s4-bus-block", "pipeline/periods.py",
           '    return (service_date, f"bus:{bus}") if bus else (service_date, f"trip:{trip}")',
           '    return (service_date, "bus") if bus else (service_date, f"trip:{trip}")',
           "tests/test_periods.py"),
    Mutant("s4-design-effect", "pipeline/periods.py",
           '        r["design_effect"] = round((sd / base) ** 2, 2) if base else None',
           '        r["design_effect"] = round(sd / base, 2) if base else None',
           "tests/test_reference_ranges.py"),
    Mutant("s4-hourly-reason", "pipeline/periods.py",
           "                num[int(hour)] += reasons.get(hour, {}).get(reason, 0)",
           "                num[int(hour)] += sum(reasons.get(hour, {}).values())",
           "tests/test_periods.py"),
    Mutant("s4-untimed-hour", "pipeline/events/ontime.py",
           "            untimed_hour[hour][reason] += 1",
           "            untimed_hour[(hour + 1) % 24][reason] += 1",
           "tests/test_ontime_summary.py"),
    Mutant("s4-bus-tie", "pipeline/events/ontime.py",
           "    return min(k for k, n in named.items() if n == top)",
           "    return max(k for k, n in named.items() if n == top)",
           "tests/test_ontime_summary.py"),
    Mutant("s4-gate-blocks", "pipeline/invariants.py",
           '        res.problem("I8", f"headline.json: {where} does not count the blocks'
           ' of its days")',
           "        pass",
           "tests/test_periods.py"),
    Mutant("s4-gate-hours", "pipeline/invariants.py",
           '            res.problem("I2", f"ontime {day}: untimed reasons at hour {hour}'
           ' do not add up")',
           "            pass",
           "tests/test_periods.py"),
    Mutant("s5-first-stop-wait", "pipeline/events/infer.py",
           "                found_t = _waited(reports, sources, point, out, t0) or found_t",
           "                found_t = found_t",
           "tests/test_terminals.py"),
    Mutant("s5-bus-early-too", "pipeline/predictions.py",
           "                c[\"bus_early_too\"] += err < LATE_PREDICTION_S and early_bus",
           "                c[\"bus_early_too\"] += early_bus",
           "tests/test_predictions.py"),
    Mutant("s5-prediction-sign", "pipeline/predictions.py",
           "            err = (actual - predicted).total_seconds()",
           "            err = (predicted - actual).total_seconds()",
           "tests/properties/test_predictions_props.py"),
    Mutant("s5-prediction-gate", "pipeline/invariants.py",
           '        out.append(f"{where}: the histogram does not hold the {n} scored")',
           "        pass",
           "tests/test_predictions.py"),
    Mutant("day-files-listed", "pipeline/invariants.py",
           "            if day not in listed:\n                res.problem",
           "            if False:\n                res.problem",
           "tests/test_day_files.py"),
    Mutant("day-files-held", "pipeline/invariants.py",
           "            if held != day:",
           "            if False:",
           "tests/test_day_files.py"),
    # Generated bus tracks (tests/helpers/tracks.py, tests/properties/test_tracks.py).
    Mutant("tracks-gap", "pipeline/events/infer.py",
           '    if gap > MAX_GAP_S:\n        return None, gap, "gap"\n    return t0',
           '    if False:\n        return None, gap, "gap"\n    return t0',
           "tests/properties/test_tracks.py"),
    Mutant("tracks-interpolate", "pipeline/events/infer.py",
           "    return t0 + (boundary - d0) / (d - d0) * gap, gap, \"observed\"",
           "    return t0 + gap, gap, \"observed\"",
           "tests/properties/test_tracks.py"),
    Mutant("tracks-relay", "pipeline/events/continuity.py",
           "    return best[1] if best else None",
           "    return None",
           "tests/properties/test_tracks.py"),
    Mutant("12", "pipeline/events/infer.py",
           '                t, gap, status = None, None, "unplaced"',
           '                t, gap, status = (tr.times[0] if tr.times else None), None, "observed"',
           "tests/properties/test_tracks.py"),
    Mutant("13", "pipeline/events/infer.py",
           "    except (KeyError, ValueError) as exc:",
           "    except ZeroDivisionError as exc:",
           "tests/properties/test_tracks.py"),
    Mutant("1", "pipeline/events/infer.py",
           "    chosen = min(visits, key=lambda v: (abs(reports[v[1]][0] - scheduled_start), "
           "v[1]))",
           "    chosen = visits[0]",
           "tests/properties/test_loops.py"),
    Mutant("2", "pipeline/events/infer.py",
           "        for along, off in opts:",
           "        for along, off in opts[-1:]:",
           "tests/properties/test_loops.py"),
    Mutant("34", "pipeline/events/continuity.py",
           "        hi = min(hi, next_leaves - 0.001)  "
           "# the report leaving that stop is not borrowed",
           "        hi = hi",
           "tests/properties/test_loops.py"),
    Mutant("still", "pipeline/events/infer.py",
           "                ahead = STILL_M",
           "                ahead = MAX_SPEED_MS * dt",
           "tests/properties/test_loops.py"),
    # Loops whose ends share a road (events/0.13.0).
    Mutant("loop-start", "pipeline/events/infer.py",
           "        out.append(first < begin or ran < LOOP_RUN_SHARE * shape.length)",
           "        out.append(True)",
           "tests/properties/test_loops.py"),
    Mutant("loop-first", "pipeline/events/infer.py",
           "                elif loop:",
           "                elif False:",
           "tests/properties/test_loops.py"),
    Mutant("loop-jump", "pipeline/events/infer.py",
           "                # loop stands only if the next reports follow it.\n"
           "                hit = None",
           "                # loop stands only if the next reports follow it.\n"
           "                pass",
           "tests/properties/test_loops.py"),
    # The trip's ends: bays and a bus pulling in (tests/helpers/tracks.py).
    Mutant("41", "pipeline/events/infer.py",
           "                found_t = _terminal(reports, sources, point, out, i)",
           "                found_t = None",
           "tests/properties/test_ends.py"),
    Mutant("41-bay", "pipeline/events/infer.py",
           "    for radius in (TERMINAL_RADIUS_M, LAYOVER_RADIUS_M):",
           "    for radius in (TERMINAL_RADIUS_M,):",
           "tests/properties/test_ends.py"),
    Mutant("11", "pipeline/events/infer.py",
           "    end_at = max(shape.length - END_ZONE_M, min(last_arrival_m or 0.0, shape.length))",
           "    end_at = shape.length - END_ZONE_M",
           "tests/properties/test_ends.py"),
    # Bays 100 to 160 m from the stop (events/0.14.0).
    Mutant("41-wide", "pipeline/events/infer.py",
           "                    found_t = _bay(reports, sources, point, out, i)",
           "                    found_t = None",
           "tests/properties/test_ends.py"),
    Mutant("41-wait", "pipeline/events/infer.py",
           "    inside = [meters_between(lat, lon, r[1], r[2])"
           " <= LAYOVER_RADIUS_M for r in reports]",
           "    inside = [True for r in reports]",
           "tests/properties/test_ends.py"),
    Mutant("41-straddle", "pipeline/events/infer.py",
           "    if at_ref and d[at_ref[-1]] <= radius and straddle < 0:",
           "    if at_ref and d[at_ref[-1]] <= radius:",
           "tests/properties/test_ends.py"),
    # The bus's report just outside the trip's window (events/0.15.0).
    Mutant("edge", "pipeline/events/infer.py",
           "            edges = _edges(line, window, relay)",
           "            edges = (None, None)",
           "tests/test_terminals.py"),
    Mutant("edge-side", "pipeline/events/infer.py",
           "edges[0 if i == 0 else 1]",
           "edges[1 if i == 0 else 0]",
           "tests/test_terminals.py"),
    # The replay records' build check (views/0.3.0): Codex's five findings of
    # December 18, 2026 (Section 18), each with the check taken out again.
    Mutant("E-minute", "scripts/site_views.py",
           '                "scheduled": r[3],\n',
           "",
           E_CHECK + "[E1 scheduled minute]"),
    Mutant("E-clock", "scripts/site_views.py",
           "    return (origin + timedelta(seconds=seconds))"
           '.astimezone(PACIFIC).strftime("%H:%M")',
           '    return f"{seconds // 3600 % 24:02d}:{seconds // 60 % 60:02d}"',
           "tests/test_replay_records.py"
           "::test_the_checks_clock_is_the_stop_rows_on_days_the_clocks_change"),
    Mutant("E-stop-id", "scripts/site_views.py",
           '        if body.get("stop_id") != sid:',
           "        if False:",
           E_CHECK + "[E2 stop id inside the file]"),
    Mutant("E-duplicate", "scripts/site_views.py",
           "                    if key in records:",
           "                    if False:",
           E_CHECK + "[E3 duplicate trip and position, digest updated]"),
    Mutant("E-duplicate-build", "scripts/site_views.py",
           "        if key in marks:",
           "        if False:",
           "tests/test_replay_records.py"
           "::test_the_builder_refuses_a_duplicate_before_it_can_overwrite"),
    Mutant("E-bytes", "scripts/site_views.py",
           '            if len(body) != want.get("bytes"):',
           "            if False:",
           E_CHECK),
    Mutant("E-pair-bytes", "scripts/site_views.py",
           ' or pair.get("replay_bytes") != len(replay):',
           ":",
           E_CHECK + "[E4c paired replay size, digest updated]"),
    Mutant("E-filename", "scripts/site_views.py",
           '        if ref.get("file") != f"{day}.records.json":',
           "        if False:",
           E_CHECK + "[E5 record file named for another date]"),
    # The record reader (Service Atlas P2, F1). C1 and C2 are F1's own changes
    # (handoff section 19); the rest are revision 5's faults, on the site's code.
    Mutant("F1-row-clock", "site/atlas/record-reader.js",
           "stopsClock(r.date, r.scheduled_s), r.minutes_late",
           '`${String(Math.floor(r.scheduled_s / 3600)).padStart(2, "0")}:'
           '${String(Math.floor(r.scheduled_s / 60) % 60).padStart(2, "0")}`, r.minutes_late',
           READER),
    Mutant("F1-stops-clock", "site/pacific.js",
           "export const stopsClock = (date, seconds) => localHMS(date, seconds).slice(0, 5);",
           "export const stopsClock = (date, seconds) => "
           '`${String(Math.floor(seconds / 3600)).padStart(2, "0")}:'
           '${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}`;',
           READER),
    Mutant("F1-midnight", "site/pacific.js",
           "const instant = (date, seconds) => midnight(date) + Math.floor(seconds) * 1000;",
           "const instant = (date, seconds) => "
           "Date.parse(`${date}T08:00:00Z`) + Math.floor(seconds) * 1000;",
           READER),
    Mutant("F1-repeated-hour", "site/pacific.js",
           "  if (!repeated(date, seconds)) return words;",
           "  return words;",
           READER),
    Mutant("F1-no-service-claim", "site/atlas/record-reader.js",
           'const noService = service === "none" && r.timed_s == null;',
           "const noService = r.timed_s == null;",
           READER),
    Mutant("F1-no-service-hides", "site/atlas/record-reader.js",
           'const noService = service === "none" && r.timed_s == null;',
           'const noService = service === "none";',
           READER),
    # F1's correction (handoff section 20): what timed a stop, in words.
    Mutant("F1-source-prefix", "site/atlas/record-reader.js",
           "/^(?:(terminal|nearest)_)?(.*)$/s.exec(r.source)",
           "/^()(.*)$/s.exec(r.source)",
           READER),
    Mutant("F1-source-method", "site/atlas/record-reader.js",
           "  return method ? `${words} (${METHOD_WORDS.get(method)})` : words;",
           "  return words;",
           READER),
    Mutant("F1-source-untimed", "site/atlas/record-reader.js",
           '  if (r?.timed_s == null || typeof r.source !== "string") return null;',
           '  if (typeof r?.source !== "string") return null;',
           READER),
    Mutant("F1-source-unknown", "site/atlas/record-reader.js",
           "  if (words == null) return null;",
           "  if (words == null) return `reports made under a neighboring trip ID (${r.source})`;",
           READER),
    # F2 (handoff section 20): the Pacific clock of the labels, and the record navigation owner.
    Mutant("F2-wall-shift", "site/pacific.js",
           "  return mod(u + (u >= s.at ? s.by : 0), 86400);",
           "  return mod(u, 86400);",
           READER),
    Mutant("F2-eight", "site/pacific.js",
           "  for (const u of [wall - 3600, wall, wall + 3600]) "
           "if (u >= 0 && wallSeconds(date, u) === wall) return u;",
           "  return wall;",
           READER),
    Mutant("F2-zone", "site/pacific.js",
           '  return zone ? ` ${zone}` : "";',
           '  return "";',
           READER),
    Mutant("F2-ticks", "site/pacific.js",
           "if (wallSeconds(date, u) % step === 0) out.push(u);",
           "if (u % step === 0) out.push(u);",
           READER),
    Mutant("F2-latest", "site/atlas/record-nav.js",
           "      pending.intent = link;\n",
           "\n",
           READER),
    Mutant("F2-no-service-shown", "site/atlas/record-nav.js",
           'export const SHOWN = new Set([null, "untimed", "no_service", ',
           'export const SHOWN = new Set([null, "untimed", ',
           READER),
    Mutant("F2-leave", "site/atlas/record-nav.js",
           "      leave();\n      return {state: \"not_a_record\"};",
           "      return {state: \"not_a_record\"};",
           READER),
    # The F2 corrections (handoff section 21): the record's own second for an address with no
    # second, no "Timed from" for a record with no time, the published result at the two
    # limits, the words anchored to the record's second, and no "old report" for a fix made
    # that second. (Finding 1, the evidence closed on every navigation, and the tablet header,
    # the detail tiles and the legend are held by the browser tests of
    # tests/site/atlas-record.spec.mjs, which this runner does not start.)
    Mutant("F2C-own-second", "site/atlas/record-nav.js",
           "      view.t = link.clock ?? ownSecond(shown.result);",
           "      if (link.clock != null) view.t = link.clock;",
           READER),
    Mutant("F2C-plain-kind", "site/atlas/record-nav.js",
           "      view.kind = link.kind ?? null;\n      shown = Object.freeze",
           "      if (link.kind) view.kind = link.kind;\n      shown = Object.freeze",
           READER),
    Mutant("F2C-untimed-source", "site/atlas/record-view.js",
           '    ...(sel.timed_s == null ? [] : '
           '[["Timed from", sel.timed_from ?? "–", sel.source]]),',
           '    ["Timed from", sel.timed_from ?? '
           '(sel.timed_s == null ? "No time, so no source" : "–"), sel.source],',
           READER),
    Mutant("F2C-limit", "site/atlas/record-view.js",
           '  if (sel.result === "late" && d <= 300) return "just over 5 min behind schedule";\n',
           "\n",
           READER),
    Mutant("F2C-anchored", "site/atlas/record-view.js",
           "when = at && ref != null ? ` at ${at(ref)}` : \" at the record's time\";",
           "when = \" at this time\";",
           READER),
    Mutant("F2C-fresh-fix", "site/atlas/record-view.js",
           "  if (bus.held && bus.age >= 1) return",
           "  if (bus.held) return",
           READER),
    Mutant("F1-G1", "site/atlas/record-reader.js",
           "const alive = () => (!mem || mem.navigation === me) && !opts.signal?.aborted;",
           "const alive = () => true;",
           READER),
    Mutant("F1-G2", "site/atlas/record-reader.js",
           "    if (got.confirmed && pairs) retireAgainst(pairs, got);\n",
           "\n",
           READER),
    Mutant("F1-G2-newest", "site/atlas/record-reader.js",
           "  for (const [d, held] of [...pairs]) {",
           "  for (const [d, held] of [...pairs].slice(-1)) {",
           READER),
    Mutant("F1-G3", "site/atlas/record-reader.js",
           "if (!opts.fresh && !sawIndex && held?.ok",
           "if (!opts.fresh && held?.ok",
           READER),
    Mutant("F1-G3-lifetime", "site/atlas/record-reader.js",
           "    else pairs.set(d, {...held, entry, validUntil});\n",
           "\n",
           READER),
    Mutant("F1-G4", "site/atlas/record-reader.js",
           "  if (!pair.unconfirmed) opts.pairs?.set(key.date, {...pair, unconfirmed: false});",
           "  if (!pair.unconfirmed && pair.validUntil > Date.now()) "
           "opts.pairs?.set(key.date, {...pair, unconfirmed: false});",
           READER),
    Mutant("F1-same-files", "site/atlas/record-reader.js",
           "const sameFiles = (held, entry) => held?.ok && held.entry?.replay?.sha256 != null",
           "const sameFiles = (held, entry) => !!held?.ok || held.entry?.replay?.sha256 != null",
           READER),
    Mutant("F1-absent-day", "site/atlas/record-reader.js",
           "      if (got.confirmed) return fail(",
           "      if (true) return fail(",
           READER),
    Mutant("F1-mark", "site/atlas/record-reader.js",
           "  if (key.fp !== `${FP_VERSION}.${r.mark}`) return \"record\";",
           "",
           READER),
    Mutant("F1-stop", "site/atlas/record-reader.js",
           "  if (key.stop !== r.stop_id) return \"stop\";",
           "",
           READER),
    Mutant("F1-pair", "site/atlas/record-reader.js",
           "    if (a !== entry.replay?.sha256 || b !== entry.records?.sha256) {",
           "    if (false) {",
           READER),
    Mutant("F1-rfc-date", "site/atlas/record-io.js",
           "    apparent = Math.max(0, (responseTime - date) / 1000);",
           "    apparent = 0;",
           READER),
    Mutant("F1-rfc-no-store", "site/atlas/record-io.js",
           '  if (directives.some(d => name(d) === "no-store" || '
           'name(d) === "no-cache")) return 0;\n',
           "\n",
           READER),
    Mutant("F1-rfc-delay", "site/atlas/record-io.js",
           "  const corrected = ageValue + (responseTime - requestTime) / 1000;",
           "  const corrected = ageValue;",
           READER),
    Mutant("F1-rfc-ceiling", "site/atlas/record-io.js",
           "Math.min(Number(m[1]), OFFLINE_CEILING_S)",
           "Number(m[1])",
           READER),
)  # fmt: skip


def run(m: Mutant) -> bool:
    """True when the mutant is caught (its tests fail)."""
    path = ROOT / m.path
    original = path.read_text(encoding="utf-8")
    if original.count(m.old) != 1:
        raise SystemExit(f"bug {m.bug}: the line to change is not found once in {m.path}")
    # A mutant as long as the line it replaces, written and put back within
    # the same second, leaves the size and time of the file unchanged, so
    # Python would keep using a compiled copy made from the other text (found
    # on December 5, 2026: the original's copy hid the mutant, or the
    # mutant's copy outlived it). So no compiled copy is kept or written.
    _forget_compiled(path)
    path.write_text(original.replace(m.old, m.new), encoding="utf-8")
    try:
        env = {**os.environ, "HYPOTHESIS_PROFILE": "ci", "PYTHONDONTWRITEBYTECODE": "1"}
        result = subprocess.run(
            [sys.executable, "-B", "-m", "pytest", "-q", "-x", "-p", "no:cacheprovider", m.tests],
            cwd=ROOT, env=env, capture_output=True, text=True,
        )  # fmt: skip
    finally:
        path.write_text(original, encoding="utf-8")
        _forget_compiled(path)
    return result.returncode != 0


def _forget_compiled(path: Path) -> None:
    if path.suffix == ".py":
        Path(importlib.util.cache_from_source(str(path))).unlink(missing_ok=True)


def main(argv: list[str]) -> int:
    chosen = [m for m in MUTANTS if not argv or m.bug in argv]
    survived = []
    for m in chosen:
        caught = run(m)
        print(f"bug {m.bug:>7}  {m.path:<28} {'caught' if caught else 'SURVIVED'}")
        if not caught:
            survived.append(m.bug)
    print(f"{len(chosen) - len(survived)} of {len(chosen)} mutants caught")
    return 1 if survived else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
