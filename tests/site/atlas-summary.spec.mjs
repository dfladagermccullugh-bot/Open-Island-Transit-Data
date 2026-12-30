// A trip story's opening screen (site/atlas/summary.js): which trip this is,
// the time, where the bus was and how far behind it was, after the reference
// design's Replay frames (Figma 4:5 at 1440 by 960, 4:19 at 390 by 844), and
// the way from it to the expanded view and back.
//
// What the tests hold:
//
//   the composition   every part stands where the design frame has it, within
//                     2 pixels at the two design sizes, and the first screen
//                     is compared with a kept picture of itself
//   the quiet         nothing of the expanded view is on the screen: no Play,
//                     no map tools, no status pill, no chapter text
//   one record        the screen says what the published stop records say, at
//                     each of the ten timed stops; the exact second is in the
//                     clock's own name, the evidence and the address
//   one moment        the second and the stop stay the same through
//                     expanding, collapsing, Back, Forward, a reload and a
//                     copy of the address in a clean tab
//   what it costs     the first opening loads the short screen's map and
//                     code, and nothing of the expanded view or the 3D model
//
// The expanded view's own tests are in atlas-flat.spec.mjs, atlas-nav.spec.mjs
// (both open it by its address, view=flat) and atlas.spec.mjs.
import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {gzipSync} from "node:zlib";
import {expect, expectClean, guard, open, test} from "./fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const STORY = "2026-12-14-1155179";
const story = JSON.parse(fs.readFileSync(path.resolve(here, "../../site/atlas/stories", `${STORY}.json`), "utf8"));
const relief = JSON.parse(fs.readFileSync(path.resolve(here, "../../site/vendor/atlas-relief-1/relief.json"), "utf8"));
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const STOPS = story.trip.stops.filter(s => s.timepoint && s.observed_s != null);
const at = id => STOPS.find(s => s.stop_id === id);
const CLINTON = at("178409").observed_s, COUPEVILLE = at("178316").observed_s, ARNOLD = at("178197").observed_s, HARBOR = at("178398").observed_s;
const short = s => story.short_names?.[s.stop_id] ?? s.name;
const hm = t => `${(Math.floor(t / 3600) + 11) % 12 + 1}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}`;
const exact = t => `${hm(t)}:${String(t % 60).padStart(2, "0")} ${t >= 43200 ? "PM" : "AM"}`;
const behind = s => `${(Math.abs(s.deviation_s) / 60).toFixed(1)} min ${s.deviation_s >= 0 ? "behind" : "ahead"}`;
// The same projection as site/atlas/project.js, written a second time.
function project(lon, lat) {
  const W = 2048, {center, zoom_units: zoom, size} = relief.projection;
  const merc = (lo, la) => [(180 + lo) / 360 * W, (1 - Math.asinh(Math.tan(la * Math.PI / 180)) / Math.PI) * (W / 2)];
  const [cx, cy] = merc(center[0], center[1]), [x, y] = merc(lon, lat), k = zoom / W * 360;
  return [(x - cx) * k + size[0] / 2, (y - cy) * k + size[1] / 2];
}
const placeOf = s => project(story.axis[s.stop_id].lon, story.axis[s.stop_id].lat);

