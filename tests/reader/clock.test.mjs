// The Pacific wall clock of the reader's labels (F1, C1; handoff section 19).
// Revision 5 read elapsed seconds as hours: on November 1, 2026 and March 14,
// 2027 every label after 2 AM was an hour off, the next midnight read 24:00,
// and the wrong row time made a changed record say that its Stops row changed.
//
//   node --test tests/reader/*.test.mjs
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {test} from "node:test";
import {midnight} from "../../site/atlas/pacific.js";
import {resolveRecord, rowMark, stopsRow} from "../../site/atlas/record-reader.js";
import {B, rep} from "./support.mjs";

const sha256 = b => createHash("sha256").update(b).digest("hex");
const encode = o => new TextEncoder().encode(`${JSON.stringify(o)}\n`);

// Codex's reader.mjs (handoff section 19), on the fixture: the record of `rep` is moved to `seconds` after Pacific
// midnight of `date`, its mark written again as the builder would, and the pair and index updated. The clock is
// stubbed so that the bus reports another trip whose last timed stop is at `seconds`.
async function at(date, seconds) {
  const index = structuredClone(B.index), d = JSON.parse(new TextDecoder().decode(B.day[rep.day])), r = B.recordsOf(rep.day);
  d.service_date = r.service_date = date;
  const row = r.by_trip[rep.trip].find(a => a[0] === rep.seq);
  row[3] = seconds; row[4] = seconds + 351; row[7] = 5.85; row[5] = r.results.indexOf("late");
  const fields = ["s1", date, rep.stop, rep.trip, rep.seq, r.routes[row[2]].route_id, row[6], seconds, seconds + 351, 585, "late", r.report_sources[row[8]] ?? null, r.buses[row[9]], null];
  row[10] = sha256(JSON.stringify(fields)).slice(0, 8);
  const day = encode(d);
  r.pair = {replay_sha256: sha256(day), replay_bytes: day.length};
  const rec = encode(r);
  index.days = [date];
  index.records.days = {[date]: {...B.index.records.days[rep.day], replay: {sha256: sha256(day), bytes: day.length}, records: {sha256: sha256(rec), bytes: rec.length, file: `${date}.records.json`}}};
  const io = {index: async () => index, day: async () => day, records: async () => rec, sha256: async b => sha256(b)};
  const clock = {decodeDay: () => ({buses: [{bus: r.buses[row[9]], t: [seconds + 351]}], trips: [{trip_id: "T9", timed: []}]}), sampleBus: () => ({trip: 0, i: 0}), lastTimed: () => [seconds, 0, 0]};
  const key = {date, trip: rep.trip, seq: rep.seq};
  return {key, r, row, io, clock, selected: await resolveRecord(key, io, clock)};
}

for (const [date, seconds, hour] of [["2026-12-10", 28800, 8], ["2026-11-01", 28800, 7], ["2027-03-14", 28800, 9], ["2026-12-10", 86400, 0]]) {
  test(`C1. ${date} at ${seconds} s: the Stops row reads ${String(hour).padStart(2, "0")}:00, the labels ${hour || 12}:… AM, and a changed record keeps its row`, async () => {
    const {key, io, clock, selected: a} = await at(date, seconds);
    assert.ok(a.selected, JSON.stringify(a).slice(0, 300));
    const hh = `${String(hour).padStart(2, "0")}:00`;
    const shown = [date, a.selected.route_id, rep.trip, hh, 5.85, "late", a.selected.source, rep.seq];
    assert.deepEqual(stopsRow(a.selected).slice(0, 8), shown);
    assert.equal(a.selected.words.split(" at ").at(-1), `${hour || 12}:05:51 AM`);
    assert.equal(a.reporting.words.split("at ").at(-1), `${hour || 12}:00:00 AM.`);
    // A link from the row as the Stops page showed it, with another record mark: the record changed, the row did not.
    const changed = await resolveRecord({...key, stop: rep.stop, fp: "s1.00000000", rv: rowMark(shown)}, io, clock);
    assert.deepEqual([changed.reason, changed.shownChanged], ["record_changed", false]);
    // Elapsed seconds stay the axis: the record's own seconds are unchanged.
    assert.deepEqual([a.selected.scheduled_s, a.selected.timed_s, a.selected.reference_s], [seconds, seconds + 351, seconds + 351]);
  });
}

test("C1. every minute of both clock-change days and of an ordinary day, the next midnight and the second before, in five viewer time zones", () => {
  const script = fileURLToPath(new URL("./clock-minutes.mjs", import.meta.url));
  for (const tz of ["UTC", "Asia/Tokyo", "America/Los_Angeles", "Australia/Lord_Howe", "Pacific/Kiritimati"]) {
    const out = execFileSync(process.execPath, [script], {env: {...process.env, TZ: tz}, encoding: "utf8"});
    assert.equal(out.trim(), `ok ${tz}`);
  }
});

test("C1. Pacific midnight is found for the service date, whatever the viewer's zone; a value that is not a date is refused", () => {
  assert.equal(new Date(midnight("2026-11-01")).toISOString(), "2026-11-01T07:00:00.000Z");
  assert.equal(new Date(midnight("2027-03-14")).toISOString(), "2027-03-14T08:00:00.000Z");
  assert.equal(new Date(midnight("2026-12-10")).toISOString(), "2026-12-10T08:00:00.000Z");
  for (const bad of ["", "2026-1-1", "today", null]) assert.throws(() => midnight(bad), RangeError, String(bad));
});
