// A departure's link from the Stops page to its stop record in Replay, and
// back (Service Atlas P2, F3; handoff section 22), behind the switch
// window.OITD_ATLAS_LINKS (off on both pages).
//
// The stop and record files come from the four fixture states that E's build
// wrote (tests/site/fixture-records/; tests/record_fixture.py), served in place
// of the site's own with the headers GitHub Pages sends. The kept site fixture
// (tests/site/fixture/) is older: its stop files have no stop position and no
// mark, which is the case of a legacy row.
//
// What these hold:
//   - the switch off: the Stops page as before, and nothing of the reader asked for
//   - the picked departure has one ordinary link, made by the reader's
//     stopsLink from the published row and the stop's ID; no column of
//     buttons; nothing of the replay, the terrain or the 3D model is read
//   - no link for a row that has no record: a legacy file, a missing mark, a
//     day the index does not mark, a mark of another version, another stop's file
//   - the trip action keeps its own window: a departure of an older day can be
//     picked for its record, and says that its trip table is not kept
//   - the address keeps the stop, the route and the departure through a deep
//     link, a reload, Back and Forward; a new stop leaves the old departure
//   - Stops to Replay and back: the record opens on the flat map at its own
//     second; Back comes to the same departure, at the same place, with the
//     keyboard on the link; Forward opens the record again
//   - untimed records, an expired day, a changed record, repeated stops,
//     damaged addresses (#%), keyboard and touch, the accessibility scan
//   - the corrections of handoff section 23: a new stop retires the link of
//     the stop before at once (a press, a copy or a new tab cannot open it);
//     the address always names the stop with its departure, so Back to a
//     step that began without one comes to it; a reader that cannot be loaded
//     withholds the link and never changes the departure asked for; an
//     unlisted departure is not replaced; the service day beside the link;
//     the Replay opening's status line, its time limit and Try again
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {expect, expectClean, settle, test} from "./fixtures.mjs";
import {stopsLink} from "../../site/atlas/record-reader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const STATES = path.join(here, "fixture-records");
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const phone = info => info.project.name.startsWith("phone");

// A state's files by name (replay/<file>, stops/<file>), as bytes; `edit(files)` may change them.
function state(name, edit = null) {
  const files = {};
  for (const dir of ["replay", "stops"]) {
    for (const f of fs.readdirSync(path.join(STATES, name, "views", dir))) files[`${dir}/${f}`] = fs.readFileSync(path.join(STATES, name, "views", dir, f));
  }
  if (edit) edit(files);
  return files;
}
const json = (files, name) => JSON.parse(files[name]);
const put = (files, name, value) => { files[name] = Buffer.from(JSON.stringify(value)); };
// A day's trip table, as views/trips/<day>.json has it, from the day's records (the Stops page's "Follow a trip").
function tripsOf(files, day) {
  const recs = files[`replay/${day}.records.json`];
  if (!recs) return null;
  const r = JSON.parse(recs), hm = s => `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}`;
  const trips = Object.fromEntries(Object.entries(r.by_trip).map(([trip, stops]) => [trip, stops.map(x => [x[0], x[1], true, hm(x[3]), x[4] == null ? null : hm(x[4]), hm(x[3]), x[4] == null ? null : hm(x[4]), "own"])]));
  return Buffer.from(JSON.stringify({service_date: day, columns: ["stop_sequence", "stop_id", "is_timepoint", "scheduled_arrival", "arrival", "scheduled_departure", "departure", "report_source"],
    trips, stop_names: Object.fromEntries(Object.entries(r.stops).map(([id, s]) => [id, s.name]))}));
}
// Serve the Stops files of `io.stops` and the replay files of `io.replay` (each a state's files) in place of the site's.
async function serve(page, io) {
  io.log = [];
  await page.route(/\/data\/views\/(replay|stops|trips)\/[^/?]+\.json(\?.*)?$/, async route => {
    const url = new URL(route.request().url()), name = url.pathname.split("/data/views/")[1];
    io.log.push(name);
    const body = name.startsWith("trips/") ? tripsOf(io.trips ?? io.replay, name.slice(6, 16)) : (name.startsWith("stops/") ? io.stops : io.replay)[name];
    if (!body) return route.fulfill({status: 404, body: ""});
    return route.fulfill({body, contentType: "application/json", headers: {"cache-control": "public, max-age=600", date: new Date().toUTCString(), etag: `"${sha(body).slice(0, 16)}"`}});
  });
}
// Both pages with the record switch on (or off), as a deploy that turns it on would serve them.
const switchOn = (page, on = true) => page.route(/\/(stops|replay)\.html(\?.*)?$/, async route => {
  const response = await route.fetch(), html = await response.text();
  // Whatever the committed default is (F4), each test sets the state it is about, so both states are always tested.
  expect(html).toMatch(/window\.OITD_ATLAS_LINKS = (true|false);/);
  await route.fulfill({response, body: html.replace(/window\.OITD_ATLAS_LINKS = (true|false);/, `window.OITD_ATLAS_LINKS = ${on};`)});
});
// The link that the Stops page should make for a row of a state's stop file, as a path from the page.
function expected(files, stop, pick) {
  const row = json(files, `stops/${stop}.json`).rows.find(pick);
  if (!row) throw new Error(`no row at ${stop}`);
  const u = new URL(stopsLink("http://x/replay.html", stop, row));
  return `replay.html${u.search}${u.hash}`;
}
const ROW = (day, trip, seq = 3) => r => r[0] === day && r[2] === trip && r[7] === seq;
const pick = page => page.locator("#trip-pick");
const link = page => page.locator("#record-link");
const st = page => page.evaluate(() => document.querySelector(".atlas-root")?.atlas?.state() ?? null);
async function recordShown(page) {
  await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 60_000});
  await expect.poll(async () => (await st(page))?.record?.busy, {timeout: 20_000}).toBe(false);
}
// The Stops page at a stop, every cell run.
async function stops(page, address) {
  await page.goto(address);
  await settle(page);
}
// Requests that rendering Stops must never make: the replay's files, the terrain, the 3D model.
const HEAVY = /\/data\/views\/replay\/|\/vendor\/(three|atlas-relief|atlas-terrain)|\.glb(\?|$)|\.ktx2(\?|$)|\/atlas\/(atlas|scene|relief|host|record-view|record-nav)\.js/;
const atRest = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

