// The stop-record reader (Service Atlas P2, F1): a record link, its record
// in the replay's published files (views/0.3.0, scripts/site_views.py), and
// its bus. No page loads it yet: the Replay view uses it from F2 and the Stops
// page from F3. It is revision 5 of the reader that the independent reviews
// of handoff sections 13 to 18 settled, moved into the site, with two changes
// made in F1 (handoff section 19):
//
//   C1  Clock labels are Pacific wall-clock times of the service date
//       (./pacific.js): the scheduled time of the Stops row a record makes
//       (`stopsRow`), the selected record's time, and the time of the last
//       timed stop of another trip the bus was reporting. Revision 5 read
//       elapsed seconds as hours, so on the two days a year that the clocks
//       change a label was an hour off after 2 AM, and a second after the
//       day's last one read 24:00. A wrong row time also made a changed record
//       say that what its Stops row showed had changed. Elapsed seconds stay
//       the axis for sampling, playback and identity.
//   C2  A day without service is said only from the page's explicit list of
//       such days (`opts.noService`: `days_without_service` of the published
//       headline and route tables, which the Replay page already reads). A
//       record without a time never makes that claim on its own, and a timed
//       record is never hidden by it.
//
//   parseRecordLink(url)            what an address asks for, and what is wrong with it
//   checkBinding(parts)             whether the parts that bind a link to a Stops row are none, whole, or refused
//   resolveRecord(key, io, clock)   one stop record, its bus, and the two labels
//   stopsLink(base, stopId, row)    the address that the Stops page makes from one of its rows
//   rowMark(row)                    the mark of the eight columns a Stops row shows (kept from revision 1)
//   unavailable(result)             what the reader is shown when there is no record to show
//
// The rules of each revision follow. "Scratch only" in them means where the
// revision was first written, before F1 moved it here.
//
import {clockWords, stopsClock} from "../pacific.js";

// Revision 5 (after the independent review, handoff section 17; scratch only):
//   G1  One owner of the memory at a time: the newest record navigation on a
//       `pairs` map owns it. An older navigation that is still on its way when
//       a newer one starts is superseded: it stops reading (its requests are
//       given up through `opts.signal` when the caller gives one), it changes
//       nothing in memory, and it returns {reason: "superseded"}, which a view
//       never draws.
//   G2  A confirmed index is a fact about every day held, not only the day
//       asked for. As soon as the owner receives one, every pair in memory
//       that it does not name (a day that left) or names with other files (a
//       rebuild) is retired. A later failure of the files or of the network
//       cannot bring a retired pair back.
//   G3  F3 made strict: a pair stands in only when no index at all came in
//       during this navigation (every read of it failed), only while it is
//       still in memory (G2 has not retired it), and only while the newest
//       confirmed index is fresh by its own HTTP lifetime (record-io.js, RFC 9111: Date, Age, the time the
//       request took, no-store and no-cache). Each confirmed index sets the
//       lifetime of every pair it names again, shorter or longer: the latest
//       word of the server decides. Looking again never does.
//   G4  An index whose lifetime is 0 still confirms which files are current.
//       The pairs it names stay in memory for reuse by digest (F1); they only
//       cannot stand in when the index cannot be read.
//
// Revision 4 (after the independent review, handoff section 16; scratch only):
//   F1  Every new record navigation confirms the small replay index with the
//       server: a conditional request (`revalidate`), whose body comes back
//       only when the index changed. A pair held in memory (`opts.pairs`) is
//       used again only when the index just read names the same two files,
//       byte for byte (both SHA-256). Memory never decides on its own that a
//       day is held, or which record is current.
//   F2  Explicit refresh (`opts.fresh`: Try again, "as it is now") reads the
//       index and both files past every cache, and never uses memory.
//   F3  When the index cannot be read, ordinary navigation may still show the
//       pair held in memory, but only while the index that the server last
//       confirmed for it is fresh by its own HTTP lifetime: max-age less the
//       response's Age, counted from the moment of that confirmation. Looking
//       again never extends it, and an aged response never starts a new
//       window. Such a result says it was not checked (`unconfirmed`). An
//       explicit refresh never falls back: it says that it failed.
//   F4  A result that was shown is never changed afterwards: a later
//       navigation replaces the pair in memory, not what is on screen.
//
// Revision 3 (after the independent review, handoff section 14):
//   B1  `rec` alone asks for the current copy of a record. As soon as `stop`,
//       `fp` or `rv` is there, the link must be whole: a valid `stop` and a
//       valid `fp` of the version this reader knows. Anything less is refused
//       before anything is read. A Stops link that lost a part never becomes
//       a request for the current copy, and nothing of another stop or bus is
//       shown. The same rule holds for a key handed to resolveRecord directly.
//   B2  Each of `rec`, `stop`, `fp`, `rv` may be there once. A key that is
//       there twice is refused, also when both values are the same.
//   B3  The fingerprint is the record's mark, made by the builder: a short
//       SHA-256 prefix over the record's canonical fields. The builder writes
//       it into the Stops row and into the record file. This reader compares
//       the two. It computes no fingerprint. The mark detects a change. It is
//       not proof of identity.
//   B4  A mark of a version that this reader does not know is said, and not
//       guessed, on the link's side and on the record file's side.
//
// Revision 2 (after the independent review, handoff section 13), kept:
//   E1  A link made from a Stops row carries the stop the reader was at and
//       the record's mark. It is checked against the verified pair. On a
//       disagreement the pair is read once more past every cache. If the stop
//       still differs, nothing is shown in its place (no silent remap). If
//       the record still differs, the reader is told, and is offered the
//       current record as a choice of their own.
//   E2  A day is called absent only by an index that was read past every
//       cache. The requested day is kept, and no other day is put in its place.
//   E3  A part after "#" that cannot be decoded is ignored. A trip, a stop or
//       a bus named like something every object has ("constructor") is looked
//       up as its own entry only.
//
// `clock` is the approved site/replay-clock.js ({decodeDay, sampleBus,
// lastTimed}). `io` is everything that touches the network, so the tests can
// put a cache in front of it:
//
//   io.index({reload, revalidate})  -> parsed data/views/replay/index.json, or null; or (revision 4)
//                                      {index, confirmed, lifetime_s, at}: `confirmed` when the server
//                                      sent or confirmed this copy just now, `lifetime_s` its HTTP
//                                      freshness left at that moment (max-age less Age), `at` the
//                                      reader's clock then (ms). A plain index is treated as possibly
//                                      from a cache, with no lifetime (record-io.js is the real one)
//   io.day(date, {reload})          -> bytes (Uint8Array) of <date>.json, or null
//   io.records(date, {reload})      -> bytes of <date>.records.json, or null
//   io.sha256(bytes)                -> hex
//
// The rules, in the order they are applied:
//   0. The binding is none or whole (B1, B2, B4 above). A link that is
//      refused for its binding reads nothing from the network.
//   1. A record is named by its service date, its trip ID and its stop
//      position. All three must be there and be well formed. Nothing is
//      guessed, and a bad date never becomes "the newest day".
//   2. The replay day and the record file are used only as the pair that
//      the index names, byte for byte (SHA-256 of each). A pair that does
//      not agree shows no bus. It is read once more past every cache
//      (`reload`), at most MAX_TRIES times in all; then it says so and stops.
//   3. The record's bus is the bus the published stop event names. It must
//      be exactly one bus of that day. The published rule then says whether
//      it is drawn at the record's second (a report at most 5 minutes old).
//   4. Two questions, two labels. The selected record has its own result
//      and its own second. What the bus was reporting at that second (which
//      may be another trip, with another last timed stop, or none) is a
//      second, lesser label with its own reference time. There is never one
//      status that stands for both.

