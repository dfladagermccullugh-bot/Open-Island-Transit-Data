// The Pacific clock of the Replay page's labels (Service Atlas P2, F2;
// handoff section 20, "F2 clock scope"), and the record view's navigation
// owner (record-nav.js), in Node.
//
// The labels use a faster form of F1's rule (pacific.js, `shiftOf`): the one
// change of offset of a date is found once, and a label is arithmetic. These
// tests hold it to F1's own `localHMS`, which asks Intl at every second.
//
//   node --test tests/reader/*.test.mjs
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {test} from "node:test";
import {clockExact, clockFace, clockShort, elapsedAt, isPM, localHMS, wallSeconds, wallTicks, zoneMark} from "../../site/pacific.js";
import {SHOWN, recordNav} from "../../site/atlas/record-nav.js";
import {recordAddress} from "../../site/atlas/record-reader.js";
import {B, clock, filesIO} from "./support.mjs";

const DAYS = ["2026-11-01", "2027-03-14", "2026-12-10", "2027-11-07", "2028-03-12"];

test("F2 labels: every minute of the days the clocks change, and the next midnight, read as F1's clock reads them", () => {
  for (const d of DAYS) {
    for (let s = 0; s <= 93600; s += 60) {
      const [h, m, x] = localHMS(d, s).split(":").map(Number);
      assert.equal(wallSeconds(d, s), h * 3600 + m * 60 + x, `${d} ${s}`);
      assert.equal(clockFace(d, s, true), `${(h + 11) % 12 + 1}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`);
      assert.equal(isPM(d, s), h >= 12);
    }
  }
});

test("F2 labels: 8 AM Pacific is 32,400 seconds on November 1, 25,200 on March 14 and 28,800 on any other day; a wall time that does not happen is null", () => {
  assert.deepEqual([elapsedAt("2026-11-01", 28800), elapsedAt("2027-03-14", 28800), elapsedAt("2026-12-10", 28800)], [32400, 25200, 28800]);
  // 1:30 AM happens twice on November 1: the first is meant.
  assert.equal(elapsedAt("2026-11-01", 5400), 5400);
  // 2:30 AM does not happen on March 14.
  assert.equal(elapsedAt("2027-03-14", 9000), null);
  // No day known: the seconds as they are (the page draws no time then).
  assert.equal(elapsedAt(null, 28800), 28800);
});

test("F2 labels: the two 1:30 AMs of November 1 are told apart in precise labels; noon, midnight and the next midnight", () => {
  assert.deepEqual([clockExact("2026-11-01", 5400), clockExact("2026-11-01", 9000)], ["1:30 AM PDT", "1:30 AM PST"]);
  assert.deepEqual([zoneMark("2026-11-01", 3599), zoneMark("2026-11-01", 3600), zoneMark("2026-11-01", 10799), zoneMark("2026-11-01", 10800)], ["", " PDT", " PST", ""]);
  // A short label has no seconds and no zone; a precise one says the second when it is not :00.
  assert.deepEqual([clockShort("2026-11-01", 5400), clockExact("2026-11-01", 5430)], ["1:30 AM", "1:30:30 AM PDT"]);
  assert.deepEqual([clockExact("2026-12-10", 0), clockExact("2026-12-10", 43200), clockExact("2026-12-10", 86400), clockExact("2026-12-10", 86399)], ["12:00 AM", "12:00 PM", "12:00 AM", "11:59:59 PM"]);
  assert.deepEqual([clockExact("2027-03-14", 7199), clockExact("2027-03-14", 7200)], ["1:59:59 AM", "3:00 AM"]);
  // Only the day the clocks go back has a repeated hour.
  for (const d of ["2027-03-14", "2026-12-10"]) for (let s = 0; s < 90000; s += 300) assert.equal(zoneMark(d, s), "", `${d} ${s}`);
});

test("F2 labels: chart ticks stand where the wall clock reads a whole step", () => {
  assert.deepEqual(wallTicks("2026-12-10", 0, 30000, 7200), [0, 7200, 14400, 21600, 28800]);
  // November 1: 2 AM is 10,800 seconds after midnight.
  assert.deepEqual(wallTicks("2026-11-01", 0, 30000, 7200), [0, 10800, 18000, 25200]);
  // March 14: there is no 2 AM; 4 AM is 10,800 seconds after midnight.
  assert.deepEqual(wallTicks("2027-03-14", 0, 30000, 7200), [0, 10800, 18000, 25200]);
  assert.deepEqual(wallTicks("2027-03-14", 0, 30000, 7200).map(s => clockFace("2027-03-14", s)), ["12:00", "4:00", "6:00", "8:00"]);
  assert.deepEqual(wallTicks("2026-11-01", 3000, 4300, 600), [3000, 3600, 4200]);
});

test("F2 labels: the viewer's own time zone changes nothing", () => {
  // import() takes a URL: a file URL works on every system, where a path
  // ("C:\\...") is refused on Windows (handoff section 21, finding 6).
  const file = new URL("../../site/pacific.js", import.meta.url).href;
  const code = `import(${JSON.stringify(file)}).then(p => console.log(JSON.stringify([p.clockExact("2026-11-01", 5400), p.clockExact("2026-11-01", 9000), p.elapsedAt("2027-03-14", 28800), p.clockExact("2026-12-10", 86400)])))`;
  for (const tz of ["UTC", "Asia/Tokyo", "Australia/Lord_Howe", "Pacific/Kiritimati", "America/Los_Angeles"]) {
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", code], {env: {...process.env, TZ: tz}}).toString().trim();
    assert.equal(out, JSON.stringify(["1:30 AM PDT", "1:30 AM PST", 25200, "12:00 AM"]), tz);
  }
});

