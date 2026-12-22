// The first screen of Routes (Service Atlas P5, DUE-129): all routes beside
// the island network, one route with its direction and stops, and the way back.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {test, expect, open, settle, expectClean} from "./fixtures.mjs";
import {closer} from "../../site/atlas/network.js";

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../site/_site/data");
const read = file => JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));
const count = n => n.toLocaleString("en-US");

test.describe("the first screen of Routes", () => {
  test("every route is listed with how many departures were timed, and is a link on the map", async ({page, problems}) => {
    await open(page, "routes");
    const recent = read("ontime/recent.json");
    const rows = page.locator(".route-screen .score-row");
    expect(await rows.count()).toBe(await page.locator(".ov-link").count());
    for (const row of await rows.all()) {
      const stats = recent.routes[await row.getAttribute("data-route")];
      await expect(row.locator(".score-timed")).toHaveText(`${count(stats?.observed ?? 0)} timed`);
    }
    await expect(page.locator(".route-links")).toHaveCount(1);
    await expect(page.locator("h1")).toHaveText("All routes");
    await expectClean(page, problems);
  });

  test("a route on the map opens on the same page, and Back returns to all routes", async ({page, problems}) => {
    await open(page, "routes");
    const whole = await page.locator(".ov-svg").getAttribute("viewBox");
    await page.locator('.ov-link[href="routes.html#60"]').focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/routes\.html#60$/);
    await expect(page.locator("#route-select")).not.toHaveValue("");
    await expect(page.locator("h1")).toContainText("Route 60: ");
    await expect(page.locator('.ov-link[aria-current="true"]')).toHaveAttribute("href", "routes.html#60");
    expect(await page.locator(".ov-svg").getAttribute("viewBox")).not.toBe(whole);
    const id = await page.locator("#route-select").inputValue(), stats = read("ontime/recent.json").routes[id];
    await expect(page.locator(".rt-big")).toHaveText(`${(100 * stats.on_time_share_of_observed).toFixed(1)}%`);
    await expect(page.locator(".rt-words")).toContainText(`${count(stats.on_time)} of ${count(stats.observed)} timed departures`);
    await expect(page.locator(".rt-words")).toContainText(`${count(stats.scheduled)} scheduled`);
    await page.goBack();
    await expect(page.locator("h1")).toHaveText("All routes");
    await expect(page.locator(".route-screen .score-row").first()).toBeVisible();
    await expectClean(page, problems);
  });

  test("a direction moves the list, the map, the record and the address together, and survives a stop and Back", async ({page, problems}) => {
    await open(page, "routes", {hash: "#60"});
    const id = await page.locator("#route-select").inputValue(), view = read(`views/routes/${id}.json`);
    expect(view.directions.length).toBeGreaterThan(1);
    const shown = async i => {
      const d = view.directions[i];
      await expect(page.locator(".rt-stops a")).toHaveText(d.stops.map(s => s.name));
      await expect(page.locator(".rt-timed").first()).toHaveText(`${count(d.stops[0].observed)} of ${count(d.stops[0].scheduled)}`);
      await expect(page.locator(".ov-stop")).toHaveCount(new Set(d.stops.map(s => s.stop_id)).size);
      await expect(page.locator(".rt-spread-direction")).toContainText(`${d.from} to ${d.to}.`);
      await expect(page.locator("#direction-select")).toHaveValue(String(i));
    };
    await shown(0);
    await page.locator("#direction-select").selectOption("1");
    await shown(1);
    const last = view.directions[1].stops;
    await expect(page).toHaveURL(new RegExp(`\\?direction=${last[0].stop_id}-${last.at(-1).stop_id}#60$`));
    await page.locator(".rt-stops a").first().click();
    await expect(page).toHaveURL(/stops\.html#/);
    await page.goBack();
    await settle(page);
    await shown(1);
    // The stops are listed once; the record under the map leads back to the picker.
    await expect(page.locator(".rt-stops")).toHaveCount(1);
    await page.locator(".rt-spread-direction a").click();
    await expect(page.locator("#direction-select")).toBeFocused();
    await page.locator("#direction-select").selectOption("0");
    await shown(0);
    await expect(page).toHaveURL(/routes\.html#60$/);
    // Another route does not keep this one's direction.
    await page.locator("#direction-select").selectOption("1");
    await page.locator("#route-select").selectOption({index: 1});
    await expect(page).not.toHaveURL(/direction=/);
    await expectClean(page, problems);
  });

  // Route 60's record with Saturday departures in its second direction only
  // (the kept copy of the data holds two weekdays).
  const withSaturday = async page => {
    await page.route("**/data/views/routes/*.json", async route => {
      const res = await route.fetch(), view = await res.json();
      if (view.directions.length < 2) return route.fulfill({response: res, json: view});
      view.by_day_type.saturday = {...view.by_day_type.weekday, scheduled: 40, observed: 30, on_time: 24, early: 0, late: 6};
      view.directions[1].stops.forEach((s, i) => { if (i < 2) s.by_day_type.saturday = {scheduled: 20, observed: 15, on_time: 12}; });
      return route.fulfill({response: res, json: view});
    });
  };

  test("the days move the figure, the stops and the address, and stay with a new route and Back", async ({page, problems}) => {
    await withSaturday(page);
    await open(page, "routes", {hash: "#60"});
    const id = await page.locator("#route-select").inputValue(), view = read(`views/routes/${id}.json`);
    const day = k => page.locator(`.day-chips [data-day="${k}"]`);
    await day("saturday").focus();
    await page.keyboard.press("Enter");
    // The button keeps the keyboard, and the direction that ran is shown.
    await expect(day("saturday")).toBeFocused();
    await expect(day("saturday")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".rt-big")).toHaveText("80.0%");
    await expect(page.locator(".rt-words")).toContainText("24 of 30 timed departures");
    await expect(page.locator("#direction-select")).toHaveValue("1");
    await expect(page.locator(".rt-stops li")).toHaveCount(2);
    await expect(page.locator(".rt-timed").first()).toHaveText("15 of 20");
    await expect(page.locator("#route-side")).toContainText("saturdays");
    await expect(page).toHaveURL(/\?days=saturday#60$/);
    // A direction without departures says so.
    await page.locator("#direction-select").selectOption("0");
    await expect(page.locator(".rt-none")).toHaveText("No departures were scheduled in this direction on Saturdays.");
    await expect(page.locator(".rt-stops li")).toHaveCount(0);
    // The address opens the same view.
    const at = page.url();
    await page.reload();
    await settle(page);
    expect(page.url()).toBe(at);
    await expect(page.locator(".rt-none")).toContainText("Saturdays");
    // Another route keeps the days and not the direction; Back returns to both.
    await page.locator("#route-select").selectOption({index: 1});
    await expect(page).toHaveURL(/\?days=saturday#/);
    await expect(page).not.toHaveURL(/direction=/);
    await day("all").click();
    await expect(page).not.toHaveURL(/days=/);
    await page.goBack();
    await expect(day("saturday")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".rt-none")).toContainText("Saturdays");
    await day("weekday").click();
    await expect(page.locator(".rt-stops li")).toHaveCount(view.directions[0].stops.length);
    await expectClean(page, problems);
  });

  test("a route is placed among the others, and the next one is a link", async ({page, problems}) => {
    await open(page, "routes", {hash: "#60"});
    const id = await page.locator("#route-select").inputValue(), recent = read("ontime/recent.json");
    const rated = Object.entries(recent.routes).filter(([, r]) => r.observed >= 10);
    const mine = recent.routes[id].on_time_share_of_observed;
    const higher = rated.filter(([, r]) => r.on_time_share_of_observed > mine).length;
    await expect(page.locator(".rt-among-words")).toContainText(higher ? `${higher} of ${rated.length - 1} other rated routes` : "No other rated route");
    await expect(page.locator(".rt-dot")).toHaveCount(rated.length);
    await expect(page.locator(".rt-all-words")).toHaveText(`All routes together: ${(100 * recent.overall.on_time_share_of_observed).toFixed(1)}%`);
    await page.locator(".rt-near a").first().click();
    await expect(page).not.toHaveURL(/#60$/);
    await expect(page.locator("#route-select")).toBeFocused();
    await page.goBack();
    await expect(page.locator("h1")).toContainText("Route 60: ");
    await expectClean(page, problems);
  });

  test("the figure, the names and the plates fit at every width", async ({page}) => {
    await open(page, "routes", {hash: "#1"});
    for (const width of [320, 390, 576, 768, 992, 1100, 1440, 1920]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(100);
      const m = await page.evaluate(() => {
        const big = document.querySelector(".rt-big"), frame = document.querySelector(".ov-frame").getBoundingClientRect();
        const cut = [...document.querySelectorAll(".ov-plate")].map(g => g.getBoundingClientRect()).filter(r => r.width && (r.left < frame.left - 1 || r.right > frame.right + 1)).length;
        return {spill: document.documentElement.scrollWidth - document.documentElement.clientWidth, lines: big.getBoundingClientRect().height / parseFloat(getComputedStyle(big).lineHeight), cut};
      });
      expect(m.spill, `sideways scroll at ${width}px`).toBeLessThanOrEqual(1);
      expect(m.lines, `the figure's lines at ${width}px`).toBeLessThan(1.5);
      expect(m.cut, `plates cut at ${width}px`).toBe(0);
    }
  });

  test("the crop holds the route and never leaves the picture", () => {
    const whole = [0, 0, 840, 760];
    for (const b of [[300, 260, 330, 290], [0, 0, 20, 20], [800, 740, 840, 760], [247, 276, 561, 660], [0, 0, 840, 760]]) {
      const [x, y, w, tall] = closer(b, whole);
      expect(x).toBeGreaterThanOrEqual(-1e-9);
      expect(y).toBeGreaterThanOrEqual(-1e-9);
      expect(x + w).toBeLessThanOrEqual(840 + 1e-9);
      expect(y + tall).toBeLessThanOrEqual(760 + 1e-9);
      expect(w / tall).toBeCloseTo(840 / 760, 6);
      expect(w).toBeGreaterThanOrEqual(840 / 2.2 - 1e-9);
      expect(Math.max(x - b[0], y - b[1], b[2] - x - w, b[3] - y - tall), "the route is inside the crop").toBeLessThanOrEqual(1e-9);
    }
  });
});
