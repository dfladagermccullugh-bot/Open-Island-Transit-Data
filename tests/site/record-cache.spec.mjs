// The stop-record reader in a real browser's HTTP cache (Service Atlas P2,
// F1). Codex's fourteen cases of handoff section 17 (check.cjs), on the
// fixture states that E's build wrote (tests/site/fixture-records/), and the
// reader's Pacific clock in three viewer time zones. The reader, its adapter
// and the clock are the files that the built site serves (site/_site/atlas/,
// without their comments), loaded in a page from a loopback server that sets
// the headers of each answer: Cache-Control, Age, Date, ETag, a delay, an
// outage. No page of the site uses the reader yet (F2 and F3).
//
// These cases are about the browser's cache, not about a layout: they run in
// one window type only.
import {test, expect} from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {fileURLToPath} from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(here, "../../site/_site");
const STATES = path.resolve(here, "fixture-records");
const MODULES = {"/replay-clock.js": "replay-clock.js", "/atlas/record-reader.js": "atlas/record-reader.js", "/atlas/record-io.js": "atlas/record-io.js", "/atlas/pacific.js": "atlas/pacific.js"};
const rowsOf = (state, stop) => JSON.parse(fs.readFileSync(path.join(STATES, state, "views/stops", `${stop}.json`), "utf8")).rows;
const pick = (state, stop, f) => rowsOf(state, stop).find(f);
// The record that B-replace changed (tests/record_fixture.py): trip T2's stop 3 at S2 on November 25, bus B2 then B3.
const isRep = r => r[0] === "2026-11-25" && r[2] === "T2" && r[7] === 3;
const ROWS = {old: pick("B", "S2", isRep), new: pick("B-replace", "S2", isRep), expired: pick("A", "S2", r => r[0] === "2026-11-24")};
const BEFORE = "Bus B2", AFTER = "Bus B3";

