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
import {expect, expectClean, guard, open, settle, test} from "./fixtures.mjs";
import {useScenario} from "./scenarios.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const STORY = "2026-12-14-1155179";
const story = JSON.parse(fs.readFileSync(path.resolve(here, "../../site/atlas/stories", `${STORY}.json`), "utf8"));
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

// The story's moments (seconds after midnight, Pacific): the published
// estimates at four of its ten timetable stops.
const CLINTON = 30950, COUPEVILLE = 33769, ARNOLD = 34785, HARBOR = 35627;
// What the 3D view loads, by kind.
// The view's own files. Since the site shell of P3 the theme serves the same
// faces to every page from its own copy (site_libs/bootstrap/vendor/), which
// is the page's, not the view's.
const IS_3D = /\/atlas\/|(?<!\/site_libs\/bootstrap)\/vendor\/(three-|atlas-geo-|dm-sans-|ibm-plex-mono-|instrument-serif-)/;

// These are the tests of the 3D view as it was approved before the flat map
// was added (Service Atlas P1). They run with the flat map's switch off
// (window.OITD_ATLAS_FLAT = false, one line of site/replay.qmd), which must
// give that page back exactly: a trip story opens in the 3D model, a lost
// graphics context or a browser without WebGL goes back to the 2D page, and
// no part of the flat map is asked for. The flat map, and the 3D model
// beside it, are tested in atlas-flat.spec.mjs.
export async function flatOff(context) {
  await context.route("**/replay.html*", async route => {
    const response = await route.fetch();
    const html = await response.text();
    if (!html.includes("window.OITD_ATLAS_FLAT = true;")) throw new Error("the page has no flat-map switch to turn off");
    await route.fulfill({response, body: html.replace("window.OITD_ATLAS_FLAT = true;", "window.OITD_ATLAS_FLAT = false;")});
  });
}

