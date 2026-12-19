// One stop record, its bus and its two labels (revision 5's rules 1 to 4,
// E1, E2, A1 to A4, D2, E8's rollover cases, and F1's C2), on the fixture
// states that E's build wrote.
//
//   node --test tests/reader/*.test.mjs
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import {test} from "node:test";
import * as reader from "../../site/atlas/record-reader.js";
import {
  FP_VERSION, MAX_TRIES, parseRecordLink, readPair, recordAddress, resolveRecord, rowMark, stopsLink, stopsRow,
} from "../../site/atlas/record-reader.js";
import {builderMark, remark} from "./builder-mark.mjs";
import {
  A, B, BASE, ENTERED, LEFT, REPLACED, REPO, SIBLING, clock, filesIO, isRep, links, oldRep, otherDay, rep, resolveLink, sha256, shows, stopIds,
} from "./support.mjs";

const enc = o => new TextEncoder().encode(`${JSON.stringify(o)}\n`);
const hex = b => createHash("sha256").update(b).digest("hex");
const repRow = B.rows(rep.stop).find(isRep);
const CURRENT = {date: rep.day, trip: rep.trip, seq: rep.seq};
// A second build of the changed day: `change(records, row)` edits the record of `rep`; the mark is written again
// as the build does, unless `keepMark`. The index names the new record file.
function rebuilt(state, change, {keepMark = false, day = rep.day} = {}) {
  const r = state.recordsOf(day), row = r.by_trip[rep.trip].find(x => x[0] === rep.seq);
  change(r, row);
  if (!keepMark) remark(r, rep.trip, row);
  const bytes = enc(r), index = structuredClone(state.index);
  index.records.days[day].records = {...index.records.days[day].records, sha256: hex(bytes), bytes: bytes.length};
  return {...state, index, records: {...state.records, [day]: bytes}};
}
const counting = (state, change) => {
  const log = [], io = filesIO(state, change);
  return {log, io: {...io,
    index: async o => { log.push(`index${o?.reload ? " reload" : ""}`); return io.index(o); },
    day: async (d, o) => { log.push(`day:${d}`); return io.day(d, o); },
    records: async (d, o) => { log.push(`records:${d}`); return io.records(d, o); }}};
};

test("rule 1 and E8: every link a state's Stops rows make finds its own record, at its own stop, with its mark; rows of days outside the replay offer no link", async () => {
  for (const state of [A, B, REPLACED, SIBLING]) {
    let n = 0;
    for (const id of stopIds(state)) {
      for (const row of state.rows(id)) {
        const marked = state.stopsIndex.mark.days.includes(row[0]);
        assert.equal(row.length, marked ? 9 : 8, `${state.name} ${id} ${row}`);
        const l = links(state).find(x => x.stop === id && x.row[0] === row[0] && x.row[2] === row[2] && x.row[7] === row[7]);
        if (!marked) { assert.equal(l, undefined, "no link from an unmarked row"); continue; }
        const r = await resolveLink(l.href, filesIO(state));
        assert.ok(shows(r), `${state.name} ${l.href}: ${r.reason}`);
        assert.deepEqual([r.bound, r.selected.date, r.selected.trip, r.selected.seq, r.selected.stop_id, r.selected.mark], [true, row[0], row[2], row[7], id, row[8]]);
        // C1: the record makes exactly the row the Stops page shows, clock time included.
        assert.deepEqual(stopsRow(r.selected), row, `${state.name} ${l.href}`);
        assert.equal(rowMark(stopsRow(r.selected)), parseRecordLink(l.href).record.rv);
        n++;
      }
    }
    assert.equal(n, links(state).length);
    assert.equal(n, state.name === "A" ? 24 : 12, state.name);
  }
});

test("rules 3 and 4: a timed record's bus is its own, drawn by the published rule; an untimed record has its reason and no bus", async () => {
  let drawn = 0, notDrawn = 0, untimed = 0;
  for (const state of [A, B]) {
    for (const d of state.index.days) {
      const recs = state.recordsOf(d);
      for (const [trip, rows] of Object.entries(recs.by_trip)) {
        for (const row of rows) {
          const r = await resolveRecord({date: d, trip, seq: row[0]}, filesIO(state), clock);
          assert.equal(r.bound, false, "`rec` alone: the current copy");
          if (row[4] == null) {
            assert.deepEqual([r.reason, r.bus, r.selected.status, r.selected.words], ["untimed", null, "Untimed", "untimed: no bus reported this trip"]);
            untimed++;
          } else if (r.reason === "bus_not_drawn") {
            assert.equal(r.bus, null);
            notDrawn++;
          } else {
            assert.deepEqual([r.ok, r.reason ?? null, r.bus.id], [true, null, recs.buses[row[9]]]);
            assert.ok(r.bus.report_age_s >= 0 && r.bus.report_age_s <= 300);
            drawn++;
          }
          assert.equal(r.selected.bus, row[9] >= 0 ? recs.buses[row[9]] : null);
        }
      }
    }
  }
  assert.ok(drawn > 0 && untimed > 0);
  assert.equal(drawn + notDrawn + untimed, 12 * 4);
});

