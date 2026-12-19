// The record reader in a browser's HTTP cache (revision 5's H1 to H9, F1):
// the real adapter (site/atlas/record-io.js) and reader on the HTTP model,
// with the four fixture states that E's build wrote.
//
//   node --test tests/reader/*.test.mjs
import assert from "node:assert/strict";
import {test} from "node:test";
import {gzipSync} from "node:zlib";
import {MAX_TRIES, parseRecordLink, unavailable} from "../../site/atlas/record-reader.js";
import {makeWorld} from "./http-model.mjs";
import {
  A, B, BASE, ENTERED, LEFT, REPLACED, SIBLING, currentRep, expired, isRep, linkOf, links, newRep, oldRep,
  open, otherDay, rep, shows, sib, tab, take,
} from "./support.mjs";

const reloadPage = t => ({...t, pairs: new Map()});
const seen = r => ({reason: r.reason ?? null, bus: r.selected?.bus ?? null, date: r.selected?.date ?? null, stop: r.selected?.stop_id ?? null, mark: r.selected?.mark ?? null, unconfirmed: r.unconfirmed ?? false});
const leftLinks = links(A).filter(l => l.row[0] === LEFT);
const expired2 = leftLinks.find(l => l.href !== expired).href;
// The record a link names, as a state publishes it: its stop, mark and bus.
function truth(state, href) {
  const p = parseRecordLink(href).record, recs = state.recordsOf(p.date);
  const c = n => recs.columns.indexOf(n), row = recs.by_trip[p.trip].find(x => x[c("stop_sequence")] === p.seq);
  return {stop: row[c("stop_id")], mark: row[c("mark")], bus: row[c("bus")] >= 0 ? recs.buses[row[c("bus")]] : null};
}
const repRow = B.rows(rep.stop).find(isRep);

test("H1. an aged index in the HTTP cache: after a reload of the page, a link to the day that left is refused at once", async () => {
  for (const wait of [100, 590, 601]) {
    const w = makeWorld(); w.deploy(A);
    const first = tab(w);
    assert.ok(shows(await open(first, expired)));
    w.advance(wait); w.deploy(B); take(w);
    const got = await open(reloadPage(first), expired);
    assert.deepEqual(seen(got), {reason: "day_not_in_replay", bus: null, date: null, stop: null, mark: null, unconfirmed: false}, `${wait} s`);
    assert.equal(got.requested, LEFT);
    assert.deepEqual(take(w), ["index 200"], "one conditional request; no file of any day");
  }
});

test("H1b. an index that came from the CDN already aged (Age 590): its lifetime is the 10 seconds left, and a new link is checked whatever its age", async () => {
  const w = makeWorld(); w.deploy(A, {cdnAge: 590});
  const t = tab(w);
  assert.ok(shows(await open(t, expired)));
  assert.equal(t.pairs.get(LEFT).validUntil - w.now(), 10_000);
  w.advance(5); w.deploy(B); take(w);
  assert.equal((await open(t, expired2)).reason, "day_not_in_replay");
  assert.deepEqual(take(w), ["index 200"]);
});

test("H2. \"as it is now\" and Try again read past memory and every cache", async () => {
  const w = makeWorld(); w.deploy(B);
  const t = tab(w);
  assert.equal((await open(t, oldRep)).selected.bus, rep.before);
  take(w);
  const same = await open(t, currentRep, {fresh: true});
  assert.deepEqual([same.selected.bus, same.selected.mark], [rep.before, repRow[8]]);
  assert.deepEqual(take(w), ["index 200", `day:${rep.day} 200`, `records:${rep.day} 200`]);
  w.advance(20); w.deploy(REPLACED);
  assert.equal((await open(t, currentRep, {fresh: true})).selected.bus, rep.after);
  const changed = await open(t, oldRep);
  assert.equal(changed.reason, "record_changed");
  assert.deepEqual(unavailable(changed, BASE, {date: rep.day}).actions.filter(a => a.fresh).map(a => a.label), [`Show stop ${rep.seq} of trip ${rep.trip} as it is now`]);
  w.server.down = true;
  const down = await open(t, currentRep, {fresh: true});
  assert.deepEqual(unavailable(down, BASE, {date: rep.day}).actions.map(a => [a.label, a.fresh ?? false]), [["Try again", true], [`Open the replay of ${rep.day}`, false]]);
});

