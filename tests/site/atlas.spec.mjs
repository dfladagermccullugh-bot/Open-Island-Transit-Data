// The 3D view of the Replay page (site/atlas/): opened on request over the
// page, never loaded before. These tests hold the regression cases of the
// Service Atlas handoff (Section 08): the frozen trip story before and after
// its day leaves the rolling replay, a working evidence view with a way
// back, 3D switched on and off again and again, a lost graphics context, a
// browser without WebGL, and what the first opening costs in bytes.
//
// The browser here draws WebGL in software, so nothing in this file is a
// measure of speed on a graphics card or on a phone.
import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {gzipSync} from "node:zlib";
import {expect, expectClean, open, settle, test} from "./fixtures.mjs";
import {useScenario} from "./scenarios.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const STORY = "2026-12-14-1155179";
const story = JSON.parse(fs.readFileSync(path.resolve(here, "../../site/atlas/stories", `${STORY}.json`), "utf8"));
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

// The story's moments (seconds after midnight, Pacific): the published
// estimates at four of its ten timetable stops.
const CLINTON = 30950, COUPEVILLE = 33769, ARNOLD = 34785, HARBOR = 35627;
// What the 3D view loads, by kind.
const IS_3D = /\/atlas\/|\/vendor\/(three-|atlas-geo-|dm-sans-|ibm-plex-mono-|instrument-serif-)/;

