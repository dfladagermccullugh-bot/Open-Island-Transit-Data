// The record reader's memory of pairs (revision 5's G1 to G4, and Codex's M1
// to M8 of handoff section 16), F1: the real adapter and reader on the HTTP
// model and the fixture states that E's build wrote.
//
//   node --test tests/reader/*.test.mjs
import assert from "node:assert/strict";
import {test} from "node:test";
import {OFFLINE_CEILING_S, freshnessLeft} from "../../site/atlas/record-io.js";
import {parseRecordLink, recordAddress, resolveRecord} from "../../site/atlas/record-reader.js";
import {makeWorld} from "./http-model.mjs";
import {A, B, BASE, LEFT, REPLACED, clock, expired, heldDigest, newRep, oldRep, open, otherDay, otherRep, rep, sha256, shows, tab, take} from "./support.mjs";

// --- R1: RFC 9111 ---

test("R1. freshnessLeft: Date, Age, the time the request took, no-store, no-cache, the ceiling, and anything malformed", () => {
  const t0 = Date.UTC(2026, 11, 18, 21, 0, 0);
  const h = o => new Headers(o);
  const date = s => new Date(t0 - s * 1000).toUTCString();
  const cases = [
    ["max-age=600, Date now", {"cache-control": "max-age=600", date: date(0)}, 0, 600],
    ["no Date, no Age", {"cache-control": "max-age=600"}, 0, 600],
    ["Age 590", {"cache-control": "max-age=600", age: "590", date: date(0)}, 0, 10],
    ["Date 100 s old (apparent age)", {"cache-control": "max-age=600", date: date(100)}, 0, 500],
    ["Date 700 s old", {"cache-control": "max-age=600", date: date(700)}, 0, 0],
    ["Date in the future (a slow reader clock)", {"cache-control": "max-age=600", date: date(-300)}, 0, 600],
    ["a request that took 2 s", {"cache-control": "max-age=600", date: date(0)}, 2, 598],
    ["Age 599 and a request that took 1.4 s", {"cache-control": "max-age=600", age: "599", date: date(0)}, 1.4, 0],
    ["no-store", {"cache-control": "no-store, max-age=600"}, 0, 0],
    ["no-cache", {"cache-control": "no-cache, max-age=600"}, 0, 0],
    ["no-cache with a field name", {"cache-control": 'public, no-cache="set-cookie", max-age=600'}, 0, 0],
    ["NO-STORE in capitals", {"cache-control": "MAX-AGE=600, NO-STORE"}, 0, 0],
    ["two max-age", {"cache-control": "max-age=600, max-age=60"}, 0, 0],
    ["a quoted max-age", {"cache-control": 'max-age="600"'}, 0, 0],
    ["no max-age", {"cache-control": "public"}, 0, 0],
    ["no Cache-Control", {}, 0, 0],
    ["max-age=0", {"cache-control": "max-age=0"}, 0, 0],
    ["Age not a number", {"cache-control": "max-age=600", age: "soon"}, 0, 0],
    ["Age below zero", {"cache-control": "max-age=600", age: "-5"}, 0, 0],
    ["Date that cannot be read", {"cache-control": "max-age=600", date: "yesterday"}, 0, 0],
    ["max-age=6000 (the ceiling)", {"cache-control": "max-age=6000", date: date(0)}, 0, OFFLINE_CEILING_S],
    ["public, max-age=600 as GitHub Pages may send it", {"cache-control": "public, max-age=600", age: "3", date: date(0)}, 0, 597],
  ];
  for (const [name, headers, delay, want] of cases) {
    const got = freshnessLeft(h(headers), t0 - delay * 1000, t0);
    assert.ok(Math.abs(got - want) < 1e-9, `${name}: ${got}, wanted ${want}`);
  }
  assert.equal(freshnessLeft(h({"cache-control": "max-age=600"}), t0, t0 - 1), 0, "an answer before its request (the clock went back)");
  assert.equal(freshnessLeft(null, t0, t0), 0, "no headers");
});

// --- R2 to R7: G1 to G4 ---

test("R2. G2: another day's confirmed index retires a held day that changed or left; offline it is never shown again", async () => {
  for (const [from, to, held, gone] of [[B, REPLACED, oldRep, "changed"], [A, B, expired, "left"]]) {
    const w = makeWorld(); w.deploy(from);
    const t = tab(w);
    assert.ok(shows(await open(t, held)), `${gone}: first read`);
    const d = parseRecordLink(held).record.date;
    w.advance(5); w.deploy(to);
    assert.ok(shows(await open(t, otherDay)), `${gone}: the other day`);
    assert.equal(t.pairs.has(d), false, `${gone}: retired at once by the other day's index`);
    w.advance(5); w.server.down = true;
    const r = await open(t, held);
    assert.equal(shows(r), false, `${gone}: offline, nothing shown`);
    assert.equal(r.reason, "index_unavailable");
  }
});

