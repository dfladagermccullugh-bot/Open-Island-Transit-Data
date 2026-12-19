// What a record link says, and what is wrong with it (revision 3's B1 to E3,
// F1): parseRecordLink, checkBinding, recordAddress, stopsLink, replayAddress
// and unavailable from site/atlas/record-reader.js. A refused link reads
// nothing from the network.
//
//   node --test tests/reader/*.test.mjs
import assert from "node:assert/strict";
import {test} from "node:test";
import {
  FP_VERSION, checkBinding, parseRecordLink, recordAddress, replayAddress, resolveRecord, rowMark, stopsLink, unavailable,
} from "../../site/atlas/record-reader.js";
import {B, BASE, clock, filesIO, isRep, rep} from "./support.mjs";

const row = B.rows(rep.stop).find(isRep);
const GOOD = {stop: rep.stop, fp: `${FP_VERSION}.${row[8]}`, rv: rowMark(row)};
const CURRENT = {date: rep.day, trip: rep.trip, seq: rep.seq};
const KEYS = ["stop", "fp", "rv"];
const address = (parts, order = KEYS, tail = "") => {
  const q = [`rec=${rep.day}~${rep.trip}~${rep.seq}`, ...order.filter(k => k in parts).map(k => `${k}=${encodeURIComponent(parts[k])}`)];
  return `${BASE}?${q.join("&")}${tail}`;
};
// Every order of rec and the three binding keys.
const ORDERS = (function perms(a) { return a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p])); })(KEYS);
const counting = () => { const log = []; const io = filesIO(B); return {log, io: {...io, index: async o => { log.push("index"); return io.index(o); }}}; };

test("B1. `rec` alone asks for the current copy; `stop` and `fp` together are the whole link; any other combination is refused before anything is read", async () => {
  const TABLE = [
    [0, 0, 0, "unbound"], [1, 1, 0, "bound"], [1, 1, 1, "bound"],
    [1, 0, 0, "incomplete", ["fp"]], [0, 1, 0, "incomplete", ["stop"]], [0, 0, 1, "incomplete", ["stop", "fp"]],
    [1, 0, 1, "incomplete", ["fp"]], [0, 1, 1, "incomplete", ["stop"]],
  ];
  for (const [s, f, r, outcome, missing] of TABLE) {
    const parts = {...(s ? {stop: GOOD.stop} : {}), ...(f ? {fp: GOOD.fp} : {}), ...(r ? {rv: GOOD.rv} : {})}, label = JSON.stringify(parts);
    for (const order of ORDERS) {
      const got = parseRecordLink(address(parts, order, `&view=flat&t=23281#${rep.day}`));
      if (outcome === "incomplete") assert.deepEqual([got.record, got.problem, got.detail, got.missing, got.current], [null, "bad_link", "incomplete_binding", missing, CURRENT], label);
      else assert.deepEqual([got.record, got.clock, got.kind], [{...CURRENT, ...parts, rv: parts.rv ?? null}, 23281, "flat"], label);
    }
    const b = counting(), got = await resolveRecord({...CURRENT, ...parts}, b.io, clock);
    if (outcome === "incomplete") assert.deepEqual([got.reason, got.detail, "selected" in got, got.tries, b.log], ["bad_link", "incomplete_binding", false, 0, []], label);
    else assert.deepEqual([got.bound, got.selected.stop_id, got.selected.bus, b.log.length], [outcome === "bound", rep.stop, rep.before, 1], label);
  }
});