test("H3. a failed explicit refresh says that it failed, and never shows the answer held in memory, even within its lifetime", async () => {
  const w = makeWorld(); w.deploy(A);
  const t = tab(w);
  assert.ok(shows(await open(t, expired)));
  w.advance(10); w.server.down = true; take(w);
  const r = await open(t, expired, {fresh: true});
  assert.deepEqual([r.ok, r.reason, "selected" in r, r.tries], [false, "index_unavailable", false, MAX_TRIES]);
  assert.deepEqual(take(w), ["index fail", "index fail", "index fail"]);
  const w2 = makeWorld(); w2.deploy(B);
  const t2 = tab(w2);
  await open(t2, oldRep);
  w2.advance(10); w2.server.down = true;
  const r2 = await open(t2, currentRep, {fresh: true});
  assert.deepEqual([r2.reason, "selected" in r2], ["index_unavailable", false]);
  w.server.down = false; w.deploy(B); w.advance(600);
  assert.equal((await open(t, expired)).reason, "day_not_in_replay");
});

test("H4. an ordinary read that fails may show the copy in memory only within the lifetime the server last gave it; looking again never extends it", async () => {
  const w = makeWorld(); w.deploy(B);
  const t = tab(w);
  await open(t, oldRep);
  const confirmedAt = w.now();
  const sibling = links(B).find(l => l.row[0] === rep.day && !isRep(l.row));
  w.server.down = true;
  for (const s of [100, 300, 599]) {
    w.advance(s - (w.now() - confirmedAt) / 1000);
    const r = await open(t, sibling.href);
    assert.ok(shows(r), `${s} s`);
    assert.deepEqual([r.unconfirmed, r.valid_until], [true, confirmedAt + 600_000], `${s} s`);
    assert.equal(r.selected.mark, sibling.row[8]);
  }
  w.advance(2);
  const late = await open(t, sibling.href);
  assert.deepEqual([late.reason, "selected" in late], ["index_unavailable", false]);
  // A link that does not agree with memory is never shown from memory.
  const w2 = makeWorld(); w2.deploy(B);
  const t2 = tab(w2);
  await open(t2, oldRep);
  w2.advance(30); w2.server.down = true;
  const r2 = await open(t2, newRep);
  assert.deepEqual([r2.ok, "selected" in r2], [false, false]);
  assert.notEqual(r2.reason, "record_changed", "an unchecked copy never calls the link's record changed");
});

test("H4b. an aged response never starts a new window: with Age 590 the copy may stand in for 10 seconds, not 600", async () => {
  const w = makeWorld(); w.deploy(B, {cdnAge: 590});
  const t = tab(w);
  await open(t, oldRep);
  w.server.down = true;
  w.advance(9);
  assert.equal((await open(t, oldRep)).unconfirmed, true);
  w.advance(2);
  assert.equal((await open(t, oldRep)).reason, "index_unavailable");
  w.server.down = false; w.deploy(B, {cdnAge: 0});
  assert.equal((await open(t, oldRep)).unconfirmed ?? false, false);
  assert.equal(t.pairs.get(rep.day).validUntil, w.now() + 600_000);
});

test("H4c. a server half way through a deploy (the new index, the old files): the files do not agree, and nothing is shown", async () => {
  const w = makeWorld(); w.deploy(B);
  const t = tab(w);
  assert.equal((await open(t, oldRep)).selected.bus, rep.before);
  w.advance(5);
  w.deploy({indexBytes: REPLACED.indexBytes, day: B.day, records: B.records});
  for (const href of [currentRep, oldRep, newRep]) {
    const r = await open(t, href);
    assert.deepEqual([r.ok, r.reason, "selected" in r], [false, "files_do_not_agree", false], href);
  }
});

test("H5. after a rebuild: the old link is refused as changed; the new link and \"as it is now\" show the new bus; same tab and after a reload, at 1 s and 601 s", async () => {
  for (const wait of [1, 601]) for (const reload of [false, true]) {
    const w = makeWorld(); w.deploy(B);
    let t = tab(w);
    assert.equal((await open(t, oldRep)).selected.bus, rep.before);
    w.advance(wait); w.deploy(REPLACED);
    if (reload) t = reloadPage(t);
    const what = `${wait} s, ${reload ? "after a reload" : "same tab"}`;
    const oldLink = await open(t, oldRep);
    assert.deepEqual([oldLink.reason, oldLink.bus], ["record_changed", null], what);
    assert.equal(unavailable(oldLink, BASE, {date: rep.day}).actions[0].fresh, true);
    for (const href of [newRep, currentRep]) assert.equal((await open(t, href)).selected.bus, rep.after, `${what}: ${href}`);
    assert.equal((await open(t, currentRep, {fresh: true})).selected.bus, rep.after);
    const w2 = makeWorld(); w2.deploy(A);
    let t2 = tab(w2);
    await open(t2, expired, wait === 1 ? {fresh: true} : {});
    w2.advance(wait); w2.deploy(B);
    if (reload) t2 = reloadPage(t2);
    assert.equal((await open(t2, expired)).reason, "day_not_in_replay", what);
  }
});

