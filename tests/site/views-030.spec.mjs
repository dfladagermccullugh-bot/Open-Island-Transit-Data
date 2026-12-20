// The pages of today read the views/0.3.0 publication as they read the one
// before it (Service Atlas P2, commit E). E adds a record file beside each
// replay day, a `records` block in the replay index, and a ninth value, the
// record's mark, to the stop rows of the replay's days. No page reads the new
// parts yet. These tests serve the kept fixture rewritten in that shape, and
// the two mixes a browser cache can make (an index from before with rows from
// after, and the other way round), and check that the Stops and Replay pages
// show exactly what they show with the fixture as it is.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {expect, expectClean, open, test} from "./fixtures.mjs";

const VIEWS = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixture", "data", "views");
const read = name => JSON.parse(fs.readFileSync(path.join(VIEWS, name), "utf8"));
const REPLAY = read("replay/index.json");
const STOPS = read("stops/index.json");
// The days both the replay and the stop tables hold: their rows get a mark.
const MARKED = REPLAY.days.filter(d => STOPS.days.includes(d));
const mark = row => crypto.createHash("sha256").update(JSON.stringify(row)).digest("hex").slice(0, 8);

// The fixture's rows predate stop_sequence (seven values). In the new shape
// every row has the eight of views/0.2.2 and, on a marked day, the mark.
function newIndex() {
  const columns = STOPS.columns.includes("stop_sequence") ? [...STOPS.columns] : [...STOPS.columns, "stop_sequence"];
  return {...STOPS, columns: [...columns, "mark"], mark: {version: "s1", hex: 8, days: MARKED}};
}
function newRows(body) {
  const eight = r => (r.length >= 8 ? r.slice(0, 8) : [...r, 1]);
  return {...body, rows: body.rows.map(r => (MARKED.includes(r[0]) ? [...eight(r), mark(r)] : eight(r)))};
}
function newReplayIndex() {
  const days = Object.fromEntries(REPLAY.days.map(d => [d, {
    replay: {sha256: "0".repeat(64), bytes: 1},
    records: {file: `${d}.records.json`, sha256: "0".repeat(64), bytes: 1},
    counted: 0, timed: 0, untimed: 0, excluded: 0,
  }]));
  return {days: REPLAY.days, records: {format: "replay-records/1", views_version: "views/0.3.0", mark: {version: "s1", hex: 8}, days}};
}

const json = body => ({status: 200, contentType: "application/json", body: JSON.stringify(body)});

// What each variant serves in place of the fixture.
const VARIANTS = {
  "the new files": {index: true, rows: true},
  "an index from before with rows from after": {index: false, rows: true},
  "an index from after with rows from before": {index: true, rows: false},
};

// The pages with record links off, for every load of a test (before and after
// serve()): this file is about E's data contract, that the new files change
// nothing a reader sees without the links. The links themselves (F3, on by
// default since F4) are tested in atlas-stops.spec.mjs.
const linksOff = page => page.route(/\/(stops|replay)\.html(\?.*)?$/, async route => {
  const response = await route.fetch(), html = await response.text();
  expect(html).toMatch(/window\.OITD_ATLAS_LINKS = (true|false);/);
  await route.fulfill({response, body: html.replace(/window\.OITD_ATLAS_LINKS = (true|false);/, "window.OITD_ATLAS_LINKS = false;")});
});

async function serve(page, {index, rows}, asked) {
  await page.route("**/data/views/stops/index.json", r => r.fulfill(json(index ? newIndex() : STOPS)));
  await page.route(/\/data\/views\/stops\/[^/]+\.json$/, r => {
    const name = decodeURIComponent(new URL(r.request().url()).pathname.split("/").pop());
    if (name === "index.json") return r.fallback();
    const file = path.join(VIEWS, "stops", name);
    if (!fs.existsSync(file)) return r.fallback();
    const body = JSON.parse(fs.readFileSync(file, "utf8"));
    return r.fulfill(json(rows ? newRows(body) : body));
  });
  await page.route("**/data/views/replay/index.json", r => r.fulfill(json(index ? newReplayIndex() : REPLAY)));
  await page.route(/\.records\.json$/, r => {
    asked.push(r.request().url());
    return r.fulfill(json({}));
  });
}

// What a reader of the Stops page sees: every text of the page with the
// departures table open, and the marks drawn in each chart.
async function stopsPage(page) {
  // A fresh document each time: a second visit to the same address with a
  // hash would not load the page again.
  await page.goto("about:blank");
  await open(page, "stops", {hash: "#178409"});
  await page.locator("details.more > summary", {hasText: "Every departure from this stop"}).click();
  await expect(page.locator("table caption", {hasText: "Departures from"})).toBeAttached();
  const charts = await page.locator(".slot-chart svg").evaluateAll(svgs => svgs.map(s =>
    [s.querySelectorAll("circle, rect, path, line").length, s.textContent]));
  return {text: await page.locator("main").innerText(), charts};
}

test.describe("views/0.3.0: the pages read the new files as before (Service Atlas P2, E)", () => {
  test.beforeEach(({page}) => linksOff(page));
  test("the fixture is the shape before views/0.3.0", async () => {
    expect(STOPS.columns).not.toContain("mark");
    expect(REPLAY.records).toBeUndefined();
    expect(MARKED.length).toBeGreaterThan(0);
  });

  for (const [name, variant] of Object.entries(VARIANTS)) {
    test(`Stops shows the same with ${name}`, async ({page, problems}) => {
      const before = await stopsPage(page);
      const asked = [];
      await serve(page, variant, asked);
      const after = await stopsPage(page);
      expect(after.text).toBe(before.text);
      expect(after.charts).toEqual(before.charts);
      expect(asked, "a record file asked for").toEqual([]);
      await expectClean(page, problems);
    });
  }

  test("Replay offers the same days and asks for no record file", async ({page, problems}) => {
    await open(page, "replay");
    const days = async () => page.locator("select option").evaluateAll(os => os.map(o => [o.value, o.textContent]));
    const before = await days();
    expect(before.length).toBeGreaterThan(0);
    const asked = [];
    await serve(page, VARIANTS["the new files"], asked);
    await page.goto("about:blank");
    await open(page, "replay");
    expect(await days()).toEqual(before);
    expect(asked, "a record file asked for").toEqual([]);
    await expectClean(page, problems);
  });
});
