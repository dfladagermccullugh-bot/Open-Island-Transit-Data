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
      await expect(page.locator('#route-detail [role="tab"][aria-selected="true"]')).toHaveId(`dir-${i}-tab`);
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
    // The record's own tabs lead the first screen the same way.
    await page.locator("#dir-0-tab").click();
    await shown(0);
    await expect(page).toHaveURL(/routes\.html#60$/);
    // Another route does not keep this one's direction.
    await page.locator("#dir-1-tab").click();
    await page.locator("#route-select").selectOption({index: 1});
    await expect(page).not.toHaveURL(/direction=/);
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