let server, base, config = {}, events = [];
test.beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x").pathname;
    if (u === "/") return res.writeHead(200, {"Content-Type": "text/html"}).end("<!doctype html><title>Record reader cache test</title>");
    if (MODULES[u]) return res.writeHead(200, {"Content-Type": "text/javascript", "Cache-Control": "no-store"}).end(fs.readFileSync(path.join(SITE, MODULES[u])));
    const name = u.split("/").pop();
    if (!/^(index|2026-11-\d\d(\.records)?)\.json$/.test(name)) return res.writeHead(404).end();
    const c = config, isIndex = name === "index.json", file = path.join(STATES, c.state, "views/replay", name);
    const fail = c.offline || (!isIndex && c.filesDown) || (isIndex && c.lostAfter && ++c.count > c.lostAfter);
    if (fail || !fs.existsSync(file)) { events.push([name, 503]); return res.writeHead(503, {"Cache-Control": "no-store"}).end(); }
    const body = fs.readFileSync(file), tag = `"${crypto.createHash("sha256").update(body).digest("hex")}"`;
    const same = req.headers["if-none-match"] === tag, status = same ? 304 : 200;
    events.push([name, status, c.state]);
    const headers = {"Content-Type": "application/json", "Cache-Control": c.cc ?? "public, max-age=600", ETag: tag, Age: String(c.age ?? 0), Date: new Date(Date.now() - (c.dateAge ?? 0) * 1000).toUTCString()};
    if (isIndex && c.wait) await new Promise(r => setTimeout(r, c.wait));
    res.writeHead(status, headers).end(same ? "" : body);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/`;
});
test.afterAll(async () => { await new Promise(r => server.close(r)); });

test.describe("the record reader in a browser's HTTP cache (F1)", () => {
  test.describe.configure({mode: "serial"});
  let context, page;
  // A page that holds the reader's memory (`pairs`) until it is loaded again.
  const setup = async () => {
    await page.goto(base);
    await page.evaluate(async rows => {
      const m = await import("/atlas/record-reader.js"), clock = await import("/replay-clock.js"), {browserIO} = await import("/atlas/record-io.js");
      const io = browserIO(fetch.bind(window), location.href), pairs = new Map();
      window.openRec = async (k, fresh = false) => {
        const href = k === "other" ? m.recordAddress(location.href, {date: "2026-11-26", trip: "T1", seq: 1})
          : m.stopsLink(location.href, "S2", rows[k === "current" ? "old" : k]);
        const q = m.parseRecordLink(href).record;
        const key = k === "current" ? {date: q.date, trip: q.trip, seq: q.seq} : q;
        const r = await m.resolveRecord(key, io, clock, {pairs, fresh});
        return {bus: r.selected?.bus ?? null, why: r.reason ?? null, shown: !!r.selected, unc: !!r.unconfirmed};
      };
    }, ROWS);
  };
  const read = (k = "old", fresh = false) => page.evaluate(([k, f]) => window.openRec(k, f), [k, fresh]);

  test.beforeEach(async ({browser}, info) => {
    test.skip(info.project.name !== "desktop-light", "about the HTTP cache, not a layout: one window type");
    context = await browser.newContext();
    page = await context.newPage();
  });
  test.afterEach(async () => { await context?.close(); context = null; });

  const fresh = async (browser, state = "B", more = {}) => {
    await context?.close();
    context = await browser.newContext();
    page = await context.newPage();
    config = {state, ...more}; events = [];
    await setup();
  };

  test("repeated links: 300 navigations, one index sent, then 299 answers 304, and the day's two files once", async ({browser}) => {
    await fresh(browser);
    const hits = await page.evaluate(async b => { let n = 0; for (let i = 0; i < 300; i++) { const a = await window.openRec("old"); if (a.bus === b && !a.unc) n++; } return n; }, BEFORE);
    const index = s => events.filter(e => e[0] === "index.json" && e[1] === s).length;
    expect([hits, events.length, index(200), index(304)]).toEqual([300, 302, 1, 299]);
  });

  test("a rebuild in the same tab: the old link is refused as changed; \"as it is now\" and the new link show the new bus; offline, a fresh read shows nothing", async ({browser}) => {
    await fresh(browser);
    expect((await read()).bus).toBe(BEFORE);
    config = {state: "B-replace"};
    const changed = await read(), current = await read("current", true), newBus = await read("new");
    expect([changed.why, current.bus, newBus.bus]).toEqual(["record_changed", AFTER, AFTER]);
    config.offline = true;
    const off = await read("new"), force = await read("current", true);
    expect([off.bus, off.unc, force.shown]).toEqual([AFTER, true, false]);
  });

  test("the day that left, after the page is loaded again over a cached index: refused", async ({browser}) => {
    await fresh(browser, "A");
    expect((await read("expired")).shown).toBe(true);
    config = {state: "B"};
    await setup();
    expect((await read("expired")).why).toBe("day_not_in_replay");
  });

  test("Age 599 and 1.2 seconds later: offline, nothing stands in", async ({browser}) => {
    await fresh(browser, "B", {age: 599});
    expect((await read()).shown).toBe(true);
    await page.waitForTimeout(1200);
    config.offline = true;
    expect((await read()).shown).toBe(false);
  });

  for (const [name, c] of [["an old Date", {dateAge: 700}], ["no-store", {cc: "no-store, max-age=600"}], ["no-cache", {cc: "no-cache, max-age=600"}], ["a delayed answer", {age: 599, wait: 1400}]]) {
    test(`${name}: offline, nothing stands in`, async ({browser}) => {
      await fresh(browser, "B", c);
      expect((await read()).shown).toBe(true);
      config.offline = true;
      expect((await read()).shown).toBe(false);
    });
  }

  for (const lost of [false, true]) {
    test(`a newer index that contradicts the held files, ${lost ? "lost in the middle of the retries" : "then lost after its files failed"}: the old record never comes back`, async ({browser}) => {
      await fresh(browser);
      await read();
      config = {state: "B-replace", filesDown: true, lostAfter: lost ? 1 : 0, count: 0};
      const one = await read();
      config.offline = true;
      const two = await read();
      expect([one.shown, two.shown]).toEqual([false, false]);
    });
  }

  for (const expired of [false, true]) {
    test(`another day's navigation confirms ${expired ? "that a held day left" : "a rebuild of a held day"}: offline, the held day is never shown again`, async ({browser}) => {
      const k = expired ? "expired" : "old";
      await fresh(browser, expired ? "A" : "B");
      await read(k);
      config = {state: expired ? "B" : "B-replace"};
      const other = await read("other");
      config.offline = true;
      const after = await read(k);
      expect([other.shown, after.shown]).toEqual([true, false]);
    });
  }

  test("a late answer of an older navigation cannot bring back replaced data", async ({browser}) => {
    await fresh(browser);
    await read();
    config = {state: "B", wait: 950};
    const slow = read();
    await page.waitForTimeout(170);
    config = {state: "B-replace"};
    const fast = await read("new", true);
    await slow;
    config.offline = true;
    const late = await read();
    expect([fast.bus, late.shown]).toEqual([AFTER, false]);
  });

  for (const timezoneId of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
    test(`the Pacific clock in a browser whose zone is ${timezoneId}: both clock-change days, minute by minute, and the next midnight`, async ({browser}) => {
      await context?.close();
      context = await browser.newContext({timezoneId});
      page = await context.newPage();
      await page.goto(base);
      const bad = await page.evaluate(async () => {
        const {localHMS, stopsClock, clockWords} = await import("/atlas/pacific.js");
        const two = n => String(n).padStart(2, "0"), out = [];
        for (const [day, minutes, change] of [["2026-11-01", 1500, -60], ["2027-03-14", 1380, 60], ["2026-12-10", 1440, 0]]) {
          for (let i = 0; i < minutes; i++) {
            const m = i + (i >= 120 ? change : 0), want = `${two(Math.floor(m / 60))}:${two(m % 60)}:00`;
            if (localHMS(day, i * 60) !== want || stopsClock(day, i * 60) !== want.slice(0, 5)) out.push(`${day} ${i}`);
          }
          if (stopsClock(day, minutes * 60) !== "00:00") out.push(`${day} midnight`);
        }
        if (clockWords("2026-11-01", 5400) !== "1:30:00 AM PDT" || clockWords("2026-11-01", 9000) !== "1:30:00 AM PST") out.push("repeated hour");
        return out;
      });
      expect(bad).toEqual([]);
    });
  }
});