test("rule 4: the record and the bus are two questions; the lesser label names the other trip and its last timed stop at the Pacific clock time", async () => {
  const stub = {...clock,
    sampleBus: (bus, s) => ({trip: 0, i: 0, lat: 48.2, lon: -122.6, held: false}),
    decodeDay: () => ({buses: [{bus: rep.before, t: [23281]}], trips: [{trip_id: "T9", route_id: "R1", timed: []}]}),
    lastTimed: () => [23000, 0, 2]};
  const r = await resolveRecord(CURRENT, filesIO(B), stub);
  assert.deepEqual([r.ok, r.reporting.trip_id, r.reporting.last_timed.status], [true, "T9", "Late"]);
  assert.equal(r.reporting.words, `At this second bus ${rep.before} was reporting trip T9. Its last timed stop on that trip was late, at 6:23:20 AM.`);
  assert.ok(r.spoken.startsWith(`${r.selected.stop_name}, route ${r.selected.route_name}, trip ${rep.trip}. ${r.selected.words}.`));
});

test("rule 2: a pair that never agrees is read three times, then said, and nothing is shown; a coherent pair works; a missing file or index is said", async () => {
  const wrongIndex = structuredClone(B.index);
  wrongIndex.records.days[rep.day].replay.sha256 = "0".repeat(64);
  for (const [name, state, reason] of [
    ["the index names other files", {...B, index: wrongIndex}, "files_do_not_agree"],
    ["the record file of another day", {...B, records: {...B.records, [rep.day]: B.records[ENTERED]}}, "files_do_not_agree"],
    ["no record file", {...B, records: {...B.records, [rep.day]: null}}, "file_unavailable"],
    ["an index from before the records", {...B, index: {days: B.index.days}}, "no_records_in_this_copy"],
  ]) {
    const b = counting(state), r = await resolveRecord(CURRENT, b.io, clock);
    assert.deepEqual([r.ok, r.reason, "selected" in r, r.tries, r.retry], [false, reason, false, MAX_TRIES, false], name);
    assert.equal(b.log.filter(x => x.startsWith("index")).length, MAX_TRIES, name);
    assert.match(r.message, /It was read 3 times\. Nothing is shown in its place\.$/);
  }
  const p = await readPair(rep.day, filesIO(B));
  assert.deepEqual([p.ok, p.tries, p.records.service_date, p.day.service_date], [true, 1, rep.day, rep.day]);
});

test("E2: a day is called absent only by an index the server confirmed; a cached index without the day is asked again past the cache", async () => {
  // An index from a cache (a plain object, not confirmed) that predates the day: read again past every cache.
  const old = {days: [LEFT, rep.day], records: {...A.index.records}};
  const b = counting(B, {index: (s, o) => (o?.reload ? s.index : old)});
  const r = await resolveRecord({date: ENTERED, trip: "T1", seq: 1}, b.io, clock);
  assert.deepEqual([shows(r), r.selected.date], [true, ENTERED]);
  assert.deepEqual(b.log.slice(0, 2), ["index", "index reload"]);
  // A day the server does not hold: said with the day as asked, and no other day is read or put in its place.
  const gone = counting(B), g = await resolveRecord({date: LEFT, trip: "T1", seq: 1}, gone.io, clock, {fresh: true});
  assert.deepEqual([g.reason, g.requested, g.days, "selected" in g], ["day_not_in_replay", LEFT, B.index.days, false]);
  assert.deepEqual(gone.log, ["index reload"]);
  // The network fails: the day is not called absent.
  const down = await resolveRecord(CURRENT, filesIO(B, {index: () => null}), clock);
  assert.deepEqual([down.reason, down.tries], ["index_unavailable", MAX_TRIES]);
});

