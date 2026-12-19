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
  expect(html).toContain("window.OITD_ATLAS_LINKS = false;");
  await route.fulfill({response, body: on ? html.replace("window.OITD_ATLAS_LINKS = false;", "window.OITD_ATLAS_LINKS = true;") : html});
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
    await expect(link(page)).toHaveText("View record in Replay →");
    await expect(link(page)).toHaveAccessibleName("View record in Replay: the 7:08 AM departure on November 25, 2026, Route R1, trip T4");
    expect(await link(page).evaluate(a => [a.tagName, a.target, a.getAttribute("role")])).toEqual(["A", "", null]);
    // 44 pixels to touch.
    expect((await link(page).boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Another departure: the link follows it; the address keeps it.
    await pick(page).selectOption("2026-11-24|T3|3");
    await settle(page);
    await expect(link(page)).toHaveAttribute("href", expected(io.stops, "S2", ROW("2026-11-24", "T3")));
    expect(new URL(page.url()).searchParams.get("dep")).toBe("2026-11-24~T3~3");
    // No column of buttons: the departures table has no record link, and its trip buttons are as before.
    await page.locator("details.more > summary").click();
    const table = page.locator("details.more table");
    await expect(table.locator("a")).toHaveCount(0);
    await expect(table.locator("button.follow-trip")).toHaveCount(8);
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
    // A route the stop does not have, and a departure that is not a row: the page's own choice, and the address says it.
    await stops(page, "stops.html?route=R9&dep=2026-11-24~T9~3#S2");
    await expect(chips.getByRole("button", {name: "All routes"})).toHaveAttribute("aria-pressed", "true");
    await expect(pick(page)).toHaveValue("2026-11-25|T4|3");
    expect([new URL(page.url()).searchParams.get("dep"), new URL(page.url()).searchParams.get("route")]).toEqual(["2026-11-25~T4~3", null]);
    await expectClean(page, problems);
  });

  test("damaged addresses: #%, a malformed departure, keys twice, an old stop link", async ({page, problems}, info) => {
    test.skip(phone(info), "one window type is enough");
    const io = {stops: state("A"), replay: state("A")};
    await serve(page, io);
    await switchOn(page);
    // Addresses that name no stop: the first stop of the list, and the page runs.
    for (const address of ["stops.html#%", "stops.html#%E0%A4%A"]) {
      await stops(page, address);
      await expect(pick(page), address).toBeVisible();
      expect(await page.locator(".observablehq--error").count(), address).toBe(0);
    }
    // Departures that are not whole, or not a row of S2: the newest departure, and its own link.
    for (const address of ["stops.html?dep=%#S2", "stops.html?dep=2026-13-40~T1~3#S2", "stops.html?dep=2026-11-24~T1#S2", "stops.html?dep=2026-11-24~T1~x#S2",
      "stops.html?dep=2026-11-24~T9~3#S2", "stops.html?route=%E0#S2", "stops.html#S2", "stops.html#S%32"]) {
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
    await link(page).scrollIntoViewIfNeeded();
    await page.evaluate(() => scrollBy(0, -120));
    const y = await page.evaluate(() => Math.round(scrollY));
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
        const head = document.querySelector(".page-head h1"), root = document.querySelector(".atlas-root");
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
    await expect(page.locator(".page-head h1")).toBeVisible();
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
    await expect(page.locator(".page-head h1")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.classList.contains("atlas-record-pending"))).toBe(false);
    await page.unroute(/\/(stops|replay)\.html(\?.*)?$/);
    await switchOn(page);
    // The view's code cannot be loaded.
    await page.route(/\/atlas\/host\.js(\?.*)?$/, route => route.abort("internetdisconnected"));
    // A new page (the same address with "#" would be a jump within the page that is open).
    await page.goto("about:blank");
    await page.goto(link);
    await expect(page.locator(".page-head h1")).toBeVisible({timeout: 15_000});
    expect(await page.evaluate(() => document.documentElement.classList.contains("atlas-record-pending"))).toBe(false);
    await expect(page.locator("#atlas-help")).toContainText("could not be loaded");
    // The failure itself is the case under test: its console lines are expected.
    problems.length = 0;
    await expectClean(page, problems);
  });
});