test.describe("the 3D view", () => {
  test.describe.configure({timeout: 120_000});
  const reliefAsked = [];
  test.beforeEach(async ({context, page}) => {
    reliefAsked.length = 0;
    await flatOff(context);
    page.on("request", r => { if (/\/vendor\/atlas-relief-/.test(r.url())) reliefAsked.push(r.url()); });
  });
  test.afterEach(() => { expect(reliefAsked, "the flat map's files, asked for with its switch off").toEqual([]); });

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
    // "icon" is the page's own favicon. The full Chrome build asks for it
    // again after an address change made with the History API when the server
    // does not let it be kept (the test server sends no-store); the headless
    // shell never asks for icons. The requests are counted here, not hidden.
    const kinds = {script: [], style: [], terrain: [], data: [], font: [], icon: [], other: []};
    for (const r of seen) {
      const url = new URL(r.url()), file = url.pathname;
      const body = await r.body().catch(() => Buffer.alloc(0));
      // Text is counted as a server sends it (gzip); pictures and fonts are already packed.
      const packed = /\.(jpg|png|woff2)$/.test(file) ? body.length : gzipSync(body).length;
      const kind = /\/vendor\/atlas-geo-/.test(file) ? "terrain" : /\.woff2$/.test(file) ? "font" : /\.css$/.test(file) ? "style"
        : /\.m?js$/.test(file) ? "script" : /\/data\/|\/atlas\/stories\//.test(file) ? "data" : /\/favicon(-32)?\.(svg|png)$/.test(file) ? "icon" : "other";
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
    // Opening writes the address twice (the button's step, then the view's own
    // address), so the icon is asked for at most twice, and it is a small file.
    expect(kinds.icon.length, `requests for the page's icon: ${kinds.icon.map(r => r[0]).join(" ")}`).toBeLessThanOrEqual(2);
    expect(total("icon") / 1024, "the page's icon").toBeLessThanOrEqual(4);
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
    // The whole second, rounded down: a second that has not come yet is not written.
    expect(s.second).toBe(Math.floor(s.t));
    await expect(page).toHaveURL(new RegExp(`t=${Math.floor(s.t)}&`));
    await expectClean(page, problems);
  });

  test("ride along changes the view only: the second and the pause stay, and with reduced motion the camera is cut", async ({page, problems}) => {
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
    // With motion on as well: Island, Follow and Ride are three views of one
    // paused second (Figma 40:114). The bus, the stop and the address stay.
    const now = () => page.evaluate(() => {
      const s = document.querySelector(".atlas-root").atlas.state();
      return {second: s.second, playing: s.playing, t: new URLSearchParams(location.search).get("t"), stop: document.querySelector(".atlas-last-name")?.textContent};
    });
    const paused = await now();
    expect(paused).toMatchObject({second: COUPEVILLE, playing: false, t: String(COUPEVILLE)});
    for (const [name, cam] of [["Overview", "overview"], ["Follow bus", "follow"], ["Ride along", "ride"]]) {
      await page.locator(".atlas-cams button", {hasText: name}).click();
      await page.waitForTimeout(700);
      expect((await state(page)).cam).toBe(cam);
      expect(await now(), name).toEqual(paused);
    }
    // Play moves the time, and a camera change does not stop it.
    await page.locator(".atlas-play").click();
    await expect.poll(async () => (await state(page)).second).toBeGreaterThan(COUPEVILLE);
    await page.locator(".atlas-cams button", {hasText: "Follow bus"}).click();
    expect((await state(page)).playing).toBe(true);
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
    await expect(panel(page)).toContainText("No fleet replay for December 14, 2026");
    await unfold(page);
    await expect(panel(page)).toContainText("The fleet replay does not have December 14, 2026.");
    expect(await state(page)).toMatchObject({mode: "fleet", day: null, wanted: "2026-12-14", buses: []});
    // The day's name stands over no buses at all: never over another day's.
    await expect(page.locator(".atlas-labels .atlas-bus, .atlas-labels .atlas-pin")).toHaveCount(0);
    await expect(panel(page).locator('[data-key="bus-pick"]')).toHaveCount(0);
    await expect(page.locator(".atlas-clock")).toHaveText("–");
    // With no clock there is no slider and no cursor: nothing is drawn where the chart would be.
    await expect(page.locator(".atlas-range")).toBeHidden();
    await expect(page.locator(".atlas-scrub")).toBeHidden();
    await expect(page.locator(".atlas-modes .atlas-day option:checked")).toHaveText("Dec 14 (not in the replay)");
    await expect(root(page)).not.toContainText("Nov 20, 2026");
    // The address keeps the day, the time and the bus that were asked for.
    await expect(page).toHaveURL(new RegExp(`view=3d&t=${COUPEVILLE}&bus=127&cam=overview#2026-12-14$`));
    // Back: the story, at the same stop, time, vehicle and camera.
    await page.goBack();
    await expect(panel(page)).toContainText("Clinton → Oak Harbor");
    expect(await state(page)).toMatchObject(want);
    // Forward, and the way back by the panel's own button.
    await page.goForward();
    await expect(panel(page)).toContainText("No fleet replay for December 14, 2026");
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
    await expect(page.locator("#atlas-help")).toHaveText("You were viewing December 14, 2026 at 8:35:50 AM. That day is not in the 2D replay. The replay now shows November 20, 2026 at 8:00 AM.");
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
    // The page is at the same day and the same second, and only then says so.
    await expect(page.locator("#atlas-help")).toHaveText("The 3D view stopped working. The 2D replay below is at the same day and time: December 14, 2026 at 9:22:49 AM. You can open the 3D view again.");
    await expect(page.locator("#day-pick")).toHaveValue("2026-12-14");
    await expect(page.locator("#replay-clock")).toHaveValue(String(COUPEVILLE));
    await expect(page.locator(".replay-time")).toHaveText("9:22:49 AM");
    await expect(page).not.toHaveURL(/view=3d/);
    await page.locator("#atlas-open").click();
    await ready(page);
    expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-14", t: COUPEVILLE});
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
    // The day the address asks for is not in the replay: both dates are named, and nothing is called "the same".
    await expect(page.locator("#atlas-help")).toHaveText("This browser cannot draw the 3D view (it needs WebGL 2). The address asks for December 14, 2026 at 9:22:49 AM. That day is not in the 2D replay. The replay now shows November 20, 2026 at 8:00 AM.");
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

  // --- corrections after the independent review of c26e7f1 (handoff, section 09) ---------------
  //
  // R1 to R5 are the review's findings. Each has the review's own case and
  // stricter ones beside it. No test here waits a fixed time for a file: the
  // view says when its requests have settled (atlas.idle()).

  // The replay as it will be after the story's day has left it: two later days.
  const fixtureDay = () => fs.readFileSync(path.resolve(here, process.env.SITE_DIR ?? "../../site/_site", "data/views/replay/2026-11-20.json"), "utf8");
  async function laterReplay(page) {
    await page.route("**/data/views/replay/index.json", r => r.fulfill({json: {days: ["2026-12-15", "2026-12-16"]}}));
    for (const d of ["2026-12-15", "2026-12-16"]) {
      await page.route(`**/data/views/replay/${d}.json`, r => r.fulfill({body: fixtureDay().replace('"2026-11-20"', `"${d}"`), contentType: "application/json"}));
    }
  }
  const USUAL = "The 3D view shows the same buses on a model of the islands. It loads about 3.4 MB when you open it.";
  const idle = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.idle());
  const loads = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.loads());
  // What the 2D page says about one bus: on its marker, and in its row of the table.
  const flat = page => page.evaluate(() => ({
    day: document.querySelector("#day-pick")?.value ?? null,
    clock: document.querySelector("#replay-clock")?.value ?? null,
    time: document.querySelector(".replay-time")?.textContent ?? null,
    marker: document.querySelector('.bus-marker[aria-label^="Bus 127:"]')?.getAttribute("aria-label") ?? null,
    row: [...document.querySelectorAll(".replay-list tbody tr")].map(r => [...r.children].map(c => c.textContent.trim())).find(c => c[0] === "127") ?? null,
    caption: document.querySelector(".replay-list caption")?.textContent ?? null,
    summary: document.querySelector(".replay-summary")?.textContent ?? null,
  }));
  const withoutNetworkNoise = problems => problems.filter(p => !/ERR_FAILED|Failed to load resource|could not (start|be opened)/.test(p));

  test.describe("R1: the exact second goes from 3D to 2D and back", () => {
    // Bus 127's last timed stop changes from on time to late in one second, at 9:39:45.
    for (const [name, t, clock, pill, word, status] of [
      ["one second before Arnold Road", ARNOLD - 1, "9:39:44 AM", "On time", "on time", "On time"],
      ["at Arnold Road", ARNOLD, "9:39:45 AM", "Late", "late", "Late"],
      ["at Coupeville", COUPEVILLE, "9:22:49 AM", "On time", "on time", "On time"],
      ["at the arrival at Harbor Station", HARBOR, "9:53:47 AM", "Late", "late", "Late"],
    ]) {
      test(`${name} (${t})`, async ({page, problems}) => {
        await storyDayLive(page);
        await openStory(page, `&t=${t}`);
        expect((await state(page)).t).toBe(t);
        await expect(panel(page).locator(".atlas-status")).toHaveText(pill);
        await page.locator(".atlas-exit").click();
        await closed(page);
        // The 2D page: the same day, the same second, and the same result for the bus.
        await expect(page.locator("#replay-clock")).toHaveValue(String(t));
        await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", `Bus 127: Route 1, ${word} at its last timed stop`);
        const two = await flat(page);
        expect(two).toMatchObject({day: "2026-12-14", clock: String(t), time: clock, caption: `Buses at ${clock}`});
        expect(two.summary).toContain(`At ${clock} on December 14, 2026`);
        expect(two.row, "bus 127 in the table").not.toBeNull();
        expect(two.row[3]).toBe(status);
        await expect(page.locator("#replay-clock")).toHaveAttribute("aria-valuetext", clock);
        await expect(page.locator("#atlas-help")).toHaveText(USUAL);
        // And back into 3D from the page: the same second again.
        await page.locator("#atlas-open").click();
        await ready(page);
        expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-14", t});
        await expect(page).toHaveURL(new RegExp(`view=3d&t=${t}&`));
        await unfold(page);
        await key(page, "bus-pick").selectOption("127");
        await expect(panel(page).locator(".atlas-status")).toHaveText(pill);
        await expectClean(page, problems);
      });
    }

    test("the 2D clock holds any second; its keys, a drag and Play move in 20-second steps", async ({page, problems}) => {
      await storyDayLive(page);
      await openStory(page, `&t=${ARNOLD}`);
      await page.locator(".atlas-exit").click();
      await closed(page);
      const clock = page.locator("#replay-clock");
      await expect(clock).toHaveValue(String(ARNOLD));
      await expect(clock).toHaveAttribute("step", "1");
      await clock.focus();
      // From a second between two steps, an arrow goes to the next step, not 20 seconds on.
      await page.keyboard.press("ArrowRight");
      await expect(clock).toHaveValue("34800");
      await page.keyboard.press("ArrowLeft");
      await expect(clock).toHaveValue("34780");
      await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", /on time at its last timed stop/);
      await page.keyboard.press("ArrowRight");
      await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", /late at its last timed stop/);
      await page.keyboard.press("PageUp");
      await expect(clock).toHaveValue("35100");
      await page.keyboard.press("PageDown");
      await expect(clock).toHaveValue("34800");
      // A drag lands on a step.
      await clock.evaluate(el => { el.value = 34791; el.dispatchEvent(new Event("input", {bubbles: true})); });
      await expect(clock).toHaveValue("34800");
      // An exact second again, then Play: its first step is back on the 20-second times.
      await clock.evaluate(el => el.dispatchEvent(new CustomEvent("replay:seek", {detail: 34785})));
      await expect(clock).toHaveValue("34785");
      await expect(page.locator(".replay-time")).toHaveText("9:39:45 AM");
      await page.locator(".replay-play").click();
      await expect.poll(async () => Number(await clock.inputValue())).toBeGreaterThan(34785);
      await page.locator(".replay-play").click();
      expect(Number(await clock.inputValue()) % 20).toBe(0);
      await expectClean(page, problems);
    });
  });

  test.describe("R2: when the view fails, the page says which day and time it shows", () => {
    test("a lost context after the story's day has left the replay: both dates, and no word of the same moment", async ({page, problems}) => {
      await laterReplay(page);
      await openStory(page, `&t=${COUPEVILLE}`);
      await page.evaluate(() => document.querySelector(".atlas-root").atlas.loseContext());
      await closed(page);
      await expect(page.locator("#day-pick")).toHaveValue("2026-12-16");
      await expect(page.locator("#atlas-help")).toHaveText("The 3D view stopped working. You were viewing December 14, 2026 at 9:22:49 AM. The 2D replay keeps the last 2 days and no longer has that day. The replay now shows December 16, 2026 at 8:00 AM. You can open the 3D view again.");
      expect(await page.locator("#atlas-help").innerText()).not.toMatch(/same moment|same buses|same day/i);
      // The address names the day the page shows.
      await expect(page).toHaveURL(/replay\.html#2026-12-16$/);
      expect(withoutNetworkNoise(problems).filter(p => !/Context Lost/i.test(p))).toEqual([]);
    });

    test("no WebGL, with the story's day still in the replay: the page goes to that day and second, and then says so", async ({page, problems}) => {
      await page.addInitScript(() => {
        const real = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/i.test(kind) ? null : real.call(this, kind, ...rest); };
      });
      await storyDayLive(page);
      await open(page, "replay", {query: `?story=${STORY}&t=${ARNOLD}`});
      await closed(page);
      await expect(page.locator("#atlas-help")).toHaveText("This browser cannot draw the 3D view (it needs WebGL 2). The 2D replay below is at the same day and time: December 14, 2026 at 9:39:45 AM.");
      expect(await flat(page)).toMatchObject({day: "2026-12-14", clock: String(ARNOLD), time: "9:39:45 AM", marker: "Bus 127: Route 1, late at its last timed stop"});
      // December 14 is the newest day here, so the page's address needs no day.
      await expect(page).toHaveURL(/replay\.html(#2026-12-14)?$/);
      await expectClean(page, problems);
    });

    test("no WebGL, with a fleet address of a day that has left the replay", async ({page, problems}) => {
      await page.addInitScript(() => {
        const real = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/i.test(kind) ? null : real.call(this, kind, ...rest); };
      });
      await laterReplay(page);
      await open(page, "replay", {query: `?view=3d&t=${COUPEVILLE}&bus=127`, hash: "#2026-12-14"});
      await closed(page);
      await expect(page.locator("#atlas-help")).toHaveText("This browser cannot draw the 3D view (it needs WebGL 2). The address asks for December 14, 2026 at 9:22:49 AM. The 2D replay keeps the last 2 days and no longer has that day. The replay now shows December 16, 2026 at 8:00 AM.");
      await expect(page).toHaveURL(/replay\.html#2026-12-16$/);
      await expectClean(page, problems);
    });

    test("the view's code does not arrive, for a story whose day has left the replay", async ({page, problems}) => {
      await laterReplay(page);
      let asked = 0;
      await page.route("**/atlas/atlas.js*", r => (++asked === 1 ? r.abort() : r.fallback()));
      await open(page, "replay", {query: `?story=${STORY}&t=${COUPEVILLE}`});
      await closed(page);
      await expect(page.locator("#atlas-help")).toHaveText("The 3D view could not be loaded. Check your connection, then try again. The address asks for December 14, 2026 at 9:22:49 AM. The 2D replay keeps the last 2 days and no longer has that day. The replay now shows December 16, 2026 at 8:00 AM.");
      await expect(page).toHaveURL(/replay\.html#2026-12-16$/);
      // The story link still works: the second request for the code succeeds.
      await page.locator("#atlas-story").click();
      await ready(page);
      expect(asked).toBeGreaterThan(1);
      expect(await state(page)).toMatchObject({mode: "story", story: STORY});
      expect(withoutNetworkNoise(problems)).toEqual([]);
    });
  });

  test.describe("R3: an address with a day that has left the replay keeps that day", () => {
    const asUnavailable = async page => {
      expect(await state(page)).toMatchObject({mode: "fleet", day: null, wanted: "2026-12-14", buses: []});
      await expect(panel(page)).toContainText("No fleet replay for December 14, 2026");
      await expect(page.locator(".atlas-labels .atlas-bus, .atlas-labels .atlas-pin")).toHaveCount(0);
      await expect(page.locator(".atlas-modes .atlas-day option:checked")).toHaveText("Dec 14 (not in the replay)");
      await expect(page).toHaveURL(new RegExp(`view=3d&t=${COUPEVILLE}&bus=127&cam=overview#2026-12-14$`));
    };

    test("story to fleet, reload, Back, Forward, and the same address in a new tab", async ({page, context, baseURL, problems}) => {
      await laterReplay(page);
      await openStory(page, `&t=${COUPEVILLE}`);
      await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
      await asUnavailable(page);
      await unfold(page);
      await expect(panel(page)).toContainText("The fleet replay keeps the last 2 days. It no longer has December 14, 2026.");
      await page.reload();
      await ready(page);
      await asUnavailable(page);
      await page.goBack();
      await expect(panel(page)).toContainText("Clinton → Oak Harbor");
      expect(await state(page)).toMatchObject({mode: "story", t: COUPEVILLE, focus: "127"});
      await page.goForward();
      await asUnavailable(page);
      // Shared: the address alone, in another tab.
      // The second tab gets the same answers for outside addresses, and its problems count too.
      const other = await context.newPage();
      await guard(other, {baseURL, problems});
      await laterReplay(other);
      await other.goto(page.url());
      await ready(other);
      await asUnavailable(other);
      await other.close();
      expect(withoutNetworkNoise(problems)).toEqual([]);
    });

    test("a saved address cannot follow bus 127 on another day; another day comes only when asked for", async ({page, problems}) => {
      await laterReplay(page);
      await page.goto(`replay.html?view=3d&t=${COUPEVILLE}&bus=127#2026-12-14`);
      await ready(page);
      await asUnavailable(page);
      expect((await state(page)).cam).toBe("overview");
      // The explicit step to another day, which Back undoes.
      await unfold(page);
      await key(page, "fleet-newest").click();
      await expect(panel(page)).toContainText(/\d+ buses reporting/);
      expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-16", wanted: "2026-12-16", focus: ""});
      await expect(page).toHaveURL(/view=3d&t=28800&cam=overview#2026-12-16$/);
      await page.goBack();
      await asUnavailable(page);
      await expectClean(page, problems);
    });

    test("an address with no day gets the page's day; leaving a day that is not there says so", async ({page, problems}) => {
      await laterReplay(page);
      await page.goto("replay.html?view=3d");
      await ready(page);
      expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-16"});
      await page.goto(`replay.html?view=3d&t=${COUPEVILLE}&bus=127#2026-12-14`);
      await ready(page);
      await asUnavailable(page);
      await page.locator(".atlas-exit").click();
      await closed(page);
      await expect(page.locator("#day-pick")).toHaveValue("2026-12-16");
      await expect(page.locator("#atlas-help")).toHaveText("You were viewing December 14, 2026 at 9:22:49 AM. The 2D replay keeps the last 2 days and no longer has that day. The replay now shows December 16, 2026 at 8:00 AM.");
      await expect(page).toHaveURL(/replay\.html#2026-12-16$/);
      await page.goBack();
      await ready(page);
      await asUnavailable(page);
      await expectClean(page, problems);
    });

    test("the 2D page with an address of a day that has left the replay says so, and its 3D button shows the day on the page", async ({page, problems}) => {
      await laterReplay(page);
      await open(page, "replay", {hash: "#2026-12-14"});
      await expect(page.locator("#day-pick")).toHaveValue("2026-12-16");
      await expect(page.locator("#atlas-help")).toHaveText("This address asks for the replay of December 14, 2026. The replay keeps the last 2 days and no longer has that day. The page shows December 16, 2026.");
      await page.locator("#atlas-open").click();
      await ready(page);
      expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-16", wanted: "2026-12-16"});
      await expect(page).toHaveURL(/#2026-12-16$/);
      await expectClean(page, problems);
    });

    test("the sentence that names the day on the page stays while the clock moves, and goes when the reader picks another day", async ({page, problems}) => {
      await laterReplay(page);
      await open(page, "replay", {hash: "#2026-12-14"});
      const line = page.locator("#atlas-help");
      await expect(line).toHaveText("This address asks for the replay of December 14, 2026. The replay keeps the last 2 days and no longer has that day. The page shows December 16, 2026.");
      await page.locator("#replay-clock").evaluate(c => { c.value = 36000; c.dispatchEvent(new Event("input", {bubbles: true})); });
      await expect(page.locator(".replay-time")).toHaveText("10:00 AM");
      await expect(line).toContainText("The page shows December 16, 2026.");
      await page.locator("#day-pick").selectOption("2026-12-15");
      await expect(line).toHaveText("This address asks for the replay of December 14, 2026. The replay keeps the last 2 days and no longer has that day.");
      await expectClean(page, problems);
    });
  });

  test.describe("R4: only the latest request is shown", () => {
    // Three days with the same buses; one of them answers when the test says so.
    async function slowDays(page, slow, answer) {
      await page.route("**/data/views/replay/index.json", r => r.fulfill({json: {days: ["2026-11-18", "2026-11-19", "2026-11-20"]}}));
      let release;
      const gate = new Promise(done => { release = done; });
      await page.route(`**/data/views/replay/${slow}.json`, async r => { await gate; await answer(r).catch(() => {}); });
      const quick = slow === "2026-11-18" ? "2026-11-19" : "2026-11-18";
      await page.route(`**/data/views/replay/${quick}.json`, r => r.fulfill({json: story.replay}));
      return release;
    }

    for (const [how, answer] of [["arrives late", r => r.fulfill({json: story.replay})], ["fails late", r => r.abort()]]) {
      test(`a day's file that ${how} does not replace the day chosen after it`, async ({page, problems}) => {
        const release = await slowDays(page, "2026-11-18", answer);
        await page.goto("replay.html?view=3d#2026-11-20");
        await ready(page);
        const asked = page.waitForRequest("**/data/views/replay/2026-11-18.json");
        await page.locator(".atlas-day").selectOption("2026-11-18");
        await asked;
        // While the file is on its way the view says so, and shows the day it has.
        await expect(page.locator(".atlas-note")).toHaveText("Loading the buses of November 18, 2026…");
        expect((await state(page)).day).toBe("2026-11-20");
        await page.locator(".atlas-day").selectOption("2026-11-19");
        await expect.poll(async () => (await state(page)).day).toBe("2026-11-19");
        release();
        await idle(page);  // the late answer (and, for a failure, the loader's two retries) has settled
        expect(await loads(page)).toMatchObject({dropped: 1, pending: 0});
        expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-11-19", wanted: "2026-11-19"});
        await expect(page.locator(".atlas-day")).toHaveValue("2026-11-19");
        await expect(page).toHaveURL(/#2026-11-19$/);
        await expect(page.locator("#day-pick")).toHaveValue("2026-11-19");
        await expect(page.locator(".atlas-note")).toBeHidden();
        await expect(panel(page)).not.toContainText("could not be loaded");
        expect(withoutNetworkNoise(problems)).toEqual([]);
      });
    }

    test("a late file does not undo a change to the story, or reach the page after the view has closed", async ({page, problems}) => {
      const release = await slowDays(page, "2026-11-18", r => r.fulfill({json: story.replay}));
      await page.goto("replay.html?view=3d#2026-11-20");
      await ready(page);
      let asked = page.waitForRequest("**/data/views/replay/2026-11-18.json");
      await page.locator(".atlas-day").selectOption("2026-11-18");
      await asked;
      await page.locator(".atlas-modes button", {hasText: "story"}).click();
      await expect(panel(page)).toContainText("Clinton → Oak Harbor");
      // Then a second slow day, and the view is closed before it answers.
      await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
      await expect(panel(page)).toContainText("No fleet replay for December 14, 2026");
      await page.locator(".atlas-day").selectOption("2026-11-18");
      await page.locator(".atlas-exit").click();
      await closed(page);
      const before = await flat(page);
      release();
      await page.waitForResponse("**/data/views/replay/2026-11-18.json").catch(() => {});
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await closed(page);
      expect(await flat(page)).toMatchObject({day: before.day, clock: before.clock});
      await expect(page).not.toHaveURL(/view=3d|2026-11-18/);
      expect(withoutNetworkNoise(problems)).toEqual([]);
    });

    test("the latest day's file fails: the panel says so, keeps the day's name, and Try again asks again", async ({page, problems}) => {
      await page.route("**/data/views/replay/index.json", r => r.fulfill({json: {days: ["2026-11-19", "2026-11-20"]}}));
      let asked = 0;
      await page.route("**/data/views/replay/2026-11-19.json", r => (++asked <= 3 ? r.abort() : r.fulfill({json: story.replay})));
      await page.goto("replay.html?view=3d#2026-11-20");
      await ready(page);
      await page.locator(".atlas-day").selectOption("2026-11-19");
      await expect(panel(page)).toContainText("No fleet replay for November 19, 2026", {timeout: 15_000});
      await unfold(page);
      await expect(panel(page)).toContainText("The buses of November 19, 2026 could not be loaded. Check your connection, then try again.");
      expect(asked).toBe(3);  // the first request and the loader's two retries
      await expect(page).toHaveURL(/#2026-11-19$/);
      await key(page, "fleet-retry").click();
      await expect(panel(page)).toContainText(/\d+ buses reporting/);
      expect(await state(page)).toMatchObject({day: "2026-11-19"});
      expect(withoutNetworkNoise(problems)).toEqual([]);
    });
  });

  test.describe("R5: after a failed download, the next try asks the server again", () => {
    const SAME = "The 3D view could not be loaded. Check your connection, then try again. The 2D replay below is at the same day and time: November 20, 2026 at 8:00 AM.";
    for (const [what, pattern, times, wanted, says = SAME] of [
      // Without the page's own part of the view, the line says only what is certain: the day the page shows.
      ["the page's side of the view", "**/atlas/host.js*", 1, 2, "The 3D view could not be loaded. Check your connection, then try again. The 2D replay below shows November 20, 2026."],
      ["the stylesheet", "**/atlas/atlas.css", 1, 2],
      ["the view's code", "**/atlas/atlas.js*", 1, 2],
      ["the drawing library", "**/vendor/three-0.187.0/three.js*", 1, 2],
      ["the terrain's roads and scenery (with the loader's two retries)", "**/vendor/atlas-geo-1/scene.json", 3, 4],
      ["the terrain picture", "**/vendor/atlas-geo-1/earth.jpg", 1, 2],
    ]) {
      test(`${what}`, async ({page, problems}) => {
        let asked = 0;
        await page.route(pattern, r => (++asked <= times ? r.abort() : r.fallback()));
        await open(page, "replay");
        await page.locator("#atlas-open").click();
        await expect(page.locator("#atlas-help")).toHaveText(says, {timeout: 20_000});
        await closed(page);
        // The address, the button and the focus are as before the try.
        await expect(page).toHaveURL(/replay\.html(#2026-11-20)?$/);
        await expect(page.locator("#atlas-open")).toBeEnabled();
        await expect(page.locator("#atlas-open")).toBeFocused();
        // A stylesheet that failed leaves no <link> behind; without the view's code none was asked for.
        expect(await page.evaluate(() => document.querySelectorAll("link[data-atlas]").length)).toBe(/stylesheet|view's code|page's side/.test(what) ? 0 : 1);
        expect(asked).toBe(times);
        await page.locator("#atlas-open").click();
        await ready(page);
        expect(asked).toBeGreaterThanOrEqual(wanted);
        expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-11-20"});
        expect(await page.evaluate(() => document.querySelectorAll("link[data-atlas]").length)).toBe(1);
        await page.locator(".atlas-exit").click();
        await closed(page);
        await expect(page.locator("#atlas-help")).toHaveText(USUAL);
        expect(withoutNetworkNoise(problems)).toEqual([]);
      });
    }
  });

  test.describe("the estimate is named beside the time", () => {
    test('"Estimated from GPS" is in view in the panel, and the full sentence opens under it', async ({page, problems}, info) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const inView = sel => page.evaluate(sel => {
        const e = document.querySelector(sel), box = document.querySelector(".atlas-panel").getBoundingClientRect();
        if (!e || e.checkVisibility?.({visibilityProperty: true}) === false) return false;
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.top >= box.top && r.bottom <= box.bottom + 0.5 && r.bottom <= innerHeight && r.left >= box.left && r.right <= box.right + 0.5;
      }, sel);
      // Folded (a phone) or open (a desk): the label is beside the time, inside the panel's visible box.
      await expect(panel(page).locator(".atlas-est")).toHaveText("Estimated from GPS");
      expect(await inView(".atlas-panel .atlas-est"), "the label is in view").toBe(true);
      await expect(panel(page).locator(".atlas-last")).toContainText("9:22:49 AM");
      if (info.project.name.startsWith("phone")) {
        // Opening the panel shows the full sentence under the time.
        await unfold(page);
        await expect(panel(page).locator("#atlas-est-full")).toHaveText("Times are estimates from GPS reports. The map shows when the delay changed, not why.");
        expect(await inView("#atlas-est-full")).toBe(true);
      } else {
        // At a desk the sentence is on the map; the label opens a copy under the time.
        await expect(page.locator(".atlas-caveat")).toBeVisible();
        const label = key(page, "estimate");
        await expect(label).toHaveAttribute("aria-expanded", "false");
        await label.focus();
        await page.keyboard.press("Enter");
        await expect(panel(page).locator("#atlas-est-full")).toHaveText("Times are estimates from GPS reports. The map shows when the delay changed, not why.");
        await expect(key(page, "estimate")).toHaveAttribute("aria-expanded", "true");
        await expect(key(page, "estimate")).toBeFocused();
        expect(await inView("#atlas-est-full")).toBe(true);
        // With nothing opened by hand, the whole panel shows without scrolling.
        await page.keyboard.press("Enter");
        expect(await panel(page).evaluate(p => p.scrollHeight - p.clientHeight)).toBeLessThanOrEqual(0);
      }
      await expectClean(page, problems);
    });
  });

  // --- corrections after the second independent review of 1f3bf56 (handoff, section 10) -------
  //
  // N1, N3, N4, N5 and N6 are the review's findings; N2 and N7 were its
  // controls and are kept as tests. Each case waits for a named signal: a
  // request that was seen, the view gone from the page, a step back that has
  // landed (state().stepping), the page's clock at a value. None waits a
  // fixed time for something to happen. The limits of the other tests stand.

  // Two frames of the page: what a late answer would have drawn by then.
  const frames = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  // Hold every answer to an address until release() is called.
  async function hold(page, pattern, answer = r => r.fallback()) {
    let release;
    const gate = new Promise(done => { release = done; });
    await page.route(pattern, async r => { await gate; await answer(r).catch(() => {}); });
    return release;
  }
  const landed = page => expect.poll(async () => (await state(page)).stepping, "the view's own step back has landed").toBe(false);
  const setTime = (page, t) => page.locator(".atlas-range").evaluate((el, t) => {
    el.value = String(t);
    for (const type of ["input", "change"]) el.dispatchEvent(new Event(type, {bubbles: true}));
  }, t);
  // The story as the view says it at one moment, in every place it says it.
  const told = page => page.evaluate(() => {
    const q = sel => document.querySelector(sel);
    return {
      clock: q(".atlas-clock").textContent.replace(/\s+/g, " ").trim(),
      pill: q(".atlas-panel .atlas-status")?.textContent ?? null,
      last: q(".atlas-panel .atlas-last-name")?.textContent ?? null,
      slider: q(".atlas-range").value,
      spoken: q(".atlas-range").getAttribute("aria-valuetext"),
    };
  });
  const STORY_AT = t => new RegExp(`replay\\.html\\?story=${STORY}&t=${t}&cam=follow$`);

  test.describe("N1: an opening that is given up leaves nothing behind", () => {
    for (const [what, pattern, by] of [
      ["the page's side of the view", "**/atlas/host.js*", "#atlas-open"],
      ["the view's code", "**/atlas/atlas.js*", "#atlas-open"],
      ["the stylesheet", "**/atlas/atlas.css", "#atlas-open"],
      ["the drawing library", "**/vendor/three-0.187.0/three.js*", "#atlas-open"],
      ["the terrain's roads and scenery", "**/vendor/atlas-geo-1/scene.json", "#atlas-open"],
      ["the terrain picture", "**/vendor/atlas-geo-1/earth.jpg", "#atlas-open"],
      ["the trip story", `**/atlas/stories/${STORY}.json`, "#atlas-story"],
    ]) {
      test(`Back while ${what} is still on its way, then Forward`, async ({page, problems}) => {
        const release = await hold(page, pattern);
        await open(page, "replay");
        const before = page.url();
        const asked = page.waitForRequest(pattern);
        await page.locator(by).click();
        await asked;
        await page.goBack();
        // At once: the view is gone, the address is the page's, and the page works.
        await closed(page);
        await expect(page).toHaveURL(before);
        await expect(page.locator("#atlas-open")).toBeEnabled();
        await expect(page.locator(by)).toBeFocused();
        await expect(page.locator("#atlas-help")).toHaveText(USUAL);
        await expect(page.locator("#replay-clock")).toBeEnabled();
        // The file arrives after the reader has gone back: nothing comes of it.
        const answered = page.waitForResponse(pattern);
        release();
        await answered;
        await frames(page);
        await closed(page);
        await expect(page).toHaveURL(before);
        await expect(page.locator("#atlas-help")).toHaveText(USUAL);
        // Forward asks for the view again, and gets one view.
        await page.goForward();
        await ready(page);
        expect((await state(page)).mode).toBe(by === "#atlas-story" ? "story" : "fleet");
        await expect(page).toHaveURL(by === "#atlas-story" ? new RegExp(`story=${STORY}`) : /view=3d/);
        expect(await page.evaluate(() => [document.querySelectorAll(".atlas-root").length, document.querySelectorAll("canvas.atlas-canvas").length])).toEqual([1, 1]);
        // And out again by its own button.
        await page.locator(".atlas-exit").click();
        await closed(page);
        await expectClean(page, problems);
      });
    }

    test("Back, then Forward before the file arrives: the latest address wins, with one view", async ({page, problems}) => {
      const release = await hold(page, "**/vendor/atlas-geo-1/scene.json");
      await open(page, "replay");
      let asked = page.waitForRequest("**/vendor/atlas-geo-1/scene.json");
      await page.locator("#atlas-open").click();
      await asked;
      await page.goBack();
      await closed(page);
      asked = page.waitForRequest("**/vendor/atlas-geo-1/scene.json");
      await page.goForward();
      await asked;
      release();
      await ready(page);
      expect(await page.evaluate(() => [document.querySelectorAll(".atlas-root").length, document.querySelectorAll("canvas.atlas-canvas").length])).toEqual([1, 1]);
      await expect(page).toHaveURL(/view=3d&t=28800&cam=overview#2026-11-20$/);
      // Back from the open view is the 2D page again.
      await page.goBack();
      await closed(page);
      await expect(page).not.toHaveURL(/view=3d/);
      await expectClean(page, problems);
    });

    test("the button again while the first opening's file is still on its way: one view", async ({page, problems}) => {
      const release = await hold(page, "**/vendor/atlas-geo-1/scene.json");
      await open(page, "replay");
      let asked = page.waitForRequest("**/vendor/atlas-geo-1/scene.json");
      await page.locator("#atlas-open").click();
      await asked;
      await page.goBack();
      await closed(page);
      asked = page.waitForRequest("**/vendor/atlas-geo-1/scene.json");
      await page.locator("#atlas-open").click();
      await asked;
      release();
      await ready(page);
      expect(await page.evaluate(() => [document.querySelectorAll(".atlas-root").length, document.querySelectorAll("canvas.atlas-canvas").length])).toEqual([1, 1]);
      await page.locator(".atlas-exit").click();
      await closed(page);
      await expect(page.locator("#atlas-help")).toHaveText(USUAL);
      await expectClean(page, problems);
    });

    test("the loading screen has a Cancel button with the focus; it and Escape go back to the page", async ({page, problems}, info) => {
      const release = await hold(page, "**/vendor/atlas-geo-1/scene.json");
      await open(page, "replay");
      const before = page.url();
      let asked = page.waitForRequest("**/vendor/atlas-geo-1/scene.json");
      await page.locator("#atlas-open").click();
      await asked;
      const cancel = page.locator(".atlas-loading .atlas-cancel");
      await expect(cancel).toBeVisible();
      await expect(cancel).toBeFocused();
      await expect(page.locator('.atlas-loading [role="status"]')).toHaveText("Loading the islands…");
      const box = await cancel.boundingBox();
      expect(Math.min(box.width, box.height), "the Cancel button's smaller side").toBeGreaterThanOrEqual(info.project.name.startsWith("phone") ? 44 : 24);
      // The loading screen passes the accessibility scan too.
      await page.addScriptTag({content: axeSource});
      const found = await page.evaluate(async () => {
        const r = await window.axe.run(document.querySelector(".atlas-root"), {runOnly: {type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]}});
        return r.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).join(", ")}`);
      });
      expect(found, "accessibility problems on the loading screen").toEqual([]);
      await cancel.click();
      await closed(page);
      await expect(page).toHaveURL(before);
      await expect(page.locator("#atlas-open")).toBeFocused();
      await expect(page.locator("#atlas-help")).toHaveText(USUAL);
      // From an address that asks for the view there is no step to go back
      // to: Escape puts the page's own address in its place.
      asked = page.waitForRequest("**/vendor/atlas-geo-1/scene.json");
      await page.goto("replay.html?view=3d&t=32400#2026-11-20");
      await asked;
      await expect(cancel).toBeFocused();
      await page.keyboard.press("Escape");
      await closed(page);
      await expect(page).toHaveURL(/replay\.html#2026-11-20$/);
      await expect(page.locator("#atlas-open")).toBeEnabled();
      await expect(page.locator("#atlas-open")).toBeFocused();
      release();
      await frames(page);
      await closed(page);
      await expectClean(page, problems);
    });

    test("N2, the review's control: one interrupted request for the scene's code, and the next press opens the view", async ({page, problems}) => {
      let n = 0;
      await page.route("**/atlas/scene.js*", r => (++n === 1 ? r.abort() : r.fallback()));
      await open(page, "replay");
      await page.locator("#atlas-open").click();
      await expect(page.locator("#atlas-help")).toContainText("try again");
      await page.locator("#atlas-open").click();
      await ready(page);
      expect(n).toBeGreaterThanOrEqual(2);
      expect(withoutNetworkNoise(problems)).toEqual([]);
    });
  });

  test.describe("N3: the page takes the view's second only for the day it is about, however late that day's file is", () => {
    test("a change of day in the view reads the day's file once for both views, and the second goes back with it", async ({page, problems}) => {
      let n = 0;
      await page.route("**/data/views/replay/index.json", r => r.fulfill({json: {days: ["2026-11-20", "2026-12-14"]}}));
      await page.route("**/data/views/replay/2026-12-14.json", r => { n += 1; return r.fulfill({json: story.replay}); });
      await page.goto(`replay.html?view=3d&bus=127&t=${ARNOLD}#2026-11-20`);
      await ready(page);
      expect(n, "the other day's file before it is asked for").toBe(0);
      await page.locator(".atlas-day").selectOption("2026-12-14");
      await expect.poll(async () => (await state(page)).day).toBe("2026-12-14");
      await setTime(page, ARNOLD);
      expect((await state(page)).second).toBe(ARNOLD);
      await page.locator(".atlas-exit").click();
      await closed(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(ARNOLD));
      await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", "Bus 127: Route 1, late at its last timed stop");
      expect(await flat(page)).toMatchObject({day: "2026-12-14", clock: String(ARNOLD), time: "9:39:45 AM"});
      await expect(page.locator("#atlas-help")).toHaveText(USUAL);
      await page.waitForLoadState("networkidle");
      expect(n, "requests for the day's file: the view and the page share one").toBe(1);
      await expectClean(page, problems);
    });

    // The 2D page draws a new day in a later frame. With the page's clock
    // held, that frame does not come until the test lets it: the view closes
    // while the 2D page still shows the old day's clock.
    async function closeBeforeThePageDrawsItsDay(page) {
      await storyDayLive(page);
      await page.clock.install({time: new Date("2026-12-14T18:00:00Z")});
      await page.goto(`replay.html?view=3d&bus=127&t=${ARNOLD}#2026-11-20`);
      await ready(page);
      await page.clock.pauseAt(new Date("2026-12-14T18:05:00Z"));
      await page.locator(".atlas-day").evaluate(el => { el.value = "2026-12-14"; el.dispatchEvent(new Event("change", {bubbles: true})); });
      await expect.poll(async () => (await state(page)).day).toBe("2026-12-14");
      await setTime(page, ARNOLD);
      expect((await state(page)).second).toBe(ARNOLD);
      await page.locator(".atlas-exit").evaluate(b => b.click());
      await closed(page);
      // The picker names the new day; the clock on the page is still the old day's, at its own time.
      expect(await flat(page)).toMatchObject({day: "2026-12-14", clock: "28800"});
      expect((await flat(page)).summary).toContain("November 20, 2026");
    }

    test("the view closes before the page has drawn the day: the day's clock is made at the view's second", async ({page, problems}) => {
      await closeBeforeThePageDrawsItsDay(page);
      await page.clock.resume();
      await expect(page.locator("#replay-clock")).toHaveValue(String(ARNOLD));
      await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", "Bus 127: Route 1, late at its last timed stop");
      const two = await flat(page);
      expect(two).toMatchObject({day: "2026-12-14", time: "9:39:45 AM", caption: "Buses at 9:39:45 AM"});
      expect(two.summary).toContain("At 9:39:45 AM on December 14, 2026");
      await expect(page.locator("#atlas-help")).toHaveText(USUAL);
      // It stays there: no later answer moves it.
      await frames(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(ARNOLD));
      await expectClean(page, problems);
    });

    test("a day the reader picks meanwhile comes first, and the line says what the page then shows", async ({page, problems}) => {
      await closeBeforeThePageDrawsItsDay(page);
      await page.locator("#day-pick").selectOption("2026-11-20");
      await page.clock.resume();
      await expect(page.locator("#atlas-help")).toHaveText("You were viewing December 14, 2026 at 9:39:45 AM. The replay now shows November 20, 2026 at 8:00 AM.");
      await expect(page.locator(".replay-summary")).toContainText("At 8:00 AM on November 20, 2026");
      expect(await flat(page)).toMatchObject({day: "2026-11-20", clock: "28800", time: "8:00 AM"});
      await expectClean(page, problems);
    });

    test("Back while the page is still taking the view's second: the view opens again where it was, and no line is written under it", async ({page, problems}) => {
      await closeBeforeThePageDrawsItsDay(page);
      // The view is gone and the page has not drawn its day yet. Back asks for the view again.
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`view=3d&t=${ARNOLD}&cam=overview#2026-12-14$`));
      await page.clock.resume();
      await ready(page);
      await expect.poll(() => state(page)).toMatchObject({mode: "fleet", day: "2026-12-14", t: ARNOLD, cam: "overview"});
      expect(await page.evaluate(() => document.querySelectorAll(".atlas-root").length)).toBe(1);
      // The first hand-back wrote nothing under the view that opened since.
      await expect(page.locator("#atlas-help")).toHaveText(USUAL);
      // Out again: the page is at the view's day and second.
      await page.locator(".atlas-exit").click();
      await closed(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(ARNOLD));
      await expect(page.locator("#day-pick")).toHaveValue("2026-12-14");
      await expect(page.locator("#atlas-help")).toHaveText(USUAL);
      await expectClean(page, problems);
    });

    test("the review's case: the second request for the day's file answers late", async ({page, problems}) => {
      let n = 0;
      let let2;
      const second = new Promise(done => { let2 = done; });
      await page.route("**/data/views/replay/index.json", r => r.fulfill({json: {days: ["2026-11-20", "2026-12-14"]}}));
      await page.route("**/data/views/replay/2026-12-14.json", async r => { if (++n === 2) await second; await r.fulfill({json: story.replay}); });
      await page.goto(`replay.html?view=3d&bus=127&t=${ARNOLD}#2026-11-20`);
      await ready(page);
      await page.locator(".atlas-day").selectOption("2026-12-14");
      await expect.poll(async () => (await state(page)).day).toBe("2026-12-14");
      await setTime(page, ARNOLD);
      await page.locator(".atlas-exit").click();
      await closed(page);
      let2();
      await page.waitForLoadState("networkidle");
      await frames(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(ARNOLD));
      await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", "Bus 127: Route 1, late at its last timed stop");
      expect(await flat(page)).toMatchObject({day: "2026-12-14", time: "9:39:45 AM"});
      await expectClean(page, problems);
    });
  });

  test.describe("N4: one clock: Play on the 2D page stops when the view is asked for", () => {
    const play = page => page.locator(".replay-play");
    const clockValue = async page => Number(await page.locator("#replay-clock").inputValue());

    test("Play, then the 3D view: the page's clock stops at the second the view starts from, and takes the view's second back", async ({page, problems}) => {
      await open(page, "replay");
      await play(page).click();
      await expect(play(page)).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => clockValue(page)).toBeGreaterThan(28800);
      await page.locator("#atlas-open").click();
      await expect(play(page)).toHaveAttribute("aria-pressed", "false");
      await ready(page);
      const handed = await clockValue(page);
      expect((await state(page)).t, "the view starts at the page's second").toBe(handed);
      // The view's clock runs on; the page's clock under it does not.
      await page.locator(".atlas-play").click();
      await page.waitForFunction(t => document.querySelector(".atlas-root").atlas.state().t > t + 240, handed);
      expect(await clockValue(page), "the 2D clock while the view plays").toBe(handed);
      await page.locator(".atlas-play").click();
      const s = await state(page);
      await page.locator(".atlas-exit").click();
      await closed(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(s.second));
      await expect(play(page)).toHaveAttribute("aria-pressed", "false");
      await expectClean(page, problems);
    });

    const LOST = at => `The 3D view stopped working. You were viewing December 14, 2026 at 8:35:50 AM. That day is not in the 2D replay. The replay now shows November 20, 2026 at ${at}. You can open the 3D view again.`;
    const words = s => { const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60; return `${(hh + 11) % 12 + 1}:${String(mm).padStart(2, "0")}${ss ? `:${String(ss).padStart(2, "0")}` : ""} ${hh < 12 ? "AM" : "PM"}`; };
    for (const [how, act] of [
      ["presses Play again", async page => { await play(page).click(); await expect(play(page)).toHaveAttribute("aria-pressed", "true"); await play(page).click(); }],
      ["moves the clock", async page => { await page.locator("#replay-clock").evaluate(c => { c.value = 36000; c.dispatchEvent(new Event("input", {bubbles: true})); }); }],
      ["picks another day", async page => { await page.locator("#day-pick").selectOption("2026-11-19"); }],
    ]) {
      test(`Play, the trip story, then the graphics fail: the line names the second the page stands at, until the reader ${how}`, async ({page, problems}) => {
        // Two days in the replay, so that there is another day to pick.
        await page.route("**/data/views/replay/index.json", r => r.fulfill({json: {days: ["2026-11-19", "2026-11-20"]}}));
        await page.route("**/data/views/replay/2026-11-19.json", r => r.fulfill({body: fixtureDay().replace('"2026-11-20"', '"2026-11-19"'), contentType: "application/json"}));
        await open(page, "replay");
        await play(page).click();
        await expect.poll(() => clockValue(page)).toBeGreaterThan(28800);
        await page.locator("#atlas-story").click();
        await expect(play(page)).toHaveAttribute("aria-pressed", "false");
        await ready(page);
        const stood = await clockValue(page);
        await page.evaluate(() => document.querySelector(".atlas-root").atlas.loseContext());
        await closed(page);
        // The page's clock did not move under the view, and the line says where it stands.
        await expect(page.locator("#atlas-help")).toHaveText(LOST(words(stood)));
        expect(await clockValue(page)).toBe(stood);
        await expect(play(page)).toHaveAttribute("aria-pressed", "false");
        await expect(page.locator(".replay-time")).toHaveText(words(stood));
        // What the reader does next makes "now shows" untrue: that sentence goes, the rest stays.
        await act(page);
        await expect(page.locator("#atlas-help")).toHaveText("The 3D view stopped working. You were viewing December 14, 2026 at 8:35:50 AM. That day is not in the 2D replay. You can open the 3D view again.");
        await expect(page.locator("#atlas-help [data-now]")).toHaveCount(0);
        expect(withoutNetworkNoise(problems).filter(p => !/Context Lost/i.test(p))).toEqual([]);
      });
    }

    test("Play, the 3D button, then Back while it loads: the page is paused, as it was handed over, and works", async ({page, problems}) => {
      const release = await hold(page, "**/vendor/atlas-geo-1/scene.json");
      await open(page, "replay");
      await play(page).click();
      await expect.poll(() => clockValue(page)).toBeGreaterThan(28800);
      const asked = page.waitForRequest("**/vendor/atlas-geo-1/scene.json");
      await page.locator("#atlas-open").click();
      await asked;
      const stood = await clockValue(page);
      await page.goBack();
      await closed(page);
      await expect(play(page)).toHaveAttribute("aria-pressed", "false");
      expect(await clockValue(page)).toBe(stood);
      release();
      await frames(page);
      await play(page).click();
      await expect.poll(() => clockValue(page)).toBeGreaterThan(stood);
      await play(page).click();
      await expectClean(page, problems);
    });
  });

  test.describe("N5: one navigation at a time in the trip evidence", () => {
    const dialog = page => page.locator("dialog.atlas-evidence");
    const arnoldRow = page => dialog(page).locator("tbody tr", {hasText: "Arnold"}).locator("button");
    // The view draws its words in the frame after its clock moves, so these wait for both.
    const atArnold = async page => {
      await expect.poll(() => state(page)).toMatchObject({mode: "story", t: ARNOLD, second: ARNOLD, chapter: 3, cam: "follow", evidence: null, playing: false});
      await expect.poll(() => told(page)).toMatchObject({clock: "9:39:45 AM", pill: "Late", last: "Arnold Road", slider: String(ARNOLD)});
      await expect(page).toHaveURL(STORY_AT(ARNOLD));
    };
    const evidenceAtCoupeville = async page => {
      await expect(dialog(page)).toBeVisible();
      await expect(dialog(page).locator("tr.on")).toHaveAttribute("data-seq", "44");
      await expect.poll(() => state(page)).toMatchObject({t: COUPEVILLE, chapter: 2, evidence: {seq: 44}});
      await expect(page).toHaveURL(new RegExp(`story=${STORY}&t=${COUPEVILLE}&cam=follow&evidence=44$`));
    };

    test("Show on the map from the panel's evidence: the clock, the chapter, the result, the address and a reload agree", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      await unfold(page);
      await key(page, "evidence").click();
      await evidenceAtCoupeville(page);
      await arnoldRow(page).click();
      await expect(dialog(page)).toBeHidden();
      await atArnold(page);
      // Nothing is on its way that could change it afterwards.
      await landed(page);
      await frames(page);
      await atArnold(page);
      await page.reload();
      await ready(page);
      await atArnold(page);
      await expectClean(page, problems);
    });

    test("Back from the stop returns to the evidence, Back again to the story where it was, and Forward goes the same way", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      await unfold(page);
      await key(page, "evidence").click();
      await arnoldRow(page).click();
      await atArnold(page);
      await page.goBack();
      await evidenceAtCoupeville(page);
      await page.goBack();
      await expect(dialog(page)).toBeHidden();
      expect(await state(page)).toMatchObject({t: COUPEVILLE, evidence: null});
      await expect(page).toHaveURL(STORY_AT(COUPEVILLE));
      await page.goForward();
      await evidenceAtCoupeville(page);
      await page.goForward();
      await expect(dialog(page)).toBeHidden();
      await atArnold(page);
      // The evidence shown again by Back closes by one step back, like the first time.
      await page.goBack();
      await evidenceAtCoupeville(page);
      await dialog(page).locator('button[aria-label="Close"]').click();
      await expect(dialog(page)).toBeHidden();
      await landed(page);
      await expect(page).toHaveURL(STORY_AT(COUPEVILLE));
      await expect.poll(() => state(page)).toMatchObject({t: COUPEVILLE, evidence: null});
      await expectClean(page, problems);
    });

    test("an address that opens the evidence takes the same path: Show on the map, and Back to the evidence", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}&evidence=44`);
      await evidenceAtCoupeville(page);
      await arnoldRow(page).click();
      await expect(dialog(page)).toBeHidden();
      await atArnold(page);
      await page.goBack();
      await evidenceAtCoupeville(page);
      // Opened by its address, it has no step of the view's to go back to: Close rewrites the address in place.
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeHidden();
      await expect.poll(async () => (await state(page)).evidence).toBeNull();
      await landed(page);
      await expect(page).toHaveURL(STORY_AT(COUPEVILLE));
      await expect(root(page)).toHaveCount(1);
      await expectClean(page, problems);
    });

    for (const [name, close] of [
      ["Close", page => dialog(page).locator('button[aria-label="Close"]').click()],
      ["Escape", page => page.keyboard.press("Escape")],
      ["Back", page => page.goBack()],
    ]) {
      test(`${name} leaves the evidence for the story at the same moment, with one step fewer in the history`, async ({page, problems}) => {
        await open(page, "replay");
        await page.locator("#atlas-story").click();
        await ready(page);
        await unfold(page);
        await key(page, "go-178316").click();
        await key(page, "evidence").click();
        await evidenceAtCoupeville(page);
        await close(page);
        await expect(dialog(page)).toBeHidden();
        await expect.poll(async () => (await state(page)).evidence).toBeNull();
        await landed(page);
        expect(await state(page)).toMatchObject({mode: "story", t: COUPEVILLE, evidence: null});
        await expect(page).toHaveURL(STORY_AT(COUPEVILLE));
        // One more step back is the 2D page: the evidence left no step behind.
        await page.goBack();
        await closed(page);
        await expect(page).not.toHaveURL(/story=|evidence=/);
        await expectClean(page, problems);
      });
    }

    test("a choice made while Close's step back is still on its way is kept, and the address follows it", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      await unfold(page);
      await key(page, "evidence").click();
      await evidenceAtCoupeville(page);
      // In one turn of the page: Close, then "Next chapter", before the browser has stepped back.
      await page.evaluate(() => {
        document.querySelector('dialog.atlas-evidence button[aria-label="Close"]').click();
        document.querySelector('.atlas-panel [data-key="chapter"]').click();
      });
      expect((await state(page)).t, "the chapter chosen").toBe(ARNOLD);
      await landed(page);
      await frames(page);
      await atArnold(page);
      // The step back was taken once: the next one leaves the story's entry.
      await page.reload();
      await ready(page);
      await atArnold(page);
      await expectClean(page, problems);
    });

    test("the 2D button while Close's step back is still on its way: the page stays in 2D", async ({page, problems}) => {
      await storyDayLive(page);
      await open(page, "replay");
      await page.locator("#atlas-story").click();
      await ready(page);
      await unfold(page);
      await key(page, "go-178316").click();
      await key(page, "evidence").click();
      await evidenceAtCoupeville(page);
      await page.evaluate(() => {
        document.querySelector('dialog.atlas-evidence button[aria-label="Close"]').click();
        document.querySelector(".atlas-exit").click();
      });
      await closed(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(COUPEVILLE));
      await frames(page);
      await closed(page);
      await expect(page).toHaveURL(/replay\.html(#2026-12-14)?$/);
      await expect(page.locator("#atlas-help")).toHaveText(USUAL);
      // Back from there is the story at Coupeville.
      await page.goBack();
      await ready(page);
      expect(await state(page)).toMatchObject({mode: "story", t: COUPEVILLE, evidence: null});
      await expectClean(page, problems);
    });

    test("an evidence address for a stop the trip does not have opens at the stop the clock is at", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}&evidence=9999`);
      await expect(dialog(page)).toBeVisible();
      await expect(dialog(page).locator("tr.on")).toHaveAttribute("data-seq", "44");
      await expect(page).toHaveURL(/evidence=44$/);
      await expectClean(page, problems);
    });

    test("Forward and Back in one turn of the page: a dialog's late word that it closed does not close the one opened since", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      await unfold(page);
      await key(page, "evidence").click();
      await arnoldRow(page).click();
      await atArnold(page);
      await page.goBack();
      await evidenceAtCoupeville(page);
      // From the evidence: forward to the stop and straight back, five times.
      for (let i = 0; i < 5; i++) {
        // Back is asked for in the same turn in which Forward lands, so the
        // browser's word that the dialog closed and the step back are both on
        // their way at once.
        await page.evaluate(() => new Promise(done => {
          addEventListener("popstate", () => {
            addEventListener("popstate", () => setTimeout(done), {once: true});
            history.back();
          }, {once: true});
          history.forward();
        }));
        await frames(page);
        await evidenceAtCoupeville(page);
        expect((await state(page)).stepping).toBe(false);
      }
      await expectClean(page, problems);
    });

    test("Back and Forward show what each entry asks for, and do not rewrite it", async ({page, problems}) => {
      await storyDayLive(page);
      await openStory(page, `&t=${COUPEVILLE}`);
      await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
      await expect(page).toHaveURL(new RegExp(`view=3d&t=${COUPEVILLE}&bus=127&cam=follow#2026-12-14$`));
      // In the fleet the reader moves on in time; that is the fleet entry's own.
      await setTime(page, ARNOLD);
      await expect(page).toHaveURL(new RegExp(`view=3d&t=${ARNOLD}&bus=127&cam=follow#2026-12-14$`));
      await page.goBack();
      await expect(panel(page)).toContainText("Clinton → Oak Harbor");
      await expect(page).toHaveURL(new RegExp(`story=${STORY}&t=${COUPEVILLE}&cam=follow`));
      expect(await state(page)).toMatchObject({mode: "story", t: COUPEVILLE});
      await page.goForward();
      await expect.poll(async () => (await state(page)).mode).toBe("fleet");
      expect(await state(page)).toMatchObject({mode: "fleet", day: "2026-12-14", t: ARNOLD, focus: "127"});
      await expect(page).toHaveURL(new RegExp(`view=3d&t=${ARNOLD}&bus=127&cam=follow#2026-12-14$`));
      await expectClean(page, problems);
    });

    test("leaving while Play runs keeps the moment: Back to the view is where it was left", async ({page, problems}) => {
      await storyDayLive(page);
      await openStory(page, `&t=${COUPEVILLE}`);
      await page.locator(".atlas-play").click();
      await page.waitForFunction(t => document.querySelector(".atlas-root").atlas.state().t > t + 60, COUPEVILLE);
      const left = await page.evaluate(() => { const a = document.querySelector(".atlas-root").atlas; document.querySelector(".atlas-exit").click(); return a.state().second; });
      await closed(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(left));
      await page.goBack();
      await ready(page);
      expect(await state(page)).toMatchObject({mode: "story", t: left, playing: false});
      await expectClean(page, problems);
    });
  });

  test.describe("N6: one whole second, rounded down, in every place", () => {
    // Play for one frame of 16 ms at 60×, with the page's clock in the test's
    // hands: the view's clock then stands at a fraction under one second on.
    async function oneFrameFrom(page, t, {path = `replay.html?story=${STORY}&t=${t}`} = {}) {
      await storyDayLive(page);
      await page.clock.install({time: new Date("2026-12-14T17:30:00Z")});
      await page.goto(path);
      await ready(page);
      await page.clock.pauseAt(new Date("2026-12-14T17:31:00Z"));
      await page.clock.runFor(32);
      await page.locator(".atlas-play").evaluate(b => b.click());
      await page.clock.runFor(16);
      await page.locator(".atlas-play").evaluate(b => b.click());
      await page.clock.runFor(100);  // the frames that draw the paused view
      return state(page);
    }

    test("at 9:39:44.96 every place says 9:39:44 and on time: the view, the address, the 2D page, a reload", async ({page, problems}) => {
      const s = await oneFrameFrom(page, ARNOLD - 1);
      expect(s.t).toBeGreaterThan(ARNOLD - 0.5);
      expect(s.t).toBeLessThan(ARNOLD);
      expect(s).toMatchObject({second: ARNOLD - 1, chapter: 2, playing: false});
      expect(await told(page)).toMatchObject({clock: "9:39:44 AM", pill: "On time", last: "Coupeville P&R", slider: String(ARNOLD - 1)});
      expect((await told(page)).spoken).toMatch(/^9:39:44 AM, after Coupeville/);
      await expect(page).toHaveURL(STORY_AT(ARNOLD - 1));
      // The evidence opens at the stop that has happened, not at the one a moment ahead.
      await page.locator('.atlas-panel [data-key="fold"]').evaluate(b => { if (b.getAttribute("aria-expanded") === "false") b.click(); });
      await page.clock.runFor(100);
      await page.locator('.atlas-panel [data-key="evidence"]').evaluate(b => b.click());
      await expect(page.locator("dialog.atlas-evidence tr.on")).toHaveAttribute("data-seq", "44");
      await page.locator('dialog.atlas-evidence button[aria-label="Close"]').evaluate(b => b.click());
      await landed(page);
      // Out to the 2D page: the same second, the same result.
      await page.locator(".atlas-exit").evaluate(b => b.click());
      await page.clock.resume();
      await closed(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(ARNOLD - 1));
      await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", "Bus 127: Route 1, on time at its last timed stop");
      expect(await flat(page)).toMatchObject({day: "2026-12-14", time: "9:39:44 AM", caption: "Buses at 9:39:44 AM"});
      await expect(page.locator("#atlas-help")).toHaveText(USUAL);
      // Back into the view, and a reload of its address: still 9:39:44, on time.
      await page.goBack();
      await ready(page);
      expect(await state(page)).toMatchObject({t: ARNOLD - 1, second: ARNOLD - 1});
      expect(await told(page)).toMatchObject({clock: "9:39:44 AM", pill: "On time"});
      await page.reload();
      await ready(page);
      expect(await told(page)).toMatchObject({clock: "9:39:44 AM", pill: "On time"});
      await expectClean(page, problems);
    });

    test("one frame later the second has come: 9:39:45 and late, in every place", async ({page, problems}) => {
      const s = await oneFrameFrom(page, ARNOLD);
      expect(s.t).toBeGreaterThan(ARNOLD + 0.5);
      expect(s.t).toBeLessThan(ARNOLD + 1);
      expect(s).toMatchObject({second: ARNOLD, chapter: 3});
      expect(await told(page)).toMatchObject({clock: "9:39:45 AM", pill: "Late", last: "Arnold Road", slider: String(ARNOLD)});
      await expect(page).toHaveURL(STORY_AT(ARNOLD));
      await page.locator(".atlas-exit").evaluate(b => b.click());
      await page.clock.resume();
      await closed(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(ARNOLD));
      await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", "Bus 127: Route 1, late at its last timed stop");
      expect(await flat(page)).toMatchObject({time: "9:39:45 AM", caption: "Buses at 9:39:45 AM"});
      await expectClean(page, problems);
    });

    test("in the fleet too: bus 127 at 9:39:44.96 is on time in the view and on the 2D page", async ({page, problems}) => {
      const s = await oneFrameFrom(page, ARNOLD - 1, {path: `replay.html?view=3d&bus=127&t=${ARNOLD - 1}#2026-12-14`});
      expect(s.t).toBeGreaterThan(ARNOLD - 0.5);
      expect(s.t).toBeLessThan(ARNOLD);
      expect(s).toMatchObject({mode: "fleet", second: ARNOLD - 1, focus: "127"});
      await expect(panel(page).locator(".atlas-status")).toHaveText("On time");
      await expect(page).toHaveURL(new RegExp(`view=3d&t=${ARNOLD - 1}&bus=127&cam=follow#2026-12-14$`));
      await page.locator(".atlas-exit").evaluate(b => b.click());
      await page.clock.resume();
      await closed(page);
      await expect(page.locator("#replay-clock")).toHaveValue(String(ARNOLD - 1));
      await expect(page.locator('.bus-marker[aria-label^="Bus 127:"]')).toHaveAttribute("aria-label", "Bus 127: Route 1, on time at its last timed stop");
      await expectClean(page, problems);
    });

    test("an address with a fraction of a second is read down to its whole second", async ({page, problems}) => {
      await storyDayLive(page);
      await openStory(page, `&t=${ARNOLD - 0.04}`);
      expect(await state(page)).toMatchObject({t: ARNOLD - 1, second: ARNOLD - 1});
      expect(await told(page)).toMatchObject({clock: "9:39:44 AM", pill: "On time"});
      await expect(page).toHaveURL(STORY_AT(ARNOLD - 1));
      await expectClean(page, problems);
    });

    test("the stop buttons and the arrow keys from one second on either side of a stop", async ({page, problems}) => {
      await openStory(page, `&t=${ARNOLD - 1}`);
      const next = page.locator('.atlas-transport [aria-label="Next stop"]'), prev = page.locator('.atlas-transport [aria-label="Previous stop"]');
      // One second before Arnold Road, the next stop is Arnold Road.
      await next.click();
      expect((await state(page)).t).toBe(ARNOLD);
      await prev.click();
      expect((await state(page)).t).toBe(COUPEVILLE);
      // One second after it, the previous stop is Arnold Road.
      await setTime(page, ARNOLD + 1);
      await prev.click();
      expect((await state(page)).t).toBe(ARNOLD);
      await setTime(page, ARNOLD - 1);
      await page.locator(".atlas-canvas").focus();
      await page.keyboard.press("ArrowRight");
      expect((await state(page)).t).toBe(ARNOLD);
      await page.keyboard.press("ArrowRight");
      expect((await state(page)).t).toBeGreaterThan(ARNOLD);
      await page.keyboard.press("ArrowLeft");
      expect((await state(page)).t).toBe(ARNOLD);
      await expectClean(page, problems);
    });

    test("N7, the review's control: a stall of 1.3 seconds at 60× moves the clock 60 seconds, not 78", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const d = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => {
        const api = document.querySelector(".atlas-root").atlas, p = document.querySelector(".atlas-play");
        const before = api.state().t, now = performance.now();
        p.click();
        while (performance.now() - now < 1300) { /* the page is busy */ }
        requestAnimationFrame(() => { p.click(); resolve({elapsed: performance.now() - now, advance: api.state().t - before}); });
      })));
      expect(d.elapsed).toBeGreaterThan(1290);
      expect(d.advance).toBeCloseTo(60, 2);
      await expectClean(page, problems);
    });
  });

  test("the day's file is read once for the page and the view: opening the view on the page's day asks for nothing again", async ({page, problems}) => {
    const asked = [];
    page.on("request", r => { if (/\/data\/views\/replay\/\d{4}-\d{2}-\d{2}\.json/.test(r.url())) asked.push(new URL(r.url()).pathname.split("/").pop()); });
    await open(page, "replay");
    expect(asked).toEqual(["2026-11-20.json"]);
    await page.locator("#atlas-open").click();
    await ready(page);
    expect((await state(page)).buses.length).toBeGreaterThan(5);
    await page.locator(".atlas-exit").click();
    await closed(page);
    await page.waitForLoadState("networkidle");
    expect(asked, "requests for day files, from the page's load to the view's close").toEqual(["2026-11-20.json"]);
    await expectClean(page, problems);
  });

  test.describe("a pressed control is readable in every frame", () => {
    // What axe measured in the review (3.94 to 1) was a frame in the middle
    // of a 160 ms fade of the text and the fill through each other. The
    // fade is gone; this reads every frame for half a second after a press.
    const watch = (page, sel) => page.evaluate(async sel => {
      const lum = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(n => n / 255).map(x => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
      const solid = el => { for (let n = el; n; n = n.parentElement) { const b = getComputedStyle(n).backgroundColor, a = b.match(/[\d.]+/g); if (a.length < 4 || +a[3] === 1) return b; } return "rgb(255, 255, 255)"; };
      const ratio = el => { const a = lum(getComputedStyle(el).color), b = lum(solid(el)); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
      const el = document.querySelector(sel), seen = [], fades = new Set();
      const sample = () => { seen.push(ratio(el)); for (const a of el.getAnimations()) if (/color|background/.test(a.transitionProperty ?? "")) fades.add(a.transitionProperty); };
      el.click();
      sample();
      const t0 = performance.now();
      while (performance.now() - t0 < 500) { await new Promise(r => requestAnimationFrame(r)); sample(); }
      return {least: Math.min(...seen), frames: seen.length, fades: [...fades], pressed: el.getAttribute("aria-pressed")};
    }, sel);

    test("the camera, the columns and the scenery buttons, pressed and released, with the pointer on them", async ({page, problems}) => {
      await openStory(page, `&t=${ARNOLD}`);
      for (const [sel, name] of [
        [".atlas-cams button:nth-of-type(3)", "Overview"], [".atlas-cams button:nth-of-type(1)", "Follow bus"],
        [".atlas-cams button:nth-of-type(3)", "Overview again"], ['.atlas-tools [aria-label="Toggle miniature scenery"]', "scenery off"],
        ['.atlas-tools [aria-label="Toggle miniature scenery"]', "scenery on"], ['.atlas-tools [aria-label="Show delay columns at stops"]', "columns on"],
        ['.atlas-tools [aria-label="Show delay columns at stops"]', "columns off"],
      ]) {
        await page.locator(sel).hover();
        const got = await watch(page, sel);
        expect(got.frames, `frames read after ${name}`).toBeGreaterThan(2);
        expect(got.fades, `fades of text or fill on ${name}`).toEqual([]);
        expect(got.least, `least contrast in any frame after ${name}`).toBeGreaterThanOrEqual(4.5);
      }
      // The scan that failed in the review, run in the frame after a press and again when settled.
      await page.addScriptTag({content: axeSource});
      const contrast = () => page.evaluate(async () => (await window.axe.run(document.querySelector(".atlas-root"), {runOnly: ["color-contrast"]})).violations.flatMap(v => v.nodes.map(n => n.target.join(" "))));
      await page.locator(".atlas-cams button", {hasText: "Overview"}).click();
      expect(await contrast(), "contrast right after a press").toEqual([]);
      await page.locator(".atlas-cams button", {hasText: "Follow bus"}).click();
      expect(await contrast()).toEqual([]);
      await frames(page);
      expect(await contrast(), "contrast when settled").toEqual([]);
      await expectClean(page, problems);
    });
  });
});