test("cache skew: a link from the new build meets the old coherent pair and is read once more past the cache; a link from the old build meets the new pair and is refused", async () => {
  const newer = {...REPLACED};
  // The browser holds B's files; the server now holds REPLACED's.
  const skew = (from, to) => ({index: async o => (o?.reload ? to.index : from.index), day: async (d, o) => (o?.reload ? to : from).day[d], records: async (d, o) => (o?.reload ? to : from).records[d], sha256});
  const newLink = links(newer).find(l => isRep(l.row)).href;
  const a = await resolveLink(newLink, skew(B, newer));
  assert.deepEqual([a.selected.bus, a.selected.mark], [rep.after, links(newer).find(l => isRep(l.row)).row[8]]);
  const b = await resolveLink(oldRep, skew(newer, newer));
  assert.deepEqual([b.reason, b.shownChanged, "selected" in b], ["record_changed", true, false]);
});

test("E1: a record now at another stop is refused, and nothing of the other stop is shown; a changed record says whether its Stops row changed", async () => {
  const moved = rebuilt(B, (r, row) => { row[r.columns.indexOf("stop_id")] = "S0"; });
  const m = await resolveLink(oldRep, filesIO(moved));
  assert.deepEqual([m.reason, m.linked, m.now.stop_id, "selected" in m, m.bus], ["stop_changed", {stop_id: rep.stop}, "S0", false, null]);
  assert.match(m.message, /Nothing is shown in its place\.$/);
  // Only the bus changed: the Stops row shows the same, and the card says so.
  const busOnly = rebuilt(B, (r, row) => { row[r.columns.indexOf("bus")] = r.buses.indexOf("Bus B1"); });
  const c = await resolveLink(oldRep, filesIO(busOnly));
  assert.deepEqual([c.reason, c.shownChanged], ["record_changed", false]);
  assert.match(c.message, /what the Stops row showed is the same/);
  // The minutes changed (the real variant): the row changed too.
  assert.equal((await resolveLink(oldRep, filesIO(REPLACED))).shownChanged, true);
  // Without the row mark the card cannot say.
  const noRv = oldRep.replace(/&rv=[0-9a-f]+/, "");
  assert.equal((await resolveLink(noRv, filesIO(REPLACED))).shownChanged, null);
  // The deliberate press: the record as it is now, the reader's own choice.
  const now = await resolveRecord(CURRENT, filesIO(REPLACED), clock, {fresh: true});
  assert.deepEqual([now.bound, now.selected.bus], [false, rep.after]);
});

test("A2, A3: every mark is the SHA-256 prefix of its record's canonical fields; a change of any one field writes another mark, and a link made before it is refused", async () => {
  for (const state of [A, B, REPLACED, SIBLING]) {
    for (const d of state.index.days) {
      const recs = state.recordsOf(d);
      for (const [trip, rows] of Object.entries(recs.by_trip)) for (const row of rows) assert.equal(builderMark(recs, trip, row), row[10], `${state.name} ${d} ${trip} ${row[0]}`);
    }
  }
  const fields = {
    stop_id: (r, row) => { row[1] = "S3"; }, route: (r, row) => { r.routes.push({route_id: "R2"}); row[2] = r.routes.length - 1; },
    scheduled_s: (r, row) => { row[3] += 60; }, timed_s: (r, row) => { row[4] += 1; }, result: (r, row) => { row[5] = 2; },
    measure: (r, row) => { row[6] = "a"; }, minutes_late: (r, row) => { row[7] = 0.03; }, source: (r, row) => { r.report_sources.push("borrowed_before"); row[8] = r.report_sources.length - 1; },
    bus: (r, row) => { row[9] = r.buses.indexOf("Bus B1"); },
  };
  for (const [name, change] of Object.entries(fields)) {
    const state = rebuilt(B, change), r = state.recordsOf ? null : null;
    const recs = JSON.parse(new TextDecoder().decode(state.records[rep.day])), row = recs.by_trip[rep.trip].find(x => x[0] === rep.seq);
    assert.notEqual(row[10], repRow[8], name);
    const got = await resolveLink(oldRep, filesIO(state));
    assert.ok(["record_changed", "stop_changed"].includes(got.reason), `${name}: ${got.reason}`);
    assert.equal("selected" in got, false, name);
    void r;
  }
});