export const MAX_TRIES = 3;
// The one version of the record's mark that this reader knows, and its length in hex digits.
export const FP_VERSION = "s1";
export const FP_HEX = 8;
// Words are looked up in maps, and file values in their own entries only:
// a value named like something every object has finds nothing.
const RESULT_WORDS = new Map([["on_time", "On time"], ["early", "Early"], ["late", "Late"]]);
const UNTIMED_WORDS = new Map([
  ["gap", "untimed: the bus sent no reports near this stop"], ["no_reports", "untimed: no bus reported this trip"], ["not_reached", "untimed: the bus was not seen to reach this stop"],
  ["past_when_first_seen", "untimed: the bus was already past this stop when it was first seen"], ["skipped", "untimed: the bus did not come near this stop"],
]);
const EXCLUDED_WORDS = new Map([
  ["on_request", "left out of the counts: an on-request stop that nobody asked for"], ["canceled_trip", "left out of the counts: the feed marked this trip as canceled"],
]);
// What timed a stop (the stop event's `report_source`), in the Codebook's words. A source is
// one of six bases, alone or after one of two method prefixes: `terminal_` (the end-stop
// circle) and `nearest_` (the bus's nearest pass). The prefix says how the time was found;
// the base says whose reports found it, so `terminal_own` is still the trip's own reports.
// The raw code stays in `source`. An unknown code, a record without a time and a missing
// source get no words: the reader never makes up where a time came from.
const SOURCE_WORDS = new Map([
  ["own", "the trip's own reports"],
  ["borrowed_before", "the same bus before it first reported this trip"],
  ["borrowed_after", "the same bus after it last reported this trip"],
  ["borrowed_within", "the same bus between its reports under this trip ID"],
  ["relay", "a relay bus that took over or handed over this trip"],
  ["stale_trip_id", "the bus assigned to this trip, while it showed another trip ID"],
]);
const METHOD_WORDS = new Map([["terminal", "end-stop circle"], ["nearest", "nearest pass"]]);
export function timingSource(r) {
  if (r?.timed_s == null || typeof r.source !== "string") return null;
  const [, method, base] = /^(?:(terminal|nearest)_)?(.*)$/s.exec(r.source);
  const words = SOURCE_WORDS.get(base);
  if (words == null) return null;
  return method ? `${words} (${METHOD_WORDS.get(method)})` : words;
}
// F1 (C2): said only of a record without a time on a day that the page's list names as a day without service.
// The record's own reason for having no time follows, unchanged.
const NO_SERVICE_WORDS = "no service: this day is on the list of days without service";
const own = (o, k) => (o != null && typeof o === "object" && Object.hasOwn(o, k) ? o[k] : undefined);

