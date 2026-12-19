// The words of a stop record in the Replay view (site/atlas/record-view.js),
// after the independent review of F2 (handoff section 21): what the record's
// own time and status say, what the evidence shows of a record with no time,
// and what the map line says of the record's bus at the map's own time.
//
//   node --test tests/reader/*.test.mjs
import assert from "node:assert/strict";
import {test} from "node:test";
import {cuesOf, deltaWords, evidenceRows, mapLineOf, spanWords, statusOf, whenOf} from "../../site/atlas/record-view.js";

const late = {date: "2026-12-10", trip: "1155532", seq: 5, stop_id: "178194", stop_name: "Bayview P&R", route_name: "60", route_id: "7922",
  scheduled_s: 24900, timed_s: 25251, minutes_late: 5.85, result: "late", status: "Late", measure: "departure", source: "borrowed_before",
  timed_from: "the same bus before it first reported this trip", bus: "265", mark: "8b784195"};

test("finding 4: the status says the difference in minutes and seconds of the two times the page shows, once", () => {
  assert.equal(spanWords(351), "5 min 51 sec");
  assert.equal(spanWords(-51), "51 sec");
  assert.equal(spanWords(720), "12 min");
  assert.deepEqual(statusOf(late), {key: "late", word: "Late", rest: "5 min 51 sec behind schedule"});
  // No verb: the small label over the record's time says what it is.
  assert.equal(whenOf(late), "Left  ·  GPS estimate");
  assert.equal(whenOf({...late, measure: "arrival"}), "Arrived  ·  GPS estimate");
  assert.equal(whenOf({...late, timed_s: null}), "Scheduled  ·  not timed");
  assert.equal(deltaWords({...late, timed_s: 24840, result: "on_time"}), "1 min ahead of schedule");
  assert.equal(deltaWords({...late, timed_s: 24900, result: "on_time"}), "on schedule to the second");
  assert.equal(deltaWords({...late, timed_s: 24700, result: "on_time", measure: "arrival"}), "3 min 20 sec ahead of schedule · an early arrival counts as on time");
});

test("finding 4: at the two limits the published result decides, never the whole seconds", () => {
  // Late at exactly 300 whole seconds (published 5.01 min): never "5 min behind", which would read as on time.
  assert.equal(deltaWords({...late, timed_s: 25200, minutes_late: 5.01}), "just over 5 min behind schedule");
  // Early at exactly 60 whole seconds (published −1.01 min).
  assert.equal(deltaWords({...late, timed_s: 24840, minutes_late: -1.01, result: "early", status: "Early"}), "just over 1 min ahead of schedule");
  // On time at exactly the limits stays the plain words.
  assert.equal(deltaWords({...late, timed_s: 25200, minutes_late: 5, result: "on_time"}), "5 min behind schedule");
});

test("finding 3: a record with no time has no Timed from row, and its source stays in the record as published", () => {
  const untimed = {...late, timed_s: null, minutes_late: null, result: "not_near", status: "Untimed", source: "own", timed_from: null, bus: null};
  const rows = evidenceRows({selected: untimed}, t => `t${t}`);
  assert.equal(rows.find(r => r[0] === "Timed from"), undefined);
  assert.ok(!rows.flat().some(v => typeof v === "string" && /no source/i.test(v)));
  assert.equal(untimed.source, "own");
  // A timed record keeps the row, with its words and its code.
  assert.deepEqual(evidenceRows({selected: late}, t => `t${t}`).find(r => r[0] === "Timed from"), ["Timed from", late.timed_from, "borrowed_before"]);
});

test("finding 5: the map line says when the record's bus is drawn at a held GPS report, and never calls a fix of that second old", () => {
  const sel = {bus: "267"};
  assert.deepEqual(mapLineOf(sel, {drawn: true, held: true, age: 259}), {kind: "held", text: "Bus 267: last GPS report 4 min 19 sec earlier"});
  // A report made that very second: a fresh fix, nothing to say.
  assert.equal(mapLineOf(sel, {drawn: true, held: true, age: 0}), null);
  // Between two reports (interpolated): nothing to say, whatever the age of the last report.
  assert.equal(mapLineOf(sel, {drawn: true, held: false, age: 40}), null);
  assert.deepEqual(mapLineOf(sel, {drawn: false}), {kind: "off", text: "Bus 267: no GPS report in the 5 minutes before"});
  // No bus that can be drawn: no line (the column says why, once).
  assert.equal(mapLineOf(sel, null), null);
  assert.equal(mapLineOf({bus: null}, {drawn: false}), null);
});

test("finding 4: the column's lines are about the record's own second, and say it", () => {
  const at = t => `t=${t}`;
  const other = cuesOf({selected: late, reporting: {trip_id: "1155589"}}, () => "", at);
  assert.deepEqual(other, [{kind: "other", text: "Bus 265 reported trip 1155589 at t=25251"}]);
  const none = cuesOf({selected: late, reporting: {trip_id: null}}, () => "", at);
  assert.equal(none[0].text, "Bus 265 reported no trip at t=25251");
  // Whether the bus is on the map at the map's time is the map line's, not the column's.
  assert.deepEqual(cuesOf({selected: late, reason: "bus_not_drawn"}, () => "", at), []);
  assert.equal(cuesOf({selected: late, reason: "bus_ambiguous"}, () => "", at)[0].kind, "off");
});