test("B2. a malformed or empty part is refused first, then a mark of an unknown version, then a missing part; a part that is not text is malformed", async () => {
  const VALUES = {
    stop: ["", " ", "S 2", "S2/..", "x".repeat(65), "Ст2"],
    fp: ["", "s1", "s1.", `s1.${row[8].toUpperCase()}`, `s1.${row[8]}0`, `s1.${row[8].slice(1)}`, `${row[8]}`, "s1.zzzzzzzz"],
    rv: ["", "abc", "ABCDEF12", "abcdef123", "ghijklmn"],
  };
  for (const [part, bad] of Object.entries(VALUES)) {
    for (const v of bad) {
      const parts = {...GOOD, [part]: v}, got = parseRecordLink(address(parts));
      assert.deepEqual([got.record, got.problem, got.detail, got.current], [null, "bad_link", "malformed_binding", CURRENT], `${part}=${JSON.stringify(v)}`);
      assert.equal(checkBinding(parts).part, part, `${part}=${JSON.stringify(v)}`);
    }
  }
  // A mark of another version, newer or older, is said, and not guessed, before the address names anything else wrong.
  for (const fp of ["s2.0123abcd", "v9.abc", "r2.00000000000000000000"]) {
    const got = parseRecordLink(address({fp}));
    assert.deepEqual([got.problem, got.detail, got.record], ["unknown_revision", "link_version", null], fp);
    assert.equal(checkBinding({fp}).version, fp.split(".")[0], fp);
  }
  for (const parts of [{stop: 2, fp: GOOD.fp}, {stop: GOOD.stop, fp: 0x8b784195}, {stop: GOOD.stop, fp: GOOD.fp, rv: 0}, {stop: [GOOD.stop], fp: GOOD.fp}, {stop: GOOD.stop, fp: {}}, {rv: false}]) {
    const b = counting(), got = await resolveRecord({...CURRENT, ...parts}, b.io, clock);
    assert.deepEqual([got.reason, got.detail, b.log], ["bad_link", "malformed_binding", []], JSON.stringify(parts));
  }
  assert.deepEqual(checkBinding({stop: null, fp: undefined, rv: null}), {bound: false});
  assert.deepEqual(checkBinding({}), {bound: false});
});

test("C1 to C3. a key twice is refused, also with equal values; a key in other letters is refused; a Stops link without `rec` is refused; any order gives the same record", () => {
  for (const k of ["rec", ...KEYS]) {
    for (const second of ["same", "other"]) {
      const href = address(GOOD) + `&${k}=${second === "same" ? (k === "rec" ? `${rep.day}~${rep.trip}~${rep.seq}` : encodeURIComponent(GOOD[k])) : "x"}`;
      const got = parseRecordLink(href);
      assert.deepEqual([got.record, got.problem, got.detail], [null, "bad_link", "duplicate_key"], `${k} ${second}`);
    }
  }
  for (const odd of ["Stop", "FP", "Rv", "REC"]) {
    const got = parseRecordLink(address(GOOD) + `&${odd}=1`);
    assert.deepEqual([got.problem, got.detail], ["bad_link", "key_case"], odd);
  }
  const noRec = parseRecordLink(`${BASE}?stop=${GOOD.stop}&fp=${GOOD.fp}`);
  assert.deepEqual([noRec.record, noRec.problem, noRec.detail], [null, "bad_link", "no_record"]);
  const views = ["view=3d", "t=100", "cam=overview"];
  const want = JSON.stringify(parseRecordLink(address(GOOD)).record);
  for (const order of ORDERS) {
    const q = [`rec=${rep.day}~${rep.trip}~${rep.seq}`, ...order.map(k => `${k}=${encodeURIComponent(GOOD[k])}`), ...views];
    for (const shuffled of [q, [...q].reverse()]) assert.equal(JSON.stringify(parseRecordLink(`${BASE}?${shuffled.join("&")}`).record), want);
  }
});

test("E1, E3. a bad record is refused and never becomes the newest day; ordinary Replay addresses name no record; no address throws", () => {
  for (const rec of ["", `${rep.day}~${rep.trip}`, `2026-02-30~${rep.trip}~3`, `20261125~${rep.trip}~3`, `${rep.day}~~3`, `${rep.day}~${rep.trip}~x`, `${rep.day}~${rep.trip}~12345`, `${rep.day}~a b~3`, `${rep.day}~${rep.trip}~3~4`]) {
    const got = parseRecordLink(`${BASE}?rec=${encodeURIComponent(rec)}`);
    assert.deepEqual([got.record, got.problem, got.detail], [null, "bad_link", "bad_record"], rec);
  }
  for (const href of [BASE, `${BASE}#${rep.day}`, `${BASE}?story=2026-12-14-1155179&t=33769&cam=overview`, `${BASE}?view=3d#2026-11-25`, `${BASE}?bus=Bus%20B2`]) {
    assert.deepEqual(parseRecordLink(href), {record: null}, href);
  }
  for (const href of [`${BASE}?rec=${rep.day}~constructor~1#%`, `${BASE}#%E0%A4%A`, "not an address", `${BASE}?rec=${rep.day}~__proto__~1`, `${BASE}?rec=%`]) {
    assert.doesNotThrow(() => parseRecordLink(href), href);
  }
});

