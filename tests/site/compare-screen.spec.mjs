// Compare (Service Atlas P8, DUE-132): the chart and its picked route, two
// routes, and other agencies, with one picked route and an address for each.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {test, expect, open, settle, expectClean} from "./fixtures.mjs";

// The kept copy of the data, which the tested site is rendered from: read when
// this file is loaded, also where no site is rendered (the shard inventory).
const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixture/data");
const read = file => JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));
const count = n => n.toLocaleString("en-US");
const RECENT = read("ontime/recent.json");
const named = name => Object.entries(RECENT.routes).find(([, r]) => r.short_name === name);
const share = r => `${(100 * r.on_time / r.observed).toFixed(1)}%`;

test.describe("the comparison screens", () => {
  test("the picked route is marked, counted and in the address, and agrees with its own page", async ({page, problems}) => {
    await open(page, "compare");
    const [id, r] = named("60");
    await page.locator("#route-a").focus();
    await page.locator("#route-a").selectOption(id);
    const box = page.locator(".picked");
    await expect(box.locator(".picked-number")).toHaveText("60");
    await expect(box).toContainText(`${share(r)} on time`);
    await expect(box).toContainText(`${count(r.on_time)} of ${count(r.observed)} timed departures. ${count(r.scheduled)} were scheduled`);
    await expect(page).toHaveURL(/compare\.html\?route=60$/);
    await expect(page.locator("#route-a")).toBeFocused();
    await expectClean(page, problems);
    await box.getByRole("link", {name: "Inspect Route 60"}).click();
    await expect(page).toHaveURL(/routes\.html#60$/);
    await expect(page.locator(".rt-big")).toHaveText(share(r));
    await page.goBack();
    await settle(page);
    await expect(page.locator(".picked-number")).toHaveText("60");
  });

  test("a mark on the chart picks its route", async ({page}, info) => {
    test.skip(!info.project.name.startsWith("desktop"), "a mouse");
    await open(page, "compare");
    const svg = page.locator("#panel-routes svg.follow-dots").first();
    await svg.scrollIntoViewIfNeeded();
    const before = await page.locator("#route-a").inputValue();
    // The first mark that is not the picked one.
    const marks = svg.locator('path[fill^="var(--status"]');
    for (let i = 0; i < await marks.count() && await page.locator("#route-a").inputValue() === before; i++) {
      const b = await marks.nth(i).boundingBox();
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    }
    expect(await page.locator("#route-a").inputValue()).not.toBe(before);
  });

  test("two routes: figures, the gap, the hours with their counts, the map, and Back across the tabs", async ({page, problems}) => {
    await open(page, "compare", {query: "?route=60"});
    await page.getByRole("link", {name: "Compare it with another"}).click();
    await expect(page.getByRole("tab", {name: "Two routes"})).toHaveAttribute("aria-selected", "true");
    // One route for both tabs.
    await expect(page.locator("#route-a2")).toHaveValue(named("60")[0]);
    await page.locator("#route-b").selectOption(named("1")[0]);
    await expect(page).toHaveURL(/\?route=60&with=1#two-routes$/);
    const a = named("60")[1], b = named("1")[1];
    await expect(page.locator(".two-side.one .rt-big")).toHaveText(share(a));
    await expect(page.locator(".two-side.other .rt-big")).toHaveText(share(b));
    const gap = Math.abs(parseFloat(share(a)) - parseFloat(share(b))).toFixed(1);
    await expect(page.locator(".two-say")).toContainText(`by ${gap} percentage points`);
    const hours = page.locator(".two-charts details", {hasText: "Show the hours as a table"});
    await hours.locator("summary").click();
    const timed = await hours.locator("tbody tr td:nth-child(3)").allTextContents();
    expect(timed.reduce((t, x) => t + Number(x.replace(/,/g, "")), 0)).toBe(a.observed);
    await expect(page.locator(".two-map .ov-one")).toHaveCount(1);
    await expect(page.locator(".two-map .ov-two")).toHaveCount(1);
    await expect(page.locator(".two-map .ov-key-list")).toContainText("Route 1");
    // The first route changed here is the first tab's too.
    await page.locator("#route-a2").selectOption(named("6")[0]);
    await expect(page).toHaveURL(/\?route=6&with=1#two-routes$/);
    await page.goBack();
    await expect(page.getByRole("tab", {name: "Our routes"})).toHaveAttribute("aria-selected", "true");
    // The step before had Route 60: the address, the picker and the panel agree.
    await expect(page).toHaveURL(/\?route=60$/);
    await expect(page.locator(".picked-number")).toHaveText("60");
    await expectClean(page, problems);
  });

  test("the same route twice asks for another, and a shared address opens at the top", async ({page}) => {
    await open(page, "compare", {query: "?route=60&with=60", hash: "#two-routes"});
    await expect(page.locator("#panel-two")).toContainText("Pick two different routes to compare them.");
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await expect(page.locator("#panel-two h2").first()).toBeInViewport();
  });

  test("the map's code is not loaded before the tab is opened", async ({page}) => {
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await open(page, "compare");
    expect(asked.filter(u => /atlas\/network\.js|atlas-relief/.test(u))).toEqual([]);
  });

  test("nothing spills from 320 pixels to a wide desk", async ({page}) => {
    for (const hash of ["", "#two-routes", "#agencies"]) {
      await open(page, "compare", {query: "?route=1&with=60", hash});
      for (const width of [320, 390, 768, 992, 1440, 1920]) {
        await page.setViewportSize({width, height: 900});
        await page.waitForTimeout(120);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${hash} at ${width}px`).toBeLessThanOrEqual(1);
      }
    }
  });
});