test("A4, the known limit: the reader trusts the mark in a verified record file; a record changed without its mark is not noticed here (the build check refuses such a file)", async () => {
  const silent = rebuilt(B, (r, row) => { row[7] = 9.99; }, {keepMark: true});
  const got = await resolveLink(oldRep, filesIO(silent));
  assert.equal(got.selected.minutes_late, 9.99);
});

test("D2: record files with marks of another version: a whole link cannot be checked and says so; `rec` alone still shows the current copy", async () => {
  for (const version of ["s2", null]) {
    const r = B.recordsOf(rep.day);
    if (version) r.mark.version = version; else delete r.mark;
    const bytes = enc(r), index = structuredClone(B.index);
    index.records.days[rep.day].records = {...index.records.days[rep.day].records, sha256: hex(bytes), bytes: bytes.length};
    const state = {...B, index, records: {...B.records, [rep.day]: bytes}};
    const got = await resolveLink(oldRep, filesIO(state));
    assert.deepEqual([got.reason, got.detail, "selected" in got], ["unknown_revision", "records_version", false], String(version));
    const plain = await resolveRecord(CURRENT, filesIO(state), clock);
    assert.deepEqual([plain.bound, plain.selected.mark], [false, null]);
  }
});

test("excluded: a stop that the day file leaves out says so and why; it is never called untimed", async () => {
  const r = B.recordsOf(rep.day);
  r.by_trip[rep.trip] = r.by_trip[rep.trip].filter(x => x[0] !== rep.seq);
  r.excluded.rows.push([rep.trip, rep.seq, rep.stop, 0, "on_request"]);
  const bytes = enc(r), index = structuredClone(B.index);
  index.records.days[rep.day].records = {...index.records.days[rep.day].records, sha256: hex(bytes), bytes: bytes.length};
  const got = await resolveRecord(CURRENT, filesIO({...B, index, records: {...B.records, [rep.day]: bytes}}), clock);
  assert.deepEqual([got.reason, got.excluded.why, got.excluded.stop_id], ["excluded", "on_request", rep.stop]);
  assert.match(got.message, /left out of the counts: an on-request stop that nobody asked for/);
  assert.doesNotMatch(got.message, /untimed/);
  const none = await resolveRecord({...CURRENT, seq: 99}, filesIO(B), clock);
  assert.equal(none.reason, "no_such_record");
});

