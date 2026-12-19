// What the record reader's tests share: the four fixture states that E's
// build wrote (tests/record_fixture.py), the record that each variant
// changed, links made the way the Stops page will make them (F3), and a tab
// of a browser on the HTTP model.
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import * as clock from "../../site/replay-clock.js";
import {browserIO} from "../../site/atlas/record-io.js";
import {parseRecordLink, recordAddress, resolveRecord, stopsLink} from "../../site/atlas/record-reader.js";
import {at} from "./http-model.mjs";

export {clock};
export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const FIXTURE = path.join(REPO, "tests/site/fixture-records");
export const BASE = "https://islandtransitdata.org/replay.html";
export const sha256 = async b => createHash("sha256").update(b).digest("hex");

export function load(name) {
  const dir = path.join(FIXTURE, name, "views");
  const bytes = f => new Uint8Array(fs.readFileSync(path.join(dir, "replay", f)));
  const indexBytes = bytes("index.json");
  const index = JSON.parse(new TextDecoder().decode(indexBytes));
  const stopsIndex = JSON.parse(fs.readFileSync(path.join(dir, "stops", "index.json"), "utf8"));
  const rows = id => JSON.parse(fs.readFileSync(path.join(dir, "stops", `${id}.json`), "utf8")).rows;
  const records = d => JSON.parse(new TextDecoder().decode(bytes(`${d}.records.json`)));
  return {
    name, index, indexBytes, stopsIndex, rows, recordsOf: records,
    day: Object.fromEntries(index.days.map(d => [d, bytes(`${d}.json`)])),
    records: Object.fromEntries(index.days.map(d => [d, bytes(`${d}.records.json`)])),
  };
}
export const A = load("A"), B = load("B"), REPLACED = load("B-replace"), SIBLING = load("B-sibling");

// The records that the two variants changed (tests/record_fixture.py, VARIANTS).
export const rep = {day: "2026-11-25", stop: "S2", trip: "T2", seq: 3, before: "Bus B2", after: "Bus B3"};
export const sib = {day: "2026-11-25", stop: "S2", trip: "T4", seq: 3};
// The day that left between A and B, and the day that came in (Thanksgiving: no service, no Stops rows).
export const LEFT = "2026-11-24", ENTERED = "2026-11-26";

// The Stops page's rule (F3): a row offers a Replay link only when it carries a mark.
const MARK = /^[0-9a-f]{8}$/;
const NAMES = ["service_date", "route_id", "trip_id", "scheduled", "minutes_late", "result", "report_source", "stop_sequence"];
export function recordLinkFor(base, columns, stopId, row) {
  const m = columns.indexOf("mark");
  if (m < 0 || !Array.isArray(row) || row.length <= m) return null;
  const mark = row[m];
  if (typeof mark !== "string" || !MARK.test(mark)) return null;
  const at_ = NAMES.map(n => columns.indexOf(n));
  if (at_.some(i => i < 0)) return null;
  return stopsLink(base, stopId, [...at_.map(i => row[i]), mark]);
}
export const stopIds = state => state.stopsIndex.stops.map(s => s.stop_id);
// Every row of a state's stop files that offers a link, with the link.
export function links(state) {
  const out = [];
  for (const id of stopIds(state)) {
    for (const row of state.rows(id)) {
      const href = recordLinkFor(BASE, state.stopsIndex.columns, id, row);
      if (href) out.push({stop: id, row, href});
    }
  }
  return out;
}
export const linkOf = (state, stop, pick) => {
  const row = state.rows(stop).find(pick);
  return row ? recordLinkFor(BASE, state.stopsIndex.columns, stop, row) : null;
};
export const isRep = r => r[0] === rep.day && r[2] === rep.trip && r[7] === rep.seq;
export const isSib = r => r[0] === sib.day && r[2] === sib.trip && r[7] === sib.seq;
export const oldRep = linkOf(B, rep.stop, isRep), newRep = linkOf(REPLACED, rep.stop, isRep);
export const otherRep = linkOf(B, rep.stop, r => r[0] === rep.day && !isRep(r) && !isSib(r));
export const expired = linkOf(A, rep.stop, r => r[0] === LEFT);
// Another day of the replay: the day that came in has no Stops rows, so its record is asked for as it is now.
export const otherDay = recordAddress(BASE, {date: ENTERED, trip: "T1", seq: 1});
export const currentRep = recordAddress(BASE, {date: rep.day, trip: rep.trip, seq: rep.seq});

// A state as the HTTP model serves it.
export const served = state => ({indexBytes: state.indexBytes, day: state.day, records: state.records});

// One browser tab: its memory of pairs and the real adapter on the model's fetch and clock.
export const tab = (world, wrap = io => io) => ({world, pairs: new Map(), io: wrap(browserIO(world.fetch, BASE, world.now, sha256))});
export const open = (t, href, opts = {}) => at(t.world, () => resolveRecord(parseRecordLink(href).record, t.io, clock, {pairs: t.pairs, ...opts}));
// What a view would draw: a record (with or without its bus), never a card.
export const shows = r => r.selected != null && [null, "untimed", "no_service", "bus_missing", "bus_ambiguous", "bus_not_drawn"].includes(r.reason ?? null);
export const heldDigest = (t, d) => t.pairs.get(d)?.entry?.records?.sha256 ?? null;
export const take = w => { const l = [...w.log]; w.clearLog(); return l; };

// A plain `io` straight on a state's files (no HTTP), with an optional change of any answer.
export function filesIO(state, change = {}) {
  return {
    index: async o => (change.index ? change.index(state, o) : state.index),
    day: async (d, o) => (change.day ? change.day(state, d, o) : state.day[d] ?? null),
    records: async (d, o) => (change.records ? change.records(state, d, o) : state.records[d] ?? null),
    sha256,
  };
}
export const resolveLink = (href, io, opts = {}) => resolveRecord(parseRecordLink(href).record, io, clock, opts);