test("R2b. G2: with two days held, an index that the next day's navigation brings retires the older one that left, not only the newest", async () => {
  const w = makeWorld(); w.deploy(A);
  const t = tab(w);
  assert.ok(shows(await open(t, expired)), "the day that will leave, read first");
  assert.ok(shows(await open(t, oldRep)), "a shared day, read second");
  assert.deepEqual([...t.pairs.keys()], [LEFT, rep.day]);
  w.advance(5); w.deploy(B);
  assert.ok(shows(await open(t, otherDay)));
  assert.equal(t.pairs.has(LEFT), false, "the day that left is retired");
  assert.equal(t.pairs.has(rep.day), true, "the shared day stays, its files the same");
  w.advance(5); w.server.down = true;
  assert.equal(shows(await open(t, expired)), false, "offline, the day that left is never shown");
  assert.ok((await open(t, otherRep)).unconfirmed, "the shared day may stand in, said to be unchecked");
});

test("R3. G2: a newer index that contradicts the held pair retires it, even when its files then fail and the index is lost", async () => {
  const w = makeWorld(); w.deploy(B);
  let filesDown = false, indexLostAfter = Infinity, indexReads = 0;
  const t = tab(w, io => ({...io,
    index: async o => (++indexReads > indexLostAfter ? null : io.index(o)),
    day: async (d, o) => (filesDown ? null : io.day(d, o)), records: async (d, o) => (filesDown ? null : io.records(d, o))}));
  for (const lost of [Infinity, 1]) {
    w.deploy(B); filesDown = false; indexLostAfter = Infinity;
    assert.equal((await open(t, oldRep)).selected.bus, rep.before);
    assert.equal(t.pairs.has(rep.day), true, "held before the rebuild");
    w.advance(1); w.deploy(REPLACED); filesDown = true;
    indexReads = 0; indexLostAfter = lost;
    const r = await open(t, oldRep);
    assert.equal(shows(r), false, `index lost after ${lost} read(s): nothing shown`);
    assert.equal(t.pairs.has(rep.day), false, "retired");
    w.server.down = true;
    const again = await open(t, oldRep);
    assert.equal(shows(again), false, "the next navigation, offline: still nothing");
    w.server.down = false;
  }
});

// --- R4, R7: G1 ---------------------------------------------------------------------------------------

test("R4. G1: an older navigation that comes back after a newer one changes nothing in memory; R7: given up, it reads no more", async () => {
  const w = makeWorld(); w.deploy(B);
  let gate = null;
  const t = tab(w, io => ({...io, index: async o => { if (gate && !o.reload) { const g = gate; gate = null; const answer = await io.index(o); await g.wait; return answer; } return io.index(o); }}));
  assert.equal((await open(t, oldRep)).selected.bus, rep.before);
  // The older navigation's index answer is the old build's, and it is held back until the newer one is done.
  let release; gate = {wait: new Promise(r => { release = r; })};
  const controller = new AbortController();
  const older = open(t, otherRep, {signal: controller.signal});
  await new Promise(r => setTimeout(r, 10));
  w.deploy(REPLACED);
  controller.abort();
  const newer = await open(t, newRep, {fresh: true});
  assert.equal(newer.selected.bus, rep.after);
  const digestAfterNewer = heldDigest(t, rep.day);
  take(w);
  release();
  const r = await older;
  assert.equal(r.reason, "superseded");
  assert.equal(heldDigest(t, rep.day), digestAfterNewer, "memory is the newer navigation's");
  assert.deepEqual(take(w), [], "R7: the older navigation read nothing after it was given up");
  w.server.down = true;
  assert.equal(shows(await open(t, oldRep)), false, "offline, the old record never comes back");
  // Without a signal, the guard alone holds: the same, in the other order of starting.
  w.server.down = false; w.deploy(B);
  const t2 = tab(w, io => ({...io, index: async o => { if (gate && !o.reload) { const g = gate; gate = null; const a = await io.index(o); await g.wait; return a; } return io.index(o); }}));
  await open(t2, oldRep);
  gate = {wait: new Promise(r => { release = r; })};
  const older2 = open(t2, otherRep);
  await new Promise(r => setTimeout(r, 10));
  w.deploy(REPLACED);
  assert.equal((await open(t2, newRep, {fresh: true})).selected.bus, rep.after);
  const d2 = heldDigest(t2, rep.day);
  release();
  assert.equal((await older2).reason, "superseded");
  assert.equal(heldDigest(t2, rep.day), d2);
});

// --- R5, R6: G3, G4 -----------------------------------------------------------------------------------