test("precedence: the record beats story and bus, its date beats the day after #, and t stays as the clock", () => {
  const got = parseRecordLink(address(GOOD, KEYS, `&story=2026-12-14-1155179&bus=Bus%20B1&t=40000#2026-11-24`));
  assert.deepEqual([got.record.date, got.dropped, got.dayConflict, got.clock], [rep.day, ["story", "bus"], "2026-11-24", 40000]);
  assert.equal(parseRecordLink(address(GOOD, KEYS, `#${rep.day}`)).dayConflict, null);
  assert.equal(parseRecordLink(address(GOOD, KEYS, "&t=-5")).clock, null);
});

test("the addresses: the Stops page's link is whole; a renderer switch changes the view and nothing else; the ordinary Replay page drops every record part", () => {
  const href = stopsLink(BASE, rep.stop, row);
  assert.deepEqual(parseRecordLink(href).record, {...CURRENT, ...GOOD});
  assert.match(href, new RegExp(`rec=${rep.day}~${rep.trip}~${rep.seq}`));
  assert.ok(href.endsWith(`#${rep.day}`));
  const flat = recordAddress(href, {...CURRENT, ...GOOD}, {kind: "flat", clock: 23281}), three = recordAddress(href, {...CURRENT, ...GOOD}, {kind: "3d", clock: 23281});
  assert.equal(flat.replace("view=flat", "view=3d"), three);
  assert.throws(() => recordAddress(BASE, {...CURRENT, stop: rep.stop}), TypeError, "a half binding is an error of the caller");
  const plain = replayAddress(`${href}&story=x&Stop=1`, rep.day);
  assert.equal(plain, `${BASE}#${rep.day}`);
  assert.equal(replayAddress(href, "2026-02-30"), BASE);
  assert.deepEqual(parseRecordLink(recordAddress(BASE, CURRENT)).record, {...CURRENT, rv: null});
});

test("every way a link cannot be shown gives one card: a title, what happened, the deliberate press when a record is named, and the ordinary Replay page last", () => {
  const cases = [
    parseRecordLink(`${BASE}?rec=bad`),
    parseRecordLink(address({stop: GOOD.stop})),
    parseRecordLink(address({...GOOD, fp: "s1."})),
    parseRecordLink(address(GOOD) + "&fp=x"),
    parseRecordLink(address(GOOD) + "&Stop=1"),
    parseRecordLink(`${BASE}?stop=${GOOD.stop}`),
    parseRecordLink(address({...GOOD, fp: "s2.0123abcd"})),
  ];
  for (const r of cases) {
    const card = unavailable(r, BASE, r.current);
    assert.equal(card.role, "status");
    assert.ok(card.title.length > 0 && card.message.length > 0, JSON.stringify(r));
    const last = card.actions.at(-1);
    assert.equal(last.label, "Open the replay", "a refused link names no day for it: the day was not checked");
    assert.equal(last.href, BASE);
    if (r.current) assert.deepEqual(card.actions[0], {label: `Show stop ${rep.seq} of trip ${rep.trip} as it is now`, href: recordAddress(BASE, CURRENT), fresh: true});
  }
  const failures = ["index_unavailable", "file_unavailable", "files_do_not_agree", "no_records_in_this_copy", "day_not_in_replay", "no_such_record", "excluded", "stop_changed", "record_changed", "no_service"];
  for (const reason of failures) {
    const card = unavailable({reason, message: "x"}, BASE, CURRENT);
    assert.notEqual(card.title, "This stop record cannot be shown", reason);
    assert.equal(card.actions.some(a => a.label === "Try again"), ["index_unavailable", "file_unavailable", "files_do_not_agree", "no_records_in_this_copy"].includes(reason), reason);
    assert.equal(card.actions.at(-1).label, reason === "day_not_in_replay" ? "Open the replay" : `Open the replay of ${rep.day}`, reason);
  }
});