test.describe("the 3D view", () => {
  test.describe.configure({timeout: 120_000});

  const root = page => page.locator(".atlas-root");
  const panel = page => page.locator(".atlas-panel");
  const state = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.state());
  const key = (page, k) => page.locator(`.atlas-panel [data-key="${k}"]`);
  async function ready(page) {
    await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 90_000});
    await expect(page.locator(".atlas-loading")).toHaveCount(0);
  }
  async function openStory(page, extra = "") {
    await page.goto(`replay.html?story=${STORY}${extra}`);
    await ready(page);
  }
  // On a phone the panel starts folded to its first lines.
  async function unfold(page) {
    const fold = page.locator(".atlas-panel .atlas-fold");
    if (await fold.isVisible() && await fold.getAttribute("aria-expanded") === "false") await fold.click();
  }
  // The replay as it is while the story's day is still one of its days.
  async function storyDayLive(page) {
    await page.route("**/data/views/replay/index.json", r => r.fulfill({json: {days: ["2026-11-20", "2026-12-14"]}}));
    await page.route("**/data/views/replay/2026-12-14.json", r => r.fulfill({json: story.replay}));
  }
  const closed = async page => {
    await expect(root(page)).toHaveCount(0);
    expect(await page.evaluate(() => ({
      canvases: document.querySelectorAll("canvas.atlas-canvas").length,
      open: document.documentElement.classList.contains("atlas-open"),
      inert: [...document.body.children].filter(n => n.inert).length,
    }))).toEqual({canvases: 0, open: false, inert: 0});
  };

  // --- off until asked ------------------------------------------------------------------

  test("nothing of it loads until a reader asks", async ({page, problems}) => {
    const asked = [];
    page.on("request", r => { if (IS_3D.test(r.url())) asked.push(r.url()); });
    await open(page, "replay");
    await expect(page.locator("#atlas-open")).toBeEnabled();
    await expect(page.locator("#atlas-story")).toHaveAttribute("href", new RegExp(`replay\\.html\\?story=${STORY}$`));
    await closed(page);
    expect(asked, "requests for the 3D view before it was opened").toEqual([]);
    expect(await page.evaluate(() => document.querySelectorAll("link[data-atlas]").length)).toBe(0);
    await expectClean(page, problems);
  });

  test("with its switch off, the page is the page of before", async ({page, problems}) => {
    // The rollback: one line of site/replay.qmd, window.OITD_ATLAS = false.
    await page.route("**/replay.html*", async route => {
      const response = await route.fetch();
      const html = await response.text();
      expect(html).toContain("window.OITD_ATLAS = true;");
      await route.fulfill({response, body: html.replace("window.OITD_ATLAS = true;", "window.OITD_ATLAS = false;")});
    });
    const asked = [];
    page.on("request", r => { if (IS_3D.test(r.url())) asked.push(r.url()); });
    await open(page, "replay", {query: `?story=${STORY}&t=${COUPEVILLE}`});
    await expect(page.locator("#atlas-entry")).toHaveCount(0);
    await closed(page);
    expect(asked).toEqual([]);
    // The 2D replay works as before.
    await expect(page.locator("#replay-clock")).toBeEnabled();
    await expect(page.locator(".slot-map .leaflet-container")).toBeVisible();
    await expectClean(page, problems);
  });

  test("the first opening: what it loads, by kind", async ({page, problems}, info) => {
    await open(page, "replay");
    const seen = [];
    page.on("response", r => seen.push(r));
    await page.locator("#atlas-open").click();
    await ready(page);
    await page.waitForLoadState("networkidle");
    const kinds = {script: [], style: [], terrain: [], data: [], font: [], other: []};
    for (const r of seen) {
      const url = new URL(r.url()), file = url.pathname;
      const body = await r.body().catch(() => Buffer.alloc(0));
      // Text is counted as a server sends it (gzip); pictures and fonts are already packed.
      const packed = /\.(jpg|png|woff2)$/.test(file) ? body.length : gzipSync(body).length;
      const kind = /\/vendor\/atlas-geo-/.test(file) ? "terrain" : /\.woff2$/.test(file) ? "font" : /\.css$/.test(file) ? "style"
        : /\.m?js$/.test(file) ? "script" : /\/data\/|\/atlas\/stories\//.test(file) ? "data" : "other";
      kinds[kind].push([file.split("/").slice(-2).join("/"), packed]);
    }
    const total = k => kinds[k].reduce((n, r) => n + r[1], 0);
    const kb = n => `${(n / 1024).toFixed(0)} KB`;
    const report = Object.keys(kinds).map(k => `${k} ${kb(total(k))} (${kinds[k].map(r => `${r[0]} ${kb(r[1])}`).join(", ") || "none"})`).join("\n  ");
    console.log(`first opening of the 3D view, ${info.project.name}:\n  ${report}\n  all ${kb(Object.keys(kinds).reduce((n, k) => n + total(k), 0))}`);
    info.annotations.push({type: "bytes", description: report});
    // Limits (KB as sent). A measured overage fails here; the limit is not raised to pass.
    expect(total("script") / 1024, "JavaScript of the 3D view").toBeLessThanOrEqual(200);
    expect(total("terrain") / 1024, "terrain").toBeLessThanOrEqual(3200);
    expect(total("font") / 1024, "fonts").toBeLessThanOrEqual(150);
    expect(total("data") / 1024, "data").toBeLessThanOrEqual(400);
    expect(total("style") / 1024, "styles").toBeLessThanOrEqual(12);
    expect(kinds.other.map(r => r[0]), "anything else").toEqual([]);
    // Every script of the 3D view comes from the site itself.
    expect(kinds.script.every(r => /^(atlas|three-0\.187\.0)\//.test(r[0])), kinds.script.map(r => r[0]).join(" ")).toBe(true);
    await expectClean(page, problems);
  });

  // --- the trip story ---------------------------------------------------------------------

  test("the story opens from its address and says what the records say", async ({page, problems}) => {
    await openStory(page);
    expect(await state(page)).toMatchObject({mode: "story", story: STORY, day: "2026-12-14", t: CLINTON, focus: "127", cam: "follow", chapter: 0, playing: false});
    // The story's bus first, then the other buses that reported at that moment (drawn pale).
    const drawn = (await state(page)).buses;
    expect(drawn[0]).toBe("127");
    expect(drawn.length).toBeGreaterThan(5);
    await expect(panel(page)).toContainText("Clinton → Oak Harbor");
    await expect(panel(page)).toContainText("+0.8 min");
    await expect(panel(page).locator(".atlas-status")).toHaveText("On time");
    await expect(page.locator(".atlas-clock")).toHaveText(/8:35:50\s*AM/);
    await unfold(page);
    await expect(panel(page)).toContainText("Route 1 / Dec 14, 2026");
    await expect(panel(page)).toContainText("8:35 AM departure · Bus 127");
    await expect(panel(page)).toContainText("Chapter 01 / 06");
    await expect(panel(page)).toContainText("50 seconds behind");
    // Six measured chapters and three named shortcuts.
    await expect(panel(page).locator(".atlas-dots button")).toHaveCount(6);
    await expect(panel(page).locator(".atlas-shortcuts button")).toHaveText(["Clinton", "Coupeville", "Oak Harbor"]);
    // The estimate is called an estimate, and the picture's limit is in view.
    await expect(root(page)).toContainText("Times are estimates from GPS reports. The map shows when the delay changed, not why.");
    expect(await root(page).innerText()).not.toMatch(/NaN|undefined|Invalid Date|\[object Object\]/);
    await expectClean(page, problems);
  });

  test("forward and back through the chapters, and by the three named places", async ({page, problems}) => {
    await openStory(page);
    await unfold(page);
    await key(page, "chapter").click();
    await expect(panel(page)).toContainText("Through Freeland");
    await key(page, "chapter").click();
    await expect(panel(page)).toContainText("Just inside the window");
    await expect(panel(page)).toContainText("11 seconds");
    await expect(panel(page)).toContainText("+4.8 min");
    await expect(panel(page).locator(".atlas-status")).toHaveText("On time");
    await expect(page.locator(".atlas-clock")).toHaveText(/9:22:49\s*AM/);
    expect(await state(page)).toMatchObject({t: COUPEVILLE, chapter: 2});
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&t=${COUPEVILLE}&cam=follow`));
    await key(page, "chapter").click();
    await expect(panel(page)).toContainText("The first late stop");
    await expect(panel(page)).toContainText("7 min 45 sec");
    await expect(panel(page)).toContainText("+7.8 min");
    await expect(panel(page).locator(".atlas-status")).toHaveText("Late");
    await expect(page.locator(".atlas-clock")).toHaveText(/9:39:45\s*AM/);
    // The transport's buttons step stop by stop, both ways.
    await page.locator('.atlas-transport [aria-label="Previous stop"]').click();
    expect((await state(page)).t).toBe(COUPEVILLE);
    await page.locator('.atlas-transport [aria-label="Next stop"]').click();
    expect((await state(page)).t).toBe(ARNOLD);
    // The named places: Oak Harbor is the final arrival, timed by arrival.
    await key(page, "go-178398").click();
    await expect(panel(page)).toContainText("Final arrival");
    await expect(panel(page)).toContainText("The last mile");
    await expect(page.locator(".atlas-clock")).toHaveText(/9:53:47\s*AM/);
    expect((await state(page)).t).toBe(HARBOR);
    await expect(key(page, "chapter")).toHaveText("Start again");
    await key(page, "chapter").click();
    expect(await state(page)).toMatchObject({t: CLINTON, chapter: 0});
    await key(page, "go-178316").click();
    expect((await state(page)).t).toBe(COUPEVILLE);
    await key(page, "go-178409").click();
    expect((await state(page)).t).toBe(CLINTON);
    // All ten stops, as a list.
    await key(page, "list").click();
    await expect(panel(page).locator(".atlas-list .atlas-line")).toHaveCount(10);
    await panel(page).locator(".atlas-list .atlas-line", {hasText: "Arnold"}).click();
    expect((await state(page)).t).toBe(ARNOLD);
    await expectClean(page, problems);
  });

  test("the chart keeps every stop where it is, and the missing Clinton departure as a scheduled point", async ({page, problems}) => {
    await openStory(page);
    const chart = page.locator(".atlas-graph svg");
    await expect(chart.locator(".atlas-point")).toHaveCount(10);
    await expect(chart.locator(".atlas-nearby-line")).toHaveCount(6);
    // Trip 1155124 left Clinton at a time nobody could measure: its scheduled
    // point is drawn, and its estimated line starts at the next stop.
    const untimed = chart.locator('.atlas-untimed[data-trip="1155124"][data-stop="178409"]');
    await expect(untimed).toHaveCount(1);
    await expect(untimed.locator("title")).toHaveText(/scheduled 8:05.*untimed/);
    const geometry = await chart.evaluate(svg => {
      const line = svg.querySelector('.atlas-nearby-line[data-trip="1155124"]').getAttribute("points").trim().split(/\s+/).map(p => p.split(",").map(Number));
      const dot = svg.querySelector('.atlas-untimed[data-trip="1155124"][data-stop="178409"]');
      return {first: line[0], dot: [+dot.getAttribute("cx"), +dot.getAttribute("cy")]};
    });
    expect(geometry.first[0], "the estimated line starts after the scheduled Clinton point").toBeGreaterThan(geometry.dot[0]);
    expect(geometry.first[1], "and farther along the route").toBeLessThan(geometry.dot[1]);
    // The stop on the other branch of the route is marked as such, three times.
    await expect(chart.locator('.atlas-branch[data-stop="178422"]')).toHaveCount(3);
    await expectClean(page, problems);
  });

  test("play moves the clock and the bus, and stops at the end", async ({page, problems}) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    const before = await page.evaluate(() => document.querySelector(".atlas-root").atlas.bus());
    await page.locator(".atlas-play").click();
    await expect(page.locator(".atlas-play")).toHaveAttribute("aria-label", "Pause");
    await page.waitForFunction(t => document.querySelector(".atlas-root").atlas.state().t > t + 60, COUPEVILLE);
    // "60×" is 60 seconds of the day for each second, whatever the frame rate
    // (the test browser draws a few frames a second).
    const rate = await page.evaluate(async () => {
      const atlas = document.querySelector(".atlas-root").atlas, a = [performance.now(), atlas.state().t];
      await new Promise(r => setTimeout(r, 3000));
      return (atlas.state().t - a[1]) / ((performance.now() - a[0]) / 1000);
    });
    expect(rate, "seconds of the day per second at 60×").toBeGreaterThan(48);
    expect(rate).toBeLessThan(72);
    await page.locator(".atlas-play").click();
    const s = await state(page);
    expect(s.playing).toBe(false);
    const after = await page.evaluate(() => document.querySelector(".atlas-root").atlas.bus());
    expect(Math.hypot(after.p[0] - before.p[0], after.p[1] - before.p[1]), "the bus moved along its route").toBeGreaterThan(1);
    expect(after.along).toBeGreaterThan(before.along);
    // A pause leaves the moment in the address, for a reload or a link.
    await expect(page).toHaveURL(new RegExp(`t=${Math.round(s.t)}`));
    await expectClean(page, problems);
  });

  test("ride along turns with the route; with reduced motion it does not start on its own", async ({page, problems}) => {
    await page.emulateMedia({reducedMotion: "reduce"});
    await openStory(page, `&t=${COUPEVILLE}`);
    await page.locator(".atlas-cams button", {hasText: "Ride along"}).click();
    expect(await state(page)).toMatchObject({cam: "ride", playing: false});
    await expect(page.locator(".atlas-cams button", {hasText: "Ride along"})).toHaveAttribute("aria-pressed", "true");
    // With reduced motion the camera is put in place, not flown there.
    const [a, b] = await page.evaluate(async () => {
      const atlas = document.querySelector(".atlas-root").atlas;
      await new Promise(r => setTimeout(r, 600));
      const first = atlas.camera();
      await new Promise(r => setTimeout(r, 400));
      return [first, atlas.camera()];
    });
    expect(b).toEqual(a);
    await page.emulateMedia({reducedMotion: "no-preference"});
    await page.locator(".atlas-cams button", {hasText: "Follow bus"}).click();
    await page.locator(".atlas-cams button", {hasText: "Ride along"}).click();
    await expect.poll(async () => (await state(page)).playing).toBe(true);
    await page.locator(".atlas-play").click();
    await expectClean(page, problems);
  });

  test("the bus and its tag stay clear of the panel and the controls at the story's four places", async ({page, problems}, info) => {
    test.skip(info.project.name.startsWith("phone"), "on a phone the folded panel names the moment; the tag is shown where there is room");
    for (const t of [CLINTON, COUPEVILLE, ARNOLD, HARBOR]) {
      await openStory(page, `&t=${t}`);
      const pin = page.locator(".atlas-labels .atlas-pin");
      await expect(pin, `the bus tag at ${t}`).toBeVisible();
      await expect(pin).toContainText("Bus 127");
      const covered = await page.evaluate(() => {
        const r = document.querySelector(".atlas-labels .atlas-pin").getBoundingClientRect();
        return [".atlas-panel", ".atlas-tools", ".atlas-cams", ".atlas-modes", ".atlas-caveat"].filter(sel => {
          const o = document.querySelector(sel)?.getBoundingClientRect();
          return o && o.width && r.left < o.right && r.right > o.left && r.top < o.bottom && r.bottom > o.top;
        });
      });
      expect(covered, `what covers the bus tag at ${t}`).toEqual([]);
    }
    await expectClean(page, problems);
  });

  // --- case 2: the archive rolls forward ------------------------------------------------

  test("after its day has left the replay: reload at Coupeville, Back, fleet and return", async ({page, problems}) => {
    // The kept test data holds November 19 and 20 only, as the live replay
    // will from December 29: the story's day is not one of the replay's days.
    await openStory(page);
    await unfold(page);
    await key(page, "go-178316").click();
    await expect(page).toHaveURL(new RegExp(`t=${COUPEVILLE}`));
    const want = {mode: "story", story: STORY, day: "2026-12-14", t: COUPEVILLE, focus: "127", cam: "follow", chapter: 2};
    expect(await state(page)).toMatchObject(want);
    await page.reload();
    await ready(page);
    expect(await state(page)).toMatchObject(want);
    await expect(page.locator(".atlas-clock")).toHaveText(/9:22:49\s*AM/);
    await expect(page.locator(".atlas-graph .atlas-point")).toHaveCount(10);
    await expect(page.locator(".atlas-modes .atlas-day")).toHaveValue("");
    await expect(page.locator(".atlas-modes .atlas-day option:checked")).toHaveText("Dec 14");
    // To the fleet: the replay no longer has the day, and the view says so.
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await expect(panel(page)).toContainText("No fleet for this day");
    await unfold(page);
    await expect(panel(page)).toContainText("December 14, 2026 is no longer among them");
    expect(await state(page)).toMatchObject({mode: "fleet", day: null, buses: []});
    await expect(page.locator(".atlas-labels .atlas-bus, .atlas-labels .atlas-pin")).toHaveCount(0);
    await expect(page.locator(".atlas-clock")).toHaveText("–");
    await expect(page.locator(".atlas-modes .atlas-day option:checked")).toHaveText("Pick a day");
    await expect(root(page)).not.toContainText("Dec 14, 2026");
    // Back: the story, at the same stop, time, vehicle and camera.
    await page.goBack();
    await expect(panel(page)).toContainText("Clinton → Oak Harbor");
    expect(await state(page)).toMatchObject(want);
    // Forward, and the way back by the panel's own button.
    await page.goForward();
    await expect(panel(page)).toContainText("No fleet for this day");
    await unfold(page);
    await key(page, "to-story").click();
    await expect(panel(page)).toContainText("Clinton → Oak Harbor");
    expect(await state(page)).toMatchObject(want);
    // Another day is shown only when the reader asks for it, under its own date.
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await unfold(page);
    await key(page, "fleet-newest").click();
    await expect(panel(page)).toContainText(/\d+ buses reporting/);
    await unfold(page);
    await expect(panel(page)).toContainText("Fleet / Nov 20, 2026");
    expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-11-20"});
    await expect(page).toHaveURL(/view=3d.*#2026-11-20$/);
    await expectClean(page, problems);
  });

  test("while its day is still in the replay: fleet and back keep the date, the bus, the time and the camera", async ({page, problems}) => {
    await storyDayLive(page);
    await openStory(page, `&t=${COUPEVILLE}`);
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    // The story file carries every bus of that day while the story runs:
    // the fleet here is those buses, by the same clock.
    const {decodeDay, sampleBus} = await import("../../site/replay-clock.js");
    const reporting = decodeDay(story.replay).buses.filter(b => sampleBus(b, COUPEVILLE)).map(b => b.bus);
    expect(reporting.length).toBeGreaterThan(10);
    expect(reporting).toContain("127");
    await expect(panel(page)).toContainText(`${reporting.length} buses reporting`);
    expect([...(await state(page)).buses].sort()).toEqual([...reporting].sort());
    expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-14", t: COUPEVILLE, focus: "127", cam: "follow"});
    await unfold(page);
    await expect(panel(page)).toContainText("Fleet / Dec 14, 2026");
    await expect(panel(page)).toContainText("Bus 127 · Route 1");
    await expect(page.locator(".atlas-clock")).toHaveText(/9:22:49\s*AM/);
    await expect(page).toHaveURL(new RegExp(`view=3d&t=${COUPEVILLE}&bus=127&cam=follow#2026-12-14$`));
    // A reload in the fleet keeps all of it.
    await page.reload();
    await ready(page);
    expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-14", t: COUPEVILLE, focus: "127", cam: "follow"});
    await page.locator(".atlas-modes button", {hasText: "story"}).click();
    await expect(panel(page)).toContainText("Clinton → Oak Harbor");
    expect(await state(page)).toMatchObject({mode: "story", day: "2026-12-14", focus: "127", cam: "follow", chapter: 0});
    await expectClean(page, problems);
  });

  // --- case 3: a real evidence path ----------------------------------------------------------

  test("trip evidence opens at each named place, shows the records, and returns to the same moment", async ({page, problems}) => {
    await openStory(page);
    for (const [stop, t, seq, cells] of [
      ["178409", CLINTON, 1, ["8:35 AM", "8:35:50 AM", "+0.8 min", "On time"]],
      ["178316", COUPEVILLE, 44, ["9:18 AM", "9:22:49 AM", "+4.8 min", "On time"]],
      ["178398", HARBOR, 65, ["9:45 AM", "9:53:47 AM (arrival)", "+8.8 min", "Late"]],
    ]) {
      await unfold(page);
      await key(page, `go-${stop}`).click();
      await key(page, "evidence").click();
      const dialog = page.locator("dialog.atlas-evidence");
      await expect(dialog).toBeVisible();
      await expect(dialog.locator("h2")).toHaveText("Trip evidence");
      const row = dialog.locator("tr.on");
      await expect(row).toHaveAttribute("data-seq", String(seq));
      for (const c of cells) await expect(row).toContainText(c);
      await expect(row).toContainText(`Stop ${stop}`);
      await expect(page).toHaveURL(new RegExp(`evidence=${seq}`));
      // The day has left the live tables (they keep 28 service days): the view says so and offers no dead link.
      await expect(dialog.locator('[role="status"]')).toContainText("December 14, 2026 is no longer in the live stop tables");
      await expect(dialog.locator('a[href^="stops.html"]')).toHaveCount(0);
      await dialog.locator('button[aria-label="Close"]').click();
      await expect(dialog).toBeHidden();
      expect(await state(page)).toMatchObject({mode: "story", t, evidence: null});
      await expect(page).not.toHaveURL(/evidence=/);
    }
    await expectClean(page, problems);
  });

  test("trip evidence: the nearby trips, Back, and an address that opens it", async ({page, problems}) => {
    await openStory(page, `&t=${COUPEVILLE}&evidence=44`);
    const dialog = page.locator("dialog.atlas-evidence");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("tr.on")).toContainText("9:22:49 AM");
    await expect(dialog.locator("#atlas-evidence-trip option")).toHaveCount(7);
    await expect(dialog.locator("tbody tr")).toHaveCount(10);
    // The 8:05 trip: the Clinton record has no time, and says why.
    await dialog.locator("#atlas-evidence-trip").selectOption("1155124");
    const first = dialog.locator("tbody tr").first();
    await expect(first).toContainText("Clinton");
    await expect(first).toContainText("8:05 AM");
    await expect(first).toContainText("Untimed: report gap");
    await expect(first.locator("td").nth(1)).toHaveText("–");
    await expect(dialog.locator("tbody tr").nth(1)).toContainText("8:06:49 AM");
    await expect(dialog).toContainText("another branch of the route");
    await expect(page).toHaveURL(/evidence=44&etrip=1155124/);
    // "Show on the map" belongs to the story's own trip only.
    await expect(dialog.locator("tbody button")).toHaveCount(0);
    await dialog.locator("#atlas-evidence-trip").selectOption("1155179");
    await dialog.locator("tbody tr", {hasText: "Arnold"}).locator("button").click();
    await expect(dialog).toBeHidden();
    expect(await state(page)).toMatchObject({t: ARNOLD, evidence: null});
    // Opened from the panel, Back closes it and leaves the story where it was.
    await unfold(page);
    await key(page, "evidence").click();
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    expect(await state(page)).toMatchObject({mode: "story", t: ARNOLD, evidence: null});
    await expect(root(page)).toHaveCount(1);
    // Escape closes it the same way.
    await unfold(page);
    await key(page, "evidence").click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page).not.toHaveURL(/evidence=/);
    expect(await state(page)).toMatchObject({mode: "story", t: ARNOLD});
    await expectClean(page, problems);
  });

  test("from the Replay page on a phone or a desk: the story link, the evidence, and out again", async ({page, problems}) => {
    await open(page, "replay");
    await page.locator("#atlas-story").click();
    await ready(page);
    expect(await state(page)).toMatchObject({mode: "story", t: CLINTON});
    await unfold(page);
    await key(page, "evidence").click();
    await expect(page.locator("dialog.atlas-evidence tr.on")).toContainText("8:35:50 AM");
    await page.locator('dialog.atlas-evidence button[aria-label="Close"]').click();
    await page.locator(".atlas-exit").click();
    await closed(page);
    // The replay no longer has the story's day, and the page says which day it shows.
    await expect(page.locator("#atlas-help")).toContainText("It no longer has December 14, 2026, so it shows November 20, 2026.");
    await expect(page.locator("#day-pick")).toHaveValue("2026-11-20");
    await expect(page).not.toHaveURL(/story=|view=3d/);
    // Back returns to the 3D view at the same moment.
    await page.goBack();
    await ready(page);
    expect(await state(page)).toMatchObject({mode: "story", story: STORY, t: CLINTON});
    await expectClean(page, problems);
  });

  // --- the fleet ---------------------------------------------------------------------------

  test("the fleet of a replay day: the same buses as the 2D page, a bus to follow, and the time handed back", async ({page, problems}) => {
    await open(page, "replay");
    // The 2D page at 9:00:00.
    await page.locator("#replay-clock").evaluate(c => { c.value = 32400; c.dispatchEvent(new Event("input", {bubbles: true})); });
    await page.locator("#atlas-open").click();
    await ready(page);
    const s = await state(page);
    expect(s).toMatchObject({mode: "fleet", day: "2026-11-20", t: 32400, cam: "overview"});
    // The same clock, the same day: the same buses as the 2D map draws.
    const flat = await page.evaluate(() => document.querySelectorAll(".slot-map .bus-marker").length);
    const day = JSON.parse(fs.readFileSync(path.resolve(here, process.env.SITE_DIR ?? "../../site/_site", "data/views/replay/2026-11-20.json"), "utf8"));
    const {decodeDay, sampleBus} = await import("../../site/replay-clock.js");
    const expected = decodeDay(day).buses.filter(b => sampleBus(b, 32400)).map(b => b.bus).sort();
    expect([...s.buses].sort()).toEqual(expected);
    expect(flat, "bus markers on the 2D map at the same time").toBe(expected.length);
    await expect(panel(page)).toContainText(`${expected.length} buses reporting`);
    await unfold(page);
    await expect(panel(page)).toContainText("Fleet / Nov 20, 2026");
    await expect(page.locator(".atlas-cams button", {hasText: "Follow bus"})).toBeDisabled();
    await expect(page.locator(".atlas-cams button", {hasText: "Ride along"})).toBeHidden();
    // Choose a bus from the list: it is followed, and it is in the address.
    await key(page, "bus-pick").selectOption(expected[0]);
    await expect.poll(async () => (await state(page)).focus).toBe(expected[0]);
    expect((await state(page)).cam).toBe("follow");
    await expect(page).toHaveURL(new RegExp(`bus=${expected[0]}`));
    await expect(panel(page)).toContainText(`Bus ${expected[0]}`);
    // The transport steps five minutes in the fleet.
    await page.locator('.atlas-transport [aria-label="Next stop"]').click();
    expect((await state(page)).t).toBe(32700);
    // Out: the 2D page is at the same day and time.
    await page.locator(".atlas-exit").click();
    await closed(page);
    await expect(page.locator("#replay-clock")).toHaveValue("32700");
    await expect(page.locator("#atlas-help")).toContainText("The 3D view shows the same buses");
    await expect(page.locator("#atlas-open")).toBeFocused();
    await expectClean(page, problems);
  });

  test("the time slider works from the keyboard, and keys stay inside the view", async ({page, problems}) => {
    await page.goto("replay.html?view=3d&t=32400#2026-11-20");
    await ready(page);
    const range = page.locator(".atlas-range");
    await range.focus();
    await expect(range).toBeFocused();
    await page.keyboard.press("ArrowRight");
    expect((await state(page)).t).toBe(32420);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    expect((await state(page)).t).toBe(32380);
    await page.keyboard.press("PageUp");
    expect((await state(page)).t).toBe(32680);
    await page.keyboard.press("PageDown");
    expect((await state(page)).t).toBe(32380);
    await expect(range).toHaveAttribute("aria-valuetext", /8:59:40 AM/);
    await page.keyboard.press("Home");
    const lo = (await state(page)).t;
    expect(await range.evaluate(r => +r.min)).toBe(lo);
    await page.keyboard.press("End");
    expect((await state(page)).t).toBe(await range.evaluate(r => +r.max));
    await expect(range).toBeFocused();
    // Space on the model plays and pauses; in a list it does what a list does.
    await page.locator(".atlas-canvas").focus();
    await page.keyboard.press("Space");
    await expect.poll(async () => (await state(page)).playing).toBe(true);
    await page.keyboard.press("Space");
    await expect.poll(async () => (await state(page)).playing).toBe(false);
    // The arrows on the model step five minutes in the fleet.
    const t = (await state(page)).t;
    await page.keyboard.press("ArrowRight");
    expect((await state(page)).t).toBeCloseTo(Math.min(t + 300, await range.evaluate(r => +r.max)), 0);
    await expectClean(page, problems);
  });

  test("Tab stays inside the view, every stop shows where it is, and Escape is not a trap", async ({page, problems}) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    await expect(page.locator(".atlas-exit")).toBeFocused();
    const seen = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const at = await page.evaluate(() => {
        const e = document.activeElement;
        if (!e || e === document.body) return null;
        const c = getComputedStyle(e), r = e.getBoundingClientRect();
        return {
          inside: !!e.closest(".atlas-root"), tag: e.tagName, name: (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30),
          ring: (c.outlineStyle !== "none" && parseFloat(c.outlineWidth) >= 2) || c.boxShadow !== "none",
          shown: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
        };
      });
      if (at == null) continue;  // the browser's own bar, between the last stop and the first
      seen.push(at);
    }
    expect(seen.length).toBeGreaterThan(15);
    expect(seen.filter(a => !a.inside).map(a => a.name), "focus outside the 3D view while it is open").toEqual([]);
    expect(seen.filter(a => !a.ring).map(a => `${a.tag} ${a.name}`), "stops with no visible focus").toEqual([]);
    expect(seen.filter(a => !a.shown).map(a => `${a.tag} ${a.name}`), "stops out of view").toEqual([]);
    await expectClean(page, problems);
  });

  test("the panel keeps the focus where it was when its text changes", async ({page, problems}) => {
    await openStory(page);
    await unfold(page);
    await key(page, "chapter").focus();
    await page.keyboard.press("Enter");
    await expect(panel(page)).toContainText("Through Freeland");
    await expect(key(page, "chapter")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel(page)).toContainText("Just inside the window");
    await expect(key(page, "chapter")).toBeFocused();
    await expectClean(page, problems);
  });

  // --- case 4: on and off, and when the graphics fail -------------------------------------------

  test("on and off four times: everything it made is taken away each time", async ({page, problems}) => {
    await open(page, "replay");
    const counts = [];
    for (let i = 0; i < 4; i++) {
      await page.locator("#atlas-open").click();
      await ready(page);
      counts.push(await page.evaluate(() => document.querySelector(".atlas-root").atlas.info()));
      expect(await page.evaluate(() => document.querySelectorAll("canvas.atlas-canvas").length)).toBe(1);
      await page.locator(".atlas-exit").click();
      await closed(page);
    }
    // The same scene each time: nothing is left over to pile up.
    for (const c of counts.slice(1)) expect(c).toEqual(counts[0]);
    expect(counts[0].geometries).toBeGreaterThan(5);
    expect(counts[0].textures).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.querySelectorAll("link[data-atlas]").length), "the stylesheet is added once").toBe(1);
    // The 2D page still runs.
    await page.locator("#replay-clock").evaluate(c => { c.value = 36000; c.dispatchEvent(new Event("input", {bubbles: true})); });
    await expect(page.locator(".replay-time")).toHaveText(/10:00/);
    await expectClean(page, problems);
  });

  test("a lost graphics context: back to the 2D page at the selected moment, and it can be opened again", async ({page, problems}) => {
    await storyDayLive(page);
    await page.goto(`replay.html?view=3d&t=${COUPEVILLE}&bus=127#2026-12-14`);
    await ready(page);
    expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-14", t: COUPEVILLE, focus: "127"});
    await page.evaluate(() => document.querySelector(".atlas-root").atlas.loseContext());
    await closed(page);
    await expect(page.locator("#atlas-help")).toContainText("The 3D view stopped");
    await expect(page.locator("#day-pick")).toHaveValue("2026-12-14");
    // The slider moves in 20-second steps: 9:22:40 is the step at 9:22:49.
    await expect(page.locator("#replay-clock")).toHaveValue("33760");
    await expect(page).not.toHaveURL(/view=3d/);
    await page.locator("#atlas-open").click();
    await ready(page);
    expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-14", t: 33760});
    expect(problems.filter(p => !/Context Lost/i.test(p))).toEqual([]);
  });

  test("a browser without WebGL: the 2D page stays, and says why", async ({page, problems}) => {
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return /webgl/i.test(kind) ? null : real.call(this, kind, ...rest);
      };
    });
    const asked = [];
    page.on("request", r => { if (/three-|atlas-geo-/.test(r.url())) asked.push(r.url()); });
    await open(page, "replay", {query: `?story=${STORY}&t=${COUPEVILLE}`});
    await closed(page);
    await expect(page.locator("#atlas-help")).toContainText("This browser cannot draw the 3D view");
    await expect(page).not.toHaveURL(/story=/);
    expect(asked, "the drawing library and the terrain are not fetched for a browser that cannot use them").toEqual([]);
    await expect(page.locator("#replay-clock")).toBeEnabled();
    await page.locator("#atlas-open").click();
    await expect(page.locator("#atlas-help")).toContainText("This browser cannot draw the 3D view");
    await closed(page);
    await expectClean(page, problems);
  });

  test("a story that does not exist, or a file that fails: a plain message, no other day in its place", async ({page, problems}) => {
    await page.goto("replay.html?story=2026-01-01-none");
    await ready(page);
    await expect(page.locator(".atlas-note")).toContainText("This trip story could not be loaded.");
    expect(await state(page)).toMatchObject({mode: "fleet", story: null, day: "2026-11-20"});
    await unfold(page);
    await expect(panel(page)).toContainText("Fleet / Nov 20, 2026");
    expect(await root(page).innerText()).not.toMatch(/NaN|undefined|Invalid Date|\[object Object\]/);
    expect(problems.filter(p => !/404/.test(p))).toEqual([]);
  });

  for (const scenario of ["empty", "nulls", "hollow", "replay-empty-day", "replay-holiday"]) {
    test(`with ${scenario} data: it opens, says what is missing, and writes no broken value`, async ({page, problems}) => {
      await useScenario(page, scenario);
      await page.goto("replay.html?view=3d");
      await settle(page);
      // Without a list of days the page has no 3D button to offer; the address still opens the view.
      await ready(page);
      const text = await root(page).innerText();
      expect(text).not.toMatch(/NaN|undefined|Invalid Date|\[object Object\]/);
      await page.locator(".atlas-exit").click();
      await closed(page);
      expect(problems.filter(p => !/404|503/.test(p))).toEqual([]);
    });
  }

  // --- look, reach and reading ---------------------------------------------------------------

  test("light and dark: the view follows the site's theme", async ({page, problems}, info) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    const dark = info.project.name.endsWith("dark");
    const colors = await page.evaluate(() => {
      const c = sel => getComputedStyle(document.querySelector(sel));
      return {header: c(".atlas-header").backgroundColor, text: c(".atlas-panel").color, panel: c(".atlas-panel").backgroundColor,
        font: c(".atlas-panel").fontFamily, body: document.body.classList.contains("quarto-dark")};
    });
    expect(colors.body).toBe(dark);
    expect(colors.font).toContain("Atlas Sans");
    if (dark) expect(colors).toMatchObject({text: "rgb(234, 242, 239)", panel: "rgb(15, 36, 40)"});
    else expect(colors).toMatchObject({text: "rgb(20, 47, 53)", panel: "rgb(249, 248, 242)"});
    await expect.poll(() => page.evaluate(() => document.fonts.check('600 15px "Atlas Sans"'))).toBe(true);
    await expectClean(page, problems);
  });

  test("passes the accessibility scan: story, evidence and fleet", async ({page, problems}) => {
    const scan = async what => {
      const found = await page.evaluate(async () => {
        const r = await window.axe.run(document.querySelector(".atlas-root"), {runOnly: {type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]}});
        return r.violations.map(v => ({id: v.id, help: v.help, nodes: v.nodes.slice(0, 4).map(n => `${n.target.join(" ")}: ${n.failureSummary?.split("\n").slice(1, 3).join(" ")}`)}));
      });
      expect(found, `accessibility problems, ${what}`).toEqual([]);
    };
    await openStory(page, `&t=${ARNOLD}`);
    await page.addScriptTag({content: axeSource});
    await unfold(page);
    await scan("the story");
    await key(page, "list").click();
    await scan("the list of stops");
    await key(page, "evidence").click();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await scan("trip evidence");
    await page.locator('dialog.atlas-evidence button[aria-label="Close"]').click();
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await unfold(page);
    await key(page, "fleet-newest").click();
    await expect(panel(page)).toContainText(/buses reporting/);
    await unfold(page);
    await scan("the fleet");
    await page.locator(".atlas-circle").click();
    await expect(page.locator("dialog.atlas-dialog[open]")).toBeVisible();
    await scan("About this map");
    await expectClean(page, problems);
  });

  test("on a phone every control is at least 44 pixels, and the page does not scroll sideways", async ({page, problems}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a phone's screen");
    await openStory(page, `&t=${COUPEVILLE}`);
    // One exception, written down here. A tag over the map (a bus, a stop)
    // sits where the thing is, and a 44-pixel tag would hide the map on a
    // phone. Each does what a full-size control also does: "Follow bus", the
    // list of buses and the list of stops in the panel. Tags keep the 24
    // pixels of WCAG 2.5.8.
    const small = async () => page.evaluate(() => [...document.querySelectorAll(".atlas-root button, .atlas-root select, .atlas-root summary, .atlas-root input, .atlas-root a.atlas-wide, .atlas-root a.atlas-brand")]
      .filter(e => e.checkVisibility?.({visibilityProperty: true}) !== false && !e.closest("dialog:not([open])"))
      .map(e => ({r: e.getBoundingClientRect(), least: e.closest(".atlas-labels") ? 24 : 43.5, name: (e.getAttribute("aria-label") ?? e.textContent ?? e.className).trim().slice(0, 28)}))
      .filter(x => x.r.width > 0 && (x.r.width < x.least || x.r.height < x.least))
      .map(x => `${x.name} ${Math.round(x.r.width)}x${Math.round(x.r.height)}`));
    expect(await small(), "controls under 44 pixels, panel folded").toEqual([]);
    await unfold(page);
    expect(await small(), "controls under 44 pixels, panel open").toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await expectClean(page, problems);
  });

  test("at 320 pixels wide nothing is cut off or pushed sideways, and zoom is allowed", async ({page, problems}) => {
    await page.setViewportSize({width: 320, height: 640});
    await openStory(page, `&t=${COUPEVILLE}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const cut = await page.evaluate(() => [...document.querySelectorAll(".atlas-header > *, .atlas-header button, .atlas-cams, .atlas-modes, .atlas-tools, .atlas-panel, .atlas-dock > *")]
      .filter(e => e.checkVisibility?.() !== false).map(e => ({r: e.getBoundingClientRect(), name: e.className})).filter(x => x.r.width > 0 && (x.r.left < -1 || x.r.right > innerWidth + 1)).map(x => x.name));
    expect(cut, "parts beyond the edge of the screen").toEqual([]);
    expect(await page.evaluate(() => document.querySelector('meta[name="viewport"]')?.content ?? "")).not.toMatch(/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\D|$)/);
    await expectClean(page, problems);
  });

  test("opening and closing the view does not move the page under it", async ({page, problems}) => {
    await page.addInitScript(() => {
      window.__shift = 0;
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value;
      }).observe({type: "layout-shift", buffered: true});
    });
    await open(page, "replay");
    const before = await page.evaluate(() => ({shift: window.__shift, top: document.querySelector("#atlas-entry").getBoundingClientRect().top + scrollY}));
    await page.locator("#atlas-open").click();
    await ready(page);
    await page.locator(".atlas-exit").click();
    await closed(page);
    await page.waitForTimeout(700);
    const after = await page.evaluate(() => ({shift: window.__shift, top: document.querySelector("#atlas-entry").getBoundingClientRect().top + scrollY}));
    expect(after.top).toBe(before.top);
    expect(after.shift - before.shift, "layout shift from opening and closing").toBeLessThan(0.05);
    await expectClean(page, problems);
  });
});
