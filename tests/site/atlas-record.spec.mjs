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
//   - section 21's six findings: the evidence closes on every navigation; an
//     address with no second opens at the record's own; a record with no time
//     has no "Timed from"; the record's time stands, to the second, while the
//     map moves; the map line for a held or missing GPS position; and the
//     tablet header, the 44 pixel Play, the detail tiles and the 3D legend
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {expect, expectClean, test} from "./fixtures.mjs";
import {stopsLink, recordAddress} from "../../site/atlas/record-reader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const STATES = path.join(here, "fixture-records");
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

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

// A change to one day's stop records (the index's digest follows, as E's build writes it). The record marks are not
// made again: links "as it is now" (`current`) are not bound to them.
function editRecords(files, date, change) {
  const recs = JSON.parse(files[`replay/${date}.records.json`]);
  change(recs);
  const recBytes = Buffer.from(`${JSON.stringify(recs)}\n`);
  const index = JSON.parse(files["replay/index.json"]);
  index.records.days[date] = {...index.records.days[date], records: {...index.records.days[date].records, sha256: sha(recBytes), bytes: recBytes.length}};
  files[`replay/${date}.records.json`] = recBytes;
  files["replay/index.json"] = Buffer.from(JSON.stringify(index));
}
// One bus's GPS reports, as points {t, lat, lon, trip} (the stored integers), changed and coded again as the build
// codes them (scripts/site_views.py: differences from the report before; trip runs by first index).
function editReports(day, bus, change) {
  const b = day.buses.find(x => x.bus === bus), sum = a => { let x = 0; return a.map(d => (x += d)); };
  const t = sum(b.t), la = sum(b.lat), lo = sum(b.lon), trip = [];
  b.trips.forEach(([from, k], j) => { for (let i = from; i < (b.trips[j + 1]?.[0] ?? t.length); i++) trip[i] = k; });
  const pts = change(t.map((v, i) => ({t: v, lat: la[i], lon: lo[i], trip: trip[i]})));
  const diff = a => a.map((v, i) => (i ? v - a[i - 1] : v));
  b.t = diff(pts.map(p => p.t)); b.lat = diff(pts.map(p => p.lat)); b.lon = diff(pts.map(p => p.lon));
  b.trips = pts.reduce((acc, p, i) => (acc.length && acc.at(-1)[1] === p.trip ? acc : [...acc, [i, p.trip]]), []);
}
// The fixture's T2 stop 3 at S2 (Bus B2): scheduled 6:28:00 AM, timed 6:28:01 AM (23,281 s on November 25, 2026, PST).
const T2_OWN = 23281;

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
  // Whatever the committed default is (F4), each test sets the state it is about, so both states are always tested.
  expect(html).toMatch(/window\.OITD_ATLAS_LINKS = (true|false);/);
  await route.fulfill({response, body: html.replace(/window\.OITD_ATLAS_LINKS = (true|false);/, `window.OITD_ATLAS_LINKS = ${on};`)});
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
      {date: "2026-11-25", trip: "T2", seq: 3, stop: "S2", bus: "Bus B2", reason: null, version: 1, timed: 23281, own: 23281, source: expect.stringMatching(/^(terminal_)?own$/)}]);
    await expect(page.locator(".atlas-rec h1")).toHaveText("Midway Mall");
    await expect(page.locator(".atlas-rec-status")).toHaveText("On time · 1 sec behind schedule");
    // The record's own time, to the second, with what it is over it (section 21, finding 4).
    await expect(page.locator(".atlas-rec-when")).toHaveText("LEFT  ·  GPS ESTIMATE");
    await expect(page.locator(".atlas-rec-clock")).toHaveText("6:28:01 am");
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
    // The line names the record's own second (section 21, finding 4), which the column's large time shows.
    await expect(page.locator(".atlas-rec-cue-other")).toHaveText("Bus B2 reported trip T4 at 6:28:01 am");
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
    await expect(page.locator(".atlas-rec-when")).toHaveText("SCHEDULED  ·  NOT TIMED");
    // A bus that sent no report in the 5 minutes before: the record stands; the bus is not on the map, and that is said.
    await go(page, current({date: "2026-11-25", trip: "T4", seq: 1}));
    await settled(page);
    expect((await rec(page)).shown.reason).toBe("bus_not_drawn");
    // Said where the map's time is, under the slider (section 21, finding 5), and not twice.
    await expect(page.locator(".atlas-rec-mapline:visible")).toHaveText("Bus B2: no GPS report in the 5 minutes before");
    await expect(page.locator(".atlas-rec-cue-off")).toHaveCount(0);
    expect(await page.evaluate(() => document.querySelector(".atlas-root").atlas.info().record)).toBe(1);
    // Untimed on a service day (state A's November 24): no bus, its reason, and no source line in the evidence.
    io.state = state("A");
    await go(page, current({date: "2026-11-24", trip: "T4", seq: 3}));
    await settled(page);
    expect((await rec(page)).shown.reason).toBe("untimed");
    await expect(page.locator(".atlas-rec-status")).toHaveText("Untimed · No bus reported this trip");
    await page.locator('[data-key="rec-evidence"]:visible').click();
    // No time, so nothing timed it: no "Timed from" row at all (section 21, finding 3).
    await expect(page.locator("dialog.atlas-evidence .atlas-rec-dl")).toContainText("Untimed");
    await expect(page.locator("dialog.atlas-evidence .atlas-rec-dl dt", {hasText: "Timed from"})).toHaveCount(0);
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
    await expect(page.locator(".atlas-rec-card")).toContainText("The replay couldn't load");
    // The card and the notice make the column longer: the row grows, and Play never lies over the foot (EXTRA-V16).
    const clear = await page.evaluate(() => {
      const box = q => document.querySelector(q).getBoundingClientRect();
      return {gap: box(".atlas-rec-foot").top - box(".atlas-rec-foot-group").bottom, strip: box(".atlas-rec-strip").top - box(".atlas-rec-body").bottom};
    });
    expect(clear.gap).toBeGreaterThanOrEqual(0);
    expect(clear.strip).toBeGreaterThanOrEqual(0);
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

  // --- section 21: the corrections of F2 ----------------------------------------------------

  test("finding 1: every navigation closes the record evidence; Back, Forward, a delayed and a failed record, the ordinary page", async ({page, problems}, info) => {
    test.setTimeout(150_000);
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    const tap = phone(info) ? l => l.tap() : l => l.click();
    const dialog = page.locator("dialog.atlas-evidence");
    const openEvidence = async trip => {
      await tap(page.locator('[data-key="rec-evidence"]:visible'));
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(`of trip ${trip},`);
    };
    // The focus never stays in a closed dialog.
    const focusOutside = () => page.evaluate(() => !document.querySelector("dialog.atlas-evidence")?.contains(document.activeElement) || !!document.querySelector("dialog.atlas-evidence[open]"));
    // Two records of two days, as in the review (December 10, then December 15): the second needs its own day's files.
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    await go(page, current({date: "2026-11-26", trip: "T3", seq: 3}));
    await settled(page);
    expect((await rec(page)).shown.date).toBe("2026-11-26");
    // Back, with the evidence of T3 open: the map, the address and the dialog are T2's or closed, never T3's over T2.
    await openEvidence("T3");
    await page.goBack();
    await expect.poll(async () => (await rec(page))?.shown?.trip).toBe("T2");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".atlas-rec h1")).toHaveText("Midway Mall");
    expect(await focusOutside()).toBe(true);
    // Forward, with the evidence of T2 open.
    await openEvidence("T2");
    await page.goForward();
    await expect.poll(async () => (await rec(page))?.shown?.trip).toBe("T3");
    await expect(dialog).toBeHidden();
    await go(page, rowLink(io.state, "S3", r => r[0] === "2026-11-25" && r[2] === "T3"));
    await settled(page);
    // A record that is slow to come: the evidence closes at once; the record on screen stays until the next one is there.
    let release;
    io.hold = new Promise(r => { release = r; });
    await openEvidence("T3");
    await go(page, current({date: "2026-11-25", trip: "T1", seq: 3}));
    await expect(dialog).toBeHidden();
    expect((await rec(page)).shown.trip).toBe("T3");
    release();
    io.hold = null;
    await settled(page);
    expect((await rec(page)).shown.trip).toBe("T1");
    // A record that fails (a day this tab never read, offline): a card, the record on screen stays, the evidence closed.
    await openEvidence("T1");
    io.offline = true;
    await go(page, current({date: "2026-11-24", trip: "T3", seq: 3}));
    await settled(page);
    expect([(await rec(page)).card, (await rec(page)).shown.trip]).toEqual(["index_unavailable", "T1"]);
    await expect(dialog).toBeHidden();
    io.offline = false;
    // Back to the ordinary Replay page with the evidence open: the view goes, and no dialog stays.
    await openEvidence("T1");
    await go(page, "replay.html#2026-11-25");
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement?.isConnected)).toBe(true);
    expect(problems.filter(p => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(p))).toEqual([]);
  });

  test("finding 2: an address with no second opens the record at its own second, in this tab as in a new one", async ({page, problems}, info) => {
    test.setTimeout(150_000);
    test.skip(phone(info), "the address does not depend on the window");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    const plain = rowLink(io.state, "S2", REP), later = rowLink(io.state, "S2", REP, {clock: 23551});
    await page.goto(later);
    await ready(page);
    await settled(page);
    expect((await st(page)).second).toBe(23551);
    io.log.length = 0;
    // The same record, named again without t: its own second, and nothing read.
    await go(page, plain);
    await expect.poll(async () => (await st(page)).second).toBe(T2_OWN);
    expect(indexReads(io)).toBe(0);
    // With view=3d and no t, then the plain link: the record's second each time, and the plain link is the flat map.
    await go(page, rowLink(io.state, "S2", REP, {kind: "3d"}));
    await expect.poll(async () => (await st(page)).kind, {timeout: 60_000}).toBe("3d");
    expect((await st(page)).second).toBe(T2_OWN);
    await go(page, rowLink(io.state, "S2", REP, {clock: 23601, kind: "3d"}));
    await expect.poll(async () => (await st(page)).second).toBe(23601);
    await go(page, plain);
    await expect.poll(async () => (await st(page)).kind, {timeout: 60_000}).toBe("flat");
    expect((await st(page)).second).toBe(T2_OWN);
    expect(indexReads(io)).toBe(0);
    // A fresh opening and a reload of the plain link give the same second.
    await page.goto(plain);
    await ready(page);
    await settled(page);
    expect((await st(page)).second).toBe(T2_OWN);
    await page.reload();
    await ready(page);
    await settled(page);
    expect((await st(page)).second).toBe(T2_OWN);
    // Scrubbing reads nothing.
    io.log.length = 0;
    await page.locator(".atlas-rec-range").focus();
    for (const k of ["PageUp", "ArrowRight", "End"]) await page.keyboard.press(k);
    expect(io.log).toEqual([]);
    await expectClean(page, problems);
  });

  test("finding 3: a record with no time but a report source: no Timed from row, and the source stays in the record", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    // As 44 records of December 4 to 17, 2026: untimed (here: no reports) with a report source, "own".
    const io = {state: state("A", f => editRecords(f, "2026-11-24", r => {
      const own = r.report_sources.indexOf("own"), i = r.columns.indexOf("source");
      r.by_trip.T4.find(x => x[0] === 3)[i] = own;
    }))};
    await serve(page, io);
    await switchOn(page);
    await page.goto(current({date: "2026-11-24", trip: "T4", seq: 3}));
    await ready(page);
    await settled(page);
    const shown = (await rec(page)).shown;
    expect([shown.reason, shown.timed, shown.source]).toEqual(["untimed", null, "own"]);
    await page.locator('[data-key="rec-evidence"]:visible').click();
    const dl = page.locator("dialog.atlas-evidence .atlas-rec-dl");
    await expect(dl).toContainText("Untimed");
    await expect(dl.locator("dt", {hasText: "Timed from"})).toHaveCount(0);
    await expect(dl).not.toContainText("no source");
    await expect(dl.locator("code")).toHaveCount(0);
    await expectClean(page, problems);
  });

  test("finding 4: the record's time stands, to the second, while the map moves; Back to record keeps its place", async ({page, problems}, info) => {
    const io = {state: state("B", f => rebuildDay(f, "2026-11-25", d => { d.buses.find(b => b.bus === "Bus B2").trips = [[0, 2], [20, 3]]; }))};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    const clock = page.locator(".atlas-rec-clock"), range = page.locator(".atlas-rec-range:visible"), back = page.locator(".atlas-rec-strip:visible").locator('[data-key="rec-to"]'), play = page.locator('[data-key="rec-play"]:visible');
    await expect(clock).toHaveText("6:28:01 am");
    await expect(page.locator(".atlas-rec-maptime:visible")).toHaveText("6:28:01 am");
    // Play is 44 pixels high everywhere; "Back to record" is in its place, out of sight, at the record's second.
    expect((await play.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await back.evaluate(b => getComputedStyle(b).visibility)).toBe("hidden");
    // Where the slider is on the page (a focus may scroll the page: that is not the slider moving).
    // (The view scrolls inside its own root on a phone.)
    const where = () => range.evaluate(e => {
      const root = e.closest(".atlas-root"), r = e.getBoundingClientRect(), o = root.getBoundingClientRect();
      return [r.left - o.left + root.scrollLeft, r.top - o.top + root.scrollTop, r.width, r.height].map(Math.round);
    });
    const before = await where();
    // The map moves: the record's time, its status and its line about the other trip do not.
    await range.focus();
    await page.keyboard.press("PageUp");
    await expect(page.locator(".atlas-rec-maptime:visible")).toHaveText("6:33:01 am");
    await expect(clock).toHaveText("6:28:01 am");
    await expect(clock).toHaveAttribute("aria-label", "Left at 6:28:01 AM, estimated from GPS. Open the record evidence.");
    await expect(page.locator(".atlas-rec-status")).toHaveText("On time · 1 sec behind schedule");
    await expect(page.locator(".atlas-rec-cue-other")).toHaveText("Bus B2 reported trip T4 at 6:28:01 am");
    await expect(range).toHaveAttribute("aria-valuetext", /^Map 6:33:01 AM/);
    // "Back to record" comes without moving the slider under a finger.
    expect(await back.evaluate(b => getComputedStyle(b).visibility)).toBe("visible");
    expect(await where()).toEqual(before);
    if (phone(info)) await back.tap(); else await back.click();
    await expect.poll(async () => (await st(page)).second).toBe(T2_OWN);
    await expect(range).toBeFocused();
    // The view hides the button when it draws that second, which may be a frame after its clock reached it.
    await expect.poll(() => back.evaluate(b => getComputedStyle(b).visibility)).toBe("hidden");
    expect(await where()).toEqual(before);
    await expectClean(page, problems);
  });

  test("finding 5: the map line says when the record's bus stands at a held GPS report, never for a fix of that second, and follows the slider", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    // Bus B2's reports from 23,057 to 23,277 s taken out: at the record's second (23,281) it stands at its report of 23,037 s,
    // 244 seconds old, because its next report (23,297) is more than 120 seconds after it (replay-clock.js).
    const held = state("B", f => rebuildDay(f, "2026-11-25", d => editReports(d, "Bus B2", pts => pts.filter(p => p.t <= 23037 || p.t >= 23297))));
    // The same bus with a report made at the record's second itself, and none for the next 120 seconds: a fresh fix.
    const fresh = state("B", f => rebuildDay(f, "2026-11-25", d => editReports(d, "Bus B2", pts => pts.filter(p => p.t <= 23037 || p.t >= 23277).map(p => (p.t === 23277 ? {...p, t: 23281} : p)).filter(p => p.t <= 23281 || p.t > 23401))));
    const io = {state: held};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    const line = page.locator(".atlas-rec-mapline:visible"), range = page.locator(".atlas-rec-range:visible");
    await expect(line).toHaveText("Bus B2: last GPS report 4 min 4 sec earlier");
    await expect(range).toHaveAttribute("aria-valuetext", "Map 6:28:01 AM, the record's time. Bus B2: last GPS report 4 min 4 sec earlier");
    // The column says nothing of it: the record's time is the record's, the map's line is the map's.
    await expect(page.locator(".atlas-rec-cues")).toBeHidden();
    // 20 seconds on, the bus has a report again and is drawn between two: nothing to say.
    await range.focus();
    await page.keyboard.press("ArrowRight");
    await expect(line).toHaveText("");
    // 20 seconds before the record's second: still held, older by... less.
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(line).toHaveText("Bus B2: last GPS report 3 min 44 sec earlier");
    // The fresh fix: nothing said at the record's second, and a held report one minute later is said.
    io.state = fresh;
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    await expect(line).toHaveText("");
    await range.focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    await expect(line).toHaveText("Bus B2: last GPS report 1 min earlier");
    await expectClean(page, problems);
  });

  test("the record's map: sharper relief from a few detail tiles near the record, asked for once, never while scrubbing", async ({page, problems}, info) => {
    test.skip(info.project.name.endsWith("dark"), "the tiles do not depend on the theme here");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    const tiles = [];
    page.on("request", r => { if (/\/atlas-relief-1\/detail(\.json|\/)/.test(r.url())) tiles.push(r.url().split("atlas-relief-1/")[1]); });
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    await expect.poll(async () => (await page.evaluate(() => document.querySelector(".atlas-root").atlas.info())).detail, {timeout: 20_000}).toBeGreaterThan(0);
    const got = tiles.filter(t => t !== "detail.json");
    expect(tiles[0]).toBe("detail.json");
    expect(got.length).toBeGreaterThan(0);
    expect(got.length).toBeLessThanOrEqual(12);
    expect(new Set(got).size).toBe(got.length);
    // What they cost, as sent.
    const sizes = await page.evaluate(async list => Promise.all(list.map(f => fetch(`vendor/atlas-relief-1/${f}`).then(r => r.arrayBuffer()).then(b => b.byteLength))), got);
    expect(sizes.reduce((a, b) => a + b, 0) / 1024).toBeLessThanOrEqual(140);
    // Scrubbing and Play ask for no tile.
    const n = tiles.length;
    await page.locator(".atlas-rec-range:visible").focus();
    for (const k of ["PageUp", "PageDown", "End", "Home"]) await page.keyboard.press(k);
    await page.locator('[data-key="rec-play"]:visible').click();
    await page.waitForTimeout(600);
    await page.locator('[data-key="rec-play"]:visible').click();
    expect(tiles.length).toBe(n);
    // The flat map's legend shows the bus as the flat map draws it: a dot.
    if (!phone(info)) {
      await expect(page.locator(".atlas-rec-key-bus")).toBeVisible();
      await expect(page.locator(".atlas-rec-key-model")).toBeHidden();
    }
    await expectClean(page, problems);
  });

  test("the 3D model's legend shows a bus model, as the model draws it", async ({page, problems}, info) => {
    test.skip(phone(info), "a phone has no legend on the small map");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP, {kind: "3d"}));
    await ready(page);
    await settled(page);
    await expect.poll(async () => (await st(page)).kind, {timeout: 60_000}).toBe("3d");
    await expect(page.locator(".atlas-rec-key-model")).toBeVisible();
    await expect(page.locator(".atlas-rec-key-bus")).toBeHidden();
    await expectClean(page, problems);
  });

  test("the stop's name stands clear of the bus, the plates and the controls", async ({page, problems}, info) => {
    test.skip(info.project.name.endsWith("dark"), "placement does not depend on the theme");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    const tag = page.locator('[data-tag="rec-stop"]');
    await expect(tag).toBeVisible();
    const boxes = await page.evaluate(() => {
      const r = el => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
      const seen = el => el && el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden";
      return {tag: r(document.querySelector('[data-tag="rec-stop"]')),
        others: [...document.querySelectorAll('.atlas-rec-chip, .atlas-rec-legend, .atlas-kinds, .atlas-tools .atlas-tray, [data-tag="selected"]')].filter(seen).map(r)};
    });
    const meet = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
    expect(boxes.others.filter(o => meet(boxes.tag, o))).toEqual([]);
    await expectClean(page, problems);
  });

  test("a tablet: every section link in the header with room between them, and the map takes the window's height", async ({page, problems}, info) => {
    test.setTimeout(150_000);
    test.skip(phone(info) || info.project.name.endsWith("dark"), "the window sizes are set here");
    const io = {state: state("B")};
    await serve(page, io);
    await switchOn(page);
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    for (const [w, h] of [[761, 1024], [768, 1024], [820, 1180], [1024, 768], [1065, 900]]) {
      await page.setViewportSize({width: w, height: h});
      await page.waitForTimeout(250);
      const m = await page.evaluate(() => {
        const x = s => document.querySelector(s).getBoundingClientRect(), links = [...document.querySelectorAll(".atlas-root .atlas-nav a")].map(a => a.getBoundingClientRect());
        return {n: links.filter(l => l.width > 0).length, brand: x(".atlas-brand").right, first: links[0].left, last: links.at(-1).right, exit: x(".atlas-exit").left,
          gap: Math.min(...links.slice(1).map((l, i) => l.left - links[i].right)), stage: x(".atlas-stage").height, scroll: document.querySelector(".atlas-root").scrollHeight - innerHeight};
      });
      expect(m.n, `${w} × ${h}: all seven links`).toBe(7);
      expect(m.first - m.brand, `${w} × ${h}: wordmark to the first link`).toBeGreaterThanOrEqual(16);
      expect(m.exit - m.last, `${w} × ${h}: the last link to Street map`).toBeGreaterThanOrEqual(16);
      expect(m.gap, `${w} × ${h}: between two links`).toBeGreaterThanOrEqual(12);
      expect(m.stage, `${w} × ${h}: the map's height`).toBeGreaterThanOrEqual(Math.min(620, h - 160));
      expect(m.scroll, `${w} × ${h}: nothing under the fold`).toBeLessThanOrEqual(1);
    }
    // At 760 pixels and under: the phone's header, as before: the wordmark (home) and Street map (the Replay page, with the site's menu).
    await page.setViewportSize({width: 760, height: 1024});
    await page.waitForTimeout(250);
    await expect(page.locator(".atlas-root .atlas-nav")).toBeHidden();
    await expect(page.locator(".atlas-exit")).toBeVisible();
    await expectClean(page, problems);
  });

  test("the record view passes the accessibility scan: the record, the map moved away, a held report, the evidence, a card; Tab skips the hidden Back to record", async ({page, problems}, info) => {
    test.setTimeout(150_000);
    const held = state("B", f => rebuildDay(f, "2026-11-25", d => editReports(d, "Bus B2", pts => pts.filter(p => p.t <= 23037 || p.t >= 23297))));
    const io = {state: held};
    await serve(page, io);
    await switchOn(page);
    const scan = async what => {
      await page.addScriptTag({content: axeSource});
      const found = await page.evaluate(async () => (await window.axe.run(document.querySelector(".atlas-root"), {runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]})).violations
        .map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(" ")).join(" | ")}`));
      expect(found, what).toEqual([]);
    };
    await page.goto(rowLink(io.state, "S2", REP));
    await ready(page);
    await settled(page);
    await expect(page.locator(".atlas-rec-mapline:visible")).toHaveText(/last GPS report/);
    await scan("the record at its own second, with the map line");
    // Tab from the slider: the hidden "Back to record" is passed over, Play comes next.
    const range = page.locator(".atlas-rec-range:visible");
    await range.focus();
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => document.activeElement?.dataset.key)).toBe("rec-play");
    await range.focus();
    await page.keyboard.press("PageUp");
    await scan("the map moved away, Back to record shown");
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => document.activeElement?.dataset.key)).toBe("rec-play");
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => document.activeElement?.dataset.key)).toBe("rec-to");
    await page.locator('[data-key="rec-evidence"]:visible').click();
    await scan("the record evidence");
    await page.keyboard.press("Escape");
    // A card over the ordinary page: an expired day.
    await go(page, rowLink(state("A"), "S2", r => r[0] === "2026-11-24" && r[2] === "T1"));
    await settled(page);
    expect((await rec(page)).card).toBe("day_not_in_replay");
    await scan("a card");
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