test("R5. G3: the newest confirmation sets how long every held day may stand in: shorter (an index with no lifetime) or longer", async () => {
  // Shorter: the other day's index comes with no lifetime; the held day then cannot stand in.
  {
    const w = makeWorld(); w.deploy(B);
    let zero = false;
    const t = tab(w, io => ({...io, index: async o => { const g = await io.index(o); return g && zero ? {...g, lifetime_s: 0} : g; }}));
    await open(t, oldRep);
    w.advance(10); zero = true;
    await open(t, otherDay);
    w.advance(1); w.server.down = true;
    assert.equal(shows(await open(t, otherRep)), false, "no stand-in after a confirmation with no lifetime");
  }
  // Longer: a confirmation 300 s later carries the held day to 900 s, and no further; looking does not.
  {
    const w = makeWorld(); w.deploy(B);
    const t = tab(w);
    await open(t, oldRep);
    w.advance(300);
    await open(t, otherDay);
    w.advance(400); w.server.down = true;
    const r = await open(t, otherRep);
    assert.ok(shows(r) && r.unconfirmed, "700 s: stands in, said to be unchecked");
    w.advance(150);
    assert.ok(shows(await open(t, otherRep)), "850 s: looking again did not move the end");
    w.advance(51);
    assert.equal(shows(await open(t, otherRep)), false, "901 s: nothing");
  }
});

test("R6. G4: an index with no lifetime still confirms the files: 20 navigations of one day read its two files once", async () => {
  const w = makeWorld(); w.deploy(B);
  const t = tab(w, io => ({...io, index: async o => { const g = await io.index(o); return g ? {...g, lifetime_s: 0} : g; }}));
  for (let i = 0; i < 20; i++) assert.ok(shows(await open(t, i % 2 ? otherRep : oldRep)));
  const log = take(w);
  // Every read of the two files counts, also one that the HTTP cache answers: memory, not the HTTP cache, is what saves
  // hashing and parsing both files again at each navigation.
  assert.equal(log.filter(x => x.startsWith(`day:${rep.day}`) || x.startsWith(`records:${rep.day}`)).length, 2);
  assert.equal(t.pairs.has(rep.day), true, "the pair stays held");
  assert.equal(log.filter(x => x.startsWith("index")).length, 20);
});

// --- Codex's M1 to M8 (handoff section 16): only the reader's memory survives; a new server and an empty HTTP cache ---

// A browser with no HTTP cache in front of a state's files, logging each read.
function bare(state) {
  const log = [];
  const read = (kind, date) => { log.push(date ? `${kind}:${date}` : kind); return date ? state[kind]?.[date] ?? null : state.index; };
  return {log, io: {
    index: async () => read("index"), day: async d => read("day", d), records: async d => read("records", d), sha256,
  }};
}
const resolveLink = (href, b, opts = {}) => resolveRecord(parseRecordLink(href).record, b.io, clock, opts);
const current = recordAddress(BASE, {date: rep.day, trip: rep.trip, seq: rep.seq});
for (const [id, first, url, next, ask, opts, reason, bus] of [
  ["M1", A, expired, B, expired, {fresh: true}, "day_not_in_replay", null],
  ["M2", B, oldRep, REPLACED, oldRep, {fresh: true}, "record_changed", null],
  ["M3", B, oldRep, REPLACED, current, {fresh: true}, null, rep.after],
  ["M4", B, oldRep, REPLACED, newRep, {}, null, rep.after],
  ["M5", B, oldRep, REPLACED, newRep, {}, null, rep.after],
  ["M6", A, expired, B, expired, {}, "day_not_in_replay", null],
]) {
  test(`${id}. the same tab after the server changed: only memory survives`, async () => {
    const pairs = new Map(), real = Date.now, start = real();
    try {
      const r = await resolveLink(url, bare(first), {pairs, fresh: id === "M4"});
      assert.ok(r.selected);
      Date.now = () => start + (["M4", "M5"].includes(id) ? 1000 : 601000);
      const got = await resolveLink(ask, bare(next), {pairs, ...opts});
      if (reason == null) {
        // The record is shown. In the fixture the rebuilt record's bus made no report in the 5 minutes before its
        // second, so it is shown without a drawn bus: the published rule, not a failure.
        assert.ok(shows(got), JSON.stringify(got.reason));
        assert.ok([null, "bus_not_drawn"].includes(got.reason ?? null));
      } else assert.equal(got.reason, reason);
      assert.equal(got.selected?.bus ?? null, bus);
    } finally { Date.now = real; }
  });
}
test("M7. looking again never renews the index's lifetime", async () => {
  const pairs = new Map(), real = Date.now, start = real();
  try {
    await resolveLink(expired, bare(A), {pairs});
    Date.now = () => start + 599000;
    await resolveLink(expired, bare(A), {pairs});
    Date.now = () => start + 601000;
    assert.equal((await resolveLink(expired, bare(B), {pairs})).reason, "day_not_in_replay");
  } finally { Date.now = real; }
});
test("M8. a failed explicit refresh never brings back a day held in memory", async () => {
  const pairs = new Map();
  await resolveLink(expired, bare(A), {pairs});
  const broken = bare(B); broken.io.index = async () => null;
  const r = await resolveLink(expired, broken, {pairs, fresh: true});
  assert.ok(!r.selected);
  assert.equal((await resolveLink(expired, bare(B), {pairs})).reason, "day_not_in_replay");
});