test("H6. a tab kept open across the nightly change: what is on screen stays; the day that left is refused, a shared day reuses its files, the new day is read", async () => {
  const w = makeWorld(); w.deploy(A);
  const t = tab(w);
  const onScreen = await open(t, expired);
  const before = JSON.stringify(seen(onScreen)), selectedBefore = JSON.stringify(onScreen.selected);
  const shared = links(A).find(l => l.row[0] === rep.day);
  await open(t, shared.href);
  take(w);
  w.advance(12 * 3600 + 40 * 60); w.deploy(B);
  assert.deepEqual(take(w), []);
  assert.equal(JSON.stringify(seen(onScreen)), before);
  assert.equal(JSON.stringify(onScreen.selected), selectedBefore);
  for (const href of [expired2, expired]) {
    const r = await open(t, href);
    assert.deepEqual([r.reason, r.requested, "selected" in r], ["day_not_in_replay", LEFT, false]);
  }
  assert.equal(t.pairs.has(LEFT), false);
  assert.deepEqual(take(w), ["index 200", "index 304"]);
  const again = await open(t, shared.href);
  assert.ok(shows(again));
  assert.deepEqual([again.selected.date, again.selected.stop_id, again.selected.mark, again.selected.bus], [rep.day, shared.stop, shared.row[8], truth(B, shared.href).bus]);
  assert.deepEqual(take(w), ["index 304"]);
  assert.ok(shows(await open(t, otherDay)));
  assert.deepEqual(take(w), ["index 304", `day:${ENTERED} 200`, `records:${ENTERED} 200`]);
});

test("H7. what it costs: one conditional request a navigation, answered 304 while the index is the same; the day's files once", async () => {
  const w = makeWorld(); w.deploy(B);
  const t = tab(w), day = links(B).filter(l => l.row[0] === rep.day), n = 60;
  for (let i = 0; i < n; i++) { w.advance(1); assert.ok(shows(await open(t, day[i % day.length].href)), String(i)); }
  const log = take(w);
  assert.deepEqual(log.filter(x => !x.startsWith("index")), [`day:${rep.day} 200`, `records:${rep.day} 200`]);
  assert.deepEqual([log.filter(x => x === "index 200").length, log.filter(x => x === "index 304").length], [1, n - 1]);
  assert.ok(gzipSync(B.indexBytes).length < B.indexBytes.length);
});

test("H8. the whole rollover in one kept tab: every shared-day link keeps its record, stop and bus; every link of the day that left is refused", async () => {
  const w = makeWorld(); w.deploy(A);
  const t = tab(w), all = links(A), before = new Map();
  for (const l of all) before.set(l.href, seen(await open(t, l.href)));
  w.advance(12 * 3600); w.deploy(B); take(w);
  let kept = 0, refused = 0;
  for (const l of all) {
    const got = await open(t, l.href), want = truth(A, l.href);
    if (l.row[0] === LEFT) {
      assert.deepEqual([got.reason, got.requested, "selected" in got], ["day_not_in_replay", LEFT, false], l.href);
      refused++;
      continue;
    }
    assert.deepEqual(seen(got), before.get(l.href), l.href);
    assert.deepEqual([got.selected.date, got.selected.stop_id, got.selected.mark, got.selected.bus], [l.row[0], l.stop, l.row[8], want.bus], l.href);
    if (got.bus) assert.equal(got.bus.id, got.selected.bus);
    kept++;
  }
  const log = take(w);
  assert.deepEqual([kept, refused], [all.length - leftLinks.length, leftLinks.length]);
  assert.deepEqual([kept, refused], [12, 12]);
  assert.equal(log.filter(x => !x.startsWith("index")).length, 0, "no file of the shared day was read again");
  assert.equal(log.filter(x => x === "index 200").length, 1);
});

test("H9. an edited sibling at the same stop, with the old pair fresh in the HTTP cache: only the edited record's old link is refused", async () => {
  const w = makeWorld(); w.deploy(B);
  let t = tab(w);
  const rows = B.rows(sib.stop).filter(r => r[0] === sib.day);
  const same = row => r => r[0] === row[0] && r[2] === row[2] && r[7] === row[7];
  await open(t, linkOf(B, sib.stop, same(rows[0])));
  w.advance(60); w.deploy(SIBLING); t = reloadPage(t);
  let kept = 0, refused = 0;
  for (const row of rows) {
    const href = linkOf(B, sib.stop, same(row)), got = await open(t, href);
    if (row[2] === sib.trip && row[7] === sib.seq) { assert.deepEqual([got.reason, got.bus], ["record_changed", null]); refused++; continue; }
    assert.ok(shows(got), href);
    assert.equal(got.selected.mark, row[8]);
    kept++;
  }
  assert.deepEqual([kept, refused], [rows.length - 1, 1]);
});
