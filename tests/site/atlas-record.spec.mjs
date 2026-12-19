// One stop record in the Replay view (Service Atlas P2, F2; handoff
// sections 18 and 20), behind the page's switch window.OITD_ATLAS_LINKS.
//
// The record files come from the four fixture states that E's build wrote
// (tests/site/fixture-records/; tests/record_fixture.py): A, B (one day
// later), B-replace (trip T2's stop 3 rebuilt with another bus) and
// B-sibling. The tests serve them in place of the site's replay files, with
// the headers GitHub Pages sends, and count every request for the index.
//
// What these hold:
//   - the switch off: an address with ?rec= is the ordinary Replay page, and
//     nothing of the record view is asked for
//   - a plain link opens the flat map; an explicit view=3d is honored, and
//     falls back to the flat map without WebGL
//   - the first screen: the stop, the selected time, one status line, the map;
//     the evidence one deliberate press away; a difference between the record
//     and its bus seen at first glance
//   - untimed, no service, a bus with no recent report, a copy shown offline,
//     a changed record, an expired day, a damaged link
//   - the navigation cases of section 18 (N1 to N5) on the page itself, and
//     that scrubbing, Play and the camera read nothing
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {expect, expectClean, test} from "./fixtures.mjs";
import {stopsLink, recordAddress} from "../../site/atlas/record-reader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const STATES = path.join(here, "fixture-records");
const sha = b => crypto.createHash("sha256").update(b).digest("hex");

// A state's files by name: replay/<file> and stops/<file>, as bytes. `edit(files)` may change them.
function state(name, edit = null) {
  const files = {};
  for (const dir of ["replay", "stops"]) {
    for (const f of fs.readdirSync(path.join(STATES, name, "views", dir))) files[`${dir}/${f}`] = fs.readFileSync(path.join(STATES, name, "views", dir, f));
  }
  if (edit) edit(files);
  return files;
}
// A rebuild of one day's replay file: the record file's pair and the index's two digests follow, as E's build writes them.
function rebuildDay(files, date, change) {
  const day = JSON.parse(files[`replay/${date}.json`]);
  change(day);
  const dayBytes = Buffer.from(JSON.stringify(day));
  const recs = JSON.parse(files[`replay/${date}.records.json`]);
  recs.pair = {replay_sha256: sha(dayBytes), replay_bytes: dayBytes.length};
  const recBytes = Buffer.from(`${JSON.stringify(recs)}\n`);
  const index = JSON.parse(files["replay/index.json"]);
  index.records.days[date] = {...index.records.days[date], replay: {sha256: sha(dayBytes), bytes: dayBytes.length}, records: {...index.records.days[date].records, sha256: sha(recBytes), bytes: recBytes.length}};
  files[`replay/${date}.json`] = dayBytes;
  files[`replay/${date}.records.json`] = recBytes;
  files["replay/index.json"] = Buffer.from(JSON.stringify(index));
}

// Serve a state's files in place of the site's own. `io.state` may be changed
// while the page is open; `io.offline` makes every replay file fail; `io.hold`
// is a promise that index answers wait for, `io.holdRecords` one that record files wait for.
async function serve(page, io) {
  io.log = [];
  await page.route(/\/data\/views\/(replay|stops)\/[^/?]+\.json(\?.*)?$/, async route => {
    const url = new URL(route.request().url()), name = url.pathname.split("/data/views/")[1];
    io.log.push(name);
    if (name === "replay/index.json" && io.hold) await io.hold;
    if (/\.records\.json$/.test(name) && io.holdRecords) await io.holdRecords;
    if (io.offline && name.startsWith("replay/")) return route.abort("internetdisconnected");
    const body = io.state[name];
    if (!body) return route.fulfill({status: 404, body: ""});
    return route.fulfill({body, contentType: "application/json", headers: {"cache-control": "public, max-age=600", date: new Date().toUTCString(), etag: `"${sha(body).slice(0, 16)}"`}});
  });
}
// The page with the record switch on (or off).
const switchOn = (page, on = true) => page.route(/\/replay\.html(\?.*)?$/, async route => {
  const response = await route.fetch(), html = await response.text();
  expect(html).toContain("window.OITD_ATLAS_LINKS = false;");
  await route.fulfill({response, body: on ? html.replace("window.OITD_ATLAS_LINKS = false;", "window.OITD_ATLAS_LINKS = true;") : html});
});
// A link the way the Stops page makes it, from a row of a state's stop file, as a path the test's page can open.
const rel = href => { const u = new URL(href); return `replay.html${u.search}${u.hash}`; };
function rowLink(files, stop, pick, view = {}) {
  const row = JSON.parse(files[`stops/${stop}.json`]).rows.find(pick);
  if (!row) throw new Error(`no row at ${stop}`);
  return rel(stopsLink("http://x/replay.html", stop, row, view));
}
const current = (k, view = {}) => rel(recordAddress("http://x/replay.html", k, view));
const REP = r => r[0] === "2026-11-25" && r[2] === "T2" && r[7] === 3;
const st = page => page.evaluate(() => document.querySelector(".atlas-root")?.atlas?.state() ?? null);
const rec = async page => (await st(page))?.record ?? null;
async function ready(page) {
  await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 60_000});
  await expect(page.locator(".atlas-loading")).toHaveCount(0);
}
const settled = page => expect.poll(async () => (await rec(page))?.busy, {timeout: 20_000}).toBe(false);
// Another address in the same tab, as Back, Forward or a link the page handles itself would give it.
const go = (page, href) => page.evaluate(h => { history.pushState(null, "", h); dispatchEvent(new PopStateEvent("popstate")); }, href);
const indexReads = io => io.log.filter(n => n === "replay/index.json").length;
const RECORD_CODE = /\/atlas\/(record-view|record-nav)\.js|\/atlas\/record\.css/;
const phone = info => info.project.name.startsWith("phone");
const noWebGL = page => page.addInitScript(() => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/i.test(kind) ? null : real.call(this, kind, ...rest); };
});