test.describe("a departure's record from the Stops page (F3)", () => {
  test.setTimeout(90_000);

  test("switch off: the Stops page as before, and nothing of the reader is asked for", async ({page, problems}) => {
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page, false);
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await stops(page, "stops.html#S2");
    // Picker values name a trip, as before; no link line; no record code.
    const values = await pick(page).locator("option").evaluateAll(os => os.map(o => o.value));
    expect(values.length).toBe(8);
    for (const v of values) expect(v).toMatch(/^\d{4}-\d{2}-\d{2}\|T\d$/);
    await expect(page.locator(".record-line")).toHaveCount(0);
    await expect(page.locator('a[href^="replay.html?rec="]')).toHaveCount(0);
    await pick(page).selectOption({index: 2});
    await settle(page);
    // The address is the stop alone; nothing under atlas/ or of the replay was read.
    expect(new URL(page.url()).search).toBe("");
    expect(asked.filter(u => /\/atlas\//.test(u) || HEAVY.test(u))).toEqual([]);
    await expectClean(page, problems);
  });

  test("switch on, legacy stop files (no stop position, no mark): no link, and the picker names a trip as before", async ({page, problems}) => {
    await switchOn(page);
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await stops(page, "stops.html#178409");
    const values = await pick(page).locator("option").evaluateAll(os => os.map(o => o.value));
    expect(values.length).toBeGreaterThan(0);
    for (const v of values) expect(v).toMatch(/^\d{4}-\d{2}-\d{2}\|[^|]+$/);
    await expect(link(page)).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("dep")).toBeNull();
    expect(asked.filter(u => HEAVY.test(u))).toEqual([]);
    await expectClean(page, problems);
  });

  test("the picked departure has one ordinary link, made from the published row; nothing of the replay is read", async ({page, problems}, info) => {
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await stops(page, "stops.html#S2");
    // One departure per option: its day, trip and stop position. Newest first, as before.
    const values = await pick(page).locator("option").evaluateAll(os => os.map(o => o.value));
    expect(values).toEqual(["2026-11-25|T4|3", "2026-11-25|T3|3", "2026-11-25|T2|3", "2026-11-25|T1|3", "2026-11-24|T4|3", "2026-11-24|T3|3", "2026-11-24|T2|3", "2026-11-24|T1|3"]);
    // One link on the page, under the picker, for the departure picked; a plain <a> that can be copied or opened in a new tab.
    await expect(page.locator('a[href^="replay.html?rec="]')).toHaveCount(1);
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-25", "T4")));
    // The service day beside the action, in the visible name and at the start of the accessible one (section 23).
    await expect(link(page)).toHaveText("View record in Replay · Nov 25 →");
    await expect(link(page)).toHaveAccessibleName("View record in Replay · Nov 25: the 7:08 AM departure on November 25, 2026, Route R1, trip T4");
    await expect(page.locator("label[for=trip-pick]")).toHaveText("Pick a departure");
    expect(await link(page).evaluate(a => [a.tagName, a.target, a.getAttribute("role")])).toEqual(["A", "", null]);
    // 44 pixels to touch.
    expect((await link(page).boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Another departure: the link follows it; the address keeps it.
    await pick(page).selectOption("2026-11-24|T3|3");
    await settle(page);
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-24", "T3")));
    expect(new URL(page.url()).searchParams.get("dep")).toBe("2026-11-24~T3~3");
    // The same trip on another day: the time, route and trip read the same; the day beside the link does not.
    await pick(page).selectOption("2026-11-25|T3|3");
    await settle(page);
    await expect(link(page)).toHaveText("View record in Replay · Nov 25 →");
    await pick(page).selectOption("2026-11-24|T3|3");
    await settle(page);
    await expect(link(page)).toHaveText("View record in Replay · Nov 24 →");
    // No column of buttons: the departures table has no record link, and its trip buttons are as before.
    await page.locator("details.more > summary").click();
    const table = page.locator("details.more table");
    await expect(table.locator("a")).toHaveCount(0);
    await expect(table.locator("button.follow-trip")).toHaveCount(8);
    // The instruction under the table names the picker by its label.
    await expect(page.locator("details.more p.note", {hasText: "A trip number that is a button"})).toContainText('under "Pick a departure"');
    // Rendering Stops read none of the replay's files, the terrain or the 3D model.
    expect(asked.filter(u => HEAVY.test(u))).toEqual([]);
    expect(io.log.filter(n => n.startsWith("replay/"))).toEqual([]);
    // A modified click (a new tab) leaves this tab as it is.
    if (!phone(info)) {
      const [tab] = await Promise.all([page.context().waitForEvent("page"), link(page).click({modifiers: ["ControlOrMeta"]})]);
      await tab.close();
      expect(new URL(page.url()).pathname).toMatch(/stops\.html$/);
    }
    await expectClean(page, problems);
  });

  test("no link for a row that has no record: a missing mark, an unmarked day, another version, another stop's file, another shape", async ({page, problems}) => {
    test.setTimeout(150_000);
    await switchOn(page);
    const cases = [
      ["a row without its mark", f => { const s = json(f, "stops/S2.json"); s.rows[7] = s.rows[7].slice(0, 8); put(f, "stops/S2.json", s); }, "2026-11-25|T4|3"],
      ["a day the index does not mark", f => { const i = json(f, "stops/index.json"); i.mark.days = ["2026-11-24"]; put(f, "stops/index.json", i); }, "2026-11-25|T4|3"],
      ["a mark that is not 8 hex", f => { const s = json(f, "stops/S2.json"); s.rows[7][8] = "XYZ12345"; put(f, "stops/S2.json", s); }, "2026-11-25|T4|3"],
      ["a mark of another version", f => { const i = json(f, "stops/index.json"); i.mark.version = "s2"; put(f, "stops/index.json", i); }, "2026-11-25|T4|3"],
      ["another stop's file", f => { const s = json(f, "stops/S2.json"); s.stop_id = "S3"; put(f, "stops/S2.json", s); }, "2026-11-25|T4|3"],
      ["columns of another shape", f => { const i = json(f, "stops/index.json"); i.columns = [...i.columns.slice(0, 7), "mark", "stop_sequence"]; put(f, "stops/index.json", i); }, null],
    ];
    for (const [what, edit, first] of cases) {
      const io = {stops: state("A", edit), replay: state("A")};
      await page.unroute(/\/data\/views\//);
      await serve(page, io);
      await stops(page, `stops.html?case=${encodeURIComponent(what)}#S2`);
      if (first) await expect(pick(page), what).toHaveValue(first);
      await expect(link(page), what).toHaveCount(0);
      // The departure keeps its trip action: its trip table is there.
      if (first) await expect(page.locator("table caption", {hasText: /^Trip T4 on November 25, 2026/})).toBeAttached();
    }
    await expectClean(page, problems);
  });

  test("the trip action keeps its window: an older day can be picked for its record, and its trip table is said not to be kept", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    // Seven later days with no departures at this stop: the trip tables now cover only November 25.
    const later = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"];
    // And November 24's T1 at S2 with a mark that is not one (not 8 hex digits): it has no record, so it is not offered.
    const io = {stops: state("A", f => {
      const i = json(f, "stops/index.json"); i.days = [...i.days, ...later]; put(f, "stops/index.json", i);
      const s = json(f, "stops/S2.json"); s.rows.find(ROW("2026-11-24", "T1"))[8] = "XYZ12345"; put(f, "stops/S2.json", s);
    }), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html#S2");
    const values = await pick(page).locator("option").evaluateAll(os => os.map(o => o.value));
    expect(values).toEqual(["2026-11-25|T4|3", "2026-11-25|T3|3", "2026-11-25|T2|3", "2026-11-25|T1|3", "2026-11-24|T4|3", "2026-11-24|T3|3", "2026-11-24|T2|3"]);
    await pick(page).selectOption("2026-11-24|T2|3");
    await settle(page);
    await expect(page.locator(".trip-window")).toHaveText("Stop-by-stop trip tables cover the last 7 days.");
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-24", "T2")));
    expect(io.log).not.toContain("trips/2026-11-24.json");
    // The table's trip buttons keep the window: November 24 has none.
    await page.locator("details.more > summary").click();
    await expect(page.locator("details.more table button.follow-trip")).toHaveCount(4);
    // A departure of November 25: its trip table and its record.
    await pick(page).selectOption("2026-11-25|T2|3");
    await settle(page);
    await expect(page.locator("table caption", {hasText: /^Trip T2 on November 25, 2026/})).toBeAttached();
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-25", "T2")));
    await expectClean(page, problems);
  });

  test("the address keeps the stop, the route and the departure: a deep link, a reload, Back and Forward; a new stop leaves them", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    // Two routes at S2 and at S3, so that the route chips show at both: T4 runs as route R2 here.
    const io = {stops: state("A", f => { for (const stop of ["S2", "S3"]) { const s = json(f, `stops/${stop}.json`); for (const r of s.rows) if (r[2] === "T4") r[1] = "R2"; put(f, `stops/${stop}.json`, s); } }), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html?route=R1&dep=2026-11-24~T3~3#S2");
    const chips = page.getByRole("group", {name: "Show the departures of"});
    await expect(chips.getByRole("button", {name: "Route R1"})).toHaveAttribute("aria-pressed", "true");
    await expect(pick(page)).toHaveValue("2026-11-24|T3|3");
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-24", "T3")));
    // A reload: the same.
    await page.reload();
    await settle(page);
    await expect(chips.getByRole("button", {name: "Route R1"})).toHaveAttribute("aria-pressed", "true");
    await expect(pick(page)).toHaveValue("2026-11-24|T3|3");
    // Picks replace the step they are on: Back still leaves the page.
    await pick(page).selectOption("2026-11-25|T1|3");
    await settle(page);
    expect([new URL(page.url()).searchParams.get("dep"), new URL(page.url()).searchParams.get("route"), new URL(page.url()).hash]).toEqual(["2026-11-25~T1~3", "R1", "#S2"]);
    // Another stop from the directory (a new step): it leaves the route and the departure of S2.
    await page.evaluate(() => { location.hash = "#S3"; });
    await settle(page);
    // The address names S3's own departure (its newest), and no route.
    expect([new URL(page.url()).searchParams.get("dep"), new URL(page.url()).searchParams.get("route")]).toEqual(["2026-11-25~T4~4", null]);
    await expect(pick(page)).toHaveValue("2026-11-25|T4|4");
    // S3 has route R1 too: the filter picked at S2 is not carried over.
    await expect(chips.getByRole("button", {name: "All routes"})).toHaveAttribute("aria-pressed", "true");
    // Back: S2, its route and its departure.
    await page.goBack();
    await settle(page);
    await expect(pick(page)).toHaveValue("2026-11-25|T1|3");
    await expect(chips.getByRole("button", {name: "Route R1"})).toHaveAttribute("aria-pressed", "true");
    // Forward: S3, as it was.
    await page.goForward();
    await settle(page);
    expect(new URL(page.url()).hash).toBe("#S3");
    expect(new URL(page.url()).searchParams.get("dep")).toBe("2026-11-25~T4~4");
    // A route the stop does not have: all routes, and the address says it. A
    // departure that is not a row: no other departure is put in its place
    // (section 23); the address keeps it.
    await stops(page, "stops.html?route=R9&dep=2026-11-24~T9~3#S2");
    await expect(chips.getByRole("button", {name: "All routes"})).toHaveAttribute("aria-pressed", "true");
    await expect(pick(page)).toHaveValue("");
    await expect(link(page)).toHaveCount(0);
    expect([new URL(page.url()).searchParams.get("dep"), new URL(page.url()).searchParams.get("route")]).toEqual(["2026-11-24~T9~3", null]);
    await expectClean(page, problems);
  });

  test("damaged addresses: #%, a malformed departure, keys twice, an old stop link", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    // Addresses that name no stop: the first stop of the list, and the page runs; the address then names it (section 23).
    for (const address of ["stops.html#%", "stops.html#%E0%A4%A", "stops.html#S9"]) {
      await stops(page, address);
      await expect(pick(page), address).toBeVisible();
      expect(new URL(page.url()).hash, address).toBe("#S3");
      expect(await page.locator(".observablehq--error").count(), address).toBe(0);
    }
    // Departures that are not whole, or not a row of S2: the newest departure, and its own link.
    for (const address of ["stops.html?dep=%#S2", "stops.html?dep=2026-13-40~T1~3#S2", "stops.html?dep=2026-11-24~T1#S2", "stops.html?dep=2026-11-24~T1~x#S2",
      "stops.html?route=%E0#S2", "stops.html#S2", "stops.html#S%32"]) {
      await stops(page, address);
      await expect(pick(page), address).toHaveValue("2026-11-25|T4|3");
      await expect(link(page), address).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-25", "T4")));
      expect(new URL(page.url()).searchParams.get("dep"), address).toBe("2026-11-25~T4~3");
      expect(await page.locator(".observablehq--error").count(), address).toBe(0);
    }
    // The first value of a key twice, as the reader reads it.
    await stops(page, "stops.html?dep=2026-11-24~T1~3&dep=2026-11-25~T2~3#S2");
    await expect(pick(page)).toHaveValue("2026-11-24|T1|3");
    await expectClean(page, problems);
  });

  test("Stops to Replay and back: the record on the flat map at its own second; Back to the same departure, place and keyboard focus; Forward again", async ({page, problems}, info) => {
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html#S2");
    await pick(page).selectOption("2026-11-24|T3|3");
    await settle(page);
    // Somewhere in the page, as a reader would stand.
    // The link is on the screen: a press on one that is not makes the test's browser scroll first.
    await link(page).evaluate(n => n.scrollIntoView({block: "start"}));
    const y = await page.evaluate(() => Math.round(scrollY));
    expect(y).toBeGreaterThan(0);
    const href = await link(page).getAttribute("href");
    // By keyboard on a desk, by touch on a phone.
    if (phone(info)) await link(page).tap(); else { await link(page).focus(); await page.keyboard.press("Enter"); }
    await page.waitForURL(/replay\.html\?rec=/);
    await recordShown(page);
    const s = await st(page);
    expect([s.kind, s.mode, s.record.shown.date, s.record.shown.trip, s.record.shown.seq, s.record.shown.stop, s.second]).toEqual(["flat", "record", "2026-11-24", "T3", 3, "S2", s.record.shown.timed]);
    await expect(page.locator(".atlas-rec h1")).toHaveText("Midway Mall");
    await expect(page.locator(".atlas-rec-status")).toContainText("Late");
    expect(page.url()).toContain(href.replace(/#.*/, ""));
    // Back: the Stops page, the same departure, the page where it stood, and the keyboard on the link.
    await page.goBack();
    await page.waitForURL(/stops\.html/);
    await settle(page);
    await expect(pick(page)).toHaveValue("2026-11-24|T3|3");
    await expect(link(page)).toBeFocused();
    await expect(link(page)).toBeInViewport();
    expect(Math.abs(await page.evaluate(() => scrollY) - y)).toBeLessThanOrEqual(2);
    expect(new URL(page.url()).searchParams.get("dep")).toBe("2026-11-24~T3~3");
    // Forward: the same record again.
    await page.goForward();
    await page.waitForURL(/replay\.html\?rec=/);
    await recordShown(page);
    expect((await st(page)).record.shown.trip).toBe("T3");
    // Back once more, then a reload: the departure stays; a reload is not a return, so the focus is the page's own.
    await page.goBack();
    await page.waitForURL(/stops\.html/);
    await settle(page);
    await expect(link(page)).toBeFocused();
    await page.reload();
    await settle(page);
    await expect(pick(page)).toHaveValue("2026-11-24|T3|3");
    await expect(link(page)).not.toBeFocused();
    await expectClean(page, problems);
  });

  test("an untimed departure: the link says so, and Replay shows the record as scheduled, not timed", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html?dep=2026-11-24~T4~3#S2");
    await expect(link(page)).toHaveAccessibleName(/, untimed$/);
    if (phone(info)) await link(page).tap(); else await link(page).click();
    await page.waitForURL(/replay\.html\?rec=/);
    await recordShown(page);
    await expect(page.locator(".atlas-rec-when")).toHaveText("SCHEDULED  ·  NOT TIMED");
    await expect(page.locator(".atlas-rec-status")).toContainText("Untimed");
    await page.goBack();
    await page.waitForURL(/stops\.html/);
    await settle(page);
    await expect(link(page)).toBeFocused();
    await expectClean(page, problems);
  });

  test("a day that left the replay and a record built again: Replay refuses, never another record; Back returns to the departure", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    // Stops files of the day before (A), the replay one day later (B): November 24 has left it.
    const io = {stops: state("A"), replay: state("B"), trips: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html?dep=2026-11-24~T1~3#S2");
    await link(page).click();
    await page.waitForURL(/replay\.html\?rec=/);
    await recordShown(page);
    expect([(await st(page)).record.card, (await st(page)).record.shown]).toEqual(["day_not_in_replay", null]);
    await page.goBack();
    await page.waitForURL(/stops\.html/);
    await settle(page);
    await expect(pick(page)).toHaveValue("2026-11-24|T1|3");
    await expect(link(page)).toBeFocused();
    // Stops files of B, the replay rebuilt (B-replace: trip T2's stop 3 has another bus): refused as changed.
    io.stops = state("B");
    io.replay = state("B-replace");
    io.trips = state("B");
    await stops(page, "stops.html?dep=2026-11-25~T2~3#S2");
    await link(page).click();
    await page.waitForURL(/replay\.html\?rec=/);
    await recordShown(page);
    expect([(await st(page)).record.card, (await st(page)).record.shown]).toEqual(["record_changed", null]);
    await page.goBack();
    await page.waitForURL(/stops\.html/);
    await settle(page);
    await expect(link(page)).toBeFocused();
    await expectClean(page, problems);
  });

  test("a stop that a trip passes twice: two departures, two links, each to its own stop position", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    // T1 of November 25 passes S2 again at stop position 5, five minutes later (a loop).
    const io = {stops: state("A", f => {
      const s = json(f, "stops/S2.json"), r = s.rows.find(ROW("2026-11-25", "T1"));
      s.rows.push(["2026-11-25", "R1", "T1", "06:13", 0.5, "on_time", "own", 5, "0123abcd"]);
      s.rows.sort((a, b) => (a[0] + a[3]).localeCompare(b[0] + b[3]));
      put(f, "stops/S2.json", s);
      expect(r).toBeTruthy();
    }), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html#S2");
    const values = await pick(page).locator("option").evaluateAll(os => os.map(o => o.value));
    expect(values.filter(v => v.startsWith("2026-11-25|T1|"))).toEqual(["2026-11-25|T1|5", "2026-11-25|T1|3"]);
    await pick(page).selectOption("2026-11-25|T1|5");
    await settle(page);
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-25", "T1", 5)));
    expect(await link(page).getAttribute("href")).toContain("rec=2026-11-25~T1~5&");
    await pick(page).selectOption("2026-11-25|T1|3");
    await settle(page);
    expect(await link(page).getAttribute("href")).toContain("rec=2026-11-25~T1~3&");
    // A trip button in the table picks the row it stands on, not the trip's other visit.
    await page.locator("details.more > summary").click();
    const rows = page.locator("details.more table tbody tr", {hasText: "6:13 AM"});
    await rows.locator("button.follow-trip").click();
    await expect(pick(page)).toHaveValue("2026-11-25|T1|5");
    await expectClean(page, problems);
  });

  test("keyboard: picker, link, Replay and back, with a visible focus ring; the accessibility scan with the link", async ({page, problems}, info) => {
    test.skip(phone(info), "the keyboard path is a desk's");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html#S2");
    await pick(page).focus();
    await page.keyboard.press("ArrowDown");
    await settle(page);
    await expect(pick(page)).toHaveValue("2026-11-25|T3|3");
    await pick(page).focus();
    await page.keyboard.press("Tab");
    await expect(link(page)).toBeFocused();
    const ring = await link(page).evaluate(a => { const s = getComputedStyle(a); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0; });
    expect(ring).toBe(true);
    await page.addScriptTag({content: axeSource});
    const found = await page.evaluate(async () => (await window.axe.run(document.querySelector(".slot-picker:has(#trip-pick)") ?? document.body, {runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]})).violations
      .map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(" ")).join(" | ")}`));
    expect(found).toEqual([]);
    await page.keyboard.press("Enter");
    await page.waitForURL(/replay\.html\?rec=/);
    await recordShown(page);
    await page.goBack();
    await page.waitForURL(/stops\.html/);
    await settle(page);
    await expect(link(page)).toBeFocused();
    await atRest(page);
    await expectClean(page, problems);
  });

  test("Replay, a record's address: no frame of the ordinary page before the view; story addresses and the switch off as before; a failed opening shows the page again", async ({page, problems}, info) => {
    test.skip(info.project.name.endsWith("dark"), "one theme per window type is enough");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    // Every frame from the first: is the ordinary page's heading on screen, and is the view there yet?
    await page.addInitScript(() => {
      const log = window.__frames = [];
      const tick = () => {
        const head = document.querySelector("h1.stop-page"), root = document.querySelector(".atlas-root");
        const seen = head && head.getBoundingClientRect().height > 0 && getComputedStyle(head).visibility !== "hidden" && !(root && getComputedStyle(root).position === "fixed");
        log.push({seen: !!seen, view: !!root, pending: document.documentElement.classList.contains("atlas-record-pending")});
        if (log.length < 600) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await switchOn(page);
    const link = expected(io.stops, "S2", ROW("2026-11-25", "T2"));
    await page.goto(link);
    await recordShown(page);
    const frames = await page.evaluate(() => window.__frames);
    expect(frames.filter(f => f.seen && !f.view)).toEqual([]);
    expect(frames.some(f => f.view)).toBe(true);
    // Street map: the ordinary page, in sight.
    await page.locator(".atlas-rec-region, .atlas-actions a, .atlas-actions button").filter({hasText: /Street map/}).first().click();
    await expect(page.locator("h1.stop-page")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.classList.contains("atlas-record-pending"))).toBe(false);
    // A story's address with the switch on: as before, the class is never set.
    await page.goto("replay.html?story=2026-12-14-1155179");
    await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 60_000});
    expect((await page.evaluate(() => window.__frames)).some(f => f.pending)).toBe(false);
    await expectClean(page, problems);
  });

  test("Replay, a record's address: the switch off never hides the page; the view's code failing shows the page again with its line", async ({page, problems}, info) => {
    test.skip(phone(info) || info.project.name.endsWith("dark"), "one window type is enough");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    const link = expected(io.stops, "S2", ROW("2026-11-25", "T2"));
    await switchOn(page, false);
    await page.goto(link);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("h1.stop-page")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.classList.contains("atlas-record-pending"))).toBe(false);
    await page.unroute(/\/(stops|replay)\.html(\?.*)?$/);
    await switchOn(page);
    // The view's code cannot be loaded.
    await page.route(/\/atlas\/host\.js(\?.*)?$/, route => route.abort("internetdisconnected"));
    // A new page (the same address with "#" would be a jump within the page that is open).
    await page.goto("about:blank");
    await page.goto(link);
    await expect(page.locator("h1.stop-page")).toBeVisible({timeout: 15_000});
    expect(await page.evaluate(() => document.documentElement.classList.contains("atlas-record-pending"))).toBe(false);
    await expect(page.locator("#atlas-help")).toContainText("couldn't load");
    // The failure itself is the case under test: its console lines are expected.
    problems.length = 0;
    await expectClean(page, problems);
  });

  // --- Handoff section 23: the three corrections, and the opening's status line ---

  // A stop file held until `release()`; registered after serve(), so it runs first.
  const hold = async (page, stop) => {
    let release;
    const held = new Promise(r => { release = r; });
    const re = new RegExp(`/data/views/stops/${stop}\\.json(\\?.*)?$`);
    await page.route(re, async route => { await held; await route.fallback().catch(() => {}); });
    return {release, re};
  };
  // Another stop, as a reader picks it: the stop picker on a phone; on a desk (where that picker is hidden) the directory.
  const pickStop = async (page, id) => {
    if (await page.locator("#stop-pick").isVisible()) await page.locator("#stop-pick").selectOption(id);
    else await page.locator(`.dir-link[href="#${id}"]`).click();
  };
  const address = page => { const u = new URL(page.url()); return {dep: u.searchParams.get("dep"), route: u.searchParams.get("route"), hash: u.hash}; };

  test("a new stop on its way: the link of the stop before goes at once, and a press where it stood opens nothing; rapid changes end on the last stop", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html?dep=2026-11-24~T3~3#S2");
    await expect(link(page)).toHaveAttribute("href", /&stop=S2&/);
    // S3's file is held: the new stop is on its way.
    const s3 = await hold(page, "S3");
    const readS2 = () => io.log.filter(n => n === "stops/S2.json").length, before = readS2();
    await pickStop(page, "S3");
    // At once: no link to S2's record anywhere in the page (nothing to press,
    // copy or open in a new tab), the departure picker disabled, and a line.
    await expect(page.locator('a[href*="stop=S2"]')).toHaveCount(0);
    await expect(pick(page)).toBeDisabled();
    // A1: the one loading line is by the stop control; the departure line is empty.
    await expect(page.locator("#stop-status")).toHaveText("Loading departures…");
    await expect(page.locator(".record-line")).toHaveText("");
    // A press where the link stood opens nothing.
    const line = page.locator(".record-line");
    if (phone(info)) await line.tap({position: {x: 12, y: 20}}); else await line.click({position: {x: 12, y: 20}});
    await page.waitForTimeout(400);
    expect(new URL(page.url()).pathname).toMatch(/stops\.html$/);
    expect(address(page).hash).toBe("#S3");
    s3.release();
    await settle(page);
    // The stop before is not drawn again on the way (its file is not read again).
    expect(readS2()).toBe(before);
    await expect(pick(page)).toBeEnabled();
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S3", ROW("2026-11-25", "T4", 4)));
    expect(address(page)).toEqual({dep: "2026-11-25~T4~4", route: null, hash: "#S3"});
    // Rapid changes: S0 is held, then S2 is picked before S0 arrives. S2's
    // picker and link come; S0's late file changes nothing.
    const s0 = await hold(page, "S0");
    await pickStop(page, "S0");
    await expect(page.locator('a[href*="stop=S3"]')).toHaveCount(0);
    await pickStop(page, "S2");
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-25", "T4")));
    s0.release();
    await settle(page);
    await expect(page.locator("#stop-pick")).toHaveValue("S2");
    await expect(link(page)).toHaveAttribute("href", /&stop=S2&/);
    await expect(page.locator('a[href*="rec="]')).toHaveCount(1);
    expect(address(page)).toEqual({dep: "2026-11-25~T4~3", route: null, hash: "#S2"});
    // A link drawn for a stop that is no longer the one picked (as a drawing
    // that raced a pick would leave it) is never followed: a press takes it away.
    await page.locator("#stop-pick").evaluate(sel => { sel.value = "S0"; });
    await link(page).evaluate(a => a.click());
    await page.waitForTimeout(400);
    expect(new URL(page.url()).pathname).toMatch(/stops\.html$/);
    await expect(link(page)).toHaveCount(0);
    await expectClean(page, problems);
  });

  test("a new stop on its way: Back before it arrives comes to the stop before and its departure; a stop file that cannot be read says so and keeps the departure asked for", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html?dep=2026-11-24~T3~3#S2");
    // A new step to S3 from the directory, held; Back before S3 arrives.
    const s3 = await hold(page, "S3");
    await page.locator('.dir-link[href="#S3"]').click();
    await expect(page.locator('a[href*="stop=S2"]')).toHaveCount(0);
    await page.goBack();
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-24", "T3")));
    await expect(pick(page)).toHaveValue("2026-11-24|T3|3");
    s3.release();
    await settle(page);
    await expect(page.locator("#stop-pick")).toHaveValue("S2");
    await expect(link(page)).toHaveAttribute("href", /&stop=S2&/);
    expect(address(page)).toEqual({dep: "2026-11-24~T3~3", route: null, hash: "#S2"});
    await page.unroute(s3.re);
    // A stop file that cannot be read (no network): said, with Try again; no
    // link; the address keeps the departure it asked for.
    const gone = /\/data\/views\/stops\/S2\.json(\?.*)?$/;
    await page.route(gone, route => route.abort("internetdisconnected"));
    await page.goto("about:blank");
    await stops(page, "stops.html?dep=2026-11-24~T3~3#S2");
    const failed = page.locator(".load-failed", {hasText: "This stop's departures couldn't load"});
    await expect(failed).toBeVisible();
    await expect(page.locator('a[href*="rec="]')).toHaveCount(0);
    expect(address(page)).toEqual({dep: "2026-11-24~T3~3", route: null, hash: "#S2"});
    // The network back: Try again comes to that departure.
    await page.unroute(gone);
    await Promise.all([page.waitForEvent("load"), failed.getByRole("button", {name: "Try again"}).click()]);
    await settle(page);
    await expect(pick(page)).toHaveValue("2026-11-24|T3|3");
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-24", "T3")));
    // The failed reads are the case under test: their console lines are expected.
    problems.length = 0;
    await expectClean(page, problems);
  });

  test("an address that names no stop: the stop is written with the departure, and Back, Forward and a reload come to it", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    // No stop in the address: the first stop (S3), named with its newest departure.
    await stops(page, "stops.html");
    expect(address(page)).toEqual({dep: "2026-11-25~T4~4", route: null, hash: "#S3"});
    await pick(page).selectOption("2026-11-24|T2|4");
    await settle(page);
    expect(address(page)).toEqual({dep: "2026-11-24~T2~4", route: null, hash: "#S3"});
    // Another stop from the directory (a new step).
    await page.locator('.dir-link[href="#S2"]').click();
    await settle(page);
    await expect(link(page)).toHaveAttribute("href", /&stop=S2&/);
    // Back: S3 and its departure, in the pickers, the link and the address.
    await page.goBack();
    await settle(page);
    await expect(page.locator("#stop-pick")).toHaveValue("S3");
    await expect(pick(page)).toHaveValue("2026-11-24|T2|4");
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S3", ROW("2026-11-24", "T2", 4)));
    expect(address(page)).toEqual({dep: "2026-11-24~T2~4", route: null, hash: "#S3"});
    // Forward: S2.
    await page.goForward();
    await settle(page);
    await expect(page.locator("#stop-pick")).toHaveValue("S2");
    await expect(link(page)).toHaveAttribute("href", /&stop=S2&/);
    // Back, then a reload: as Back.
    await page.goBack();
    await settle(page);
    await page.reload();
    await settle(page);
    await expect(page.locator("#stop-pick")).toHaveValue("S3");
    await expect(pick(page)).toHaveValue("2026-11-24|T2|4");
    // A damaged stop with a departure of the first stop: that stop, named, and the departure kept.
    await stops(page, "stops.html?dep=2026-11-24~T1~4#%");
    await expect(pick(page)).toHaveValue("2026-11-24|T1|4");
    expect(address(page)).toEqual({dep: "2026-11-24~T1~4", route: null, hash: "#S3"});
    // An address with a departure and no stop, written once: Back to it after another stop keeps that departure.
    await stops(page, "stops.html?dep=2026-11-24~T1~4");
    expect(address(page)).toEqual({dep: "2026-11-24~T1~4", route: null, hash: "#S3"});
    await page.locator('.dir-link[href="#S2"]').click();
    await settle(page);
    await page.goBack();
    await settle(page);
    await expect(page.locator("#stop-pick")).toHaveValue("S3");
    await expect(pick(page)).toHaveValue("2026-11-24|T1|4");
    expect(address(page)).toEqual({dep: "2026-11-24~T1~4", route: null, hash: "#S3"});
    // An address that loses its stop while the page is open (# alone): the first stop, as a fresh opening shows it.
    await stops(page, "stops.html#S2");
    await page.evaluate(() => { location.hash = ""; });
    await settle(page);
    await expect(page.locator("#stop-pick")).toHaveValue("S3");
    expect(address(page).hash).toBe("#S3");
    await expectClean(page, problems);
  });

  test("a reader that cannot be loaded never changes the departure asked for: the link is withheld, with Try again; an unlisted departure is not replaced", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    // Six later days: the trip tables cover November 25 on, so November 24 is listed for its record alone.
    const later = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"];
    const io = {stops: state("A", f => { const i = json(f, "stops/index.json"); i.days = [...i.days, ...later]; put(f, "stops/index.json", i); }), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    const reader = /\/atlas\/record-reader\.js(\?.*)?$/;
    await page.route(reader, route => route.abort("internetdisconnected"));
    await stops(page, "stops.html?dep=2026-11-24~T2~3#S2");
    // The departure asked for stays picked and named in the address; its link is withheld, and the line says why.
    await expect(pick(page)).toHaveValue("2026-11-24|T2|3");
    expect(address(page)).toEqual({dep: "2026-11-24~T2~3", route: null, hash: "#S2"});
    await expect(page.locator('a[href*="rec="]')).toHaveCount(0);
    const failed = page.locator(".record-line .load-failed");
    await expect(failed).toHaveText("The link to this record couldn't load. Try again");
    // The other older departures are listed too, as with the reader: by their day and mark.
    const values = await pick(page).locator("option").evaluateAll(os => os.map(o => o.value));
    expect(values.filter(v => v.startsWith("2026-11-24|"))).toEqual(["2026-11-24|T4|3", "2026-11-24|T3|3", "2026-11-24|T2|3", "2026-11-24|T1|3"]);
    // The reader back: Try again comes to the same departure, now with its link.
    await page.unroute(reader);
    await Promise.all([page.waitForEvent("load"), failed.getByRole("button", {name: "Try again"}).click()]);
    await settle(page);
    // The keyboard is on the link that came (EXTRA-V16).
    await expect(page.locator(".record-line a")).toBeFocused();
    await expect(pick(page)).toHaveValue("2026-11-24|T2|3");
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-24", "T2")));
    // A departure that the list does not have (a day that has left it): no
    // other departure is picked, the line says so, the address keeps it, and
    // no trip table holds space.
    await stops(page, "stops.html?dep=2026-11-20~T2~3#S2");
    await expect(pick(page)).toHaveValue("");
    await expect(pick(page).locator("option:checked")).toHaveText("No departure picked");
    await expect(page.locator(".record-line")).toHaveText("The departure in this address is not in this list.");
    await expect(page.locator('a[href*="rec="]')).toHaveCount(0);
    expect(address(page)).toEqual({dep: "2026-11-20~T2~3", route: null, hash: "#S2"});
    expect(await page.locator(".slot-trip").evaluate(e => e.getBoundingClientRect().height)).toBeLessThan(100);
    // Picking one: its link, and the address names it.
    await pick(page).selectOption("2026-11-25|T1|3");
    await settle(page);
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-25", "T1")));
    expect(address(page).dep).toBe("2026-11-25~T1~3");
    // The failed module load is the case under test: its console lines are expected.
    problems.length = 0;
    await expectClean(page, problems);
  });

  // --- Handoff section 24: a stop file that is delayed or cannot be read ---

  // Midway Mall (S2) served by two routes: R1 (the fixture's own rows, marked)
  // and R2 (two rows without a mark), so the page shows its route chips.
  const twoRoutes = files => {
    const f = json(files, "stops/S2.json");
    f.rows.push(["2026-11-24", "R2", "T8", "07:10", 9.5, "late", "own", 3, null], ["2026-11-25", "R2", "T9", "07:10", 0.5, "on_time", "own", 3, null]);
    put(files, "stops/S2.json", f);
  };
  // What the page shows of the picked stop, its route and its departure.
  const shownNow = page => page.evaluate(() => ({
    address: location.search + location.hash,
    route: document.querySelector(".route-chips [aria-pressed=true]")?.textContent ?? null,
    departure: document.querySelector("#trip-pick")?.value ?? null,
    link: document.querySelector("#record-link")?.getAttribute("href") ?? null,
    summary: document.querySelector(".slot-stop-summary")?.innerText ?? "",
    chart: document.querySelector(".slot-chart figcaption, .slot-chart .figure-note, .slot-chart p")?.innerText ?? "",
    chips: [...document.querySelectorAll(".route-chips button")].map(b => b.textContent),
  }));
  const NO_CLAIM = "No departure here has been timed";
  // What a reader sees of the stop's parts (innerText: Quarto keeps a hidden copy of each cell's code in the page).
  const seen = page => page.evaluate(() => [...document.querySelectorAll(".slot-chart, .slot-stop-summary, .slot-board, .slot-hours, .slot-stop-more, details.more")].map(e => e.innerText).join("\n"));
  const loadingLines = page => page.locator(".record-wait:visible");
  const waiting = page => page.evaluate(sel => [...document.querySelectorAll(sel)].map(e => ({hidden: getComputedStyle(e).visibility === "hidden", inert: e.inert, busy: e.getAttribute("aria-busy")})),
    ".slot-stop-summary, .slot-board, .slot-hours, .slot-stop-more, .slot-chart, .slot-trip, details.more");
  const PARTS = 7;

  test("a stop file that cannot be read keeps the route and the departure asked for and makes no timing claim; Try again gives what a clean opening gives", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {stops: state("A", twoRoutes), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    const asked = "stops.html?route=R1&dep=2026-11-24~T3~3#S2";
    // A clean opening, for comparison.
    await stops(page, asked);
    const clean = await shownNow(page);
    expect(clean.chips.length).toBe(3);
    expect(clean.route).not.toBe("All routes");
    expect(clean.address).toBe("?route=R1&dep=2026-11-24~T3~3#S2");
    expect(clean.link).toBe(expected(io.stops, "S2", ROW("2026-11-24", "T3")));
    // The same address, with the stop file unreadable.
    const gone = /\/data\/views\/stops\/S2\.json(\?.*)?$/;
    await page.route(gone, route => route.abort("internetdisconnected"));
    await page.goto("about:blank");
    await stops(page, asked);
    const failed = page.locator(".load-failed", {hasText: "This stop's departures couldn't load"});
    await expect(failed).toBeVisible();
    const broken = await shownNow(page);
    // The whole selection is kept: the route too, though no rows came to check it.
    expect(broken.address).toBe(clean.address);
    // No claim from a file that did not come: nothing says no departure was timed.
    expect(await seen(page)).not.toContain(NO_CLAIM);
    await expect(page.locator('a[href*="rec="]')).toHaveCount(0);
    // One failure message with Try again, not one per part.
    await expect(page.locator(".load-failed:visible")).toHaveCount(1);
    // The network back: Try again gives exactly what the clean opening gave.
    await page.unroute(gone);
    await Promise.all([page.waitForEvent("load"), failed.getByRole("button", {name: "Try again"}).click()]);
    await settle(page);
    expect(await shownNow(page)).toEqual(clean);
    // The failed reads are the case under test: their console lines are expected.
    problems.length = 0;
    await expectClean(page, problems);
  });

  test("a new stop on its way: the stop before's figures, route chips and tables are hidden in place and cannot be reached, with one loading line; shown again on its file, on a failure and on Back", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {stops: state("A", twoRoutes), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html?route=R1&dep=2026-11-24~T3~3#S2");
    const shown = await waiting(page);
    expect(shown.length).toBe(PARTS);
    expect(shown.every(w => !w.hidden && !w.inert)).toBe(true);
    const chartBox = await page.locator(".slot-chart").boundingBox();
    // S3's file is held; S3 is picked from the directory (a new step).
    const s3 = await hold(page, "S3");
    await page.locator('.dir-link[href="#S3"]').click();
    await expect.poll(() => waiting(page)).toEqual(Array(PARTS).fill({hidden: true, inert: true, busy: "true"}));
    // Nothing of Midway Mall can be read or reached: not a figure, not a route chip, not a link.
    for (const sel of [".slot-stop-summary", ".slot-chart", ".slot-board", ".slot-hours"]) expect(await page.locator(sel).innerText()).not.toContain("Midway Mall");
    expect(await page.locator(".route-chips button").evaluateAll(bs => bs.every(b => b.closest("[inert]") != null))).toBe(true);
    await expect(page.locator('a[href*="stop=S2"]')).toHaveCount(0);
    // One loading line; the layout keeps its place; the stop controls still work.
    await expect(loadingLines(page)).toHaveCount(1);
    await expect(loadingLines(page)).toHaveText("Loading departures…");
    expect((await page.locator(".slot-chart").boundingBox()).height).toBeCloseTo(chartBox.height, 0);
    expect(await page.locator(".slot-directory").evaluate(e => e.closest("[inert]") == null)).toBe(true);
    await expect(page.locator("#stop-pick")).toBeEnabled();
    // S3's file comes: its own figures, shown and reachable.
    s3.release();
    await settle(page);
    expect((await waiting(page)).every(w => !w.hidden && !w.inert && w.busy == null)).toBe(true);
    await expect(page.locator(".slot-stop-summary")).toContainText("Ferry Terminal");
    await expect(loadingLines(page)).toHaveCount(0);
    await expect(page.locator("[data-stop-wait]")).toHaveCount(0);
    // A stop whose file cannot be read: shown again at once, with the failure and no claim.
    const gone = /\/data\/views\/stops\/S0\.json(\?.*)?$/;
    await page.route(gone, route => route.abort("internetdisconnected"));
    await page.locator('.dir-link[href="#S0"]').click();
    await expect(page.locator(".load-failed", {hasText: "This stop's departures couldn't load"})).toBeVisible();
    await settle(page);
    await expect(page.locator("[data-stop-wait]")).toHaveCount(0);
    await expect(loadingLines(page)).toHaveCount(0);
    expect(await seen(page)).not.toContain(NO_CLAIM);
    await expect(page.locator(".slot-stop-summary")).not.toContainText("Ferry Terminal");
    // Back while a stop is on its way: Midway Mall held and picked, then Back
    // to Harbor Station (read again, now with the network): its own figures, shown; the late file changes nothing.
    await page.unroute(gone);
    const s2 = await hold(page, "S2");
    await page.locator('.dir-link[href="#S2"]').click();
    await expect(page.locator("[data-stop-wait]")).toHaveCount(PARTS);
    await page.goBack();
    await expect(page.locator("#stop-pick")).toHaveValue("S0");
    await settle(page);
    await expect(page.locator("[data-stop-wait]")).toHaveCount(0);
    await expect(page.locator(".slot-stop-summary")).toContainText("Harbor Station");
    s2.release();
    await settle(page);
    await expect(page.locator("#stop-pick")).toHaveValue("S0");
    await expect(page.locator("[data-stop-wait]")).toHaveCount(0);
    await expect(page.locator(".slot-stop-summary")).toContainText("Harbor Station");
    problems.length = 0;
    await expectClean(page, problems);
  });

  // --- A1 (handoff sections 25 and 26): one status by the stop control ---

  test("A1: while a stop loads, the departure picker shows no departure and one status by the stop control says so; on failure Try again is there, in reach; focus and address kept", async ({page, problems}, info) => {
    test.skip(phone(info) && info.project.name.endsWith("dark"), "one phone theme is enough");
    const io = {stops: state("A", twoRoutes), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await stops(page, "stops.html?route=R1&dep=2026-11-24~T3~3#S2");
    await expect(page.locator("#stop-status")).toHaveText("");
    // S3 held; picked as a reader picks it (the stop picker on a phone, the directory on a desk).
    const s3 = await hold(page, "S3");
    const control = phone(info) ? page.locator("#stop-pick") : page.locator('.dir-link[href="#S3"]');
    // A reader's pick leaves the keyboard on the stop picker (Playwright's selectOption does not focus it, so the test does).
    if (phone(info)) { await control.focus(); await control.selectOption("S3"); } else await control.click();
    // The disabled picker names no departure of the stop before, and no link stands under it.
    await expect(pick(page)).toBeDisabled();
    await expect(pick(page)).toHaveValue("");
    expect(await pick(page).evaluate(s => s.selectedIndex)).toBe(-1);
    await expect(page.locator(".record-line")).toHaveText("");
    // One status, in the stop card, between the stop control and the hidden summary; nothing moves.
    await expect(page.locator(".record-wait:visible")).toHaveCount(1);
    await expect(page.locator(".stop-card #stop-status")).toHaveText("Loading departures…");
    const statusBox = await page.locator("#stop-status > p").boundingBox(), summaryBox = await page.locator(".slot-stop-summary").boundingBox();
    expect(statusBox.y).toBeGreaterThanOrEqual(summaryBox.y - 1);
    expect(statusBox.y + statusBox.height).toBeLessThanOrEqual(summaryBox.y + summaryBox.height + 1);
    if (phone(info)) await expect(page.locator("#stop-pick")).toBeFocused();
    s3.release();
    await settle(page);
    await expect(page.locator("#stop-status")).toHaveText("");
    await expect(pick(page)).toBeEnabled();
    if (phone(info)) await expect(page.locator("#stop-pick")).toBeFocused();
    // A stop whose file cannot be read: one failure, with Try again by the stop control, reachable; the address keeps the stop.
    const gone = /\/data\/views\/stops\/S0\.json(\?.*)?$/;
    await page.route(gone, route => route.abort("internetdisconnected"));
    if (phone(info)) await page.locator("#stop-pick").selectOption("S0"); else await page.locator('.dir-link[href="#S0"]').click();
    const again = page.locator(".stop-card #stop-status .try-again");
    await expect(again).toBeVisible();
    await expect(page.locator(".load-failed:visible")).toHaveCount(1);
    await expect(page.locator("#stop-status .stop-alert")).toHaveText("This stop's departures couldn't load.");
    await expect(page.locator("#stop-status .stop-kept")).toHaveText("Your stop is still selected.");
    await expect(page.locator("#stop-status").getByRole("link", {name: "Browse all stops"})).toBeVisible();
    expect(await again.evaluate(b => b.closest("[inert]") == null)).toBe(true);
    const box = await again.boundingBox(), card = await page.locator(".stop-card").boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(card.y);
    expect(box.y + box.height).toBeLessThanOrEqual(card.y + card.height);
    expect(new URL(page.url()).hash).toBe("#S0");
    // The look of the frames (65:3162): the sentence, then Try again under it, 44 pixels high.
    const line = await page.locator("#stop-status .stop-alert").evaluate(n => n.getBoundingClientRect().bottom);
    expect(box.y).toBeGreaterThanOrEqual(line - 1);
    expect(box.height).toBeGreaterThanOrEqual(48);
    // One box for waiting and failed (25:299, 25:314): the button is as wide as the line over it, its words set in.
    const alert = await page.locator("#stop-status .stop-alert").boundingBox();
    expect(Math.abs(alert.width - box.width)).toBeLessThanOrEqual(1);
    expect(parseFloat(await again.evaluate(b => getComputedStyle(b).paddingLeft))).toBeGreaterThanOrEqual(12);
    // No blank band and no heading over nothing under it.
    await expect(page.locator("#trip > h2")).toBeHidden();
    const next = await page.locator("#all-stops").boundingBox();
    expect(next.y - (box.y + box.height)).toBeLessThan(330);
    // Failed once more, by the keyboard: the keyboard is on Try again.
    await again.focus();
    await Promise.all([page.waitForEvent("load"), page.keyboard.press("Enter")]);
    await settle(page);
    await expect(again).toBeFocused();
    // Try again (the network back) comes to that stop, with its figures.
    await page.unroute(gone);
    await Promise.all([page.waitForEvent("load"), again.click()]);
    await settle(page);
    await expect(page.locator("#stop-status")).toHaveText("");
    await expect(page.locator(".slot-stop-summary")).toContainText("Harbor Station");
    // The keyboard comes back to the stop control, not to the top of the page (EXTRA-V16).
    await expect(page.locator("#stop-pick")).toBeFocused();
    problems.length = 0;
    await expectClean(page, problems);
  });

  test("the link with its day fits a 320-pixel screen on one line", async ({page, problems}, info) => {
    test.skip(!phone(info), "a phone's width");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    await page.setViewportSize({width: 320, height: 640});
    await stops(page, "stops.html?dep=2026-11-24~T3~3#S2");
    // The widest short month, put in place of November: the line must still not wrap or overflow.
    for (const text of [null, "View record in Replay · Sep 30"]) {
      if (text) await link(page).evaluate((a, t) => { a.firstChild.textContent = t; }, text);
      const box = await link(page).boundingBox();
      // One line: no taller than the link's own 44-pixel minimum.
      const least = await link(page).evaluate(a => parseFloat(getComputedStyle(a).minHeight));
      expect(box.x + box.width, text ?? "as drawn").toBeLessThanOrEqual(320);
      expect(box.height, text ?? "as drawn").toBeLessThanOrEqual(least + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), text ?? "as drawn").toBeLessThanOrEqual(320);
    }
    await expectClean(page, problems);
  });

  test("Replay, a record's address: a line says the record is opening; at most ten seconds, then the page with Try again, and a late answer does not take it over", async ({page, problems}, info) => {
    test.skip(info.project.name.endsWith("dark") || (phone(info) && info.project.name !== "phone-light"), "one theme per window type is enough");
    test.setTimeout(120_000);
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    const record = expected(io.stops, "S2", ROW("2026-11-25", "T2"));
    // Slow: the view's code is held for two seconds. The ordinary page stays
    // out of sight; after 300 ms a line says that the record is opening; it
    // goes when the view is there.
    let release;
    let held = new Promise(r => { release = r; });
    const host = /\/atlas\/host\.js(\?.*)?$/;
    await page.route(host, async route => { await held; await route.fallback().catch(() => {}); });
    await page.goto(record);
    const opening = page.locator(".record-opening");
    await expect(opening).toHaveText("Opening stop record…");
    await expect(opening).toBeVisible();
    await expect(opening).toHaveAttribute("role", "status");
    await expect(page.locator("h1.stop-page")).toBeHidden();
    await page.waitForTimeout(1500);
    release();
    await recordShown(page);
    await expect(opening).toHaveCount(0);
    await page.unroute(host);
    // Cancelled: Back while the record opens (from Stops) leaves nothing behind.
    held = new Promise(r => { release = r; });
    await page.route(host, async route => { await held; await route.fallback().catch(() => {}); });
    await stops(page, "stops.html?dep=2026-11-25~T2~3#S2");
    await link(page).click();
    await page.waitForURL(/replay\.html\?rec=/);
    await expect(opening).toHaveText("Opening stop record…");
    await page.goBack();
    await page.waitForURL(/stops\.html/);
    await settle(page);
    await expect(pick(page)).toHaveValue("2026-11-25|T2|3");
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    release();
    await page.unroute(host);
    // Timed out: the replay's index is held past ten seconds. The page is
    // shown with a line that says what happened and Try again; the address is
    // the page's own; the index that arrives later opens nothing.
    held = new Promise(r => { release = r; });
    const index = /\/data\/views\/replay\/index\.json(\?.*)?$/;
    await page.route(index, async route => { await held; await route.fallback().catch(() => {}); });
    // In the dark theme, where a bare outline button would be dark on dark.
    await page.emulateMedia({colorScheme: "dark"});
    await page.goto("about:blank");
    await page.goto(record);
    await expect(opening).toHaveText("Opening stop record…");
    const help = page.locator("#atlas-help");
    await expect(help).toContainText("The stop record did not open within 10 seconds. Try again", {timeout: 15_000});
    // The keyboard is on Try again, and the line is on the screen (EXTRA-V16).
    await expect(help.getByRole("button", {name: "Try again"})).toBeFocused();
    await expect(help.getByRole("button", {name: "Try again"})).toBeInViewport();
    await expect(page.locator("h1.stop-page")).toBeVisible();
    await expect(opening).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("rec")).toBeNull();
    // Try again can be read: text against its own fill, or the page behind it (WCAG 4.5 to 1).
    const [fg, bg] = await help.getByRole("button", {name: "Try again"}).evaluate(b => {
      const rgb = c => c.match(/[\d.]+/g).map(Number);
      let e = b, back = rgb(getComputedStyle(e).backgroundColor);
      while (back.length > 3 && back[3] === 0 && e.parentElement) { e = e.parentElement; back = rgb(getComputedStyle(e).backgroundColor); }
      return [rgb(getComputedStyle(b).color), back];
    });
    const lum = c => { const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(4.5);
    await page.emulateMedia({colorScheme: "light"});
    release();
    await page.waitForTimeout(2500);
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    await expect(help).toContainText("did not open within 10 seconds");
    expect(new URL(page.url()).searchParams.get("rec")).toBeNull();
    // Try again: the record's address once more, which opens.
    await page.unroute(index);
    await help.getByRole("button", {name: "Try again"}).click();
    await page.waitForURL(/replay\.html\?rec=/);
    await recordShown(page);
    expect((await st(page)).record.shown.trip).toBe("T2");
    await expectClean(page, problems);
  });

  test("Replay, a record's address past ten seconds: a view still loading its code is given up and never opens late; a view whose loading screen is up is left to finish", async ({page, problems}, info) => {
    test.skip(info.project.name.endsWith("dark") || phone(info), "one window type is enough");
    test.setTimeout(120_000);
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    const record = expected(io.stops, "S2", ROW("2026-11-25", "T2"));
    // The view's own code is held past the limit: the opening on its way is
    // given up, and the code that arrives later opens nothing.
    let release;
    let held = new Promise(r => { release = r; });
    const view = /\/atlas\/atlas\.js(\?.*)?$/;
    await page.route(view, async route => { await held; await route.fallback().catch(() => {}); });
    await page.goto(record);
    const help = page.locator("#atlas-help");
    await expect(help).toContainText("The stop record did not open within 10 seconds.", {timeout: 15_000});
    await expect(page.locator("h1.stop-page")).toBeVisible();
    release();
    await page.waitForTimeout(2500);
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.classList.contains("atlas-open"))).toBe(false);
    await page.unroute(view);
    // The view's code has read the record's address and waits for its
    // stylesheet past the limit: that opening is given up too, and the
    // stylesheet that arrives later puts nothing over the page.
    held = new Promise(r => { release = r; });
    const sheet = /\/atlas\/atlas\.css(\?.*)?$/;
    await page.route(sheet, async route => { await held; await route.fallback().catch(() => {}); });
    await page.goto("about:blank");
    await page.goto(record);
    await expect(help).toContainText("The stop record did not open within 10 seconds.", {timeout: 15_000});
    release();
    await page.waitForTimeout(2500);
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    await expect(page.locator("h1.stop-page")).toBeVisible();
    await page.unroute(sheet);
    // The record's own file is held past the limit, after the view has put
    // its loading screen up (with Cancel): the view is left to finish.
    held = new Promise(r => { release = r; });
    const file = /\/data\/views\/replay\/2026-11-25\.records\.json(\?.*)?$/;
    await page.route(file, async route => { await held; await route.fallback().catch(() => {}); });
    await page.goto("about:blank");
    await page.goto(record);
    await expect(page.locator(".atlas-loading .atlas-cancel")).toBeVisible({timeout: 15_000});
    await page.waitForTimeout(10_500);
    await expect(help).not.toContainText("did not open within 10 seconds");
    release();
    await recordShown(page);
    expect((await st(page)).record.shown.trip).toBe("T2");
    await expectClean(page, problems);
  });
});