// The navigation owner (section 18's five cases, N1 to N5, and section 20's no_service) on the fixture, in Node.
const BASE = "https://islandtransitdata.org/replay.html";
const link = (k, view = {}) => recordAddress(BASE, k, view);
const T1 = {date: "2026-11-25", trip: "T1", seq: 3}, T3 = {date: "2026-11-25", trip: "T3", seq: 1};
function counted(state, {wait = 0, offline = false} = {}) {
  const io = filesIO(state), log = [];
  return {log, io: {...io,
    index: async o => { log.push("index"); if (wait) await new Promise(r => setTimeout(r, wait)); if (o?.signal?.aborted || offline) return null; return io.index(o); },
    day: async (d, o) => { log.push(`day:${d}`); return offline ? null : io.day(d, o); },
    records: async (d, o) => { log.push(`records:${d}`); return offline ? null : io.records(d, o); }}};
}

test("F2 navigation: no_service shows a record; the latest time and way to draw of one pending record win, with one read (N1, N3, N5)", async () => {
  assert.ok(SHOWN.has("no_service"));
  const c = counted(B, {wait: 30}), nav = recordNav({io: c.io, clock, base: BASE, noService: new Set(["2026-11-26"])});
  const [a, b] = await Promise.all([nav.open(link(T1, {clock: 25100})), nav.open(link(T1, {clock: 25200, kind: "3d"}))]);
  assert.deepEqual([a.state, b.state, nav.state().view, c.log.filter(x => x === "index").length], ["shown", "shown", {t: 25200, kind: "3d"}, 1]);
  // N5 and N3: the settled record named again: no read, and its time and way to draw follow.
  c.log.length = 0;
  assert.equal((await nav.open(link(T1, {clock: 25300, kind: "flat"}))).state, "same");
  assert.deepEqual([nav.state().view, c.log], [{t: 25300, kind: "flat"}, []]);
  // A day without service, on the page's list: the record is shown, with its own reason kept.
  const ns = await nav.open(link({date: "2026-11-26", trip: "T1", seq: 3}));
  assert.deepEqual([ns.state, nav.state().shown.result.reason, nav.state().shown.result.selected.result], ["shown", "no_service", "no_reports"]);
});

test("F2 correction (section 21, finding 2): the record on screen named again with no second opens at its own second, and with no view on the plain way to draw", async () => {
  const c = counted(B), nav = recordNav({io: c.io, clock, base: BASE});
  await nav.open(link(T1, {clock: 25551, kind: "3d"}));
  const own = nav.state().shown.result.selected.timed_s;
  assert.ok(Number.isInteger(own) && own !== 25551);
  c.log.length = 0;
  // The same link without `t` and without `view`: the record's own second, the plain way to draw, and nothing read.
  assert.equal((await nav.open(link(T1))).state, "same");
  assert.deepEqual([nav.state().view, c.log], [{t: own, kind: null}, []]);
  // A fresh owner opening the same plain link gives the same second: an address means the same in a tab and in a new one.
  const fresh = recordNav({io: counted(B).io, clock, base: BASE});
  await fresh.open(link(T1));
  assert.deepEqual(fresh.state().view, {t: own, kind: null});
  // An explicit second still wins, on the record on screen.
  await nav.open(link(T1, {clock: 25600}));
  assert.equal(nav.state().view.t, 25600);
  // An untimed record with no second opens at its scheduled second.
  await nav.open(link({date: "2026-11-26", trip: "T1", seq: 3}, {clock: 22000}));
  const untimed = nav.state().shown.result.selected;
  assert.equal(untimed.timed_s, null);
  await nav.open(link({date: "2026-11-26", trip: "T1", seq: 3}));
  assert.equal(nav.state().view.t, untimed.scheduled_s);
});

test("F2 navigation: a failure of a record asked twice keeps the newest address (N4); leaving gives a pending read up (N2)", async () => {
  const off = counted(B, {wait: 20, offline: true}), nav = recordNav({io: off.io, clock, base: BASE});
  const [x, y] = await Promise.all([nav.open(link(T3, {clock: 22300})), nav.open(link(T3, {clock: 22330}))]);
  assert.deepEqual([x.state, y.state, nav.state().card.reason, new URL(nav.state().card.requested).searchParams.get("t")], ["card", "card", "index_unavailable", "22330"]);
  // N2: a read on its way, then the ordinary Replay page: given up, nothing shown, nothing pending.
  const slow = counted(B, {wait: 40}), nav2 = recordNav({io: slow.io, clock, base: BASE});
  const pending = nav2.open(link(T3));
  const plain = await nav2.open(`${BASE}#2026-11-25`);
  assert.deepEqual([plain.state, (await pending).state, nav2.state().shown, nav2.state().pending, nav2.busy()], ["not_a_record", "superseded", null, null, false]);
  // And `leave` alone does the same.
  const nav3 = recordNav({io: counted(B, {wait: 40}).io, clock, base: BASE});
  const p3 = nav3.open(link(T3));
  nav3.leave();
  assert.deepEqual([(await p3).state, nav3.state().shown], ["superseded", null]);
});