test.describe("a stop record in Replay (F2)", () => {
  test.setTimeout(90_000);

  test("switch off: a record address is the ordinary Replay page, and nothing of the record view is asked for", async ({page, problems}) => {
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page, false);
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    const B = io.state;
    await page.goto(rowLink(B, "S2", REP));
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    expect(asked.filter(u => RECORD_CODE.test(u) || /\.records\.json/.test(u))).toEqual([]);
    // The address is left as it came.
    expect(new URL(page.url()).searchParams.get("rec")).toBe("2026-11-25~T2~3");
    await expectClean(page, problems);
  });

  test("a plain link opens the flat map: the stop, the time, one status line, and the evidence one press away", async ({page, problems}, info) => {
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    const s = await st(page);
    expect([s.kind, s.layout, s.mode, s.second, s.record.shown]).toEqual(["flat", "record", "record", 23281,
      {date: "2026-11-25", trip: "T2", seq: 3, stop: "S2", bus: "Bus B2", reason: null, version: 1}]);
    await expect(page.locator(".atlas-rec h1")).toHaveText("Midway Mall");
    await expect(page.locator(".atlas-rec-status")).toHaveText(/^On time · Arrived|^On time · Left/);
    await expect(page.locator(".atlas-rec-cues")).toBeHidden();
    // What is on the first screen: no evidence table, no source code, no chapter or fleet controls.
    for (const sel of [".atlas-rec-dl", ".atlas-panel", ".atlas-dock", ".atlas-modes"]) await expect(page.locator(sel)).toBeHidden();
    expect(await page.locator(".atlas-rec").innerText()).not.toMatch(/own|terminal_|s1\.|mark/);
    // The address keeps the link as it came, with the second the view shows.
    const q = new URL(page.url()).searchParams;
    expect([q.get("rec"), q.get("stop"), q.get("t")]).toEqual(["2026-11-25~T2~3", "S2", "23281"]);
    expect(page.url()).toContain("rec=2026-11-25~T2~3");
    // The evidence: by keyboard on a desk, by touch on a phone; Escape (or Close) gives the focus back.
    const button = page.locator('[data-key="rec-evidence"]');
    if (phone(info)) await button.tap(); else { await button.focus(); await page.keyboard.press("Enter"); }
    const dialog = page.locator("dialog.atlas-evidence");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".atlas-rec-dl")).toContainText("Timed from");
    await expect(dialog.locator(".atlas-rec-dl")).toContainText("the trip's own reports");
    await expect(dialog.locator(".atlas-rec-dl code").first()).toHaveText(/^(terminal_)?own$/);
    await expect(dialog).toContainText("Its stop and its record mark were compared");
    if (phone(info)) await dialog.locator('button[aria-label="Close"]').tap(); else await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    if (!phone(info)) await expect(button).toBeFocused();
    await expectClean(page, problems);
  });

  test("an explicit view=3d opens the 3D model; without WebGL the record is on the flat map, and says why", async ({page, problems}, info) => {
    test.skip(phone(info), "the way to draw does not depend on the window");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP, {kind: "3d"}));
    await ready(page);
    await settled(page);
    await expect.poll(async () => (await st(page)).kind, {timeout: 60_000}).toBe("3d");
    expect((await st(page)).layout).toBe("record");
    await expectClean(page, problems);
  });

  test("view=3d in a browser without WebGL: the flat map and a line that says why", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    await noWebGL(page);
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP, {kind: "3d"}));
    await ready(page);
    await settled(page);
    expect((await st(page)).kind).toBe("flat");
    await expect(page.locator(".atlas-note")).toContainText("The record is on the flat map.");
    await expectClean(page, problems);
  });

  test("the bus was reporting another trip: the record keeps its own result, and the other trip is one line under it", async ({page, problems}) => {
    // Bus B2 shows trip T4 from its 21st report on, before T2's stop 3.
    const io = {state: state("B", f => rebuildDay(f, "2026-11-25", d => { d.buses.find(b => b.bus === "Bus B2").trips = [[0, 2], [20, 3]]; }))};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    await expect(page.locator(".atlas-rec-status")).toHaveText(/^On time/);
    // (The fixture's buses are named "Bus B2" in the feed; a real bus is a number, "Bus 265".)
    await expect(page.locator(".atlas-rec-cue-other")).toHaveText("Bus B2 was reporting trip T4 at this time");
    await page.locator('[data-key="rec-evidence"]').click();
    await expect(page.locator("dialog.atlas-evidence")).toContainText("What Bus B2 was reporting");
    await expect(page.locator("dialog.atlas-evidence .atlas-rec-other")).toContainText("At this second bus Bus B2 was reporting trip T4, which had no timed stop yet.");
    await expectClean(page, problems);
  });

  test("hard records: untimed, no service, a bus with no recent report", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("light"), "one phone theme is enough");
    // A day without service, on the page's own list (the headline's days_without_service).
    await page.route(/\/data\/ontime\/headline\.json(\?.*)?$/, async route => {
      const response = await route.fetch(), body = await response.json();
      await route.fulfill({response, json: {...body, days_without_service: [...(body.days_without_service ?? []), "2026-11-26"]}});
    });
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    // No service: Thanksgiving, which has records and no Stops rows; asked for as it is now.
    await page.goto(current({date: "2026-11-26", trip: "T1", seq: 3}));
    await ready(page);
    await settled(page);
    expect((await rec(page)).shown.reason).toBe("no_service");
    await expect(page.locator(".atlas-rec-status")).toHaveText("No service · This day is on the list of days without service");
    await expect(page.locator(".atlas-rec-facts")).toContainText("Untimed");
    // A bus that sent no report in the 5 minutes before: the record stands; the bus is not on the map, and that is said.
    await go(page, current({date: "2026-11-25", trip: "T4", seq: 1}));
    await settled(page);
    expect((await rec(page)).shown.reason).toBe("bus_not_drawn");
    await expect(page.locator(".atlas-rec-cue-off")).toHaveText("Bus B2 sent no GPS report in the 5 minutes before, so it is not on the map");
    expect(await page.evaluate(() => document.querySelector(".atlas-root").atlas.info().record)).toBe(1);
    // Untimed on a service day (state A's November 24): no bus, its reason, and no source line in the evidence.
    io.state = state("A");
    await go(page, current({date: "2026-11-24", trip: "T4", seq: 3}));
    await settled(page);
    expect((await rec(page)).shown.reason).toBe("untimed");
    await expect(page.locator(".atlas-rec-status")).toHaveText("Untimed · No bus reported this trip");
    await page.locator('[data-key="rec-evidence"]').click();
    await expect(page.locator("dialog.atlas-evidence .atlas-rec-dl")).toContainText("No time, so no source");
    await expectClean(page, problems);
  });

  test("offline: another record of a day already read stands in, said to be unchecked; Try again never brings back a saved answer", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    io.offline = true;
    await go(page, rowLink(io.state, "S3", r => r[0] === "2026-11-25" && r[2] === "T1"));
    await settled(page);
    expect((await rec(page)).shown.trip).toBe("T1");
    await expect(page.locator(".atlas-rec-cue-unsure")).toContainText("Not checked just now: the replay could not be reached. This is this tab's copy, kept until");
    // A day that this tab never read, while offline: nothing can stand in. A card with Try again; the record on screen stays (V4).
    await go(page, current({date: "2026-11-26", trip: "T3", seq: 3}));
    await settled(page);
    let r = await rec(page);
    expect([r.card, r.shown.trip]).toEqual(["index_unavailable", "T1"]);
    await expect(page.locator(".atlas-rec-card")).toContainText("The replay could not be loaded");
    // Try again while still offline: the card again, never the saved answer of the day that was read.
    await page.locator(".atlas-rec-card button", {hasText: "Try again"}).click();
    await settled(page);
    r = await rec(page);
    expect([r.card, r.shown.trip, r.shown.date]).toEqual(["index_unavailable", "T1", "2026-11-25"]);
    io.offline = false;
    await page.locator(".atlas-rec-card button", {hasText: "Try again"}).click();
    await settled(page);
    r = await rec(page);
    expect([r.card, r.shown.trip, r.shown.date, r.shown.reason]).toEqual([null, "T3", "2026-11-26", "untimed"]);
    expect(problems.filter(p => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(p))).toEqual([]);
  });

  test("a changed record is refused, and the record as it is now is one deliberate press away", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    const io = {state: state("B")};
    const link = rowLink(io.state, "S2", REP);
    io.state = state("B-replace");
    await serve(page, io);
    await switchOn(page);
    await page.goto(link);
    await ready(page);
    await settled(page);
    expect([(await rec(page)).card, (await rec(page)).shown]).toEqual(["record_changed", null]);
    await expect(page.locator(".atlas-rec h1")).toHaveText("This record was built again");
    await expect(page.locator(".atlas-rec-status")).toBeHidden();
    await page.locator(".atlas-rec-card button", {hasText: "as it is now"}).click();
    await settled(page);
    expect((await rec(page)).shown.bus).toBe("Bus B3");
    expect(new URL(page.url()).searchParams.get("fp")).toBeNull();
    // Back: the old link again, refused again; never the new bus under the old link.
    await page.goBack();
    await settled(page);
    await expect.poll(async () => (await rec(page)).card).toBe("record_changed");
    await expectClean(page, problems);
  });

  test("an expired day and a damaged link: a card, never another record", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    const old = state("A"), io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(old, "S2", r => r[0] === "2026-11-24" && r[2] === "T1"));
    await ready(page);
    await settled(page);
    expect([(await rec(page)).card, (await rec(page)).shown]).toEqual(["day_not_in_replay", null]);
    await expect(page.locator(".atlas-rec-card-text")).toContainText("November 24, 2026");
    await expect(page.locator(".atlas-rec-card a", {hasText: "Open the replay"})).toHaveAttribute("href", /replay\.html$/);
    // A Stops link with its mark taken out: refused before anything is read.
    const damaged = new URL(rowLink(io.state, "S2", REP), "http://x/");
    damaged.searchParams.delete("fp");
    io.log.length = 0;
    await go(page, `replay.html${damaged.search}${damaged.hash}`);
    await settled(page);
    expect([(await rec(page)).card, (await rec(page)).shown, indexReads(io)]).toEqual(["bad_link", null, 0]);
    await expect(page.locator(".atlas-rec h1")).toHaveText("This link is not whole");
    await expectClean(page, problems);
  });

  test("navigation (section 18): the latest time and way to draw win, one read for a pending record, failures keep the newest address", async ({page, problems}, info) => {
    test.setTimeout(180_000);
    test.skip(phone(info), "the rules do not depend on the window");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    const at = t => rowLink(io.state, "S2", REP, {clock: t});
    // N1: in an open view, the same record asked for twice while its index is on its way: one read, the latest second.
    // (While the view itself is still starting, a second address restarts the opening, as Back does then:
    // the latest second also wins, and the first read is cancelled.)
    let release;
    await page.goto(rowLink(io.state, "S3", r => r[0] === "2026-11-25" && r[2] === "T1"));
    await ready(page);
    await settled(page);
    io.log.length = 0;
    io.hold = new Promise(r => { release = r; });
    await go(page, at(23000));
    await page.waitForTimeout(200);
    await go(page, at(23100));
    await page.waitForTimeout(200);
    release();
    io.hold = null;
    await settled(page);
    expect([(await rec(page)).shown.trip, (await st(page)).second, indexReads(io)]).toEqual(["T2", 23100, 1]);
    // N5: a settled record named again with another second: no read.
    io.log.length = 0;
    await go(page, at(23150));
    await expect.poll(async () => (await st(page)).second).toBe(23150);
    expect(indexReads(io)).toBe(0);
    // N3: the same record with view=3d, then view=flat: the way to draw follows, and nothing is read.
    await go(page, rowLink(io.state, "S2", REP, {clock: 23150, kind: "3d"}));
    await expect.poll(async () => (await st(page)).kind, {timeout: 60_000}).toBe("3d");
    await go(page, rowLink(io.state, "S2", REP, {clock: 23150, kind: "flat"}));
    await expect.poll(async () => (await st(page)).kind, {timeout: 60_000}).toBe("flat");
    expect(indexReads(io)).toBe(0);
    // Scrubbing, Play and the camera read nothing.
    await page.locator(".atlas-rec-range").focus();
    for (const k of ["PageUp", "ArrowLeft", "PageDown", "End", "Home"]) await page.keyboard.press(k);
    await page.locator('[data-key="rec-play"]').click();
    await page.waitForTimeout(800);
    await page.locator('[data-key="rec-play"]').click();
    await expect(page.locator(".atlas-tools .atlas-fit")).toHaveAttribute("aria-label", "Frame the record");
    await page.locator(".atlas-tools .atlas-fit").click({timeout: 5000});
    await page.locator('.atlas-tools button[aria-label="Zoom in"]').click({timeout: 5000});
    expect(io.log).toEqual([]);
    // N4: a failed read of a record asked twice keeps the newest address for Try again.
    // (A day this tab has not read, so no copy can stand in: Thanksgiving, asked for as it is now.)
    const other = s => current({date: "2026-11-26", trip: "T1", seq: 3}, {clock: s});
    io.offline = true;
    io.hold = new Promise(r => { release = r; });
    await go(page, other(22300));
    await page.waitForTimeout(150);
    await go(page, other(22330));
    release();
    io.hold = null;
    await settled(page);
    expect((await rec(page)).card).toBe("index_unavailable");
    io.offline = false;
    await page.locator(".atlas-rec-card button", {hasText: "Try again"}).click();
    await settled(page);
    expect([(await rec(page)).shown.trip, (await rec(page)).shown.date, (await st(page)).second]).toEqual(["T1", "2026-11-26", 22330]);
    // N2: a record on its way, then the ordinary Replay page: the read is given up, and no record is shown later.
    io.hold = new Promise(r => { release = r; });
    await go(page, current({date: "2026-11-25", trip: "T3", seq: 1}));
    await page.waitForTimeout(150);
    await go(page, "replay.html#2026-11-25");
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    release();
    io.hold = null;
    await page.waitForTimeout(500);
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    expect(problems.filter(p => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(p))).toEqual([]);
  });

  test("Back and Forward between two records, the whole day and Street map, each at the same second", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    const first = rowLink(io.state, "S2", REP), second = rowLink(io.state, "S3", r => r[0] === "2026-11-25" && r[2] === "T3");
    await page.goto(first);
    await ready(page);
    await settled(page);
    await go(page, second);
    await settled(page);
    expect([(await rec(page)).shown.trip, (await st(page)).second]).toEqual(["T3", 24856]);
    await page.goBack();
    await expect.poll(async () => (await rec(page))?.shown?.trip).toBe("T2");
    await settled(page);
    expect((await st(page)).second).toBe(23281);
    await page.goForward();
    await expect.poll(async () => (await rec(page))?.shown?.trip).toBe("T3");
    // The whole day: the fleet at the same second, the record's bus followed; Back returns to the record.
    const tap = phone(info) ? l => l.tap() : l => l.click();
    await tap(page.locator('[data-key="rec-day"]'));
    await expect.poll(async () => (await st(page)).mode).toBe("fleet");
    expect([(await st(page)).second, (await st(page)).focus]).toEqual([24856, "Bus B1"]);
    await page.goBack();
    await expect.poll(async () => (await st(page))?.mode).toBe("record");
    await settled(page);
    expect([(await rec(page)).shown.trip, (await st(page)).second]).toEqual(["T3", 24856]);
    // Street map: the 2D page at that day and second; the address has no record left in it.
    await tap(page.locator(".atlas-exit"));
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => +document.getElementById("replay-clock")?.value)).toBe(24856);
    const q = new URL(page.url());
    expect([q.searchParams.has("rec"), q.searchParams.has("fp"), q.hash]).toEqual([false, false, "#2026-11-25"]);
    await expectClean(page, problems);
  });

  test("Cancel while the record is on its way: the view goes, and nothing comes back later", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    // The record file is held (the index is not: the 2D page under the view reads it too, before it can start the view).
    let release;
    io.holdRecords = new Promise(r => { release = r; });
    await page.goto(rowLink(io.state, "S2", REP));
    // The view waits for the record on its loading screen, whose one control is Cancel.
    await page.locator(".atlas-cancel").click();
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    release();
    await page.waitForTimeout(600);
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    await expectClean(page, problems);
  });

  test("the plain Replay page and a trip story load nothing of the record view", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await page.goto("replay.html#2026-11-25");
    await page.waitForLoadState("networkidle");
    await page.goto("replay.html?story=2026-12-14-1155179");
    await ready(page);
    expect(asked.filter(u => RECORD_CODE.test(u) || /\.records\.json/.test(u))).toEqual([]);
    await expectClean(page, problems);
  });
});