test("h: mismatched links are refused: another record's mark, another stop, another day; the mark never finds a record", async () => {
  const other = links(B).find(l => l.row[0] === rep.day && !isRep(l.row));
  const swapped = oldRep.replace(/fp=s1\.[0-9a-f]{8}/, `fp=s1.${other.row[8]}`);
  assert.equal((await resolveLink(swapped, filesIO(B))).reason, "record_changed");
  const stop = oldRep.replace(`stop=${rep.stop}`, "stop=S0");
  assert.equal((await resolveLink(stop, filesIO(B))).reason, "stop_changed");
  const day = oldRep.replace(/rec=2026-11-25/, "rec=2026-11-26").replace(/#2026-11-25$/, "#2026-11-26");
  assert.ok(["record_changed", "stop_changed", "no_such_record"].includes((await resolveLink(day, filesIO(B))).reason));
  const noPosition = oldRep.replace(`~${rep.seq}&`, "~99&");
  assert.equal((await resolveLink(noPosition, filesIO(B))).reason, "no_such_record");
});

test("f, g: a link without its mark is refused before anything is read; `rec` alone is the current copy in every state", async () => {
  for (const l of links(B)) {
    const half = l.href.replace(/&fp=[^&#]+/, ""), parsed = parseRecordLink(half);
    assert.deepEqual([parsed.record, parsed.problem, parsed.detail, parsed.missing], [null, "bad_link", "incomplete_binding", ["fp"]]);
    const {fp, ...key} = parseRecordLink(l.href).record;
    const b = counting(B), got = await resolveRecord(key, b.io, clock);
    assert.deepEqual([got.reason, got.detail, b.log, typeof fp], ["bad_link", "incomplete_binding", [], "string"]);
  }
  for (const [state, bus] of [[B, rep.before], [REPLACED, rep.after]]) {
    const got = await resolveRecord(CURRENT, filesIO(state), clock);
    assert.deepEqual([got.bound, got.selected.bus], [false, bus], state.name);
  }
  const inA = await resolveRecord({date: LEFT, trip: "T1", seq: 1}, filesIO(A), clock);
  assert.ok(shows(inA));
});

test("F4: a result once shown is never changed by later navigations, rebuilds or refreshes", async () => {
  const pairs = new Map();
  const shown = await resolveLink(oldRep, filesIO(B), {pairs});
  const snapshot = JSON.stringify({...shown, day: undefined, records: undefined});
  await resolveLink(otherDay, filesIO(B), {pairs});
  await resolveLink(oldRep, filesIO(REPLACED), {pairs});
  await resolveRecord(CURRENT, filesIO(REPLACED), clock, {pairs, fresh: true});
  assert.equal(JSON.stringify({...shown, day: undefined, records: undefined}), snapshot);
});

test("C2 (F1): a day without service is said only from the explicit list; a missing time alone never says it, and a timed record is never hidden by it", async () => {
  const thanksgiving = B.recordsOf(ENTERED);
  for (const [trip, rows] of Object.entries(thanksgiving.by_trip)) {
    for (const row of rows) {
      const key = {date: ENTERED, trip, seq: row[0]};
      const plain = await resolveRecord(key, filesIO(B), clock);
      assert.deepEqual([plain.reason, plain.selected.status, plain.selected.service], ["untimed", "Untimed", null]);
      assert.doesNotMatch(`${plain.message} ${plain.selected.words}`, /service|cancel/i, "no claim from a missing time");
      const listed = await resolveRecord(key, filesIO(B), clock, {noService: new Set([LEFT])});
      assert.deepEqual([listed.reason, listed.selected.service], ["untimed", "listed"]);
      const flagged = await resolveRecord(key, filesIO(B), clock, {noService: new Set([ENTERED])});
      assert.deepEqual([flagged.reason, flagged.selected.status, flagged.selected.service, flagged.selected.result], ["no_service", "No service", "none", "no_reports"]);
      assert.equal(flagged.selected.words, "no service: this day is on the list of days without service (untimed: no bus reported this trip)");
      assert.ok(shows(flagged));
    }
  }
  // A timed record on a day that the list names: its time stands.
  const timed = await resolveLink(oldRep, filesIO(B), {noService: new Set([rep.day])});
  assert.deepEqual([timed.reason ?? null, timed.selected.status, timed.selected.service], [null, "On time", "none"]);
  // The list must be a Set: anything else says nothing.
  const odd = await resolveRecord({date: ENTERED, trip: "T1", seq: 1}, filesIO(B), clock, {noService: [ENTERED]});
  assert.equal(odd.selected.service, null);
});

// F1 correction (handoff section 20): what timed a stop, in the Codebook's words. The method prefix
// says how the time was found and never changes whose reports found it.
const SOURCE_BASES = {
  own: "the trip's own reports",
  borrowed_before: "the same bus before it first reported this trip",
  borrowed_after: "the same bus after it last reported this trip",
  borrowed_within: "the same bus between its reports under this trip ID",
  relay: "a relay bus that took over or handed over this trip",
  stale_trip_id: "the bus assigned to this trip, while it showed another trip ID",
};
const METHODS = {"": "", terminal_: " (end-stop circle)", nearest_: " (nearest pass)"};
// The record of `rep` built again with another report source (and, if asked, without a time), read as the current copy.
async function withSource(source, {timed = true} = {}) {
  const state = rebuilt(B, (recs, row) => {
    row[8] = source == null ? -1 : recs.report_sources.push(source) - 1;
    if (!timed) { row[4] = null; row[5] = recs.results.indexOf("no_reports"); row[7] = null; row[9] = -1; }
  });
  return resolveRecord(CURRENT, filesIO(state), clock);
}

test("F1 source words: each of the six bases, alone and after each method prefix, says whose reports timed the stop; the record, its bus and its second are unchanged", async () => {
  const base = await resolveRecord(CURRENT, filesIO(B), clock);
  assert.ok(base.ok, base.reason);
  let n = 0;
  for (const [code, words] of Object.entries(SOURCE_BASES)) {
    for (const [prefix, method] of Object.entries(METHODS)) {
      const source = prefix + code, r = await withSource(source);
      assert.equal(r.ok, true, `${source}: ${r.reason}`);
      assert.equal(r.selected.timed_from, words + method, source);
      assert.equal(reader.timingSource(r.selected), words + method);
      assert.doesNotMatch(r.selected.timed_from, /neighboring/i, source);
      // The raw code, the record and the bus stay as the file has them.
      assert.equal(r.selected.source, source);
      assert.deepEqual(
        [r.selected.date, r.selected.trip, r.selected.seq, r.selected.stop_id, r.selected.bus, r.selected.timed_s, r.selected.scheduled_s, r.selected.result, r.selected.status, r.selected.words, r.bus.id, r.bus.report_age_s],
        [base.selected.date, base.selected.trip, base.selected.seq, base.selected.stop_id, base.selected.bus, base.selected.timed_s, base.selected.scheduled_s, base.selected.result, base.selected.status, base.selected.words, base.bus.id, base.bus.report_age_s], source);
      n++;
    }
  }
  assert.equal(n, 18);
  // `terminal_own` and `nearest_own` are the trip's own reports (1,101 and 227 records of December 4–17 were called a neighboring trip's).
  assert.equal((await withSource("terminal_own")).selected.timed_from, "the trip's own reports (end-stop circle)");
});

test("F1 source words: no time, no source, an unknown or a malformed code: no words, and the raw code is kept", async () => {
  for (const source of ["own", "terminal_own", "nearest_borrowed_after", "relay", "future_code"]) {
    const r = await withSource(source, {timed: false});
    assert.equal(r.reason, "untimed", source);
    assert.deepEqual([r.selected.timed_from, r.selected.source, r.selected.timed_s], [null, source, null], source);
  }
  for (const source of [null, "future_code", "terminal_", "nearest_", "terminal_terminal_own", "nearest_terminal_own", "terminal_future", "Own", " own", "own ", "own\n", "constructor", "__proto__", "toString", "hasOwnProperty", ""]) {
    const r = await withSource(source);
    assert.equal(r.ok, true, `${JSON.stringify(source)}: ${r.reason}`);
    assert.equal(r.selected.timed_from, null, `an unknown code is never explained: ${JSON.stringify(source)}`);
    assert.equal(r.selected.source, source === "" ? "" : source);
  }
  for (const odd of [{timed_s: 1, source: 3}, {timed_s: 1, source: ["own"]}, {timed_s: 1}, {timed_s: null, source: "own"}, {source: "own"}, null, undefined]) {
    assert.equal(reader.timingSource(odd), null, JSON.stringify(odd));
  }
});

test("F1 source words, on the fixture: every timed record with a known source has words, every untimed record has none", async () => {
  let timed = 0, untimed = 0;
  for (const state of [A, B, REPLACED, SIBLING]) {
    for (const d of state.index.days) {
      const recs = state.recordsOf(d);
      for (const [trip, rows] of Object.entries(recs.by_trip)) {
        for (const row of rows) {
          const r = await resolveRecord({date: d, trip, seq: row[0]}, filesIO(state), clock);
          const source = row[8] >= 0 ? recs.report_sources[row[8]] : null;
          assert.equal(r.selected.source, source);
          if (r.selected.timed_s == null) { assert.equal(r.selected.timed_from, null); untimed++; continue; }
          const m = /^(terminal_|nearest_)?(.*)$/.exec(source ?? "");
          assert.equal(r.selected.timed_from, source == null ? null : SOURCE_BASES[m[2]] + METHODS[m[1] ?? ""], `${state.name} ${d} ${trip} ${row[0]}`);
          timed++;
        }
      }
    }
  }
  assert.ok(timed > 0 && untimed > 0, `${timed} ${untimed}`);
});

test("A1 (F1): the reader computes no fingerprint and imports only the Pacific clock; the clock module hashes nothing", () => {
  const source = fs.readFileSync(`${REPO}/site/atlas/record-reader.js`, "utf8");
  assert.equal("fingerprint" in reader, false);
  assert.doesNotMatch(source, /builder-mark|canonical\(|createHash|subtle/);
  assert.deepEqual(source.match(/^import .*$/gm), ['import {clockWords, stopsClock} from "./pacific.js";']);
  const code = source.split("\n").filter(line => !line.trim().startsWith("//")).join("\n");
  assert.deepEqual(code.match(/sha256\(/g), ["sha256(", "sha256("]);
  assert.doesNotMatch(fs.readFileSync(`${REPO}/site/atlas/pacific.js`, "utf8"), /createHash|subtle|sha256|canonical/);
  assert.deepEqual([FP_VERSION, reader.FP_HEX], ["s1", 8]);
  // The Stops page's address carries the row's own mark, and the reader compares it.
  assert.equal(parseRecordLink(stopsLink(BASE, rep.stop, repRow)).record.fp, `s1.${repRow[8]}`);
  assert.ok(recordAddress(BASE, CURRENT).includes(`rec=${rep.day}~${rep.trip}~${rep.seq}`));
  void sha256;
});
