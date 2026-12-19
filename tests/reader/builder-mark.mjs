// The builder's mark (scripts/site_views.py, `canonical` and `mark_of`),
// written a second time, in JavaScript: FOR THE TESTS ONLY. The reader
// (site/atlas/record-reader.js) does not import it, and a test asserts that.
//
// It is used for two things:
//   1. to check the builder: every mark in the record files and in the Stops
//      rows is the SHA-256 prefix of the canonical fields that the record
//      file itself holds (so the mark covers what the proposal says);
//   2. to make a "second build" in a test: when a test corrects one field of
//      one record, it writes the mark that the builder would write, as a
//      real build does.
import {createHash} from "node:crypto";

export const MARK_VERSION = "s1";
export const MARK_FIELDS = ["version", "service_date", "stop_id", "trip_id", "stop_sequence", "route_id", "measure", "scheduled_s", "timed_s", "minutes_late_hundredths", "result", "report_source", "bus", "bus_problem"];

// The canonical fields of one row of a record file, as build_records.canonical writes them:
// a JSON list of text, whole numbers and null, with no spaces, in UTF-8.
export function canonical(records, trip, row) {
  const col = name => row[records.columns.indexOf(name)];
  const late = col("minutes_late") == null ? null : Math.round(col("minutes_late") * 100) + 0;
  const source = col("source") >= 0 ? records.report_sources[col("source")] : null;
  const bus = col("bus") >= 0 ? records.buses[col("bus")] : null;
  const problem = Object.hasOwn(records.bus_problems, `${trip}~${col("stop_sequence")}`) ? records.bus_problems[`${trip}~${col("stop_sequence")}`] : null;
  return JSON.stringify([MARK_VERSION, records.service_date, col("stop_id"), trip, col("stop_sequence"), records.routes[col("route")].route_id, col("measure"),
    col("scheduled_s"), col("timed_s"), late, records.results[col("result")], source, bus, problem]);
}
export const builderMark = (records, trip, row, hex = records.mark.hex) => createHash("sha256").update(canonical(records, trip, row), "utf8").digest("hex").slice(0, hex);
// Write the builder's mark into a row again, after a test changed one of its fields.
export function remark(records, trip, row) { row[records.columns.indexOf("mark")] = builderMark(records, trip, row); return row; }