const root = page => page.locator(".atlas-root");
const state = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.state());
const key = (page, k) => page.locator(`.atlas-root [data-key="${k}"]`);
const isPhone = info => info.project.name.startsWith("phone");
const isDark = info => info.project.name.endsWith("dark");
const MODEL = /\/vendor\/(three-|atlas-geo-)|\/atlas\/scene\.js/;
const EXPANDED = /relief-(1920|1280)\.webp/;
async function ready(page) {
  await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 90_000});
  await expect(page.locator(".atlas-loading")).toHaveCount(0);
  await settled(page);
}
// No file is on its way, no step of the view's own is in the air, and two frames have been drawn.
async function settled(page) {
  await page.evaluate(async () => {
    const a = document.querySelector(".atlas-root").atlas;
    for (let i = 0; i < 40; i++) {
      await a.idle();
      if (!a.state().stepping) break;
      await new Promise(r => setTimeout(r, 50));
    }
    await document.fonts.ready;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}
async function openSummary(page, extra = "") {
  await page.goto(`replay.html?story=${STORY}${extra}`);
  await ready(page);
}
const DESK = {width: 1440, height: 960}, PHONE = {width: 390, height: 844};
const design = (page, info) => page.setViewportSize(isPhone(info) ? PHONE : DESK);
const kind = (page, k) => expect.poll(async () => (await state(page)).kind, {timeout: 90_000}).toBe(k);
const second = (page, t) => expect.poll(async () => (await state(page)).second).toBe(t);
// What a reader has in front of them.
const shown = page => page.evaluate(() => {
  const r = document.querySelector(".atlas-root"), s = r.atlas.state(), sheet = r.querySelector("dialog.atlas-evidence");
  const text = sel => { const n = r.querySelector(sel); return n && n.getClientRects().length ? n.textContent : null; };
  return {
    address: location.search + location.hash, kind: s.kind, layout: s.layout, second: s.second,
    clock: text(".atlas-sum-clock"), place: text(".atlas-sum-place") ?? text(".atlas-slot-now .atlas-place") ?? text(".atlas-panel .atlas-last-name"),
    evidence: sheet.open ? s.evidence?.seq ?? null : null, canvases: r.querySelectorAll("canvas.atlas-canvas").length,
  };
});
// A copy of the address in a clean tab shows the same thing.
async function sameInCleanTab(page, context, baseURL, problems, what) {
  const here_ = await shown(page);
  const tab = await context.newPage();
  await guard(tab, {baseURL, problems});
  await tab.setViewportSize(page.viewportSize());
  await tab.goto(page.url());
  await ready(tab);
  const there = await shown(tab);
  await tab.close();
  expect(there, `${what}: a copy of the address in a clean tab`).toEqual(here_);
}
// The box of an element, or of its own text (a range over its contents), in page pixels.
const box = (page, selector, {text = false, nth = 0} = {}) => page.evaluate(([sel, own, i]) => {
  const el = document.querySelectorAll(`.atlas-root ${sel}`)[i];
  if (!el) return null;
  let r = el.getBoundingClientRect();
  if (own) { const g = document.createRange(); g.selectNodeContents(el); r = g.getBoundingClientRect(); }
  return {x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom};
}, [selector, text, nth]);
const near = (got, want, what, by = 2) => expect(Math.abs(got - want), `${what}: ${got.toFixed(1)}, the design has ${want}`).toBeLessThanOrEqual(by);
// Every control a reader can see and use on the screen, by its name.
const controls = page => page.evaluate(() => [...document.querySelectorAll(".atlas-root a[href], .atlas-root button, .atlas-root input, .atlas-root select, .atlas-root summary, .atlas-root [tabindex='0']")]
  .filter(n => !n.closest("dialog") && n.getClientRects().length && getComputedStyle(n).visibility !== "hidden" && !n.disabled)
  .map(n => (n.getAttribute("aria-label") ?? n.textContent).replace(/\s+/g, " ").trim().replace(/:.*/, "")));

test.describe("a trip story's opening screen", () => {
  test.describe.configure({timeout: 120_000});

  // --- what it is -----------------------------------------------------------------------------

  test("a plain story link opens the short screen: the trip, the time, the place and one delay line, and nothing of the expanded view", async ({page, problems}, testInfo) => {
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await design(page, testInfo);
    await openSummary(page);
    const phone = isPhone(testInfo);
    // With no time in the address: the design's own opening frame, Coupeville.
    expect(await state(page)).toMatchObject({mode: "story", kind: "summary", layout: "summary", second: COUPEVILLE, playing: false});
    await expect(page).toHaveURL(new RegExp(`\\?story=${STORY}&t=${COUPEVILLE}$`));
    await expect(root(page).locator("h1")).toHaveText("The 8:35 from Clinton");
    await expect(key(page, "sum-clock")).toHaveText("9:22 am");
    // The exact second is the clock's own name, with what kind of time it is.
    await expect(key(page, "sum-clock")).toHaveAttribute("aria-label", "9:22:49 AM, estimated from GPS. Open the trip evidence.");
    if (phone) await expect(root(page).locator(".atlas-sum-place")).toHaveText("Coupeville P&R   /   4.8 min behind");
    else {
      await expect(root(page).locator(".atlas-sum-place")).toHaveText(/^Coupeville P&R/);
      await expect(root(page).locator(".atlas-sum-delay")).toHaveText("Left about 4.8 min behind schedule");
      await expect(root(page).locator(".atlas-sum-meta")).toHaveText("Route 1     /     Bus 127     /     Northbound");
    }
    // The delay is said once: no badge, no headline, no chapter and no paragraph repeat it.
    const said = await root(page).evaluate(r => [...r.querySelectorAll("*")].filter(n => !n.closest("dialog") && n.children.length === 0 && n.getClientRects().length && /4\.8 min|11 seconds|inside the/.test(n.textContent)).length);
    expect(said, "the delay is on the screen once").toBe(1);
    // Nothing of the expanded view is shown, or even on the page.
    for (const gone of [".atlas-transport", ".atlas-play", ".atlas-speed", ".atlas-tools", ".atlas-kinds", ".atlas-cams", ".atlas-modes", ".atlas-status", ".atlas-verdict", ".atlas-dots", ".atlas-deck",
      ".atlas-chapter-title", ".atlas-story", ".atlas-legend", ".atlas-scale", ".atlas-handle", ".atlas-tag", ".atlas-exit", ".atlas-circle", ".atlas-menu", ".atlas-collector", ".atlas-logo", ".atlas-bar", ".atlas-storybox"]) {
      await expect(root(page).locator(gone).filter({visible: true}), `${gone} is not on the opening screen`).toHaveCount(0);
    }
    // Every control on the screen, by name: an addition has to be made here on purpose.
    const names = await controls(page);
    expect(names).toEqual(phone
      ? ["Island Transit Data, home", "Overview", "9", "Clinton", "Coupeville", "Oak Harbor", "Time of the trip", "Open full replay"]
      : ["Island Transit Data, home", "Overview", "Routes", "Stops", "Trends", "Compare", "Replay", "Data & docs", "9", "Clinton Ferry, departure 8", "Bayview, departure 8", "Freeland, departure 8", "Coupeville P&R, departure 9",
        "Arnold Road, departure 9", "Harbor Station, arrival 9", "Next chapter", "Clinton", "Coupeville", "Oak Harbor", "Route 1 on the Routes page", "Clinton", "Freeland", "Coupeville", "Oak Harbor", "Trip evidence →"]);
    expect(names.length, "controls on the first screen").toBe(phone ? 8 : 25);
    // The map is a picture: it takes no key and does not move.
    await expect(root(page).locator("canvas.atlas-canvas")).toHaveAttribute("tabindex", "-1");
    // Nothing of the 3D model, and nothing of the expanded flat map, was asked for.
    expect(asked.filter(u => MODEL.test(u) || EXPANDED.test(u))).toEqual([]);
    await expectClean(page, problems);
  });

  // --- the composition --------------------------------------------------------------------------

  test("at the design's own size every part stands where the frame has it, within 2 pixels", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    await openSummary(page, `&t=${COUPEVILLE}`);
    if (isPhone(testInfo)) {
      // Figma 4:19, 390 by 844.
      const header = await box(page, ".atlas-header"), stage = await box(page, ".atlas-stage");
      near(header.h, 63, "the header's height");
      near((await box(page, ".atlas-brand > span", {text: true})).x, 21, "the wordmark's left edge");
      near((await box(page, ".atlas-sum-home", {text: true})).right, 366, "Overview's right edge");
      const dot = await box(page, ".atlas-sum-eyebrow i");
      near(dot.x, 20, "the eyebrow's dot, left"); near(dot.y, 89, "the eyebrow's dot, top");
      const h1 = await box(page, ".atlas-sum h1");
      near(h1.x, 20, "the title, left"); near(h1.y, 124, "the title, top");
      expect((await page.locator(".atlas-sum h1").evaluate(n => getComputedStyle(n).fontSize))).toBe("27px");
      const clock = await box(page, ".atlas-sum-clock");
      near(clock.x, 19, "the time, left"); near(clock.y, 173, "the time, top");
      expect((await key(page, "sum-clock").evaluate(n => getComputedStyle(n).fontSize))).toBe("53px");
      const place = await box(page, ".atlas-sum-place");
      near(place.x, 22, "the place, left"); near(place.y, 251, "the place, top");
      near(stage.y, 302, "the map's top"); near(stage.bottom, 673, "the map's foot");
      near(stage.w, 390, "the map's width");
      // The three names on the map, as the frame has them.
      for (const [name, x, y, w] of [["Clinton", 207.81, 589.44, 74], ["Coupeville", 5.87, 396.94, 93], ["Oak Harbor", 136.14, 333.15, 93]]) {
        const b = await page.locator(".atlas-sum-tag", {hasText: name}).filter({visible: true}).boundingBox();
        near(b.x, x, `${name}, left`); near(b.y, y, `${name}, top`); near(b.width, w, `${name}, width`); near(b.height, 29, `${name}, height`);
      }
      const range = await box(page, ".atlas-sum-range");
      near(range.x, 81, "the slider's line, left"); near(range.right, 307, "the slider's line, right"); near(range.y + range.h / 2, 713.5, "the slider's line, height on the page");
      near((await box(page, ".atlas-sum-scrub span", {text: true})).x, 21, "the first time");
      const full = await box(page, '[data-key="sum-full"]');
      near(full.x, 20, "Open full replay, left"); near(full.y, 770, "Open full replay, top"); near(full.w, 350, "Open full replay, width"); near(full.h, 50, "Open full replay, height");
      // Nothing scrolls at the design's size: the whole screen is one screen.
      expect(await root(page).evaluate(r => r.scrollHeight - r.clientHeight)).toBeLessThanOrEqual(1);
    } else {
      // Figma 4:5, 1440 by 960.
      const header = await box(page, ".atlas-header"), stage = await box(page, ".atlas-stage");
      near(header.h, 88, "the header's height");
      near(stage.x, 600, "the map's left edge"); near(stage.y, 88, "the map's top"); near(stage.w, 840, "the map's width"); near(stage.h, 760, "the map's height");
      near((await box(page, ".atlas-brand > span", {text: true})).x, 44, "the wordmark's left edge");
      for (const [i, x] of [392, 529, 643, 749, 861, 998, 1120].entries()) near((await box(page, ".atlas-nav a", {text: true, nth: i})).x, x, `section ${i + 1} of the header`);
      near((await box(page, ".atlas-sum-region", {text: true})).right, 1396, "WA / USA, right edge");
      const dot = await box(page, ".atlas-sum-eyebrow i");
      near(dot.x, 44, "the eyebrow's dot, left"); near(dot.y, 138, "the eyebrow's dot, top");
      near((await box(page, ".atlas-sum-eyebrow .atlas-sum-desk", {text: true})).x, 64, "the eyebrow's text");
      const sizes = await root(page).evaluate(r => Object.fromEntries([["title", ".atlas-sum h1"], ["time", ".atlas-sum-clock"], ["place", ".atlas-sum-place"], ["delay", ".atlas-sum-delay"]].map(([k, sel]) => [k, getComputedStyle(r.querySelector(sel)).fontSize])));
      expect(sizes).toEqual({title: "42px", time: "64px", place: "24px", delay: "18px"});
      for (const [what, sel, x, y] of [["the title", ".atlas-sum h1", 44, 179], ["the trip line", ".atlas-sum-meta", 44, 245], ["the time", ".atlas-sum-clock", 40, 293], ["the place", ".atlas-sum-place", 44, 381], ["the delay", ".atlas-sum-delay", 44, 419]]) {
        const b = await box(page, sel);
        near(b.x, x, `${what}, left`); near(b.y, y, `${what}, top`);
      }
      const chart = await box(page, ".atlas-sum-chart");
      near(chart.x, 44, "the chart's rule, left"); near(chart.y, 470, "the chart's rule"); near(chart.w, 512, "the chart's width");
      // The six rows, their dots, and the cursor at 9:22:49.
      const marks = await root(page).evaluate(r => {
        const c = n => { const b = n.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
        return {grid: [...r.querySelectorAll(".atlas-sum-grid")].map(n => { const b = n.getBoundingClientRect(); return [b.left, b.top, b.right]; }), dots: [...r.querySelectorAll(".atlas-sum-dot")].map(c), cursor: c(r.querySelector(".atlas-sum-cursor circle")),
          rows: [...r.querySelectorAll(".atlas-sum-row")].map(n => n.textContent)};
      });
      expect(marks.rows).toEqual(["Clinton Ferry", "Bayview", "Freeland", "Coupeville", "Arnold Rd", "Harbor Station"]);
      for (const [i, y] of [717, 683, 649, 615, 581, 547].entries()) { near(marks.grid[i][0], 186, `row ${i + 1}, left end`); near(marks.grid[i][1], y, `row ${i + 1}`); near(marks.grid[i][2], 551, `row ${i + 1}, right end`); }
      for (const [i, [x, y]] of [[294.99, 717], [336.66, 683], [352.89, 649], [437.9, 615], [489.41, 581], [532.09, 547]].entries()) { near(marks.dots[i][0], x, `dot ${i + 1}, across`); near(marks.dots[i][1], y, `dot ${i + 1}, down`); }
      near(marks.cursor[0], 437.9, "the cursor, across"); near(marks.cursor[1], 615, "the cursor, down");
      const next = await box(page, '[data-key="sum-next"]');
      near(next.x, 44, "Next chapter, left"); near(next.y, 788, "Next chapter, top"); near(next.w, 190, "Next chapter, width"); near(next.h, 50, "Next chapter, height");
      for (const [i, x] of [262, 345, 467].entries()) near((await box(page, ".atlas-sum-places button", {text: true, nth: i})).x, x, `place ${i + 1} beside the button`);
      // On the map: the names, the plates, the route's number, north.
      for (const [name, x, y, w] of [["Oak Harbor", 933, 342, 103], ["Coupeville", 758, 448, 106], ["Clinton", 1174, 734, 77], ["Freeland", 957, 729, 84]]) {
        const b = await page.locator(".atlas-sum-tag", {hasText: name}).filter({visible: true}).boundingBox();
        near(b.x, x, `${name}, left`); near(b.y, y, `${name}, top`); near(b.width, w, `${name}, width`); near(b.height, 29, `${name}, height`);
      }
      for (const [what, sel, x, y, w, h] of [["the route's number", ".atlas-sum-badge", 933, 557, 31, 29], ["the direction plate", ".atlas-sum-chip", 619, 106, 202, 37], ["the legend", ".atlas-sum-legend", 621, 790, 285, 38], ["Camano's plate", ".atlas-sum-plate", 998, 376, 116, 40]]) {
        const b = await box(page, sel);
        near(b.x, x, `${what}, left`); near(b.y, y, `${what}, top`); near(b.w, w, `${what}, width`); near(b.h, h, `${what}, height`);
      }
      near((await box(page, ".atlas-sum-north span", {text: true})).x, 1376, "north");
      const foot = await box(page, ".atlas-sum-foot");
      near(foot.y, 889, "the foot's rule"); near(foot.x, 44, "the foot's rule, left"); near(foot.right, 1396, "the foot's rule, right");
      near((await box(page, ".atlas-sum-foot button", {text: true})).right, 1396, "Trip evidence, right edge");
      near((await box(page, ".atlas-sum-credits", {text: true})).right, 1396, "the credits, right edge");
      expect(await root(page).evaluate(r => r.scrollHeight - r.clientHeight), "nothing scrolls at the design's size").toBeLessThanOrEqual(1);
    }
    // The map is to scale and in place: each of the ten timed stops is where the projection puts it, and the bus is at Coupeville.
    const win = await page.evaluate(() => document.querySelector(".atlas-root").atlas.window());
    const stage = await box(page, ".atlas-stage");
    near(win.k, isPhone(testInfo) ? .68 : 1, "pixels for a unit", .005);
    if (isPhone(testInfo)) { near(stage.x + win.at[0], -90.6, "the design's window, left"); near(stage.y + win.at[1], 155.8, "the design's window, top"); }
    const figma = [[1160.9, 746.3], [1154.4, 741.9], [1123.3, 726.4], [1070.8, 711.9], [1019.5, 704.7], [986.4, 641.4], [890.4, 463.2], [894.4, 419.4], [908.9, 369.4], [920.2, 369.4]];
    for (const [i, s] of STOPS.entries()) {
      const [x, z] = placeOf(s);
      const [sx, sy] = await page.evaluate(([x_, z_]) => document.querySelector(".atlas-root").atlas.screen(x_, z_), [x, z]);
      near(sx, win.at[0] + x * win.k, `${short(s)}, across`, 1); near(sy, win.at[1] + z * win.k, `${short(s)}, down`, 1);
      if (!isPhone(testInfo)) { near(stage.x + sx, figma[i][0], `${short(s)} against the frame, across`); near(stage.y + sy, figma[i][1], `${short(s)} against the frame, down`); }
    }
    const bus = await page.evaluate(() => { const a = document.querySelector(".atlas-root").atlas; return a.screen(...a.bus().p); });
    const [cx, cz] = placeOf(at("178316"));
    expect(Math.hypot(bus[0] - (win.at[0] + cx * win.k), bus[1] - (win.at[1] + cz * win.k)), "the bus mark is at Coupeville").toBeLessThan(3);
    await expectClean(page, problems);
  });

  test("the first screen is the kept picture of itself (the light design)", async ({page, problems}, testInfo) => {
    test.skip(isDark(testInfo), "the kept pictures are of the light design; the dark theme has its own tests below");
    await design(page, testInfo);
    await openSummary(page, `&t=${COUPEVILLE}`);
    // The title has the focus when the screen opens and shows no ring; nothing else moves.
    await expect(page).toHaveScreenshot(`opening-${isPhone(testInfo) ? "390x844" : "1440x960"}.png`, {scale: "css", animations: "disabled", maxDiffPixelRatio: .01});
    await expectClean(page, problems);
  });

  test("the title and the clock are set at their own optical size, as the frames set them; all other text of the view stays at size 14", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    await openSummary(page, `&t=${COUPEVILLE}`);
    const phone = isPhone(testInfo);
    const type = await root(page).evaluate(r => {
      const of = sel => { const n = r.querySelector(sel), cs = getComputedStyle(n), g = document.createRange(); g.selectNodeContents(n);
        return {width: g.getBoundingClientRect().width, size: parseFloat(cs.fontSize), optical: cs.fontOpticalSizing, settings: cs.fontVariationSettings, family: cs.fontFamily}; };
      return {title: of(".atlas-sum h1"), clock: of(".atlas-sum-clock"), place: of(".atlas-sum-place"), nav: of(".atlas-nav a"), root: of(".atlas-sum-meta") };
    });
    // One variable DM Sans file, and no static one.
    const fonts = await page.evaluate(() => [...document.fonts].filter(f => f.family === "Atlas Sans").map(f => [f.weight, f.status]));
    expect(fonts).toEqual([["400 700", "loaded"]]);
    for (const k of ["title", "clock"]) expect(type[k], k).toMatchObject({optical: "auto", settings: "normal"});
    for (const k of ["place", "nav", "root"]) expect(type[k], k).toMatchObject({optical: "none", settings: '"opsz" 14'});
    // At the design's own font sizes (no squeezing, no smaller size), the
    // widths of the frames. At a desk, the text boxes of Figma 4:5 (title
    // 358, clock 208). On a phone, the boxes whose ink is as wide as the ink
    // of Figma 4:19, measured (title 259 px of ink, clock 166). The four
    // static files gave 399 and 224 at a desk, 267 and 186 on a phone.
    expect(type.title.size).toBe(phone ? 27 : 42);
    expect(type.clock.size).toBe(phone ? 53 : 64);
    near(type.title.width, phone ? 261 : 358, "the title's width", 4);
    near(type.clock.width, phone ? 168 : 208, "the clock's width", phone ? 4 : 6);
    await expectClean(page, problems);
  });

  // --- one record ---------------------------------------------------------------------------------

  test("at each of the ten timed stops the screen says what the record says, and the chart, the map and the clock agree", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    await openSummary(page, `&t=${CLINTON}`);
    const phone = isPhone(testInfo);
    for (const [i, s] of STOPS.entries()) {
      if (i) { await page.keyboard.press("ArrowRight"); await second(page, s.observed_s); await settled(page); }
      await expect(key(page, "sum-clock"), short(s)).toHaveText(`${hm(s.observed_s)} am`);
      await expect(key(page, "sum-clock")).toHaveAttribute("aria-label", `${exact(s.observed_s)}, estimated from GPS. Open the trip evidence.`);
      await expect(root(page).locator(".atlas-sum-place")).toHaveText(phone ? `${short(s)}   /   ${behind(s)}` : new RegExp(`^${short(s).replace(/[&]/g, "\\$&")}`));
      if (!phone) {
        await expect(root(page).locator(".atlas-sum-delay")).toHaveText(`${s.measure === "arrival" ? "Arrived" : "Left"} about ${behind(s)} schedule`);
        // The published result, not one worked out from rounded minutes: late is said by the line's color class.
        await expect(root(page).locator(".atlas-sum-delay")).toHaveClass(s.result === "late" ? /late/ : /^(?!.*late)/);
        // The chart's cursor is at this second.
        const cursor = await root(page).evaluate(r => { const b = r.querySelector(".atlas-sum-cursor circle").getBoundingClientRect(), c = r.querySelector(".atlas-sum-chart").getBoundingClientRect(); return (b.left + b.width / 2 - c.left) / c.width * 512; });
        near(cursor, 142 + (s.observed_s - 28800) * 365 / 7200, `${short(s)}: the cursor`, 1);
      }
      // The bus mark is at the stop (it is drawn on the route line, which passes within a few units of the stop's own place).
      const [bx, bz] = await page.evaluate(() => document.querySelector(".atlas-root").atlas.bus().p), [x, z] = placeOf(s);
      expect(Math.hypot(bx - x, bz - z), `${short(s)}: the bus mark`).toBeLessThan(4);
      // The address has the exact second.
      expect(new URL(page.url()).searchParams.get("t")).toBe(String(s.observed_s));
      // Which stop is the current one is said to a screen reader on every control that names it.
      const current = await root(page).evaluate(r => [...r.querySelectorAll("[aria-current='true'][data-stop]")].filter(n => n.getClientRects().length).map(n => n.dataset.stop));
      for (const id of current) expect(id).toBe(s.stop_id);
    }
    // A screen reader hears the stop, its exact time and its result after a step.
    await expect(root(page).locator(".atlas-spoken")).toHaveText(`${exact(HARBOR)}. Last timed stop: Harbor Station, arrived ${exact(HARBOR)}, late, 3 min 47 sec past the 5-minute limit.`);
    await expectClean(page, problems);
  });

  test("Next chapter goes through the design's three places and starts again; a row, a name on the map and a name beside the button each go to their stop", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the chart and Next chapter are at a desk");
    await design(page, testInfo);
    await openSummary(page);
    const next = key(page, "sum-next");
    await expect(next).toHaveText("Next chapter");
    const steps = history => page.evaluate(() => history.length);
    const before = await steps();
    await next.click(); await second(page, HARBOR);
    await expect(next).toHaveText("Start again");
    await next.click(); await second(page, CLINTON);
    await expect(next).toHaveText("Next chapter");
    await next.click(); await second(page, COUPEVILLE);
    // A change of time is not a step of the browser's history.
    expect(await steps()).toBe(before);
    for (const [how, sel, t] of [["the chart's row", '.atlas-sum-row[data-stop="178197"]', ARNOLD], ["the name on the map", '.atlas-sum-tag.atlas-sum-desk[data-stop="178249"]', at("178249").observed_s],
      ["the name beside the button", '.atlas-sum-places [data-stop="178398"]', HARBOR], ["the chart's first row", '.atlas-sum-row[data-stop="178409"]', CLINTON]]) {
      await root(page).locator(sel).click();
      await second(page, t);
      await settled(page);
      expect((await shown(page)).clock, how).toBe(`${hm(t)} am`);
      await expect(root(page).locator(sel)).toHaveAttribute("aria-current", "true");
    }
    // By keyboard: a row is a button, and Enter presses it.
    await root(page).locator('.atlas-sum-row[data-stop="178316"]').focus();
    await page.keyboard.press("Enter");
    await second(page, COUPEVILLE);
    // The route's number leads to the route's page, as in the design.
    await expect(root(page).locator(".atlas-sum-badge")).toHaveAttribute("href", /^routes\.html#/);
    await expectClean(page, problems);
  });

  // --- the evidence, and the way to the expanded view ---------------------------------------------------

  for (const width of [320, 390, 1440]) test(`the evidence opens with the picked stop and how the delay changed, at ${width}px`, async ({page, problems}) => {
    await page.setViewportSize({width, height: 844});
    await page.goto(`replay.html?story=${STORY}&view=flat&t=34785&cam=follow&evidence=54`);
    const sheet = page.locator("dialog.atlas-evidence"), card = sheet.locator(".atlas-change");
    await expect(sheet.locator(".atlas-evidence-now")).toHaveText("Arnold Road · 9:39:45 AM. Scheduled 9:32 AM. Late, 2 min 45 sec past the 5-minute limit. Estimated from GPS.");
    // 465 seconds behind less 289: published times, never the 165 beyond the limit.
    await expect(card.locator(".atlas-change-big")).toHaveText("2 min 56 sec");
    await expect(card.locator(".atlas-change-what")).toHaveText("more delay between timed stops");
    await expect(card.locator("li").nth(0)).toHaveText("Coupeville P&R+4:499:22:49 AMOn time");
    await expect(card.locator("li").nth(1)).toHaveText("Arnold Road+7:459:39:45 AMLate");
    await expect(card).toContainText("At Coupeville P&R, 11 seconds remained.");
    // All of the first answer and Close are on the first screen, with nothing cut at the side.
    for (const part of [sheet.locator(".atlas-evidence-now"), card.locator(".atlas-change-big"), sheet.locator('button[aria-label="Close"]')]) await expect(part).toBeInViewport({ratio: 1});
    expect(await sheet.evaluate(n => n.scrollWidth - n.clientWidth), "sideways scroll of the dialog").toBeLessThanOrEqual(0);
    expect(await card.evaluate(n => { const s = getComputedStyle(n), edge = n.getBoundingClientRect().right - parseFloat(s.paddingRight); return [...n.querySelectorAll("*")].filter(e => e.getBoundingClientRect().right > edge + .5).map(e => e.className); }), "parts past the card's edge").toEqual([]);
    await sheet.evaluate(n => n.scrollTo(0, n.scrollHeight));
    await expect(sheet.locator('button[aria-label="Close"]')).toBeInViewport({ratio: 1});
    // Another trip's records have no picked stop.
    const pick = sheet.locator("#atlas-evidence-trip");
    await pick.selectOption({index: 1});
    await expect(card).toHaveCount(0);
    await pick.selectOption({index: 0});
    await expect(card).toHaveCount(1);
    await expectClean(page, problems);
  });

  test("a missing time leaves the change in delay unknown; the first stop has none", async ({page, problems}) => {
    const file = JSON.parse(fs.readFileSync(path.resolve(here, "../../site/atlas/stories", `${STORY}.json`), "utf8"));
    const lost = file.trip.stops.find(s => s.stop_sequence === 44);
    Object.assign(lost, {observed_s: null, departure_s: null, arrival_s: null, deviation_s: null, result: "not_observed"});
    await page.route(`**/atlas/stories/${STORY}.json`, r => r.fulfill({json: file}));
    const sheet = page.locator("dialog.atlas-evidence");
    await page.goto(`replay.html?story=${STORY}&view=flat&t=34785&cam=follow&evidence=54`);
    await expect(sheet.locator(".atlas-change-none")).toHaveText("Delay change unknown");
    await expect(sheet.locator(".atlas-change")).toContainText("One time is missing. We need both times to compare the delays.");
    await expect(sheet.locator(".atlas-change-big")).toHaveCount(0);
    await page.goto(`replay.html?story=${STORY}&view=flat&t=34785&cam=follow&evidence=1`);
    await expect(sheet.locator(".atlas-evidence-now")).toContainText("Clinton Ferry");
    await expect(sheet.locator(".atlas-change")).toHaveCount(0);
    await expectClean(page, problems);
  });

  test("the time and Trip evidence open the records: the exact time, the limit, every timed stop; Show on the map stays on the short screen", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    await openSummary(page);
    const sheet = page.locator("dialog.atlas-evidence");
    await key(page, "sum-clock").click();
    await expect(sheet).toBeVisible();
    await expect(sheet.locator(".atlas-evidence-now")).toHaveText("Coupeville P&R · 9:22:49 AM. Scheduled 9:18 AM. On time, 11 seconds inside the 5-minute limit. Estimated from GPS.");
    await expect(sheet.locator("tbody tr")).toHaveCount(STOPS.length);
    await expect(sheet.locator("tr.on")).toContainText("Coupeville Park & Ride");
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&t=${COUPEVILLE}&evidence=44$`));
    // The two ways on are links with the address of what they open.
    await expect(key(page, "expand-flat")).toHaveAttribute("href", new RegExp(`story=${STORY}&view=flat&t=${COUPEVILLE}&cam=overview$`));
    await expect(key(page, "expand-3d")).toHaveAttribute("href", new RegExp(`story=${STORY}&view=3d&t=${COUPEVILLE}&cam=follow$`));
    await expect(key(page, "expand-3d")).toContainText("about 3.3 MB");
    // Close: one step back, to the screen at the same second, with the focus on what opened it.
    await sheet.locator('button[aria-label="Close"]').click();
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&t=${COUPEVILLE}`, kind: "summary", evidence: null, second: COUPEVILLE});
    await expect(key(page, "sum-clock")).toBeFocused();
    if (!isPhone(testInfo)) {
      await root(page).locator(".atlas-sum-foot button").click();
      await expect(sheet).toBeVisible();
    } else await key(page, "sum-clock").click();
    // "Show on the map" for Arnold Road: the short screen at that stop, one step; Back returns to the evidence.
    await sheet.locator('tr[data-seq="54"] button').click();
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&t=${ARNOLD}`, kind: "summary", layout: "summary", evidence: null, clock: "9:39 am"});
    await page.goBack();
    await settled(page);
    expect(await shown(page)).toMatchObject({kind: "summary", evidence: 44, second: COUPEVILLE});
    await expectClean(page, problems);
  });

  test("to the full replay and back: the same second and stop, one step each way, through Back, Forward, a reload and a clean tab", async ({page, context, baseURL, problems}, testInfo) => {
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await design(page, testInfo);
    // A second between two timed stops: 9:30:00, after Coupeville.
    const T = 34200;
    await openSummary(page, `&t=${T}`);
    const phone = isPhone(testInfo), start = await page.evaluate(() => history.length);
    expect(await shown(page)).toMatchObject({kind: "summary", second: T, clock: "9:30 am", place: phone ? "Coupeville P&R   /   4.8 min behind" : "Coupeville P&R   /   4.8 min behind"});
    expect(asked.filter(u => EXPANDED.test(u)), "the expanded map is not asked for before the reader asks").toEqual([]);
    if (phone) {
      await expect(key(page, "sum-full")).toHaveAttribute("href", new RegExp(`story=${STORY}&view=flat&t=${T}&cam=overview$`));
      await key(page, "sum-full").click();
    } else {
      await root(page).locator(".atlas-sum-foot button").click();
      await key(page, "expand-flat").click();
    }
    await kind(page, "flat");
    await settled(page);
    const full = await shown(page);
    expect(full).toMatchObject({address: `?story=${STORY}&view=flat&t=${T}&cam=overview`, kind: "flat", layout: phone ? "rail-phone" : "rail-desk", second: T, place: "Coupeville P&R", evidence: null, canvases: 1});
    // Everything of the expanded view is here: Play, the chapters, the map's tools.
    await expect(root(page).locator(".atlas-play")).toBeVisible();
    await expect(root(page).locator(".atlas-chapter-title").first()).toBeVisible();
    await expect(root(page).locator('[aria-label="Zoom in"]')).toBeVisible();
    // One step was made, whichever way the reader went (the evidence's own step was taken back first).
    expect(await page.evaluate(() => history.length) - start, "one new step").toBe(1);
    await sameInCleanTab(page, context, baseURL, problems, "the full replay");
    await page.goBack();
    await kind(page, "summary");
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&t=${T}`, kind: "summary", second: T, clock: "9:30 am", evidence: null, canvases: 1});
    await page.goForward();
    await kind(page, "flat");
    await settled(page);
    expect(await shown(page)).toEqual(full);
    await page.reload();
    await ready(page);
    expect(await shown(page)).toEqual(full);
    // And back by the expanded view's own control: a new step, at the second the reader then is.
    await page.locator('.atlas-root [aria-label="Next stop"]').click();
    await second(page, ARNOLD);
    if (phone) await key(page, "to-summary").scrollIntoViewIfNeeded();
    await expect(key(page, "to-summary")).toHaveAttribute("aria-label", "Summary: back to the short view of this trip");
    await key(page, "to-summary").click();
    await kind(page, "summary");
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&t=${ARNOLD}`, kind: "summary", second: ARNOLD, clock: "9:39 am", canvases: 1});
    await expect(root(page).locator("h1")).toBeFocused();
    await sameInCleanTab(page, context, baseURL, problems, "the short screen after the full replay");
    await page.goBack();
    await kind(page, "flat");
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&view=flat&t=${ARNOLD}&cam=overview`, second: ARNOLD});
    expect(asked.filter(u => MODEL.test(u)), "nothing of the 3D model").toEqual([]);
    await expectClean(page, problems);
  });

  test("to the 3D model from the evidence: it says that it loads, Cancel keeps the short screen, and it opens at the same second", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    let release;
    const held = new Promise(r => { release = r; });
    let hold = true;
    await page.route("**/vendor/three-*/three.js*", async r => { if (hold) await held; await r.continue(); });
    await openSummary(page, `&t=${ARNOLD}`);
    const start = await page.evaluate(() => history.length);
    await key(page, "sum-clock").click();
    await key(page, "expand-3d").click();
    const note = root(page).locator(".atlas-note");
    await expect(note).toContainText("Loading the 3D model (about 3.3 MB)…");
    await expect(note).toBeInViewport({ratio: 1});
    await expect(page.locator("dialog.atlas-evidence")).toBeHidden();
    // While it loads the short screen stays, at the same second, and its address is its own.
    expect(await shown(page)).toMatchObject({kind: "summary", second: ARNOLD, clock: "9:39 am"});
    await note.getByRole("button", {name: "Cancel"}).click();
    await expect(note).toBeHidden();
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&t=${ARNOLD}`, kind: "summary", second: ARNOLD, canvases: 1});
    expect(await page.evaluate(() => history.length), "no step was made").toBe(start + 1);
    // Again, and this time it arrives.
    hold = false;
    release();
    await key(page, "sum-clock").click();
    await key(page, "expand-3d").click();
    await kind(page, "3d");
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&view=3d&t=${ARNOLD}&cam=follow`, kind: "3d", second: ARNOLD, evidence: null, canvases: 1});
    // From the model, the way back to the short screen, and Back to the model.
    await key(page, "to-summary").click();
    await kind(page, "summary");
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&t=${ARNOLD}`, second: ARNOLD, clock: "9:39 am", canvases: 1});
    await page.goBack();
    await kind(page, "3d");
    expect((await shown(page)).second).toBe(ARNOLD);
    expect(problems.filter(p => !/three\.js|Failed to load resource|ERR_/i.test(p))).toEqual([]);
  });

  test("an address that names a way to draw opens the expanded view; one that names the short screen opens it; a device that starts in 3D keeps its choice", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    await page.goto(`replay.html?story=${STORY}&view=flat&t=${ARNOLD}`);
    await ready(page);
    expect(await shown(page)).toMatchObject({kind: "flat", second: ARNOLD, address: `?story=${STORY}&view=flat&t=${ARNOLD}&cam=overview`});
    await page.goto(`replay.html?story=${STORY}&view=3d&t=${ARNOLD}`);
    await ready(page);
    expect(await shown(page)).toMatchObject({kind: "3d", second: ARNOLD});
    await page.goto(`replay.html?story=${STORY}&view=summary&t=${ARNOLD}`);
    await ready(page);
    // The short screen's own address is the plain one.
    expect(await shown(page)).toMatchObject({kind: "summary", second: ARNOLD, address: `?story=${STORY}&t=${ARNOLD}`});
    // A reader who chose "start trip stories in the 3D model on this device": a plain link opens the model, as before,
    // and the short screen is then named in its address, so a reload and Back show it again.
    await page.evaluate(() => localStorage.setItem("oitd-atlas-map", "3d"));
    await page.goto(`replay.html?story=${STORY}&t=${ARNOLD}`);
    await ready(page);
    await kind(page, "3d");
    await key(page, "to-summary").click();
    await kind(page, "summary");
    await settled(page);
    expect((await shown(page)).address).toBe(`?story=${STORY}&view=summary&t=${ARNOLD}`);
    await page.reload();
    await ready(page);
    expect(await shown(page)).toMatchObject({kind: "summary", second: ARNOLD});
    // "view=summary" with no story names nothing: the page of before.
    await page.evaluate(() => localStorage.removeItem("oitd-atlas-map"));
    await page.goto("replay.html?view=summary");
    await page.waitForLoadState("networkidle");
    await expect(root(page)).toHaveCount(0);
    await expectClean(page, problems);
  });

  test("with its switch off, a story opens on the expanded flat map, as before the short screen", async ({page, problems}) => {
    await page.route("**/replay.html*", async route => {
      const response = await route.fetch();
      const html = await response.text();
      expect(html).toContain("window.OITD_ATLAS_SUMMARY = true;");
      await route.fulfill({response, body: html.replace("window.OITD_ATLAS_SUMMARY = true;", "window.OITD_ATLAS_SUMMARY = false;")});
    });
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await openSummary(page, `&t=${COUPEVILLE}`);
    expect(await shown(page)).toMatchObject({kind: "flat", second: COUPEVILLE, address: `?story=${STORY}&t=${COUPEVILLE}&cam=overview`});
    await expect(root(page).locator(".atlas-play")).toBeVisible();
    await expect(key(page, "to-summary")).toHaveCount(0);
    expect(asked.filter(u => /summary\.(js|css)|front-/.test(u)), "nothing of the short screen is asked for").toEqual([]);
    await expectClean(page, problems);
  });

  test("the full replay cannot be loaded: the short screen stays and says so, and the next try opens it", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    let fail = true;
    await page.route(/relief-(1920|1280)\.webp/, r => (fail ? r.abort() : r.continue()));
    await openSummary(page);
    const go = async () => {
      if (isPhone(testInfo)) return key(page, "sum-full").click();
      await root(page).locator(".atlas-sum-foot button").click();
      await key(page, "expand-flat").click();
    };
    await go();
    const note = root(page).locator(".atlas-note");
    await expect(note).toContainText("The flat map could not be loaded. Check your connection.");
    await expect(note.getByRole("button", {name: "Try again"})).toBeVisible();
    await expect(note).toBeInViewport({ratio: 1});
    await settled(page);
    expect(await shown(page)).toMatchObject({address: `?story=${STORY}&t=${COUPEVILLE}`, kind: "summary", second: COUPEVILLE, canvases: 1});
    fail = false;
    await go();
    await kind(page, "flat");
    expect((await shown(page)).second).toBe(COUPEVILLE);
    expect(problems.filter(p => !/relief-|Failed to load resource|ERR_|could not be loaded/i.test(p))).toEqual([]);
  });

  // --- what it costs ---------------------------------------------------------------------------------

  test("the first opening of a story: what it loads, by kind", async ({page, problems}, testInfo) => {
    await open(page, "replay");
    const seen = [];
    page.on("response", r => seen.push(r));
    await page.locator("#atlas-story").click();
    await ready(page);
    await page.waitForLoadState("networkidle");
    const kinds = {script: [], style: [], picture: [], data: [], font: [], icon: [], other: []};
    for (const r of seen) {
      const file = new URL(r.url()).pathname, body = await r.body().catch(() => Buffer.alloc(0));
      const packed = /\.(jpg|png|webp|woff2)$/.test(file) ? body.length : gzipSync(body).length;
      const k = /\.webp$/.test(file) ? "picture" : /\.woff2$/.test(file) ? "font" : /\.css$/.test(file) ? "style" : /\.m?js$/.test(file) ? "script"
        : /\/data\/|\/atlas\/stories\/|relief\.json$/.test(file) ? "data" : /\/favicon(-32)?\.(svg|png)$/.test(file) ? "icon" : "other";
      kinds[k].push([file.split("/").slice(-2).join("/"), packed]);
    }
    const total = k => kinds[k].reduce((n, r) => n + r[1], 0), kb = n => `${(n / 1024).toFixed(0)} KB`;
    const all = Object.keys(kinds).reduce((n, k) => n + total(k), 0);
    const report = Object.keys(kinds).map(k => `${k} ${kb(total(k))} (${kinds[k].map(r => `${r[0]} ${kb(r[1])}`).join(", ") || "none"})`).join("\n  ");
    console.log(`first opening of a story (the short screen), ${testInfo.project.name}:\n  ${report}\n  all ${kb(all)}`);
    testInfo.annotations.push({type: "bytes", description: `${report}\n  all ${kb(all)}`});
    // The limits of the flat story's first opening are kept as they were (KB as sent).
    const phone = isPhone(testInfo);
    expect(all / 1024, "everything").toBeLessThanOrEqual(phone ? 350 : 500);
    expect(total("script") / 1024, "JavaScript").toBeLessThanOrEqual(60);
    expect(total("picture") / 1024, "the map's picture").toBeLessThanOrEqual(phone ? 160 : 300);
    expect(kinds.picture.map(r => r[0])).toEqual(["atlas-relief-1/front-1260.webp"]);
    expect(total("font") / 1024, "fonts").toBeLessThanOrEqual(100);
    expect(total("style") / 1024, "styles").toBeLessThanOrEqual(14);
    expect(kinds.other.map(r => r[0]), "anything else").toEqual([]);
    expect([...kinds.script, ...kinds.data, ...kinds.picture].some(r => /three-|atlas-geo-|scene\.js/.test(r[0])), "nothing of the 3D model").toBe(false);
    await expectClean(page, problems);
  });

  // --- a phone's slider ---------------------------------------------------------------------------------

  test("on a phone the slider is the trip's time to the second: by keys and by a finger", async ({page, context, problems}, testInfo) => {
    test.skip(!isPhone(testInfo), "the slider is on a phone");
    await design(page, testInfo);
    await openSummary(page);
    const range = root(page).locator(".atlas-sum-range");
    await expect(range).toHaveAttribute("aria-valuetext", "9:22:49 AM, after Coupeville P&R");
    expect(await range.evaluate(n => [+n.min, +n.max, +n.value])).toEqual([CLINTON, HARBOR, COUPEVILLE]);
    await expect(root(page).locator(".atlas-sum-scrub span").first()).toHaveText("8:35");
    await expect(root(page).locator(".atlas-sum-scrub span").last()).toHaveText("9:53");
    await range.focus();
    await page.keyboard.press("ArrowRight"); await second(page, COUPEVILLE + 20);
    await page.keyboard.press("PageUp"); await second(page, COUPEVILLE + 320);
    await page.keyboard.press("End"); await second(page, HARBOR);
    await expect(key(page, "sum-clock")).toHaveText("9:53 am");
    await page.keyboard.press("Home"); await second(page, CLINTON);
    await expect(range).toHaveAttribute("aria-valuetext", "8:35:50 AM, after Clinton Ferry");
    expect(new URL(page.url()).searchParams.get("t")).toBe(String(CLINTON));
    // A finger on the line: the time goes there, and the address has it when the finger lifts.
    const b = await range.boundingBox(), cdp = await context.newCDPSession(page);
    const send = (type, pts) => cdp.send("Input.dispatchTouchEvent", {type, touchPoints: pts.map(([x, y]) => ({x: Math.round(x), y: Math.round(y), id: 1}))});
    const y = b.y + b.height / 2;
    await send("touchStart", [[b.x + 10, y]]);
    for (let i = 1; i <= 8; i++) { await send("touchMove", [[b.x + 10 + (b.width * .5 - 10) * i / 8, y]]); await page.waitForTimeout(16); }
    await send("touchEnd", []);
    await settled(page);
    const t = (await state(page)).second;
    expect(Math.abs(t - (CLINTON + (HARBOR - CLINTON) / 2)), "about half way").toBeLessThan((HARBOR - CLINTON) * .06);
    expect(new URL(page.url()).searchParams.get("t")).toBe(String(t));
    expect(await root(page).evaluate(r => r.scrollTop), "the page did not scroll under the finger").toBe(0);
    await expectClean(page, problems);
  });

  // --- every size ---------------------------------------------------------------------------------------

  for (const [width, height, what] of [[320, 568, "a small phone"], [390, 664, "a phone with its browser's bars"], [768, 950, "a tablet"], [1280, 800, "a laptop"], [720, 480, "the design's desk at 200 percent"]]) {
    test(`${width} by ${height} (${what}): nothing is cut or covered, no text is under 13 pixels, and a finger's targets are 44 pixels`, async ({page, problems}, testInfo) => {
      test.skip(isPhone(testInfo) !== width <= 760, "phone sizes on the phone projects, the others at a desk");
      await page.setViewportSize({width, height});
      await openSummary(page);
      const small = width <= 760;
      expect((await state(page)).layout).toBe("summary");
      const found = await root(page).evaluate((r, small_) => {
        const out = [], W = r.clientWidth;
        const vis = n => n.getClientRects().length && getComputedStyle(n).visibility !== "hidden";
        const parts = [...r.querySelectorAll(".atlas-header a, .atlas-header .atlas-sum-region, .atlas-sum > *, .atlas-sum-places button, .atlas-sum-row, .atlas-stage, .atlas-sum-tag, .atlas-sum-chip, .atlas-sum-legend, .atlas-sum-credits, .atlas-sum-foot > *, .atlas-sum-scrub > *, [data-key='sum-full']")].filter(vis);
        // No part runs out of the page sideways, and the page itself does not scroll sideways.
        if (r.scrollWidth > W + 1) out.push(`the page is ${r.scrollWidth} wide in a window of ${W}`);
        for (const n of parts) { const b = n.getBoundingClientRect(); if (b.left < -1 || b.right > W + 1) out.push(`${n.className || n.tagName} runs from ${b.left.toFixed(0)} to ${b.right.toFixed(0)}`); }
        // A line of text is whole: nothing is cut inside its own box.
        for (const n of r.querySelectorAll(".atlas-sum h1, .atlas-sum-clock, .atlas-sum-place, .atlas-sum-delay, .atlas-sum-meta, .atlas-sum-eyebrow, .atlas-brand, .atlas-sum-places button, .atlas-sum-primary, .atlas-sum-tag")) {
          if (vis(n) && n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflow !== "visible") out.push(`${n.className || n.tagName} is cut`);
        }
        // The story's lines do not lie over each other, and none lies over the map.
        const col = [...r.querySelectorAll(".atlas-sum-eyebrow, .atlas-sum h1, .atlas-sum-meta, .atlas-sum-clock, .atlas-sum-place, .atlas-sum-delay, .atlas-sum-chart, .atlas-sum-acts")].filter(vis).map(n => {
          const g = document.createRange(); g.selectNodeContents(n); const t = n.matches(".atlas-sum-chart, .atlas-sum-acts") ? n.getBoundingClientRect() : g.getBoundingClientRect();
          return {name: n.className || n.tagName, top: t.top, bottom: t.bottom, right: t.right};
        });
        for (let i = 1; i < col.length; i++) if (col[i].top < col[i - 1].bottom - 6) out.push(`${col[i].name} lies over ${col[i - 1].name}`);
        const map = r.querySelector(".atlas-stage").getBoundingClientRect();
        if (!small_) for (const c of col) if (c.right > map.left + 1) out.push(`${c.name} runs under the map`);
        // No text under 13 pixels.
        for (const n of r.querySelectorAll("*")) {
          if (n.closest("dialog") || !vis(n) || ![...n.childNodes].some(c => c.nodeType === 3 && c.data.trim())) continue;
          const size = n instanceof SVGElement ? parseFloat(getComputedStyle(n).fontSize) * (n.ownerSVGElement.getBoundingClientRect().width / 512) : parseFloat(getComputedStyle(n).fontSize);
          if (size < 12.95) out.push(`${n.className?.baseVal ?? n.className ?? n.tagName} "${n.textContent.trim().slice(0, 20)}" is ${size.toFixed(1)} px`);
        }
        // On a phone: what a finger presses is at least 44 pixels (a name on the map counts with the room around it that is its own).
        if (small_) for (const n of r.querySelectorAll(".atlas-header a, .atlas-sum-clock, .atlas-sum-tag, .atlas-sum-range, [data-key='sum-full']")) {
          if (!vis(n)) continue;
          const b = n.getBoundingClientRect(), extra = n.matches(".atlas-sum-tag") ? 16 : 0;
          if (b.height + extra < 43.5 || b.width < 43.5) out.push(`${n.className || n.tagName} is ${b.width.toFixed(0)} by ${(b.height + extra).toFixed(0)}`);
        }
        return out;
      }, small);
      expect(found).toEqual([]);
      // The time, the place and the map are on the first screen without a scroll; on a phone, the way on is too.
      for (const sel of [".atlas-sum h1", ".atlas-sum-clock", ".atlas-sum-place"]) await expect(root(page).locator(sel)).toBeInViewport({ratio: 1});
      await expect(root(page).locator(".atlas-stage")).toBeInViewport({ratio: small && height >= 560 ? 1 : .5});
      if (small && height >= 560) await expect(key(page, "sum-full")).toBeInViewport({ratio: 1});
      // On a small map only the story's three places are named, each beside its own stop and whole inside the map.
      if (width <= 1065) {
        const stage = await box(page, ".atlas-stage");
        const tags = root(page).locator(".atlas-sum-tag").filter({visible: true});
        await expect(tags).toHaveCount(3);
        for (const b of await tags.evaluateAll(ns => ns.map(n => { const r = n.getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom]; }))) {
          expect(b[0]).toBeGreaterThanOrEqual(stage.x); expect(b[1]).toBeLessThanOrEqual(stage.right + .5);
          expect(b[2]).toBeGreaterThanOrEqual(stage.y); expect(b[3]).toBeLessThanOrEqual(stage.bottom + .5);
        }
      }
      // (At twice the design's size on a desk the screen is 480 pixels high: the way on is one short scroll down.)
      if (small && height < 560) {
        await key(page, "sum-full").scrollIntoViewIfNeeded();
        await expect(key(page, "sum-full")).toBeInViewport({ratio: 1});
      }
      await expectClean(page, problems);
    });
  }

  // --- for every reader -------------------------------------------------------------------------------------

  test("passes the accessibility scan in this theme, with the evidence open too; every control shows where the focus is", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    await openSummary(page);
    const scan = async what => {
      await page.addScriptTag({content: axeSource});
      const found = await page.evaluate(async () => (await window.axe.run(document.querySelector(".atlas-root"), {runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]})).violations
        .map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(" ")).join(" | ")}`));
      expect(found, what).toEqual([]);
    };
    await scan("the opening screen");
    // By the Tab key, in the order a reader meets them: every control of the screen, each with a ring that can be seen.
    const names = await controls(page), met = [];
    // From the top of the screen (the title has the focus when it opens; the header's links are before it).
    await root(page).evaluate(r => { r.tabIndex = -1; r.focus(); r.removeAttribute("tabindex"); });
    for (let i = 0; i < names.length + 2; i++) {
      await page.keyboard.press("Tab");
      const here_ = await page.evaluate(() => {
        const n = document.activeElement, r = document.querySelector(".atlas-root");
        if (!r.contains(n) || n === r) return null;
        const cs = getComputedStyle(n);
        return {name: (n.getAttribute("aria-label") ?? n.textContent).replace(/\s+/g, " ").trim().replace(/:.*/, ""), ring: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2, shadow: cs.boxShadow !== "none", focusVisible: n.matches(":focus-visible")};
      });
      if (!here_ || met.some(m => m.name === here_.name && met.length >= names.length)) break;
      met.push(here_);
    }
    expect(met.map(m => m.name)).toEqual(names);
    for (const m of met) expect(m.focusVisible && m.ring && m.shadow, `${m.name} shows a two-tone ring`).toBe(true);
    await key(page, "sum-clock").click();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await scan("the evidence, opened from the opening screen");
    await expectClean(page, problems);
  });

  test("with motion reduced nothing animates; without WebGL the 3D model is offered as not available and says why", async ({page, problems}, testInfo) => {
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind_, ...rest) { return /webgl/i.test(kind_) ? null : real.call(this, kind_, ...rest); };
    });
    await design(page, testInfo);
    await openSummary(page);
    // The short screen needs no WebGL.
    expect(await shown(page)).toMatchObject({kind: "summary", second: COUPEVILLE, clock: "9:22 am"});
    const moving = await root(page).evaluate(r => [...r.querySelectorAll(".atlas-sum-primary, .atlas-sum *")].filter(n => n.getClientRects().length).map(n => getComputedStyle(n)).filter(cs => cs.animationName !== "none" || parseFloat(cs.transitionDuration) > 0).length);
    expect(moving, "nothing of the screen animates or eases").toBe(0);
    await key(page, "sum-clock").click();
    const model = key(page, "expand-3d");
    await expect(model).toHaveAttribute("aria-disabled", "true");
    await expect(model).toContainText("not in this browser");
    // Pressed all the same (by keyboard): it says why, and the short screen stays.
    await model.focus();
    await page.keyboard.press("Enter");
    await expect(root(page).locator(".atlas-note")).toContainText("This browser cannot draw the 3D model (it needs WebGL 2).");
    expect((await shown(page)).kind).toBe("summary");
    // The full replay opens at once, with no easing.
    if (isPhone(testInfo)) await key(page, "sum-full").click();
    else { await key(page, "sum-clock").click(); await key(page, "expand-flat").click(); }
    await kind(page, "flat");
    expect((await shown(page)).second).toBe(COUPEVILLE);
    await expectClean(page, problems);
  });
});

// The opening screen has no clock controls. A story that is playing in the
// expanded view stops when the reader goes back to the short screen, at the
// second it showed when they asked, and the screen, the clock, the stop and
// the address agree on that second from then on (handoff Section 15).
test.describe("Play, then the short screen", () => {
  test.describe.configure({timeout: 150_000});

  const play = page => root(page).locator(".atlas-play");
  // Nothing lies over the middle of the element or of its button: what is said there can be read and pressed.
  const uncovered = loc => loc.evaluate(n => [n, n.querySelector("button")].filter(Boolean).every(x => {
    const r = x.getBoundingClientRect();
    return x.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }));
  // What the clock says and whether it runs, read twice a little apart: a clock that runs moves in between.
  async function still(page, what) {
    const a = await state(page);
    await page.waitForTimeout(1200);
    const b = await state(page);
    expect(a.playing, `${what}: the clock is stopped`).toBe(false);
    expect(b.second, `${what}: the clock stays at its second`).toBe(a.second);
    return b.second;
  }
  // Start the clock the way a reader would: by mouse, by keys or by a finger.
  async function start(page, how) {
    if (how === "touch") await play(page).tap();
    else if (how === "keys") { await play(page).focus(); await page.keyboard.press("Enter"); }
    else await play(page).click();
    await expect.poll(async () => (await state(page)).playing).toBe(true);
    // Let it run long enough to leave the second it started at.
    const from = (await state(page)).second;
    await expect.poll(async () => (await state(page)).second).toBeGreaterThan(from + 20);
  }
  // Press "← Summary" the same way. Returns the second the clock stopped at, read right after the press.
  async function toSummary(page, how) {
    const back = key(page, "to-summary");
    await back.scrollIntoViewIfNeeded();
    if (how === "touch") await back.tap();
    else if (how === "keys") {
      await back.focus();
      // The focus shows on the button before it is pressed.
      const ring = await back.evaluate(n => { const cs = getComputedStyle(n); return n.matches(":focus-visible") && (cs.outlineStyle !== "none" || cs.boxShadow !== "none"); });
      expect(ring, "the focus shows on ← Summary").toBe(true);
      await page.keyboard.press("Enter");
    } else await back.click();
    const s = await state(page);
    expect(s.playing, "the press stops the clock at once").toBe(false);
    return s.second;
  }
  // The short screen at second t, and nothing that runs.
  async function atSummary(page, t, what) {
    await kind(page, "summary");
    await settled(page);
    expect(await shown(page), what).toMatchObject({kind: "summary", second: t, address: `?story=${STORY}&t=${t}`, clock: `${hm(t)} ${t >= 43200 ? "pm" : "am"}`, canvases: 1});
    expect(await still(page, what)).toBe(t);
    await expect(play(page)).toBeHidden();
  }

  for (const mode of ["flat", "3d"]) {
    test(`from the expanded ${mode === "3d" ? "3D model" : "flat map"}: the clock stops at the second of the press, and Back, Forward, a reload and a clean tab keep it`, async ({page, context, baseURL, problems}, testInfo) => {
      const how = isPhone(testInfo) ? "touch" : isDark(testInfo) ? "keys" : "mouse";
      await design(page, testInfo);
      await page.goto(`replay.html?story=${STORY}&view=${mode}&t=${COUPEVILLE}`);
      await ready(page);
      await kind(page, mode);
      await start(page, how);
      const t = await toSummary(page, how);
      expect(t, "it played").toBeGreaterThan(COUPEVILLE);
      await atSummary(page, t, "the short screen");
      await expect(root(page).locator("h1")).toBeFocused();
      await sameInCleanTab(page, context, baseURL, problems, "the short screen after Play");
      // Back: the expanded view at the same second, stopped. Its entry was given that second when it was left.
      await page.goBack();
      await kind(page, mode);
      await settled(page);
      expect(await shown(page)).toMatchObject({kind: mode, second: t});
      expect((await shown(page)).address).toContain(`view=${mode}&t=${t}&`);
      expect(await still(page, "Back to the expanded view")).toBe(t);
      await expect(play(page)).toHaveAttribute("aria-label", "Play");
      await page.goForward();
      await atSummary(page, t, "Forward to the short screen");
      await page.reload();
      await ready(page);
      await atSummary(page, t, "a reload");
      // Back and Forward quickly, three times each way, ending on each kind.
      for (let i = 0; i < 3; i++) { await page.goBack({waitUntil: "commit"}); await page.goForward({waitUntil: "commit"}); }
      await atSummary(page, t, "after quick Back and Forward, ending on the short screen");
      for (let i = 0; i < 3; i++) { await page.goBack({waitUntil: "commit"}); await page.goForward({waitUntil: "commit"}); }
      await page.goBack();
      await kind(page, mode);
      await settled(page);
      expect((await shown(page)).second).toBe(t);
      expect(await still(page, "after quick Back and Forward, ending on the expanded view")).toBe(t);
      if (mode === "3d") expect(problems.filter(p => !/three\.js|Failed to load resource|ERR_|WebGL|GPU stall/i.test(p))).toEqual([]);
      else await expectClean(page, problems);
    });
  }

  test("a press just before a stop: the screen, the stop and the address are those of the second the clock stopped at", async ({page, context, baseURL, problems}, testInfo) => {
    await design(page, testInfo);
    // Two seconds before the bus is timed at Arnold Road, played and collapsed in successive frames.
    await page.goto(`replay.html?story=${STORY}&view=flat&t=${ARNOLD - 2}`);
    await ready(page);
    await kind(page, "flat");
    const t = await page.evaluate(() => new Promise(done => {
      const r = document.querySelector(".atlas-root");
      r.querySelector(".atlas-play").click();
      requestAnimationFrame(() => requestAnimationFrame(() => { r.querySelector('[data-key="to-summary"]').click(); done(r.atlas.state().second); }));
    }));
    await atSummary(page, t, "the short screen");
    // The place it names is the one a fresh opening of its own address names.
    await sameInCleanTab(page, context, baseURL, problems, "the short screen at a stop");
    const place = (await shown(page)).place;
    const passed = t >= ARNOLD;
    expect(place.startsWith(short(at("178197"))), `at ${t} (Arnold Road at ${ARNOLD}) the place is ${place}`).toBe(passed);
    await expectClean(page, problems);
  });

  test("the short screen is slow to come: the clock stays stopped while it loads, and a Play pressed meanwhile stops when it opens", async ({page, problems}, testInfo) => {
    await design(page, testInfo);
    let release;
    const held = new Promise(r => { release = r; });
    await page.route("**/front-1260.webp*", async r => { await held; await r.continue(); });
    await page.goto(`replay.html?story=${STORY}&view=flat&t=${COUPEVILLE}`);
    await ready(page);
    await start(page, isPhone(testInfo) ? "touch" : "mouse");
    const t = await toSummary(page, isPhone(testInfo) ? "touch" : "mouse");
    // Still the expanded view, its picture on its way: the clock does not run.
    expect(await still(page, "while the short screen loads")).toBe(t);
    expect((await shown(page)).kind).toBe("flat");
    // The reader presses Play in the view that is still there; then the short screen arrives.
    await start(page, isPhone(testInfo) ? "touch" : "mouse");
    release();
    await kind(page, "summary");
    await settled(page);
    const s = await state(page);
    expect(s.playing, "the short screen opens with the clock stopped").toBe(false);
    await atSummary(page, s.second, "the short screen after a Play during its load");
    await page.goBack();
    await kind(page, "flat");
    await settled(page);
    expect(await still(page, "Back")).toBe((await state(page)).second);
    await expectClean(page, problems);
  });

  test("at a desk in the 3D model, a line at the foot of the map stands over the caveat: a failed flat map says so where it can be read", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the caveat is on the map at a desk only");
    await design(page, testInfo);
    await page.route(/relief-(1920|1280)\.webp/, r => r.abort());
    await page.goto(`replay.html?story=${STORY}&view=3d&t=${COUPEVILLE}`);
    await ready(page);
    await kind(page, "3d");
    await expect(root(page).locator(".atlas-caveat")).toBeVisible();
    await root(page).getByRole("button", {name: "Flat map"}).click();
    const note = root(page).locator(".atlas-note");
    await expect(note).toHaveText("The flat map could not be loaded. Check your connection. Try again");
    expect(await uncovered(note), "nothing lies over the line").toBe(true);
    expect(await uncovered(root(page).locator(".atlas-caveat")), "the caveat is still there to read").toBe(true);
    expect((await state(page)).kind).toBe("3d");
    expect(problems.filter(p => !/relief-|three\.js|Failed to load resource|ERR_|could not be loaded|WebGL|GPU stall/i.test(p))).toEqual([]);
  });

  for (const mode of ["flat", "3d"]) {
    test(`from the expanded ${mode === "3d" ? "3D model" : "flat map"}, the short screen cannot be loaded: it says so, the clock stays stopped, and Try again opens it at that second`, async ({page, problems}, testInfo) => {
      await design(page, testInfo);
      let fail = true;
      await page.route("**/front-1260.webp*", r => (fail ? r.abort() : r.continue()));
      await page.goto(`replay.html?story=${STORY}&view=${mode}&t=${COUPEVILLE}`);
      await ready(page);
      await kind(page, mode);
      const how = isPhone(testInfo) ? "touch" : "mouse";
      await start(page, how);
      const t = await toSummary(page, how);
      const note = root(page).locator(".atlas-note");
      await expect(note).toContainText("The trip summary couldn't load.");
      await expect(note).not.toContainText("flat map");
      await expect(note).toBeInViewport({ratio: 1});
      expect(await uncovered(note), "nothing lies over the line").toBe(true);
      const again = note.getByRole("button", {name: "Try again"});
      await expect(again).toBeVisible();
      await settled(page);
      // The expanded view stays, stopped at the second of the press, and its address says so.
      expect(await shown(page)).toMatchObject({kind: mode, second: t, canvases: 1});
      expect((await shown(page)).address).toContain(`view=${mode}&t=${t}&`);
      expect(await still(page, "after the failure")).toBe(t);
      fail = false;
      if (how === "touch") await again.tap(); else await again.click();
      await atSummary(page, t, "Try again");
      await expect(note).toBeHidden();
      await page.goBack();
      await kind(page, mode);
      await settled(page);
      expect((await state(page)).second).toBe(t);
      expect(problems.filter(p => !/front-|three\.js|Failed to load resource|ERR_|could not be loaded|couldn't load|WebGL|GPU stall/i.test(p))).toEqual([]);
    });
  }
});