const realDay = text => { const d = new Date(`${text}T12:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(text ?? "") && !Number.isNaN(+d) && d.toISOString().slice(0, 10) === text; };

// FNV-1a, 32 bits, as 8 hex digits: a mark, not a secret.
export function fnv(text) {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(text)) { h ^= c; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}
// What a Stops row shows, in its own column order (data/views/stops/<id>.json):
// service_date, route_id, trip_id, scheduled (HH:MM), minutes_late, result, report_source, stop_sequence.
// The mark of those eight displayed columns (revision 1's check, kept).
export const rowMark = row => fnv(row.slice(0, 8).map(v => (v == null ? "" : String(v))).join("|"));
// Revision 3: there is no `fingerprint()` here any more. The value of `fp` is
// the record's mark as the builder wrote it into the Stops row (its ninth
// column, `mark`), with the version in front: "s1.3fa9c2d1". The same value
// stands in the record file. This reader compares the two and computes neither.

const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const FP_KNOWN = new RegExp(`^${FP_VERSION}\\.[0-9a-f]{${FP_HEX}}$`);
// What any versioned mark looks like: a version (small letters, then digits), a dot, a value.
const FP_SHAPE = /^([a-z]{1,8}\d{1,4})\.[0-9A-Za-z_-]{1,128}$/;
const RV = /^[0-9a-f]{8}$/;
const BINDING = ["stop", "fp", "rv"];
const there = v => v !== null && v !== undefined;
const NOT_WHOLE = "It cannot be checked against the record it was made from. Nothing is shown in its place.";

// The parts that bind a link to a Stops row: none, whole, or refused.
//   {bound: false}   no `stop`, no `fp`, no `rv`: a request for the current copy
//   {bound: true}    a valid `stop` and a valid `fp` of the known version (`rv` may come with them)
//   {problem, detail, message}   refused. Nothing is read, and nothing is shown.
// The order of the checks: a part that is malformed, then a mark of a version
// that is not known, then a part that is missing.
export function checkBinding({stop, fp, rv} = {}) {
  if (!there(stop) && !there(fp) && !there(rv)) return {bound: false};
  const bad = (detail, message, extra = {}) => ({problem: "bad_link", detail, message, ...extra});
  if (there(stop) && !(typeof stop === "string" && ID.test(stop))) return bad("malformed_binding", `This link is damaged: its stop ID is empty or malformed. ${NOT_WHOLE}`, {part: "stop", why: "the stop ID is empty or malformed"});
  if (there(rv) && !(typeof rv === "string" && RV.test(rv))) return bad("malformed_binding", `This link is damaged: its row mark is empty or malformed. ${NOT_WHOLE}`, {part: "rv", why: "the row mark is empty or malformed"});
  let version = null;
  if (there(fp) && !(typeof fp === "string" && FP_KNOWN.test(fp))) {
    const shape = typeof fp === "string" ? FP_SHAPE.exec(fp) : null;
    if (!shape || shape[1] === FP_VERSION) return bad("malformed_binding", `This link is damaged: its record mark is empty or malformed. ${NOT_WHOLE}`, {part: "fp", why: "the record mark is empty or malformed"});
    version = shape[1];
  }
  // A mark of another version, older or newer: said, and not guessed. What such a version needs is not known here.
  if (version != null) return {problem: "unknown_revision", detail: "link_version", version, why: `the record mark is of a version (${version}) that is not known here`, message: `This link carries a mark (${version}) that this copy of the page cannot check. It may have been made by a newer copy of the site. Nothing is shown in its place.`};
  const missing = [!there(stop) ? "stop" : null, !there(fp) ? "fp" : null].filter(Boolean);
  if (missing.length) {
    const words = missing.map(k => (k === "stop" ? "its stop" : "its record mark")).join(" and ");
    return bad("incomplete_binding", `This link came from the Stops page, and it is not whole: ${words} ${missing.length > 1 ? "are" : "is"} missing. ${NOT_WHOLE}`, {missing, why: `${missing.join(" and ")} missing`});
  }
  return {bound: true};
}

const RECORD_KEYS = ["rec", "stop", "fp", "rv"];
// What an address asks for.
//   ?rec=<date>~<trip>~<stop position>[&stop=<stop ID>&fp=<version>.<mark>[&rv=<row mark>]][&t=<second>][&view=flat|3d]
// The four keys `rec`, `stop`, `fp`, `rv` may stand in any order, each at most once.
// Precedence, when an address says more than one thing:
//   rec beats story and bus (they are dropped); the record's date beats the
//   day after "#"; t stays, as the clock (it need not be the record's second).
// A refusal comes back as {record: null, problem, detail, why, message, current}:
//   problem   "bad_link", or "unknown_revision" for a mark of a version that is not known
//   current   the record that the address names (date, trip, stop position), when it names one:
//             the card offers it as "as it is now". It is the reader's own press, never taken for them.
export function parseRecordLink(href) {
  const refuse = (problem, detail, why, message, current = null) => ({record: null, problem, detail, why, message, current});
  const NO_RECORD = "This address does not name a stop record.";
  let url;
  try { url = new URL(href); } catch (e) { return refuse("bad_link", "not_an_address", "this is not an address", NO_RECORD); }
  const q = url.searchParams, keys = [...q.keys()];
  // One of the four keys in other letters ("Stop", "FP"): not read as that key, and not passed over either.
  const odd = keys.find(k => !RECORD_KEYS.includes(k) && RECORD_KEYS.includes(k.toLowerCase()));
  const oddKey = current => refuse("bad_link", "key_case", "one of the four keys is not written in small letters", `This link is damaged: one of its keys is not written in small letters. ${NOT_WHOLE}`, current);
  const count = k => keys.filter(x => x === k).length;
  if (!q.has("rec")) {
    if (odd != null) return oddKey(null);
    // No record is named. With none of the binding keys this is the ordinary Replay page.
    if (!BINDING.some(k => q.has(k))) return {record: null};
    return refuse("bad_link", "no_record", "the link has parts of a Stops link and names no record", `This link came from the Stops page, and the part that names the record is missing. ${NOT_WHOLE}`);
  }
  if (count("rec") > 1) return refuse("bad_link", "duplicate_key", "rec is there more than once", "This address names a stop record more than once. Nothing is shown in its place.");
  const raw = q.get("rec"), parts = raw.split("~"), [date, trip, seq] = parts;
  const dropped = ["story", "bus"].filter(k => q.has(k));
  // A part after "#" that cannot be decoded ("#%") names no day: it is ignored, and the record stands.
  let hash = "";
  try { hash = decodeURIComponent(url.hash.slice(1)); } catch (e) { hash = ""; }
  const bad = why => refuse("bad_link", "bad_record", why, NO_RECORD);
  if (parts.length !== 3) return bad("a record is named as date~trip~stop position");
  if (!realDay(date)) return bad("the service date is missing or is not a date");
  if (!ID.test(trip)) return bad("the trip ID is missing or malformed");
  if (!/^\d{1,4}$/.test(seq)) return bad("the stop position is missing or is not a whole number");
  const current = {date, trip, seq: +seq};
  if (odd != null) return oddKey(current);
  // What binds the link to a Stops row: none of it, or all of it. A part that is
  // there twice, empty, malformed or alone is refused. It is never quietly dropped.
  const twice = BINDING.find(k => count(k) > 1);
  if (twice) return refuse("bad_link", "duplicate_key", `${twice} is there more than once`, `This link is damaged: one of its parts (${twice}) is there more than once. ${NOT_WHOLE}`, current);
  const stop = q.get("stop"), fp = q.get("fp"), rv = q.get("rv");
  const binding = checkBinding({stop, fp, rv});
  if (binding.problem) return {...refuse(binding.problem, binding.detail, binding.why, binding.message, current), ...(binding.missing ? {missing: binding.missing} : {})};
  const t = q.get("t"), clock = t != null && /^\d+(\.\d+)?$/.test(t) ? Math.floor(+t) : null;
  return {
    // `stop` and `fp` are there only when the link carries them, and then both are (a plain `rec` has neither, and no `rv`).
    record: {date, trip, seq: +seq, rv, ...(stop != null ? {stop} : {}), ...(fp != null ? {fp} : {})},
    clock, kind: ["flat", "3d"].includes(q.get("view")) ? q.get("view") : null,
    dropped, dayConflict: realDay(hash) && hash !== date ? hash : null,
  };
}
// The address of a record in the view. The way to draw and the clock are
// kept; a renderer switch changes `kind` and nothing else. The binding is
// written whole or not at all: a half binding is an error of the caller.
export function recordAddress(base, {date, trip, seq, stop = null, fp = null, rv = null}, {clock = null, kind = null} = {}) {
  const binding = checkBinding({stop, fp, rv});
  if (binding.problem) throw new TypeError(`recordAddress: ${binding.detail}`);
  const url = new URL(base);
  for (const k of [...RECORD_KEYS, "story", "bus", "t", "cam", "evidence", "etrip", "view", "gps"]) url.searchParams.delete(k);
  // One of the four keys in other letters ("Stop") goes too: the address written says one thing only.
  for (const k of [...url.searchParams.keys()]) if (RECORD_KEYS.includes(k.toLowerCase())) url.searchParams.delete(k);
  url.searchParams.set("rec", `${date}~${trip}~${seq}`);
  if (stop) url.searchParams.set("stop", stop);
  if (fp) url.searchParams.set("fp", fp);
  if (rv) url.searchParams.set("rv", rv);
  if (kind) url.searchParams.set("view", kind);
  if (clock != null) url.searchParams.set("t", String(clock));
  url.hash = `#${date}`;
  return url.href.replace(/%7E/g, "~");
}
// The address that the Stops page makes from one of its rows (the eight
// columns it has today and the ninth of revision 3, the record's mark), at
// the stop whose page it is: bound to that stop and to that record. The page
// copies the mark. It computes only the row mark of what it shows.
export const stopsLink = (base, stopId, row, view = {}) =>
  recordAddress(base, {date: row[0], trip: row[2], seq: row[7], stop: stopId, fp: `${FP_VERSION}.${row[8]}`, rv: rowMark(row)}, view);
// The ordinary Replay page of a day: every record part taken out of an address.
export function replayAddress(base, date = null) {
  const url = new URL(base);
  for (const k of [...RECORD_KEYS, "story", "bus", "t", "cam", "evidence", "etrip", "view", "gps"]) url.searchParams.delete(k);
  // One of the four keys in other letters ("Stop") goes too.
  for (const k of [...url.searchParams.keys()]) if (RECORD_KEYS.includes(k.toLowerCase())) url.searchParams.delete(k);
  url.hash = date && realDay(date) ? `#${date}` : "";
  return url.href;
}

const decode = bytes => JSON.parse(new TextDecoder().decode(bytes));
const fail = (reason, message, extra = {}) => ({ok: false, reason, message, bus: null, ...extra});

// The pair of files that the index names for a day, checked byte for byte.
// {ok, day, records, tries, fresh} or {ok: false, reason, message, tries, retry}.
//   fresh   read past every cache from the first try (a link that does not
//           agree with what is held asks for this)
// A day is called absent ("day_not_in_replay") only by an index that was
// read past every cache: an index from a cache may be older than the day.
// Revision 4: `held` is a pair from memory. It is used again only when the
// index read now names the same two files (both SHA-256): the index is read
// on every call, and asked of the server (`revalidate`) on every call.
const asIndex = (got, reload, now) => {
  if (!got || typeof got !== "object") return null;
  // A plain index (the tests' older model): maybe from a cache, no lifetime known; only a read past every cache is the server's.
  if (!("index" in got)) return {index: got, confirmed: reload, lifetime_s: null, at: now};
  if (!got.index) return null;
  return {index: got.index, confirmed: !!got.confirmed || reload, lifetime_s: Number.isFinite(got.lifetime_s) ? Math.max(0, got.lifetime_s) : null, at: Number.isFinite(got.at) ? got.at : now};
};
const sameFiles = (held, entry) => held?.ok && held.entry?.replay?.sha256 != null && held.entry.replay.sha256 === entry?.replay?.sha256 && held.entry.records?.sha256 === entry?.records?.sha256;
const SUPERSEDED = () => fail("superseded", "A later navigation replaced this one.", {retry: false, superseded: true});
// Revision 5: `alive()` is false once a later navigation owns the memory (G1): no further read is made.
// `onIndex(got)` is told of every index read, before anything else is done with it (G2).
export async function readPair(date, io, {maxTries = MAX_TRIES, fresh = false, held = null, alive = () => true, onIndex = null, signal = null} = {}) {
  let last = null;
  const io_ = signal ? {signal} : {};
  for (let tries = 1; tries <= maxTries; tries++) {
    if (!alive()) return SUPERSEDED();
    // The first try asks the server whether its copy is current (a conditional request). Every later try goes past every cache.
    const reload = fresh || tries > 1;
    const got = asIndex(await io.index({...io_, reload, revalidate: true}), reload, Date.now()), index = got?.index;
    if (!alive()) return SUPERSEDED();
    if (!index) { last = fail("index_unavailable", "The list of replay days could not be loaded.", {retry: true}); continue; }
    onIndex?.(got);
    // How long what this index says may be used without asking again, if the index cannot be read then: its own HTTP
    // lifetime, from this confirmation. Never more, and nothing for a copy that the server did not confirm.
    const validUntil = got.confirmed && got.lifetime_s != null ? got.at + got.lifetime_s * 1000 : null;
    const days = Array.isArray(index.days) ? index.days.filter(d => typeof d === "string") : [];
    if (!days.includes(date)) {
      // The requested day is kept as asked: no other day is put in its place.
      if (got.confirmed) return fail("day_not_in_replay", `The replay does not hold ${date}.`, {tries, retry: false, days, requested: date});
      last = fail("day_not_in_replay", `The replay does not hold ${date}.`, {retry: false, days, requested: date});
      continue;
    }
    const entry = own(own(own(index, "records"), "days"), date);
    if (!entry) { last = fail("no_records_in_this_copy", `This copy of the replay has no stop records for ${date}.`, {retry: true}); continue; }
    // The pair in memory names the same two files as this index: used again, as checked now. Nothing more is read.
    if (!reload && sameFiles(held, entry)) return {...held, ok: true, tries, entry, fresh: got.confirmed, confirmed: got.confirmed, validUntil: got.confirmed ? validUntil : held.validUntil ?? null, reused: true};
    const [dayBytes, recBytes] = await Promise.all([io.day(date, {...io_, reload}), io.records(date, {...io_, reload})]);
    if (!alive()) return SUPERSEDED();
    if (!dayBytes || !recBytes) { last = fail("file_unavailable", `The ${!dayBytes ? "replay day" : "stop records"} of ${date} could not be loaded.`, {retry: true}); continue; }
    const [a, b] = await Promise.all([io.sha256(dayBytes), io.sha256(recBytes)]);
    if (!alive()) return SUPERSEDED();
    if (a !== entry.replay?.sha256 || b !== entry.records?.sha256) {
      last = fail("files_do_not_agree", `The replay day and the stop records of ${date} are not from the same build.`,
        {retry: true, which: [a !== entry.replay?.sha256 ? "replay day" : null, b !== entry.records?.sha256 ? "stop records" : null].filter(Boolean)});
      continue;
    }
    let records;
    try { records = decode(recBytes); } catch (e) { records = null; }
    if (records?.format !== "replay-records/1" || records.service_date !== date || records.pair?.replay_sha256 !== a) {
      last = fail("files_do_not_agree", `The stop records of ${date} were not made for this replay day.`, {retry: true, which: ["stop records"]});
      continue;
    }
    // Files that match an index the server confirmed are the server's current files.
    return {ok: true, day: decode(dayBytes), records, tries, entry, fresh: reload || got.confirmed, confirmed: got.confirmed, validUntil};
  }
  // Bounded: no further read is made, and nothing is shown in its place.
  return {...last, tries: maxTries, retry: false, message: `${last.message} It was read ${maxTries} times. Nothing is shown in its place.`};
}

const column = (records, name) => records.columns.indexOf(name);
// One row of the record file as an object, with its dated names.
export function recordOf(records, trip, seq) {
  // The trip's own entry, which must be a list: a trip named "constructor" has none.
  const rows = own(records.by_trip, trip);
  const row = Array.isArray(rows) ? rows.find(r => Array.isArray(r) && r[column(records, "stop_sequence")] === seq) : null;
  if (!row) return null;
  const get = name => row[column(records, name)];
  const route = records.routes[get("route")] ?? null, stop = own(records.stops, get("stop_id")) ?? null, source = records.report_sources[get("source")] ?? null;
  return {
    date: records.service_date, trip, seq, stop_id: get("stop_id"), stop_name: stop?.name ?? get("stop_id"),
    // Where the stop was on that day, or null: a place from another day's map is never used.
    stop_place: stop?.geometry === "dated" ? {lat: stop.lat, lon: stop.lon} : null,
    route_id: route?.route_id ?? null, route_name: route?.short_name ?? route?.long_name ?? route?.route_id ?? null,
    scheduled_s: get("scheduled_s"), timed_s: get("timed_s"), result: records.results[get("result")], measure: get("measure") === "a" ? "arrival" : "departure",
    minutes_late: get("minutes_late"), source, bus: get("bus") >= 0 ? records.buses[get("bus")] : null,
    bus_problem: own(records.bus_problems, `${trip}~${seq}`) ?? null,
    // The record's mark, as the builder wrote it, when the file's marks are of the version this reader knows. Else null.
    mark: own(records.mark, "version") === FP_VERSION && typeof get("mark") === "string" && get("mark").length === FP_HEX ? get("mark") : null,
  };
}
// The row of the Stops page for a record, as that page would hold it: its
// eight columns, and the ninth that revision 3 proposes, the record's mark.
// (Revision 2's ninth column, the bus, is withdrawn: the mark covers the bus.)
// F1 (C1): the scheduled time as the Stops row shows it, the Pacific clock of the service date.
export const stopsRow = r => [r.date, r.route_id, r.trip, stopsClock(r.date, r.scheduled_s), r.minutes_late, r.result, r.source, r.seq, r.mark];

// The difference in words. The published result is never worked out again:
// a record that is late by a fraction of a second over the limit reads
// "Just over 5 min late", and never "5.0 min" beside the word "Late".
export function differenceWords(r) {
  if (r.minutes_late == null) return null;
  const m = r.minutes_late, verb = r.measure === "arrival" ? "arrived" : "left";
  if (r.result === "late" && m <= 5.01) return `${verb} just over 5 min late`;
  if (r.result === "early" && m >= -1.01) return `${verb} just over 1 min early`;
  if (r.result === "on_time" && r.measure === "arrival" && m < -1) return `arrived ${Math.abs(m).toFixed(2)} min early (an early arrival counts as on time)`;
  return `${verb} ${Math.abs(m).toFixed(2)} min ${m >= 0 ? "behind" : "ahead of"} schedule`;
}

// Whether a record is the one that a whole link was made for: two
// comparisons of text, and nothing computed.
//   null         it is
//   "stop"       the record is at another stop than the reader was at
//   "version"    the record file's marks are not of the version this reader knows, so the link cannot be checked
//   "record"     the record's mark is not the link's: the record was built again and is not the same
// The row mark (`rv`) is not looked at here. It never decides whether a
// record is shown: it would have to be made a second time, from the record,
// and a second making of anything is what revision 3 takes out of this
// decision. It is read in one place only: when the record's mark differs,
// to say whether what the Stops row showed changed too.
function disagreement(key, r) {
  if (key.stop !== r.stop_id) return "stop";
  if (r.mark == null) return "version";
  if (key.fp !== `${FP_VERSION}.${r.mark}`) return "record";
  return null;
}

// Revision 5: what the reader keeps beside a `pairs` map (G1): the number of
// the newest navigation. A WeakMap, so the map stays a plain Map for callers.
const MEMORY = new WeakMap();
function memoryOf(pairs) {
  let m = MEMORY.get(pairs);
  if (!m) MEMORY.set(pairs, m = {navigation: 0});
  return m;
}
// G2 and G3: a confirmed index retires every held pair that it contradicts,
// and gives every pair that it names with the same files its own lifetime.
// Entries are replaced, never changed in place: a record on screen keeps its objects (F4).
function retireAgainst(pairs, got) {
  const index = got.index, days = Array.isArray(index?.days) ? index.days : [];
  const validUntil = got.lifetime_s != null ? got.at + got.lifetime_s * 1000 : null;
  for (const [d, held] of [...pairs]) {
    const entry = own(own(own(index, "records"), "days"), d);
    if (!days.includes(d) || !entry || !sameFiles(held, entry)) pairs.delete(d);
    else pairs.set(d, {...held, entry, validUntil});
  }
}

// One record, its bus, and what the bus was reporting at that second.
//   opts.pairs   a Map the caller keeps: a pair that was checked is used
//                again for the next record of the same day (the view holds
//                one day at a time). A retry never reads from it, and a
//                link that does not agree with it has it read again.
export async function resolveRecord(key, io, clock, opts = {}) {
  if (!key || !realDay(key.date) || !/^\d+$/.test(String(key.seq)) || typeof key.trip !== "string" || !key.trip) return fail("bad_link", "This address does not name a stop record.", {detail: "bad_record", tries: 0});
  key = {...key, seq: +key.seq, rv: key.rv ?? null};
  // The deliberate path: the same record named with nothing to check, which means "as it is now".
  const current = {date: key.date, trip: key.trip, seq: key.seq};
  // The binding is none or whole. A key with a part of it is refused here, before
  // anything is read: it is never served as a request for the current copy.
  const binding = checkBinding(key);
  if (binding.problem) return fail(binding.problem, binding.message, {detail: binding.detail, tries: 0, retry: false, current, ...(binding.missing ? {missing: binding.missing} : {})});
  const bound = binding.bound;
  // Revision 4 (F1 to F3): the index is confirmed on every navigation; memory only saves the two files.
  // Revision 5 (G1 to G4): this navigation owns the memory until a later one starts.
  const pairs = opts.pairs ?? null, mem = pairs ? memoryOf(pairs) : null, me = mem ? ++mem.navigation : 0;
  const alive = () => (!mem || mem.navigation === me) && !opts.signal?.aborted;
  // Whether any index came in during this navigation. An index that came in either named the held files (then they
  // are used, checked now) or did not (then G2 retired them): either way nothing may stand in.
  let sawIndex = false;
  const onIndex = got => {
    if (!alive()) return;
    sawIndex = true;
    if (got.confirmed && pairs) retireAgainst(pairs, got);
  };
  const held = opts.fresh ? null : pairs?.get(key.date) ?? null;
  let pair = await readPair(key.date, io, {...opts, held, alive, onIndex});
  if (!alive()) return SUPERSEDED();
  if (!pair.ok) {
    // The index could not be read. Ordinary navigation may show the pair held in memory while the index that the server
    // last confirmed for it is still fresh by its own HTTP lifetime. An explicit refresh never falls back (F3).
    // Revision 5 (G3): only when no index came in during this navigation, so the failure is "the index could not be read"
    // and nothing has contradicted what is held. (Revision 4's separate test of the reason is implied by this one.)
    const now = Date.now();
    if (!opts.fresh && !sawIndex && held?.ok && held.validUntil != null && now < held.validUntil) {
      pair = {...held, tries: pair.tries, fresh: false, unconfirmed: true};
    } else {
      // A day the server says it does not hold is not kept in memory either.
      if (pair.reason === "day_not_in_replay") opts.pairs?.delete(key.date);
      return pair;
    }
  }
  let r = recordOf(pair.records, key.trip, key.seq), why = r && bound ? disagreement(key, r) : null;
  // The link and what is held do not agree, or what is held has no such
  // record though the link was made from one. What is held may be the older
  // side (a cached pair, or the one in memory): read once more, past every cache.
  if (bound && (why != null || !r) && !pair.fresh) {
    opts.pairs?.delete(key.date);
    const again = await readPair(key.date, io, {...opts, fresh: true, alive, onIndex, maxTries: Math.max(1, (opts.maxTries ?? MAX_TRIES) - (pair.tries ?? 0))});
    if (!alive()) return SUPERSEDED();
    if (!again.ok) return {...again, tries: (pair.tries ?? 0) + again.tries};
    pair = {...again, tries: (pair.tries ?? 0) + again.tries, unconfirmed: false};
    r = recordOf(pair.records, key.trip, key.seq);
    why = r ? disagreement(key, r) : null;
  }
  // What is kept in memory: the pair and when the server last confirmed its index. A fallback (F3) is kept as it was.
  // Revision 5 (G1): only the owner writes; a superseded navigation has returned above.
  if (!pair.unconfirmed) opts.pairs?.set(key.date, {...pair, unconfirmed: false});
  const {records} = pair;
  if (!r) {
    const x = records.excluded.rows.find(e => e[0] === key.trip && e[1] === key.seq);
    if (x) return fail("excluded", `This stop is ${EXCLUDED_WORDS.get(x[4]) ?? "left out of the counts"}.`, {tries: pair.tries, excluded: {trip: x[0], seq: x[1], stop_id: x[2], route_id: records.routes[x[3]]?.route_id ?? null, why: x[4]}});
    return fail("no_such_record", `The records of ${key.date} have no stop ${key.seq} of trip ${key.trip}.`, {tries: pair.tries});
  }
  if (why === "stop") {
    // No silent remap: the reader was at one stop, and the record is now at another.
    return fail("stop_changed", `This link was made at stop ${key.stop}. In the records as they are now, stop ${key.seq} of trip ${key.trip} is at ${r.stop_name} (stop ${r.stop_id}). Nothing is shown in its place.`,
      {tries: pair.tries, retry: false, linked: {stop_id: key.stop}, now: {stop_id: r.stop_id, stop_name: r.stop_name}, current});
  }
  if (why === "version") {
    // The other side of an unknown version: the records were built with marks that this copy of the page does not know.
    const theirs = own(records.mark, "version");
    return fail("unknown_revision", `The stop records of ${key.date} carry marks ${typeof theirs === "string" && theirs !== FP_VERSION && /^[a-z]{1,8}\d{1,4}$/.test(theirs) ? `(${theirs}) ` : ""}that this copy of the page cannot check, so this link cannot be checked. Nothing is shown in its place.`,
      {detail: "records_version", tries: pair.tries, retry: false, current});
  }
  if (why === "record") {
    // The record was built again and is not the same. What the Stops row showed may or may not have changed.
    const shownChanged = key.rv != null ? key.rv !== rowMark(stopsRow(r)) : null;
    return fail("record_changed", `The record behind this link was built again after the link was made, and it is not the same now${shownChanged === false ? " (what the Stops row showed is the same; something else about the record changed, such as its bus)" : ""}. Nothing is shown in its place.`,
      {tries: pair.tries, retry: false, shownChanged, current});
  }
  // F1 (C2): whether the day had service is said only from the explicit list
  // (`opts.noService`, a Set of dates). "none": the day is on it; "listed":
  // a list was given and the day is not on it; null: no list, nothing said.
  const service = opts.noService instanceof Set ? (opts.noService.has(r.date) ? "none" : "listed") : null;
  const noService = service === "none" && r.timed_s == null;
  const selected = {
    ...r, service, status: noService ? "No service" : RESULT_WORDS.get(r.result) ?? "Untimed", reference_s: r.timed_s,
    words: noService ? `${NO_SERVICE_WORDS} (${UNTIMED_WORDS.get(r.result) ?? `untimed (${r.result})`})`
      : r.timed_s == null ? UNTIMED_WORDS.get(r.result) ?? `untimed (${r.result})` : `${RESULT_WORDS.get(r.result)}: ${differenceWords(r)} at ${clockWords(r.date, r.timed_s)}`,
    timed_from: timingSource(r),
  };
  // `bound` says whether the link was checked against this record (a whole Stops link) or asked for the current copy (`rec` alone).
  // Revision 2's `staleRow` is gone: a link with only the row mark is refused, so no record is ever shown beside "the row was older".
  // F3: a result shown from memory because the index could not be read says so, with how long that copy is good for.
  const base = {tries: pair.tries, selected, bound, day: pair.day, records, ...(pair.unconfirmed ? {unconfirmed: true, valid_until: pair.validUntil} : {})};
  if (r.timed_s == null) return noService ? {...fail("no_service", `This stop was not timed: ${selected.words}.`), ...base} : {...fail("untimed", `This stop was not timed: ${selected.words}.`), ...base};
  if (r.bus == null) return {...fail(r.bus_problem === "ambiguous" ? "bus_ambiguous" : "bus_missing", r.bus_problem === "ambiguous" ? "More than one bus of that day carries the label of this record's bus." : "The record's bus made no usable report that day."), ...base};
  const day = pair.decoded ??= clock.decodeDay(pair.day), buses = day.buses.filter(b => b.bus === r.bus);
  if (buses.length !== 1) return {...fail("bus_ambiguous", "The record's bus is not exactly one bus of the replay day."), ...base};
  const at = clock.sampleBus(buses[0], r.timed_s);
  if (!at) return {...fail("bus_not_drawn", `Bus ${r.bus} sent no report in the 5 minutes before this second, so it is not drawn.`), ...base};
  const active = day.trips[at.trip] ?? null, same = active?.trip_id === r.trip;
  const last = active ? clock.lastTimed(active.timed, r.timed_s) : null;
  const reporting = same ? null : {
    trip_id: active?.trip_id ?? null, route_id: active?.route_id ?? null,
    last_timed: last ? {reference_s: last[0], status: ["On time", "Early", "Late"][last[2]]} : null,
    words: !active ? `At this second bus ${r.bus} was not reporting a trip.`
      : last ? `At this second bus ${r.bus} was reporting trip ${active.trip_id}. Its last timed stop on that trip was ${["on time", "early", "late"][last[2]]}, at ${clockWords(r.date, last[0])}.`
      : `At this second bus ${r.bus} was reporting trip ${active.trip_id}, which had no timed stop yet.`,
  };
  return {
    ok: true, ...base,
    bus: {id: r.bus, lat: at.lat, lon: at.lon, held: at.held, report_age_s: r.timed_s - buses[0].t[at.i]},
    // The lesser label. Null when the bus was reporting the record's own trip.
    reporting,
    // What a screen reader hears, and the card's first line: the record first.
    spoken: `${selected.stop_name}, route ${selected.route_name}, trip ${selected.trip}. ${selected.words}.${reporting ? ` ${reporting.words}` : ""}`,
    // In the record's trip not being in the replay day (the bus never reported that trip ID): the record still stands.
    tripInReplay: day.trips.some(t => t.trip_id === r.trip),
  };
}

// What the reader is shown when there is no record to show: one card, as
// data. The view draws it as a region with role="status" and the title as
// its heading; every action is a real link or button, at least 44 pixels on
// a phone; the ordinary Replay page is always one of them, so a bad link is
// never a dead end. `base` is the page's address.
const TITLES = new Map([
  ["bad_link", "This address does not name a stop record"], ["bad_link/incomplete_binding", "This link is not whole"],
  ["bad_link/malformed_binding", "This link is damaged"], ["bad_link/duplicate_key", "This link is damaged"], ["bad_link/key_case", "This link is damaged"],
  ["bad_link/no_record", "This link is not whole"],
  ["day_not_in_replay", "The replay does not hold this day"],
  ["index_unavailable", "The replay could not be loaded"], ["file_unavailable", "The stop records could not be loaded"],
  ["no_records_in_this_copy", "This copy of the replay has no stop records"], ["files_do_not_agree", "The replay's files do not agree"],
  ["no_such_record", "There is no such stop record"], ["no_service", "This day had no service"], ["excluded", "This stop is left out of the counts"],
  ["stop_changed", "This link was made at another stop"], ["record_changed", "This record was built again"], ["unknown_revision", "This link cannot be checked here"],
]);
// Revision 4 (F2): "as it is now" and "Try again" carry `fresh: true`. The view resolves them with
// `{fresh: true}`: past every cache, and never from memory.
// `result` is what resolveRecord gave, or a refusal of parseRecordLink (its `problem` is read as the reason).
export function unavailable(result, base, key = null) {
  const reason = result.reason ?? result.problem, actions = [];
  // The deliberate path to the record as it is now: the reader's own choice, never taken for them.
  // Its address is `rec` alone: every other part of the link is taken out.
  const c = result.current;
  if (c && realDay(c.date) && typeof c.trip === "string" && ID.test(c.trip) && Number.isInteger(c.seq)) actions.push({label: `Show stop ${c.seq} of trip ${c.trip} as it is now`, href: recordAddress(base, {date: c.date, trip: c.trip, seq: c.seq}), fresh: true});
  if (["index_unavailable", "file_unavailable", "files_do_not_agree", "no_records_in_this_copy"].includes(reason)) actions.push({label: "Try again", act: "retry", fresh: true});
  // The ordinary Replay page is always the last action. A refused link names no day for it: the day was not checked.
  const held = key && reason !== "day_not_in_replay" && reason !== "bad_link" && !(reason === "unknown_revision" && result.detail === "link_version");
  actions.push({label: held ? `Open the replay of ${key.date}` : "Open the replay", href: replayAddress(base, held ? key.date : null)});
  const title = TITLES.get(`${reason}/${result.detail}`) ?? TITLES.get(reason) ?? "This stop record cannot be shown";
  return {role: "status", title, message: result.message ?? result.why ?? "", actions};
}
